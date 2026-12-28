/* SPDX-License-Identifier: BSD-3-Clause */
/*
 * What Rogue is waiting for, and the game in progress, for the page (Rogue
 * Archive).
 *
 * Rogue asks its questions by printing a line and reading a key, so the screen
 * alone cannot tell a question from a message that looks like one, or name the
 * items it could be answered with. The functions that ask are linked through
 * wrappers here (wasm-ld --wrap; WRAPPED in scripts/build.sh): each notes what
 * Rogue is doing while its own function runs, unchanged. When Rogue waits for
 * a key, the innermost note and the data behind it (the pack, the options, who
 * killed the hero...) go to the page as JSON. Nothing here draws a random
 * number or changes the game.
 *
 * Lists and texts that only wait to be closed (the inventory, the discoveries,
 * the help) are not drawn at all when the page shows them itself
 * (ra_sheets_wanted): the wrapper waits for a key and returns.
 *
 * The game in progress: a terminal that hangs up makes Rogue save (save.c
 * auto_save, on SIGHUP). A page that goes away gives no such signal in time,
 * so the savefile is written while Rogue waits: at once when the page is
 * hidden, every few commands, and after a moment without a key. It goes to
 * <savefile>.auto, never over a savefile, as the game was at the last command
 * prompt; it is deleted when the game ends.
 */
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include "curses.h"
#include "rogue.h"
#include "extern.h"
#include "rogue-archive.h"

extern char version[];

/* ------------------------------------------------------------------------- */
/* What Rogue is doing: the innermost of these is what a key answers. */

typedef struct
{
    const char *kind;
    /* New for each time Rogue starts asking. */
    int serial;
    const char *purpose;
    int type;
    bool insist;
    const char *thing;
    int amount;
    int flags;
    char monst;
} Doing;

#define MAX_DOING 24
static Doing doing[MAX_DOING];
static int depth = 0;
static int serials = 0;
static bool over = FALSE;

static Doing *begin(const char *kind)
{
    Doing *now = &doing[depth < MAX_DOING - 1 ? depth++ : depth];
    memset(now, 0, sizeof *now);
    now->kind = kind;
    now->serial = ++serials;
    return now;
}

static void end(void)
{
    if (depth > 0)
        depth--;
}

static bool is_doing(const char *kind)
{
    return depth > 0 && strcmp(doing[depth - 1].kind, kind) == 0;
}

/* ------------------------------------------------------------------------- */
/* JSON */

#define JSON_SIZE 32768
static char json[JSON_SIZE];
static char sent[JSON_SIZE];
static size_t used;

static void put(const char *fmt, ...)
{
    va_list args;
    va_start(args, fmt);
    int n = vsnprintf(json + used, JSON_SIZE - used, fmt, args);
    va_end(args);
    if (n > 0)
        used = used + (size_t)n < JSON_SIZE ? used + (size_t)n : JSON_SIZE - 1;
}

static void put_text(const char *text)
{
    put("\"");
    for (const char *p = text ? text : ""; *p; p++)
    {
        unsigned char c = (unsigned char)*p;
        if (c == '"' || c == '\\')
            put("\\%c", c);
        else if (c < 32 || c > 126)
            put("\\u%04x", c);
        else
            put("%c", c);
    }
    put("\"");
}

static void put_field(const char *name, const char *text)
{
    put(",\"%s\":", name);
    put_text(text);
}

static void put_flag(const char *name, bool value)
{
    if (value)
        put(",\"%s\":true", name);
}

/* Whether the player knows what kind of thing this is. */
static bool identified(THING *obj)
{
    switch (obj->o_type)
    {
        case POTION: return pot_info[obj->o_which].oi_know;
        case SCROLL: return scr_info[obj->o_which].oi_know;
        case RING: return ring_info[obj->o_which].oi_know;
        case STICK: return ws_info[obj->o_which].oi_know;
        case WEAPON:
        case ARMOR: return (obj->o_flags & ISKNOW) != 0;
    }
    return TRUE;
}

/* Whether a prompt for `type` offers this object (pack.c inventory()). */
static bool suits(THING *obj, int type)
{
    return !type || type == obj->o_type
        || (type == CALLABLE && obj->o_type != FOOD && obj->o_type != AMULET)
        || (type == R_OR_S && (obj->o_type == RING || obj->o_type == STICK));
}

