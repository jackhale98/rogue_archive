// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Replaces upstream's io*.cpp (drawing and input with SDL). The game draws
// whole frames, screen by screen; here each frame is a list of what was drawn
// (host.hpp Op), and the page paints it. Input comes from the page as events.
//
// The map is not cut to a window: the game believes that its view is larger
// than any map (view_dims below), so every frame holds all of the map that
// the player knows, and the page chooses which part to show.
#include "io.hpp"

#include <algorithm>
#include <cstring>
#include <random>
#include <utility>
#include <vector>

#include "SDL.h"
#include "ask.hpp"
#include "colors.hpp"
#include "config.hpp"
#include "coords.hpp"
#include "direction.hpp"
#include "flash.hpp"
#include "game_commands.hpp"
#include "gfx.hpp"
#include "graphics_cycle.hpp"
#include "host.hpp"
#include "map.hpp"
#include "panel.hpp"
#include "pos.hpp"
#include "query.hpp"
#include "random.hpp"
#include "rect.hpp"
#include "state.hpp"
#include "text.hpp"
#include "viewport.hpp"

// -----------------------------------------------------------------------------
// Private
// -----------------------------------------------------------------------------
namespace
{
// The text screen, in characters; the page gives its size (EventType::resize).
// Upstream's widest screens need 78 columns.
constexpr int g_min_cols = 80;
constexpr int g_min_rows = 30;
constexpr int g_max_dims = 300;

P s_screen_dims(100, 36);

// The view on the map, in squares. The view is centred on the player, so
// twice the largest map is enough; the map's pixels are then also far to the
// right of the text screen's, which tells rectangles on the map from others.
constexpr int g_view_dims = 1024;

std::vector<ra::Op> s_ops;

// The last op on each map square, as an index into s_ops, or -1.
std::vector<int> s_square_ops;
P s_map_dims;

std::vector<ra::DrawnText> s_texts;

// The frame drawn last has not been shown yet.
bool s_is_frame_due = false;

int s_wait_nr = 0;

// The frame shown last, to leave out those that would show nothing new.
std::vector<ra::Op> s_shown_ops;

// Animations take their random numbers from here, not from the game's own:
// upstream draws both from one generator, so what happens in the game would
// depend on how long the player looks at the screen, and a game could not be
// played again from its seed.
std::mt19937 s_animation_rng;

// The direction held on a numpad or stick (upstream's controller input mode).
Dir s_dir_held = Dir::END;

uint32_t to_rgba(const Color& color, const uint8_t alpha)
{
    const Color c = color.with_brightness(config::brightness_pct());

    return (
        (uint32_t)c.r() |
        ((uint32_t)c.g() << 8) |
        ((uint32_t)c.b() << 16) |
        ((uint32_t)alpha << 24));
}

// What a frame is for.
enum class Show
{
    // Time passes (an animation).
    passing,
    // The game starts to wait for the player.
    waiting,
    // The game still waits, and something on the screen changed its colour.
    cycling,
};

void present(const Show show)
{
    s_is_frame_due = false;

    // Squares that something else was drawn on are left out.
    std::vector<ra::Op> ops;

    ops.reserve(s_ops.size());

    for (const ra::Op& op : s_ops) {
        if ((op.kind != ra::OpKind::square) || (op.ch != 0)) {
            ops.push_back(op);
        }
    }

    const bool is_same =
        (ops.size() == s_shown_ops.size()) &&
        (memcmp(ops.data(), s_shown_ops.data(), sizeof(ra::Op) * ops.size()) == 0);

    if (is_same && (show == Show::cycling)) {
        return;
    }

    s_shown_ops = std::move(ops);

    std::string ask;

    if (show != Show::cycling) {
        ask = ra::describe(show == Show::waiting);
    }

    ra::Frame frame = {};

    frame.ops = s_shown_ops.data();
    frame.nr_ops = (int)s_shown_ops.size();
    frame.cols = s_screen_dims.x;
    frame.rows = s_screen_dims.y;
    frame.cell_w = config::gui_cell_px_w();
    frame.cell_h = config::gui_cell_px_h();
    frame.square_w = config::map_cell_px_w();
    frame.square_h = config::map_cell_px_h();
    frame.map_x = panels::x0(Panel::map);
    frame.map_y = panels::y0(Panel::map);
    frame.map_w = panels::w(Panel::map);
    frame.map_h = panels::h(Panel::map);
    frame.waiting = (show != Show::passing);
    frame.wait_nr = s_wait_nr;
    frame.ask = ask.empty() ? nullptr : &ask;

    ra::host::present(frame);
}

// As upstream does when its window gets another size (io_window.cpp).
void resize_screen(const P& wanted)
{
    const P dims(
        std::clamp(wanted.x, g_min_cols, g_max_dims),
        std::clamp(wanted.y, g_min_rows, g_max_dims));

    if (dims == s_screen_dims) {
        return;
    }

    s_screen_dims = dims;

    panels::init(s_screen_dims);

    states::on_window_resized();
}

void add_glyph(
    const char character,
    const P& px_pos,
    const Color& color,
    const io::DrawBg draw_bg,
    const Color& bg_color)
{
    ra::Op op = {};

    op.kind = ra::OpKind::glyph;
    op.ch = (uint8_t)character;
    op.x = (int16_t)px_pos.x;
    op.y = (int16_t)px_pos.y;
    op.w = (int16_t)config::gui_cell_px_w();
    op.h = (int16_t)config::gui_cell_px_h();
    op.fg = to_rgba(color, 0xFF);
    op.bg = to_rgba(bg_color, (draw_bg == io::DrawBg::yes) ? 0xFF : 0);

    s_ops.push_back(op);
}

// Upstream shows "(...)" where a text would leave the screen.
void add_text(
    const std::string& str,
    P px_pos,
    const Color& color,
    const io::DrawBg draw_bg,
    const Color& bg_color)
{
    const int cell_w = config::gui_cell_px_w();
    const int screen_w = coords::panel_px_w(Panel::screen);

    if ((px_pos.y < 0) || (px_pos.y >= coords::panel_px_h(Panel::screen))) {
        return;
    }

    const bool is_fitting = (px_pos.x + ((int)str.size() * cell_w)) <= screen_w;

    const std::string dots = "(...)";
    const int dots_x0 = screen_w - (cell_w * (int)dots.size());

    size_t dots_idx = 0;

    for (const char c : str) {
        if ((px_pos.x < 0) || (px_pos.x >= screen_w)) {
            return;
        }

        if (!is_fitting && (px_pos.x >= dots_x0) && (dots_idx < dots.size())) {
            add_glyph(dots[dots_idx], px_pos, colors::gray(), draw_bg, bg_color);

            ++dots_idx;
        }
        else {
            add_glyph(c, px_pos, color, draw_bg, bg_color);
        }

        px_pos.x += cell_w;
    }
}

void add_rect(
    ra::OpKind kind,
    const R& px_rect,
    const Color& color,
    const uint8_t alpha)
{
    ra::Op op = {};

    P p0 = px_rect.p0;

    // Rectangles on the map are far to the right (g_view_dims).
    if (p0.x >= coords::panel_px_w(Panel::screen)) {
        kind = ra::OpKind::map_fill;

        p0 = p0 + coords::map_to_px(viewport::to_map_pos({0, 0}));
    }

    op.kind = kind;
    op.x = (int16_t)p0.x;
    op.y = (int16_t)p0.y;
    op.w = (int16_t)px_rect.w();
    op.h = (int16_t)px_rect.h();
    op.fg = to_rgba(color, alpha);

    s_ops.push_back(op);
}

}  // namespace

