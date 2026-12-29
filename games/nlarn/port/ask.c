/* SPDX-License-Identifier: GPL-3.0-or-later
 *
 * What the game asks whenever it waits for the player, as data for the page.
 *
 * Every way the game has to ask is a function of its display.c. Each of them
 * has a function of the port in front of it (--wrap, see scripts/sources.sh)
 * that notes what is asked and with which choices, and then lets the game's own
 * go on: it draws its window and waits for keys as on any terminal. When it
 * waits, the page gets the question. The page answers with keys, or with the
 * number of a choice, which this file turns into the keys that make it: it moves
 * the game's own selection there and looks whether it has arrived.
 */
#include <glib/gi18n.h>
#include <stdlib.h>
#include <string.h>

#include "display.h"
#include "extdefs.h"
#include "game.h"
#include "map.h"
#include "port.h"
#include "scoreboard.h"
#include "utils.h"

typedef enum {
    COMMAND, /* no question: the player's turn */
    MENU,
    YESNO,
    LIST,
    SPELLS,
    MONSTERS,
    COUNT,
    TEXT,
    DIRECTION,
    POSITION,
    MESSAGE,
    HISTORY,
    PICKUP,
} kind_t;

typedef struct question {
    kind_t kind;
    struct question *outer;
    unsigned window; /* the one it is asked in, once it has been */
    const char *title, *text;
    /* menus */
    const char **options, **details;
    const bool *disabled;
    guint n;
    int row; /* where its first option is */
    /* lists */
    player *p;
    inventory **inv;
    GPtrArray *actions;
    bool price, weight, account;
    int (*items)(item *);
    spell_t type;
    int (*spells)(spell *);
    /* numbers and words */
    int value;
    size_t max;
    const char *before;
    /* directions and places */
    const int *directions;
    bool ray, ball, travel, passable, visible;
    guint radius;
    message_log *log;
    const bool *pickup;
} question;

static question *asking;

/* Where in the game it is asked: a building, a menu of the port's. */
static const char *about;

bool ask_dead;

/* An answer on its way: the game's selection is moved until it is there. */
static struct {
    question *of;
    enum { NOWHERE, TO_ITEM, TO_SPELL, TO_ROW, TO_PLACE } to;
    gconstpointer item;
    int spell, rows, key, x, y, steps;
} goal;

/* What the game's lists show as selected. */
static const item *item_shown;
static int spell_shown = -1;
/* Where the game's cursor on the map is. */
static int cursor_x, cursor_y;

static unsigned waits = 1;
static bool scores_wanted;

/* *** windows *** */

/* A window that is not the question's own, while that one is still there:
 * one the port does not know. */
static bool inner(question *q, WINDOW *window)
{
    unsigned id = terminal_id(window);
    if (q->window && q->window != id && terminal_exists(q->window))
        return true;
    q->window = id;
    return false;
}

/* *** the messages *** */

static GPtrArray *news;
/* So much of the message the game is putting together was told already. */
static gsize told;

void __real_log_set_time(message_log *, unsigned);

static void tell(const message_log *log)
{
    if (log->buffer->len > told) {
        char *words = g_strstrip(str_strip(log->buffer->str + told));
        if (*words)
            g_ptr_array_add(news, words);
        else
            g_free(words);
        told = log->buffer->len;
    }
}

void __wrap_log_set_time(message_log *log, unsigned gtime)
{
    if (!news)
        news = g_ptr_array_new_with_free_func(g_free);
    tell(log);
    told = 0;
    __real_log_set_time(log, gtime);
}

/* *** describing *** */

static item *item_at(const question *q, guint n)
{
    return inv_get_filtered(*q->inv, n, q->items);
}

static guint items_of(const question *q)
{
    return inv_length_filtered(*q->inv, q->items);
}

/* The spells a list offers, in its order. */
static GPtrArray *spells_of(const question *q)
{
    GPtrArray *offered = g_ptr_array_new();
    for (guint i = 0; i < q->p->known_spells->len; i++) {
        spell *s = g_ptr_array_index(q->p->known_spells, i);
        if ((q->type == SC_MAX || spell_type(s) == q->type) && (!q->spells || q->spells(s)))
            g_ptr_array_add(offered, s);
    }
    return offered;
}

/* The key marked in a label: "(`KEY`d`end`)rop". */
static gunichar marked(const char *label)
{
    const char *mark = strstr(label, "`KEY`");
    return mark ? g_utf8_get_char(mark + 5) : 0;
}

