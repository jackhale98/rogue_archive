// SPDX-License-Identifier: CC-BY-SA-3.0
//
// Rogue Archive's view of Cataclysm: Dark Days Ahead, linked into
// upstream's own web build (make NATIVE=emscripten). It observes the game and
// hands it the player's answers (rogue-archive-ui.cpp). On its own it changes
// two things: the defaults of options on a start (options_manager::load,
// below), and it saves when the page is hidden, as upstream's Android build
// does when the app goes to the background (ra_save).
//
// A few upstream functions are wrapped at link
// time (wasm-ld --wrap, see scripts/emcc-link.sh): each wrapper records what
// it sees and then calls the real function.
//
//   input_context::handle_input        which keybinding context (data/raw/
//                                      keybindings.json "category") the game
//                                      is waiting in, and whether it is waiting
//   input_manager::get_input_event     raw waits ("press any key"), and ending
//                                      a wait for the page's answer
//   cata_cursesport::curses_drawwindow the text of every curses window, as it
//                                      is drawn, into a screen-sized grid
//   realDebugmsg, replay_buffered_debugmsg_prompts
//                                      the game's report of an error in its own
//                                      data or code: it takes a raw key
//   ImDrawList::AddText, ImGui::NewFrame
//                                      the text of the game's ImGui windows
//                                      (menus, popups), placed in the same grid
//   do_turn, main_menu::opening_screen in a game, or at the main menu
//   handle_resize                      (display only) redraw at once after the
//                                      page resizes the game, not at the next key
//   get_window_dimensions              (display only) where a screen is, also
//                                      before the overmap was opened once, so
//                                      that it is redrawn after a resize
//   catacurses::newwin                 (display only) the aiming panel keeps to
//                                      the sidebar's columns where the page
//                                      shows the map without them (ra_map_alone)
//   options_manager::load              once per browser, platform defaults for
//                                      options the player sees and changes in
//                                      the game's Options menu (the renderer)
//
// The page reads the result through the exported ra_* functions (JSON text).
#include <emscripten/emscripten.h>
#include <malloc.h>

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <list>
#include <ostream>
#include <string>
#include <vector>

#include "avatar.h"
#include "calendar.h"
#include "cata_utility.h"
#include "cursesdef.h"
#include "cursesport.h"
#include "filesystem.h"
#include "game.h"
#include "input.h"
#include "input_context.h"
#include "main_menu.h"
#include "messages.h"
#include "options.h"
#include "output.h"
#include "panels.h"
#include "path_info.h"
#include "sdl_wrappers.h"
#include "sdltiles.h"
#include "ui_manager.h"
#include "worldfactory.h"
#include "point.h"
#include "third-party/imgui/imgui.h"
#include "third-party/imgui/imgui_internal.h"

#include "rogue-archive.h"

bool do_turn();

namespace
{

// The context's category is private; an explicit instantiation may name a
// private member (C++17 [temp.spec]/6), which gives read-only access to it
// without patching upstream's header.
template<typename Tag, typename Tag::type Member>
struct expose {
    friend typename Tag::type get( Tag ) {
        return Member;
    }
};
struct category_tag {
    using type = std::string input_context::*;
    friend type get( category_tag );
};
template struct expose<category_tag, &input_context::category>;

struct waiting_context {
    const input_context *ctxt;
    std::string category;
};

std::vector<waiting_context> contexts;
int raw_waits = 0;

/**
 * The game's report of an error in its own data or code (debug.cpp), if one is
 * up. It takes a raw key, also while a screen under it waits (a report can
 * come while that screen is drawn): the page must not answer that screen.
 */
struct error_report {
    explicit error_report( std::string text ) : text( std::move( text ) ), under( shown ) {
        shown = this;
    }
    ~error_report() {
        shown = under;
    }
    error_report( const error_report & ) = delete;
    error_report &operator=( const error_report & ) = delete;

