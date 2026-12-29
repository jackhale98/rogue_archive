// SPDX-License-Identifier: CC-BY-SA-3.0
//
// Rogue Archive's view of what Cataclysm: Dark Days Ahead asks the player,
// for phones: the menu, question, item list or text the game waits in, as
// data, and the player's answer back into it. Everything comes from the
// game's own structures, so a screen nobody has reached by playing works too.
//
// As in rogue-archive-web.cpp, upstream's functions are wrapped at link time
// (wasm-ld --wrap): each wrapper notes which screen is up, then calls the
// real function.
//
//   uilist::query                      every list menu
//   query_popup::query_once            every question and message box
//   string_input_popup::query_string, string_input_popup_imgui::query,
//   number_input_popup::query          typed text and numbers
//   inventory_selector::get_input      every item list (inventory, pick up,
//                                      drop, wear, compare, insert...)
//   draw_item_info, scrollable_text    texts to read
//   game::inventory_item_menu          the item a menu of actions is about
//   main_menu::opening_screen          the main menu (rogue-archive-web.cpp)
//   ImGui::Begin                       (display only) the note while time
//                                      passes, out of the way where the page
//                                      shows it itself
//
// An answer goes back as if the player had pressed the key: an action of the
// keybinding context the game waits in (ra_answer_action, used for every
// button), or a choice in the menu on show (ra_answer_choice, ra_answer_count,
// ra_answer_text), which first puts the menu's own cursor on it. The game
// takes it at its next look at the keyboard, on its own stack.
//
// Compiled with -fno-access-control: the menus' contents are private members.
#include <emscripten/emscripten.h>

#include <algorithm>
#include <deque>
#include <functional>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include <SDL_events.h>
#include <SDL_mouse.h>

#include "action.h"
#include "avatar.h"
#include "cata_imgui.h"
#include "cata_utility.h"
#include "bodypart.h"
#include "color.h"
#include "display.h"
#include "flag.h"
#include "game.h"
#include "input.h"
#include "input_context.h"
#include "input_popup.h"
#include "inventory_ui.h"
#include "item.h"
#include "item_category.h"
#include "item_location.h"
#include "main_menu.h"
#include "map.h"
#include "messages.h"
#include "move_mode.h"
#include "output.h"
#include "panels.h"
#include "popup.h"
#include "string_input_popup.h"
#include "uilist.h"
#include "veh_type.h"
#include "vehicle.h"
#include "vpart_position.h"
#include "widget.h"
#include "worldfactory.h"
#include "third-party/imgui/imgui.h"

#include "rogue-archive.h"

static const efftype_id effect_bite( "bite" );
static const efftype_id effect_bleed( "bleed" );
static const efftype_id effect_infected( "infected" );

// inventory_ui.cpp keeps this to itself (tests/conformance/upstream-drift.ts
// checks that it stays the same).
struct inventory_input {
    std::string action;
    int ch = 0;
    inventory_entry *entry;
};

