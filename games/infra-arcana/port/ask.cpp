// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Says what the game shows and asks, for the site's own dialogs, buttons and
// status line (adapter/ask.ts reads this). It reads the game's objects and
// changes nothing in them. Compiled with -fno-access-control: the screens keep
// their lists private, and reading them is better than reading the text drawn.
//
// The questions the game asks on the map (yes or no, a direction, a message to
// confirm) are functions in query.cpp; the linker puts the wrappers below in
// front of them (--wrap), so that the page knows which one is waiting.
#include "ask.hpp"

#include <algorithm>
#include <cstdio>
#include <map>
#include <optional>

#include "SDL.h"
#include "actor.hpp"
#include "actor_data.hpp"
#include "actor_player_state.hpp"
#include "actor_see.hpp"
#include "browser.hpp"
#include "character_descr.hpp"
#include "common_text.hpp"
#include "config.hpp"
#include "config_options.hpp"
#include "create_character.hpp"
#include "direction.hpp"
#include "game.hpp"
#include "game_commands.hpp"
#include "game_over_summary.hpp"
#include "game_time.hpp"
#include "global.hpp"
#include "highscore.hpp"
#include "inventory.hpp"
#include "inventory_handling.hpp"
#include "io.hpp"
#include "item.hpp"
#include "item_data.hpp"
#include "item_device.hpp"
#include "item_explosive.hpp"
#include "item_misc.hpp"
#include "item_weapon.hpp"
#include "main_menu.hpp"
#include "manual.hpp"
#include "map.hpp"
#include "marker.hpp"
#include "minimap.hpp"
#include "misc.hpp"
#include "msg_log.hpp"
#include "player_bon.hpp"
#include "player_spells.hpp"
#include "popup.hpp"
#include "property_data.hpp"
#include "property_handler.hpp"
#include "query.hpp"
#include "saving.hpp"
#include "spells.hpp"
#include "state.hpp"
#include "terrain.hpp"
#include "terrain_data.hpp"
#include "terrain_door.hpp"
#include "terrain_trap.hpp"
#include "text.hpp"
#include "text_format.hpp"
#include "version.hpp"
#include "view_actor_descr.hpp"

// -----------------------------------------------------------------------------
// Private
// -----------------------------------------------------------------------------
namespace
{
// Which of query.cpp's questions waits for an answer.
enum class Query
{
    none,
    yes_or_no,
    dir,
    more,
    letter,
    any_key,
    confirm,
};

Query s_query = Query::none;
std::optional<char> s_query_special_key;
bool s_is_query_center_allowed = false;

// How much of the message history the page has.
size_t s_nr_history_told = 0;

// The manual's texts before the game cut them into lines, by title.
std::map<std::string, std::vector<std::string>> s_manual_texts;

class Json
{
public:
    const std::string& str() const
    {
        return m_out;
    }

    Json& key(const char* name)
    {
        comma();
        quote(name);
        m_out += ':';
        m_is_first = true;

        return *this;
    }

    Json& begin(const char bracket)
    {
        comma();
        m_out += bracket;
        m_is_first = true;

        return *this;
    }

    Json& end(const char bracket)
    {
        m_out += bracket;
        m_is_first = false;

        return *this;
    }

    Json& value(const std::string& str)
    {
        comma();
        quote(str);

        return *this;
    }

    Json& value(const char* str)
    {
        return value(std::string(str));
    }

    Json& value(const int nr)
    {
        comma();
        m_out += std::to_string(nr);

        return *this;
    }

    Json& value(const bool is_true)
    {
        comma();
        m_out += is_true ? "true" : "false";

        return *this;
    }

    template <typename T>
    Json& field(const char* name, const T& val)
    {
        return key(name).value(val);
    }

    // A piece of text with its colour: ["text", "#rrggbb"].
    Json& run(const std::string& str, const Color& color)
    {
        const Color c = color.with_brightness(config::brightness_pct());

        char hex[8];

        snprintf(hex, sizeof(hex), "#%02x%02x%02x", c.r(), c.g(), c.b());

        return begin('[').value(str).value(hex).end(']');
    }

    // The lines of a text with the game's colour tags, as the game reads them,
    // but not cut to any width: one array of runs for each line.
    Json& lines(const std::string& raw, const Color& default_color)
    {
        Text text(raw);

        text.set_w(1'000'000);
        text.set_color(default_color);

        Color color = default_color;
        Color run_color = default_color;
        std::string str;

        const auto flush = [&]() {
            if (!str.empty()) {
                run(str, run_color);
                str.clear();
            }
        };

        begin('[');

        for (const TextAction& action : text.actions()) {
            switch (action.id) {
            case TextActionId::write_str:
                if (color != run_color) {
                    flush();
                    run_color = color;
                }

                str += action.str;
                break;

            case TextActionId::change_color:
                color = action.color;
                break;

            case TextActionId::newline:
            case TextActionId::done:
                flush();
                end(']');

                if (action.id == TextActionId::done) {
                    return *this;
                }

                begin('[');
                break;
            }
        }

        flush();

        return end(']');
    }

private:
    void comma()
    {
        if (!m_is_first) {
            m_out += ',';
        }

        m_is_first = false;
    }

    void quote(const std::string& str)
    {
        m_out += '"';

        for (const char c : str) {
            const auto u = (unsigned char)c;

            if ((c == '"') || (c == '\\')) {
                m_out += '\\';
                m_out += c;
            }
            else if (u < 0x20) {
                char hex[8];
                snprintf(hex, sizeof(hex), "\\u%04x", u);
                m_out += hex;
            }
            else {
                m_out += c;
            }
        }

        m_out += '"';
    }

