// SPDX-License-Identifier: GPL-3.0-or-later
//
// What the game waits for.
//
// The game asks everything through one function, getKeyInput(), and a line or a
// screen of text that says what it wants to know. The linker puts the functions
// at the end of this file in front of the game's own of the same name (--wrap,
// UMORIA_WRAPPED in scripts/sources.sh): they note what the game is about to
// ask, then call the original. None of them changes what the original does or
// gives back.
#include "headers.h"

#include <vector>

#include "host.hpp"
#include "port.hpp"

namespace {

// What the game is in the middle of, from the outside in.
enum class In {
    Game,
    Splash,
    Create,
    Character,
    Message,
    Command, // getCommand(): a question for one key
    Confirm,
    Text,
    Continue,
    Direction,
    Look,
    Item,
    Gear, // carrying, wearing, dropping: inventoryExecuteCommand()
    Spell,
    Store,
    Recall,
    File,
    Map,
    Options,
    Scores,
    End,
};

struct Place {
    In in;
    std::string prompt;
    int a = 0, b = 0;
    const char *mask = nullptr;
    Place *around;

    Place(In what, const std::string &words = "");
    ~Place();
};

Place *place = nullptr;

Place::Place(In what, const std::string &words) : in(what), prompt(words), around(place) {
    place = this;
}

Place::~Place() {
    place = around;
}

std::vector<std::string> told; // messages since the last wait
std::string message_line;      // the top line as the last message left it

// The nearest of this kind around what the game is doing.
Place *inside(In what) {
    for (Place *p = place; p != nullptr; p = p->around) {
        if (p->in == what) {
            return p;
        }
    }
    return nullptr;
}

bool at_player = false;           // the cursor was put on the player, for a command
int wait_number = 0;
bool kept = false; // the game was written to its file since the last wait
bool history_told = false;

// The last list of spells the game showed.
struct {
    std::vector<int> spells;
    bool comments;
    int first; // letters count from this spell; -1: from the first of the list
} spell_list;

Inventory_t bargain; // what the last price was worked out for
int last_ware = 0;   // what the shop's list showed last
int page = 0;        // of the shop's list
std::vector<HighScore_t> scores;

bool starts(const std::string &text, const char *with) {
    return text.compare(0, std::strlen(with), with) == 0;
}

std::string trimmed(std::string text) {
    text.erase(text.find_last_not_of(' ') + 1);
    text.erase(0, text.find_first_not_of(' '));
    return text;
}

// What a question leaves on the top line is not news.
struct Answered {
    ~Answered() { message_line = trimmed(ra::screen_text(0)); }
};

void add_lines(ra::Json &json, int from, int to) {
    while (to > from && ra::screen_text(to - 1).empty()) {
        to--;
    }
    json.key("lines").open('[');
    for (int y = from; y < to; y++) {
        json.text(ra::screen_text(y));
    }
    json.close(']');
}

// A list of the pack or of what is worn: its places in scene.pack or
// scene.worn, each with its letter.
void add_choices(ra::Json &json, bool worn, int from, int to, const char *mask) {
    json.field("list", worn ? "worn" : "pack").key("choices").open('[');
    for (int i = from; i <= to; i++) {
        if (mask == nullptr || mask[i] != 0) {
            json.number(i);
        }
    }
    json.close(']');
}

void add_spells(ra::Json &json, const std::vector<int> &spells, int first, bool comments) {
    const Class_t &kind = classes[py.misc.class_id];
    int names = kind.class_to_use_mage_spells == config::spells::SPELL_TYPE_MAGE ? config::spells::NAME_OFFSET_SPELLS
                                                                                 : config::spells::NAME_OFFSET_PRAYERS;
    json.key("spells").open('[');
    int line = 0;
    for (int id : spells) {
        // The game's own list has room for 22.
        if (line == 22) {
            break;
        }
        const Spell_t &spell = magic_spells[py.misc.class_id - 1][id];
        std::uint32_t bit = std::uint32_t(1) << id;
        json.open('{')
            .field("key", std::string(1, char('a' + (first < 0 ? line : id - first))))
            .field("name", spell_names[id + names])
            .field("level", spell.level_required)
            .field("mana", spell.mana_required)
            .field("fail", spellChanceOfSuccess(id));
        if (comments) {
            if ((py.flags.spells_forgotten & bit) != 0) {
                json.field("note", "forgotten");
            } else if ((py.flags.spells_learnt & bit) == 0) {
                json.field("note", "unknown");
            } else if ((py.flags.spells_worked & bit) == 0) {
                json.field("note", "untried");
            }
        }
        json.close('}');
        line++;
    }
    json.close(']');
}

void add_stat_changes(ra::Json &json, const int (&changes)[6]) {
    json.key("stats").open('[');
    for (int change : changes) {
        json.number(change);
    }
    json.close(']');
}

// The character so far.
void add_made(ra::Json &json, bool whole) {
    json.key("person").open('{').field("race", character_races[py.misc.race_id].name).field("sex", playerGetGenderLabel());
    if (whole) {
        json.field("name", py.misc.name)
            .field("class", classes[py.misc.class_id].title)
            .field("maxHp", py.misc.max_hp)
            .field("ac", py.misc.display_ac)
            .field("gold", py.misc.au);
    }
    ra::add_person(json, whole);
    json.close('}');
}

// The steps of making a character, told apart by the question on the screen.
void add_creation(ra::Json &json) {
    std::string question = trimmed(ra::screen_text(20));
    json.field("kind", "create");
    if (starts(question, "Choose a race")) {
        json.field("step", "race").key("choices").open('[');
        for (int i = 0; i < PLAYER_MAX_RACES; i++) {
            const Race_t &race = character_races[i];
            json.open('{')
                .field("key", std::string(1, char('a' + i)))
                .field("name", race.name)
                .field("hitDie", race.hit_points_base)
                .field("exp", race.exp_factor_base)
                .field("infra", race.infra_vision * 10);
            add_stat_changes(json, {race.str_adjustment, race.int_adjustment, race.wis_adjustment, race.dex_adjustment,
                                    race.con_adjustment, race.chr_adjustment});
            json.key("classes").open('[');
            for (int c = 0; c < PLAYER_MAX_CLASSES; c++) {
                if ((race.classes_bit_field >> c & 1) != 0) {
                    json.text(classes[c].title);
                }
            }
            json.close(']').close('}');
        }
        json.close(']');
    } else if (starts(question, "Choose a sex")) {
        json.field("step", "sex");
    } else if (starts(question, "Hit space")) {
        json.field("step", "roll");
        add_made(json, false);
    } else if (starts(question, "Choose a class")) {
        json.field("step", "class").key("choices").open('[');
        int letter = 'a';
        for (int i = 0; i < PLAYER_MAX_CLASSES; i++) {
            if ((character_races[py.misc.race_id].classes_bit_field >> i & 1) == 0) {
                continue;
            }
            const Class_t &kind = classes[i];
            json.open('{')
                .field("key", std::string(1, char(letter++)))
                .field("name", kind.title)
                .field("hitDie", kind.hit_points)
                .field("exp", kind.experience_factor);
            if (kind.class_to_use_mage_spells == config::spells::SPELL_TYPE_MAGE) {
                json.field("casts", "spells").field("casterLevel", kind.min_level_for_spell_casting);
            } else if (kind.class_to_use_mage_spells == config::spells::SPELL_TYPE_PRIEST) {
                json.field("casts", "prayers").field("casterLevel", kind.min_level_for_spell_casting);
            }
            add_stat_changes(json, {kind.strength, kind.intelligence, kind.wisdom, kind.dexterity, kind.constitution, kind.charisma});
            json.close('}');
        }
        json.close(']');
        add_made(json, false);
    } else {
        json.field("step", "ready");
        add_made(json, true);
    }
}

void add_bargain(ra::Json &json, const std::string &label) {
    // The line below the top has the shop's price on its left and the player's
    // last on its right.
    std::string shop = trimmed(ra::screen_text(1, 0, 39)), last = ra::screen_text(1, 39);
    size_t colon = shop.find(':');
    json.field("kind", "haggle").flag("selling", starts(label, "What price"));
    json.field("item", ra::describe(bargain));
    json.field("says", trimmed(shop.substr(0, colon)));
    json.field("price", colon == std::string::npos ? 0 : std::atoi(shop.c_str() + colon + 1));
    size_t digit = last.find_first_of("0123456789");
    if (digit != std::string::npos) {
        json.field("last", std::atoi(last.c_str() + digit));
    }
    // What RETURN alone means: "[+12]".
    size_t bracket = label.find('[');
    if (bracket != std::string::npos) {
        json.field("step", std::atoi(label.c_str() + bracket + 1 + (label[bracket + 1] == '+')));
    }
}

void add_store(ra::Json &json, int id) {
    const Store_t &store = stores[id];
    json.field("store", id).field("owner", store_owners[store.owner_id].name).field("page", page);
    json.key("wares").open('[');
    for (int i = 0; i < store.unique_items_counter; i++) {
        ra::add_ware(json, store.inventory[i]);
    }
    json.close(']');
    json.key("buys").open('[');
    for (int i = 0; i < py.pack.unique_items; i++) {
        if ((*store_buy[id])(py.inventory[i].category_id)) {
            json.number(i);
        }
    }
    json.close(']');
}

void add_options(ra::Json &json) {
    json.field("kind", "options").key("options").open('[');
    int line = 1;
    // "Running: cut known corners            : yes"
    for (; line < ra::ROWS; line++) {
        std::string text = ra::screen_text(line);
        if (text.size() < 41 || text[38] != ':') {
            break;
        }
        json.open('{').field("name", trimmed(text.substr(0, 38))).key("on").truth(text[40] == 'y').close('}');
    }
    json.close(']');
    int y, x;
    ra::screen_cursor(y, x);
    json.field("at", y - 1);
}

void add_scores(ra::Json &json) {
    json.field("kind", "scores").flag("saved", dg.game_turn < 0 && !game.character_is_dead && place->around != nullptr).key("scores").open('[');
    // Those on the screen: it has the page's first rank on its third line.
    int first = std::atoi(ra::screen_text(2, 0, 4).c_str());
    for (int i = first - 1; i >= 0 && i < int(scores.size()) && i < first + 19; i++) {
        const HighScore_t &score = scores[size_t(i)];
        json.open('{')
            .field("rank", i + 1)
            .field("points", score.points)
            .field("name", score.name)
            .field("sex", std::string(1, char(score.gender)))
            .field("race", character_races[score.race].name)
            .field("class", classes[score.character_class].title)
            .field("level", score.level)
            .field("deepest", score.deepest_dungeon_depth)
            .field("died", score.died_from)
            .close('}');
    }
    json.close(']');
}

void add_text_file(ra::Json &json, const std::string &name) {
    json.field("kind", "file").field("name", name).key("lines").open('[');
    FILE *file = fopen(name.c_str(), "r");
    if (file != nullptr) {
        char line[256];
        while (fgets(line, sizeof line, file) != nullptr) {
            std::string text(line);
            text.erase(text.find_last_not_of(" \r\n") + 1);
            json.text(text);
        }
        (void) fclose(file);
    }
    json.close(']');
}

// Saves the game, as long as there is one to go on with: the game writes the
// last file itself (which sets the turn to -1). One who gave up or retired is
// left as the last command found them, so that they still get their tomb and
// their place among the scores if the page ends before that.
void keep() {
#ifndef RA_NO_KEEP // for the test that it makes no difference
    if (!game.character_generated || game.character_saved || dg.game_turn < 0 || (game.character_is_dead && py.misc.current_hp >= 0) ||
        py.misc.level > PLAYER_MAX_LEVEL) {
        return;
    }
    kept = ra::keep_game() || kept;
#endif
}

// The one key the game waits for, by what it is in the middle of.
void add_ask(ra::Json &json) {
    In in = place == nullptr ? In::Game : place->in;
    std::string top = trimmed(ra::screen_text(0));
    int y, x;
    ra::screen_cursor(y, x);

    switch (in) {
        case In::Message:
            json.field("kind", "more").field("text", trimmed(top.substr(0, top.rfind("-more-"))));
            if (inside(In::End) != nullptr) {
                // The list of what was worn or carried, under its heading.
                add_lines(json, 1, 23);
            }
            return;
        case In::Confirm:
            json.field("kind", "yesno").field("prompt", trimmed(place->prompt)).flag("abort", place->a != 0);
            // "k - Kobold." stays on the line before "You recall those details?".
            if (place->b > 0) {
                json.field("before", trimmed(ra::screen_text(0, 0, place->b)));
            }
            return;
        case In::Text: {
            std::string label = trimmed(ra::screen_text(y, 0, place->b));
            if (inside(In::Store) != nullptr && starts(label, "What ")) {
                add_bargain(json, label);
                return;
            }
            json.field("kind", "text").field("max", place->a);
            if (y == 2 && place->b == 15) {
                json.field("about", "name").field("prompt", trimmed(ra::screen_text(21)));
                json.field("value", py.misc.name);
                if (!game.character_generated) {
                    add_made(json, true);
                }
            } else if (inside(In::End) != nullptr) {
                json.field("about", "record").field("prompt", label);
                json.field("died", game.character_died_from).flag("winner", game.total_winner);
                add_lines(json, 0, 20);
            } else {
                json.field("prompt", label);
            }
            return;
        }
        case In::Continue:
            if (place->around != nullptr && place->around->in == In::Splash) {
                json.field("kind", "splash");
                add_lines(json, 0, place->a);
            } else if (place->a == 0 && !spell_list.spells.empty()) {
                json.field("kind", "book");
                add_spells(json, spell_list.spells, spell_list.first, spell_list.comments);
            } else if (inside(In::End) != nullptr) {
                json.field("kind", "crown");
                add_lines(json, 0, place->a);
            } else {
                json.field("kind", "messages");
                add_lines(json, 0, place->a);
            }
            return;
        case In::Command:
            break;
        case In::Look:
            // "You see a Grey Mold. [(r)ecall]", "You see a door ---pause---"
            json.field("kind", "look").flag("recall", top.find("[(r)ecall]") != std::string::npos);
            top.erase(std::min(top.find(" [(r)ecall]"), std::min(top.find(" ---pause---"), top.size())));
            json.field("text", top);
            json.key("at").open('[').number(x + dg.panel.col_prt).number(y + dg.panel.row_prt).close(']');
            return;
        case In::Recall:
            json.field("kind", "recall");
            {
                int last = 0;
                while (last < ra::ROWS && ra::screen_text(last) != "--pause--") {
                    last++;
                }
                add_lines(json, 0, last);
            }
            json.flag("more", place->around != nullptr && place->around->in == In::Game);
            return;
        case In::File:
            add_text_file(json, place->prompt);
            return;
        case In::Map:
            json.field("kind", "map");
            add_lines(json, 0, 23);
            return;
        case In::Options:
            add_options(json);
            return;
        case In::Scores:
            add_scores(json);
            return;
        case In::Create:
            add_creation(json);
            return;
        case In::Character:
            json.field("kind", "character");
            return;
        case In::End:
            json.field("kind", "record");
            return;
        case In::Gear:
            // "e/i/t/w/x/d/?/ESC:"
            json.field("kind", "gear").field("header", top);
            json.field("shows", game.screen.current_screen_id == Screen::Equipment   ? "worn"
                                : game.screen.current_screen_id == Screen::Inventory ? "pack"
                                : game.screen.current_screen_id == Screen::Wear      ? "wear"
                                                                                     : "help");
            if (game.screen.current_screen_id == Screen::Wear) {
                add_choices(json, false, game.screen.wear_low_id, game.screen.wear_high_id, nullptr);
            }
            return;
        case In::Item: {
            if (top.find("-more-") != std::string::npos) {
                json.field("kind", "notice").field("prompt", trimmed(top.substr(0, top.find("-more-"))));
                return;
            }
            // "(Inven: a-c, 0-9, * to see, / for Equip, or ESC) Which one?" and
            // "(Items a-c, ... ESC to exit) Eat what?"
            bool worn = starts(top, "(Equip");
            bool both = worn || starts(top, "(Inven");
            json.field("kind", "item").field("prompt", trimmed(place->prompt)).flag("both", both);
            if (worn) {
                add_choices(json, true, 0, py.equipment_count - 1, nullptr);
            } else {
                add_choices(json, false, place->a, both ? py.pack.unique_items - 1 : place->b, place->mask);
            }
            return;
        }
        default:
            break;
    }

    if (in == In::Command) {
        const std::string &prompt = place->prompt;
        In around = place->around == nullptr ? In::Game : place->around->in;
        if (around == In::Direction) {
            json.field("kind", "direction").field("prompt", trimmed(prompt)).flag("self", place->around->a != 0);
            json.flag("map", starts(prompt, "Map sector"));
        } else if (around == In::Gear) {
            if (starts(prompt, "Put ring")) {
                json.field("kind", "ring").field("prompt", prompt);
            } else {
                // "(a-c, * to list, / for Equip, 0-9, space to break, ESC to exit) Drop which one?"
                std::string question = trimmed(prompt.substr(prompt.find(')') + 1));
                bool wear = starts(question, "Wear"), pack = wear || starts(question, "Drop");
                json.field("kind", "item").field("prompt", question).key("gear").truth(true);
                json.flag("both", prompt.find("/ for") != std::string::npos);
                if (wear) {
                    add_choices(json, false, game.screen.wear_low_id, game.screen.wear_high_id, nullptr);
                } else {
                    add_choices(json, !pack, 0, (pack ? py.pack.unique_items : py.equipment_count) - 1, nullptr);
                }
            }
        } else if (around == In::Spell) {
            json.field("kind", "spell").field("prompt", trimmed(prompt.substr(prompt.find(')') + 1)));
            std::uint32_t flags = py.inventory[place->around->a].flags;
            std::vector<int> known;
            int first = -1;
            for (int i = 0; i < 31; i++) {
                if ((flags >> i & 1) == 0) {
                    continue;
                }
                first = first < 0 ? i : first;
                if ((py.flags.spells_learnt >> i & 1) != 0 && magic_spells[py.misc.class_id - 1][i].level_required <= py.misc.level) {
                    known.push_back(i);
                }
            }
            add_spells(json, known, first, false);
        } else if (starts(prompt, "Learn which")) {
            json.field("kind", "learn").field("prompt", prompt);
            add_spells(json, spell_list.spells, spell_list.first, false);
        } else if (around == In::Store) {
            json.field("kind", prompt.empty() ? "store" : "ware");
            add_store(json, place->around->a);
        } else if (starts(prompt, "Enter character") || starts(prompt, "Which type of creature")) {
            json.field("kind", "symbol").field("prompt", prompt);
        } else {
            json.field("kind", "key").field("prompt", trimmed(prompt));
        }
        return;
    }

    if (at_player) {
        json.field("kind", "command");
        // What the game noted down before: "Press ? for help" and so on.
        return;
    }
    if (starts(top, "Repeat count:")) {
        size_t command = top.find("Command:");
        json.field("kind", "count").field("value", trimmed(top.substr(13, command == std::string::npos ? command : command - 13)));
        json.flag("command", command != std::string::npos);
        return;
    }
    json.field("kind", "key").field("prompt", top);
}

} // namespace

