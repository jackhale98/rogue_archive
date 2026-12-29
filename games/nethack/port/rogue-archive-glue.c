/* SPDX-License-Identifier: NGPL */
/*
 * Rogue Archive glue for NetHack's WebAssembly build (upstream's shim window
 * port, sys/libnh). The page answers the shim's window calls in JavaScript;
 * these functions let it read the structures those calls pass (glyph_info,
 * the menu identifiers, the extended command list, the status conditions)
 * without depending on their memory layout, and give it a read-only snapshot
 * of game state for the touch controls. Nothing here changes game state,
 * except what a window port sets or returns itself: ra_set_plname() (the name
 * the player typed, as tty's askname() stores it), ra_set_yn_number() (a count
 * typed at a yn_function() prompt, as tty stores it), the menu result
 * ra_menu_select() builds for select_menu(), and the player's force_invmenu
 * option (ra_set_force_invmenu()). ra_checkpoint() writes NetHack's own
 * checkpoint files, as the game does on entering a level.
 *
 * Linked with upstream's own link command (scripts/build.sh).
 */
#include "hack.h"
#include "func_tab.h"
#include "dlb.h"
#include <emscripten/emscripten.h>

/* ------------------------------------------------------------------------ */
/* glyph_info (print_glyph, add_menu) */

EMSCRIPTEN_KEEPALIVE int ra_gi_glyph(const glyph_info *info) { return info ? info->glyph : NO_GLYPH; }
EMSCRIPTEN_KEEPALIVE int ra_gi_char(const glyph_info *info) { return info ? info->ttychar : ' '; }
EMSCRIPTEN_KEEPALIVE int ra_gi_color(const glyph_info *info) { return info ? info->gm.sym.color : NO_COLOR; }
EMSCRIPTEN_KEEPALIVE int ra_gi_tile(const glyph_info *info) { return info ? info->gm.tileidx : -1; }
EMSCRIPTEN_KEEPALIVE unsigned ra_gi_flags(const glyph_info *info) { return info ? info->gm.glyphflags : 0; }

/* ------------------------------------------------------------------------ */
/* Menus: add_menu() passes a pointer to the item's identifier, valid only
   during the call, and select_menu() must return a malloc'd menu_item array
   holding the chosen identifiers. The identifiers are copied here, per
   window, in the order they were added. */

#define RA_MENU_WINDOWS 64

static struct {
    anything *items;
    int count, size;
} ra_menus[RA_MENU_WINDOWS];

EMSCRIPTEN_KEEPALIVE void
ra_menu_start(int window)
{
    if (window < 0 || window >= RA_MENU_WINDOWS)
        return;
    ra_menus[window].count = 0;
}

/* Keeps an item's identifier; returns its index in the menu. The shim passes
   the identifier's value (its first four bytes, read as an int: "vipi00iisi"),
   which holds any identifier NetHack sets (a_int, a_char, a_obj...: four bytes
   or fewer on wasm32, the rest zero). */
EMSCRIPTEN_KEEPALIVE int
ra_menu_keep(int window, int value)
{
    anything item = cg.zeroany;

    if (window < 0 || window >= RA_MENU_WINDOWS)
        return -1;
    if (ra_menus[window].count == ra_menus[window].size) {
        int size = ra_menus[window].size ? ra_menus[window].size * 2 : 64;
        anything *items = (anything *) realloc(ra_menus[window].items, size * sizeof (anything));

        if (!items)
            return -1;
        ra_menus[window].items = items;
        ra_menus[window].size = size;
    }
    item.a_int = value;
    ra_menus[window].items[ra_menus[window].count] = item;
    return ra_menus[window].count++;
}

/* Whether an item can be chosen (a non-zero identifier; headings have none). */
EMSCRIPTEN_KEEPALIVE int
ra_menu_selectable(int window, int index)
{
    if (window < 0 || window >= RA_MENU_WINDOWS || index < 0 || index >= ra_menus[window].count)
        return 0;
    return memcmp(&ra_menus[window].items[index], &cg.zeroany, sizeof (anything)) != 0;
}

