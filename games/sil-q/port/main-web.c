/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Rogue Archive display module for Sil-Q (WebAssembly).
 *
 * Sil-Q, like Angband 3.0, separates the game from its display through the
 * "term" interface (z-term.h): a front end supplies hooks to draw text, wipe
 * cells, place the cursor, and handle "extra" requests (wait for a key, flush
 * input, refresh, delay). This file is such a front end, modelled on
 * upstream's template main-xxx.c. It keeps a copy of the screen and hands it
 * to the Web Worker on every refresh; keys come back from the worker.
 *
 * It is selected through upstream's main.c without modifying it: the build
 * defines USE_GCU and renames init_gcu/help_gcu to init_web/help_web, so the
 * "gcu" entry of main.c's module table starts this module (main-gcu.c itself
 * is not compiled).
 */
#include "angband.h"
#include "main.h"
#include "ask.h"

#include <string.h>
#include <sys/types.h>
#include <unistd.h>

/* The main window; Sil needs at least 80x24. */
#define WEB_COLS_MIN 80
#define WEB_ROWS_MIN 24
#define WEB_COLS_MAX 160
#define WEB_ROWS_MAX 64

typedef struct term_data term_data;
struct term_data
{
    term t;
};

static term_data data;
static int cols = WEB_COLS_MIN;
static int rows = WEB_ROWS_MIN;
/* Two bytes per cell: character, attribute. */
static byte screen[WEB_COLS_MAX * WEB_ROWS_MAX * 2];
/* Tiles mode: what lies under each cell drawn as a tile (terrain attr,
 * char), as Term_pict hands it over; 0, 0 for cells drawn as text. */
static byte terrain[WEB_COLS_MAX * WEB_ROWS_MAX * 2];
static bool graphics = FALSE;
static int cursor_x = 0, cursor_y = 0;
static bool cursor_visible = FALSE;

/* Read-only state for the shell (status band, context). Field order is
 * mirrored in adapter/state.ts; new fields go at the end. Everything here is
 * read from the game, never written. */