/* The pack, named as Rogue's inventory names it. */
static void put_pack(int type)
{
    put(",\"pack\":[");
    bool first = TRUE;
    for (THING *obj = pack; obj != NULL; obj = next(obj))
    {
        put(first ? "{" : ",{");
        first = FALSE;
        put("\"key\":\"%c\",\"type\":\"%c\",\"count\":%d", obj->o_packch, obj->o_type, obj->o_count);
        bool describe = inv_describe;
        inv_describe = FALSE;
        put_field("name", inv_name(obj, FALSE));
        inv_describe = describe;
        const char *use = obj == cur_weapon ? "weapon" : obj == cur_armor ? "armor"
            : obj == cur_ring[LEFT] ? "left" : obj == cur_ring[RIGHT] ? "right" : NULL;
        if (use)
            put_field("used", use);
        put_flag("known", identified(obj));
        put_flag("suits", suits(obj, type));
        if (obj->o_type == WEAPON && (obj->o_flags & ISMISL))
        {
            put_flag("missile", TRUE);
            /* Shot from the bow in hand, rather than thrown by hand. */
            put_flag("shot", cur_weapon != NULL && obj->o_launch >= 0 && obj->o_launch == cur_weapon->o_which);
            put_flag("needsBow", obj->o_launch >= 0);
        }
        put("}");
    }
    put("]");
}

/* The item last picked at a prompt. */
static THING *picked = NULL;

/* What the player calls this kind of thing (or this weapon or armour). */
static const char *name_given(THING *obj)
{
    if (!obj)
        return "";
    switch (obj->o_type)
    {
        case POTION: return pot_info[obj->o_which].oi_guess;
        case SCROLL: return scr_info[obj->o_which].oi_guess;
        case RING: return ring_info[obj->o_which].oi_guess;
        case STICK: return ws_info[obj->o_which].oi_guess;
        case WEAPON:
        case ARMOR: return obj->o_label;
    }
    return "";
}

/* One kind of thing in the discoveries (things.c print_disc), in table order. */
static void put_discovered(char type, struct obj_info *info, int count)
{
    static THING obj;
    obj.o_count = 1;
    obj.o_flags = 0;
    obj.o_type = type;
    for (int i = 0; i < count; i++)
        if (info[i].oi_know || info[i].oi_guess)
        {
            obj.o_which = i;
            put("%s{\"type\":\"%c\"", json[used - 1] == '[' ? "" : ",", type);
            put_field("name", inv_name(&obj, FALSE));
            put_flag("known", info[i].oi_know);
            put("}");
        }
}

static void put_option(const char *id, const char *label, const char *value)
{
    put("%s{\"id\":\"%s\"", json[used - 1] == '[' ? "" : ",", id);
    put_field("label", label);
    put(",\"value\":%s}", value);
}

/* The options in the order Rogue asks for them (options.c optlist). */
static void put_options(void)
{
    char text[8];
    put(",\"options\":[");
    put_option("terse", "Terse output", terse ? "true" : "false");
    put_option("flush", "Flush typeahead during battle", fight_flush ? "true" : "false");
    put_option("jump", "Show position only at end of run", jump ? "true" : "false");
    put_option("seefloor", "Show the lamp-illuminated floor", see_floor ? "true" : "false");
    put_option("passgo", "Follow turnings in passageways", passgo ? "true" : "false");
    put_option("tombstone", "Print out tombstone when killed", tombstone ? "true" : "false");
    snprintf(text, sizeof text, "%d", inv_type);
    put_option("inven", "Inventory style", text);
    put(",{\"id\":\"name\",\"label\":\"Name\",\"value\":");
    put_text(whoami);
    put("},{\"id\":\"fruit\",\"label\":\"Fruit\",\"value\":");
    put_text(fruit);
    put("},{\"id\":\"file\",\"label\":\"Save file\",\"value\":");
    put_text(file_name);
    put("}]");
}

/* The commands and what they do (extern.c helpstr). */
static void put_help(void)
{
    put(",\"help\":[");
    for (struct h_list *entry = helpstr; entry->h_desc != NULL; entry++)
    {
        const char *text = entry->h_desc;
        while (*text == '\t' || *text == ' ')
            text++;
        put(entry == helpstr ? "{" : ",{");
        put("\"code\":%d", (unsigned char)entry->h_ch);
        put_field("keys", entry->h_ch ? unctrl(entry->h_ch) : "");
        put_field("text", text);
        put_flag("listed", entry->h_print);
        put("}");
    }
    put("]");
}