static void json_key(GString *out, const char *name, gunichar key)
{
    char text[8] = "";
    text[key ? g_unichar_to_utf8(key, text) : 0] = '\0';
    json_text(out, name, text);
}

/* The row a menu's selection is on is the one between the arrows. */
static int menu_row(WINDOW *window)
{
    for (int y = 0; y < terminal_height(window); y++) {
        char *row = terminal_row(window, y, 0, terminal_width(window));
        bool here = strstr(row, "\xe2\x96\xba") != NULL;
        g_free(row);
        if (here)
            return y;
    }
    return 0;
}

static guint first_selected(const question *q, guint initial)
{
    guint at = initial < q->n ? initial : 0;
    if (q->disabled && q->n && q->disabled[at])
        for (guint i = 0; i < q->n; i++)
            if (!q->disabled[i])
                return i;
    return at;
}

static void ask_menu(GString *out, question *q, WINDOW *window)
{
    json_plain(out, "text", q->text);
    if (q->row < 0)
        q->row = menu_row(window) - q->value;
    json_number(out, "at", menu_row(window) - q->row);
    json_open(out, "options", '[');
    for (guint i = 0; i < q->n; i++) {
        json_open(out, NULL, '{');
        char *label = g_strstrip(str_strip(q->options[i]));
        json_text(out, "text", label);
        g_free(label);
        json_key(out, "key", marked(q->options[i]));
        if (q->details && q->details[i])
            json_plain(out, "about", q->details[i]);
        if (q->disabled && q->disabled[i])
            json_true(out, "off");
        json_close(out, '}');
    }
    json_close(out, ']');
}

static void ask_list(GString *out, question *q)
{
    guint count = items_of(q);
    if (q->account)
        json_number(out, "account", q->p->bank_account);
    if (q->weight) {
        json_text(out, "carries", player_inv_weight(q->p));
        json_text(out, "canCarry", player_can_carry(q->p));
    }
    json_open(out, "items", '[');
    for (guint i = 0; i < count; i++)
        scene_item(out, item_at(q, i), q->price, true);
    json_close(out, ']');
    if (!q->actions)
        return;
    json_open(out, "actions", '[');
    for (guint n = 0; n < q->actions->len; n++) {
        display_inv_callback *action = g_ptr_array_index(q->actions, n);
        json_open(out, NULL, '{');
        json_plain(out, "text", action->description);
        json_key(out, "key", marked(action->description) ? marked(action->description) : (gunichar)action->key);
        if (action->helpmsg)
            json_plain(out, "about", action->helpmsg);
        json_open(out, "for", '[');
        for (guint i = 0; i < count; i++)
            if (!action->checkfun || action->checkfun(q->p, action->inv, item_at(q, i)))
                json_number(out, NULL, i);
        json_close(out, ']');
        json_close(out, '}');
    }
    json_close(out, ']');
}

gchar *__real_spell_desc_by_id(spell_id);

static void ask_spells(GString *out, question *q)
{
    GPtrArray *offered = spells_of(q);
    json_open(out, "spells", '[');
    for (guint i = 0; i < offered->len; i++) {
        spell *s = g_ptr_array_index(offered, i);
        char *words = __real_spell_desc_by_id(s->id);
        json_open(out, NULL, '{');
        json_text(out, "code", spell_code(s));
        json_text(out, "name", spell_name(s));
        json_number(out, "level", spell_level(s));
        json_number(out, "knowledge", s->knowledge);
        json_plain(out, "about", words);
        json_close(out, '}');
        g_free(words);
    }
    json_close(out, ']');
    g_ptr_array_free(offered, true);
}

/* A scroll of genocide wants a monster's symbol, which a phone may not have on
 * its keyboard and a player not in mind: the names that go with each. */
static void ask_symbols(GString *out)
{
    json_open(out, "monsters", '[');
    for (monster_t type = 0; type < MT_MAX; type++) {
        if (monster_is_genocided(type))
            continue;
        json_open(out, NULL, '{');
        json_text(out, "name", monster_type_name(type));
        json_key(out, "key", (gunichar)monster_type_glyph(type));
        json_close(out, '}');
    }
    json_close(out, ']');
}