/* How many of an item there are to choose from, when the menu's identifiers
   are objects of the hero's (inventory, what is here, the open container):
   for the "how many" of a stack. 1 when it is not such an object. */
static long
ra_quan_in(const struct obj *chain, const struct obj *wanted, boolean by_here)
{
    for (; chain; chain = by_here ? chain->nexthere : chain->nobj)
        if (chain == wanted)
            return chain->quan;
    return 0L;
}

EMSCRIPTEN_KEEPALIVE int
ra_menu_quan(int window, int index)
{
    const struct obj *wanted;
    long quan;

    if (window < 0 || window >= RA_MENU_WINDOWS || index < 0 || index >= ra_menus[window].count)
        return 1;
    /* Compared with the objects' addresses only, never followed: other menus'
       identifiers are letters and numbers. */
    wanted = ra_menus[window].items[index].a_obj;
    if (!wanted || !program_state.in_moveloop)
        return 1;
    quan = ra_quan_in(gi.invent, wanted, FALSE);
    if (!quan)
        quan = ra_quan_in(svl.level.objects[u.ux][u.uy], wanted, TRUE);
    if (!quan && gc.current_container)
        quan = ra_quan_in(gc.current_container->cobj, wanted, FALSE);
    return quan > 1L ? (int) quan : 1;
}

/* The same for getobj()'s menus, whose identifiers are inventory letters. */
EMSCRIPTEN_KEEPALIVE int
ra_letter_quan(int letter)
{
    const struct obj *otmp;

    for (otmp = gi.invent; otmp; otmp = otmp->nobj)
        if (otmp->invlet == (char) letter)
            return otmp->quan > 1L ? (int) otmp->quan : 1;
    return 1;
}

/* Builds select_menu()'s result: the chosen items (by index) and counts
   (-1: all). Returns how many were chosen. */
EMSCRIPTEN_KEEPALIVE int
ra_menu_select(int window, menu_item **out, const int *indices, const int *counts, int n)
{
    menu_item *list;
    int i;

    *out = (menu_item *) 0;
    if (window < 0 || window >= RA_MENU_WINDOWS || n <= 0)
        return 0;
    list = (menu_item *) alloc((unsigned) (n * sizeof (menu_item)));
    for (i = 0; i < n; i++) {
        int index = indices[i];

        list[i].item = (index >= 0 && index < ra_menus[window].count) ? ra_menus[window].items[index] : cg.zeroany;
        list[i].count = counts[i];
        list[i].itemflags = 0;
    }
    *out = list;
    return n;
}

/* ------------------------------------------------------------------------ */
/* Extended commands (#name) */

EMSCRIPTEN_KEEPALIVE int
ra_ext_cmd_index(const char *name)
{
    int i;

    for (i = 0; extcmdlist[i].ef_txt; i++)
        if (!strcmpi(extcmdlist[i].ef_txt, name))
            return i;
    return -1;
}

EMSCRIPTEN_KEEPALIVE const char *
ra_ext_cmd_text(int i)
{
    return extcmdlist[i].ef_txt;
}

EMSCRIPTEN_KEEPALIVE const char *
ra_ext_cmd_desc(int i)
{
    return extcmdlist[i].ef_desc;
}

/* Whether a player can use it here: not wizard mode's, the core's own, or one
   that needs a terminal (the shell and suspending answer "not available"). */
EMSCRIPTEN_KEEPALIVE int
ra_ext_cmd_offered(int i)
{
    const char *name = extcmdlist[i].ef_txt;

    return !(extcmdlist[i].flags & (WIZMODECMD | INTERNALCMD | CMD_NOT_AVAILABLE | MOVEMENTCMD))
           && strcmp(name, "shell") && strcmp(name, "suspend");
}