/* The text of the main window, as Rogue drew it (the victory's two pages). */
static void put_lines(void)
{
    char line[256];
    int last = -1;
    for (int y = 0; y < stdscr->_maxy; y++)
        for (int x = 0; x < stdscr->_maxx; x++)
            if ((stdscr->cells[y * stdscr->_maxx + x] & A_CHARTEXT) != ' ')
                last = y;
    put(",\"lines\":[");
    for (int y = 0; y <= last; y++)
    {
        int length = 0;
        for (int x = 0; x < stdscr->_maxx && x < (int)sizeof line - 1; x++)
        {
            line[x] = (char)(stdscr->cells[y * stdscr->_maxx + x] & A_CHARTEXT);
            if (line[x] != ' ')
                length = x + 1;
        }
        line[length] = '\0';
        put(y ? "," : "");
        put_text(line);
    }
    put("]");
}

static void put_effects(void)
{
    put_flag("blind", on(player, ISBLIND));
    put_flag("confused", on(player, ISHUH));
    put_flag("hallucinating", on(player, ISHALU));
    put_flag("held", on(player, ISHELD));
    put_flag("floating", on(player, ISLEVIT));
    put_flag("hasted", on(player, ISHASTE));
    put_flag("seenStairs", ce(hero, stairs)
        || (stdscr->cells[stairs.y * stdscr->_maxx + stairs.x] & A_CHARTEXT) == STAIRS);
}

static void describe(void)
{
    static Doing nothing = {.kind = "busy"};
    Doing *now = depth > 0 ? &doing[depth - 1] : &nothing;
    const char *kind = now->kind;
    /* inv_name() and killname() write their answer to prbuf, which Rogue may
       be holding a name in (call(), call_it()). */
    char kept[2 * MAXSTR];
    memcpy(kept, prbuf, sizeof kept);
    used = 0;
    put("{\"kind\":\"%s\"", kind);
    if (strcmp(kind, "map") != 0)
        put(",\"serial\":%d", now->serial);
    if (strcmp(kind, "map") == 0)
    {
        put_flag("count", count > 0);
        put_effects();
        put_pack(0);
    }
    else if (strcmp(kind, "item") == 0)
    {
        put_field("purpose", now->purpose);
        put_flag("insist", now->insist);
        put_pack(now->type);
    }
    else if (strcmp(kind, "inventory") == 0 || strcmp(kind, "hand") == 0)
        put_pack(0);
    else if (strcmp(kind, "page") == 0)
    {
        /* A list Rogue draws itself: the pack ("map": from `i`; "item": from "*"), the discoveries. */
        const char *of = depth > 1 ? doing[depth - 2].kind : "";
        put_field("of", of);
        if (strcmp(of, "discoveries") != 0)
            put_pack(0);
    }
    else if (strcmp(kind, "discoveries") == 0)
    {
        put(",\"discoveries\":[");
        put_discovered(POTION, pot_info, MAXPOTIONS);
        put_discovered(SCROLL, scr_info, MAXSCROLLS);
        put_discovered(RING, ring_info, MAXRINGS);
        put_discovered(STICK, ws_info, MAXSTICKS);
        put("]");
    }
    else if (strcmp(kind, "options") == 0)
    {
        put_field("asking", now->purpose);
        put_options();
    }
    else if (strcmp(kind, "help") == 0)
        put_help();
    else if (strcmp(kind, "name") == 0)
    {
        put_field("thing", now->thing ? now->thing : picked ? inv_name(picked, TRUE) : "");
        put_field("was", name_given(picked));
    }
    else if (strcmp(kind, "symbol") == 0)
    {
        put(",\"monsters\":[");
        for (int i = 0; i < 26; i++)
        {
            put(i ? "," : "");
            put_text(monsters[i].m_name);
        }
        put("]");
    }
    else if (strcmp(kind, "won") == 0)
        put_lines();
    else if (strcmp(kind, "end") == 0)
    {
        put(",\"gold\":%d,\"level\":%d,\"maxLevel\":%d,\"flags\":%d", now->amount, level, max_level, now->flags);
        put_field("name", whoami);
        if (now->flags == 0 || now->flags == 3)
            put_field("killer", killname(now->monst, TRUE));
        if (now->flags == 2)
            put_lines();
    }
    /* The question or message on the message line, whole. */
    static const char *questions[] = {"item", "name", "text", "save", "quit", NULL};
    for (const char **q = questions; *q; q++)
        if (strcmp(kind, *q) == 0)
            put_field("message", huh);
    put("}");
    memcpy(prbuf, kept, sizeof kept);
}

/* ------------------------------------------------------------------------- */
/* The game in progress */

#define KEEP_EVERY 10    /* commands */
#define KEEP_AFTER_MS 1500

/* The savefile as it would be written at the last command prompt. */
static char *kept_game = NULL;
static size_t kept_size = 0;
static bool unwritten = FALSE;
static int since_written = KEEP_EVERY;