namespace ra {

std::uint8_t shown_tiles[MAX_HEIGHT][MAX_WIDTH];

std::string describe_wait() {
    bool command = place == nullptr && at_player;
    bool shop = place != nullptr && place->in == In::Command && place->prompt.empty() && inside(In::Store) != nullptr;

    // Where the game puts a word on the top line without keeping it as a
    // message, only the screen has it.
    if (command || shop) {
        std::string top = trimmed(screen_text(0));
        if (!top.empty() && top != message_line) {
            told.push_back(top);
        }
        message_line = top;
    }

    // What is asked next can be the last thing the player sees: iOS ends pages
    // it does not show. So the game is always saved (keep.cpp).
    if (command || shop || game.character_is_dead) {
        keep();
    }

    Json json;
    json.open('{').field("wait", ++wait_number).key("ask").open('{');
    add_ask(json);
    json.close('}');
    json.key("messages").open('[');
    for (const std::string &message : told) {
        json.text(message);
    }
    json.close(']');
    told.clear();
    if (command && !history_told) {
        // What the game remembers of the visit before.
        history_told = true;
        json.key("history").open('[');
        for (int i = 1; i <= MESSAGE_HISTORY_SIZE; i++) {
            const char *message = messages[(last_message_id + i) % MESSAGE_HISTORY_SIZE];
            if (message[0] != '\0') {
                json.text(message);
            }
        }
        json.close(']');
    }
    json.flag("kept", kept);
    kept = false;
    json.flag("bell", take_bell()).flag("dead", game.character_is_dead);
    add_status(json);
    add_scene(json);
    json.close('}');
    at_player = false;
    return json.out;
}

} // namespace ra