    std::string m_out {};
    bool m_is_first {true};
};

// Which keys the player has chosen for the commands (game_commands.cpp).
const char* input_mode_name()
{
    switch (config::input_mode()) {
    case InputMode::vi_keys:
        return "vi";

    case InputMode::controller_support:
        return "controller";

    default:
        return "standard";
    }
}

std::string key_str(const char key)
{
    return std::string(1, key);
}

// The key that picks this entry now, or "" if it is on another page.
std::string menu_key(const MenuBrowser& browser, const int idx)
{
    const Range shown = browser.range_shown();

    if ((idx < shown.min) || (idx > shown.max)) {
        return "";
    }

    const auto rel = (size_t)(idx - shown.min);

    const std::vector<char>& keys = browser.menu_keys();

    return (rel < keys.size()) ? key_str(keys[rel]) : "";
}

void put_paragraphs(Json& json, const std::vector<std::string>& paragraphs)
{
    json.key("text").begin('[');

    for (const std::string& paragraph : paragraphs) {
        json.lines(paragraph, colors::text());
    }

    json.end(']');
}

void put_colored_lines(Json& json, const std::vector<ColoredString>& lines)
{
    json.key("text").begin('[');

    for (const ColoredString& line : lines) {
        json.lines(line.str, line.color);
    }

    json.end(']');
}

// -----------------------------------------------------------------------------
// The character
// -----------------------------------------------------------------------------
const item::Wpn* as_firearm(const item::Item* const item)
{
    if (!item) {
        return nullptr;
    }

    const item::ItemData& d = item->data();

    const bool uses_ammo =
        d.ranged.is_ranged_wpn &&
        !d.ranged.has_infinite_ammo &&
        (d.ranged.max_ammo > 0);

    return uses_ammo ? static_cast<const item::Wpn*>(item) : nullptr;
}

std::string plain_name(const item::Item& item)
{
    return item.name(ItemNameType::plain, ItemNameInfo::none, ItemNameAttackInfo::none);
}

void put_weapon(Json& json, const char* name, const item::Item* const item)
{
    if (!item) {
        return;
    }

    const Inventory& inv = map::g_player->m_inv;

    json.key(name).begin('{');
    json.field("name", plain_name(*item));

    const item::ItemData& d = item->data();

    json.field("ranged", (bool)d.ranged.is_ranged_wpn);
    json.field("reach", d.melee.reach);

    if (const item::Wpn* const wpn = as_firearm(item)) {
        int nr_spare = 0;

        for (const item::Item* const other : inv.m_backpack) {
            if (other->id() == d.ranged.ammo_item_id) {
                nr_spare += other->m_nr_items;
            }
        }

        json.field("loaded", wpn->m_ammo_loaded);
        json.field("max", d.ranged.max_ammo);
        json.field("spare", nr_spare);
    }

    json.end('}');
}

void put_character(Json& json)
{
    const actor::Actor& player = *map::g_player;
    const Inventory& inv = player.m_inv;

    json.key("hud").begin('{');
    json.field("name", player.name_the());
    json.field("bg", player_bon::bg_title(player_bon::bg()));
    json.field("hp", player.m_hp);
    json.field("hpMax", player.max_hp());
    json.field("sp", player.m_sp);
    json.field("spMax", player.max_sp());

    if (player_bon::is_bg(Bg::exorcist)) {
        json.field("fervor", actor::player_state::g_exorcist_fervor);
        json.field("fervorMax", actor::player_exorcist_max_fervor());
    }

    json.field("shock", std::min(999, actor::player_shock_tot()));
    json.field("insanity", actor::player_insanity());
    json.field("level", game::clvl());

    if (game::clvl() < g_player_max_clvl) {
        json.field("xp", std::clamp(game::xp_pct(), 0, 100));
    }

    json.field("depth", map::g_dlvl);
    json.field("turn", game_time::turn_nr());
    json.field("weight", actor::player_enc_percent());
    json.field("armor", player.armor_points());

    // The panel as the game draws it, line by line.
    json.key("panel").begin('[');

    for (const ra::DrawnText& text : ra::drawn_texts()) {
        if (text.panel == Panel::map_gui_stats) {
            json.begin('[').value(text.pos.y).value(text.pos.x);
            json.run(text.str, text.color).end(']');
        }
    }

    json.end(']');

    json.key("props").begin('[');

    for (const ColoredString& prop : player.m_properties.property_names_short()) {
        json.run(prop.str, prop.color);
    }

    if (map::g_dark.at(player.m_pos)) {
        json.run("DARK AREA", colors::gray());
    }

    json.end(']');

    put_weapon(json, "wpn", inv.item_in_slot(SlotId::wpn));
    put_weapon(json, "alt", inv.item_in_slot(SlotId::wpn_alt));

    if (const item::Item* const item = inv.item_in_backpack(item::Id::lantern)) {
        const auto* const lantern = static_cast<const item::Lantern*>(item);

        json.key("lantern").begin('{');
        json.field("on", lantern->is_activated());
        json.field("turns", lantern->nr_turns_left());
        json.end('}');
    }

    if (const item::Item* const item = inv.item_in_backpack(item::Id::medical_bag)) {
        json.field("medical", static_cast<const item::MedicalBag*>(item)->nr_supplies());
    }

    // What can be thrown, and what was thrown last if there is more of it.
    int nr_throwable = 0;
    int nr_usable = 0;
    int nr_explosive = 0;

    const item::Item* last_thrown = nullptr;

    const auto count_throwable = [&](const item::Item* const item) {
        if (item && item->data().ranged.is_throwable_wpn) {
            ++nr_throwable;

            if (item == actor::player_state::g_last_thrown_item) {
                last_thrown = item;
            }
        }
    };

    for (const InvSlot& slot : inv.m_slots) {
        count_throwable(slot.item);
    }

    for (const item::Item* const item : inv.m_backpack) {
        count_throwable(item);

        if (item->data().has_std_activate) {
            ++nr_usable;
        }

        // Dynamite, molotovs, flares and smoke grenades are lit by using them.
        if (item->data().type == ItemType::explosive) {
            ++nr_explosive;
        }
    }

    json.field("throwable", nr_throwable);
    json.field("usable", nr_usable);
    json.field("explosive", nr_explosive);

    if (last_thrown) {
        json.field("thrown", plain_name(*last_thrown));
    }

    json.field("spells", (int)ra::learned_spells().size());

    if (actor::player_state::g_active_explosive) {
        json.field("lit", plain_name(*actor::player_state::g_active_explosive));
    }

    json.end('}');
}

// What is around the character: what the map shows, nothing more.
void put_surroundings(Json& json)
{
    const P& pos = map::g_player->m_pos;

    json.key("at").begin('[').value(pos.x).value(pos.y).end(']');
    json.key("map").begin('[').value(map::w()).value(map::h()).end(']');
    json.field("centre", config::always_center_view_on_player());

    int nr_adjacent = 0;
    int nr_in_reach = 0;
    int nr_aware = 0;

    const item::Item* const wielded = map::g_player->m_inv.item_in_slot(SlotId::wpn);
    const int reach = wielded ? wielded->data().melee.reach : 1;

    const std::vector<actor::Actor*> foes = actor::seen_foes(*map::g_player);

    for (const actor::Actor* const foe : foes) {
        const int dist = king_dist(foe->m_pos, pos);

        nr_adjacent += (dist <= 1) ? 1 : 0;
        nr_in_reach += (dist <= reach) ? 1 : 0;
        // (The map shows it: those that have not noticed the character stand on another colour.)
        nr_aware += foe->is_aware_of_player() ? 1 : 0;
    }

    json.field("foes", (int)foes.size());
    json.field("adjacent", nr_adjacent);
    json.field("inReach", nr_in_reach);
    json.field("aware", nr_aware);

    // Corpses in reach of a kick that will rise again (the map draws them in a colour of their own).
    int nr_rising = 0;

    for (const actor::Actor* const actor : game_time::g_actors) {
        if (actor->is_corpse() &&
            (king_dist(actor->m_pos, pos) <= 1) &&
            map::g_seen.at(actor->m_pos) &&
            actor->m_properties.has(prop::Id::corpse_rises)) {
            ++nr_rising;
        }
    }

    json.field("rising", nr_rising);

    if (const item::Item* const item = map::g_items.at(pos)) {
        json.field(
            "item",
            item->name(ItemNameType::plural, ItemNameInfo::none, ItemNameAttackInfo::none));
    }

    int nr_open_doors = 0;
    int nr_traps = 0;

    for (const P& d : dir_utils::g_dir_list) {
        const P p = pos + d;

        if (!map::is_pos_inside_map(p) || !map::g_seen.at(p)) {
            continue;
        }

        const terrain::Terrain* const terrain = map::g_terrain.at(p);

        if (terrain->is_hidden()) {
            continue;
        }

        if (terrain->id() == terrain::Id::door) {
            nr_open_doors += static_cast<const terrain::Door*>(terrain)->is_open() ? 1 : 0;
        }
        else if (terrain->id() == terrain::Id::trap) {
            nr_traps += static_cast<const terrain::Trap*>(terrain)->is_sigil() ? 0 : 1;
        }
    }

    json.field("doors", nr_open_doors);
    json.field("traps", nr_traps);
}

void put_log(Json& json)
{
    // The message lines as drawn: runs for each line.
    std::map<int, std::vector<const ra::DrawnText*>> lines;

    for (const ra::DrawnText& text : ra::drawn_texts()) {
        if ((text.panel == Panel::log) && !text.str.empty()) {
            lines[text.pos.y].push_back(&text);
        }
    }

    json.key("log").begin('[');

    for (const auto& line : lines) {
        json.begin('[');

        for (const ra::DrawnText* const text : line.second) {
            json.run(text->str, text->color);
        }

        json.end(']');
    }

    json.end(']');
}

// Messages the page does not have yet.
void put_history(Json& json)
{
    const std::vector<Msg> history = msg_log::history();

    // The game keeps the last 200; when it has more than that, "how many" says
    // nothing, so the page compares (adapter/history.ts) and gets all of them.
    const bool is_full = history.size() >= 200;

    if (!is_full && (history.size() < s_nr_history_told)) {
        s_nr_history_told = 0;
    }

    const size_t first = is_full ? 0 : s_nr_history_told;

    if (first == history.size()) {
        return;
    }

    json.key("history").begin('{');
    json.field("first", (int)first);
    json.key("lines").begin('[');

    for (size_t i = first; i < history.size(); ++i) {
        json.run(history[i].text_with_repeats(), history[i].color());
    }

    json.end(']').end('}');

    s_nr_history_told = history.size();
}

// -----------------------------------------------------------------------------
// Screens
// -----------------------------------------------------------------------------
void put_main_menu(Json& json, const MainMenuState& state)
{
    json.field("screen", "main");
    json.field("y", state.m_browser.y());
    json.field("saved", saving::is_save_available());
    json.field("quote", ra::main_menu_quote());
    json.field("version", version_info::g_version_str);
}

void put_backgrounds(Json& json, const PickBgState& state)
{
    json.field("screen", "background");
    json.field("title", "What is your background?");
    json.field("y", state.m_browser.y());
    json.field("cancel", true);
    json.key("items").begin('[');

    for (size_t i = 0; i < state.m_bgs.size(); ++i) {
        json.begin('{');
        json.field("key", menu_key(state.m_browser, (int)i));
        json.field("label", player_bon::bg_title(state.m_bgs[i]));
        put_colored_lines(json, player_bon::bg_descr(state.m_bgs[i]));
        json.end('}');
    }

    json.end(']');
}

void put_domains(Json& json, const PickOccultistBgState& state)
{
    json.field("screen", "domain");
    json.field("title", "Choose starting spells");
    json.field("y", state.m_browser.y());
    json.field("cancel", true);
    json.key("items").begin('[');

    for (size_t i = 0; i < state.m_domains.size(); ++i) {
        json.begin('{');
        json.field("key", menu_key(state.m_browser, (int)i));
        json.field("label", spells::spell_domain_title(state.m_domains[i]));
        put_paragraphs(json, {player_bon::occultist_domain_descr(state.m_domains[i])});
        json.end('}');
    }

    json.end(']');
}

void put_trait(Json& json, const TraitId id, const MenuBrowser& browser, const int idx)
{
    json.begin('{');
    json.field("key", menu_key(browser, idx));
    json.field("label", player_bon::trait_title(id));

    std::string descr = player_bon::trait_descr(id);

    text_format::append_with_space(descr, player_bon::trait_descr_extra_when_picking(id));

    put_paragraphs(json, {descr});

    // What it takes, green where the character has it (as PickTraitState draws it).
    const player_bon::TraitPrereqData prereqs =
        player_bon::trait_prereqs(id, player_bon::bg());

    json.key("needs").begin('[');

    const auto put = [&json](const std::string& str, const bool is_ok) {
        json.run(str, is_ok ? colors::light_green() : colors::light_red());
    };

    if (prereqs.bg != Bg::END) {
        put(player_bon::bg_title(prereqs.bg), player_bon::bg() == prereqs.bg);
    }

    if (prereqs.clvl > 0) {
        put("Character level " + std::to_string(prereqs.clvl), game::clvl() >= prereqs.clvl);
    }

    for (const TraitId trait : prereqs.traits) {
        put(player_bon::trait_title(trait), player_bon::has_trait(trait));
    }

    if (prereqs.special) {
        put(prereqs.special->descr, prereqs.special->req());
    }

    json.end(']');
    json.end('}');
}

void put_traits(Json& json, const PickTraitState& state)
{
    const bool is_new = (state.m_screen_mode == TraitScreenMode::pick_new);
    const bool is_creation = (state.m_is_char_creation == IsCharacterCreationTraitPick::yes);

    const MenuBrowser& browser =
        is_new
        ? state.m_browser_traits_avail
        : state.m_browser_traits_unavail;

    const std::vector<TraitId>& traits =
        is_new
        ? state.m_traits_avail
        : state.m_traits_unavail;

    json.field("screen", "trait");
    json.field("title", is_new ? state.m_title : std::string("Currently unavailable traits"));
    json.field("creation", is_creation);
    json.field("available", is_new);
    json.field("others", (int)(is_new ? state.m_traits_unavail : state.m_traits_avail).size());
    json.field("cancel", is_creation);
    json.field("y", browser.y());
    json.key("items").begin('[');

    for (size_t i = 0; i < traits.size(); ++i) {
        put_trait(json, traits[i], browser, (int)i);
    }

    json.end(']');
}

void put_removable_traits(Json& json, const RemoveTraitState& state)
{
    json.field("screen", "remove-trait");
    json.field("title", "Lose which trait?");
    json.field("cancel", false);
    json.field("y", state.m_browser.y());
    json.key("items").begin('[');

    for (size_t i = 0; i < state.m_traits_can_be_removed.size(); ++i) {
        put_trait(json, state.m_traits_can_be_removed[i], state.m_browser, (int)i);
    }

    json.end(']');
}

void put_name(Json& json, const EnterNameState& state)
{
    json.field("screen", "name");
    json.field("title", "What is your name?");
    json.field("value", state.m_current_str);
    json.field("max", (int)g_player_name_max_len);
    json.field("cancel", true);
}

void put_popup(Json& json, const popup::PopupState& state)
{
    json.field("title", state.m_title);
    put_paragraphs(json, {state.m_msg});

    if (const auto* const menu = dynamic_cast<const popup::MenuPopupState*>(&state)) {
        json.field("screen", "menu");
        json.field("y", menu->m_browser.y());
        json.field(
            "cancel",
            menu->m_show_cancel_hint == popup::MenuModeShowCancelHint::yes);
        json.key("items").begin('[');

        for (size_t i = 0; i < menu->m_menu_choices.size(); ++i) {
            json.begin('{');
            json.field("key", menu_key(menu->m_browser, (int)i));
            json.field("label", menu->m_menu_choices[i]);
            json.end('}');
        }

        json.end(']');
    }
    else if (const auto* const number = dynamic_cast<const popup::NumberQueryPopupState*>(&state)) {
        json.field("screen", "number");
        json.field("min", number->m_config.allowed_range.min);
        json.field("max", number->m_config.allowed_range.max);
        json.field("default", number->m_config.default_value);
        json.field("value", number->calc_input_str_number_only());
        json.field("cancel", true);
    }
    else {
        json.field("screen", "note");
        json.field("cancel", true);
    }
}

// The description of an item, a paragraph each (the game cuts it into lines
// for its own column).
std::vector<std::string> item_paragraphs(
    InvState& state,
    const item::Item& item,
    const ItemNameAttackInfo attack_info)
{
    const item::Item* const viewed = state.m_viewed_item;
    const ItemNameAttackInfo viewed_info = state.m_viewed_item_attack_info;

    state.m_viewed_item = &item;
    state.m_viewed_item_attack_info = attack_info;

    const std::vector<std::string> lines = state.make_detailed_descr_lines();

    state.m_viewed_item = viewed;
    state.m_viewed_item_attack_info = viewed_info;

    std::vector<std::string> paragraphs(1);

    for (const std::string& line : lines) {
        if (line.empty()) {
            paragraphs.emplace_back();
        }
        else {
            text_format::append_with_space(paragraphs.back(), line);
        }
    }

    return paragraphs;
}

const char* item_kind(const item::Item& item)
{
    switch (item.data().type) {
    case ItemType::melee_wpn:
    case ItemType::ranged_wpn:
        return "weapon";

    case ItemType::armor:
        return "armor";

    case ItemType::head_wear:
        return "head";

    default:
        return item.data().has_std_activate ? "use" : "other";
    }
}

void put_item(
    Json& json,
    InvState& state,
    const int idx,
    const item::Item* const item,
    const InvSlot* const slot,
    const ItemNameAttackInfo attack_info)
{
    json.begin('{');
    json.field("key", menu_key(state.m_browser, idx));

    if (slot) {
        json.field("slot", slot->name);
    }

    if (item) {
        // The same for this item on every screen.
        json.field("id", (int)(intptr_t)item);
        json.field(
            "label",
            text_format::first_to_upper(
                item->name(ItemNameType::plural, ItemNameInfo::yes, attack_info)));
        json.field("kind", item_kind(*item));
        json.field("throwable", (bool)item->data().ranged.is_throwable_wpn);

        const int weight_tot = map::g_player->m_inv.total_item_weight();

        if (weight_tot > 0) {
            json.field("weight", (item->weight() * 100) / weight_tot);
        }

        put_paragraphs(json, item_paragraphs(state, *item, attack_info));
    }

    json.end('}');
}

void put_inventory(Json& json, InvState& state)
{
    const Inventory& inv = map::g_player->m_inv;

    json.field("screen", "inventory");
    json.field("y", state.m_browser.y());

    const auto put_all = [&]() {
        json.key("items").begin('[');

        int idx = 0;

        for (const InvSlot& slot : inv.m_slots) {
            put_item(json, state, idx++, slot.item, &slot, ItemNameAttackInfo::main_attack_mode);
        }

        for (const item::Item* const item : inv.m_backpack) {
            put_item(json, state, idx++, item, nullptr, ItemNameAttackInfo::main_attack_mode);
        }

        json.end(']');
    };

    const auto put_filtered =
        [&](const std::vector<FilteredInvEntry>& entries, const auto& attack_info_for) {
            json.key("items").begin('[');

            int idx = 0;

            for (const FilteredInvEntry& entry : entries) {
                const InvSlot* const slot =
                    entry.is_slot
                    ? &inv.m_slots[entry.relative_idx]
                    : nullptr;

                const item::Item* const item =
                    slot
                    ? slot->item
                    : inv.m_backpack[entry.relative_idx];

                put_item(json, state, idx++, item, slot, attack_info_for(*item));
            }

            json.end(']');
        };

    const auto main_mode = [](const item::Item&) {
        return ItemNameAttackInfo::main_attack_mode;
    };

    if (const auto* const browse = dynamic_cast<const BrowseInv*>(&state)) {
        json.field("kind", "browse");
        json.field("title", "Inventory");
        json.field("cancel", true);
        json.field("allowed", browse->m_allow_inv_action);
        put_all();
    }
    else if (dynamic_cast<const Drop*>(&state)) {
        json.field("kind", "drop");
        json.field("title", "Drop which item?");
        json.field("cancel", true);
        put_all();
    }
    else if (const auto* const apply = dynamic_cast<const Apply*>(&state)) {
        json.field("kind", "apply");
        json.field("title", "Apply which item?");
        json.field("cancel", true);
        put_filtered(apply->m_filtered_backpack_indexes, main_mode);
    }
    else if (const auto* const equip = dynamic_cast<const Equip*>(&state)) {
        json.field("kind", "equip");
        json.field("cancel", true);

        std::string title;

        switch (equip->m_slot_to_equip.id) {
        case SlotId::wpn:
            title = "Wield which item?";
            break;

        case SlotId::wpn_alt:
            title = "Prepare which weapon?";
            break;

        case SlotId::body:
            title = "Wear which armor?";
            break;

        case SlotId::head:
            title = "Wear what on head?";
            break;

        case SlotId::END:
            break;
        }

        json.field("title", title);

        const bool is_weapon =
            (equip->m_slot_to_equip.id == SlotId::wpn) ||
            (equip->m_slot_to_equip.id == SlotId::wpn_alt);

        put_filtered(
            equip->m_filtered_backpack_indexes,
            [is_weapon](const item::Item& item) {
                if (!is_weapon) {
                    return ItemNameAttackInfo::none;
                }

                return (item.data().main_attack_mode == AttackMode::thrown)
                    ? ItemNameAttackInfo::melee
                    : ItemNameAttackInfo::main_attack_mode;
            });
    }
    else if (const auto* const throwing = dynamic_cast<const SelectThrow*>(&state)) {
        json.field("kind", "throw");
        json.field("title", "Throw which item?");
        json.field("cancel", true);
        put_filtered(throwing->m_filtered_inv, [](const item::Item&) {
            return ItemNameAttackInfo::thrown;
        });
    }
    else if (const auto* const identify = dynamic_cast<const SelectIdentify*>(&state)) {
        json.field("kind", "identify");
        json.field("title", "Identify which item?");
        json.field("cancel", false);
        put_filtered(identify->m_filtered_inv, main_mode);
    }
}

void put_spells(Json& json, const BrowseSpell& state)
{
    json.field("screen", "spells");
    json.field("title", "Known spells");
    json.field("cancel", true);
    json.field("y", state.m_browser.y());
    json.field("allowed", state.m_allow_cast);
    json.key("items").begin('[');

    int idx = 0;

    for (const Spell* const spell : ra::learned_spells()) {
        const SpellSkill skill = player_spells::spell_skill(spell->id());
        const Range cost = spell->cost_range(skill, map::g_player);

        json.begin('{');
        json.field("key", menu_key(state.m_browser, idx++));
        json.field("label", spell->name());

        if (cost.min > 0) {
            json.field(
                "cost",
                (spell->cost_type() == SpellCostType::spirit ? "SP " : "HP ") + cost.str());
        }

        if (spell->can_be_improved_with_skill()) {
            static const char* const levels[] = {"I", "II", "III", "IV"};

            json.field("skill", levels[std::clamp((int)skill, 0, 3)]);
        }

        if (spell->domain() != SpellDomain::END) {
            json.field("domain", spells::spell_domain_title(spell->domain()));
        }

        json.field("shock", std::string((size_t)spell->shock_type(), '*'));
        json.field("affordable", ra::can_afford_spell(*spell));
        json.field("forgotten", player_spells::is_spell_forgotten(spell->id()));
        put_paragraphs(json, spell->descr(skill, SpellSrc::learned));
        json.end('}');
    }

    json.end(']');
}

void put_manual(Json& json, const BrowseManual& state)
{
    // The same pages as the game makes, from its lines before it cuts them.
    const std::string delimiter(80, '-');

    s_manual_texts.clear();

    std::string title;

    const std::vector<std::string>& raw = state.m_raw_lines;

    for (size_t i = 0; i < raw.size(); ++i) {
        if (raw[i] == delimiter) {
            title = ((i + 1) < raw.size()) ? raw[i + 1] : "";
            i += 2;
        }
        else {
            s_manual_texts[title].push_back(raw[i]);
        }
    }

    json.field("screen", "manual");
    json.field("title", "Tome of Wisdom");
    json.field("cancel", true);
    json.field("y", state.m_browser.y());
    json.key("items").begin('[');

    for (size_t i = 0; i < state.m_pages.size(); ++i) {
        json.begin('{');
        json.field("key", menu_key(state.m_browser, (int)i));
        json.field("label", state.m_pages[i].title);
        json.end('}');
    }

    json.end(']');
}

void put_plain_lines(Json& json, const std::vector<std::string>& lines)
{
    json.key("text").begin('[');

    for (const std::string& line : lines) {
        json.begin('[');

        if (!line.empty()) {
            json.run(line, colors::text());
        }

        json.end(']');
    }

    json.end(']');
}

void put_page(Json& json, const char* kind, const std::string& title)
{
    json.field("screen", "page");
    json.field("kind", kind);
    json.field("title", title);
    json.field("cancel", true);
}

void put_highscores(Json& json, const BrowseHighscore& state)
{
    json.field("screen", "scores");
    json.field("title", "High scores");
    json.field("cancel", true);
    json.field("y", state.m_browser.y());
    json.key("items").begin('[');

    for (const HighscoreEntry& entry : state.m_entries) {
        json.begin('{');
        json.field("label", entry.name);
        json.field("date", entry.date);
        json.field("bg", player_bon::bg_title(entry.bg));
        json.field("level", entry.lvl);
        json.field("depth", entry.dlvl);
        json.field("turns", entry.turn_count);
        json.field("insanity", entry.ins);
        json.field("win", entry.is_win == IsWin::yes);
        json.field("score", entry.calculate_score());
        json.field("latest", entry.is_latest_entry);
        json.end('}');
    }

    json.end(']');
}

void put_options(Json& json, const OptionsSubmenuState& state)
{
    static const char* const titles[] = {"Video", "Audio", "Input", "Gameplay"};

    const auto submenu = (size_t)ra::current_options_submenu();

    json.field("screen", "options");
    json.field("title", (submenu < std::size(titles)) ? titles[submenu] : "Options");
    json.field("cancel", true);
    json.field("y", state.m_browser.y());
    json.key("items").begin('[');

    for (const config::Option* const option : ra::current_options()) {
        json.begin('{');
        json.field("label", option->name());
        json.field("value", option->value_str());
        put_paragraphs(json, {option->descr()});
        json.end('}');
    }

    json.end(']');
}

const char* marker_kind(const MarkerState& state)
{
    if (dynamic_cast<const Viewing*>(&state)) {
        return "look";
    }

    if (dynamic_cast<const Aiming*>(&state)) {
        return "fire";
    }

    if (dynamic_cast<const AimingMeleeWpn*>(&state)) {
        return "attack";
    }

    if (dynamic_cast<const Throwing*>(&state)) {
        return "throw";
    }

    if (dynamic_cast<const ThrowingExplosive*>(&state)) {
        return "explosive";
    }

    if (dynamic_cast<const CtrlTele*>(&state)) {
        return "teleport";
    }

    if (dynamic_cast<const CtrlObj*>(&state)) {
        return "control";
    }

    return "other";
}

void put_marker(Json& json, const MarkerState& state)
{
    json.field("screen", "marker");
    json.field("kind", marker_kind(state));
    json.key("mark").begin('[').value(state.m_pos.x).value(state.m_pos.y).end(']');

    const actor::Actor* const actor =
        map::is_pos_inside_map(state.m_pos)
        ? map::living_actor_at(state.m_pos)
        : nullptr;

    json.field(
        "creature",
        actor && !actor::is_player(actor) && actor::can_player_see_actor(*actor));

    // Other targets to step to, nearest first.
    std::vector<P> targets;

    for (const actor::Actor* const foe : actor::seen_foes(*map::g_player)) {
        targets.push_back(foe->m_pos);
    }

    const P origin = map::g_player->m_pos;

    std::stable_sort(
        std::begin(targets),
        std::end(targets),
        [&origin](const P& a, const P& b) {
            return king_dist(origin, a) < king_dist(origin, b);
        });

    json.key("targets").begin('[');

    for (const P& p : targets) {
        json.begin('[').value(p.x).value(p.y).end(']');
    }

    json.end(']');
}

void put_query(Json& json)
{
    switch (s_query) {
    case Query::yes_or_no:
        json.field("query", "yes-no");

        if (s_query_special_key) {
            json.field("special", key_str(*s_query_special_key));
        }
        break;

    case Query::dir:
        json.field("query", "dir");
        json.field("center", s_is_query_center_allowed);
        break;

    case Query::more:
        json.field("query", "more");
        break;

    case Query::letter:
        json.field("query", "letter");
        break;

    case Query::any_key:
    case Query::confirm:
        json.field("query", "key");
        break;

    case Query::none:
        break;
    }
}

void put_view_actor(Json& json, const ViewActorDescr& state)
{
    put_page(json, "creature", state.title());

    json.key("text").begin('[');

    for (const ra::DrawnText& text : ra::drawn_texts()) {
        if ((text.panel == Panel::info_screen_content) && !text.str.empty()) {
            json.lines(text.str, text.color);
        }
    }

    json.end(']');
}

void put_win(Json& json)
{
    put_page(json, "win", "");

    // Lines that follow each other are one paragraph.
    std::vector<std::string> paragraphs;

    int last_y = -2;

    for (const ra::DrawnText& text : ra::drawn_texts()) {
        if ((text.panel != Panel::screen) || (text.str == common_text::g_confirm_hint)) {
            continue;
        }

        if (text.pos.y != (last_y + 1)) {
            paragraphs.emplace_back();
        }

        text_format::append_with_space(paragraphs.back(), text.str);

        last_y = text.pos.y;
    }

    put_plain_lines(json, paragraphs);
}

void put_state(Json& json, State& state)
{
    switch (state.id()) {
    case StateId::main_menu:
        put_main_menu(json, static_cast<const MainMenuState&>(state));
        break;

    case StateId::pick_background:
        put_backgrounds(json, static_cast<const PickBgState&>(state));
        break;

    case StateId::pick_background_occultist:
        put_domains(json, static_cast<const PickOccultistBgState&>(state));
        break;

    case StateId::pick_trait:
        put_traits(json, static_cast<const PickTraitState&>(state));
        break;

    case StateId::remove_trait:
        put_removable_traits(json, static_cast<const RemoveTraitState&>(state));
        break;

    case StateId::pick_name:
        put_name(json, static_cast<const EnterNameState&>(state));
        break;

    case StateId::popup:
        put_popup(json, static_cast<const popup::PopupState&>(state));
        break;

    case StateId::inventory:
        put_inventory(json, static_cast<InvState&>(state));
        break;

    case StateId::browse_spells:
        put_spells(json, static_cast<const BrowseSpell&>(state));
        break;

    case StateId::manual:
        put_manual(json, static_cast<const BrowseManual&>(state));
        break;

    case StateId::manual_page: {
        const ManualPage& page = static_cast<const BrowseManualPage&>(state).m_page;

        put_page(json, "manual", page.title);
        put_plain_lines(json, s_manual_texts[page.title]);
    } break;

    case StateId::player_character_descr:
        put_page(json, "character", "Character description");
        put_colored_lines(json, static_cast<const CharacterDescr&>(state).m_lines);
        break;

    case StateId::game_over_summary:
        put_page(json, "summary", "Game summary");
        put_colored_lines(json, static_cast<const GameOverSummary&>(state).m_lines);
        break;

    case StateId::browse_highscore_entry:
        put_page(json, "score", "Game summary");
        put_plain_lines(json, static_cast<const BrowseHighscoreEntry&>(state).m_lines);
        break;

    case StateId::message_history: {
        put_page(json, "messages", "Message history");

        std::vector<ColoredString> lines;

        for (const Msg& msg : static_cast<const MsgHistoryState&>(state).m_history) {
            lines.emplace_back(msg.text_with_repeats(), msg.color());
        }

        put_colored_lines(json, lines);
    } break;

    case StateId::view_actor:
        put_view_actor(json, static_cast<const ViewActorDescr&>(state));
        break;

    case StateId::win_game:
        put_win(json);
        break;

    case StateId::highscore:
        put_highscores(json, static_cast<const BrowseHighscore&>(state));
        break;

    case StateId::options:
        json.field("screen", "option-groups");
        json.field("title", "Options");
        json.field("cancel", true);
        json.field("y", static_cast<const OptionsState&>(state).m_browser.y());
        break;

    case StateId::options_submenu:
        put_options(json, static_cast<const OptionsSubmenuState&>(state));
        break;

    case StateId::view_minimap:
        json.field("screen", "minimap");
        json.field("cancel", true);
        break;

    case StateId::marker:
        put_marker(json, static_cast<const MarkerState&>(state));
        put_query(json);
        break;

    case StateId::game:
        json.field("screen", "map");
        put_query(json);
        break;

    default:
        json.field("screen", "other");
        break;
    }
}

// The list that picks with Return on the current screen.
MenuBrowser* current_browser(State& state)
{
    switch (state.id()) {
    case StateId::main_menu:
        return &static_cast<MainMenuState&>(state).m_browser;

    case StateId::pick_background:
        return &static_cast<PickBgState&>(state).m_browser;

    case StateId::pick_background_occultist:
        return &static_cast<PickOccultistBgState&>(state).m_browser;

    case StateId::pick_trait: {
        auto& pick = static_cast<PickTraitState&>(state);

        return (pick.m_screen_mode == TraitScreenMode::pick_new)
            ? &pick.m_browser_traits_avail
            : &pick.m_browser_traits_unavail;
    }

    case StateId::remove_trait:
        return &static_cast<RemoveTraitState&>(state).m_browser;

    case StateId::popup: {
        auto* const menu = dynamic_cast<popup::MenuPopupState*>(&state);

        return menu ? &menu->m_browser : nullptr;
    }

    case StateId::inventory:
        return &static_cast<InvState&>(state).m_browser;

    case StateId::browse_spells:
        return &static_cast<BrowseSpell&>(state).m_browser;

    case StateId::manual:
        return &static_cast<BrowseManual&>(state).m_browser;

    case StateId::highscore:
        return &static_cast<BrowseHighscore&>(state).m_browser;

    case StateId::options:
        return &static_cast<OptionsState&>(state).m_browser;

    case StateId::options_submenu:
        return &static_cast<OptionsSubmenuState&>(state).m_browser;

    default:
        return nullptr;
    }
}

}  // namespace