static const char *auto_name(void)
{
    static char name[MAXSTR + 8];
    snprintf(name, sizeof name, "%s.auto", file_name);
    return name;
}

/* save.c save_file(), to memory: it changes nothing in the game but where the
   cursor is (state.c reads the window with mvwinch). */
static void note_game(void)
{
    char *memory = NULL;
    size_t size = 0;
    char screen[80];
    int cury = stdscr->_cury, curx = stdscr->_curx;
    FILE *out = open_memstream(&memory, &size);
    if (!out)
        return;
    encwrite(version, strlen(version) + 1, out);
    memset(screen, 0, sizeof screen);
    sprintf(screen, "%d x %d\n", LINES, COLS);
    encwrite(screen, 80, out);
    rs_save_file(out);
    bool whole = !ferror(out);
    whole = fclose(out) == 0 && whole;
    stdscr->_cury = cury;
    stdscr->_curx = curx;
    if (!whole)
    {
        free(memory);
        return;
    }
    free(kept_game);
    kept_game = memory;
    kept_size = size;
    unwritten = TRUE;
    since_written++;
}

static void forget_game(void)
{
    over = TRUE;
    free(kept_game);
    kept_game = NULL;
    unwritten = FALSE;
    if (file_name[0])
        unlink(auto_name());
}

void ra_keep_game(void)
{
    if (over || !playing || !file_name[0])
        return;
    /* Killed in the turn that is still telling about it ("--More--"): Rogue
       does not restore the dead (save.c restore()). */
    if (pstats.s_hpt <= 0)
    {
        unlink(auto_name());
        unwritten = FALSE;
        return;
    }
    if (!unwritten || !kept_game)
        return;
    FILE *out = fopen(auto_name(), "w");
    if (!out)
        return;
    fwrite(kept_game, 1, kept_size, out);
    fclose(out);
    unwritten = FALSE;
    since_written = 0;
}

int ra_idle_ms(void)
{
    return unwritten && is_doing("map") ? KEEP_AFTER_MS : 0;
}

void ra_before_wait(void)
{
    if (is_doing("map") && count == 0 && !over)
    {
        note_game();
        if (since_written >= KEEP_EVERY && ra_sheets_wanted() >= 0)
            ra_keep_game();
    }
    describe();
    if (strcmp(json, sent) == 0)
        return;
    memcpy(sent, json, used + 1);
    ra_screen(json);
}

/* ------------------------------------------------------------------------- */
/* Rogue's functions that ask or show something */

/* The page shows this list or text: wait until the player closes it. */
static void shown_by_page(void)
{
    int c;
    do
        c = wgetch(stdscr);
    while (c != ' ' && c != ESCAPE && c != '\n' && c != '\r');
}

void __real_command(void);
void __wrap_command(void)
{
    begin("map");
    __real_command();
    end();
}

int __real_endmsg(void);
int __wrap_endmsg(void)
{
    begin("more");
    int answer = __real_endmsg();
    end();
    return answer;
}

void __real_show_win(char *message);
void __wrap_show_win(char *message)
{
    begin("overlay");
    __real_show_win(message);
    end();
}

char __real_add_line(char *fmt, char *arg);
char __wrap_add_line(char *fmt, char *arg)
{
    begin("page");
    char answer = __real_add_line(fmt, arg);
    end();
    return answer;
}

static bool insisting = FALSE;

THING *__real_get_item(char *purpose, int type);
THING *__wrap_get_item(char *purpose, int type)
{
    Doing *now = begin("item");
    now->purpose = purpose;
    now->type = type;
    now->insist = insisting;
    picked = __real_get_item(purpose, type);
    end();
    return picked;
}

void __real_whatis(bool insist, int type);
void __wrap_whatis(bool insist, int type)
{
    insisting = insist;
    __real_whatis(insist, type);
    insisting = FALSE;
}

bool __real_inventory(THING *list, int type);
bool __wrap_inventory(THING *list, int type)
{
    if (ra_sheets_wanted() <= 0 || list != pack)
        return __real_inventory(list, type);
    int found = 0;
    for (THING *obj = list; obj != NULL; obj = next(obj))
        if (suits(obj, type))
            found++;
    if (!found)
        return __real_inventory(list, type);
    /* From an item prompt the page already lists the pack. */
    if (!is_doing("item"))
    {
        begin("inventory");
        shown_by_page();
        end();
    }
    n_objs = found;
    return TRUE;
}

void __real_picky_inven(void);
void __wrap_picky_inven(void)
{
    begin("item")->purpose = "look at";
    __real_picky_inven();
    end();
}