static void lines_of(GString *out, WINDOW *window)
{
    json_open(out, "lines", '[');
    for (int y = 1; y < terminal_height(window) - 1; y++) {
        char *row = terminal_row(window, y, 1, terminal_width(window) - 1);
        json_text(out, NULL, row);
        g_free(row);
    }
    json_close(out, ']');
}

static void ask_position(GString *out, question *q)
{
    json_plain(out, "text", q->text);
    json_open(out, "at", '[');
    json_number(out, NULL, cursor_x);
    json_number(out, NULL, cursor_y);
    json_close(out, ']');
    if (q->travel)
        json_true(out, "travel");
    if (q->visible)
        json_true(out, "visible");
    if (q->ray)
        json_true(out, "ray");
    if (q->ball)
        json_number(out, "radius", q->radius);
    /* The game describes the square while a place in view is looked for. */
    position pos = q->p->pos;
    X(pos) = cursor_x;
    Y(pos) = cursor_y;
    if (q->visible && pos_valid(pos) && !pos_identical(pos, q->p->pos)) {
        char *words = map_pos_examine(pos);
        json_plain(out, "says", g_strstrip(words));
        g_free(words);
    }
}

static int last_key;

static void describe(GString *out, question *q, WINDOW *window)
{
    static const char *const names[] = {"command", "menu",  "yesno",     "list",     "spells",  "monsters", "count",
                                        "text",    "direction", "position", "message", "history",  "pickup"};
    if (!q && window != stdscr) {
        json_text(out, "kind", "window");
        lines_of(out, window);
        return;
    }
    if (!q) {
        /* "/" and "g" want a direction to run to. */
        json_text(out, "kind", last_key == '/' || last_key == 'g' ? "run" : "command");
        return;
    }
    if (inner(q, window)) {
        json_text(out, "kind", "window");
        lines_of(out, window);
        return;
    }
    json_text(out, "kind", names[q->kind]);
    if (q->title)
        json_plain(out, "title", q->title);
    if (about)
        json_text(out, "about", about);
    switch (q->kind) {
    case MENU:
    case YESNO:
        ask_menu(out, q, window);
        break;
    case LIST:
        ask_list(out, q);
        break;
    case SPELLS:
        ask_spells(out, q);
        break;
    case MONSTERS:
        json_open(out, "names", '[');
        for (monster_t type = 0; type < MT_MAX; type++)
            if (!monster_is_genocided(type))
                json_text(out, NULL, monster_type_name(type));
        json_close(out, ']');
        break;
    case COUNT:
        json_plain(out, "text", q->text);
        json_number(out, "value", q->value);
        break;
    case TEXT:
        json_plain(out, "text", q->text);
        json_text(out, "value", q->before);
        json_number(out, "max", (gint64)q->max);
        if (q->max == 1)
            ask_symbols(out);
        break;
    case DIRECTION:
        json_plain(out, "text", q->text);
        json_open(out, "directions", '[');
        for (int dir = GD_SW; dir < GD_MAX; dir++)
            if (q->directions ? q->directions[dir] : dir != GD_CURR)
                json_number(out, NULL, dir);
        json_close(out, ']');
        break;
    case POSITION:
        ask_position(out, q);
        break;
    case MESSAGE:
        json_plain(out, "text", q->text);
        break;
    case HISTORY:
        json_open(out, "lines", '[');
        for (guint n = log_length(q->log); n > 0; n--) {
            message_log_entry *entry = log_get_entry(q->log, n - 1);
            json_open(out, NULL, '{');
            json_number(out, "turn", entry->gtime);
            json_plain(out, "text", entry->message);
            json_close(out, '}');
        }
        json_close(out, ']');
        break;
    case PICKUP:
        json_open(out, "sorts", '[');
        for (item_t type = IT_NONE + 1; type < IT_MAX; type++) {
            json_open(out, NULL, '{');
            json_text(out, "text", item_name_pl(type));
            json_key(out, "key", (gunichar)item_glyph(type));
            if (q->pickup[type])
                json_true(out, "on");
            json_close(out, '}');
        }
        json_close(out, ']');
        break;
    case COMMAND:
        break;
    }
}

/* Whether nothing is half done, so that the game can be written to its file: on
 * the map, at the menu of a building, and where a list waits for what is to be
 * done with its things. (A restored game goes on on the map.) */