// -----------------------------------------------------------------------------
// Wrappers in front of the game's own functions (build.sh, --wrap)
// -----------------------------------------------------------------------------
#define RA_WRAP(ret, name, mangled, args)  \
    ret real_##name args asm("__real_" mangled); \
    ret wrap_##name args asm("__wrap_" mangled); \
    ret wrap_##name args

// The standard library is libc++ in both builds, with another name for its
// namespace in Emscripten's.
#ifdef __EMSCRIPTEN__
#define RA_YES_OR_NO "_ZN5query9yes_or_noENSt3__28optionalIcEE16AllowSpaceCancel"
#else
#define RA_YES_OR_NO "_ZN5query9yes_or_noENSt3__18optionalIcEE16AllowSpaceCancel"
#endif

RA_WRAP(
    BinaryAnswer,
    yes_or_no,
    RA_YES_OR_NO,
    (const std::optional<char> special_key, const AllowSpaceCancel allow_space_cancel))
{
    s_query = Query::yes_or_no;
    s_query_special_key = special_key;

    const BinaryAnswer answer = real_yes_or_no(special_key, allow_space_cancel);

    s_query = Query::none;

    return answer;
}

RA_WRAP(Dir, dir, "_ZN5query3dirE11AllowCenter", (const AllowCenter allow_center))
{
    s_query = Query::dir;
    s_is_query_center_allowed = (allow_center == AllowCenter::yes);

    const Dir dir = real_dir(allow_center);

    s_query = Query::none;

    return dir;
}

