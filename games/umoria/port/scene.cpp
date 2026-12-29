// SPDX-License-Identifier: GPL-3.0-or-later
//
// The state of the character and what it sees, for the page: only what the game
// shows its player, on the screen or in a message, and nothing is written.
#include "headers.h"

#include "host.hpp"
#include "port.hpp"

namespace {

std::uint8_t sent_level[MAX_HEIGHT][MAX_WIDTH];

bool lit(const Tile_t &tile) {
    return tile.permanent_light || tile.temporary_light || tile.field_mark;
}

// What lies on a square, if the player knows of it: null for nothing, for
// hidden traps and for secret doors, which look like wall.
const Inventory_t *thing_at(Coord_t at) {
    const Tile_t &tile = dg.floor[at.y][at.x];
    if (tile.treasure_id == 0 || !lit(tile)) {
        return nullptr;
    }
    const Inventory_t &item = game.treasure.list[tile.treasure_id];
    return item.category_id == TV_INVIS_TRAP || item.category_id == TV_SECRET_DOOR || item.category_id == TV_NOTHING ? nullptr : &item;
}

const char *kind_of(const Inventory_t &item, const Tile_t &tile) {
    switch (item.category_id) {
        case TV_VIS_TRAP:
            return "trap";
        case TV_RUBBLE:
            return "rubble";
        case TV_OPEN_DOOR:
            return "open";
        case TV_CLOSED_DOOR:
            return "door";
        case TV_UP_STAIR:
            return "up";
        case TV_DOWN_STAIR:
            return "down";
        case TV_STORE_DOOR:
            return "shop";
        case TV_CHEST:
            return "chest";
        default:
            break;
    }
    if (tile.feature_id >= MIN_CAVE_WALL) {
        return "ore"; // a vein with something in it
    }
    return item.category_id == TV_GOLD ? "gold" : item.category_id <= TV_MAX_PICK_UP ? "item" : "other";
}

void add_item(ra::Json &json, int id) {
    const Inventory_t &item = py.inventory[id];
    int weight = item.weight * item.items_count;
    std::string pounds = std::to_string(weight / 10) + "." + std::to_string(weight % 10);
    json.open('{').field("text", ra::describe(item)).field("sort", item.category_id).field("count", item.items_count).field("weight", pounds);
    if (item.inscription[0] != '\0') {
        json.field("note", item.inscription);
    }
}

} // namespace