namespace
{

enum class kind {
    list,
    question,
    text,
    imgui_text,
    imgui_int,
    imgui_float,
    items,
    reading
};

struct screen_up {
    kind what;
    void *self;
    int id;
    // Texts to read: what is on show.
    std::string title;
    std::string body;
};

std::vector<screen_up> screens;
int next_id = 1;
/** The screen that closed last: menus shown again and again keep their id. */
const void *last_self = nullptr;
int last_id = 0;
size_t last_digest = 0;

/** Items whose menu of actions is up (game::inventory_item_menu). */
std::vector<item_location> item_menus;

// The player's answer, until the game has read it: usually one key; typed
// text is a few.
struct answer {
    const input_context *ctxt;
    std::string action;
    input_event event;
    /** Run on the game's stack just before the action is returned. */
    std::function<void()> before;
};
std::deque<answer> answers;
/** The entry of an item list the player chose (get_input hands it over). */
int answer_entry = -1;

struct on_show {
    on_show( kind what, void *self, size_t digest, const std::string &title = std::string(),
             const std::string &body = std::string() ) : digest( digest ) {
        const bool same = self == last_self && digest == last_digest;
        screens.push_back( { what, self, same ? last_id : next_id++, title, body } );
    }
    ~on_show() {
        last_self = screens.back().self;
        last_id = screens.back().id;
        last_digest = digest;
        screens.pop_back();
    }
    on_show( const on_show & ) = delete;
    on_show &operator=( const on_show & ) = delete;
    size_t digest;
};

size_t digest_of( const uilist &menu )
{
    size_t digest = std::hash<std::string>()( menu.title + menu.text );
    for( const uilist_entry &entry : menu.entries ) {
        digest = digest * 31 + std::hash<std::string>()( entry.txt );
    }
    return digest;
}


/** What a key types: nothing (0: Esc, an arrow), a character (1) or a letter (2). */
int types( const input_event &event )
{
    const int key = event.get_first_input();
    if( ( key >= 'a' && key <= 'z' ) || ( key >= 'A' && key <= 'Z' ) ) {
        return 2;
    }
    return key >= ' ' && key < 0x7f ? 1 : 0;
}

/**
 * The key event a player would send for an action. Several screens look at the
 * character typed before the action it stands for, and take it for one of
 * their entries (q for the item with that letter, not for Back): so, of the
 * keys bound to it that fit, the first that types nothing if there is one,
 * and a letter only if there is no other.
 */
input_event event_for( const input_context &ctxt, const std::string &action,
                       const std::function<bool( const input_event & )> &fits = nullptr )
{
    std::optional<input_event> best;
    for( const input_event &event : ctxt.keys_bound_to( action, -1, false ) ) {
        if( ( !fits || fits( event ) ) && ( !best || types( event ) < types( *best ) ) ) {
            best = event;
        }
    }
    if( best ) {
        return *best;
    }
    if( fits ) {
        // "Capital letter only" questions: the bound letter, typed with Shift.
        for( const input_event &event : ctxt.keys_bound_to( action, -1 ) ) {
            const int letter = event.get_first_input();
            if( letter >= 'a' && letter <= 'z' ) {
                return input_event( letter - 'a' + 'A', input_event_t::keyboard_char );
            }
        }
    }
    // Unbound (or "any key"): a space, which no menu uses as a letter.
    return input_event( ' ', input_event_t::keyboard_char );
}

/** The key as the game names it, or "". */
std::string key_name( const input_context &ctxt, const std::string &action,
                      const std::function<bool( const input_event & )> &fits = nullptr )
{
    const std::vector<input_event> events = ctxt.keys_bound_to( action, -1 );
    // A plain character if there is one (Space, "y"), else the first.
    const input_event *best = nullptr;
    for( const input_event &event : events ) {
        if( fits && !fits( event ) ) {
            continue;
        }
        if( !best ) {
            best = &event;
        }
        if( event.modifiers.empty() && event.get_first_input() > ' ' && event.get_first_input() < 0x7f ) {
            best = &event;
            break;
        }
    }
    return best ? best->short_description() : std::string();
}

// Actions every context has, or that only move a cursor: the page has its
// own way to do these (the pad, tapping, scrolling).
const std::set<std::string> plumbing = {
    "ANY_INPUT", "COORDINATE", "MOUSE_MOVE", "SELECT", "SEC_SELECT", "CLICK_AND_DRAG", "TIMEOUT",
    "toggle_language_to_en", "HELP_KEYBINDINGS", "SCROLL_UP", "SCROLL_DOWN", "SCROLLBAR_MOVE",
    "MOUSE_DRAG", "toggle_fullscreen",
};

void member( std::string &out, const char *name, const std::string &value )
{
    if( value.empty() ) {
        return;
    }
    out += ",\"";
    out += name;
    out += "\":";
    ra_json_string( out, value );
}

std::string trimmed( std::string text )
{
    while( !text.empty() && ( text.back() == '\n' || text.back() == ' ' ) ) {
        text.pop_back();
    }
    return text;
}

/** [{"id","name","key"}...]: what the context can do, in the order the game registers it. */
void write_actions( std::string &out, const input_context &ctxt,
                    const std::set<std::string> &without = {} )
{
    out += ",\"actions\":[";
    std::set<std::string> seen;
    for( const std::string &action : ctxt.registered_actions ) {
        if( plumbing.count( action ) || without.count( action ) || !seen.insert( action ).second ) {
            continue;
        }
        if( seen.size() > 1 ) {
            out += ',';
        }
        out += "{\"id\":";
        ra_json_string( out, action );
        member( out, "name", ctxt.get_action_name( action ) );
        member( out, "key", key_name( ctxt, action ) );
        out += '}';
    }
    out += ']';
}

void write_list( std::string &out, const uilist &menu )
{
    out += "\"kind\":\"list\"";
    std::string title = trimmed( menu.title );
    std::string text = trimmed( menu.text );
    // A menu of what to do with an item shows the item next to it.
    if( !item_menus.empty() && item_menus.back() ) {
        const item &it = *item_menus.back();
        if( title.empty() ) {
            title = it.tname();
        }
        text = trimmed( text.empty() ? it.info( true ) : text + "\n" + it.info( true ) );
    }
    member( out, "title", title );
    member( out, "text", text );
    member( out, "footer", trimmed( menu.footer_text ) );
    if( menu.callback != nullptr ) {
        // Something is drawn beside the list (a spell's or a style's details).
        uilist_callback *callback = menu.callback;
        if( callback->desired_extra_space_left() > 0.0f || callback->desired_extra_space_right() > 0.0f ) {
            out += ",\"beside\":true";
        }
    }
    if( !menu.allow_cancel ) {
        out += ",\"insists\":true";
    }
    if( menu.filtering && menu.entries.size() > 12 ) {
        member( out, "find", menu.filter.empty() ? " " : menu.filter );
    }
    if( !menu.categories.empty() ) {
        out += ",\"categories\":[";
        for( size_t i = 0; i < menu.categories.size(); ++i ) {
            out += i ? "," : "";
            ra_json_string( out, remove_color_tags( menu.categories[i].second ) );
        }
        out += "],\"category\":" + std::to_string( menu.current_category );
    }
    out += ",\"items\":[";
    bool first = true;
    for( const int index : menu.fentries ) {
        const uilist_entry &entry = menu.entries[index];
        out += first ? "{\"i\":" : ",{\"i\":";
        first = false;
        out += std::to_string( index );
        const std::string label = trimmed( entry.txt );
        const bool plain = entry.enabled || entry.force_color;
        out += ",\"label\":";
        // The entry's own colour, unless it is the menu's ordinary one.
        ra_json_string( out, plain && !( entry.text_color == menu.text_color ) &&
                        !( entry.text_color == c_light_gray ) && !( entry.text_color == c_unset ) ?
                        colorize( label, entry.text_color ) : label );
        if( entry.hotkey.has_value() && entry.hotkey.value() != input_event() ) {
            member( out, "key", entry.hotkey.value().short_description() );
        }
        member( out, "column", trimmed( entry.ctxt ) );
        if( menu.desc_enabled ) {
            member( out, "detail", trimmed( entry.desc ) );
        }
        if( !entry.enabled && !menu.allow_disabled ) {
            out += ",\"off\":true";
        }
        if( index == menu.selected ) {
            out += ",\"current\":true";
        }
        out += '}';
    }
    out += ']';
    // In these two the extra actions are shortcuts for the rows themselves
    // (and, for item actions, for every action any item could have).
    const bool shortcuts = menu.input_category == "ITEM_ACTIONS" || menu.input_category == "VEHICLE";
    if( !menu.additional_actions.empty() && !shortcuts ) {
        out += ",\"actions\":[";
        first = true;
        input_context ctxt( menu.input_category );
        for( const std::pair<std::string, translation> &action : menu.additional_actions ) {
            if( plumbing.count( action.first ) || action.first == "RIGHT" || action.first == "LEFT" ||
                action.first.rfind( "SCROLL_", 0 ) == 0 || action.first.rfind( "PAGE_", 0 ) == 0 ) {
                continue;
            }
            const std::string name = action.second.translated();
            out += first ? "{\"id\":" : ",{\"id\":";
            first = false;
            ra_json_string( out, action.first );
            member( out, "name", name.empty() ? ctxt.get_action_name( action.first ) : name );
            member( out, "key", key_name( ctxt, action.first ) );
            out += '}';
        }
        out += ']';
    }
}

void write_question( std::string &out, const query_popup &popup )
{
    out += "\"kind\":\"question\"";
    member( out, "text", trimmed( popup.text ) );
    if( popup.anykey ) {
        out += ",\"anykey\":true";
    }
    if( !popup.cancel ) {
        out += ",\"insists\":true";
    }
    const input_context ctxt( popup.category, popup.pref_kbd_mode );
    out += ",\"items\":[";
    for( size_t i = 0; i < popup.options.size(); ++i ) {
        const query_popup::query_option &option = popup.options[i];
        out += i ? ",{\"i\":" : "{\"i\":";
        out += std::to_string( i );
        member( out, "id", option.action );
        member( out, "label", ctxt.get_action_name( option.action ) );
        member( out, "key", key_name( ctxt, option.action, option.filter ) );
        if( i == popup.cur ) {
            out += ",\"current\":true";
        }
        out += '}';
    }
    out += ']';
}

void write_text( std::string &out, const string_input_popup &popup )
{
    out += "\"kind\":\"text\"";
    member( out, "title", trimmed( popup._title ) );
    member( out, "text", trimmed( popup._description ) );
    member( out, "value", popup._text );
    if( popup._only_digits ) {
        out += ",\"numeric\":true";
    }
    if( popup._max_length > 0 ) {
        out += ",\"max\":" + std::to_string( popup._max_length );
    }
}

void write_input_popup( std::string &out, const input_popup &popup, const std::string &value,
                        bool numeric )
{
    out += "\"kind\":\"text\"";
    member( out, "title", trimmed( popup.label ) );
    member( out, "text", trimmed( popup.description ) );
    member( out, "value", value );
    if( numeric ) {
        out += ",\"numeric\":true";
    }
    if( popup.max_input_length > 0 ) {
        out += ",\"max\":" + std::to_string( popup.max_input_length );
    }
}

/** Every entry on show, column by column, in order. Entries are numbered in this order. */
std::vector<std::pair<inventory_column *, inventory_entry *>> entries_of( const inventory_selector &menu )
{
    std::vector<std::pair<inventory_column *, inventory_entry *>> result;
    for( inventory_column *column : menu.get_visible_columns() ) {
        // The marked items again, as a column of their own: the marks show them.
        if( !column->allows_selecting() ) {
            continue;
        }
        for( inventory_entry &entry : column->entries ) {
            if( entry ) {
                result.emplace_back( column, &entry );
            }
        }
    }
    return result;
}

void write_items( std::string &out, inventory_selector &menu )
{
    const bool many = dynamic_cast<const inventory_multiselector *>( &menu ) != nullptr;
    out += many ? "\"kind\":\"items\",\"many\":true" : "\"kind\":\"items\"";
    member( out, "title", trimmed( menu.title ) );
    member( out, "text", trimmed( menu.hint ) );
    if( const inventory_examiner *looking = dynamic_cast<const inventory_examiner *>( &menu ) ) {
        member( out, "about", looking->parent_item ? looking->parent_item->tname() : std::string() );
    }
    if( menu.display_stats ) {
        out += ",\"stats\":[";
        bool first = true;
        for( const std::string &line : menu.get_stats() ) {
            const std::string text = trimmed( line );
            if( !remove_color_tags( text ).empty() ) {
                out += first ? "" : ",";
                first = false;
                ra_json_string( out, text );
            }
        }
        out += ']';
    }
    if( !menu.filter.empty() ) {
        member( out, "find", menu.filter );
    }
    const inventory_entry &current = menu.get_active_column().get_highlighted();
    out += ",\"items\":[";
    int index = 0;
    bool first = true;
    std::string group;
    for( const std::pair<inventory_column *, inventory_entry *> &shown : entries_of( menu ) ) {
        inventory_column &column = *shown.first;
        inventory_entry &entry = *shown.second;
        const inventory_selector_preset &preset = column.preset;
        const int i = index++;
        if( entry.is_category() ) {
            const item_category *category = entry.get_category_ptr();
            group = category ? category->name_header() : std::string();
            continue;
        }
        out += first ? "{\"i\":" : ",{\"i\":";
        first = false;
        out += std::to_string( i );
        member( out, "group", group );
        const inventory_entry::entry_cell_cache_t &cells = entry.get_entry_cell_cache( preset );
        out += ",\"label\":";
        ra_json_string( out, cells.text.empty() ? std::string() : colorize( cells.text[0], cells.color ) );
        const int letter = entry.get_invlet();
        if( letter > ' ' && letter < 0x7f && menu.use_invlet ) {
            member( out, "key", std::string( 1, static_cast<char>( letter ) ) );
        }
        const std::string denial = entry.denial.has_value() ? *entry.denial : std::string();
        std::string detail;
        if( denial.empty() ) {
            for( size_t cell = 1; cell < cells.text.size() && cell < preset.cells.size(); ++cell ) {
                const std::string text = trimmed( cells.text[cell] );
                if( remove_color_tags( text ).empty() ||
                    ( !preset.cells[cell].stub.empty() && text == preset.cells[cell].stub ) ) {
                    continue;
                }
                if( !detail.empty() ) {
                    detail += " · ";
                }
                const std::string name = preset.cells[cell].title;
                detail += name.empty() ? text : name + " " + text;
            }
        }
        member( out, "detail", detail );
        if( !entry.is_selectable() ) {
            out += ",\"off\":";
            ra_json_string( out, denial.empty() ? " " : remove_color_tags( denial ) );
        }
        const size_t depth = column.get_entry_indent( entry );
        if( depth > 0 && entry.indent > 0 ) {
            out += ",\"depth\":" + std::to_string( entry.indent );
        }
        if( entry.chevron ) {
            out += entry.collapsed ? ",\"open\":false" : ",\"open\":true";
        }
        if( many ) {
            out += ",\"count\":" + std::to_string( entry.chosen_count );
            out += ",\"max\":" + std::to_string( entry.get_available_count() );
        }
        if( &entry == &current ) {
            out += ",\"current\":true";
        }
        out += '}';
    }
    out += ']';
}

/** Whether the screen on top is the one the game waits in (it may have opened another over it). */
bool is_waiting( const screen_up &screen, const input_context &ctxt )
{
    switch( screen.what ) {
        case kind::list:
            return ctxt.category == static_cast<const uilist *>( screen.self )->input_category;
        case kind::question:
            return ctxt.category == static_cast<const query_popup *>( screen.self )->category;
        case kind::text:
            return ctxt.category == "STRING_INPUT" ||
                   &ctxt == static_cast<const string_input_popup *>( screen.self )->ctxt;
        case kind::imgui_text:
            return &ctxt == &static_cast<const string_input_popup_imgui *>( screen.self )->ctxt;
        case kind::imgui_int:
            return &ctxt == &static_cast<const number_input_popup<int> *>( screen.self )->ctxt;
        case kind::imgui_float:
            return &ctxt == &static_cast<const number_input_popup<float> *>( screen.self )->ctxt;
        case kind::items:
            return &ctxt == &static_cast<const inventory_selector *>( screen.self )->ctxt;
        case kind::reading:
            return ctxt.category == "SCROLLABLE_TEXT" || ctxt.category == "default";
    }
    return false;
}

/** The screen the game waits in, if it is one of those above. */
screen_up *current_screen( const input_context &ctxt )
{
    return !screens.empty() && is_waiting( screens.back(), ctxt ) ? &screens.back() : nullptr;
}

/** What is within reach, worked out when the turn or the place changes: it looks at a lot. */
struct surroundings {
    bool controls = false;
    bool pick_up = false;
    bool close = false;
    bool examine = false;
    bool butcher = false;
    bool pulp = false;
    bool up = false;
    bool down = false;
};

const surroundings &within_reach()
{
    static surroundings near;
    static int at_moves = -1;
    static int at_messages = -1;
    static tripoint_abs_ms at_place;
    const avatar &u = get_avatar();
    // Moves since the last save go up with every action that takes time; a
    // new message covers the rest (a door someone else opened).
    const int moves = g->get_moves_since_last_save();
    const int messages = static_cast<int>( Messages::size() );
    if( moves == at_moves && messages == at_messages && u.pos_abs() == at_place ) {
        return near;
    }
    at_moves = moves;
    at_messages = messages;
    at_place = u.pos_abs();
    near = surroundings();
    map &here = get_map();
    const tripoint_bub_ms at = u.pos_bub( here );
    for( const tripoint_bub_ms &p : here.points_in_radius( at, 1 ) ) {
        if( const optional_vpart_position vp = here.veh_at( p ) ) {
            near.controls = near.controls || vp.part_with_feature( "CONTROLS", true ).has_value();
            const std::optional<vpart_reference> cargo = vp.cargo();
            near.pick_up = near.pick_up || ( cargo && !cargo->items().empty() );
        }
        near.pick_up = near.pick_up || can_interact_at( ACTION_PICKUP, here, p );
        // A corpse that will rise again unless it is smashed (avatar::smash's own test).
        if( !near.pulp && u.sees( here, p ) ) {
            for( const item &it : here.i_at( p ) ) {
                near.pulp = near.pulp || it.can_revive();
            }
        }
        if( p != at ) {
            near.close = near.close || can_interact_at( ACTION_CLOSE, here, p );
            near.examine = near.examine || can_interact_at( ACTION_EXAMINE, here, p );
        }
    }
    near.butcher = can_interact_at( ACTION_BUTCHER, here, at );
    near.up = can_interact_at( ACTION_MOVE_UP, here, at );
    near.down = can_interact_at( ACTION_MOVE_DOWN, here, at );
    return near;
}

/**
 * What suits the moment on the map, the most pressing first, by upstream's
 * own rules: its Android version puts the same actions on its shortcut bar
 * (sdltiles.cpp CheckMessages, ANDROID_SHORTCUT_AUTOADD).
 */
std::vector<action_id> suggestions()
{
    std::vector<action_id> now;
    avatar &u = get_avatar();
    const surroundings &near = within_reach();
    // Safe mode stopped the player: a creature came into view.
    if( g->safe_mode == SAFE_MODE_STOP ) {
        // (Not "safe mode off": one tap would end the warnings for good. It is in More.)
        now.push_back( ACTION_IGNORE_ENEMY );
    }
    const bool driving = u.controlling_vehicle;
    const bool hostiles = !u.get_hostile_creatures( MAX_VIEW_DISTANCE ).empty();
    // Out of breath: blows get slower and weaker, and there is no running.
    const bool winded = u.get_stamina() * 2 < u.get_stamina_max();
    const bool bleeding = u.has_effect( effect_bleed );
    if( hostiles ) {
        if( winded && !driving ) {
            now.push_back( ACTION_CYCLE_MOVE );
        }
        const item_location wielded = u.get_wielded_item();
        if( wielded && ( wielded->is_gun() || wielded->has_flag( flag_REACH_ATTACK ) ) ) {
            now.push_back( ACTION_FIRE );
        }
        if( !winded && !driving ) {
            now.push_back( ACTION_CYCLE_MOVE );
        }
        if( bleeding ) {
            now.push_back( ACTION_USE );
        }
    } else if( bleeding || u.has_effect( effect_bite ) || u.has_effect( effect_infected ) ) {
        // A bandage, disinfectant or antibiotics, from the list of what can be used.
        now.push_back( ACTION_USE );
    }
    if( driving || near.controls ) {
        now.push_back( ACTION_CONTROL_VEHICLE );
    }
    if( near.pulp && !hostiles && !driving ) {
        now.push_back( ACTION_SMASH );
    }
    if( winded && !hostiles && !driving ) {
        now.push_back( ACTION_WAIT );
    }
    if( near.pick_up ) {
        now.push_back( ACTION_PICKUP );
    }
    if( near.up ) {
        now.push_back( ACTION_MOVE_UP );
    }
    if( near.down ) {
        now.push_back( ACTION_MOVE_DOWN );
    }
    if( near.examine ) {
        now.push_back( ACTION_EXAMINE );
    }
    if( near.butcher ) {
        now.push_back( ACTION_BUTCHER );
    }
    if( u.get_hunger() > 100 || u.get_thirst() > 40 ) {
        now.push_back( ACTION_EAT );
    }
    if( u.get_sleepiness() > sleepiness_levels::DEAD_TIRED ) {
        now.push_back( ACTION_SLEEP );
    }
    if( u.is_running() ) {
        now.push_back( ACTION_TOGGLE_RUN );
    }
    if( u.is_crouching() ) {
        now.push_back( ACTION_TOGGLE_CROUCH );
    }
    if( u.is_prone() ) {
        now.push_back( ACTION_TOGGLE_PRONE );
    }
    if( near.close ) {
        now.push_back( ACTION_CLOSE );
    }
    return now;
}

// The main menu's tabs, as main_menu.cpp numbers them (main_menu_opts;
// tests/conformance/upstream-drift.ts checks that they stay the same).
enum title_tab { title_motd, title_new, title_load, title_world, title_tutorial, title_settings, title_help, title_credits };
/** An entry of a tab as one number for ra_answer_choice. */
constexpr int title_entries = 1000;

/** The main menu if the game waits in it. Its screen has the id 0. */
main_menu *title_menu( const input_context &ctxt )
{
    main_menu *menu = ra_main_menu();
    return menu && &menu->ctxt == &ctxt ? menu : nullptr;
}

/** The main menu: its tabs, and the entries of those that have some. */
void write_title( std::string &out, const main_menu &menu )
{
    // "<N|n>ew Game" (the letters are its keys)
    const auto plain = []( const std::string &name ) {
        return remove_color_tags( shortcut_text( c_white, name ) );
    };
    out += "\"kind\":\"title\",\"tabs\":[";
    bool first_tab = true;
    for( size_t tab = 0; tab < menu.vMenuItems.size(); tab++ ) {
        if( tab == title_tutorial ) {
            // Its mod is not in upstream's web bundle.
            continue;
        }
        std::string entries;
        const auto entry = [&]( int index, const std::string &label, const std::string &about ) {
            entries += entries.empty() ? "{\"i\":" : ",{\"i\":";
            entries += std::to_string( static_cast<int>( tab ) * title_entries + index );
            member( entries, "label", label );
            member( entries, "detail", about );
            entries += '}';
        };
        switch( tab ) {
            case title_new:
                for( size_t i = 0; i < menu.vNewGameSubItems.size(); i++ ) {
                    entry( i, plain( menu.vNewGameSubItems[i] ),
                           i < menu.vNewGameHints.size() ? menu.vNewGameHints[i] : std::string() );
                }
                break;
            case title_settings:
                for( size_t i = 0; i < menu.vSettingsSubItems.size(); i++ ) {
                    entry( i, plain( menu.vSettingsSubItems[i] ), std::string() );
                }
                break;
            case title_load:
            case title_world: {
                int index = 0;
                if( tab == title_world ) {
                    entry( index++, _( "Create World" ), std::string() );
                }
                for( const auto &[name, world] : world_generator->get_all_worlds() ) {
                    std::string who;
                    for( const save_t &save : world->world_saves ) {
                        who += ( who.empty() ? "" : ", " ) + save.decoded_name();
                    }
                    if( tab == title_world || !who.empty() ) {
                        entry( index, name, who );
                    }
                    index++;
                }
                break;
            }
            default:
                break;
        }
        if( entries.empty() && ( tab == title_load ) ) {
            continue;
        }
        out += first_tab ? "{\"i\":" : ",{\"i\":";
        first_tab = false;
        out += std::to_string( tab * title_entries );
        member( out, "label", plain( menu.vMenuItems[tab] ) );
        if( tab == title_load ) {
            out += ",\"resume\":true";
        }
        if( !entries.empty() ) {
            out += ",\"items\":[" + entries + ']';
        }
        out += '}';
    }
    out += ']';
}

/** Queues an answer for the context the game waits in and wakes it. */
bool send( const input_context &ctxt, const std::string &action, const input_event &event,
           const std::function<void()> &before = nullptr )
{
    answers.push_back( { &ctxt, action, event, before } );
    ra_wake();
    return true;
}

/** The screen `id` if the game waits in it and has no answer to read yet. */
screen_up *open_screen( int id )
{
    const input_context *ctxt = ra_waiting_context();
    screen_up *screen = ctxt && answers.empty() ? current_screen( *ctxt ) : nullptr;
    return screen && screen->id == id ? screen : nullptr;
}

std::string result;

/** An entry of the sidebar: its label and what it says, both with colour tags. */
using sidebar_entry = std::pair<std::string, std::string>;

/** Whether the sidebar writes a widget's label before it (widget::layout). */
std::string shown_label( const widget &own )
{
    static const flag_id no_label( "W_LABEL_NONE" );
    return own._label.empty() || own.has_flag( no_label ) ? std::string() : own._label.translated();
}

/**
 * What a widget of the sidebar says, as entries: the widgets a layout arranges
 * one by one, and those that stand beside each other without labels (a limb
 * and its bar, a direction and who is there) as one, the first being the label.
 * Those with nothing to say are left out.
 */
void add_entries( const widget_id &id, const avatar &u, const int width,
                  std::vector<sidebar_entry> &entries )
{
    // (A copy: showing one sets its range and height, as in widget::layout.)
    widget own = id.obj();
    if( own._style != "layout" ) {
        const std::string text = own.show( u, width );
        if( !string_empty_or_whitespace( remove_color_tags( text ) ) ) {
            const std::string label = shown_label( own );
            // The sidebar gives a drawing (the overmap around the player) no label: the page does.
            entries.emplace_back( label.empty() && text.find( '\n' ) != std::string::npos ?
                                  own._label.translated() : label, text );
        }
        return;
    }
    const std::vector<widget_id> parts = own.widgets( !own._clauses.empty() );
    const bool one = own._arrange != "rows" && parts.size() > 1 &&
    std::all_of( parts.begin(), parts.end(), []( const widget_id & part ) {
        return part->_style != "layout" && shown_label( *part ).empty();
    } );
    if( !one ) {
        for( const widget_id &part : parts ) {
            add_entries( part, u, width, entries );
        }
        return;
    }
    widget name = parts.front().obj();
    std::string says;
    for( auto part = parts.begin() + 1; part != parts.end(); ++part ) {
        widget beside = part->obj();
        const std::string text = beside.show( u, width );
        if( !string_empty_or_whitespace( remove_color_tags( text ) ) ) {
            says += ( says.empty() ? "" : " " ) + text;
        }
    }
    if( !says.empty() ) {
        entries.emplace_back( name.show( u, width ), says );
    }
}

} // namespace

