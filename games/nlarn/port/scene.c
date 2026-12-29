/* SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The character and what is around it, as the player knows them: what the
 * game's own screen, lists and descriptions show at that moment, and what its
 * commands tell without taking time. Reads the game and never writes to it.
 */
#include <stdlib.h>
#include <string.h>

#include "container.h"
#include "extdefs.h"
#include "fov.h"
#include "game.h"
#include "gems.h"
#include "port.h"
#include "spheres.h"
#include "utils.h"

extern game *nlarn;

/* *** JSON *** */

static void comma(GString *out)
{
    char last = out->len ? out->str[out->len - 1] : '{';
    if (last != '{' && last != '[' && last != ':')
        g_string_append_c(out, ',');
}

static void quoted(GString *out, const char *words)
{
    g_string_append_c(out, '"');
    for (const char *at = words; *at; at++) {
        if (*at == '"' || *at == '\\')
            g_string_append_printf(out, "\\%c", *at);
        else if ((guchar)*at < 32)
            g_string_append_printf(out, "\\u%04x", (guchar)*at);
        else
            g_string_append_c(out, *at);
    }
    g_string_append_c(out, '"');
}

static void name(GString *out, const char *key)
{
    comma(out);
    if (key) {
        quoted(out, key);
        g_string_append_c(out, ':');
    }
}

void json_open(GString *out, const char *key, char bracket)
{
    name(out, key);
    g_string_append_c(out, bracket);
}

void json_close(GString *out, char bracket)
{
    g_string_append_c(out, bracket);
}

void json_text(GString *out, const char *key, const char *words)
{
    name(out, key);
    char *valid = g_utf8_make_valid(words ? words : "", -1);
    quoted(out, valid);
    g_free(valid);
}

void json_plain(GString *out, const char *key, const char *words)
{
    char *plain = str_strip(words ? words : "");
    json_text(out, key, plain);
    g_free(plain);
}

void json_number(GString *out, const char *key, gint64 number)
{
    name(out, key);
    g_string_append_printf(out, "%" G_GINT64_FORMAT, number);
}

void json_true(GString *out, const char *key)
{
    name(out, key);
    g_string_append(out, "true");
}

/* *** items *** */

/* The game's constant for what an item is, once the player knows. */
static const char *kind_of(const item *it)
{
    switch (it->type) {
    case IT_AMULET: return amulet_t_string(it->id);
    case IT_AMMO: return ammo_t_string(it->id);
    case IT_ARMOUR: return armour_t_string(it->id);
    case IT_BOOK: return spell_id_string(it->id);
    case IT_CONTAINER: return container_t_string(it->id);
    case IT_GEM: return gem_t_string(it->id);
    case IT_POTION: return potion_t_string(it->id);
    case IT_RING: return ring_t_string(it->id);
    case IT_SCROLL: return scroll_t_string(it->id);
    case IT_WEAPON: return weapon_t_string(it->id);
    default: return "";
    }
}

/* Not through ask.c, which notes what the game's own lists describe. */
char *__real_item_detailed_description(item *, bool, bool);

void scene_item(GString *out, item *it, bool shop, bool details)
{
    player *p = nlarn->p;
    const bool known = shop || player_item_known(p, it);
    char *words = item_describe_gc(it, known, false, false, GC_NOM);
    json_open(out, NULL, '{');
    json_text(out, "text", words);
    g_free(words);
    json_text(out, "sort", item_t_string(it->type));
    if (known && *kind_of(it))
        json_text(out, "what", kind_of(it));
    if (it->count != 1)
        json_number(out, "count", it->count);
    if (!shop && player_item_is_equipped(p, it))
        json_true(out, "worn");
    if (shop)
        json_number(out, "price", item_price(it));
    if (it->type == IT_WEAPON && weapon_is_ranged(it))
        json_true(out, "ranged");
    if (details) {
        words = __real_item_detailed_description(it, known, shop);
        json_plain(out, "about", g_strstrip(words));
        g_free(words);
    }
    json_close(out, '}');
}

/* *** the character *** */

static void attribute(GString *out, const char *key, int now, int own)
{
    json_open(out, key, '[');
    json_number(out, NULL, now);
    json_number(out, NULL, own);
    json_close(out, ']');
}