enum
{
    ST_IN_DUNGEON,
    ST_HP,
    ST_MAX_HP,
    ST_VOICE,
    ST_MAX_VOICE,
    ST_DEPTH,
    ST_PLAYER_X,
    ST_PLAYER_Y,
    ST_MAP_X,
    ST_MAP_Y,
    ST_MSG_COUNT,
    ST_WAITING,
    /* The keyset request_command applies (KEYMAP_MODE_*, from the
     * hjkl_movement and angband_keyset options). */
    ST_KEYSET,
    ST_STEALTH_MODE,
    /* Current song and minor theme (SNG_*, SNG_NOTHING if none). */
    ST_SONG1,
    ST_SONG2,
    ST_FOOD,
    ST_BLIND,
    ST_CONFUSED,
    ST_AFRAID,
    ST_POISONED,
    ST_CUT,
    ST_STUN,
    ST_ENTRANCED,
    /* Speed (2 is normal; the sidebar shows Slow below, Fast above). */
    ST_SPEED,
    /* Turns of light left in the light source, or -1 if it does not burn out. */
    ST_LIGHT_TURNS,
    /* Underfoot: 1 down stairs, 2 up stairs, 3 a forge (else 0). */
    ST_UNDER_FEATURE,
    /* Underfoot: 1 an object, 2 the Iron Crown with Silmarils (else 0). */
    ST_UNDER_OBJECT,
    ST_ON_THE_RUN,
    /* Unspent experience, and the price of the cheapest ability whose
     * prerequisites are met (-1 if none), as the abilities screen computes it. */
    ST_NEW_EXP,
    ST_ABILITY_COST,
    /* Visible monsters in line of sight, and those adjacent to the player. */
    ST_MONSTERS_IN_VIEW,
    ST_MONSTERS_ADJACENT,
    /* A bow wielded; arrows in the first and second quivers. */
    ST_BOW,
    ST_QUIVER1,
    ST_QUIVER2,
    /* Known closed doors next to the player. */
    ST_DOORS_ADJACENT,
    /* The first flask of oil in the pack: its slot + 1 (the throw prompt's
     * letter is 'a' + slot), 0 if none. */
    ST_FLASK,
    /* Tiles: 1 when the game draws with MicroChasm's tiles (-g). The alert
     * and glow icons' tiles (row, column: attr & 0x3F, char & 0x3F), which
     * the display draws over a monster that has noticed you and under a
     * glowing weapon, as main-x11.c's composite_image does. */
    ST_GRAPHICS,
    ST_ICON_ALERT_ATTR,
    ST_ICON_ALERT_CHAR,
    ST_ICON_GLOW_ATTR,
    ST_ICON_GLOW_CHAR,
    /* Waiting for a map command (inkey_flag, which only request_command
     * sets), and how many saved screens lie under this one (character_icky:
     * a menu, a list or a page is open). */
    ST_COMMAND,
    ST_SCREENS,
    /* With a screen open: where it differs from the map it covers, below the
     * prompt line (x, y, width, height; 0 wide if nowhere), and whether it is
     * a page (the sidebar is gone too) rather than a list over the map. */
    ST_OVER_X,
    ST_OVER_Y,
    ST_OVER_WIDTH,
    ST_OVER_HEIGHT,
    ST_PAGE,
    /* Exchange places is known (the ability active), and any song. */
    ST_CAN_EXCHANGE,
    ST_CAN_SING,
    /* In the pack: potions, food (herbs), an item made for throwing. */
    ST_POTIONS,
    ST_FOOD_CARRIED,
    ST_THROWING,
    /* What the alternate action (/) does underfoot: 1 opens a chest, 2 disarms
     * its known trap, 3 searches a skeleton; 4 an open chest or searched bones, nothing left to do. */
    ST_UNDER_CONTAINER,
    /* The price of a point in the cheapest skill the player has trained. */
    ST_SKILL_COST,
    /* The least depth the game still lets the player go up to, in levels. */
    ST_MIN_DEPTH,
    /* The option that goes past -more- by itself (auto_more). */
    ST_AUTO_MORE,
    /* The tutorial is being played (it can't be saved). */
    ST_TUTORIAL,
    /* The truce in Morgoth's throne room holds. */
    ST_TRUCE,
    /* In the pack: staffs, horns. */
    ST_STAFFS,
    ST_HORNS,
    ST_FIELDS
};
static int state[ST_FIELDS];
static bool waiting = FALSE;

/* ------------------------------------------------------------------------- */
/*
 * The host bridge. In the browser the worker installs these hooks on
 * `Module`; the conformance harness (RA_REPLAY) defines them in C instead
 * (tests/conformance/replay-platform.c), so the same module runs natively.
 */
#ifndef RA_REPLAY
#include <emscripten.h>

EM_JS(void, ra_present, (const byte *cells, int cols, int rows, int cx, int cy, int cursor,
                         const int *state, int stateLen), {
    Module.raPresent(HEAPU8.slice(cells, cells + cols * rows * 2), cols, rows, cx, cy, cursor,
                     HEAP32.slice(state >> 2, (state >> 2) + stateLen));
});

/* What the game asks (ask_json), just before the frame it belongs to. */
EM_JS(void, ra_ask, (const char *json), { Module.raAsk(UTF8ToString(json)); });

/* Whether to save now (the page was hidden, or a while has passed); the result. */
EM_JS(int, ra_save_request, (void), { return Module.raSaveRequest() ? 1 : 0; });
EM_JS(void, ra_saved, (int ok), { Module.raSaved(ok !== 0); });

/* The page's setting for auto_more: 1 off, 2 on, 0 nothing to change. */
EM_JS(int, ra_option_request, (void), { return Module.raOptionRequest(); });

/* Next key code or answer (RA_*), or 0 if none is queued. */
EM_JS(int, ra_poll_key, (void), { return Module.raPollKey(); });

/* Resolves when a key arrives (or a host request needs servicing). */
EM_ASYNC_JS(void, ra_wait_for_key, (void), { await Module.raWaitForKey(); });

EM_JS(void, ra_flush_keys, (void), { Module.raFlushKeys(); });

EM_ASYNC_JS(void, ra_sleep, (int ms), { await Module.raSleep(ms); });