// --- Used by rogue-archive-web.cpp -------------------------------------------

const std::string *ra_take_answer( input_context &ctxt )
{
    static std::string action;
    if( answers.empty() ) {
        return nullptr;
    }
    const answer next = answers.front();
    answers.pop_front();
    if( next.ctxt != &ctxt ) {
        // The game went on to something else.
        answers.clear();
        return nullptr;
    }
    if( next.before ) {
        next.before();
    }
    action = next.action;
    ctxt.next_action = next.event;
    return &action;
}

bool ra_has_answer()
{
    return !answers.empty();
}

// The game's note while time passes: do_turn.cpp shows it for every activity
// that has something to say (waiting, crafting, reading, travelling...) and
// for sleep, and takes it down when the player's turn comes.
ra_wait_note ra_wait()
{
    ra_wait_note note;
    if( !ra_in_game() || !g->wait_popup ) {
        return note;
    }
    note.text = g->wait_popup->text;
    // Its turning bar comes first (query_popup::wait_text).
    static const std::string bar_ends = "</color> ";
    const size_t bar = note.text.find( bar_ends );
    if( bar != std::string::npos ) {
        note.text.erase( 0, bar + bar_ends.size() );
    }
    const std::string how = string_format( _( "\n%s to interrupt" ), press_x( ACTION_PAUSE ) );
    if( string_ends_with( note.text, how ) ) {
        note.text.erase( note.text.size() - how.size() );
        note.stops = true;
    }
    return note;
}