static bool at_rest(void)
{
    static const char *const buildings[] = { "bank", "home", "school", "monastery" };
    if (!nlarn || !nlarn->p || !nlarn->player_stats_set || ask_dead)
        return false;
    if (!asking)
        return true;
    if (asking->outer)
        return false;
    if (asking->kind == LIST)
        return asking->actions != NULL;
    for (guint i = 0; about && asking->kind == MENU && i < G_N_ELEMENTS(buildings); i++)
        if (strcmp(about, buildings[i]) == 0)
            return true;
    return false;
}

void ask_again(WINDOW *window)
{
    static GString *messages, *last;
    /* Messages and all until the player has answered. */
    static unsigned told_at;
    static bool rang;
    if (!messages) {
        messages = g_string_new(NULL);
        last = g_string_new(NULL);
    }
    if (told_at != waits) {
        told_at = waits;
        g_string_truncate(messages, 0);
        json_open(messages, NULL, '[');
        if (nlarn && nlarn->log) {
            static bool begun;
            if (!news)
                news = g_ptr_array_new_with_free_func(g_free);
            if (!begun && run_resumed()) {
                /* What was said at the end of the last visit. */
                guint n = log_length(nlarn->log);
                for (guint i = n > 6 ? n - 6 : 0; i < n; i++)
                    json_plain(messages, NULL, log_get_entry(nlarn->log, i)->message);
            }
            begun = true;
            tell(nlarn->log);
        }
        for (guint i = 0; news && i < news->len; i++)
            json_text(messages, NULL, g_ptr_array_index(news, i));
        if (news)
            g_ptr_array_set_size(news, 0);
        json_close(messages, ']');
        rang = terminal_bell();
    }
    g_string_truncate(last, 0);
    json_open(last, NULL, '{');
    json_number(last, "wait", waits);
    json_open(last, "ask", '{');
    describe(last, asking, window);
    json_close(last, '}');
    g_string_append_printf(last, ",\"messages\":%s", messages->str);
    if (rang)
        json_true(last, "bell");
    if (ask_dead)
        json_true(last, "dead");
    if (at_rest())
        json_true(last, "keeps");
    if (keep_written())
        json_true(last, "kept");
    scene_status(last);
    scene_around(last);
    json_close(last, '}');
    host_ask(last->str, last->len);
}

/* *** answers *** */

static void special(int key)
{
    terminal_push(key, true);
}

static void press(int key)
{
    terminal_push(key, false);
}

static void go_to(int to, int key)
{
    goal.of = asking;
    goal.to = to;
    goal.key = key;
    goal.steps = -1;
}

void ask_answer(const ra_event *event)
{
    question *q = asking;
    goal.to = NOWHERE;
    switch (event->type) {
    case EV_KEEP:
        if (at_rest())
            keep_game();
        return;
    case EV_SCORES:
        scores_wanted = !q;
        return;
    case EV_COUNT:
        if (q && q->kind == COUNT) {
            char digits[12];
            g_snprintf(digits, sizeof digits, "%d", event->a);
            special(KEY_HOME);
            for (int i = 0; i < 8; i++)
                special(KEY_DC);
            for (char *at = digits; *at; at++)
                press(*at);
            press('\n');
        }
        return;
    case EV_TEXT:
        if (q && q->kind == TEXT) {
            char words[512];
            host_text(words, sizeof words);
            special(KEY_END);
            for (size_t i = 0; i < q->max; i++)
                special(KEY_BACKSPACE);
            for (char *at = words; *at; at = g_utf8_next_char(at))
                press((int)g_utf8_get_char(at));
            press('\n');
        }
        return;
    case EV_AIM:
        if (q && q->kind == POSITION) {
            go_to(TO_PLACE, 0);
            goal.x = event->a;
            goal.y = event->b;
        }
        return;
    case EV_ACT:
        if (q && q->kind == LIST && event->a >= 0 && (guint)event->a < items_of(q)) {
            go_to(TO_ITEM, event->b);
            goal.item = item_at(q, (guint)event->a);
        }
        return;
    case EV_CHOOSE:
        break;
    default:
        return;
    }
    if (!q || event->a < 0)
        return;
    guint n = (guint)event->a;
    if ((q->kind == MENU || q->kind == YESNO) && n < q->n) {
        go_to(TO_ROW, '\n');
        goal.rows = event->a;
    } else if (q->kind == LIST && n < items_of(q)) {
        go_to(TO_ITEM, '\n');
        goal.item = item_at(q, n);
    } else if (q->kind == SPELLS) {
        GPtrArray *offered = spells_of(q);
        if (n < offered->len) {
            go_to(TO_SPELL, '\n');
            goal.spell = ((spell *)g_ptr_array_index(offered, n))->id;
        }
        g_ptr_array_free(offered, true);
    } else if (q->kind == MONSTERS) {
        special(KEY_HOME);
        while (n--)
            special(KEY_DOWN);
        press('\n');
    } else if (q->kind == PICKUP && n > IT_NONE && n < IT_MAX) {
        press((int)item_glyph(n));
    }
}