/* Persists the save directory if the host asked; called while waiting for input. */
EM_ASYNC_JS(void, ra_service, (void), { await Module.raService(); });

/* Tiles mode: the terrain layer of the next frame (two bytes per cell). */
EM_JS(void, ra_terrain, (const byte *layer, int cols, int rows), {
    Module.raTerrain(HEAPU8.slice(layer, layer + cols * rows * 2));
});

EM_JS(void, ra_palette, (const byte *table, int count), {
    Module.raPalette(HEAPU8.slice(table, table + count * 4));
});

/* A new message, or (repeat) a new text for the newest one. */
EM_JS(void, ra_message, (int repeat, const char *text, int color), {
    Module.raMessage(repeat !== 0, UTF8ToString(text), color);
});
#else
void ra_present(const byte *cells, int cols, int rows, int cx, int cy, int cursor,
                const int *state, int stateLen);
void ra_ask(const char *json);
int ra_save_request(void);
void ra_saved(int ok);
int ra_option_request(void);
int ra_poll_key(void);
void ra_wait_for_key(void);
void ra_flush_keys(void);
void ra_sleep(int ms);
void ra_service(void);
void ra_palette(const byte *table, int count);
void ra_message(int repeat, const char *text, int color);
#endif

/* Answers that are more than a key (adapter/input.ts): an item, points for a
 * line of the stats or skills, a key on a line of a menu. */
#define RA_ITEM 0x10000 /* + slot */
#define RA_POINTS 0x20000 /* + row << 8 + points added */
#define RA_LINE 0x30000 /* + line << 8 + key */

/* ------------------------------------------------------------------------- */

/* Length of a message without the " <Nx>" Sil appends to repeats. */
static size_t message_base_len(cptr text)
{
    size_t len = strlen(text);
    cptr mark = strrchr(text, '<');
    if (mark && mark > text && mark[-1] == ' ' && len >= 2 && text[len - 1] == '>' && text[len - 2] == 'x')
        return (size_t)(mark - 1 - text);
    return len;
}

static bool same_message(cptr a, cptr b)
{
    size_t len = message_base_len(a);
    return len == message_base_len(b) && strncmp(a, b, len) == 0;
}

/*
 * Sends messages added since the last refresh (Sil keeps up to MESSAGE_MAX).
 * A message repeating the newest one is merged by Sil ("... <2x>"); it is
 * sent as a replacement for the newest entry.
 */
static void send_messages(void)
{
    static s16b last_count = 0;
    static char last_newest[1024] = "";
    s16b count = message_num();
    int fresh = 0;

    if (count > last_count)
    {
        fresh = count - last_count;
    }
    else if (count > 0 && strcmp(message_str(0), last_newest) != 0)
    {
        if (same_message(message_str(0), last_newest))
        {
            ra_message(1, message_str(0), message_color(0));
        }
        else
        {
            /* The ring is full (count stays at its maximum): find the newest
             * message we already sent. */
            int age;
            for (age = 0; age < count && age < 64; age++)
                if (same_message(message_str(age), last_newest))
                    break;
            fresh = age;
        }
    }
    if (count > 0)
        my_strcpy(last_newest, message_str(0), sizeof(last_newest));
    last_count = count;
    if (fresh > 64)
        fresh = 64;
    for (int age = fresh - 1; age >= 0; age--)
        ra_message(0, message_str(age), message_color(age));
}

/* Upstream functions (cmd4.c) that the abilities screen uses; not in externs.h. */
extern int abilities_in_skill(int skilltype);
extern bool prereqs(int skilltype, int abilitynum);

/* The cheapest ability the player could buy now, priced as cmd4.c's
 * abilities screen does; -1 if none is available. Reads only. */