static void effects(GString *out, player *p)
{
    json_open(out, "effects", '[');
    for (guint i = 0; i < p->effects->len; i++) {
        effect *e = game_effect_get(nlarn, g_ptr_array_index(p->effects, i));
        if (!effect_get_desc(e))
            continue;
        json_open(out, NULL, '{');
        json_text(out, "what", effect_t_string(e->type));
        json_text(out, "text", effect_get_desc(e));
        /* As the game's list colours them. */
        if (e->type > ET_LEVITATION)
            json_true(out, "bad");
        else if ((e->type == ET_WALL_WALK || e->type == ET_LEVITATION) && e->turns < 6)
            json_true(out, "fading");
        json_close(out, '}');
    }
    json_close(out, ']');
}

void scene_status(GString *out)
{
    player *p = nlarn ? nlarn->p : NULL;
    if (!p || !p->name || !nlarn->player_stats_set) {
        name(out, "status");
        g_string_append(out, "null");
        return;
    }
    json_open(out, "status", '{');
    json_text(out, "name", p->name);
    json_text(out, "title", player_get_level_desc(p));
    json_number(out, "level", p->level);
    json_number(out, "experience", p->experience);
    json_number(out, "hp", p->hp);
    json_number(out, "maxHp", player_get_hp_max(p));
    json_number(out, "mp", p->mp);
    json_number(out, "maxMp", player_get_mp_max(p));
    json_number(out, "ac", player_get_ac(p));
    json_number(out, "gold", player_get_gold(p));
    json_number(out, "account", p->bank_account);
    if (p->outstanding_taxes)
        json_number(out, "taxes", p->outstanding_taxes);
    attribute(out, "strength", player_get_str(p), p->strength);
    attribute(out, "dexterity", player_get_dex(p), p->dexterity);
    attribute(out, "constitution", player_get_con(p), p->constitution);
    attribute(out, "intelligence", player_get_int(p), p->intelligence);
    attribute(out, "wisdom", player_get_wis(p), p->wisdom);
    json_number(out, "turn", game_turn(nlarn));
    json_number(out, "left", game_remaining_turns(nlarn));
    json_number(out, "mobul", MOBUL);
    json_number(out, "map", Z(p->pos));
    json_text(out, "place", map_names[Z(p->pos)]);
    json_number(out, "deepest", p->stats.deepest_level);
    json_text(out, "carries", player_inv_weight(p));
    json_text(out, "canCarry", player_can_carry(p));
    if (game_difficulty(nlarn))
        json_number(out, "difficulty", game_difficulty(nlarn));
    if (game_wizardmode(nlarn))
        json_true(out, "wizard");
    effects(out, p);
    json_close(out, '}');
}

/* *** what is around *** */

static void place(GString *out, position pos, sobject_t what)
{
    json_number(out, "x", X(pos));
    json_number(out, "y", Y(pos));
    json_text(out, "what", sobject_t_string(what));
    json_text(out, "text", so_get_desc(what));
}

/* What the character stands on. */
static void here(GString *out, player *p, map *m)
{
    json_open(out, "here", '{');
    sobject_t what = map_sobject_at(m, p->pos);
    if (what != LS_NONE) {
        json_text(out, "what", sobject_t_string(what));
        json_text(out, "text", so_get_desc(what));
    }
    if (player_memory_of(p, p->pos).trap) {
        trap_t trap = player_memory_of(p, p->pos).trap;
        json_text(out, "trap", trap_description(trap));
    }
    inventory *floor = *map_ilist_at(m, p->pos);
    if (inv_length(floor) > 0) {
        json_open(out, "items", '[');
        for (guint i = 0; i < inv_length(floor); i++)
            scene_item(out, inv_get(floor, i), false, false);
        json_close(out, ']');
    }
    json_close(out, '}');
}

/* Doors and known traps on the eight squares around. */
static void near(GString *out, player *p, map *m)
{
    json_open(out, "near", '[');
    for (direction dir = GD_SW; dir < GD_MAX; dir++) {
        position pos = pos_move(p->pos, dir);
        if (dir == GD_CURR || !pos_valid(pos))
            continue;
        /* What it remembers: that is what the map shows, and also what a blind
         * character feels its way with. */
        const player_tile_memory *seen = &player_memory_of(p, pos);
        bool door = seen->sobject == LS_CLOSEDDOOR || seen->sobject == LS_OPENDOOR;
        if (!door && !seen->trap)
            continue;
        json_open(out, NULL, '{');
        json_number(out, "dir", dir);
        if (door)
            json_text(out, "what", sobject_t_string(seen->sobject));
        if (seen->trap)
            json_text(out, "trap", trap_description(seen->trap));
        json_close(out, '}');
    }
    json_close(out, ']');
    (void)m;
}