static void show_scores(void);

/* One step of an answer that is on its way. */
static bool step(WINDOW *window)
{
    question *q = asking;
    if (goal.to == NOWHERE)
        return false;
    if (goal.of != q || inner(q, window)) {
        goal.to = NOWHERE;
        return false;
    }
    bool there = false;
    int most = 0;
    switch (goal.to) {
    case TO_ROW: {
        int at = menu_row(window) - q->row;
        there = at == goal.rows;
        most = (int)q->n;
        if (!there && goal.steps < most) {
            goal.steps++;
            special(KEY_DOWN);
            return true;
        }
        break;
    }
    case TO_ITEM:
        there = goal.steps >= 0 && item_shown == goal.item;
        most = (int)items_of(q);
        break;
    case TO_SPELL:
        there = goal.steps >= 0 && spell_shown == goal.spell;
        most = SP_MAX;
        break;
    case TO_PLACE:
        there = cursor_x == goal.x && cursor_y == goal.y;
        if (!there && goal.steps < 0) {
            goal.steps = 0;
            terminal_click(goal.x, goal.y);
            return true;
        }
        goal.key = '\n';
        break;
    default:
        break;
    }
    if (there) {
        press(goal.key);
        goal.to = NOWHERE;
        return true;
    }
    if ((goal.to == TO_ITEM || goal.to == TO_SPELL) && goal.steps < most) {
        /* From the top of the list downwards. */
        special(goal.steps < 0 ? KEY_HOME : KEY_DOWN);
        goal.steps++;
        return true;
    }
    /* The game does not let it go there. */
    beep();
    goal.to = NOWHERE;
    return false;
}

bool ask_go_on(WINDOW *window)
{
    if (scores_wanted && !asking) {
        scores_wanted = false;
        show_scores();
        return true;
    }
    return step(window);
}

void ask_passed(int code)
{
    last_key = code;
    waits++;
}

/* *** in front of the game's questions *** */

/* Some of the game's questions are made of others: "yes or no" is a menu. Then
 * the outer one, which knows more, has not been asked yet. */
static bool made_of(void)
{
    return asking && !asking->window;
}

#define ASK(q)                                                                                     \
    (q)->outer = asking;                                                                           \
    asking = (q)

#define ANSWERED(q) asking = (q)->outer

int __real_display_menu(const char *, const char *, const char **, const bool *, const char **, guint, guint);
int __wrap_display_menu(const char *title, const char *message, const char **options, const bool *disabled,
                        const char **details, guint n, guint initial)
{
    static bool begun;
    if (!begun) {
        /* The first one is the main menu. The page has had its own, with the
         * characters there are, so the answer is known: this one goes on. The
         * name chosen there takes the place of the settings' usual one. */
        begun = true;
        if (run_name() && !run_resumed()) {
            g_free(nlarn->p->name);
            nlarn->p->name = g_strdup(run_name());
        }
        return 0;
    }
    if (made_of())
        return __real_display_menu(title, message, options, disabled, details, n, initial);
    question q = {.kind = MENU, .title = title, .text = message, .options = options, .disabled = disabled,
                  .details = details, .n = n, .row = -1};
    q.value = (int)first_selected(&q, initial);
    ASK(&q);
    int answer = __real_display_menu(title, message, options, disabled, details, n, initial);
    ANSWERED(&q);
    return answer;
}

int __real_display_menu_at(int, int, const char *, const char *, const char **, const bool *, const char **, guint,
                           guint);
int __wrap_display_menu_at(int x, int y, const char *title, const char *message, const char **options,
                           const bool *disabled, const char **details, guint n, guint initial)
{
    if (made_of())
        return __real_display_menu_at(x, y, title, message, options, disabled, details, n, initial);
    question q = {.kind = MENU, .title = title, .text = message, .options = options, .disabled = disabled,
                  .details = details, .n = n, .row = -1};
    q.value = (int)first_selected(&q, initial);
    ASK(&q);
    int answer = __real_display_menu_at(x, y, title, message, options, disabled, details, n, initial);
    ANSWERED(&q);
    return answer;
}