static int cheapest_ability(void)
{
    int cost[S_MAX];
    int best = -1;

    for (int s = 0; s < S_MAX; s++)
    {
        cost[s] = (abilities_in_skill(s) + 1) * 500 - 500 * affinity_level(s);
        if (cost[s] < 0)
            cost[s] = 0;
    }
    for (int i = 0; i < z_info->b_max; i++)
    {
        ability_type *b_ptr = &b_info[i];
        if (!b_ptr->name || b_ptr->skilltype >= S_MAX)
            continue;
        if (p_ptr->innate_ability[b_ptr->skilltype][b_ptr->abilitynum])
            continue;
        if (!prereqs(b_ptr->skilltype, b_ptr->abilitynum))
            continue;
        if (best < 0 || cost[b_ptr->skilltype] < best)
            best = cost[b_ptr->skilltype];
    }
    return best;
}

/* What the shell's docks and status band use; reads only. */
static void read_context(void)
{
    int py = p_ptr->py, px = p_ptr->px;
    bool on_map = state[ST_IN_DUNGEON] && cave_feat && in_bounds(py, px);
    /* The inventory is allocated during start-up, after the first screens. */
    object_type *light = inventory ? &inventory[INVEN_LITE] : NULL;

    if (!hjkl_movement && !angband_keyset)
        state[ST_KEYSET] = KEYMAP_MODE_SIL;
    else if (hjkl_movement && !angband_keyset)
        state[ST_KEYSET] = KEYMAP_MODE_SIL_HJKL;
    else if (!hjkl_movement && angband_keyset)
        state[ST_KEYSET] = KEYMAP_MODE_ANGBAND;
    else
        state[ST_KEYSET] = KEYMAP_MODE_ANGBAND_HJKL;
    state[ST_STEALTH_MODE] = p_ptr->stealth_mode;
    state[ST_SONG1] = p_ptr->song1;
    state[ST_SONG2] = p_ptr->song2;
    state[ST_FOOD] = p_ptr->food;
    state[ST_BLIND] = p_ptr->blind;
    state[ST_CONFUSED] = p_ptr->confused;
    state[ST_AFRAID] = p_ptr->afraid;
    state[ST_POISONED] = p_ptr->poisoned;
    state[ST_CUT] = p_ptr->cut;
    state[ST_STUN] = p_ptr->stun;
    state[ST_ENTRANCED] = p_ptr->entranced;
    state[ST_SPEED] = p_ptr->pspeed;
    state[ST_LIGHT_TURNS] = (light && light->tval == TV_LIGHT && light->timeout > 0) ? light->timeout : -1;
    state[ST_ON_THE_RUN] = p_ptr->on_the_run;
    state[ST_NEW_EXP] = p_ptr->new_exp;
    state[ST_BOW] = (inventory && inventory[INVEN_BOW].k_idx) ? 1 : 0;
    state[ST_QUIVER1] = (inventory && inventory[INVEN_QUIVER1].k_idx) ? inventory[INVEN_QUIVER1].number : 0;
    state[ST_QUIVER2] = (inventory && inventory[INVEN_QUIVER2].k_idx) ? inventory[INVEN_QUIVER2].number : 0;
    state[ST_TRUCE] = p_ptr->truce ? 1 : 0;
    state[ST_STAFFS] = state[ST_HORNS] = 0;
    state[ST_FLASK] = state[ST_POTIONS] = state[ST_FOOD_CARRIED] = state[ST_THROWING] = 0;
    for (int i = 0; inventory && i < INVEN_PACK; i++)
    {
        u32b f1, f2, f3;
        if (!inventory[i].k_idx)
            continue;
        if (inventory[i].tval == TV_FLASK && !state[ST_FLASK])
            state[ST_FLASK] = i + 1;
        if (inventory[i].tval == TV_POTION)
            state[ST_POTIONS] += inventory[i].number;
        if (inventory[i].tval == TV_STAFF)
            state[ST_STAFFS]++;
        if (inventory[i].tval == TV_HORN)
            state[ST_HORNS]++;
        if (inventory[i].tval == TV_FOOD)
            state[ST_FOOD_CARRIED] += inventory[i].number;
        /* As do_cmd_throw looks for something to throw at the nearest target. */
        object_flags(&inventory[i], &f1, &f2, &f3);
        if (f3 & TR3_THROWING)
            state[ST_THROWING] = 1;
    }
    state[ST_CAN_EXCHANGE] = p_ptr->active_ability[S_STL][STL_EXCHANGE_PLACES] ? 1 : 0;
    state[ST_CAN_SING] = 0;
    for (int i = 0; i < SNG_WOVEN_THEMES; i++)
        if (p_ptr->active_ability[S_SNG][i])
            state[ST_CAN_SING] = 1;
    state[ST_SKILL_COST] = 0;
    for (int i = 0; i < S_MAX; i++)
    {
        int cost = (p_ptr->skill_base[i] + 1) * 100;
        if (p_ptr->skill_base[i] > 0 && (!state[ST_SKILL_COST] || cost < state[ST_SKILL_COST]))
            state[ST_SKILL_COST] = cost;
    }
    state[ST_MIN_DEPTH] = min_depth();
    state[ST_AUTO_MORE] = auto_more ? 1 : 0;
    state[ST_TUTORIAL] = p_ptr->game_type != 0 ? 1 : 0;

    state[ST_UNDER_FEATURE] = 0;
    state[ST_UNDER_OBJECT] = 0;
    state[ST_MONSTERS_IN_VIEW] = 0;
    state[ST_MONSTERS_ADJACENT] = 0;
    state[ST_DOORS_ADJACENT] = 0;
    state[ST_UNDER_CONTAINER] = 0;
    state[ST_ABILITY_COST] = -1;
    if (!on_map)
        return;

    state[ST_ABILITY_COST] = cheapest_ability();
    if (cave_down_stairs_bold(py, px))
        state[ST_UNDER_FEATURE] = 1;
    else if (cave_up_stairs_bold(py, px))
        state[ST_UNDER_FEATURE] = 2;
    else if (cave_forge_bold(py, px))
        state[ST_UNDER_FEATURE] = 3;
    if (cave_o_idx[py][px] > 0)
    {
        object_type *o_ptr = &o_list[cave_o_idx[py][px]];
        /* As do_cmd_destroy tells the crown apart. */
        state[ST_UNDER_OBJECT]
            = (o_ptr->name1 >= ART_MORGOTH_1 && o_ptr->name1 <= ART_MORGOTH_3) ? 2 : 1;
        if (o_ptr->tval == TV_CHEST)
            state[ST_UNDER_CONTAINER] = !o_ptr->pval ? 4
                : (o_ptr->pval > 0 && chest_traps[o_ptr->pval] && object_known_p(o_ptr)) ? 2 : 1;
        else if (o_ptr->tval == TV_SKELETON)
            state[ST_UNDER_CONTAINER] = o_ptr->pval ? 3 : 4;
    }
    for (int i = 1; i < mon_max; i++)
    {
        monster_type *m_ptr = &mon_list[i];
        if (!m_ptr->r_idx || !m_ptr->ml || !in_bounds(m_ptr->fy, m_ptr->fx))
            continue;
        /* As the monster list ('[') counts monsters in view. */
        if (player_has_los_bold(m_ptr->fy, m_ptr->fx))
            state[ST_MONSTERS_IN_VIEW]++;
        if (ABS(m_ptr->fy - py) <= 1 && ABS(m_ptr->fx - px) <= 1)
            state[ST_MONSTERS_ADJACENT]++;
    }
    for (int dy = -1; dy <= 1; dy++)
        for (int dx = -1; dx <= 1; dx++)
        {
            int y = py + dy, x = px + dx;
            if ((dy || dx) && in_bounds(y, x) && (cave_info[y][x] & CAVE_MARK)
                && cave_known_closed_door_bold(y, x))
                state[ST_DOORS_ADJACENT]++;
        }
}