static int nearer(gconstpointer a, gconstpointer b)
{
    const position from = nlarn->p->pos;
    const position one = monster_pos(a), other = monster_pos(b);
    const int far = MAX(abs(X(one) - X(from)), abs(Y(one) - Y(from)));
    const int away = MAX(abs(X(other) - X(from)), abs(Y(other) - Y(from)));
    if (far != away)
        return far - away;
    return Y(one) != Y(other) ? (int)Y(one) - (int)Y(other) : (int)X(one) - (int)X(other);
}

/* The monsters the character sees, the nearest first. */
static void monsters_in_view(GString *out, player *p)
{
    json_open(out, "monsters", '[');
    GList *threats = player_visible_threats(p, false);
    GList *seen = g_list_sort(fov_get_visible_monsters(p->fv), nearer);
    for (GList *each = seen; each; each = each->next) {
        monster *m = each->data;
        /* A mimic is an item until the player has found it out; one that has
           just been killed stays in the list until its turn is over. */
        if (monster_hp(m) < 1 || !monster_in_sight(m) || monster_unknown(m))
            continue;
        position pos = monster_pos(m);
        char glyph[8] = "";
        glyph[g_unichar_to_utf8((gunichar)monster_glyph(m), glyph)] = '\0';
        char *about = monster_desc(m);
        json_open(out, NULL, '{');
        json_number(out, "x", X(pos));
        json_number(out, "y", Y(pos));
        json_text(out, "name", monster_get_name(m));
        json_text(out, "what", monster_t_string(monster_type(m)));
        json_text(out, "symbol", glyph);
        json_plain(out, "about", about);
        if (g_list_find(threats, m))
            json_true(out, "foe");
        json_close(out, '}');
        g_free(about);
    }
    g_list_free(seen);
    g_list_free(threats);
    json_close(out, ']');
}

/* Stairs, buildings and other things the map shows, from what the player
 * remembers of it. */
static void landmarks(GString *out, player *p)
{
    json_open(out, "landmarks", '[');
    position pos = p->pos;
    for (Y(pos) = 0; Y(pos) < MAP_MAX_Y; Y(pos)++) {
        for (X(pos) = 0; X(pos) < MAP_MAX_X; X(pos)++) {
            const sobject_t what = player_memory_of(p, pos).sobject;
            if (what == LS_NONE || what == LS_OPENDOOR || what == LS_CLOSEDDOOR)
                continue;
            json_open(out, NULL, '{');
            place(out, pos, what);
            json_close(out, '}');
        }
    }
    json_close(out, ']');
}

void scene_around(GString *out)
{
    player *p = nlarn ? nlarn->p : NULL;
    if (!p || !p->name || !nlarn->player_stats_set) {
        name(out, "scene");
        g_string_append(out, "null");
        return;
    }
    map *m = game_map(nlarn, Z(p->pos));
    json_open(out, "scene", '{');
    json_open(out, "at", '[');
    json_number(out, NULL, X(p->pos));
    json_number(out, NULL, Y(p->pos));
    json_close(out, ']');
    here(out, p, m);
    near(out, p, m);
    monsters_in_view(out, p);
    landmarks(out, p);
    json_open(out, "pack", '[');
    for (guint i = 0; i < inv_length(p->inventory); i++)
        scene_item(out, inv_get(p->inventory, i), false, false);
    json_close(out, ']');
    json_open(out, "spells", '[');
    for (guint i = 0; i < p->known_spells->len; i++) {
        spell *s = g_ptr_array_index(p->known_spells, i);
        json_open(out, NULL, '{');
        json_text(out, "code", spell_code(s));
        json_text(out, "name", spell_name(s));
        json_number(out, "level", spell_level(s));
        json_number(out, "knowledge", s->knowledge);
        json_close(out, '}');
    }
    json_close(out, ']');
    if (p->last_spell)
        json_text(out, "lastSpell", spell_code(p->last_spell));
    json_close(out, '}');
}