    const std::string text;
    const error_report *const under;
    static const error_report *shown;
};
const error_report *error_report::shown = nullptr;

/** Whether the game waits in a keybinding context, not for a raw key. */
bool in_context()
{
    return !contexts.empty() && !error_report::shown;
}
bool in_game = false;
main_menu *at_main_menu = nullptr;
unsigned long input_waits = 0;

// The screen as text: one UTF-8 string per cell.
std::vector<std::vector<std::string>> screen;
std::vector<std::vector<std::string>> overlay;
int screen_w = 0;
int screen_h = 0;

void fit_screen()
{
    if( screen_w == TERMX && screen_h == TERMY ) {
        return;
    }
    screen_w = std::max( TERMX, 0 );
    screen_h = std::max( TERMY, 0 );
    screen.assign( screen_h, std::vector<std::string>( screen_w, " " ) );
    overlay.assign( screen_h, std::vector<std::string>( screen_w, std::string() ) );
}

// One UTF-8 code point from text at i (advancing i).
std::string next_code_point( const char *&text, const char *end )
{
    const unsigned char lead = static_cast<unsigned char>( *text );
    int length = lead < 0x80 ? 1 : lead < 0xE0 ? 2 : lead < 0xF0 ? 3 : 4;
    if( text + length > end ) {
        length = static_cast<int>( end - text );
    }
    std::string point( text, text + length );
    text += length;
    return point;
}

// A curses cell as text: the line-drawing codes curses stores as single bytes
// (output.h LINE_*_C) become their box-drawing characters.
std::string cell_text( const std::string &ch )
{
    static const char *const lines[] = { "│", "─", "└", "┌", "┐", "┘", "├", "┴", "┤", "┬", "┼" };
    if( ch.size() == 1 ) {
        const unsigned char code = static_cast<unsigned char>( ch[0] );
        if( code >= 0xa0 && code <= 0xaa ) {
            return lines[code - 0xa0];
        }
    }
    return ch;
}

/**
 * Tells the page that the game waits for input again, so that the controls
 * follow at once (the page also looks by itself a few times a second).
 */
EM_JS( void, ra_notify, (), {
    if( Module["raWaiting"] ) Module["raWaiting"]();
} );

std::string result;

} // namespace

void ra_json_string( std::string &out, const std::string &text )
{
    out += '"';
    for( const unsigned char c : text ) {
        switch( c ) {
            case '"':
                out += "\\\"";
                break;
            case '\\':
                out += "\\\\";
                break;
            case '\n':
                out += "\\n";
                break;
            case '\r':
                out += "\\r";
                break;
            case '\t':
                out += "\\t";
                break;
            default:
                if( c < 0x20 ) {
                    char buffer[8];
                    std::snprintf( buffer, sizeof( buffer ), "\\u%04x", c );
                    out += buffer;
                } else {
                    out += static_cast<char>( c );
                }
        }
    }
    out += '"';
}

const input_context *ra_waiting_context()
{
    return in_context() ? contexts.back().ctxt : nullptr;
}

main_menu *ra_main_menu()
{
    return at_main_menu;
}

bool ra_in_game()
{
    return in_game && g;
}

// A character no keyboard types and no action is bound to (private use area).
static constexpr int wake_key = 0xE000;
// Columns of upstream's aiming panel (ranged.cpp init_window_and_input), and
// the fewest it takes beside a narrow sidebar; the narrowest sidebar there is.
static constexpr int aiming_panel = 55;
static constexpr int narrow_panel = 34;
static constexpr int narrowest_sidebar = 32;

/** The page shows the map without the sidebar (ra_map_alone). */
static bool map_alone = false;

bool ra_shows_map_alone()
{
    return map_alone;
}

void ra_wake()
{
    SDL_Event event = {};
    event.type = SDL_TEXTINPUT;
    std::snprintf( event.text.text, sizeof( event.text.text ), "%s", "\xEE\x80\x80" );
    SDL_PushEvent( &event );
}

/** The page is being hidden: save at the wait the game is in. */
static bool save_due = false;
/** The last wait ended for the page (an answer, a save), not for a key. */
static bool woken = false;

/**
 * Upstream's Android build saves when the app goes to the background
 * (sdltiles.cpp CheckMessages, ANDROID_QUICKSAVE): the same call, under the
 * same conditions, for a page a phone may close while it is hidden.
 */
static bool can_save()
{
    return in_game && g && world_generator && world_generator->active_world &&
           g->uquit == QUIT_NO && !get_avatar().is_dead_state();
}

/** Whether the world has a save of the character being played. */
static bool character_kept()
{
    return world_generator && world_generator->active_world &&
           world_generator->active_world->save_exists( save_t::from_save_id(
                       get_avatar().get_save_id() ) );
}

/**
 * Upstream's quicksave() returns at once if the player took no action since
 * the last save. A character just made, or a night's sleep, has none either:
 * those are saved too.
 */