/* What is drawn over the map: the cells that differ from the screen the
 * game saved before opening a menu, a list or a page. Reads only. */
static void read_screens(void)
{
    term *t = &data.t;
    int left = cols, right = -1, top = rows, bottom = -1;
    int sidebar = 0, kept = 0;

    state[ST_COMMAND] = (waiting && inkey_flag) ? 1 : 0;
    state[ST_SCREENS] = character_icky;
    state[ST_OVER_X] = state[ST_OVER_Y] = 0;
    state[ST_OVER_WIDTH] = state[ST_OVER_HEIGHT] = 0;
    state[ST_PAGE] = 0;
    if (!state[ST_IN_DUNGEON] || character_icky <= 0 || !t->scr || !t->mem)
        return;
    for (int y = ROW_MAP; y < rows; y++)
        for (int x = 0; x < cols; x++)
        {
            bool same = t->scr->a[y][x] == t->mem->a[y][x] && t->scr->c[y][x] == t->mem->c[y][x];
            if (x < COL_MAP && t->mem->c[y][x] != ' ' && t->mem->c[y][x] != 0)
            {
                sidebar++;
                kept += same;
            }
            if (same)
                continue;
            left = MIN(left, x);
            right = MAX(right, x);
            top = MIN(top, y);
            bottom = MAX(bottom, y);
        }
    if (right < 0)
        return;
    state[ST_OVER_X] = left;
    state[ST_OVER_Y] = top;
    state[ST_OVER_WIDTH] = right - left + 1;
    state[ST_OVER_HEIGHT] = bottom - top + 1;
    /* Letters of a page can fall on the same ones of the sidebar. */
    state[ST_PAGE] = kept * 4 < sidebar ? 1 : 0;
}