/* Its key as bound now ("^D", "M-p"), or "#name" when it has none. */
EMSCRIPTEN_KEEPALIVE const char *
ra_ext_cmd_key(int i)
{
    return cmd_from_ecname(extcmdlist[i].ef_txt);
}

/* ------------------------------------------------------------------------ */
/* Prompts */

/* A count typed at a yn_function() prompt that takes one ('#' among its
   choices): tty stores it in yn_number and answers '#'. */
EMSCRIPTEN_KEEPALIVE void
ra_set_yn_number(int n)
{
    yn_number = (long) n;
}

/* NetHack's option force_invmenu: "What do you want to eat?" opens the menu
   of suitable items at once instead of asking for a letter. */
EMSCRIPTEN_KEEPALIVE void
ra_set_force_invmenu(int on)
{
    iflags.force_invmenu = on ? TRUE : FALSE;
}

/* ------------------------------------------------------------------------ */
/* NetHack's checkpoint (config.h INSURANCE): on entering a level the game
   writes its state to the level files, so that a game whose terminal died can
   be recovered. A phone's browser stops a page the same way, so the page asks
   for one more when it is hidden. Only while the game waits for a command
   (parse() is reading a key, no position is being chosen): the point at which
   `S` could save. Returns 1 when it was written.

   The game is inside a window call then (it waits for the page's answer), so
   nothing here may make another. Saving makes two, replaced meanwhile:
   mark_synch() (flush the screen first) and getmsghistory() (the page keeps
   the message log itself, and answers with none). A failure to create a file
   would print a message, which pline() leaves out while wizkit_wishing. */
#ifdef INSURANCE
static void
ra_no_synch(void)
{
}

static char *
ra_no_msghistory(boolean init UNUSED)
{
    return (char *) 0;
}
#endif

EMSCRIPTEN_KEEPALIVE int
ra_checkpoint(void)
{
#ifdef INSURANCE
    void (*synch)(void) = windowprocs.win_mark_synch;
    char *(*history)(boolean) = windowprocs.win_getmsghistory;
    int depth = program_state.in_checkpoint, done;

    if (!program_state.in_moveloop || !iflags.in_parse || gg.getposx || !flags.ins_chkpt
        || program_state.gameover || program_state.saving || !program_state.something_worth_saving
        || program_state.wizkit_wishing)
        return 0;
    windowprocs.win_mark_synch = ra_no_synch;
    windowprocs.win_getmsghistory = ra_no_msghistory;
    program_state.wizkit_wishing = 1;
    save_currentstate();
    program_state.wizkit_wishing = 0;
    windowprocs.win_mark_synch = synch;
    windowprocs.win_getmsghistory = history;
    /* (left raised when the level's file could not be created) */
    done = program_state.in_checkpoint == depth;
    program_state.in_checkpoint = depth;
    return done;
#else
    return 0;
#endif
}

/* ------------------------------------------------------------------------ */
/* Status conditions, as tty shows them (in conditions' ranking order). */

EMSCRIPTEN_KEEPALIVE void
ra_conditions(unsigned long mask, char *out, int size)
{
    int i;

    out[0] = '\0';
    for (i = 0; i < CONDITION_COUNT; i++) {
        int c = cond_idx[i];

        if ((mask & conditions[c].mask) && (int) (strlen(out) + strlen(conditions[c].text[0]) + 2) < size) {
            Strcat(out, " ");
            Strcat(out, conditions[c].text[0]);
        }
    }
}

/* ------------------------------------------------------------------------ */
/* display_file(): a file from the data library (help texts, the license...). */

