/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * What Angband is asking, from its own structures.
 *
 * The page can show Angband's menus, questions and texts as dialogs and
 * buttons of its own. For that it needs to know what is being asked: not from
 * the letters on the screen but from what the game holds (struct menu, the
 * prompt and its legal answers, a text block). Angband's prompts are plain
 * functions that draw, wait for a key and return, so this file stands in front
 * of them: each ra_* function notes what is about to be asked, calls the
 * game's own function, and forgets it again. The game draws, waits and decides
 * exactly as before; answers are the keys a player would press.
 *
 * How the calls get here: scripts/ask-hooks.sh compiles upstream's sources
 * with -Dmenu_select=ra_menu_select and so on, except the file that defines
 * the function. Nothing is patched. Prompts that go through a function pointer
 * (game-input.c's hooks) are replaced when the game sets them
 * (ra_textui_input_init).
 *
 * ask_json() then describes the innermost question. Menu rows are read by
 * letting the menu's own display function draw them on a terminal nobody sees.
 */
#include "angband.h"
#include "game-input.h"
#include "game-world.h"
#include "mon-predicate.h"
#include "monster.h"
#include "player-calcs.h"
#include "player-timed.h"
#include "store.h"
#include "ui-death.h"
#include "ui-game.h"
#include "ui-input.h"
#include "ui-menu.h"
#include "ui-object.h"
#include "ui-output.h"
#include "ui-spell.h"
#include "ui-store.h"
#include "ui-birth.h"
#include "ui-term.h"
#include "z-textblock.h"

#include <string.h>

#include "ask.h"

enum ask_kind {
	ASK_MENU,
	ASK_TEXT,
	ASK_STRING,
	ASK_QUANTITY,
	ASK_NAME,
	ASK_CHECK,
	ASK_CHAR,
	ASK_KEY,
	ASK_DIRECTION,
	ASK_AIM,
	ASK_ACCEPT,
	ASK_LOOK,
	ASK_ANY,
	ASK_CHARACTER,
	ASK_HELP
};

static const char *const kind_names[] = {
	"menu", "text", "string", "quantity", "name", "check", "char", "key", "direction", "aim", "accept",
	"look", "any", "character", "help"
};

struct ask {
	enum ask_kind kind;
	int serial;
	/* The screen it belongs to: "store", "birth", "item"... */
	const char *scope;
	struct menu *menu;
	/* A menu's own code runs between its waits; only during them is it asking. */
	bool waiting;
	textblock *text;
	/* The answer typed so far. */
	const char *value;
	int max;
	char prompt[160];
	char options[16];
};

#define ASK_DEPTH 24
static struct ask asks[ASK_DEPTH];
static int ask_depth = 0;
static int ask_serial = 0;
static const char *scope = "";
/* The item prompt being answered ("Drop which item? "). */
static const char *item_prompt = "";

/* Always counts, so that every push has its pop; asks deeper than the stack
 * are not described. */
static struct ask *ask_push(enum ask_kind kind, const char *prompt)
{
	static struct ask spare;
	struct ask *ask = ask_depth < ASK_DEPTH ? &asks[ask_depth] : &spare;

	ask_depth++;
	memset(ask, 0, sizeof(*ask));
	ask->kind = kind;
	ask->serial = ++ask_serial;
	ask->scope = scope;
	if (prompt)
		my_strcpy(ask->prompt, prompt, sizeof(ask->prompt));
	return ask;
}

static void ask_pop(void)
{
	ask_depth--;
}

static struct ask *ask_top(void)
{
	return ask_depth > 0 && ask_depth <= ASK_DEPTH ? &asks[ask_depth - 1] : NULL;
}

/* ------------------------------------------------------------------------- */
/* In front of the game's prompts. */

ui_event ra_menu_select(struct menu *menu, int notify, bool popup);
int ra_menu_dynamic_select(struct menu *menu);
ui_event ra_menu_inkey_ex(void);
struct keypress ra_textblock_show(textblock *tb, region area, const char *header);
char ra_get_char(const char *prompt, const char *options, size_t len, char fallback);
bool ra_get_com_ex(const char *prompt, ui_event *command);
bool ra_askfor_aux(char *buf, size_t len,
	bool (*keypress_h)(char *, size_t, size_t *, size_t *, struct keypress, bool));
bool ra_get_character_name(char *buf, size_t buflen);
struct keypress ra_store_inkey(void);
ui_event ra_target_inkey_m(void);
void ra_anykey(void);
ui_event ra_player_inkey_ex(void);
ang_file *ra_help_open(const char *path, file_mode mode, file_type type);
struct keypress ra_help_inkey(void);
void ra_use_store(game_event_type type, game_event_data *data, void *user);
int ra_textui_do_birth(void);
void ra_death_screen(void);
void ra_textui_input_init(void);

ui_event ra_menu_select(struct menu *menu, int notify, bool popup)
{
	ui_event event;

	ask_push(ASK_MENU, streq(scope, "item") ? item_prompt : NULL)->menu = menu;
	event = menu_select(menu, notify, popup);
	ask_pop();
	return event;
}

int ra_menu_dynamic_select(struct menu *menu)
{
	int value;

	ask_push(ASK_MENU, NULL)->menu = menu;
	value = menu_dynamic_select(menu);
	ask_pop();
	return value;
}

/* The wait inside menu_select() (the only one in ui-menu.c). */
ui_event ra_menu_inkey_ex(void)
{
	struct ask *ask = ask_top();
	ui_event event;

	if (ask)
		ask->waiting = true;
	event = inkey_ex();
	if (ask)
		ask->waiting = false;
	return event;
}

struct keypress ra_textblock_show(textblock *tb, region area, const char *header)
{
	struct keypress key;

	ask_push(ASK_TEXT, header)->text = tb;
	key = textui_textblock_show(tb, area, header);
	ask_pop();
	return key;
}

char ra_get_char(const char *prompt, const char *options, size_t len, char fallback)
{
	char answer;

	my_strcpy(ask_push(ASK_CHAR, prompt)->options, options, sizeof(asks[0].options));
	answer = get_char(prompt, options, len, fallback);
	ask_pop();
	return answer;
}

bool ra_get_com_ex(const char *prompt, ui_event *command)
{
	bool result;

	ask_push(ASK_KEY, prompt);
	result = get_com_ex(prompt, command);
	ask_pop();
	return result;
}

/* Typed text whose question was printed before the call: the line up to the cursor. */
static void prompt_from_screen(char *buf, size_t len)
{
	uint32_t line[160];
	size_t n = 0, end;
	int x, y;

	Term_locate(&x, &y);
	for (int i = 0; i < x && n < N_ELEMENTS(line); i++) {
		int a;
		wchar_t c;
		if (Term_what(i, y, &a, &c) == 0 && c)
			line[n++] = (uint32_t)c;
	}
	while (n && line[n - 1] == ' ')
		n--;
	end = utf32_to_utf8(buf, len - 1, line, n, NULL);
	buf[MIN(end, len - 1)] = '\0';
}

bool ra_askfor_aux(char *buf, size_t len,
	bool (*keypress_h)(char *, size_t, size_t *, size_t *, struct keypress, bool))
{
	struct ask *ask = ask_push(ASK_STRING, NULL);
	bool result;

	prompt_from_screen(ask->prompt, sizeof(ask->prompt));
	ask->value = buf;
	ask->max = (int)len - 1;
	result = askfor_aux(buf, len, keypress_h);
	ask_pop();
	return result;
}

bool ra_get_character_name(char *buf, size_t buflen)
{
	struct ask *ask = ask_push(ASK_NAME, "Enter a name for your character");
	bool result;

	ask->value = buf;
	ask->max = (int)buflen - 1;
	result = get_character_name(buf, buflen);
	ask_pop();
	return result;
}

/* ui-store.c waits for a key in one place: "Buy a Dagger? [ESC, any other key
 * to accept]", with the price on the line below. */
struct keypress ra_store_inkey(void)
{
	struct ask *ask = ask_push(ASK_ACCEPT, NULL);
	struct keypress key;
	int x, y;

	Term_locate(&x, &y);
	(void)Term_gotoxy(Term->wid - 1, 0);
	prompt_from_screen(ask->prompt, sizeof(ask->prompt));
	(void)Term_gotoxy(x, y);
	key = inkey();
	ask_pop();
	return key;
}

/* Looking and targeting: all of ui-target.c's waits with the cursor on a square. */
ui_event ra_target_inkey_m(void)
{
	ui_event event;

	ask_push(ASK_LOOK, NULL);
	event = inkey_m();
	ask_pop();
	return event;
}

/* "Press any key" on a page (the map, the tombstone's pages). */
void ra_anykey(void)
{
	ask_push(ASK_ANY, NULL);
	anykey();
	ask_pop();
}

/* The character sheet (all of ui-player.c's waits). */
ui_event ra_player_inkey_ex(void)
{
	ui_event event;

	ask_push(ASK_CHARACTER, NULL);
	event = inkey_ex();
	ask_pop();
	return event;
}

/* The help (ui-help.c): the file it shows, which it opens again for every page. */
static char help_path[1024];

ang_file *ra_help_open(const char *path, file_mode mode, file_type type)
{
	my_strcpy(help_path, path, sizeof(help_path));
	return file_open(path, mode, type);
}

struct keypress ra_help_inkey(void)
{
	struct keypress key;

	ask_push(ASK_HELP, NULL);
	key = inkey();
	ask_pop();
	return key;
}

void ra_use_store(game_event_type type, game_event_data *data, void *user)
{
	const char *outer = scope;

	scope = "store";
	use_store(type, data, user);
	scope = outer;
}

int ra_textui_do_birth(void)
{
	const char *outer = scope;
	int result;

	scope = "birth";
	result = textui_do_birth();
	scope = outer;
	return result;
}

void ra_death_screen(void)
{
	const char *outer = scope;

	scope = "death";
	death_screen();
	scope = outer;
}

/* Prompts behind game-input.c's function pointers. */
static bool (*real_get_string)(const char *prompt, char *buf, size_t len);
static int (*real_get_quantity)(const char *prompt, int max);
static bool (*real_get_check)(const char *prompt);
static bool (*real_get_com)(const char *prompt, char *command);
static bool (*real_get_rep_dir)(int *dir, bool allow_none);
static bool (*real_get_aim_dir)(int *dir);
static bool (*real_get_item)(struct object **choice, const char *pmt, const char *str, cmd_code cmd,
	item_tester tester, int mode);

static bool hook_get_string(const char *prompt, char *buf, size_t len)
{
	struct ask *ask = ask_top();
	bool result;

	/* A quantity is typed as a string: the question is the quantity's. */
	if (ask && ask->kind == ASK_QUANTITY) {
		ask->value = buf;
		my_strcpy(ask->prompt, prompt, sizeof(ask->prompt));
		return real_get_string(prompt, buf, len);
	}
	ask = ask_push(ASK_STRING, prompt);
	ask->value = buf;
	ask->max = (int)len - 1;
	result = real_get_string(prompt, buf, len);
	ask_pop();
	return result;
}

static int hook_get_quantity(const char *prompt, int max)
{
	int amount;

	ask_push(ASK_QUANTITY, prompt)->max = max;
	amount = real_get_quantity(prompt, max);
	ask_pop();
	return amount;
}

static bool hook_get_check(const char *prompt)
{
	bool result;

	ask_push(ASK_CHECK, prompt);
	result = real_get_check(prompt);
	ask_pop();
	return result;
}

static bool hook_get_com(const char *prompt, char *command)
{
	bool result;

	ask_push(ASK_KEY, prompt);
	result = real_get_com(prompt, command);
	ask_pop();
	return result;
}

static bool hook_get_rep_dir(int *dir, bool allow_none)
{
	bool result;

	ask_push(ASK_DIRECTION, NULL)->max = allow_none ? 1 : 0;
	result = real_get_rep_dir(dir, allow_none);
	ask_pop();
	return result;
}

static bool hook_get_aim_dir(int *dir)
{
	bool result;

	ask_push(ASK_AIM, NULL);
	result = real_get_aim_dir(dir);
	ask_pop();
	return result;
}

static bool hook_get_item(struct object **choice, const char *pmt, const char *str, cmd_code cmd,
	item_tester tester, int mode)
{
	const char *outer = scope, *outer_prompt = item_prompt;
	char own_prompt[160];
	bool result;

	my_strcpy(own_prompt, pmt ? pmt : "", sizeof(own_prompt));
	scope = "item";
	item_prompt = own_prompt;
	result = real_get_item(choice, pmt, str, cmd, tester, mode);
	scope = outer;
	item_prompt = outer_prompt;
	return result;
}

void ra_textui_input_init(void)
{
	textui_input_init();
	real_get_string = get_string_hook;
	real_get_quantity = get_quantity_hook;
	real_get_check = get_check_hook;
	real_get_com = get_com_hook;
	real_get_rep_dir = get_rep_dir_hook;
	real_get_aim_dir = get_aim_dir_hook;
	real_get_item = get_item_hook;
	get_string_hook = hook_get_string;
	get_quantity_hook = hook_get_quantity;
	get_check_hook = hook_get_check;
	get_com_hook = hook_get_com;
	get_rep_dir_hook = hook_get_rep_dir;
	get_aim_dir_hook = hook_get_aim_dir;
	get_item_hook = hook_get_item;
}

/* ------------------------------------------------------------------------- */
/* The description. */

static char json[131072];
static size_t json_len;

static void put(const char *s)
{
	size_t n = strlen(s);

	if (json_len + n < sizeof(json)) {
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

/* One character inside a JSON string. */
static void put_char(uint32_t c)
{
	char buf[8];
	int n = 0;

	if (c < 0x20) {
		/* Newlines matter in texts; nothing else below a space does. */
		put(c == '\n' ? "\\n" : " ");
		return;
	}
	if (c == '"' || c == '\\') {
		buf[n++] = '\\';
		buf[n++] = (char)c;
	} else if (c < 0x80) {
		buf[n++] = (char)c;
	} else if (c < 0x800) {
		buf[n++] = (char)(0xC0 | (c >> 6));
		buf[n++] = (char)(0x80 | (c & 0x3F));
	} else if (c < 0x10000) {
		buf[n++] = (char)(0xE0 | (c >> 12));
		buf[n++] = (char)(0x80 | ((c >> 6) & 0x3F));
		buf[n++] = (char)(0x80 | (c & 0x3F));
	} else {
		buf[n++] = '?';
	}
	buf[n] = '\0';
	put(buf);
}

/* The game's own strings are UTF-8 already. */
static void put_string(const char *s)
{
	put("\"");
	for (; *s; s++) {
		char raw[2] = { *s, '\0' };
		if ((unsigned char)*s < 0x80)
			put_char((unsigned char)*s);
		else
			put(raw);
	}
	put("\"");
}

static void put_field(const char *name, const char *value)
{
	if (!value || !*value)
		return;
	put(",\"");
	put(name);
	put("\":");
	put_string(value);
}

static void put_number(const char *name, int value)
{
	put(",\"");
	put(name);
	put("\":");
	put_int(value);
}

/* Lines more than on screen, where a long help text is cut off. */
#define HIDDEN_EXTRA 40

/* The terminal nobody sees, as wide as the real one, so that rows and help
 * texts are laid out as on screen. */
static term *hidden_term(void)
{
	static term hidden;
	static bool ready = false;

	if (ready && (hidden.wid != Term->wid || hidden.hgt != Term->hgt + HIDDEN_EXTRA)) {
		term_nuke(&hidden);
		ready = false;
	}
	if (!ready) {
		term_init(&hidden, Term->wid, Term->hgt + HIDDEN_EXTRA, 16);
		hidden.higher_pict = true;
		ready = true;
	}
	return &hidden;
}

static bool blank(const term *t, int x, int y)
{
	wchar_t c = t->scr->c[y][x];

	/* Tiles are drawn as attribute and character with the high bit set. */
	return c == 0 || c == L' ' || (t->scr->a[y][x] & 0x80);
}

/* A drawn row as its columns: [x, colour, "text"], split at two
 * blanks or more, or where the colour changes. */
static void put_columns(const term *t, int y, int from)
{
	bool any = false;

	put("[");
	for (int x = from; x < t->wid; x++) {
		int end;
		if (blank(t, x, y))
			continue;
		end = x + 1;
		while (end < t->wid) {
			if (blank(t, end, y)) {
				if (end + 1 >= t->wid || blank(t, end + 1, y))
					break;
			} else if (blank(t, end - 1, y) && t->scr->a[y][end] != t->scr->a[y][x]) {
				/* Another colour begins another column ("On back (nothing)"). */
				end--;
				break;
			}
			end++;
		}
		put(any ? ",[" : "[");
		put_int(x);
		put(",");
		put_int(t->scr->a[y][x] % MAX_COLORS);
		put(",\"");
		for (int i = x; i < end; i++)
			put_char(blank(t, i, y) ? ' ' : (uint32_t)t->scr->c[y][i]);
		put("\"]");
		any = true;
		x = end - 1;
	}
	put("]");
}

/* Everything on the hidden terminal, a line each; nothing if it is empty. */
static bool put_lines(const char *name, const term *t)
{
	bool any = false;

	for (int y = 0; y < t->hgt; y++) {
		int first = t->wid, last = -1;
		for (int x = 0; x < t->wid; x++)
			if (!blank(t, x, y)) {
				first = MIN(first, x);
				last = x;
			}
		if (last < 0)
			continue;
		if (!any) {
			put(",\"");
			put(name);
			put("\":\"");
		} else {
			put("\\n");
		}
		any = true;
		for (int x = first; x <= last; x++)
			put_char(blank(t, x, y) ? ' ' : (uint32_t)t->scr->c[y][x]);
	}
	if (any)
		put("\"");
	return any;
}

static char row_tag(struct menu *menu, int pos, int oid)
{
	if (menu->flags & MN_NO_TAGS)
		return 0;
	if (menu->flags & MN_REL_TAGS)
		return menu->skin->get_tag(menu, pos);
	if (menu->selections && !(menu->flags & MN_PVT_TAGS))
		return pos < (int)strlen(menu->selections) ? menu->selections[pos] : 0;
	if (menu->row_funcs->get_tag)
		return menu->row_funcs->get_tag(menu, oid);
	return 0;
}

/* What the menu says about a row when the cursor is on it (its browse_hook:
 * what a race is like, what a spell does). */
static void put_about(struct menu *menu, int oid, term *hidden)
{
	/* Spells show it after '?' only: the menu's handler toggles that. */
	bool toggles = menu->cmd_keys && streq(menu->cmd_keys, "?") && menu->row_funcs->row_handler;
	ui_event toggle = EVENT_EMPTY;

	Term_clear();
	menu->browse_hook(oid, menu->menu_data, &menu->active);
	if (put_lines("about", hidden) || !toggles)
		return;
	toggle.type = EVT_KBRD;
	toggle.key.code = '?';
	(void)menu->row_funcs->row_handler(menu, &toggle, oid);
	Term_clear();
	menu->browse_hook(oid, menu->menu_data, &menu->active);
	(void)menu->row_funcs->row_handler(menu, &toggle, oid);
	(void)put_lines("about", hidden);
}

static void put_menu(struct ask *ask)
{
	struct menu *menu = ask->menu;
	int count = menu->filter_list ? menu->filter_count : menu->count;
	bool item = streq(ask->scope, "item");
	term *shown = Term, *hidden = hidden_term();
	void (*old_hook)(uint8_t, const char *) = text_out_hook;
	int old_wrap = text_out_wrap, old_indent = text_out_indent, old_pad = text_out_pad;
	bool any = false;

	put_field("title", menu->title);
	put_field("header", menu->header);
	put_field("prompt", *ask->prompt ? ask->prompt : menu->prompt);
	put_field("keys", menu->cmd_keys);
	put_field("switch", menu->switch_keys);
	put_number("cursor", menu->cursor);
	put_number("x", menu->active.col);
	put_number("y", menu->active.row);
	if (streq(ask->scope, "store") && menu->menu_data == (void *)menu) {
		/* The store's own menu (its struct store_context starts with the menu). */
		struct store *store = store_at(cave, player->grid);
		if (store) {
			put_field("store", f_info[store->feat].name);
			if (store->feat != FEAT_HOME) {
				put_field("owner", store->owner->name);
				put_number("purse", store->owner->max_cost);
			}
		}
	}
	put(",\"rows\":[");
	Term = hidden;
	for (int pos = 0; pos < count && json_len < sizeof(json) - 8192; pos++) {
		int oid = menu->filter_list ? menu->filter_list[pos] : pos;
		int valid = menu->row_funcs->valid_row ? menu->row_funcs->valid_row(menu, oid) : MN_ROW_VALID;
		char tag = row_tag(menu, pos, oid);
		int col = menu->active.col + (tag ? 3 : 0);

		if (valid == MN_ROW_HIDDEN)
			continue;
		put(any ? ",{\"i\":" : "{\"i\":");
		any = true;
		put_int(pos);
		if (tag) {
			char s[2] = { tag, '\0' };
			put_field("key", s);
		}
		if (!valid)
			put(",\"off\":1");
		Term_clear();
		menu->row_funcs->display_row(menu, oid, false, 0, col, menu->active.width - (tag ? 3 : 0));
		put(",\"cols\":");
		put_columns(hidden, 0, col);
		if (menu->browse_hook && !item)
			put_about(menu, oid, hidden);
		put("}");
	}
	Term = shown;
	text_out_hook = old_hook;
	text_out_wrap = old_wrap;
	text_out_indent = old_indent;
	text_out_pad = old_pad;
	put("]");
}

/* A text block as runs of one colour: [[colour, "text"], ...]. */
static void put_text(textblock *tb)
{
	const wchar_t *text = textblock_text(tb);
	const uint8_t *attrs = textblock_attrs(tb);
	size_t *starts = NULL, *lengths = NULL;
	size_t lines = textblock_calculate_lines(tb, &starts, &lengths, 80);
	size_t len = lines ? starts[lines - 1] + lengths[lines - 1] : 0;
	bool open = false;

	put(",\"text\":[");
	for (size_t i = 0; i < len && json_len < sizeof(json) - 64; i++) {
		if (i == 0 || attrs[i] != attrs[i - 1]) {
			put(open ? "\"],[" : "[");
			put_int(attrs[i] % MAX_COLORS);
			put(",\"");
			open = true;
		}
		put_char((uint32_t)text[i]);
	}
	put(open ? "\"]]" : "]");
	mem_free(starts);
	mem_free(lengths);
}

/* The whole of the help file on show, as show_file() reads it: without its
 * directives, whose menu entries ("[a] commands.txt") are the letters it takes. */
static void put_help(void)
{
	char line[1024], letters[27] = "";
	bool skip = false;
	size_t n = 0;
	ang_file *file = file_open(help_path, MODE_READ, FTYPE_TEXT);

	if (!file)
		return;
	put(",\"text\":[[1,\"");
	while (file_getl(file, line, sizeof(line))) {
		if (skip) {
			skip = !contains_only_spaces(line);
			continue;
		}
		if (prefix(line, ".. ")) {
			skip = true;
			if (prefix(line, ".. menu:: [") && line[12] == ']' && n < sizeof(letters) - 1)
				letters[n++] = line[11];
			continue;
		}
		for (const char *c = line; *c; c++)
			put_char((uint8_t)*c);
		put_char('\n');
	}
	put("\"]]");
	file_close(file);
	letters[n] = '\0';
	put_field("options", letters);
}

/* The monsters in view by letter, for questions answered with one (identify a
 * symbol, banish by symbol): [["k", "kobold"], ...], a letter once. Only what
 * the player can see, as it looks; nothing while hallucinating. */
static void put_symbols(void)
{
	wchar_t seen[24];
	size_t n = 0;

	if (!character_dungeon || !cave || player->timed[TMD_IMAGE])
		return;
	for (int i = 1; i < cave_monster_max(cave) && n < N_ELEMENTS(seen); i++) {
		const struct monster *mon = cave_monster(cave, i);
		size_t k = 0;
		if (!mon || !mon->race || !monster_is_obvious(mon))
			continue;
		while (k < n && seen[k] != mon->race->d_char)
			k++;
		if (k < n)
			continue;
		seen[n] = mon->race->d_char;
		put(n++ ? ",[\"" : ",\"symbols\":[[\"");
		put_char((uint32_t)mon->race->d_char);
		put("\",");
		put_string(mon->race->base->text ? mon->race->base->text : "");
		put("]");
	}
	if (n)
		put("]");
}

const char *ask_json(void)
{
	struct ask *ask = ask_top();

	json_len = 0;
	json[0] = '\0';
	/* inkey_flag: a map command, whatever was being asked around it. */
	if (inkey_flag)
		return json;
	if (!ask || (ask->kind == ASK_MENU && !ask->waiting)) {
		/* A wait of the game's own that nothing here stands in front of. */
		if (*scope) {
			put("{\"kind\":\"other\",\"id\":0");
			put_number("depth", ask_depth);
			put_field("scope", scope);
			put_field("name", player->full_name);
			put("}");
		}
		return json;
	}
	put("{\"kind\":");
	put_string(kind_names[ask->kind]);
	put_number("id", ask->serial);
	put_number("depth", ask_depth);
	put_field("scope", ask->scope);
	if (ask->kind == ASK_MENU) {
		put_menu(ask);
	} else {
		put_field("prompt", ask->prompt);
		put_field("options", ask->options);
		if (ask->value) {
			put(",\"value\":");
			put_string(ask->value);
		}
		if (ask->max)
			put_number("max", ask->max);
		if (ask->text)
			put_text(ask->text);
		if (ask->kind == ASK_KEY)
			put_symbols();
		/* (The sheet cuts a long name off.) */
		if (ask->kind == ASK_CHARACTER || streq(ask->scope, "death"))
			put_field("name", player->full_name);
		if (ask->kind == ASK_HELP)
			put_help();
	}
	put("}");
	return json;
}

bool ask_pick(int serial, int row)
{
	struct ask *ask = ask_top();
	struct menu *menu;
	int oid;

	if (!ask || ask->kind != ASK_MENU || !ask->waiting || (ask->serial & 0x3FFF) != serial)
		return false;
	menu = ask->menu;
	if (row < 0 || row >= (menu->filter_list ? menu->filter_count : menu->count))
		return false;
	oid = menu->filter_list ? menu->filter_list[row] : row;
	if (menu->row_funcs->valid_row && menu->row_funcs->valid_row(menu, oid) != MN_ROW_VALID)
		return false;
	menu->cursor = row;
	return true;
}