static void present(void)
{
    /* character_dungeon stays set at the title menu after a game ends. */
    state[ST_IN_DUNGEON] = (character_dungeon && p_ptr->playing) ? 1 : 0;
    state[ST_HP] = p_ptr->chp;
    state[ST_MAX_HP] = p_ptr->mhp;
    state[ST_VOICE] = p_ptr->csp;
    state[ST_MAX_VOICE] = p_ptr->msp;
    state[ST_DEPTH] = p_ptr->depth;
    state[ST_PLAYER_X] = p_ptr->px;
    state[ST_PLAYER_Y] = p_ptr->py;
    state[ST_MAP_X] = p_ptr->wx;
    state[ST_MAP_Y] = p_ptr->wy;
    state[ST_MSG_COUNT] = message_num();
    state[ST_WAITING] = waiting ? 1 : 0;
    read_context();
    read_screens();
    if (character_generated)
        send_messages();
    state[ST_GRAPHICS] = graphics ? 1 : 0;
    state[ST_ICON_ALERT_ATTR] = (byte)misc_to_attr[ICON_ALERT];
    state[ST_ICON_ALERT_CHAR] = (byte)misc_to_char[ICON_ALERT];
    state[ST_ICON_GLOW_ATTR] = (byte)misc_to_attr[ICON_GLOW];
    state[ST_ICON_GLOW_CHAR] = (byte)misc_to_char[ICON_GLOW];
    ra_ask(waiting ? ask_json() : "");
#ifndef RA_REPLAY
    if (graphics)
        ra_terrain(terrain, cols, rows);
#endif
    ra_present(screen, cols, rows, cursor_x, cursor_y, cursor_visible ? 1 : 0, state, ST_FIELDS);
}

static void send_palette(void)
{
    ra_palette(&angband_color_table[0][0], 256);
}

/*
 * Moves queued keys into the term's key queue. Escape goes in as a back-quote,
 * which inkey() turns into Escape: pref-gcu.prf has macros for terminals whose
 * arrow keys start with Escape, so on Escape itself the game would wait half a
 * second for the rest of one. (The macro editor reads keys as they are.)
 *
 * An answer that is more than a key becomes the keys the question on show
 * needs (port/ask.c); what was queued after it waits until the game has read
 * them. While the game only looks whether a key was pressed, answers wait.
 */
static bool take_keys(void)
{
    static int held = 0;
    bool any = FALSE;
    int key;
    char keys[128];

    while ((key = held ? held : ra_poll_key()) != 0)
    {
        int n = 0;
        held = 0;
        if (key < RA_ITEM)
        {
            Term_keypress(key == ESCAPE && !inkey_base ? '`' : key);
            any = TRUE;
            continue;
        }
        if (!waiting)
        {
            held = key;
            return any;
        }
        if ((key & 0xF0000) == RA_ITEM)
        {
            /* With a command before it ("q", this item): for its prompt. */
            if (inkey_flag && !any)
                continue;
            ask_pick_item(key & 0xFFFF);
            if (any)
                return TRUE;
            n = ask_picked_keys(keys);
        }
        else if ((key & 0xF0000) == RA_POINTS)
            n = ask_points_keys((key >> 8) & 0xFF, key & 0xFF, keys, (int)sizeof(keys));
        else if ((key & 0xF0000) == RA_LINE)
            n = ask_line_keys((key >> 8) & 0xFF, key & 0xFF, keys, (int)sizeof(keys));
        for (int i = 0; i < n; i++)
            Term_keypress(keys[i]);
        if (n)
            return TRUE;
    }
    return any;
}