EMSCRIPTEN_KEEPALIVE char *
ra_file_text(const char *name)
{
    dlb *f = dlb_fopen(name, RDTMODE);
    char line[BUFSZ], *text;
    size_t len = 0, size = 4096;

    if (!f)
        return (char *) 0;
    text = (char *) alloc((unsigned) size);
    text[0] = '\0';
    while (dlb_fgets(line, sizeof line, f)) {
        size_t n = strlen(line);

        if (len + n + 1 > size) {
            size *= 2;
            text = (char *) realloc(text, size);
        }
        memcpy(text + len, line, n + 1);
        len += n;
    }
    (void) dlb_fclose(f);
    return text;
}

EMSCRIPTEN_KEEPALIVE void
ra_free(void *p)
{
    free(p);
}

/* askname(): the name the player typed. */
EMSCRIPTEN_KEEPALIVE void
ra_set_plname(const char *name)
{
    (void) strncpy(svp.plname, name, sizeof svp.plname - 1);
    svp.plname[sizeof svp.plname - 1] = '\0';
}

/* ------------------------------------------------------------------------ */
/* Read-only state for the shell (adapter/state.ts mirrors this order).
   Only what the player can see or knows: the displayed map, the status
   line, the inventory; never unseen monsters or traps, prayer timeout or
   Luck. */

enum {
    RA_IN_GAME,     /* the game is running (the move loop) */
    RA_HP,
    RA_HPMAX,
    RA_EN,
    RA_ENMAX,
    RA_DEPTH,
    RA_X,
    RA_Y,
    RA_MOVES,
    RA_HUNGER,      /* u.uhs: 0 satiated, 1 not hungry, 2 hungry .. 6 starved */
    RA_UNDERFOOT,   /* RA_FEAT_*: what the hero stands on */
    RA_OBJECTS,     /* objects seen here */
    RA_HERE_FLAGS,  /* RA_HERE_*: a container, a corpse here */
    RA_ADJACENT,    /* bit i: a displayed hostile monster in direction i (xdir/ydir order: h y k u l n j b) */
    RA_ADJ_CHAR,    /* the displayed symbol of the first of them */
    RA_TARGET_DIR,  /* the nearest displayed hostile in a straight line within 8 squares: its direction, or -1 */
    RA_TARGET_CHAR,
    RA_TARGET_DIST,
    RA_TROUBLE,     /* RA_TROUBLE_*: shown on the status line or by the hit points */
    RA_ENCUMBRANCE, /* near_capacity(): 0 unencumbered .. 5 overloaded */
    RA_QUIVER,      /* the quiver holds something that can be fired or thrown as it is */
    RA_SPELLS,      /* a spell is known */
    RA_UNPAID,      /* in a shop with unpaid items */
    RA_CARRY_CORPSE,/* carrying a corpse (for #offer) */
    RA_GETPOS,      /* choosing a position (getpos): 1, or 2 when only looking around (#terrain, detection) */
    RA_COMMAND,     /* waiting for a command: a key given now starts one */
    RA_DOWN_X,      /* known stairs or ladder down on this level (0: none known) */
    RA_DOWN_Y,
    RA_UP_X,        /* known stairs or ladder up */
    RA_UP_Y,
    RA_RIDING,      /* on a steed */
    RA_CARRY_FOOD,  /* carrying something to eat */
    RA_AMULET,      /* carrying the Amulet of Yendor (the way up leads on) */
    RA_DOORS,       /* bit i: a closed door displayed in direction i */
    RA_TRAPS,       /* bit i: a trap the hero knows of in direction i */
    RA_OVER,        /* the game has ended (its closing questions and screens follow) */
    RA_NO_PRAYER,   /* in Gehennom, where no god answers */
    RA_WANDS,       /* carrying a wand not known to be empty */
    RA_NO_MELEE,    /* bit i: an adjacent hostile that hitting it would cost the hero dearly */
    RA_CARRY_HORN,  /* carrying a unicorn horn */
    RA_FIELDS
};