int __real_display_get_yesno(const char *, const char *, const char *, const char *);
int __wrap_display_get_yesno(const char *text, const char *title, const char *yes, const char *no)
{
    /* As the game does it: a menu whose keys are the first letters, with "no" selected. */
    const char *words[2] = {yes ? yes : _("Yes"), no ? no : _("No")};
    char *labels[2];
    for (int i = 0; i < 2; i++)
        labels[i] = g_strdup_printf("`KEY`%.1s`end`%s", words[i], words[i] + 1);
    question q = {.kind = YESNO, .title = title, .text = text, .options = (const char **)labels, .n = 2, .row = -1,
                  .value = 1};
    ASK(&q);
    int answer = __real_display_get_yesno(text, title, yes, no);
    ANSWERED(&q);
    g_free(labels[0]);
    g_free(labels[1]);
    return answer;
}

item *__real_display_inventory(const char *, player *, inventory **, GPtrArray *, bool, bool, bool, int (*)(item *));
item *__wrap_display_inventory(const char *title, player *p, inventory **inv, GPtrArray *actions, bool price,
                               bool weight, bool account, int (*filter)(item *))
{
    question q = {.kind = LIST, .title = title, .p = p, .inv = inv, .actions = actions, .price = price,
                  .weight = weight, .account = account, .items = filter};
    ASK(&q);
    item *answer = __real_display_inventory(title, p, inv, actions, price, weight, account, filter);
    ANSWERED(&q);
    return answer;
}

spell *__real_display_spell_select(const char *, player *, spell_t, int (*)(spell *));
spell *__wrap_display_spell_select(const char *title, player *p, spell_t type, int (*filter)(spell *))
{
    question q = {.kind = SPELLS, .title = title, .p = p, .type = type, .spells = filter};
    ASK(&q);
    spell *answer = __real_display_spell_select(title, p, type, filter);
    ANSWERED(&q);
    return answer;
}

monster_t __real_display_monster_select(const char *);
monster_t __wrap_display_monster_select(const char *title)
{
    question q = {.kind = MONSTERS, .title = title};
    ASK(&q);
    monster_t answer = __real_display_monster_select(title);
    ANSWERED(&q);
    return answer;
}

int __real_display_get_count(const char *, int);
int __wrap_display_get_count(const char *text, int value)
{
    question q = {.kind = COUNT, .text = text, .value = value};
    ASK(&q);
    int answer = __real_display_get_count(text, value);
    ANSWERED(&q);
    return answer;
}

char *__real_display_get_string(const char *, const char *, const char *, size_t);
char *__wrap_display_get_string(const char *title, const char *text, const char *value, size_t max)
{
    question q = {.kind = TEXT, .title = title, .text = text, .before = value, .max = max};
    ASK(&q);
    char *answer = __real_display_get_string(title, text, value, max);
    ANSWERED(&q);
    return answer;
}

direction __real_display_get_direction(const char *, const char *, int *);
direction __wrap_display_get_direction(const char *title, const char *message, int *available)
{
    question q = {.kind = DIRECTION, .title = title, .text = message, .directions = available};
    ASK(&q);
    direction answer = __real_display_get_direction(title, message, available);
    ANSWERED(&q);
    return answer;
}

position __real_display_get_new_position(player *, position, const char *, bool, bool, bool, guint, bool, bool);
position __wrap_display_get_new_position(player *p, position start, const char *message, bool ray, bool ball,
                                         bool travel, guint radius, bool passable, bool visible)
{
    if (made_of())
        return __real_display_get_new_position(p, start, message, ray, ball, travel, radius, passable, visible);
    question q = {.kind = POSITION, .p = p, .text = message, .ray = ray, .ball = ball, .travel = travel,
                  .radius = radius, .passable = passable, .visible = visible};
    ASK(&q);
    position answer = __real_display_get_new_position(p, start, message, ray, ball, travel, radius, passable, visible);
    ANSWERED(&q);
    return answer;
}