namespace ra {

std::string describe(Inventory_t const &item) {
    obj_desc_t description = {'\0'};
    itemDescription(description, item, true);
    std::string text(description);
    // The game writes these as sentences.
    if (!text.empty() && text[text.size() - 1] == '.') {
        text.erase(text.size() - 1);
    }
    return text;
}

// A line of a shop's list, as displayStoreInventory() has it.
void add_ware(Json &json, InventoryRecord_t const &ware) {
    Inventory_t item = ware.item;
    if (inventoryItemSingleStackable(item)) {
        item.items_count = 1;
    }
    std::int32_t price = ware.cost;
    if (price <= 0) {
        price = -price * playerStatAdjustmentCharisma() / 100;
        price = price <= 0 ? 1 : price;
    }
    json.open('{').field("text", describe(item)).field("sort", item.category_id).field("price", price).flag("fixed", ware.cost > 0).close('}');
}

char remembered_tile(Coord_t const &at) {
    const Tile_t &tile = dg.floor[at.y][at.x];
    if (!lit(tile)) {
        return 0;
    }
    if (tile.treasure_id != 0 && game.treasure.list[tile.treasure_id].category_id != TV_INVIS_TRAP) {
        return char(game.treasure.list[tile.treasure_id].sprite);
    }
    if (tile.feature_id <= MAX_CAVE_FLOOR) {
        return '.';
    }
    if (tile.feature_id == TILE_GRANITE_WALL || tile.feature_id == TILE_BOUNDARY_WALL || !config::options::highlight_seams) {
        return '#';
    }
    return '%';
}

void present_level(bool all) {
    if (!game.character_generated || dg.height <= 0 || dg.width <= 0) {
        return;
    }
    static std::uint8_t level[MAX_HEIGHT][MAX_WIDTH];
    std::memset(level, 0, sizeof level);
    bool blind = (py.flags.status & config::player::status::PY_BLIND) != 0;
    for (int y = 0; y < dg.height; y++) {
        for (int x = 0; x < dg.width; x++) {
            Coord_t at{y, x};
            level[y][x] = coordInsidePanel(at) ? shown_tiles[y][x] : blind ? std::uint8_t(0) : std::uint8_t(remembered_tile(at));
        }
    }
    static int height = 0, width = 0;
    if (!all && height == dg.height && width == dg.width && std::memcmp(level, sent_level, sizeof level) == 0) {
        return;
    }
    height = dg.height;
    width = dg.width;
    std::memcpy(sent_level, level, sizeof level);
    static std::uint8_t packed[MAX_HEIGHT * MAX_WIDTH];
    for (int y = 0; y < height; y++) {
        std::memcpy(packed + y * width, level[y], size_t(width));
    }
    host_level(packed, width, height);
}

// The character's own page, also while it is being made; `whole` once it has a
// class.
void add_person(Json &json, bool whole) {
    json.key("stats").open('[');
    for (int i = 0; i < 6; i++) {
        char now[16], max[16];
        statsAsString(py.stats.used[i], now);
        statsAsString(py.stats.max[i], max);
        std::string text(now), most(max);
        text.erase(0, text.find_first_not_of(' '));
        most.erase(0, most.find_first_not_of(' '));
        json.open('{').field("now", text);
        if (py.stats.max[i] > py.stats.current[i]) {
            json.field("max", most);
        }
        json.close('}');
    }
    json.close(']');
    json.field("age", py.misc.age).field("height", py.misc.height).field("bodyWeight", py.misc.weight).field("socialClass", py.misc.social_class);
    json.key("history").open('[');
    for (const auto &line : py.misc.history) {
        if (line[0] != '\0') {
            // A line of all 60 characters has no end of its own.
            json.text(std::string(line, strnlen(line, sizeof line)));
        }
    }
    json.close(']').field("toHit", py.misc.display_to_hit).field("toDamage", py.misc.display_to_damage).field("toAc", py.misc.display_to_ac);
    if (!whole) {
        return;
    }

    // The words of the character's page (printCharacterAbilities).
    int adjusted = py.misc.plusses_to_hit * BTH_PER_PLUS_TO_HIT_ADJUST;
    auto gains = class_level_adj[py.misc.class_id];
    int level = py.misc.level;
    int intelligence = playerStatAdjustmentWisdomIntelligence(PlayerAttr::A_INT);
    int wisdom = playerStatAdjustmentWisdomIntelligence(PlayerAttr::A_WIS);
    int perception = 40 - py.misc.fos;
    const struct {
        const char *name;
        int scale, value;
    } abilities[] = {
        {"Fighting", 12, py.misc.bth + adjusted + gains[PlayerClassLevelAdj::BTH] * level},
        {"Bows/Throw", 12, py.misc.bth_with_bows + adjusted + gains[PlayerClassLevelAdj::BTHB] * level},
        {"Saving Throw", 6, py.misc.saving_throw + wisdom + gains[PlayerClassLevelAdj::SAVE] * level / 3},
        {"Stealth", 1, py.misc.stealth_factor + 1},
        {"Disarming", 8, py.misc.disarm + 2 * playerDisarmAdjustment() + intelligence + gains[PlayerClassLevelAdj::DISARM] * level / 3},
        {"Magic Device", 6, py.misc.saving_throw + intelligence + gains[PlayerClassLevelAdj::DEVICE] * level / 3},
        {"Perception", 3, perception < 0 ? 0 : perception},
        {"Searching", 6, py.misc.chance_in_search},
    };
    json.key("abilities").open('[');
    for (const auto &ability : abilities) {
        json.open('{').field("name", ability.name).field("rating", statRating(Coord_t{ability.scale, ability.value})).close('}');
    }
    json.close(']').field("infra", py.flags.see_infra * 10);
}

void add_status(Json &json) {
    json.key("status");
    if (!game.character_generated) {
        json.out += "null";
        return;
    }
    using namespace config::player::status;
    const std::uint32_t status = py.flags.status;
    json.open('{')
        .field("name", py.misc.name)
        .field("sex", playerGetGenderLabel())
        .field("race", character_races[py.misc.race_id].name)
        .field("class", classes[py.misc.class_id].title)
        .field("title", playerRankTitle())
        .field("level", py.misc.level)
        .field("exp", py.misc.exp)
        .field("maxExp", py.misc.max_exp)
        .field("hp", py.misc.current_hp)
        .field("maxHp", py.misc.max_hp)
        .field("mana", py.misc.current_mana)
        .field("maxMana", py.misc.mana)
        .field("ac", py.misc.display_ac)
        .field("gold", py.misc.au)
        .field("depth", dg.current_level)
        .field("deepest", py.misc.max_dungeon_depth);
    if (py.misc.level < PLAYER_MAX_LEVEL) {
        json.field("nextExp", int(py.base_exp_levels[py.misc.level - 1] * py.misc.experience_factor / 100));
    }
    int casts = classes[py.misc.class_id].class_to_use_mage_spells;
    if (casts != config::spells::SPELL_TYPE_NONE) {
        json.field("casts", casts == config::spells::SPELL_TYPE_MAGE ? "spells" : "prayers");
    }

    // The words of the bottom line, and states a message told of when they began.
    json.key("is").open('[');
    if ((status & PY_WEAK) != 0) {
        json.text("weak");
    } else if ((status & PY_HUNGRY) != 0) {
        json.text("hungry");
    }
    const struct {
        bool on;
        const char *word;
    } states[] = {
        {(status & PY_BLIND) != 0, "blind"},
        {(status & PY_CONFUSED) != 0, "confused"},
        {(status & PY_FEAR) != 0, "afraid"},
        {(status & PY_POISONED) != 0, "poisoned"},
        {py.flags.paralysis > 1, "paralysed"},
        {py.flags.image > 0, "hallucinating"},
        {(status & PY_SEARCH) != 0, "searching"},
        {(status & PY_REST) != 0, "resting"},
        {py.flags.new_spells_to_learn > 0, "study"},
        {py.flags.word_of_recall > 0, "recall"},
        {(status & PY_HERO) != 0, "heroic"},
        {(status & PY_SHERO) != 0, "berserk"},
        {(status & PY_BLESSED) != 0, "blessed"},
        {(status & PY_INVULN) != 0, "invulnerable"},
        {py.flags.protect_evil > 0, "protected"},
        {py.flags.heat_resistance > 0, "fireproof"},
        {py.flags.cold_resistance > 0, "coldproof"},
        {(status & PY_DET_INV) != 0, "seeing"},
        {(status & PY_TIM_INFRA) != 0, "infravision"},
        {py.flags.confuse_monster, "glowing"},
    };
    for (const auto &state : states) {
        if (state.on) {
            json.text(state.word);
        }
    }
    json.close(']');
    int speed = py.flags.speed - ((status & PY_SEARCH) != 0 ? 1 : 0);
    if (speed != 0) {
        json.field("speed", speed > 1 ? "Very Slow" : speed == 1 ? "Slow" : speed == -1 ? "Fast" : "Very Fast");
    }
    json.flag("dark", playerNoLight())
        .flag("roguelike", config::options::use_roguelike_keys)
        .flag("weights", config::options::show_inventory_weights)
        .flag("asksPickup", config::options::prompt_to_pickup)
        .flag("wizard", game.wizard_mode)
        .flag("winner", game.total_winner)
        .flag("unscored", game.noscore != 0 || panic_save)
        .field("weight", py.pack.weight)
        .field("limit", playerCarryingLoadLimit());

    add_person(json, true);
    json.close('}');
}

void add_scene(Json &json) {
    json.key("scene");
    if (!game.character_generated || game.character_saved) {
        json.out += "null";
        return;
    }
    json.open('{').key("at").open('[').number(py.pos.x).number(py.pos.y).close(']');
    json.key("size").open('[').number(dg.width).number(dg.height).close(']');
    json.key("panel").open('[').number(dg.panel.left).number(dg.panel.top).number(dg.panel.right).number(dg.panel.bottom).close(']');

    bool blind = (py.flags.status & config::player::status::PY_BLIND) != 0;
    const Inventory_t *here = coordInBounds(py.pos) ? thing_at(py.pos) : nullptr;
    if (here != nullptr && !blind) {
        json.key("here").open('{').field("kind", kind_of(*here, dg.floor[py.pos.y][py.pos.x])).field("text", describe(*here));
        if (here->category_id == TV_STORE_DOOR) {
            json.field("shop", here->sub_category_id - 101);
        }
        json.close('}');
    }

    // What the eight squares around the player can be used for.
    json.key("near").open('[');
    for (int dir = 1; dir <= 9; dir++) {
        Coord_t at{py.pos.y - ((dir - 1) / 3 - 1), py.pos.x + (dir - 1) % 3 - 1};
        if (dir == 5 || blind || !coordInBounds(py.pos) || at.y < 0 || at.x < 0 || at.y >= dg.height || at.x >= dg.width) {
            continue;
        }
        const Inventory_t *thing = thing_at(at);
        if (thing != nullptr) {
            json.open('{').field("dir", dir).field("kind", kind_of(*thing, dg.floor[at.y][at.x])).field("text", describe(*thing)).close('}');
        }
    }
    json.close(']');

    // Hallucinating, the player sees creatures but not what they are.
    json.key("monsters").open('[');
    for (int i = config::monsters::MON_MIN_INDEX_ID; i < next_free_monster_id; i++) {
        const Monster_t &monster = monsters[i];
        if (monster.hp < 0 || !monster.lit || dg.floor[monster.pos.y][monster.pos.x].creature_id != i) {
            continue;
        }
        json.open('{').field("x", monster.pos.x).field("y", monster.pos.y);
        if (py.flags.image <= 0) {
            const Creature_t &creature = creatures_list[monster.creature_id];
            json.field("symbol", std::string(1, char(creature.sprite))).field("name", creature.name);
        }
        json.close('}');
    }
    json.close(']');

    json.key("pack").open('[');
    for (int i = 0; i < py.pack.unique_items; i++) {
        add_item(json, i);
        json.close('}');
    }
    json.close(']').key("worn").open('[');
    for (int i = PlayerEquipment::Wield; i < PLAYER_INVENTORY_SIZE; i++) {
        if (py.inventory[i].category_id == TV_NOTHING) {
            continue;
        }
        static const char *const places[] = {"Wielding",      "On head",      "Around neck", "On body",    "On arm",       "On hands",
                                             "On right hand", "On left hand", "On feet",     "About body", "Light source", "Spare weapon"};
        add_item(json, i);
        json.field("slot", i - PlayerEquipment::Wield).field("where", places[i - PlayerEquipment::Wield]).close('}');
    }
    json.close(']');
    int light = py.inventory[PlayerEquipment::Light].category_id == TV_NOTHING ? 0 : py.inventory[PlayerEquipment::Light].misc_use;
    json.field("light", light);

    // What can be cast from which book of the pack.
    json.key("books").open('[');
    int casts = classes[py.misc.class_id].class_to_use_mage_spells;
    int books = casts == config::spells::SPELL_TYPE_MAGE ? TV_MAGIC_BOOK : casts == config::spells::SPELL_TYPE_PRIEST ? TV_PRAYER_BOOK : 0;
    for (int i = 0; books != 0 && i < py.pack.unique_items; i++) {
        const Inventory_t &book = py.inventory[i];
        if (book.category_id != books) {
            continue;
        }
        json.open('{').field("item", i).key("spells").open('[');
        int first = -1;
        for (int spell_id = 0; spell_id < 31; spell_id++) {
            if ((book.flags >> spell_id & 1) == 0) {
                continue;
            }
            first = first < 0 ? spell_id : first;
            const Spell_t &spell = magic_spells[py.misc.class_id - 1][spell_id];
            if ((py.flags.spells_learnt >> spell_id & 1) == 0 || spell.level_required > py.misc.level) {
                continue;
            }
            int names = casts == config::spells::SPELL_TYPE_MAGE ? config::spells::NAME_OFFSET_SPELLS : config::spells::NAME_OFFSET_PRAYERS;
            json.open('{')
                .field("key", std::string(1, char('a' + spell_id - first)))
                .field("name", spell_names[spell_id + names])
                .field("level", spell.level_required)
                .field("mana", spell.mana_required)
                .field("fail", spellChanceOfSuccess(spell_id));
            if ((py.flags.spells_worked >> spell_id & 1) == 0) {
                json.field("note", "untried");
            }
            json.close('}');
        }
        json.close(']').close('}');
    }
    json.close(']').close('}');
}

} // namespace ra