enum {
    RA_FEAT_NONE, RA_FEAT_DOWN, RA_FEAT_UP, RA_FEAT_LADDER_DOWN, RA_FEAT_LADDER_UP,
    RA_FEAT_ALTAR, RA_FEAT_FOUNTAIN, RA_FEAT_SINK, RA_FEAT_THRONE, RA_FEAT_TRAP,
    RA_FEAT_VIBRATING
};
#define RA_HERE_CONTAINER 1
#define RA_HERE_CORPSE 2
#define RA_HERE_FOOD 4
#define RA_HERE_LOCKED 8       /* a box the hero knows to be locked */
#define RA_TROUBLE_STONED 1
#define RA_TROUBLE_SLIMED 2
#define RA_TROUBLE_STRANGLED 4
#define RA_TROUBLE_SICK 8
#define RA_TROUBLE_HUNGER 16   /* weak or worse */
#define RA_TROUBLE_HP 32       /* hit points low enough to pray about (critically_low_hp) */
#define RA_TROUBLE_ENGULFED 64
#define RA_TROUBLE_TRAPPED 128
#define RA_TROUBLE_LEVITATING 256
#define RA_TROUBLE_BLIND 512
#define RA_TROUBLE_CONFUSED 1024
#define RA_TROUBLE_STUNNED 2048
#define RA_TROUBLE_HALLUCINATING 4096

static int ra_state_buf[RA_FIELDS];

/* A displayed hostile monster at x,y: shown on the map as a monster (not a
   pet), and one the hero can see that is not peaceful (farlook says which). */
static int
ra_hostile_at(coordxy x, coordxy y)
{
    struct monst *mtmp;
    int glyph;

    if (!isok(x, y))
        return 0;
    glyph = glyph_at(x, y);
    if (!glyph_is_monster(glyph) || glyph_is_pet(glyph))
        return 0;
    mtmp = m_at(x, y);
    return mtmp && canspotmon(mtmp) && !mtmp->mtame && !mtmp->mpeaceful;
}

/* A displayed monster no one hits by hand who knows what it is: a floating eye
   (its gaze paralyses whoever hits it and sees it), or a cockatrice with bare
   hands. As the map shows it, so never while hallucinating. */
static int
ra_no_melee_at(coordxy x, coordxy y)
{
    int glyph = glyph_at(x, y), mndx;

    if (Hallucination || !glyph_is_monster(glyph))
        return 0;
    mndx = glyph_to_mon(glyph);
    if (mndx == PM_FLOATING_EYE)
        return !Blind;
    return (mndx == PM_COCKATRICE || mndx == PM_CHICKATRICE) && !uwep && !uarmg && !Upolyd;
}

static int
ra_displayed_char(coordxy x, coordxy y)
{
    glyph_info info;

    map_glyphinfo(x, y, glyph_at(x, y), 0, &info);
    return info.ttychar;
}

/* A closed door on the displayed map (the door may in fact be a mimic, as the
   player would think too). */
static int
ra_door_at(coordxy x, coordxy y)
{
    int glyph, sym;

    if (!isok(x, y))
        return 0;
    glyph = glyph_at(x, y);
    if (!glyph_is_cmap(glyph))
        return 0;
    sym = glyph_to_cmap(glyph);
    return sym == S_vcdoor || sym == S_hcdoor;
}

/* The stairs or ladder up or down the hero has seen on this level, the main
   dungeon's own before a branch's. */
static void
ra_known_stairs(boolean up, int *out)
{
    stairway *stway;
    boolean found = FALSE;

    for (stway = gs.stairs; stway; stway = stway->next) {
        schar seen = svl.lastseentyp[stway->sx][stway->sy];
        boolean branch = stway->tolev.dnum != u.uz.dnum;

        if (stway->up != up || (seen != STAIRS && seen != LADDER) || (found && branch))
            continue;
        out[0] = stway->sx;
        out[1] = stway->sy;
        found = TRUE;
        if (!branch)
            break;
    }
}