/*
 * Saves when the page asks for it (it was hidden, or a while has passed): only
 * where the save command would run, at a map command, and never in the
 * tutorial, which Sil does not save. As do_cmd_save_game, without its messages
 * and without ending stealth mode.
 */
static void save_if_asked(void)
{
    bool ok;

    if (!inkey_flag || !state[ST_IN_DUNGEON] || !savefile[0] || p_ptr->is_dead)
        return;
    if (DEPLOYMENT && p_ptr->game_type != 0)
        return;
    if (!ra_save_request())
        return;
    my_strcpy(p_ptr->died_from, "(saved)", sizeof(p_ptr->died_from));
    ok = save_player();
    my_strcpy(p_ptr->died_from, "(alive and well)", sizeof(p_ptr->died_from));
    ra_saved(ok ? 1 : 0);
}

/* The page's setting for an option of Sil's own. */
static bool take_options(void)
{
    int request = (inkey_flag && state[ST_IN_DUNGEON]) ? ra_option_request() : 0;

    if (!request)
        return FALSE;
    auto_more = request == 2;
    return TRUE;
}

static errr Term_xtra_web(int n, int v)
{
    /*
     * Tiles: read the graphics preferences as upstream's X11 build does
     * (graf.prf -> graf-x11.prf -> graf-new.prf, MicroChasm's tile mapping),
     * not the curses build's ACS remapping (graf-gcu.prf). main.c names the
     * system after the module ("gcu", the slot this module takes) once
     * init_web returns (after this hook has already been called from
     * Term_activate), so the name is put back on every call: the
     * introduction screen calls here before init_angband reads any
     * preference file.
     */
    if (graphics && strcmp(ANGBAND_SYS, "x11") != 0)
        ANGBAND_SYS = "x11";
    switch (n)
    {
    case TERM_XTRA_EVENT:
        if (take_keys())
            return 0;
        if (!v)
            return 0;
        /* The item chosen with the command that asks for it. */
        {
            char keys[4];
            int n = ask_picked_keys(keys);
            for (int i = 0; i < n; i++)
                Term_keypress(keys[i]);
            if (n)
                return 0;
        }
        /* Block until a key arrives, showing the latest screen first. */
        waiting = TRUE;
        present();
        do
        {
            if (take_options())
                present();
            save_if_asked();
            ra_service();
            ra_wait_for_key();
        } while (!take_keys());
        waiting = FALSE;
        return 0;

    case TERM_XTRA_FLUSH:
        ra_flush_keys();
        return 0;

    case TERM_XTRA_CLEAR:
        for (int i = 0; i < cols * rows; i++)
        {
            screen[i * 2] = ' ';
            screen[i * 2 + 1] = TERM_WHITE;
        }
        return 0;

    case TERM_XTRA_SHAPE:
        cursor_visible = v ? TRUE : FALSE;
        return 0;

    case TERM_XTRA_FRESH:
        present();
        return 0;

    case TERM_XTRA_REACT:
        send_palette();
        return 0;

    case TERM_XTRA_DELAY:
        if (v > 0)
        {
            present();
            ra_sleep(v);
        }
        return 0;

    case TERM_XTRA_NOISE:
    case TERM_XTRA_SOUND:
    case TERM_XTRA_FROSH:
    case TERM_XTRA_BORED:
    case TERM_XTRA_ALIVE:
    case TERM_XTRA_LEVEL:
        return 0;
    }
    return 1;
}

static errr Term_curs_web(int x, int y)
{
    cursor_x = x;
    cursor_y = y;
    return 0;
}