// --- Link-time wrappers ------------------------------------------------------

#pragma clang diagnostic ignored "-Wreturn-type-c-linkage"
#pragma clang diagnostic ignored "-Wmissing-declarations"

extern "C" {

shared_ptr_fast<uilist_impl> __real__ZN6uilist5queryEbib( uilist *self, bool loop, int timeout,
        bool allow_unfiltered_hotkeys );
shared_ptr_fast<uilist_impl> __wrap__ZN6uilist5queryEbib( uilist *self, bool loop, int timeout,
        bool allow_unfiltered_hotkeys )
{
    const on_show shown( kind::list, self, digest_of( *self ) );
    return __real__ZN6uilist5queryEbib( self, loop, timeout, allow_unfiltered_hotkeys );
}

query_popup::result __real__ZN11query_popup10query_onceEv( query_popup *self );
query_popup::result __wrap__ZN11query_popup10query_onceEv( query_popup *self )
{
    const on_show shown( kind::question, self, std::hash<std::string>()( self->text ) );
    return __real__ZN11query_popup10query_onceEv( self );
}

const std::string &__real__ZN18string_input_popup12query_stringEbb( string_input_popup *self,
        bool loop, bool draw_only );
const std::string &__wrap__ZN18string_input_popup12query_stringEbb( string_input_popup *self,
        bool loop, bool draw_only )
{
    const on_show shown( kind::text, self, std::hash<std::string>()( self->_title ) );
    return __real__ZN18string_input_popup12query_stringEbb( self, loop, draw_only );
}

std::string __real__ZN24string_input_popup_imgui5queryEv( string_input_popup_imgui *self );
std::string __wrap__ZN24string_input_popup_imgui5queryEv( string_input_popup_imgui *self )
{
    const on_show shown( kind::imgui_text, self, std::hash<std::string>()( self->label ) );
    return __real__ZN24string_input_popup_imgui5queryEv( self );
}

int __real__ZN18number_input_popupIiE5queryEv( number_input_popup<int> *self );
int __wrap__ZN18number_input_popupIiE5queryEv( number_input_popup<int> *self )
{
    const on_show shown( kind::imgui_int, self, std::hash<std::string>()( self->label ) );
    return __real__ZN18number_input_popupIiE5queryEv( self );
}

float __real__ZN18number_input_popupIfE5queryEv( number_input_popup<float> *self );
float __wrap__ZN18number_input_popupIfE5queryEv( number_input_popup<float> *self )
{
    const on_show shown( kind::imgui_float, self, std::hash<std::string>()( self->label ) );
    return __real__ZN18number_input_popupIfE5queryEv( self );
}

inventory_input __real__ZN18inventory_selector9get_inputEv( inventory_selector *self );
inventory_input __wrap__ZN18inventory_selector9get_inputEv( inventory_selector *self )
{
    const on_show shown( kind::items, self, std::hash<std::string>()( self->title ) );
    answer_entry = -1;
    inventory_input input = __real__ZN18inventory_selector9get_inputEv( self );
    if( answer_entry >= 0 ) {
        // The entry the player tapped, as if its letter had been pressed.
        const std::vector<std::pair<inventory_column *, inventory_entry *>> shown_now = entries_of( *self );
        if( static_cast<size_t>( answer_entry ) < shown_now.size() ) {
            inventory_entry *entry = shown_now[answer_entry].second;
            input.entry = entry->is_selectable() ? entry : nullptr;
            input.action = "ANY_INPUT";
            input.ch = 0;
        }
        answer_entry = -1;
    }
    return input;
}

int __real__ZN4game19inventory_item_menuE13item_locationRKNSt3__28functionIFivEEES6_NS_28inventory_item_menu_positionE(
    game *self, item_location *it, const std::function<int()> &x, const std::function<int()> &width,
    game::inventory_item_menu_position position );
int __wrap__ZN4game19inventory_item_menuE13item_locationRKNSt3__28functionIFivEEES6_NS_28inventory_item_menu_positionE(
    game *self, item_location *it, const std::function<int()> &x, const std::function<int()> &width,
    game::inventory_item_menu_position position )
{
    item_menus.push_back( *it );
    const int chosen =
        __real__ZN4game19inventory_item_menuE13item_locationRKNSt3__28functionIFivEEES6_NS_28inventory_item_menu_positionE(
            self, it, x, width, position );
    item_menus.pop_back();
    return chosen;
}

input_event __real__Z14draw_item_infoRKNSt3__28functionIFN10catacurses6windowEvEEER14item_info_data(
    const std::function<catacurses::window()> &init, item_info_data &data );
input_event __wrap__Z14draw_item_infoRKNSt3__28functionIFN10catacurses6windowEvEEER14item_info_data(
    const std::function<catacurses::window()> &init, item_info_data &data )
{
    if( data.without_getch ) {
        // Drawn beside something else, which is what the game waits in.
        return __real__Z14draw_item_infoRKNSt3__28functionIFN10catacurses6windowEvEEER14item_info_data(
                   init, data );
    }
    const std::string body = format_item_info( data.get_item_display(), data.get_item_compare() );
    const on_show shown( kind::reading, &data, std::hash<std::string>()( body ),
                         data.get_item_name(), body );
    return __real__Z14draw_item_infoRKNSt3__28functionIFN10catacurses6windowEvEEER14item_info_data(
               init, data );
}

void __real__Z15scrollable_textRKNSt3__28functionIFN10catacurses6windowEvEEERKNS_12basic_stringIcNS_11char_traitsIcEENS_9allocatorIcEEEESE_(
    const std::function<catacurses::window()> &init, const std::string &title,
    const std::string &text );
void __wrap__Z15scrollable_textRKNSt3__28functionIFN10catacurses6windowEvEEERKNS_12basic_stringIcNS_11char_traitsIcEENS_9allocatorIcEEEESE_(
    const std::function<catacurses::window()> &init, const std::string &title,
    const std::string &text )
{
    const on_show shown( kind::reading, const_cast<std::string *>( &text ), std::hash<std::string>()( text ), title, text );
    __real__Z15scrollable_textRKNSt3__28functionIFN10catacurses6windowEvEEERKNS_12basic_stringIcNS_11char_traitsIcEENS_9allocatorIcEEEESE_(
        init, title, text );
}

bool __real__ZN5ImGui5BeginEPKcPbi( const char *name, bool *p_open, ImGuiWindowFlags flags );

// The note while time passes stands at the top of the screen, where the page
// has its buttons on a phone. The page shows it there with the messages
// (ra_wait), so the game's own is drawn above the screen's edge.
bool __wrap__ZN5ImGui5BeginEPKcPbi( const char *name, bool *p_open, ImGuiWindowFlags flags )
{
    if( ra_shows_map_alone() && g && g->wait_popup ) {
        // (query_popup_impl is private to popup.cpp: a cataimgui::window first.)
        const cataimgui::window *note = reinterpret_cast<const cataimgui::window *>
                                        ( g->wait_popup->ui.get() );
        if( note && note->id == name ) {
            ImGui::SetNextWindowPos( ImVec2( 0.0f, -2.0f * ImGui::GetMainViewport()->Size.y ) );
        }
    }
    return __real__ZN5ImGui5BeginEPKcPbi( name, p_open, flags );
}

// --- Exports for the page ----------------------------------------------------

/**
 * What the game asks for now, as JSON: the actions of the keybinding context
 * it waits in, the screen on show if it is one of the kinds above, and on the
 * map what suits the moment. "" while the game is not waiting for input.
 */
EMSCRIPTEN_KEEPALIVE const char *ra_ui()
{
    result.clear();
    const input_context *ctxt = ra_waiting_context();
    if( !ctxt || !answers.empty() ) {
        return result.c_str();
    }
    result += "{\"context\":";
    ra_json_string( result, ctxt->category );
    const bool on_map = ra_in_game() && ctxt->category == "DEFAULTMODE" &&
                        ctxt->is_registered_action( "inventory" );
    if( !on_map ) {
        // (The map's actions are the page's own list, in adapter/input.ts.)
        write_actions( result, *ctxt );
    }
    if( const screen_up *screen = current_screen( *ctxt ) ) {
        result += ",\"screen\":{\"id\":" + std::to_string( screen->id ) + ',';
        switch( screen->what ) {
            case kind::list:
                write_list( result, *static_cast<const uilist *>( screen->self ) );
                break;
            case kind::question:
                write_question( result, *static_cast<const query_popup *>( screen->self ) );
                break;
            case kind::text:
                write_text( result, *static_cast<const string_input_popup *>( screen->self ) );
                break;
            case kind::imgui_text: {
                const string_input_popup_imgui &popup = *static_cast<const string_input_popup_imgui *>
                                                        ( screen->self );
                write_input_popup( result, popup, popup.text, false );
                break;
            }
            case kind::imgui_int: {
                const number_input_popup<int> &popup = *static_cast<const number_input_popup<int> *>
                                                       ( screen->self );
                write_input_popup( result, popup, std::to_string( popup.value ), true );
                break;
            }
            case kind::imgui_float: {
                const number_input_popup<float> &popup = *static_cast<const number_input_popup<float> *>
                        ( screen->self );
                write_input_popup( result, popup, string_format( "%g", popup.value ), true );
                break;
            }
            case kind::items:
                write_items( result, *const_cast<inventory_selector *>
                             ( static_cast<const inventory_selector *>( screen->self ) ) );
                break;
            case kind::reading:
                result += "\"kind\":\"reading\"";
                member( result, "title", trimmed( screen->title ) );
                member( result, "text", trimmed( screen->body ) );
                break;
        }
        result += '}';
    } else if( const main_menu *menu = title_menu( *ctxt ) ) {
        result += ",\"screen\":{\"id\":0,";
        write_title( result, *menu );
        result += '}';
    } else if( on_map ) {
        result += ",\"now\":[";
        bool first = true;
        for( const action_id action : suggestions() ) {
            const std::string id = action_ident( action );
            result += first ? "{\"id\":" : ",{\"id\":";
            first = false;
            ra_json_string( result, id );
            member( result, "name", ctxt->get_action_name( id ) );
            member( result, "key", key_name( *ctxt, id ) );
            result += '}';
        }
        result += ']';
    }
    result += '}';
    return result.c_str();
}

/**
 * What the sidebar says that a player on a phone needs at a glance, as JSON
 * [[name, text], ...] with the game's own words and colours: the limbs' and
 * the stamina bars, then whatever is not as it should be (pain, hunger,
 * cold...), what is held, the way of moving and the time. "" outside a game.
 */
EMSCRIPTEN_KEEPALIVE const char *ra_hud()
{
    result.clear();
    if( !ra_in_game() || !ra_waiting_context() ) {
        return result.c_str();
    }
    const avatar &u = get_avatar();
    bool first = true;
    const auto say = [&]( const std::string &name, const std::string &text ) {
        if( trimmed( remove_color_tags( text ) ).empty() ) {
            return;
        }
        result += first ? "[" : ",[";
        first = false;
        ra_json_string( result, name );
        result += ',';
        ra_json_string( result, trimmed( text ) );
        result += ']';
    };
    const auto coloured = []( const std::pair<std::string, nc_color> &text ) {
        return colorize( text.first, text.second );
    };
    result += '[';
    for( const bodypart_id &part : u.get_all_body_parts( get_body_part_flags::only_main ) ) {
        say( part->hp_bar_ui_text.translated(),
             coloured( get_hp_bar( u.get_part_hp_cur( part ), u.get_part_hp_max( part ) ) ) );
    }
    say( _( "Stamina" ), coloured( get_hp_bar( u.get_stamina(), u.get_stamina_max() ) ) );
    say( "", coloured( display::pain_text_color( u ) ) );
    say( "", coloured( display::hunger_text_color( u ) ) );
    say( "", coloured( display::thirst_text_color( u ) ) );
    say( "", coloured( display::sleepiness_text_color( u ) ) );
    const std::pair<std::string, nc_color> warmth = display::temp_text_color( u );
    if( warmth.second != c_green ) {
        // (Green: "Comfortable".)
        say( "", coloured( warmth ) );
    }
    if( u.controlling_vehicle ) {
        say( "", coloured( display::vehicle_cruise_text_color( u ) ) );
    }
    say( _( "Wield" ), u.weapname() );
    say( "", u.move_mode->name() );
    const std::string time = display::time_string( u );
    if( time != _( "???" ) ) {
        // (No watch, and no sky to tell it by.)
        say( "", time );
    }
    result += ']';
    return result.c_str();
}

/**
 * The sidebar the player chose, as JSON [[panel, [[label, text], ...]], ...]:
 * all of it, however few rows the screen has, with the game's own words and
 * colours. Without the message log and the pixel minimap, which are drawn, not
 * written. "" outside a game.
 */
EMSCRIPTEN_KEEPALIVE const char *ra_sidebar()
{
    result.clear();
    if( !ra_in_game() || !ra_waiting_context() ) {
        return result.c_str();
    }
    const avatar &u = get_avatar();
    result += '[';
    bool first = true;
    for( const window_panel &panel : panel_manager::get_manager().get_current_layout().panels() ) {
        const widget_id &wgt = panel.get_widget();
        if( !panel.toggle || !panel.render() || wgt.is_null() || !wgt.is_valid() ) {
            continue;
        }
        std::vector<sidebar_entry> entries;
        // (custom_draw_func leaves a column free on each side.)
        add_entries( wgt, u, panel.get_width() - 2, entries );
        if( entries.empty() ) {
            continue;
        }
        result += first ? "[" : ",[";
        first = false;
        ra_json_string( result, panel.get_name() );
        result += ",[";
        for( size_t i = 0; i < entries.size(); i++ ) {
            result += i == 0 ? "[" : ",[";
            ra_json_string( result, entries[i].first );
            result += ',';
            ra_json_string( result, entries[i].second );
            result += ']';
        }
        result += "]]";
    }
    result += ']';
    return result.c_str();
}

/** Presses the key of one of the context's actions. False if the game moved on. */
EMSCRIPTEN_KEEPALIVE bool ra_answer_action( const char *action )
{
    const input_context *ctxt = ra_waiting_context();
    if( !ctxt || !answers.empty() || !ctxt->is_registered_action( action ) ) {
        return false;
    }
    return send( *ctxt, action, event_for( *ctxt, action ) );
}

/** Chooses entry `index` (as ra_ui numbers them) of the screen `id`. */
EMSCRIPTEN_KEEPALIVE bool ra_answer_choice( int id, int index )
{
    const input_context *waiting = ra_waiting_context();
    if( main_menu *menu = waiting && answers.empty() ? title_menu( *waiting ) : nullptr ) {
        return id == 0 && index >= 0 && send( *waiting, "CONFIRM", event_for( *waiting, "CONFIRM" ), [menu, index]() {
            menu->sel1 = index / title_entries;
            menu->sel2 = index % title_entries;
            menu->sub_opt_off = 0;
        } );
    }
    screen_up *screen = open_screen( id );
    if( !screen || index < 0 ) {
        return false;
    }
    const input_context &ctxt = *ra_waiting_context();
    switch( screen->what ) {
        case kind::list: {
            uilist &menu = *static_cast<uilist *>( screen->self );
            const auto at = std::find( menu.fentries.begin(), menu.fentries.end(), index );
            if( at == menu.fentries.end() ) {
                return false;
            }
            if( !menu.allow_confirm ) {
                // Only the entries' own keys choose here.
                const std::optional<input_event> &key = menu.entries[index].hotkey;
                return key.has_value() && send( ctxt, "ANY_INPUT", *key );
            }
            return send( ctxt, "CONFIRM", event_for( ctxt, "CONFIRM" ), [&menu, index]() {
                const auto at = std::find( menu.fentries.begin(), menu.fentries.end(), index );
                if( at != menu.fentries.end() ) {
                    menu.fselected = static_cast<int>( std::distance( menu.fentries.begin(), at ) );
                    menu.selected = index;
                    if( menu.callback != nullptr ) {
                        menu.callback->select( &menu );
                    }
                }
            } );
        }
        case kind::question: {
            const query_popup &popup = *static_cast<const query_popup *>( screen->self );
            if( static_cast<size_t>( index ) >= popup.options.size() ) {
                return false;
            }
            const query_popup::query_option &option = popup.options[index];
            return send( ctxt, option.action, event_for( ctxt, option.action, option.filter ) );
        }
        case kind::items:
            // get_input (above) hands the entry over once the wait returns.
            return send( ctxt, "ANY_INPUT", input_event( ' ', input_event_t::keyboard_char ), [index]() {
                answer_entry = index;
            } );
        default:
            return false;
    }
}

/** Marks `count` of entry `index` in a choose-many item list (0: none). */
EMSCRIPTEN_KEEPALIVE bool ra_answer_count( int id, int index, int count )
{
    screen_up *screen = open_screen( id );
    if( !screen || screen->what != kind::items || index < 0 || count < 0 ) {
        return false;
    }
    inventory_selector &menu = *static_cast<inventory_selector *>( screen->self );
    if( !dynamic_cast<inventory_multiselector *>( &menu ) ) {
        return false;
    }
    // "TIMEOUT" does nothing in the menu but redraw it.
    return send( *ra_waiting_context(), "TIMEOUT", input_event(), [&menu, index, count]() {
        const std::vector<std::pair<inventory_column *, inventory_entry *>> shown = entries_of( menu );
        if( static_cast<size_t>( index ) < shown.size() && shown[index].second->is_selectable() ) {
            inventory_entry &entry = *shown[index].second;
            menu.highlight( entry.any_item() );
            dynamic_cast<inventory_multiselector &>( menu ).toggle_entry( entry,
                    std::min<size_t>( count, entry.get_available_count() ) );
        }
    } );
}

/** The typed answer to a text or number question. */
EMSCRIPTEN_KEEPALIVE bool ra_answer_text( int id, const char *text )
{
    screen_up *screen = open_screen( id );
    if( !screen ) {
        return false;
    }
    const input_context &ctxt = *ra_waiting_context();
    const std::string typed( text );
    const input_event enter = event_for( ctxt, "TEXT.CONFIRM" );
    switch( screen->what ) {
        case kind::text: {
            // Emptied, typed at once and entered: the field checks the text itself.
            send( ctxt, "TEXT.CLEAR", input_event() );
            if( !typed.empty() ) {
                input_event event;
                event.type = input_event_t::keyboard_char;
                event.text = typed;
                send( ctxt, "ANY_INPUT", event );
            }
            return send( ctxt, "TEXT.CONFIRM", enter );
        }
        case kind::imgui_text: {
            string_input_popup_imgui &popup = *static_cast<string_input_popup_imgui *>( screen->self );
            return send( ctxt, "TEXT.CONFIRM", enter, [&popup, typed]() {
                popup.text = popup.max_input_length > 0 ? utf8_truncate( typed, popup.max_input_length ) : typed;
            } );
        }
        case kind::imgui_int: {
            number_input_popup<int> &popup = *static_cast<number_input_popup<int> *>( screen->self );
            return send( ctxt, "TEXT.CONFIRM", enter, [&popup, typed]() {
                popup.value = std::atoi( typed.c_str() );
            } );
        }
        case kind::imgui_float: {
            number_input_popup<float> &popup = *static_cast<number_input_popup<float> *>( screen->self );
            return send( ctxt, "TEXT.CONFIRM", enter, [&popup, typed]() {
                popup.value = std::strtof( typed.c_str(), nullptr );
            } );
        }
        default:
            return false;
    }
}

} // extern "C"