const std::vector<ra::DrawnText>& ra::drawn_texts()
{
    return s_texts;
}

// -----------------------------------------------------------------------------
// The game's view on the map (coords.cpp; only viewport.cpp asks for this)
// -----------------------------------------------------------------------------
P ra_wrap_gui_to_map(const P& gui_pos) asm("__wrap__ZN6coords10gui_to_mapERK1P");

P ra_wrap_gui_to_map(const P&)
{
    return {g_view_dims, g_view_dims};
}

// Asked by draw_map.cpp, which goes over each square of the view: only those
// that are on the map.
R ra_wrap_get_map_view_area() asm("__wrap__ZN8viewport17get_map_view_areaEv");

R ra_wrap_get_map_view_area()
{
    return {{0, 0}, map::dims() - 1};
}

// -----------------------------------------------------------------------------
// SDL
// -----------------------------------------------------------------------------
Uint32 SDL_GetTicks()
{
    return ra::host::ticks();
}

// -----------------------------------------------------------------------------
// io
// -----------------------------------------------------------------------------
namespace io
{
#ifndef NDEBUG
bool g_allow_render = true;
#endif  // NDEBUG

void init_sdl() {}

void cleanup_sdl() {}

void init_video()
{
    // Called at the start and after every change of a video option.
    ra::use_text_mode();

    panels::init(s_screen_dims);
}

void cleanup_video()
{
    if (s_is_frame_due) {
        present(Show::passing);
    }
}

void update_screen()
{
    // Shown once the game waits, or lets time pass.
    s_is_frame_due = true;
}

void clear_screen()
{
    s_ops.clear();
    s_texts.clear();

    s_map_dims = map::dims();

    s_square_ops.assign((size_t)(s_map_dims.x * s_map_dims.y), -1);
}

std::string sdl_pref_dir()
{
    return "user/";
}

P get_native_resolution()
{
    return {s_screen_dims.x * config::gui_cell_px_w(), s_screen_dims.y * config::gui_cell_px_h()};
}

P get_usable_resolution()
{
    return get_native_resolution();
}

void on_user_toggle_fullscreen() {}

void on_user_toggle_scaling() {}

void draw_map_obj(const MapDrawObj& obj)
{
    const bool is_drawable =
        (obj.tile != gfx::TileId::END) &&
        (obj.character != 0) &&
        (obj.character != ' ');

    if (!is_drawable) {
        return;
    }

    const P pos = viewport::to_map_pos(obj.pos);

    if ((pos.x < 0) || (pos.y < 0) || (pos.x >= s_map_dims.x) || (pos.y >= s_map_dims.y)) {
        return;
    }

    ra::Op op = {};

    op.kind = ra::OpKind::square;
    op.ch = (uint8_t)obj.character;
    op.tile = (uint16_t)obj.tile;
    op.x = (int16_t)pos.x;
    op.y = (int16_t)pos.y;
    op.w = 1;
    op.h = 1;
    op.fg = to_rgba(obj.color, 0xFF);
    op.bg = to_rgba(obj.color_bg, 0xFF);

    // What was drawn on this square before is not seen.
    int& square_op = s_square_ops[(size_t)((pos.y * s_map_dims.x) + pos.x)];

    if (square_op >= 0) {
        s_ops[(size_t)square_op].ch = 0;
    }

    square_op = (int)s_ops.size();

    s_ops.push_back(op);
}

void draw_tile(const TileDrawObj&)
{
    // Only drawn through MapDrawObj.
}

void draw_character(const CharacterDrawObj& obj)
{
    add_glyph(
        obj.character,
        coords::gui_to_px(obj.panel, obj.pos),
        obj.color,
        obj.draw_bg,
        obj.bg_color);
}

void TileDrawObj::draw() const
{
    draw_tile(*this);
}

void CharacterDrawObj::draw() const
{
    draw_character(*this);
}

void MapDrawObj::draw() const
{
    draw_map_obj(*this);
}

void draw_text(
    Text text,
    const Panel panel,
    P pos,
    Color color,
    const DrawBg draw_bg,
    const Color& bg_color)
{
    text.set_color(color);

    s_texts.push_back({panel, pos, text.m_raw_str, color});

    const int x0 = pos.x;

    for (const TextAction& action : text.actions()) {
        switch (action.id) {
        case TextActionId::write_str:
            add_text(
                action.str,
                coords::gui_to_px(panel, pos),
                color,
                draw_bg,
                bg_color);

            pos.x += (int)action.str.length();
            break;

        case TextActionId::newline:
            ++pos.y;
            pos.x = x0;
            break;

        case TextActionId::change_color:
            color = action.color;
            break;

        case TextActionId::done:
            return;
        }
    }
}

void draw_text_center(
    const std::string& str,
    const Panel panel,
    const P pos,
    const Color& color,
    const DrawBg draw_bg,
    const Color& bg_color,
    const bool is_pixel_pos_adj_allowed)
{
    const int len = (int)str.size();
    const int len_half = len / 2;

    P px_pos = coords::gui_to_px(panel, {pos.x - len_half, pos.y});

    if (is_pixel_pos_adj_allowed && ((len_half * 2) == len)) {
        px_pos.x += config::gui_cell_px_w() / 2;
    }

    s_texts.push_back({panel, {pos.x - len_half, pos.y}, str, color});

    add_text(str, px_pos, color, draw_bg, bg_color);
}

void draw_text_right(
    const std::string& str,
    const Panel panel,
    const P pos,
    const Color& color,
    const DrawBg draw_bg,
    const Color& bg_color)
{
    const P text_pos(pos.x - (int)str.size() + 1, pos.y);

    const P px_pos = coords::gui_to_px(panel, text_pos);

    s_texts.push_back({panel, text_pos, str, color});

    add_text(str, px_pos, color, draw_bg, bg_color);
}

void set_clip_rect_to_panel(const Panel) {}

void disable_clip_rect() {}

void cover_panel(const Panel panel, const Color& color)
{
    draw_rectangle_filled(coords::gui_to_px_rect(panels::area(panel)), color);
}

void cover_area(const Panel panel, const R& area, const Color& color)
{
    const R screen_area = area.with_offset(panels::p0(panel));

    draw_rectangle_filled(coords::gui_to_px_rect(screen_area), color);
}

void cover_area(
    const Panel panel,
    const P& offset,
    const P& dims,
    const Color& color)
{
    cover_area(panel, R(offset, offset + dims - 1), color);
}

void cover_cell(const Panel panel, const P& offset)
{
    cover_area(panel, offset, {1, 1});
}

void draw_rectangle(const R px_rect, const Color& color)
{
    add_rect(ra::OpKind::outline, px_rect, color, 0xFF);
}

void draw_rectangle_filled(const R px_rect, const Color& color, const uint8_t alpha)
{
    add_rect(ra::OpKind::fill, px_rect, color, alpha);
}

void draw_rectangle_filled_mod_blending(const R, const Color& color, const uint8_t alpha)
{
    // Only the map as the player dies (GameState::draw).
    ra::Op op = {};

    op.kind = ra::OpKind::map_tint;
    op.fg = to_rgba(color, alpha);

    s_ops.push_back(op);
}

void draw_logo(Color)
{
    // Upstream's logo is an image that comes with its tile set, neither of
    // which this port has (LICENSES.md).
}

void sleep(const uint32_t duration)
{
    if ((duration == 0) || config::is_bot_playing()) {
        return;
    }

    if (s_is_frame_due) {
        present(Show::passing);
    }

    ra::host::sleep(duration);
}

void clear_input()
{
    ra::host::flush_events();
}

InputData read_input()
{
    ++s_wait_nr;

    present(Show::waiting);

    InputData input = {};

    int timeout_ms = 40;

    while (true) {
        ra::Event event = {};

        if (ra::host::wait_event(event, timeout_ms)) {
            if (event.type == ra::EventType::redraw) {
                ra::forget_history();
            }
            else if (event.type == ra::EventType::resize) {
                resize_screen({event.a, event.b});
            }

            if ((event.type == ra::EventType::redraw) ||
                (event.type == ra::EventType::resize)) {
                states::draw();

                present(Show::waiting);

                continue;
            }

            if (ra::to_input(event, input)) {
                break;
            }

            continue;
        }

        std::swap(rnd::g_rng, s_animation_rng);

        const bool did_cycle = graphics_cycle::step();

        std::swap(rnd::g_rng, s_animation_rng);

        const bool did_flash = flash::step();

        if (did_cycle || did_flash) {
            states::draw();

            present(Show::cycling);
        }

        timeout_ms = did_flash ? 40 : 200;
    }

    // In this mode a direction waits for Return (game_commands.cpp).
    if (config::input_mode() == InputMode::controller_support) {
        if ((input.key >= SDLK_KP_1) && (input.key <= SDLK_KP_9) && (input.key != SDLK_KP_5)) {
            static const Dir dirs[] = {
                Dir::down_left,
                Dir::down,
                Dir::down_right,
                Dir::left,
                Dir::center,
                Dir::right,
                Dir::up_left,
                Dir::up,
                Dir::up_right};

            s_dir_held = dirs[input.key - SDLK_KP_1];
        }
        else if (input.key != SDLK_RETURN) {
            s_dir_held = Dir::END;
        }
    }

    return input;
}

Dir controller_support_mode_dir_held()
{
    return s_dir_held;
}

}  // namespace io