static errr Term_wipe_web(int x, int y, int n)
{
    for (int i = 0; i < n && x + i < cols; i++)
    {
        int at = (y * cols + x + i) * 2;
        screen[at] = ' ';
        screen[at + 1] = TERM_WHITE;
        terrain[at] = terrain[at + 1] = 0;
    }
    return 0;
}

static errr Term_text_web(int x, int y, int n, byte a, cptr cp)
{
    for (int i = 0; i < n && x + i < cols; i++)
    {
        int at = (y * cols + x + i) * 2;
        screen[at] = (byte)cp[i];
        screen[at + 1] = a;
        terrain[at] = terrain[at + 1] = 0;
    }
    return 0;
}

/*
 * Tiles (higher_pict): each cell's tile (attr, char with the high bit set:
 * row attr & 0x3F, column char & 0x3F of the sheet) and the terrain under
 * it, for the page to draw as main-x11.c's Term_pict_x11 does.
 */
static errr Term_pict_web(int x, int y, int n, const byte *ap, const char *cp, const byte *tap,
                          const char *tcp)
{
    for (int i = 0; i < n && x + i < cols; i++)
    {
        int at = (y * cols + x + i) * 2;
        screen[at] = (byte)cp[i];
        screen[at + 1] = ap[i];
        terrain[at] = (byte)tcp[i];
        terrain[at + 1] = tap[i];
    }
    return 0;
}

static void Term_init_web(term *t)
{
    (void)t;
    send_palette();
}

static void Term_nuke_web(term *t)
{
    (void)t;
}

/*
 * Sil's Unix build drops setuid/setgid privileges at startup (files.c
 * safe_setuid_drop) and quits if that fails. In the browser there are no
 * privileges to drop, but Emscripten's C library reports these calls as
 * failing; these definitions take precedence when linking and succeed.
 */
int setregid(gid_t rgid, gid_t egid)
{
    (void)rgid;
    (void)egid;
    return 0;
}

int setegid(gid_t gid)
{
    (void)gid;
    return 0;
}

int setgid(gid_t gid)
{
    (void)gid;
    return 0;
}

int setreuid(uid_t ruid, uid_t euid)
{
    (void)ruid;
    (void)euid;
    return 0;
}

const char help_web[] = "Rogue Archive (browser), subopts -w<cols> -h<rows> -g (tiles)";

errr init_web(int argc, char **argv)
{
    term *t = &data.t;

    /* Sub-options after "--": the window size the page has room for. */
    for (int i = 1; i < argc; i++)
    {
        if (strncmp(argv[i], "-w", 2) == 0)
            cols = atoi(argv[i] + 2);
        else if (strncmp(argv[i], "-h", 2) == 0)
            rows = atoi(argv[i] + 2);
        else if (strcmp(argv[i], "-g") == 0)
            graphics = TRUE;
    }
    if (cols < WEB_COLS_MIN)
        cols = WEB_COLS_MIN;
    if (cols > WEB_COLS_MAX)
        cols = WEB_COLS_MAX;
    if (rows < WEB_ROWS_MIN)
        rows = WEB_ROWS_MIN;
    if (rows > WEB_ROWS_MAX)
        rows = WEB_ROWS_MAX;

    term_init(t, cols, rows, 256);
    /* The page draws the cursor itself (as the GCU port's "hard" cursor). */
    t->soft_cursor = FALSE;
    t->attr_blank = TERM_WHITE;
    t->char_blank = ' ';
    t->init_hook = Term_init_web;
    t->nuke_hook = Term_nuke_web;
    t->xtra_hook = Term_xtra_web;
    t->curs_hook = Term_curs_web;
    t->wipe_hook = Term_wipe_web;
    t->text_hook = Term_text_web;
    if (graphics)
    {
        /* MicroChasm's tiles, as upstream's X11 build sets them up (-g). */
        use_graphics = GRAPHICS_MICROCHASM;
        use_transparency = TRUE;
        ANGBAND_GRAF = "new";
        t->higher_pict = TRUE;
        t->pict_hook = Term_pict_web;
    }
    t->data = &data;
    Term_activate(t);
    angband_term[0] = t;
    return 0;
}