position __real_display_get_position(player *, const char *, bool, bool, guint, bool, bool);
position __wrap_display_get_position(player *p, const char *message, bool ray, bool ball, guint radius, bool passable,
                                     bool visible)
{
    question q = {.kind = POSITION, .p = p, .text = message, .ray = ray, .ball = ball, .radius = radius,
                  .passable = passable, .visible = visible};
    ASK(&q);
    position answer = __real_display_get_position(p, message, ray, ball, radius, passable, visible);
    ANSWERED(&q);
    return answer;
}

int __real_display_show_message(const char *, const char *, int);
int __wrap_display_show_message(const char *title, const char *message, int indent)
{
    static bool begun;
    if (!begun) {
        /* The introduction, before the main menu: for somebody new. */
        begun = true;
        if (run_resumed())
            return 0;
        about = "welcome";
    }
    if (made_of())
        return __real_display_show_message(title, message, indent);
    question q = {.kind = MESSAGE, .title = title, .text = message};
    ASK(&q);
    int answer = __real_display_show_message(title, message, indent);
    ANSWERED(&q);
    if (g_strcmp0(about, "welcome") == 0)
        about = NULL;
    return answer;
}

void __real_display_show_history(message_log *, const char *);
void __wrap_display_show_history(message_log *log, const char *title)
{
    question q = {.kind = HISTORY, .title = title, .log = log};
    ASK(&q);
    __real_display_show_history(log, title);
    ANSWERED(&q);
}

void __real_display_config_autopickup(bool *);
void __wrap_display_config_autopickup(bool *settings)
{
    question q = {.kind = PICKUP, .pickup = settings};
    ASK(&q);
    __real_display_config_autopickup(settings);
    ANSWERED(&q);
}

/* *** what tells where the game's selection is *** */

char *__real_item_detailed_description(item *, bool, bool);
char *__wrap_item_detailed_description(item *it, bool known, bool shop)
{
    item_shown = it;
    return __real_item_detailed_description(it, known, shop);
}

gchar *__wrap_spell_desc_by_id(spell_id id)
{
    spell_shown = id;
    return __real_spell_desc_by_id(id);
}

GList *__real_map_ray(map *, position, position);
GList *__wrap_map_ray(map *m, position from, position to)
{
    GList *ray = __real_map_ray(m, from, to);
    if (ray) {
        cursor_x = X(to);
        cursor_y = Y(to);
    }
    return ray;
}

area *__real_area_new_circle_flooded(position, guint, area *);
area *__wrap_area_new_circle_flooded(position center, guint radius, area *obstacles)
{
    cursor_x = X(center);
    cursor_y = Y(center);
    return __real_area_new_circle_flooded(center, radius, obstacles);
}

void ask_cursor(int y, int x)
{
    cursor_y = y;
    cursor_x = x;
}

/* *** where it is asked *** */

#define PLACE(type, function, parameters, arguments, name)                                         \
    type __real_##function parameters;                                                             \
    type __wrap_##function parameters                                                              \
    {                                                                                              \
        const char *before = about;                                                                \
        about = name;                                                                              \
        type answer = __real_##function arguments;                                                 \
        about = before;                                                                            \
        return answer;                                                                             \
    }

PLACE(int, building_bank, (player * p), (p), "bank")
PLACE(int, building_home, (player * p), (p), "home")
PLACE(int, building_lrs, (player * p), (p), "taxes")
PLACE(int, building_school, (player * p), (p), "school")
PLACE(int, building_dndstore, (player * p), (p), "store")
PLACE(int, building_tradepost, (player * p), (p), "tradepost")
PLACE(int, building_monastery, (player * p), (p), "monastery")
PLACE(int, context_menu, (player * p, position pos, position *to), (p, pos, to), "square")
PLACE(int, player_select_bonus_stats, (bool none), (none), "build")

void __real_configure_defaults(const char *);
void __wrap_configure_defaults(const char *file)
{
    const char *before = about;
    about = "settings";
    __real_configure_defaults(file);
    about = before;
}

/* *** scores and the end *** */

static void show_scores(void)
{
    GList *scores = scores_load();
    char *text = scores_to_string(scores, NULL);
    about = "scores";
    __wrap_display_show_message(_("NLarn Hall of Fame"), text && *text ? text : _("\n...room for improvement...\n"), 12);
    about = NULL;
    g_free(text);
    if (scores)
        scores_destroy(scores);
}

GList *__real_score_add(score_t *);
GList *__wrap_score_add(score_t *score)
{
    /* The character is dead, or has won or left: nothing brings it back. */
    ask_dead = true;
    about = "end";
    return __real_score_add(score);
}