EMSCRIPTEN_KEEPALIVE int *
ra_state(void)
{
    int *s = ra_state_buf;
    int i, hp, hpmax;
    struct obj *otmp;
    struct trap *trap;
    stairway *stway;
    schar typ;

    memset(s, 0, sizeof ra_state_buf);
    s[RA_TARGET_DIR] = -1;
    s[RA_GETPOS] = !gg.getposx ? 0 : iflags.terrainmode ? 2 : 1;
    s[RA_IN_GAME] = program_state.in_moveloop ? 1 : 0;
    if (!program_state.in_moveloop)
        return s;
    hp = Upolyd ? u.mh : u.uhp;
    hpmax = Upolyd ? u.mhmax : u.uhpmax;
    s[RA_HP] = hp;
    s[RA_HPMAX] = hpmax;
    s[RA_EN] = u.uen;
    s[RA_ENMAX] = u.uenmax;
    s[RA_DEPTH] = depth(&u.uz);
    s[RA_X] = u.ux;
    s[RA_Y] = u.uy;
    s[RA_MOVES] = (int) svm.moves;
    s[RA_HUNGER] = u.uhs;
    s[RA_OVER] = program_state.gameover != 0;
    s[RA_COMMAND] = iflags.in_parse && !gg.getposx;

    /* Underfoot: the hero knows what they stand on. */
    typ = levl[u.ux][u.uy].typ;
    if ((stway = stairway_at(u.ux, u.uy)) != 0)
        s[RA_UNDERFOOT] = stway->isladder ? (stway->up ? RA_FEAT_LADDER_UP : RA_FEAT_LADDER_DOWN)
                                          : (stway->up ? RA_FEAT_UP : RA_FEAT_DOWN);
    else if (IS_ALTAR(typ))
        s[RA_UNDERFOOT] = RA_FEAT_ALTAR;
    else if (IS_FOUNTAIN(typ))
        s[RA_UNDERFOOT] = RA_FEAT_FOUNTAIN;
    else if (IS_SINK(typ))
        s[RA_UNDERFOOT] = RA_FEAT_SINK;
    else if (IS_THRONE(typ))
        s[RA_UNDERFOOT] = RA_FEAT_THRONE;
    else if ((trap = t_at(u.ux, u.uy)) != 0 && trap->tseen)
        s[RA_UNDERFOOT] = trap->ttyp == VIBRATING_SQUARE ? RA_FEAT_VIBRATING : RA_FEAT_TRAP;

    /* Objects here (those the hero can see or has felt). */
    if (!u.uswallow)
        for (otmp = vobj_at(u.ux, u.uy); otmp; otmp = otmp->nexthere) {
            s[RA_OBJECTS]++;
            if (Is_container(otmp))
                s[RA_HERE_FLAGS] |= RA_HERE_CONTAINER;
            if (Is_box(otmp) && otmp->olocked && otmp->lknown)
                s[RA_HERE_FLAGS] |= RA_HERE_LOCKED;
            if (otmp->otyp == CORPSE)
                s[RA_HERE_FLAGS] |= RA_HERE_CORPSE;
            if (otmp->oclass == FOOD_CLASS)
                s[RA_HERE_FLAGS] |= RA_HERE_FOOD;
        }
    if (!u.uswallow) {
        ra_known_stairs(FALSE, &s[RA_DOWN_X]);
        ra_known_stairs(TRUE, &s[RA_UP_X]);
    }

    /* Adjacent hostiles, and the nearest one lined up within 8 squares. */
    for (i = 0; i < N_DIRS; i++) {
        int dist;

        if (ra_hostile_at(u.ux + xdir[i], u.uy + ydir[i])) {
            if (!s[RA_ADJACENT])
                s[RA_ADJ_CHAR] = ra_displayed_char(u.ux + xdir[i], u.uy + ydir[i]);
            s[RA_ADJACENT] |= 1 << i;
            if (ra_no_melee_at(u.ux + xdir[i], u.uy + ydir[i]))
                s[RA_NO_MELEE] |= 1 << i;
        }
        if (!u.uswallow && ra_door_at(u.ux + xdir[i], u.uy + ydir[i]))
            s[RA_DOORS] |= 1 << i;
        if (isok(u.ux + xdir[i], u.uy + ydir[i]) && (trap = t_at(u.ux + xdir[i], u.uy + ydir[i])) != 0
            && trap->tseen)
            s[RA_TRAPS] |= 1 << i;
        for (dist = 1; dist <= 8; dist++) {
            coordxy x = u.ux + dist * xdir[i], y = u.uy + dist * ydir[i];

            if (!isok(x, y) || !couldsee(x, y) || IS_OBSTRUCTED(levl[x][y].typ))
                break;
            if (ra_hostile_at(x, y)) {
                if (s[RA_TARGET_DIR] < 0 || dist < s[RA_TARGET_DIST]) {
                    s[RA_TARGET_DIR] = i;
                    s[RA_TARGET_DIST] = dist;
                    s[RA_TARGET_CHAR] = ra_displayed_char(x, y);
                }
                break;
            }
        }
    }

    /* Trouble the player can see: status conditions and hit points. */
    if (Stoned)
        s[RA_TROUBLE] |= RA_TROUBLE_STONED;
    if (Slimed)
        s[RA_TROUBLE] |= RA_TROUBLE_SLIMED;
    if (Strangled)
        s[RA_TROUBLE] |= RA_TROUBLE_STRANGLED;
    if (Sick)
        s[RA_TROUBLE] |= RA_TROUBLE_SICK;
    if (u.uhs >= WEAK)
        s[RA_TROUBLE] |= RA_TROUBLE_HUNGER;
    if (critically_low_hp(FALSE))
        s[RA_TROUBLE] |= RA_TROUBLE_HP;
    if (u.uswallow)
        s[RA_TROUBLE] |= RA_TROUBLE_ENGULFED;
    if (u.utrap)
        s[RA_TROUBLE] |= RA_TROUBLE_TRAPPED;
    if (Levitation)
        s[RA_TROUBLE] |= RA_TROUBLE_LEVITATING;
    if (Blind)
        s[RA_TROUBLE] |= RA_TROUBLE_BLIND;
    if (Confusion)
        s[RA_TROUBLE] |= RA_TROUBLE_CONFUSED;
    if (Stunned)
        s[RA_TROUBLE] |= RA_TROUBLE_STUNNED;
    if (Hallucination)
        s[RA_TROUBLE] |= RA_TROUBLE_HALLUCINATING;
    s[RA_NO_PRAYER] = Inhell != 0;
    s[RA_ENCUMBRANCE] = near_capacity();

    /* Ranged attacks and magic. */
    s[RA_QUIVER] = uquiver && !(is_ammo(uquiver) && !ammo_and_launcher(uquiver, uwep));
    s[RA_SPELLS] = spellid(0) != NO_SPELL;
    s[RA_UNPAID] = *u.ushops && count_unpaid(gi.invent) > 0;
    for (otmp = gi.invent; otmp; otmp = otmp->nobj) {
        if (otmp->otyp == CORPSE)
            s[RA_CARRY_CORPSE] = 1;
        if (otmp->oclass == FOOD_CLASS)
            s[RA_CARRY_FOOD] = 1;
        if (otmp->oclass == WAND_CLASS && !(otmp->known && otmp->spe <= 0))
            s[RA_WANDS] = 1;
        if (otmp->otyp == UNICORN_HORN)
            s[RA_CARRY_HORN] = 1;
    }
    s[RA_RIDING] = u.usteed != 0;
    s[RA_AMULET] = u.uhave.amulet != 0;
    return s;
}

EMSCRIPTEN_KEEPALIVE int ra_state_fields(void) { return RA_FIELDS; }