RA_WRAP(void, msg_more, "_ZN5query17wait_for_msg_moreEv", ())
{
    s_query = Query::more;

    real_msg_more();

    s_query = Query::none;
}

RA_WRAP(void, key_press, "_ZN5query18wait_for_key_pressEv", ())
{
    s_query = Query::any_key;

    real_key_press();

    s_query = Query::none;
}

RA_WRAP(void, confirm, "_ZN5query16wait_for_confirmEv", ())
{
    s_query = Query::confirm;

    real_confirm();

    s_query = Query::none;
}

RA_WRAP(io::InputData, letter, "_ZN5query6letterEb", (const bool accept_enter))
{
    s_query = Query::letter;

    const io::InputData input = real_letter(accept_enter);

    s_query = Query::none;

    return input;
}

// How many squares a command moves the marker, and where to; 0: none.
static int marker_steps(const GameCmd cmd, Dir& dir)
{
    static const Dir dirs[] = {
        Dir::right,
        Dir::down,
        Dir::left,
        Dir::up,
        Dir::up_right,
        Dir::down_right,
        Dir::down_left,
        Dir::up_left};

    const int idx = (int)cmd - (int)GameCmd::right;

    if ((idx < 0) || (idx >= 16)) {
        return 0;
    }

    dir = dirs[idx % 8];

    return (idx < 8) ? 1 : 5;
}