static void save_now()
{
    if( g->get_moves_since_last_save() > 0 ) {
        g->quicksave();
    } else if( !character_kept() || EM_ASM_INT( { return window.game_unsaved ? 1 : 0; } ) ) {
        g->save();
    }
}

// --- Link-time wrappers ------------------------------------------------------

// The wrappers have the C++ functions' mangled names (C linkage, so the names
// are not mangled again) and their signatures, member functions taking `this`
// first (a result returned in memory comes before it, for both).
#pragma clang diagnostic ignored "-Wreturn-type-c-linkage"
#pragma clang diagnostic ignored "-Wmissing-declarations"

extern "C" {

const std::string &__real__ZN13input_context12handle_inputEv( input_context *self );
const std::string &__real__ZN13input_context12handle_inputEi( input_context *self, int timeout );
input_event __real__ZN13input_manager15get_input_eventE13keyboard_mode( input_manager *self,
        keyboard_mode mode );
void __real__ZN15cata_cursesport17curses_drawwindowERKN10catacurses6windowE(
    const catacurses::window &w );
void __real__Z12realDebugmsgPKcS0_S0_RKNSt3__212basic_stringIcNS1_11char_traitsIcEENS1_9allocatorIcEEEE(
    const char *filename, const char *line, const char *funcname, const std::string &text );
void __real__Z32replay_buffered_debugmsg_promptsv();
void __real__ZN10ImDrawList7AddTextEP6ImFontfRK6ImVec2jPKcS6_fPK6ImVec4( ImDrawList *self,
        ImFont *font, float font_size, const ImVec2 &pos, ImU32 col, const char *text_begin,
        const char *text_end, float wrap_width, const ImVec4 *clip );
void __real__ZN10ImDrawList7AddTextERK6ImVec2jPKcS4_( ImDrawList *self, const ImVec2 &pos,
        ImU32 col, const char *text_begin, const char *text_end );
void __real__ZN5ImGui8NewFrameEv();
bool __real__Z7do_turnv();
catacurses::window __real__ZN10catacurses6newwinEiiRK5point( int lines, int columns,
        const point &begin );
bool __real__ZN9main_menu14opening_screenEv( main_menu *self );

static const std::string &wait_in( input_context *self, int timeout, bool with_timeout )
{
    // An answer from the page of more than one key (rogue-archive-ui.cpp).
    if( const std::string *action = ra_take_answer( *self ) ) {
        return *action;
    }
    contexts.push_back( { self, self->*get( category_tag() ) } );
    try {
        while( true ) {
            input_waits++;
            woken = false;
            ra_notify();
            const std::string &action = with_timeout ?
                                        __real__ZN13input_context12handle_inputEi( self, timeout ) :
                                        __real__ZN13input_context12handle_inputEv( self );
            if( woken && save_due ) {
                woken = save_due = false;
                if( can_save() ) {
                    save_now();
                }
                if( !ra_has_answer() ) {
                    continue;
                }
            }
            contexts.pop_back();
            // The page's answer ended the wait: it stands in for the key.
            const std::string *answer = ra_take_answer( *self );
            return answer ? *answer : action;
        }
    } catch( ... ) {
        contexts.pop_back();
        throw;
    }
}

const std::string &__wrap__ZN13input_context12handle_inputEv( input_context *self )
{
    return wait_in( self, 0, false );
}

const std::string &__wrap__ZN13input_context12handle_inputEi( input_context *self, int timeout )
{
    return wait_in( self, timeout, true );
}

input_event __wrap__ZN13input_manager15get_input_eventE13keyboard_mode( input_manager *self,
        keyboard_mode mode )
{
    input_event nothing;
    nothing.type = input_event_t::timeout;
    // Waits inside handle_input are already counted.
    const bool raw = !in_context();
    const auto wanted = [raw]() {
        return !raw && ( ra_has_answer() || save_due );
    };
    if( wanted() ) {
        // handle_input returns at once, and wait_in does what is wanted.
        woken = true;
        return nothing;
    }
    if( raw ) {
        raw_waits++;
        input_waits++;
    }
    try {
        input_event event;
        do {
            event = __real__ZN13input_manager15get_input_eventE13keyboard_mode( self, mode );
            if( event.type == input_event_t::keyboard_char && event.get_first_input() == wake_key &&
                wanted() ) {
                woken = true;
                event = nothing;
            }
            // A wake-up for something already dealt with: wait on.
        } while( event.type == input_event_t::keyboard_char && event.get_first_input() == wake_key );
        if( raw ) {
            raw_waits--;
        }
        return event;
    } catch( ... ) {
        if( raw ) {
            raw_waits--;
        }
        throw;
    }
}

void __wrap__Z12realDebugmsgPKcS0_S0_RKNSt3__212basic_stringIcNS1_11char_traitsIcEENS1_9allocatorIcEEEE(
    const char *filename, const char *line, const char *funcname, const std::string &text )
{
    const error_report report( text + "\n" + filename + ":" + line );
    __real__Z12realDebugmsgPKcS0_S0_RKNSt3__212basic_stringIcNS1_11char_traitsIcEENS1_9allocatorIcEEEE(
        filename, line, funcname, text );
}

/** Reports from before there was a screen, one after the other. */
void __wrap__Z32replay_buffered_debugmsg_promptsv()
{
    const error_report report( "" );
    __real__Z32replay_buffered_debugmsg_promptsv();
}

void __wrap__ZN15cata_cursesport17curses_drawwindowERKN10catacurses6windowE(
    const catacurses::window &w )
{
    fit_screen();
    if( const cata_cursesport::WINDOW *win = w.get<cata_cursesport::WINDOW>() ) {
        for( int y = 0; y < win->height && y < static_cast<int>( win->line.size() ); ++y ) {
            const int sy = win->pos.y + y;
            if( sy < 0 || sy >= screen_h ) {
                continue;
            }
            const std::vector<cata_cursesport::cursecell> &cells = win->line[y].chars;
            for( int x = 0; x < win->width && x < static_cast<int>( cells.size() ); ++x ) {
                const int sx = win->pos.x + x;
                if( sx < 0 || sx >= screen_w ) {
                    continue;
                }
                // Wide characters leave an empty cell after them.
                screen[sy][sx] = cell_text( cells[x].ch );
            }
        }
    }
    __real__ZN15cata_cursesport17curses_drawwindowERKN10catacurses6windowE( w );
}

static void record_text( const ImVec2 &pos, const char *text_begin, const char *text_end )
{
    if( !text_begin || fontwidth <= 0 || fontheight <= 0 ) {
        return;
    }
    // ImGui's implicit "Debug" window is never shown.
    if( const ImGuiContext *ctx = ImGui::GetCurrentContext() ) {
        if( ctx->CurrentWindow && std::string( ctx->CurrentWindow->Name ).rfind( "Debug##", 0 ) == 0 ) {
            return;
        }
    }
    if( !text_end ) {
        text_end = text_begin + std::char_traits<char>::length( text_begin );
    }
    fit_screen();
    const int row = static_cast<int>( ( pos.y + fontheight / 2.0f ) / fontheight );
    int col = static_cast<int>( ( pos.x + fontwidth / 2.0f ) / fontwidth );
    if( row < 0 || row >= screen_h ) {
        return;
    }
    const char *p = text_begin;
    while( p < text_end && col < screen_w ) {
        std::string point = next_code_point( p, text_end );
        if( point == "\n" ) {
            break;
        }
        if( col >= 0 ) {
            overlay[row][col] = point;
        }
        col++;
    }
}

void __wrap__ZN10ImDrawList7AddTextEP6ImFontfRK6ImVec2jPKcS6_fPK6ImVec4( ImDrawList *self,
        ImFont *font, float font_size, const ImVec2 &pos, ImU32 col, const char *text_begin,
        const char *text_end, float wrap_width, const ImVec4 *clip )
{
    record_text( pos, text_begin, text_end );
    __real__ZN10ImDrawList7AddTextEP6ImFontfRK6ImVec2jPKcS6_fPK6ImVec4( self, font, font_size, pos,
            col, text_begin, text_end, wrap_width, clip );
}

void __wrap__ZN10ImDrawList7AddTextERK6ImVec2jPKcS4_( ImDrawList *self, const ImVec2 &pos,
        ImU32 col, const char *text_begin, const char *text_end )
{
    record_text( pos, text_begin, text_end );
    __real__ZN10ImDrawList7AddTextERK6ImVec2jPKcS4_( self, pos, col, text_begin, text_end );
}

void __wrap__ZN5ImGui8NewFrameEv()
{
    fit_screen();
    for( std::vector<std::string> &row : overlay ) {
        std::fill( row.begin(), row.end(), std::string() );
    }
    __real__ZN5ImGui8NewFrameEv();
}

bool __real__Z13handle_resizeii( int w, int h );

// After the window is resized (the page's area changed), redraw at once, as
// upstream does after its render target is reset (sdltiles.cpp
// CheckMessages). Upstream otherwise redraws at the next key, so the screen
// stays black until then: on the web the game's window is resized once the
// page has laid it out, after the main menu is drawn. This only redraws.
bool __wrap__Z13handle_resizeii( int w, int h )
{
    const bool resized = __real__Z13handle_resizeii( w, h );
    if( resized ) {
        ui_manager::invalidate( rectangle<point>( point::zero, point( w, h ) ), false );
        ui_manager::redraw_invalidated();
    }
    return resized;
}

window_dimensions __real__Z21get_window_dimensionsRK5pointS1_( const point &pos,
        const point &size );

// Where a screen given by its place in cells is, in pixels. Upstream asks its
// function for windows with a null window, which it takes for the overmap's
// (or the map's) while there is none yet: until the overmap was opened once,
// such screens (crafting, the lists of items and monsters, zones, advanced
// inventory) have no size, and after a resize the map is drawn over them.
// This is what upstream means: a window of the ordinary font's cells.
window_dimensions __wrap__Z21get_window_dimensionsRK5pointS1_( const point &pos,
        const point &size )
{
    if( !catacurses::stdscr ) {
        return __real__Z21get_window_dimensionsRK5pointS1_( pos, size );
    }
    window_dimensions dim = get_window_dimensions( catacurses::stdscr );
    dim.window_pos_cell = pos;
    dim.window_size_cell = size;
    dim.window_pos_pixel = point( pos.x * fontwidth, pos.y * fontheight );
    dim.window_size_pixel = point( size.x * dim.scaled_font_size.x, size.y * dim.scaled_font_size.y );
    return dim;
}

// Upstream's aiming panel stands at the right, 55 columns wide (34 with the
// narrowest sidebar): wider than the sidebar, so that it covers the edge of
// the map, or a third of it on a screen of 80 columns. Where the page shows
// the map without the sidebar, a phone, the panel keeps to the sidebar's own
// columns, on its side (its text is folded and trimmed to its width, as with
// narrow sidebars), and the page shows what it says. Elsewhere it is as
// upstream draws it.
catacurses::window __wrap__ZN10catacurses6newwinEiiRK5point( int lines, int columns,
        const point &begin )
{
    if( in_game && map_alone && ( columns == aiming_panel || columns == narrow_panel ) &&
        begin == point( TERMX - columns, 0 ) ) {
        const panel_manager &panels = panel_manager::get_manager();
        const int left = panels.get_width_left();
        const int right = panels.get_width_right();
        const int width = std::min( columns, std::max( left, right ) );
        if( width >= narrowest_sidebar ) {
            const point at( left > right ? 0 : TERMX - width, 0 );
            return __real__ZN10catacurses6newwinEiiRK5point( lines, width, at );
        }
    }
    return __real__ZN10catacurses6newwinEiiRK5point( lines, columns, begin );
}

bool __wrap__Z7do_turnv()
{
    in_game = true;
    at_main_menu = nullptr;
    const bool over = __real__Z7do_turnv();
    if( over ) {
        in_game = false;
    }
    return over;
}

bool __wrap__ZN9main_menu14opening_screenEv( main_menu *self )
{
    in_game = false;
    at_main_menu = self;
    const bool start = __real__ZN9main_menu14opening_screenEv( self );
    at_main_menu = nullptr;
    return start;
}

void __real__ZN15options_manager4loadEv( options_manager *self );

// Platform defaults, through upstream's own options: values the game itself
// offers in its Options menu, where the player sees and changes them. They
// are applied once per browser (the marker file below records it; the game
// saves its options file when a game starts), so a later choice of the
// player's stands. The marker, rather than "no options file yet", also covers
// browsers that ran an earlier build of the port, which wrote upstream's
// default into the options file. See PORTING.md, "Memory".
//
//   RENDERER = opengles2  Graphics > Renderer ("Requires restart"). Upstream's
//                         default is SDL's software renderer, which keeps every
//                         tile texture (five colour variants of each tileset
//                         sprite) in the WebAssembly heap: about 500 MB of the
//                         1.1 GB the heap reached during Play Now!. With the
//                         WebGL renderer the textures live on the GPU. If it
//                         cannot start, the game falls back to software itself.
//
// And on every start, the page's Display setting (environment RA_DISPLAY,
// "tiles" or "text"): Graphics > Use tiles and Use tiles to display overmap.
// Text needs far less memory (no tile textures), for phones that close the
// page while the world is made. The page's setting decides; it is offered
// there because changing it in the game's own Options needs a restart.
void __wrap__ZN15options_manager4loadEv( options_manager *self )
{
    __real__ZN15options_manager4loadEv( self );
    if( const char *display = std::getenv( "RA_DISPLAY" ) ) {
        const std::string tiles = std::string( display ) == "text" ? "false" : "true";
        self->get_option( "USE_TILES" ).setValue( tiles );
        self->get_option( "USE_OVERMAP_TILES" ).setValue( tiles );
    }
    const cata_path marker = PATH_INFO::config_dir_path() / "rogue-archive-defaults.json";
    if( file_exist( marker ) ) {
        return;
    }
    // setValue keeps the current value if this one is not on offer.
    self->get_option( "RENDERER" ).setValue( std::string( "opengles2" ) );
    // On a first start the config directory does not exist yet. A failure
    // only means the defaults are applied again next time (no popup).
    assure_dir_exist( PATH_INFO::config_dir_path() );
    write_to_file( marker, []( std::ostream & out ) {
        out << "{ \"applied\": { \"RENDERER\": \"opengles2\" } }\n";
    }, nullptr );
}

// --- Exports for the page ----------------------------------------------------

/**
 * A snapshot as JSON: the keybinding context the game waits in ("" when it is
 * not waiting), whether it waits for any input, in a game / at the main menu,
 * the player's position, the turn, the game's note while time passes, the
 * terminal size and ImGui windows open.
 */
EMSCRIPTEN_KEEPALIVE const char *ra_state()
{
    result.clear();
    result += "{\"context\":";
    ra_json_string( result, in_context() ? contexts.back().category : std::string() );
    result += ",\"contexts\":[";
    for( size_t i = 0; i < contexts.size(); ++i ) {
        if( i ) {
            result += ',';
        }
        ra_json_string( result, contexts[i].category );
    }
    // Which of a few telling actions the waiting context registers: the map
    // and a direction prompt ("Examine where?") share the DEFAULTMODE
    // category, but only the map registers the inventory.
    result += "],\"registers\":[";
    if( in_context() ) {
        bool first_action = true;
        for( const char *action : {
                 "inventory", "look", "QUIT", "CONFIRM", "SELECT", "ANY_INPUT", "TEXT.CONFIRM", "NEXT_TAB"
             } ) {
            if( contexts.back().ctxt->is_registered_action( action ) ) {
                if( !first_action ) {
                    result += ',';
                }
                first_action = false;
                ra_json_string( result, action );
            }
        }
    }
    result += "],\"waiting\":";
    result += in_context() || raw_waits > 0 ? "true" : "false";
    result += ",\"rawWait\":";
    result += raw_waits > 0 && !in_context() ? "true" : "false";
    if( error_report::shown ) {
        result += ",\"report\":";
        ra_json_string( result, error_report::shown->text );
    }
    result += ",\"waits\":" + std::to_string( input_waits );
    result += ",\"inGame\":";
    result += in_game ? "true" : "false";
    result += ",\"mainMenu\":";
    result += at_main_menu ? "true" : "false";
    result += ",\"termX\":" + std::to_string( TERMX ) + ",\"termY\":" + std::to_string( TERMY );
    result += ",\"cellW\":" + std::to_string( fontwidth ) + ",\"cellH\":" + std::to_string(
                  fontheight );
    if( in_game && g ) {
        // Columns of the sidebar on each side of the map.
        panel_manager &panels = panel_manager::get_manager();
        result += ",\"sidebar\":[" + std::to_string( panels.get_width_left() ) + "," +
                  std::to_string( panels.get_width_right() ) + "]";
        const avatar &u = get_avatar();
        const tripoint_bub_ms p = u.pos_bub();
        const tripoint_abs_ms a = u.pos_abs();
        result += ",\"player\":{\"x\":" + std::to_string( p.x() ) + ",\"y\":" + std::to_string(
                      p.y() ) + ",\"z\":" + std::to_string( p.z() ) + ",\"absX\":" + std::to_string(
                      a.x() ) + ",\"absY\":" + std::to_string( a.y() ) + ",\"absZ\":" + std::to_string(
                      a.z() ) + ",\"name\":";
        ra_json_string( result, u.get_name() );
        result += ",\"dead\":";
        result += u.is_dead_state() ? "true" : "false";
        result += "}";
        result += ",\"kept\":";
        result += character_kept() ? "true" : "false";
        result += ",\"turn\":" + std::to_string( to_turn<int>( calendar::turn ) );
        const ra_wait_note note = ra_wait();
        if( !note.text.empty() ) {
            // Time passes: what the game says of it, and whether a key ends it.
            result += ",\"wait\":{\"text\":";
            ra_json_string( result, note.text );
            result += ",\"stops\":";
            result += note.stops ? "true}" : "false}";
        }
        result += ",\"quit\":" + std::to_string( static_cast<int>( g->uquit ) );
    }
    result += ",\"imgui\":[";
    bool first = true;
    if( ImGuiContext *ctx = ImGui::GetCurrentContext() ) {
        for( const ImGuiWindow *window : ctx->Windows ) {
            if( !window->WasActive || window->Hidden || ( window->Flags & ImGuiWindowFlags_ChildWindow ) ||
                std::string( window->Name ).rfind( "Debug##", 0 ) == 0 ) {
                continue;
            }
            if( !first ) {
                result += ',';
            }
            first = false;
            ra_json_string( result, window->Name );
        }
    }
    result += "]}";
    return result.c_str();
}

/** The screen as text, one line per terminal row (ImGui text over the curses text). */
EMSCRIPTEN_KEEPALIVE const char *ra_screen_text()
{
    fit_screen();
    result.clear();
    for( int y = 0; y < screen_h; ++y ) {
        for( int x = 0; x < screen_w; ++x ) {
            result += !overlay[y][x].empty() ? overlay[y][x] : screen[y][x];
        }
        result += '\n';
    }
    return result.c_str();
}

/**
 * Whether the page shows the map without the sidebar, as on a phone. The page
 * then shows itself what the game says while time passes, and what the player
 * aims at (newwin above, ImGui::Begin in rogue-archive-ui.cpp).
 */
EMSCRIPTEN_KEEPALIVE void ra_map_alone( bool alone )
{
    map_alone = alone;
}

/** The latest messages, oldest first, as JSON [[time, text], ...]. */
EMSCRIPTEN_KEEPALIVE const char *ra_messages( int count )
{
    result = "[";
    if( in_game && g ) {
        const std::vector<std::pair<std::string, std::string>> recent = Messages::recent_messages(
                    std::max( count, 0 ) );
        for( size_t i = 0; i < recent.size(); ++i ) {
            if( i ) {
                result += ',';
            }
            result += '[';
            ra_json_string( result, recent[i].first );
            result += ',';
            ra_json_string( result, recent[i].second );
            result += ']';
        }
    }
    result += ']';
    return result.c_str();
}

/** How many messages the game holds (to notice new ones cheaply). */
EMSCRIPTEN_KEEPALIVE int ra_message_count()
{
    return in_game && g ? static_cast<int>( Messages::size() ) : 0;
}

/** Bytes the game has allocated now, for measuring (tests/memory-profile.mjs). */
EMSCRIPTEN_KEEPALIVE unsigned ra_heap_used()
{
    return static_cast<unsigned>( mallinfo().uordblks );
}

/**
 * Asks the game to save on its own stack: at the wait it is in, or, while it
 * redraws or an activity goes on, at its next one. False when there is
 * nothing to save (no game) or it waits for a key and nothing else (a raw
 * wait). The page calls raWake after it and stores the files once the game
 * waits again.
 */
EMSCRIPTEN_KEEPALIVE bool ra_save()
{
    if( !can_save() || ( !in_context() && raw_waits > 0 ) ) {
        return false;
    }
    save_due = true;
    ra_wake();
    return true;
}

/** Whether the save asked for is still to be made. */
EMSCRIPTEN_KEEPALIVE bool ra_saving()
{
    return save_due;
}

/**
 * Stops the game for good when the player leaves the page's game view: the
 * game's loop never returns (it is suspended while it waits for input),
 * so the page aborts the runtime, after which the pending wake-up is dropped
 * (library-page.js) and the instance can be collected. The page saves (syncs) before this.
 */
EMSCRIPTEN_KEEPALIVE void ra_stop()
{
    std::abort();
}

} // extern "C"