void __real_discovered(void);
void __wrap_discovered(void)
{
    begin("discoveries");
    if (ra_sheets_wanted() > 0)
        shown_by_page();
    else
        __real_discovered();
    end();
}

void __real_help(void);
void __wrap_help(void)
{
    begin("help");
    if (ra_sheets_wanted() > 0)
        shown_by_page();
    else
        __real_help();
    end();
}

void __real_identify(void);
void __wrap_identify(void)
{
    begin("symbol");
    __real_identify();
    end();
}

bool __real_get_dir(void);
bool __wrap_get_dir(void)
{
    begin("direction");
    bool answer = __real_get_dir();
    end();
    return answer;
}

int __real_gethand(void);
int __wrap_gethand(void)
{
    begin("hand");
    int answer = __real_gethand();
    end();
    return answer;
}

/* How the option Rogue is asking for is answered. */
static int ask_option(const char *how, int (*ask)(void *, WINDOW *), void *option, WINDOW *win)
{
    bool in_options = is_doing("options");
    if (in_options)
        doing[depth - 1].purpose = how;
    int answer = ask(option, win);
    if (in_options)
        doing[depth - 1].purpose = "";
    return answer;
}

int __real_get_bool(void *vp, WINDOW *win);
int __wrap_get_bool(void *vp, WINDOW *win)
{
    return ask_option("yes-no", __real_get_bool, vp, win);
}

int __real_get_inv_t(void *vp, WINDOW *win);
int __wrap_get_inv_t(void *vp, WINDOW *win)
{
    return ask_option("style", __real_get_inv_t, vp, win);
}

int __real_get_str(void *vopt, WINDOW *win);
int __wrap_get_str(void *vopt, WINDOW *win)
{
    if (is_doing("options"))
        return ask_option("text", __real_get_str, vopt, win);
    if (is_doing("name"))
        return __real_get_str(vopt, win);
    begin("text");
    int answer = __real_get_str(vopt, win);
    end();
    return answer;
}

void __real_option(void);
void __wrap_option(void)
{
    begin("options");
    __real_option();
    end();
}

/* Naming a thing: `c`, or after using something still unknown. */
void __real_call(void);
void __wrap_call(void)
{
    picked = NULL;
    begin("name");
    __real_call();
    end();
}

void __real_call_it(struct obj_info *info);
void __wrap_call_it(struct obj_info *info)
{
    static char thing[MAXSTR];
    thing[0] = '\0';
    if (info >= pot_info && info < &pot_info[MAXPOTIONS])
        snprintf(thing, sizeof thing, "%s potion", p_colors[info - pot_info]);
    else if (info >= scr_info && info < &scr_info[MAXSCROLLS])
        snprintf(thing, sizeof thing, "scroll titled '%s'", s_names[info - scr_info]);
    else if (info >= ws_info && info < &ws_info[MAXSTICKS])
        snprintf(thing, sizeof thing, "%s %s", ws_made[info - ws_info], ws_type[info - ws_info]);
    else if (info >= ring_info && info < &ring_info[MAXRINGS])
        snprintf(thing, sizeof thing, "%s ring", r_stones[info - ring_info]);
    picked = NULL;
    begin("name")->thing = thing;
    __real_call_it(info);
    end();
}

void __real_save_game(void);
void __wrap_save_game(void)
{
    begin("save");
    __real_save_game();
    end();
}

/* save_file() ends the program: the savefile it writes takes over. */
void __real_save_file(FILE *savef);
void __wrap_save_file(FILE *savef)
{
    forget_game();
    __real_save_file(savef);
}

void __real_quit(int sig);
void __wrap_quit(int sig)
{
    begin("quit");
    __real_quit(sig);
    end();
}

void __real_shell(void);
void __wrap_shell(void)
{
    if (ra_sheets_wanted() < 0)
    {
        __real_shell();
        return;
    }
    /* There is no shell to escape to, and Rogue would clear the screen and
       wait for Return. */
    after = FALSE;
    msg("there is no shell here");
}

void __real_death(char monst);
void __wrap_death(char monst)
{
    forget_game();
    __real_death(monst);
}

void __real_total_winner(void);
void __wrap_total_winner(void)
{
    forget_game();
    begin("won");
    __real_total_winner();
    end();
}

void __real_score(int amount, int flags, char monst);
void __wrap_score(int amount, int flags, char monst)
{
    if (flags >= 0)
        forget_game();
    Doing *now = begin("end");
    now->amount = amount;
    now->flags = flags;
    now->monst = monst;
    __real_score(amount, flags, monst);
    end();
}