// ---------------------------------------------------------------------------
// In front of the game's functions. Their names are those of the compiled
// program, which carry the types of the arguments.

#ifdef __EMSCRIPTEN__
#define RA_STRING RKNSt3__212basic_stringIcNS_11char_traitsIcEENS_9allocatorIcEEEE
#else
#define RA_STRING RKNSt3__112basic_stringIcNS_11char_traitsIcEENS_9allocatorIcEEEE
#endif
#define RA_JOIN_(a, b, c, d) a##b##c##d
#define RA_JOIN(a, b, c, d) RA_JOIN_(a, b, c, d)
#define REAL(name) RA_JOIN(__real_, name, , )
#define WRAP(name) RA_JOIN(__wrap_, name, , )
#define REAL_STRING(before, after) RA_JOIN(__real_, before, RA_STRING, after)
#define WRAP_STRING(before, after) RA_JOIN(__wrap_, before, RA_STRING, after)

extern "C" {

void REAL(_Z12printMessagePKc)(const char *);
void WRAP(_Z12printMessagePKc)(const char *msg) {
    {
        Place here(In::Message);
        REAL(_Z12printMessagePKc)(msg);
    }
    if (msg != nullptr) {
        told.push_back(msg);
        message_line = trimmed(ra::screen_text(0));
    }
}

bool REAL_STRING(_Z10getCommand, Rc)(const std::string &, char &);
bool WRAP_STRING(_Z10getCommand, Rc)(const std::string &prompt, char &command) {
    Answered answered;
    Place here(In::Command, prompt);
    return REAL_STRING(_Z10getCommand, Rc)(prompt, command);
}

bool REAL(_Z14getStringInputPc7Coord_ti)(char *, Coord_t, int);
bool WRAP(_Z14getStringInputPc7Coord_ti)(char *in_str, Coord_t coord, int slen) {
    Answered answered;
    Place here(In::Text);
    here.a = std::min(slen, 80 - coord.x);
    here.b = coord.x;
    return REAL(_Z14getStringInputPc7Coord_ti)(in_str, coord, slen);
}

int REAL_STRING(_Z29getInputConfirmationWithAborti, )(int, const std::string &);
int WRAP_STRING(_Z29getInputConfirmationWithAborti, )(int column, const std::string &prompt) {
    Answered answered;
    Place here(In::Confirm, prompt);
    // "Drop all ...?" is the only one where giving up is a third answer.
    here.a = starts(prompt, "Drop all");
    here.b = column;
    return REAL_STRING(_Z29getInputConfirmationWithAborti, )(column, prompt);
}

void REAL(_Z18waitForContinueKeyi)(int);
void WRAP(_Z18waitForContinueKeyi)(int line_number) {
    {
        Place here(In::Continue);
        here.a = line_number;
        REAL(_Z18waitForContinueKeyi)(line_number);
    }
    spell_list.spells.clear();
}

void REAL_STRING(_Z19putStringClearToEOL, 7Coord_t)(const std::string &, Coord_t);
void WRAP_STRING(_Z19putStringClearToEOL, 7Coord_t)(const std::string &str, Coord_t coord) {
    REAL_STRING(_Z19putStringClearToEOL, 7Coord_t)(str, coord);
    if (coord.y >= 5 && coord.y < 17 && coord.x == 0 && place != nullptr && place->in == In::Store) {
        page = last_ware / 12;
    }
    at_player = false;
}

void REAL(_Z15panelMoveCursor7Coord_t)(Coord_t);
void WRAP(_Z15panelMoveCursor7Coord_t)(Coord_t coord) {
    REAL(_Z15panelMoveCursor7Coord_t)(coord);
    at_player = coord.x == py.pos.x && coord.y == py.pos.y;
}

void REAL(_Z12panelPutTilec7Coord_t)(char, Coord_t);
void WRAP(_Z12panelPutTilec7Coord_t)(char ch, Coord_t coord) {
    REAL(_Z12panelPutTilec7Coord_t)(ch, coord);
    if (coord.y >= 0 && coord.y < MAX_HEIGHT && coord.x >= 0 && coord.x < MAX_WIDTH) {
        std::uint8_t c = std::uint8_t(ch) & 0x7f;
        ra::shown_tiles[coord.y][coord.x] = c > ' ' && c < 0x7f ? c : 0;
    }
}

void REAL(_Z16drawDungeonPanelv)();
void WRAP(_Z16drawDungeonPanelv)() {
    for (int y = dg.panel.top; y <= dg.panel.bottom; y++) {
        std::memset(&ra::shown_tiles[y][dg.panel.left], 0, size_t(dg.panel.right - dg.panel.left + 1));
    }
    REAL(_Z16drawDungeonPanelv)();
}

void REAL(_Z12generateCavev)();
void WRAP(_Z12generateCavev)() {
    std::memset(ra::shown_tiles, 0, sizeof ra::shown_tiles);
    REAL(_Z12generateCavev)();
}

bool REAL(_Z22getDirectionWithMemoryPcRi)(char *, int &);
bool WRAP(_Z22getDirectionWithMemoryPcRi)(char *prompt, int &direction) {
    Place here(In::Direction);
    return REAL(_Z22getDirectionWithMemoryPcRi)(prompt, direction);
}

bool REAL(_Z16getAllDirectionsPKcRi)(const char *, int &);
bool WRAP(_Z16getAllDirectionsPKcRi)(const char *prompt, int &direction) {
    Place here(In::Direction);
    here.a = 1;
    return REAL(_Z16getAllDirectionsPKcRi)(prompt, direction);
}

bool REAL(_Z26inventoryGetInputForItemIdRiPKciiPcS1_)(int &, const char *, int, int, char *, const char *);
bool WRAP(_Z26inventoryGetInputForItemIdRiPKciiPcS1_)(int &commandKeyId, const char *prompt, int itemIdStart, int itemIdEnd, char *mask,
                                                      const char *message) {
    Place here(In::Item, prompt);
    here.a = itemIdStart;
    here.b = itemIdEnd;
    here.mask = mask;
    return REAL(_Z26inventoryGetInputForItemIdRiPKciiPcS1_)(commandKeyId, prompt, itemIdStart, itemIdEnd, mask, message);
}

void REAL(_Z23inventoryExecuteCommandc)(char);
void WRAP(_Z23inventoryExecuteCommandc)(char command) {
    Place here(In::Gear);
    REAL(_Z23inventoryExecuteCommandc)(command);
}

int REAL(_Z14castSpellGetIdPKciRiS1_)(const char *, int, int &, int &);
int WRAP(_Z14castSpellGetIdPKciRiS1_)(const char *prompt, int item_id, int &spell_id, int &spell_chance) {
    int result;
    {
        Place here(In::Spell, prompt);
        here.a = item_id;
        result = REAL(_Z14castSpellGetIdPKciRiS1_)(prompt, item_id, spell_id, spell_chance);
    }
    spell_list.spells.clear();
    return result;
}

void REAL(_Z17displaySpellsListPKiibi)(const int *, int, bool, int);
void WRAP(_Z17displaySpellsListPKiibi)(const int *spell_ids, int number_of_choices, bool comment, int non_consecutive) {
    REAL(_Z17displaySpellsListPKiibi)(spell_ids, number_of_choices, comment, non_consecutive);
    spell_list.spells.assign(spell_ids, spell_ids + number_of_choices);
    spell_list.comments = comment;
    spell_list.first = non_consecutive;
}

void REAL(_Z10storeEnteri)(int);
void WRAP(_Z10storeEnteri)(int store_id) {
    Place here(In::Store);
    here.a = store_id;
    page = 0;
    REAL(_Z10storeEnteri)(store_id);
}

std::int32_t REAL(_Z14storeItemValueRK11Inventory_t)(const Inventory_t &);
std::int32_t WRAP(_Z14storeItemValueRK11Inventory_t)(const Inventory_t &item) {
    if (!ra::keeping) {
        bargain = item;
    }
    return REAL(_Z14storeItemValueRK11Inventory_t)(item);
}

bool REAL(_Z28inventoryItemSingleStackableRK11Inventory_t)(const Inventory_t &);
bool WRAP(_Z28inventoryItemSingleStackableRK11Inventory_t)(const Inventory_t &item) {
    // The game asks this of each of a shop's wares before it writes its line.
    if (place != nullptr && place->in == In::Store) {
        const InventoryRecord_t *wares = stores[place->a].inventory;
        for (int i = 0; i < STORE_MAX_DISCRETE_ITEMS; i++) {
            if (&item == &wares[i].item) {
                last_ware = i;
            }
        }
    }
    return REAL(_Z28inventoryItemSingleStackableRK11Inventory_t)(item);
}

void REAL(_Z15characterCreatev)();
void WRAP(_Z15characterCreatev)() {
    Place here(In::Create);
    REAL(_Z15characterCreatev)();
}

void REAL(_Z19changeCharacterNamev)();
void WRAP(_Z19changeCharacterNamev)() {
    Place here(In::Character);
    REAL(_Z19changeCharacterNamev)();
}

void REAL(_Z4lookv)();
void WRAP(_Z4lookv)() {
    Place here(In::Look);
    REAL(_Z4lookv)();
}

int REAL(_Z12memoryRecalli)(int);
int WRAP(_Z12memoryRecalli)(int monster_id) {
    Place here(In::Recall);
    return REAL(_Z12memoryRecalli)(monster_id);
}

void REAL_STRING(_Z19displayTextHelpFile, )(const std::string &);
void WRAP_STRING(_Z19displayTextHelpFile, )(const std::string &filename) {
    Place here(In::File, filename);
    REAL_STRING(_Z19displayTextHelpFile, )(filename);
}

void REAL(_Z17dungeonDisplayMapv)();
void WRAP(_Z17dungeonDisplayMapv)() {
    Place here(In::Map);
    REAL(_Z17dungeonDisplayMapv)();
}

void REAL(_Z14setGameOptionsv)();
void WRAP(_Z14setGameOptionsv)() {
    Place here(In::Options);
    REAL(_Z14setGameOptionsv)();
}

void REAL(_Z16showScoresScreenv)();
void WRAP(_Z16showScoresScreenv)() {
    Place here(In::Scores);
    scores.clear();
    REAL(_Z16showScoresScreenv)();
}

void REAL(_Z13readHighScoreR11HighScore_t)(HighScore_t &);
void WRAP(_Z13readHighScoreR11HighScore_t)(HighScore_t &score) {
    REAL(_Z13readHighScoreR11HighScore_t)(score);
    if (place != nullptr && place->in == In::Scores && feof(highscore_fp) == 0) {
        scores.push_back(score);
    }
}

void REAL(_Z19displaySplashScreenv)();
void WRAP(_Z19displaySplashScreenv)() {
    Place here(In::Splash);
    REAL(_Z19displaySplashScreenv)();
}

void REAL(_Z7endGamev)();
void WRAP(_Z7endGamev)() {
    Place here(In::End);
    if (game.character_is_dead) {
        keep();
    }
    REAL(_Z7endGamev)();
}

} // extern "C"
