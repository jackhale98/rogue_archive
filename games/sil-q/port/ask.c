/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * What Sil-Q is asking, from its own structures.
 *
 * The page can show Sil's lists, questions and texts as dialogs and buttons of
 * its own. For that it needs to know what is being asked: from what the game
 * holds (the items a prompt accepts, the abilities and their prices, a
 * question's answers), not from the letters on the screen. Sil's prompts are
 * plain functions that draw, wait for a key and return; port/ask-hooks.h has
 * their callers call the ra_* functions here instead, which note what is about
 * to be asked, call the game's own function, and forget it again. The game
 * draws, waits and decides exactly as before; answers are the keys a player
 * would press.
 *
 * ask_json() describes the question; everything in it is read, never written.
 */
#include "angband.h"

#include <string.h>

#include "ask.h"

/* Upstream (cmd4.c, obj-info.c); not in externs.h. */
extern int abilities_in_skill(int skilltype);
extern bool prereqs(int skilltype, int abilitynum);
extern int bane_type_killed(int i);
extern char *oath_desc1[];
extern char *oath_desc2[];
extern char *oath_reward[];

/* cmd4.c's BANE_TYPES and OATH_TYPES (the first entry is "Nothing"), and how
 * many of its foes a bane needs. */
#define BANES 9
#define OATHS 4
#define BANE_KILLS 4

enum ask_kind
{
    ASK_ITEM,
    ASK_TEXT,
    ASK_STRING,
    ASK_NAME,
    ASK_QUANTITY,
    ASK_CHECK,
    ASK_CHOICE,
    ASK_KEY
};

static const char *const kind_names[]
    = { "item", "text", "string", "name", "quantity", "check", "choice", "key" };

struct ask
{
    enum ask_kind kind;
    int serial;
    /* The function asking (get_com's callers). */
    const char *func;
    char prompt[160];
    /* The answer typed so far, and the longest or largest one allowed. */
    const char *value;
    int max;
    /* get_check_other's third answer. */
    char other;
    /* get_item's lists (USE_*). */
    int mode;
    /* The text to read, and the name over it. */
    const char *text;
    const object_type *object;
};

#define ASK_DEPTH 16
static struct ask asks[ASK_DEPTH];
static int ask_depth = 0;
static int ask_serial = 0;

/* The function of the game's own that waits for a key now (NULL in util.c's
 * prompts), and the serial its screen has while it stays open. */
static const char *wait_func = NULL;
static const char *last_func = NULL;
static int last_depth = 0;
static int last_serial = 0;

/* The skill whose abilities are listed (abilities_menu2). */
static int ability_skill = 0;

/* Points being shared out (gain_skills, player_birth_aux_2): the line the
 * game's cursor is on, and the skills as they were. */
static int points_row = 0;
static int points_base[S_MAX];

/* An item chosen on the page, until the prompt for it asks; -1 for none. */
static int picked = -1;

static struct ask *ask_push(enum ask_kind kind, cptr prompt)
{
    static struct ask spare;
    struct ask *ask = ask_depth < ASK_DEPTH ? &asks[ask_depth] : &spare;

    ask_depth++;
    memset(ask, 0, sizeof(*ask));
    ask->kind = kind;
    ask->serial = ++ask_serial;
    if (prompt)
        my_strcpy(ask->prompt, prompt, sizeof(ask->prompt));
    return ask;
}

static void ask_pop(void) { ask_depth--; }

static struct ask *ask_top(void)
{
    return ask_depth > 0 && ask_depth <= ASK_DEPTH ? &asks[ask_depth - 1] : NULL;
}

/* ------------------------------------------------------------------------- */
/* In front of the game's prompts. */

static bool in_points(void)
{
    return wait_func && (streq(wait_func, "gain_skills") || streq(wait_func, "player_birth_aux_2"));
}

/* A wait of the game's own: its menus draw and call inkey(). */
char ra_inkey(const char *func)
{
    int x, y;
    char key;

    if (last_func != func || last_depth != ask_depth)
    {
        last_serial = ++ask_serial;
        points_row = 0;
        for (int i = 0; i < S_MAX; i++)
            points_base[i] = p_ptr ? p_ptr->skill_base[i] : 0;
    }
    last_func = func;
    last_depth = ask_depth;
    wait_func = func;
    Term_locate(&x, &y);
    key = inkey();
    if (streq(func, "abilities_menu1"))
    {
        /* The skill it returns: its letter, or the line of the cursor. */
        if (key >= 'a' && key < 'a' + S_MAX)
            ability_skill = key - 'a';
        else if (key >= 'A' && key < 'A' + S_MAX)
            ability_skill = key - 'A';
        else
            ability_skill = y - 4;
    }
    else if (in_points())
    {
        int rows = streq(func, "gain_skills") ? S_MAX : A_MAX;
        if (key == '8')
            points_row = (points_row + rows - 1) % rows;
        else if (key == '2')
            points_row = (points_row + 1) % rows;
        else if (key == '\r' || key == '\n' || key == ESCAPE)
            last_func = NULL;
    }
    wait_func = NULL;
    return key;
}

/* util.c's prompts wait for themselves: no function of the game's does then. */
#define ASKING(call)                   \
    do                                 \
    {                                  \
        const char *outer = wait_func; \
        wait_func = NULL;              \
        call;                          \
        wait_func = outer;             \
        ask_pop();                     \
    } while (0)

bool ra_get_com(const char *func, cptr prompt, char *command)
{
    bool result;
    struct ask *ask = ask_push(ASK_KEY, prompt);

    ask->func = func;
    ASKING(result = get_com(prompt, command));
    return result;
}

bool ra_get_check(cptr prompt)
{
    bool result;

    ask_push(ASK_CHECK, prompt);
    ASKING(result = get_check(prompt));
    return result;
}

int ra_get_check_other(cptr prompt, char other)
{
    int result;
    struct ask *ask = ask_push(ASK_CHOICE, prompt);

    ask->other = other;
    ASKING(result = get_check_other(prompt, other));
    return result;
}

s16b ra_get_quantity(cptr prompt, int max)
{
    s16b amount;
    struct ask *ask = ask_push(ASK_QUANTITY, prompt);

    ask->max = max;
    ASKING(amount = get_quantity(prompt, max));
    return amount;
}

bool ra_term_get_string(cptr prompt, char *buf, size_t len)
{
    bool result;
    struct ask *ask = ask_push(ASK_STRING, prompt);

    ask->value = buf;
    ask->max = (int)len - 1;
    ASKING(result = term_get_string(prompt, buf, len));
    return result;
}

/* The question of typed text was printed before the call: the line up to the cursor. */
static void prompt_from_screen(char *buf, size_t len)
{
    size_t n = 0;
    int x, y;

    Term_locate(&x, &y);
    for (int i = 0; i < x && n < len - 1; i++)
    {
        byte a;
        char c;
        if (Term_what(i, y, &a, &c) == 0 && c)
            buf[n++] = c;
    }
    while (n && buf[n - 1] == ' ')
        n--;
    buf[n] = '\0';
}

bool ra_askfor(char *buf, size_t len, bool name)
{
    bool result;
    struct ask *ask = ask_push(name ? ASK_NAME : ASK_STRING, NULL);

    /* The three lines of a history: asked without a word (birth.c). */
    if (last_func && streq(last_func, "get_history"))
        ask->func = last_func;
    prompt_from_screen(ask->prompt, sizeof(ask->prompt));
    ask->value = buf;
    ask->max = (int)len - 1;
    ASKING(result = name ? askfor_name(buf, len) : askfor_aux(buf, len));
    return result;
}

bool ra_get_item(int *item, cptr prompt, cptr none, int mode)
{
    bool result;

    ask_push(ASK_ITEM, prompt)->mode = mode;
    result = get_item(item, prompt, none, mode);
    ask_pop();
    picked = -1;
    return result;
}

void ra_object_info_screen(const object_type *o_ptr)
{
    ask_push(ASK_TEXT, NULL)->object = o_ptr;
    object_info_screen(o_ptr);
    ask_pop();
}

void ra_note_info_screen(const object_type *o_ptr)
{
    ask_push(ASK_TEXT, "The note here reads:")->text = k_text + k_info[o_ptr->k_idx].text;
    note_info_screen(o_ptr);
    ask_pop();
}

bool ra_show_buffer(cptr buffer, cptr what, int line)
{
    bool result;

    ask_push(ASK_TEXT, what)->text = buffer;
    result = show_buffer(buffer, what, line);
    ask_pop();
    return result;
}

bool ra_show_file(cptr name, cptr what, int line)
{
    static char text[32768];
    char buf[1024];
    size_t len = 0;
    bool result;
    FILE *file = what ? my_fopen(name, "r") : NULL;

    text[0] = '\0';
    while (file && !my_fgets(file, buf, sizeof(buf)) && len + strlen(buf) + 2 < sizeof(text))
    {
        if (prefix(buf, "***** "))
            continue;
        len += strnfmt(text + len, sizeof(text) - len, "%s\n", buf);
    }
    if (file)
        my_fclose(file);
    ask_push(ASK_TEXT, what)->text = text;
    result = show_file(name, what, line);
    ask_pop();
    return result;
}

/* ------------------------------------------------------------------------- */
/* The description. */

static char json[65536];
static size_t json_len;

static void put(const char *s)
{
    size_t n = strlen(s);

    if (json_len + n < sizeof(json))
    {
        memcpy(json + json_len, s, n);
        json_len += n;
    }
    json[json_len] = '\0';
}

static void put_int(int n)
{
    char buf[16];

    strnfmt(buf, sizeof(buf), "%d", n);
    put(buf);
}

/* Sil's strings are Latin-1. */
static void put_char(byte c)
{
    char buf[4] = { 0 };

    if (c == '\n')
        put("\\n");
    else if (c < 0x20)
        put(" ");
    else if (c == '"' || c == '\\')
    {
        buf[0] = '\\';
        buf[1] = (char)c;
        put(buf);
    }
    else if (c < 0x80)
    {
        buf[0] = (char)c;
        put(buf);
    }
    else
    {
        buf[0] = (char)(0xC0 | (c >> 6));
        buf[1] = (char)(0x80 | (c & 0x3F));
        put(buf);
    }
}

static void put_text(const char *s)
{
    /* Room for what follows a very long text. */
    for (; *s && json_len < sizeof(json) - 4096; s++)
        put_char((byte)*s);
}

static void put_name(const char *name)
{
    put(json[json_len - 1] == '{' ? "\"" : ",\"");
    put(name);
    put("\":");
}

static void put_field(const char *name, const char *value)
{
    if (!value || !*value)
        return;
    put_name(name);
    put("\"");
    put_text(value);
    put("\"");
}

static void put_number(const char *name, int value)
{
    put_name(name);
    put_int(value);
}

static void put_key(char key)
{
    char s[2] = { key, '\0' };
    put_field("key", s);
}

static void open_rows(void) { put(",\"rows\":["); }
static void open_row(void) { put(json[json_len - 1] == '[' ? "{" : ",{"); }

/* A bow or a blade that glows is drawn in light blue, as show_inven does. */
static int item_color(object_type *o_ptr)
{
    if (weapon_glows(o_ptr))
        return TERM_L_BLUE;
    return tval_to_attr[o_ptr->tval % N_ELEMENTS(tval_to_attr)] % 16;
}

/* What can be done with an item, as the keys of Sil's commands, the likeliest
 * first: what each command's own prompt accepts (cmd2.c, cmd3.c, cmd6.c). */
static void put_actions(object_type *o_ptr, int slot)
{
    char keys[16];
    int n = 0;
    bool worn = slot >= INVEN_WIELD && slot < INVEN_TOTAL;
    object_type *light = &inventory[INVEN_LITE];

    if (slot == ASK_FLOOR)
        keys[n++] = 'g';
    if (worn)
    {
        if (slot == INVEN_QUIVER1 && inventory[INVEN_BOW].k_idx)
            keys[n++] = 'f';
        if (slot == INVEN_QUIVER2 && inventory[INVEN_BOW].k_idx)
            keys[n++] = 'F';
        keys[n++] = 'r';
    }
    else
    {
        switch (o_ptr->tval)
        {
        case TV_FOOD:
            keys[n++] = 'E';
            break;
        case TV_POTION:
            keys[n++] = 'q';
            break;
        case TV_STAFF:
            keys[n++] = 'a';
            break;
        case TV_HORN:
            keys[n++] = 'p';
            break;
        case TV_NOTE:
            keys[n++] = 'u';
            put_number("read", 1);
            break;
        case TV_FLASK:
            /* do_cmd_use_item refuels a lantern in use, and nothing else. */
            if (light->k_idx && light->sval == SV_LIGHT_LANTERN)
                keys[n++] = 'u';
            break;
        case TV_LIGHT:
            if (light->k_idx && light->sval == o_ptr->sval
                && (o_ptr->sval == SV_LIGHT_TORCH || o_ptr->sval == SV_LIGHT_LANTERN
                    || o_ptr->sval == SV_LIGHT_MALLORN))
                keys[n++] = 'u';
            break;
        }
        if (wield_slot(o_ptr) >= INVEN_WIELD)
        {
            keys[n++] = 'w';
            put_number("fits", wield_slot(o_ptr));
        }
    }
    keys[n++] = 'x';
    keys[n++] = 't';
    if (slot != ASK_FLOOR)
        keys[n++] = 'd';
    keys[n++] = '{';
    if (!worn)
        keys[n++] = 'k';
    keys[n] = '\0';
    put_field("acts", keys);
}

static void put_item(object_type *o_ptr, int slot, bool actions)
{
    char name[120];

    open_row();
    put_number("slot", slot);
    object_desc(name, sizeof(name), o_ptr, TRUE, 3);
    put_field("name", name);
    put_number("color", item_color(o_ptr));
    if (slot >= INVEN_WIELD && slot < INVEN_TOTAL)
        put_field("use", mention_use(slot));
    if (slot != ASK_FLOOR)
        put_key(index_to_label(slot));
    put_number("lb", o_ptr->weight * o_ptr->number);
    if (actions)
        put_actions(o_ptr, slot);
    put("}");
}

/* get_item's own rule for the item underfoot: the first acceptable one ('-'). */
static object_type *floor_item(void)
{
    int list[MAX_FLOOR_STACK];
    int n = scan_floor(list, MAX_FLOOR_STACK, p_ptr->py, p_ptr->px, 0x00);

    for (int i = 0; i < n; i++)
        if (item_tester_okay(&o_list[list[i]]))
            return &o_list[list[i]];
    return NULL;
}

/* The items of the lists given (USE_*) that the prompt accepts; the listings
 * (i, e) accept everything. */
static void put_items(int mode, bool actions)
{
    object_type *floor = (mode & USE_FLOOR) ? floor_item() : NULL;

    open_rows();
    for (int i = 0; i < INVEN_TOTAL; i++)
    {
        if (!(mode & (i < INVEN_WIELD ? USE_INVEN : USE_EQUIP)) || i == INVEN_PACK)
            continue;
        if (inventory[i].k_idx && item_tester_okay(&inventory[i]))
            put_item(&inventory[i], i, actions);
    }
    if (floor)
        put_item(floor, ASK_FLOOR, actions);
    put("]");
}

static void put_songs(void)
{
    put_number("song1", p_ptr->song1);
    put_number("song2", p_ptr->song2);
    open_rows();
    for (int i = 0; i < SNG_WOVEN_THEMES; i++)
    {
        ability_type *b_ptr = &b_info[ability_index(S_SNG, i)];
        if (!p_ptr->active_ability[S_SNG][i])
            continue;
        open_row();
        put_key('a' + i);
        put_field("name", b_name + b_ptr->name);
        put_field("about", b_text + b_ptr->text);
        put("}");
    }
    put("]");
}

/* What the next ability of a skill costs, as the abilities screen computes it. */
static int ability_cost(int skill)
{
    int cost = (abilities_in_skill(skill) + 1) * 500 - 500 * affinity_level(skill);
    return MAX(cost, 0);
}

static void put_skills(void)
{
    put_number("exp", p_ptr->new_exp);
    open_rows();
    for (int s = 0; s < S_MAX; s++)
    {
        int total = 0, open = 0;
        for (int i = 0; i < z_info->b_max; i++)
        {
            ability_type *b_ptr = &b_info[i];
            if (!b_ptr->name || b_ptr->skilltype != s)
                continue;
            total++;
            if (!p_ptr->have_ability[s][b_ptr->abilitynum] && prereqs(s, b_ptr->abilitynum))
                open++;
        }
        open_row();
        put_key('a' + s);
        put_field("name", skill_names_full[s]);
        put_number("points", p_ptr->skill_base[s]);
        put_number("have", abilities_in_skill(s));
        put_number("total", total);
        put_number("open", open);
        put_number("cost", ability_cost(s));
        put("}");
    }
    put("]");
}

static void put_abilities(int skill)
{
    bool quick = p_ptr->active_ability[S_PER][PER_QUICK_STUDY];

    if (skill < 0 || skill >= S_MAX)
        skill = 0;
    put_field("title", skill_names_full[skill]);
    put_number("exp", p_ptr->new_exp);
    put_number("cost", ability_cost(skill));
    put_number("points", p_ptr->skill_base[skill]);
    open_rows();
    for (int i = 0; i < z_info->b_max; i++)
    {
        ability_type *b_ptr = &b_info[i];
        int n = b_ptr->abilitynum;
        if (!b_ptr->name || b_ptr->skilltype != skill)
            continue;
        open_row();
        put_key('a' + n);
        put_field("name", b_name + b_ptr->name);
        put_field("about", b_text + b_ptr->text);
        if (skill == S_PER && n == PER_BANE && p_ptr->bane_type > 0)
        {
            put_field("chosen", bane_name[p_ptr->bane_type]);
            put_number("kills", bane_type_killed(p_ptr->bane_type));
        }
        if (skill == S_WIL && n == WIL_OATH && p_ptr->oath_type > 0)
        {
            put_field("chosen", oath_name[p_ptr->oath_type]);
            put_field("vow", oath_desc2[p_ptr->oath_type]);
            if (oath_invalid(p_ptr->oath_type))
                put_number("broken", 1);
        }
        if (p_ptr->have_ability[skill][n])
        {
            /* From an item, it is only borrowed. */
            put_field("state", p_ptr->active_ability[skill][n] ? "on" : "off");
            if (!p_ptr->innate_ability[skill][n])
                put_number("lent", 1);
        }
        else
        {
            put_field("state", prereqs(skill, n) ? "open" : "closed");
            put_number("level", b_ptr->level);
            if (b_ptr->prereqs && !quick)
            {
                char names[200] = "";
                bool met = FALSE;
                for (int j = 0; j < b_ptr->prereqs; j++)
                {
                    int s = b_ptr->prereq_skilltype[j], a = b_ptr->prereq_abilitynum[j];
                    if (j)
                        my_strcat(names, " or ", sizeof(names));
                    my_strcat(names, b_name + b_info[ability_index(s, a)].name, sizeof(names));
                    if (p_ptr->innate_ability[s][a])
                        met = TRUE;
                }
                put_field("needs", names);
                if (met)
                    put_number("met", 1);
            }
        }
        put("}");
    }
    put("]");
}

static void put_banes(void)
{
    open_rows();
    for (int i = 1; i < BANES; i++)
    {
        open_row();
        put_key('A' + i - 1);
        put_field("name", bane_name[i]);
        put_number("kills", bane_type_killed(i));
        put_number("needs", BANE_KILLS);
        put("}");
    }
    put("]");
}

static void put_oaths(void)
{
    open_rows();
    for (int i = 1; i < OATHS; i++)
    {
        open_row();
        put_key('A' + i - 1);
        put_field("name", oath_name[i]);
        put_field("about", oath_desc1[i]);
        put_field("vow", oath_desc2[i]);
        put_field("reward", oath_reward[i]);
        if (oath_invalid(i))
            put_number("broken", 1);
        put("}");
    }
    put("]");
}

/* birth.c's prices for a stat, from -4, and what there is to spend. */
static const int stat_costs[11] = { -4, -3, -2, -1, 0, 1, 3, 6, 10, 15, 21 };
#define STAT_POINTS 13

/* Points to share out: each line's value, what was added, and the most that
 * can be, at the game's own prices (the game still refuses too much). */
static void put_points(bool skills)
{
    int left = skills ? p_ptr->new_exp : STAT_POINTS;
    int added[MAX(S_MAX, A_MAX)];

    if (!skills)
    {
        for (int i = 0; i < A_MAX; i++)
        {
            added[i] = p_ptr->stat_base[i] - rp_ptr->r_adj[i] - hp_ptr->h_adj[i];
            left -= stat_costs[MIN(MAX(added[i] + 4, 0), 10)];
        }
    }
    put_number("left", left);
    put_number("row", points_row);
    open_rows();
    for (int i = 0; i < (skills ? S_MAX : A_MAX); i++)
    {
        int value = skills ? p_ptr->skill_base[i] : p_ptr->stat_base[i];
        int spare = left, next = 0, most;

        if (skills)
            added[i] = value - points_base[i];
        most = added[i];
        while (skills || most < 6)
        {
            /* The n-th point of a skill costs 100 n. */
            int price = skills ? (points_base[i] + most + 1) * 100
                               : stat_costs[most + 5] - stat_costs[MAX(most + 4, 0)];
            if (most == added[i])
                next = price;
            if (price > spare)
                break;
            spare -= price;
            most++;
        }
        open_row();
        put_field("name", skills ? skill_names_full[i] : stat_names_full[i]);
        put_number("value", value);
        put_number("added", added[i]);
        put_number("most", most);
        put_number("next", next);
        put("}");
    }
    put("]");
}

/* A text the game writes with text_out(), kept instead of drawn. */
static char caught[8192];

static void catch_text(byte a, cptr str)
{
    (void)a;
    my_strcat(caught, str, sizeof(caught));
}

/* What the game can say of an object's abilities, in caught[]. */
static void catch_info(
    const object_type *o_ptr, void (*flags)(const object_type *, u32b *, u32b *, u32b *))
{
    void (*old_hook)(byte, cptr) = text_out_hook;
    void (*old_flags)(const object_type *, u32b *, u32b *, u32b *) = object_info_out_flags;

    caught[0] = '\0';
    text_out_hook = catch_text;
    object_info_out_flags = flags;
    (void)object_info_out(o_ptr);
    text_out_hook = old_hook;
    object_info_out_flags = old_flags;
}

/* An object's description, as object_info_screen puts it together. */
static void put_object(const object_type *o_ptr)
{
    char name[120];
    cptr about = NULL, special = NULL;
    bool known = object_known_p(o_ptr);

    object_desc(name, sizeof(name), o_ptr, TRUE, 3);
    put_field("prompt", name);
    if (!adult_rand_artefacts && o_ptr->name1 && known && a_info[o_ptr->name1].text)
        about = a_text + a_info[o_ptr->name1].text;
    else if (object_aware_p(o_ptr) || known)
    {
        if (k_info[o_ptr->k_idx].text)
            about = k_text + k_info[o_ptr->k_idx].text;
        if (o_ptr->name2 && known && e_info[o_ptr->name2].text)
            special = e_text + e_info[o_ptr->name2].text;
    }
    catch_info(o_ptr, object_flags_known);

    put_name("text");
    put("\"");
    if (about)
    {
        put_text(about);
        put("\\n");
    }
    if (special)
    {
        put_text(special);
        put("\\n");
    }
    put_text(caught);
    if (!known)
        put("\\nThis item has not been identified.");
    else if (!about && !special && !caught[0])
        put("This item does not seem to possess any special abilities.");
    put("\"");
}

/* ------------------------------------------------------------------------- */
/* Menus the game keeps nowhere but on the screen: functions that print their
 * lettered lines, show the line the cursor is on, and take its letter or
 * Enter. Where each prints its lines is all that is known here. */

static const struct
{
    const char *func;
    byte col;
    byte row;
    byte width;
    bool smithing;
} menus[] = {
    { "main_menu_aux", 29, 2, 25, FALSE },
    { "options_menu", 2, 3, 60, FALSE },
    { "do_cmd_knowledge", 5, 4, 60, FALSE },
    { "do_cmd_macros", 5, 4, 60, FALSE },
    { "do_cmd_visuals", 5, 4, 60, FALSE },
    { "do_cmd_colors", 5, 4, 60, FALSE },
    { "smithing_menu_aux", 2, 2, 13, TRUE },
    { "create_tval_menu_aux", 16, 2, 19, TRUE },
    { "create_sval_menu_aux", 36, 2, 29, TRUE },
    { "numbers_menu_aux", 16, 2, 49, TRUE },
    { "enchant_menu_aux", 16, 2, 49, TRUE },
    { "artefact_menu_aux", 16, 2, 19, TRUE },
    { "artefact_flag_menu_aux", 36, 2, 29, TRUE },
    { "artefact_ability_menu_aux", 36, 2, 29, TRUE },
    { "melt_menu_aux", 16, 2, 49, TRUE },
};

/* What stands on a line of the screen, without the spaces around it; its colour. */
static int read_line(int x, int y, int width, char *buf)
{
    int n = 0, color = TERM_WHITE;

    for (int i = 0; i < width; i++)
    {
        byte a = TERM_WHITE;
        char c = ' ';
        if (Term_what(x + i, y, &a, &c) != 0 || !c)
            c = ' ';
        if (n == 0 && c == ' ')
            continue;
        if (n == 0)
            color = a % 16;
        buf[n++] = c;
    }
    while (n && buf[n - 1] == ' ')
        n--;
    buf[n] = '\0';
    return color;
}

static void put_menu_rows(int col, int row, int width)
{
    char buf[128];
    int x, y;

    Term_locate(&x, &y);
    open_rows();
    for (int line = row; line < 23; line++)
    {
        int at, color;
        (void)read_line(col, line, 4, buf);
        /* "a) Tutorial", "(1) Display known artefacts" */
        if (buf[0] && buf[1] == ')')
            at = 2;
        else if (buf[0] == '(' && buf[1] && buf[2] == ')')
            at = 3;
        else
            break;
        open_row();
        put_number("line", line);
        put_key(buf[at - 2]);
        color = read_line(col + at, line, width - at, buf);
        put_field("name", buf);
        put_number("color", color);
        if (line == y)
            put_number("current", 1);
        put("}");
    }
    put("]");
}

/* The item being smithed, in full, and what the game says it takes (the right
 * of its screen: colours tell what is out of reach). */
static void put_smithing(void)
{
    char buf[128];

    if (p_ptr->smithing_leftover)
        put_number("progress", p_ptr->smithing_leftover);
    if (!smith_o_ptr->tval)
        return;
    object_desc(buf, sizeof(buf), smith_o_ptr, smith_o_ptr->number > 1, 2);
    put_field("item", buf);
    put_number("lb", smith_o_ptr->weight * smith_o_ptr->number);
    catch_info(smith_o_ptr, object_flags);
    put_name("text");
    put("\"");
    put_text(k_text + k_info[smith_o_ptr->k_idx].text);
    put("\\n");
    put_text(caught);
    put("\"");
    put(",\"costs\":[");
    for (int line = 2; line < 20; line++)
    {
        int color = read_line(66, line, 14, buf);
        if (!buf[0])
            continue;
        put(json[json_len - 1] == '[' ? "[" : ",[");
        put_int(color);
        put(",\"");
        put_text(buf);
        put("\"]");
    }
    put("]");
}

/* Options (do_cmd_options_aux): "description : value", one to a line. */
static void put_options(void)
{
    char buf[128];
    int x, y;

    Term_locate(&x, &y);
    (void)read_line(2, 1, 70, buf);
    put_field("title", buf);
    if (streq(buf, "Challenge Options") && playerturn != 0)
        put_number("locked", 1);
    open_rows();
    for (int line = 3; line < 22; line++)
    {
        (void)read_line(50, line, 2, buf);
        if (buf[0] != ':')
            break;
        open_row();
        put_number("line", line);
        (void)read_line(2, line, 48, buf);
        put_field("name", buf);
        (void)read_line(52, line, 20, buf);
        put_field("value", buf);
        if (line == y)
            put_number("current", 1);
        put("}");
    }
    put("]");
}

/* The newest messages, newest first, each with its colour. */
static void put_messages(void)
{
    int n = MIN(message_num(), 400);

    put(",\"log\":[");
    for (int i = 0; i < n && json_len < sizeof(json) - 1024; i++)
    {
        put(i ? ",[" : "[");
        put_int(message_color((s16b)i) % 16);
        put(",\"");
        put_text(message_str((s16b)i));
        put("\"]");
    }
    put("]");
}

static const struct
{
    const char *func;
    const char *kind;
} known_waits[] = {
    { "do_cmd_inven", "pack" },
    { "do_cmd_equip", "pack" },
    { "do_cmd_change_song", "song" },
    { "abilities_menu1", "skills" },
    { "abilities_menu2", "abilities" },
    { "bane_menu", "bane" },
    { "oath_menu", "oath" },
    { "gain_skills", "points" },
    { "player_birth_aux_2", "points" },
    { "do_cmd_messages", "log" },
    { "do_cmd_options_aux", "options" },
};

/* A wait of the game's own. */
static void put_wait(const char *func, struct ask *ask)
{
    const char *kind = "wait";
    int x, y, menu = 0;

    /* get_item and the texts wait in functions of their own. */
    if (ask && ask->kind == ASK_ITEM && streq(func, "get_item"))
        kind = "item";
    else if (ask && ask->kind == ASK_TEXT
        && (streq(func, "object_info_screen") || streq(func, "note_info_screen")
            || streq(func, "show_buffer") || streq(func, "show_file")))
        kind = "text";
    for (size_t i = 0; i < N_ELEMENTS(known_waits); i++)
        if (streq(func, known_waits[i].func))
            kind = known_waits[i].kind;
    for (size_t i = 0; i < N_ELEMENTS(menus); i++)
        if (streq(func, menus[i].func))
        {
            kind = "menu";
            menu = (int)i;
        }

    put_field("kind", kind);
    put_number("id", last_serial);
    put_field("func", func);
    Term_locate(&x, &y);
    put_number("x", x);
    put_number("y", y);
    /* (The character sheet cuts a long name off.) */
    if (streq(func, "do_cmd_character_sheet") || streq(func, "show_info"))
        put_field("name", op_ptr->full_name);
    if (streq(kind, "item"))
    {
        put_field("prompt", ask->prompt);
        put_items(ask->mode, FALSE);
    }
    else if (streq(kind, "pack"))
    {
        put_number("weight", p_ptr->total_weight);
        put_number("limit", weight_limit());
        put_items(USE_INVEN | USE_EQUIP | USE_FLOOR, TRUE);
    }
    else if (streq(kind, "text"))
    {
        if (ask->object)
            put_object(ask->object);
        else
        {
            put_field("prompt", ask->prompt);
            put_name("text");
            put("\"");
            put_text(ask->text);
            put("\"");
        }
    }
    else if (streq(kind, "song"))
        put_songs();
    else if (streq(kind, "skills"))
        put_skills();
    else if (streq(kind, "abilities"))
        put_abilities(ability_skill);
    else if (streq(kind, "bane"))
        put_banes();
    else if (streq(kind, "oath"))
        put_oaths();
    else if (streq(kind, "points"))
        put_points(streq(func, "gain_skills"));
    else if (streq(kind, "log"))
        put_messages();
    else if (streq(kind, "options"))
        put_options();
    else if (streq(kind, "menu"))
    {
        put_menu_rows(menus[menu].col, menus[menu].row, menus[menu].width);
        if (menus[menu].smithing)
            put_smithing();
    }
}

const char *ask_json(void)
{
    struct ask *ask = ask_top();

    json_len = 0;
    json[0] = '\0';
    /* A map command, whatever was asked before. */
    if (inkey_flag)
    {
        last_func = NULL;
        return json;
    }
    if (!wait_func && (!ask || ask->kind == ASK_ITEM || ask->kind == ASK_TEXT))
        return json;
    put("{");
    if (wait_func)
        put_wait(wait_func, ask);
    else
    {
        put_field("kind", kind_names[ask->kind]);
        put_number("id", ask->serial);
        put_field("func", ask->func);
        put_field("prompt", ask->prompt);
        if (ask->value)
        {
            put_name("value");
            put("\"");
            put_text(ask->value);
            put("\"");
        }
        if (ask->max)
            put_number("max", ask->max);
        if (ask->other)
        {
            char s[2] = { ask->other, '\0' };
            put_field("other", s);
        }
    }
    put("}");
    return json;
}

/* ------------------------------------------------------------------------- */
/* Answers that are more than one key. */

void ask_pick_item(int slot) { picked = slot; }

int ask_picked_keys(char keys[4])
{
    struct ask *ask = ask_top();
    int slot = picked, n = 0;

    if (slot < 0)
        return 0;
    /* Back at the map: the prompt it was meant for never came. */
    if (inkey_flag)
        picked = -1;
    if (!wait_func || !ask || ask->kind != ASK_ITEM || !streq(wait_func, "get_item"))
        return 0;
    picked = -1;
    if (slot == ASK_FLOOR)
    {
        if (!(ask->mode & USE_FLOOR) || !floor_item())
            return 0;
        keys[n++] = '-';
        return n;
    }
    if (slot >= INVEN_TOTAL || !inventory[slot].k_idx || !item_tester_okay(&inventory[slot]))
        return 0;
    if (!(ask->mode & (slot < INVEN_WIELD ? USE_INVEN : USE_EQUIP)))
        return 0;
    /* The letters are those of the list on show: '/' changes to the other. */
    if (p_ptr->command_wrk != (slot < INVEN_WIELD ? USE_INVEN : USE_EQUIP))
        keys[n++] = '/';
    keys[n++] = index_to_label(slot);
    return n;
}

int ask_points_keys(int row, int added, char *keys, int max)
{
    bool skills = wait_func && streq(wait_func, "gain_skills");
    int rows = skills ? S_MAX : A_MAX;
    int now, n = 0;

    if (!in_points() || row < 0 || row >= rows)
        return 0;
    now = skills ? p_ptr->skill_base[row] - points_base[row]
                 : p_ptr->stat_base[row] - rp_ptr->r_adj[row] - hp_ptr->h_adj[row];
    for (int i = points_row; i != row && n < max; i += i < row ? 1 : -1)
        keys[n++] = i < row ? '2' : '8';
    for (; now != added && n < max; now += now < added ? 1 : -1)
        keys[n++] = now < added ? '6' : '4';
    return n;
}

int ask_line_keys(int line, int key, char *keys, int max)
{
    int x, y, n = 0;

    if (!wait_func)
        return 0;
    Term_locate(&x, &y);
    for (; y != line && n < max - 1; y += y < line ? 1 : -1)
        keys[n++] = y < line ? '2' : '8';
    keys[n++] = (char)key;
    return n;
}