// A command chosen by name goes in here, past the keys of the player's input
// mode.
RA_WRAP(
    GameCmd,
    to_cmd,
    "_ZN13game_commands6to_cmdERKN2io9InputDataE",
    (const io::InputData& input))
{
    const GameCmd cmd =
        ((input.key & ~0xFFFF) == ra::g_cmd_key)
        ? (GameCmd)(input.key & 0xFFFF)
        : real_to_cmd(input);

    // Off the map, this marker would read a terrain that is not there
    // (CtrlObj::set_terrain); the others allow for it.
    if (!states::is_empty()) {
        const auto* const marker = dynamic_cast<const CtrlObj*>(states::current_state());

        Dir dir = Dir::center;

        const int nr_steps = marker ? marker_steps(cmd, dir) : 0;

        if ((nr_steps > 0) &&
            !map::is_pos_inside_map(marker->m_pos + dir_utils::offset(dir).scaled_up(nr_steps))) {
            return GameCmd::none;
        }
    }

    return cmd;
}

// The random numbers of a new session. In tests the host gives the seed.
RA_WRAP(void, seed, "_ZN3rnd4seedEv", ())
{
    rnd::seed(ra::host::seed());
}

// -----------------------------------------------------------------------------
// ra
// -----------------------------------------------------------------------------
namespace ra
{
std::string describe(const bool is_waiting)
{
    Json json;

    json.begin('{');

    const bool is_playing =
        states::contains_state(StateId::game) &&
        map::g_player &&
        (map::w() > 0);

    json.field("playing", is_playing);
    json.field("keys", input_mode_name());

    State* const state = states::is_empty() ? nullptr : states::current_state();

    if (is_waiting && state) {
        put_state(json, *state);
    }

    // The game has a character before it has a map (character creation).
    if (is_playing && !states::contains_state(StateId::pick_name)) {
        put_character(json);
        put_surroundings(json);
        put_log(json);

        if (is_waiting) {
            put_history(json);
        }
    }

    json.end('}');

    return json.str();
}

void forget_history()
{
    s_nr_history_told = 0;
}

bool to_input(const Event& event, io::InputData& input)
{
    input = {};

    State* const state = states::is_empty() ? nullptr : states::current_state();

    switch (event.type) {
    case EventType::none:
        return false;

    case EventType::key:
        input.key = event.a;
        input.is_shift_held = (event.b & mod_shift) != 0;
        input.is_ctrl_held = (event.b & mod_ctrl) != 0;
        input.is_alt_held = (event.b & mod_alt) != 0;
        return true;

    case EventType::cmd:
        input.key = g_cmd_key | event.a;
        return true;

    case EventType::pick: {
        MenuBrowser* const browser = state ? current_browser(*state) : nullptr;

        if (!browser || (event.a < 0) || (event.a >= browser->nr_items_tot())) {
            return false;
        }

        browser->set_y(event.a);

        input.key = event.b;
        return true;
    }

    case EventType::mark: {
        auto* const marker = dynamic_cast<MarkerState*>(state);

        const P target(event.a, event.b);

        if (!marker || !map::is_pos_inside_map(target)) {
            return false;
        }

        // The last step is the game's own, which also looks at what is there.
        marker->m_pos = target - dir_utils::offset(Dir::right);

        input.key = g_cmd_key | (int)GameCmd::right;
        return true;
    }

    case EventType::redraw:
    case EventType::resize:
        // Not input (io.cpp).
        return false;
    }

    return false;
}

}  // namespace ra
