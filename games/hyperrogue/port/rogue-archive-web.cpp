// SPDX-License-Identifier: GPL-2.0-or-later
// Rogue Archive's main file for HyperRogue: upstream's own web main file
// (hyperweb.cpp, which includes the whole game) plus the functions the page
// calls. Nothing here changes the game's rules:
//  - ra_save() makes the emergency save upstream's Android app makes when it is
//    sent to the background; ra_leave() records what upstream's desktop game
//    does on quitting.
//  - ra_state(), ra_screen() and the log functions only read. ra_screen()
//    describes the screen on top (a menu, a list, help) from the game's own
//    data, so the page can show it as a dialog instead of small drawn text.
//  - ra_choose(), ra_key() and ra_set_text() answer that screen through
//    upstream's own handlers, one a frame, as its key queue does.
//  - ra_set_touch_mode() and ra_set_min_font() are interface state.

#include "hyperweb.cpp"

#include <sys/stat.h>

namespace hr {

// -- What is on the screen ----------------------------------------------------

/** ticks of the last iteration that drew the screen. */
static int ra_drawn_at = -1;
/** ticks and screen depth when a dialog was last displayed. */
static int ra_dialog_at = -2, ra_dialog_depth = 0;
/** Text is never drawn smaller than this (pixels of the canvas); 0: as upstream. */
static int ra_min_font = 0;

/** Upstream shows most of its screens with dialog::display(): the last frame's items are in dialog::items. */
static auto ra_dialog_hook = addHook(dialog::hooks_display_dialog, 100, [] {
  if(just_refreshing) return;
  ra_dialog_at = ticks;
  ra_dialog_depth = isize(screens);
});

/** At the start of each main loop iteration: with the window out of focus nothing is drawn. */
static auto ra_frame_hook = addHook(hooks_fixticks, 100, [] {
  if(!outoffocus) ra_drawn_at = ticks;
  if(ra_min_font && vid.fsize < ra_min_font) vid.fsize = ra_min_font;
});

static bool ra_dialog_shown() {
  return ra_dialog_at == ra_drawn_at && ra_dialog_depth == isize(screens);
}

/** The screen on top is this function. */
static bool ra_top_is(void (*screen)()) {
  auto f = screens.back().target<void (*)()>();
  return f && *f == screen;
}

template<class T> static T *ra_top_dialog() {
  return dynamic_cast<T*>(screens.back().target_base());
}

/**
 * The map beside the menu matters or takes taps (editors, geometry tools,
 * colour pickers on the map), or part of the menu is a drawing: it stays as
 * the game draws it.
 */
static bool ra_needs_drawing() {
  if(cmode & (sm::DRAW | sm::MAP | sm::DIALOG_STRICT_X | sm::TORUSCONFIG | sm::EDIT_RULER)) return true;
  for(auto& it: dialog::items) if(it.type == dialog::diCustom) return true;
  return false;
}

/** Screens that filter their list by typed letters (dialog::editInfix). */
static bool ra_filters() {
  return ra_top_is(showOverview) || ra_top_is(find_parameter) || ra_top_is(scores::showPickScores) ||
    ra_top_is(ge_land_selection) || ra_top_is(customize_land_list) || ra_top_is(tactic::showMenu);
}

// -- JSON ---------------------------------------------------------------------

static string ra_quote(const string& s) {
  string out = "\"";
  for(unsigned char c: s) {
    if(c == '"' || c == '\\') { out += '\\'; out += c; }
    else if(c < 32 || c == 127) {
      char buf[8];
      snprintf(buf, sizeof(buf), "\\u%04x", c);
      out += buf;
    }
    else out += c;
  }
  return out + "\"";
}

static string ra_field(const char *name, const string& value) { return ",\"" + string(name) + "\":" + ra_quote(value); }
static string ra_field(const char *name, const char *value) { return ra_field(name, string(value)); }
static string ra_field(const char *name, int value) { return ",\"" + string(name) + "\":" + its(value); }

/** A key's name as upstream shows it, or "" (list entries, unknown keys). */
static string ra_keyname(int key) {
  string name = key > 0 ? dialog::keyname(key) : "";
  return name == "?" ? "" : name;
}

/** The menu's lines, as the game listed them. */
static string ra_items() {
  using namespace dialog;
  string out = ",\"items\":[";
  for(int i = 0; i < isize(dialog::items); i++) {
    auto& it = dialog::items[i];
    const char *type =
      it.type == diTitle ? "title" : it.type == diInfo ? "info" : it.type == diHelp ? "help" :
      it.type == diItem ? "item" : it.type == diBigItem ? "big" : it.type == diColorItem ? "color" :
      it.type == diMatrixItem ? "item" : it.type == diBreak ? "break" : "other";
    if(i) out += ",";
    out += "{\"t\":\"" + string(type) + "\"";
    // The shoot 'em up mode needs keys held down, and the page sends presses.
    if(it.key == 's' && !shmup::on && ra_top_is(showChangeMode)) out += ra_field("off", 1);
    if(it.body != "") out += ra_field("body", it.body);
    // (Upstream leaves the key of lines that have none unset.)
    if(it.key && among(it.type, diItem, diBigItem, diColorItem, diMatrixItem))
      out += ra_field("key", it.key) + ra_field("name", ra_keyname(it.key));
    if(it.type == diColorItem) out += ra_field("swatch", format("#%06X", it.colorv & 0xFFFFFF));
    else if(it.value != "") out += ra_field("value", it.value);
    if(among(it.type, diTitle, diInfo, diItem, diBigItem) && !among(it.color, dialogcolor, dialogcolor_big, 0u))
      out += ra_field("color", format("#%06X", it.color & 0xFFFFFF));
    out += "}";
  }
  return out + "]";
}

/** What a typed answer edits: a number, a text, a file name, a filter. */
static string ra_entry() {
  if(auto ne = ra_top_dialog<dialog::number_dialog>())
    return ",\"number\":{\"whole\":" + string(ne->intval ? "1" : "0") + ra_field("now", ne->s) +
      ra_field("min", ne->disp(ne->vmin)) + ra_field("max", ne->disp(ne->vmax)) +
      ra_field("default", ne->disp(ne->dft)) + "}";
  if(auto se = ra_top_dialog<dialog::string_dialog>())
    return ra_field("text", *se->edited_string);
  if(ra_top_dialog<dialog::file_dialog>() && dialog::cfileptr)
    return ra_field("file", *dialog::cfileptr);
  if(ra_filters()) return ra_field("filter", dialog::infix);
  return "";
}

/** The world overview (menus.cpp showOverview): each land, its treasure and its orb. */
static string ra_overview() {
  string out = ra_field("kills", tkills()) + ra_field("killTypes", killtypes()) + ra_field("treasure", gold());
  if(!randomPatternsMode) {
    if(landUnlocked(laHell)) {
      int i1, i2;
      countHyperstoneQuest(i1, i2);
      out += ra_field("hyperstone", i1) + ra_field("hyperstoneOf", i2);
    }
    else out += ra_field("hell", orbsUnlocked()) + ra_field("hellOf", lands_for_hell());
  }
  generateLandList(isLandIngame);
  eLand here = getLandForList(cwt.at);
  out += ",\"lands\":[";
  bool first = true;
  for(eLand l: landlist) {
    eItem it = treasureType(l);
    eItem orb = nativeOrbType(l);
    string orb_name = orb == itShard ? XLAT1(winf[waMirror].name) : orb ? XLAT1(iinf[orb].name) : "";
    if(dialog::infix != "" &&
      !dialog::hasInfix(dnameof(l) + "@" + dnameof(it) + "@" + orb_name)) continue;
    if(!first) out += ",";
    first = false;
    out += "{\"id\":" + its(1000 + l) + ra_field("name", XLAT1(linf[l].name)) +
      ra_field("color", format("#%06X", linf[l].color & 0xFFFFFF)) +
      ra_field("open", landUnlocked(l) ? 1 : 0) + ra_field("here", l == here ? 1 : 0);
    if(it)
      out += ra_field("treasure", XLAT1(iinf[it].name)) + ra_field("treasureId", 2000 + it) + ra_field("have", items[it]) +
        ra_field("best", cheater ? 0 : hiitems[modecode()][it]) + ra_field("level", items[it] * landMultiplier(l));
    // (The mirrors that give the mirror's power are a wall: its help is under 3000.)
    if(orb) out += ra_field("orb", orb_name) + ra_field("orbId", orb == itShard ? 3000 + waMirror : 2000 + orb);
    if(orb && orb != itShard) out += ra_field("orbs", items[orb]);
    out += "}";
  }
  return out + "]";
}

/** Pure tactics mode's lands (yendor.cpp tactic::showMenu), with the key each is drawn under. */
static string ra_tactics() {
  // All lands on one page: a land's key works only while it is drawn.
  if(dialog::nlpage && dialog::infix == "") { dialog::nlpage = 0; dialog::wheelshift = 0; }
  auto xc = modecode();
  int nl = isize(landlist);
  string out = ra_field("playing", tactic::on ? int(specialland) : 0) + ",\"lands\":[";
  bool first = true;
  for(int i = 0; i < nl; i++) {
    eLand l = landlist[i];
    int runs = tactic::chances(l);
    if(!runs) continue;
    bool open = tactic::tacticUnlocked(l) || autocheat;
    if(!first) out += ",";
    first = false;
    out += "{\"id\":" + its(!tactic::minimal_mode && nl <= 9 ? '1' + i : 1000 + i) + ra_field("name", XLAT1(linf[l].name)) +
      ra_field("color", format("#%06X", linf[l].color & 0xFFFFFF)) +
      ra_field("open", open ? 1 : 0) + ra_field("here", tactic::on && l == specialland ? 1 : 0);
    if(open)
      out += ra_field("score", tactic::recordsum[xc][l]) + ra_field("factor", tactic::tacmultiplier(l)) +
        ra_field("best", tactic::recordrun[xc][l]) + ra_field("runs", runs);
    else {
      int m = landMultiplier(l);
      out += ra_field("needs", (20 + m - 1) / m) + ra_field("treasure", XLAT1(iinf[treasureType(l)].name));
    }
    out += "}";
  }
  return out + "]";
}

/** The most games listed in the scores. */
static constexpr int RA_SCORES = 300;

/** The local high scores (scores.cpp), in the order upstream sorts them. */
static string ra_scores() {
  string out = ra_field("total", isize(scores::scores)) + ",\"scores\":[";
  bool first = true;
  int count = 0;
  for(auto& s: scores::scores) {
    if(s.box[scores::MODECODE_BOX] != scores::which_mode && scores::which_mode != -1) continue;
    if(count++ == RA_SCORES) break;
    if(!first) out += ",";
    first = false;
    bool now = s.box[MAXBOX-1];
    out += "{\"now\":" + string(now ? "1" : "0") + ra_field("version", s.ver) +
      ra_field("treasure", s.box[2]) + ra_field("kills", s.box[3]) + ra_field("turns", s.box[4]) +
      ra_field("seconds", s.box[0]) + ra_field("time", scores::displayfor(65, &s)) +
      ra_field("ended", s.box[1]) + ra_field("date", now ? "" : scores::displayfor(1, &s)) +
      ra_field("where", scores::displayfor(68, &s)) + ra_field("mode", scores::displayfor(POSSCORE, &s)) + "}";
  }
  return out + "]";
}

#if CAP_INV
/** Orb Strategy mode's orbs (inventory.cpp inv::show), with the key each is drawn under. */
static string ra_orbs() {
  string out = ra_field("explaining", inv::view_help_only ? 1 : 0) + ra_field("mirroring", inv::mirroring ? 1 : 0) +
    ",\"orbs\":[";
  bool first = true;
  eLand prize = getPrizeLand();
  int j = 0;
  for(int i = 0; i < ittypes; i++) {
    eItem o = eItem(i);
    if(itemclass(o) != IC_ORB || (classflag(o) & IF_CURSE)) continue;
    char c = inv::orbkeys[j++];
    if(!inv::remaining[i] && !inv::usedup[i]) continue;
    if(!first) out += ",";
    first = false;
    auto relation = getOLR(o, prize);
    out += "{\"id\":" + its(c) + ra_field("name", XLAT1(iinf[o].name)) + ra_field("key", ra_keyname(c)) +
      ra_field("color", format("#%06X", iinf[o].color & 0xFFFFFF)) + ra_field("left", inv::remaining[i]) +
      ra_field("info", inv::mirroring
        ? (inv::usedup[i] >= inv::TESTMIRRORED ? XLAT("already mirrored") : XLAT("Uses to gain: %1", its(inv::mirrorqty(o))))
        : inv::osminfo(o));
    if(relation == olrDangerous) out += ra_field("warning", XLAT("Using %the1 in %the2 sounds dangerous...", o, prize));
    else if(relation == olrUseless) out += ra_field("warning", XLAT("%The1 is mostly useless in %the2...", o, prize));
    else if(relation == olrForbidden)
      out += ra_field("warning", XLAT("%The1 is forbidden in %the2 (disables some achievements)", o, prize));
    out += "}";
  }
  return out + "]";
}
#endif

/** Answers wait here for the next frame's turn to read keys. */
static vector<reaction_t> ra_answers;

/** One answer a frame, as dialog::key_queue: each screen is drawn (and sets its key handler) before the next. */
static auto ra_answer_hook = addHook(hooks_control, 100, [] {
  if(ra_answers.empty() || outoffocus) return;
  auto answer = ra_answers.front();
  ra_answers.erase(ra_answers.begin());
  shiftmul = 1;
  mouse_state = 0;
  answer();
});

/**
 * As in saveStats(): these games are not recorded, so they cannot be kept
 * either. (A cheater's is written down, but marked, and never read again.)
 */
static bool ra_unrecorded() {
  if(cheater && !save_cheats) return true;
  if((autocheat || tour::on || randomPatternsMode || peace::on) && !save_cheats) return true;
  return daily::on || experimental || racing::on || scorefile == "";
}

/**
 * saveStats(true), an emergency save: the next save cuts the score file back to
 * where this one began and writes again. Upstream takes that place with ftell()
 * on a file just opened for appending, which is the end of the file in glibc
 * and Android but 0 in musl: the next save then emptied the file, with every
 * score, achievement and mode in it. The place is measured here instead.
 */
static void ra_emergency_save() {
  // Also when nothing is written this time: a game no longer kept is not left behind.
  remove_emergency_save();
  // A new mode writes its own line, which has to stay: before the place is taken.
  if(!ra_unrecorded() && (gold() || items[itOrbSafety] || loaded_from_save)) modecode();
  struct stat file;
  long long end = stat(scorefile.c_str(), &file) == 0 ? (long long) file.st_size : 0;
  saveStats(true);
  if(saveposition >= 0) saveposition = end;
}

extern "C" {

/** Saves the game in progress (as hyperroid's keepinmemory: an emergency save). */
EMSCRIPTEN_KEEPALIVE void ra_save() {
  if(!casual) ra_emergency_save();
}

/** Takes the emergency save back out: call it before another score file replaces this one. */
EMSCRIPTEN_KEEPALIVE void ra_unsave() {
  remove_emergency_save();
}

/**
 * Leaving the game for good, as finishAll() on the desktop: the score (or, with
 * an Orb of Safety, the game) is recorded; in casual mode the turns since the
 * checkpoint are noted as given up. Call it once, last.
 */
EMSCRIPTEN_KEEPALIVE void ra_leave() {
  if(casual) save_if_needed();
  else ra_emergency_save();
}

/** The game's own "quit" or "save" was chosen (upstream's web main loop ignores it). Asking clears it. */
EMSCRIPTEN_KEEPALIVE int ra_quit_chosen() {
  bool chosen = quitmainloop;
  quitmainloop = false;
  return chosen ? 1 : 0;
}

/**
 * The screen on top, as JSON (static storage, valid until the next call):
 * {"kind", "depth", "exit", ...}. "map": no screen is open; "drawn": one the
 * page leaves to the game; the others have what the game lists on them.
 */
EMSCRIPTEN_KEEPALIVE const char *ra_screen() {
  static std::string out;
  int depth = isize(screens);
  if(depth <= 1) { out = "{\"kind\":\"map\",\"depth\":1}"; return out.c_str(); }
  string kind = "drawn", data;
  if(ra_top_is(showMessageLog)) kind = "log";
  else if(ra_top_is(showOverview)) kind = "overview", data = ra_overview();
  else if(ra_top_is(scores::show)) kind = "scores", data = ra_scores();
  else if(ra_top_is(tactic::showMenu)) kind = "tactics", data = ra_tactics();
#if CAP_INV
  else if(ra_top_is(inv::show)) kind = "orbs", data = ra_orbs();
#endif
  // Not drawn yet, or no longer: the page keeps what it shows until the next frame.
  else if(ra_drawn_at < 0 || (ra_dialog_depth != depth && ra_dialog_at == ra_drawn_at)) kind = "pending";
  else if(ra_dialog_shown() && !ra_needs_drawing()) {
    kind = ra_top_is(showHelp) ? "help" : ra_top_is(showGameMenu) ? "quest" : "dialog";
    data = ra_items();
#if CAP_TOUR
    // The guided tour's text about its current slide (tour.cpp slidehelp).
    if(kind == "help" && tour::on && help.find(XLAT(tour::get_slidename(tour::slides[tour::currentslide].name))) != string::npos)
      data += ra_field("slide", 1);
#endif
  }
  out = "{\"kind\":\"" + kind + "\",\"depth\":" + its(depth) + ",\"exit\":" + ((cmode & sm::NO_EXIT) ? "0" : "1") +
    data + (kind == "drawn" || kind == "pending" ? "" : ra_entry()) + "}";
  return out.c_str();
}

/** Chooses line i of the menu on show (it must still have this key), as clicking it does. */
EMSCRIPTEN_KEEPALIVE void ra_choose(int i, int key) {
  ra_answers.push_back([i, key] {
    if(i < 0 || i >= isize(dialog::items) || dialog::items[i].key != key || !ra_dialog_shown()) return;
    dialog::set_highlight(dialog::items[i]);
    handlekey(key, key);
  });
}

/**
 * Sends a key to the screen on top: sym is SDL's code, uni the character or
 * upstream's own code for a drawn entry. (Upstream's clicks send both alike,
 * so there a click on the 82nd land is also F1, and F1 is also that land.)
 */
EMSCRIPTEN_KEEPALIVE void ra_key(int sym, int uni) {
  ra_answers.push_back([sym, uni] { handlekey(sym, uni); });
}

// SDL's codes the page sends (adapter/sheets.ts KEY).
static_assert(SDLK_F1 == 1082 && SDLK_F5 == 1086 && SDLK_F9 == 1090 && SDLK_F10 == 1091);
static_assert(SDLK_HOME == 1098 && SDLK_PAGEDOWN == 1102 && SDLK_RIGHT == 1103 && SDLK_LEFT == 1104);
static_assert(SDLK_BACKSPACE == 8 && SDLK_RETURN == 13 && SDLK_ESCAPE == 27);

/** Replaces what is being typed on the screen on top: a number (or formula), a text, a file name, a filter. */
EMSCRIPTEN_KEEPALIVE void ra_set_text(const char *utf8) {
  string text = utf8;
  ra_answers.push_back([text] {
    if(isize(screens) <= 1) return;
    if(auto ne = ra_top_dialog<dialog::number_dialog>()) { ne->s = text; ne->apply_edit(); }
    else if(auto se = ra_top_dialog<dialog::string_dialog>()) {
      *se->edited_string = text;
      se->editpos = isize(text);
      if(se->reaction) se->reaction();
    }
    else if(ra_top_dialog<dialog::file_dialog>() && dialog::cfileptr) *dialog::cfileptr = text;
    else if(ra_filters()) { dialog::infix = dialog::human_simplify(text, false); dialog::list_skip = 0; }
  });
}

/** The smallest text the game draws, in canvas pixels (phones); 0: as its own settings say. */
EMSCRIPTEN_KEEPALIVE void ra_set_min_font(int pixels) {
  if(ra_min_font == pixels) return;
  ra_min_font = pixels;
  compute_fsize();
}

/** Order of the fields ra_state() writes; mirrored in adapter/state.ts. */
enum {
  RA_IN_MAP,     // 1 while the map is the only screen (no menu or dialog open)
  RA_TREASURE,   // gold(): the score's treasure count
  RA_KILLS,      // tkills()
  RA_TURNS,      // turncount
  RA_CAN_MOVE,   // 0 once the player is caught (the game is over)
  RA_LAND,       // the current land's eLand value
  RA_LAND_ITEMS, // treasure collected in the current land
  RA_ORB_COUNT,  // kinds of orb the player holds
  RA_RANGED,     // haveRangedOrb(): a tap on a distant cell may use an orb
  RA_TARGET_ORB, // orbToTarget: the orb a click on the cell under the pointer would use (eItem, 0: none)
  RA_WIND,       // items[itStrongWind]: 't' jumps where the wind blows
  RA_CROSSBOW,   // bow::crossbow_mode(): 'f' switches fire mode
  RA_FIRE_MODE,  // bow::fire_mode: clicks aim the crossbow; Esc cancels
  RA_RELOAD,     // items[itCrossbow]: turns until the crossbow can fire again
  RA_DEAD_ORBS,  // items[itGreenStone]: 'g' drops one
  RA_ORB_STRATEGY, // inv::on: 'i' opens the orb inventory
  RA_MINEFIELD,  // the player is in or next to the Minefield: 'm' marks mines
  RA_SAFETY,     // items[itOrbSafety]: leaving now saves the game
  RA_TOUCH_MODE, // touchmode: what a click on the map does (tmode)
  RA_TARGETS,    // haveRangedTarget(): some cell on the screen can be targeted now
  RA_KEEPS,      // leaving now keeps this game (Orb of Safety, in a mode that is recorded)
  RA_RECORDS,    // leaving now records this game's score (saveStats' own conditions)
  RA_CASUAL,     // casual mode
  RA_SAVES,      // casual mode: checkpoints made (savecount)
  RA_SINCE_SAVE, // turns since the last checkpoint
  RA_SHMUP,      // 1: shoot 'em up mode (real time, keys held down); 2: several players, in turns
  RA_TOUR,       // the guided tour (or another slideshow) is on
  RA_TOUR_SLIDE, // its slide: 0 is the first
  RA_TOUR_LAST,  // this is the last slide
  RA_TOUR_COMMAND, // the slide has a command of its own ('5'; ra_tour_command())
  RA_TOUR_GEOMETRY, // the slide can be seen in another geometry ('1' and '2'): its LEGAL flags; 8 more: it is now
  RA_FIELDS
};

/**
 * Whether some visible cell can be targeted with a ranged orb now
 * (orbs.cpp haveRangedTarget). Asked again only when something changed; its
 * notes for the "use your orb" markers are left as they were.
 */
static bool ra_ranged_target() {
  static bool answer;
  static std::vector<int> asked;
  std::vector<int> now = {turncount, tkills(), gold(), int(cwt.at ? cwt.at->land : 0), isize(dcal), items[itOrbTeleport],
    items[itOrbPsi], items[itOrbStunning], items[itOrbSpace], items[itOrbTime]};
  if(now != asked) {
    asked = now;
    auto notes = orb_used_where;
    answer = haveRangedTarget(false);
    orb_used_where = notes;
  }
  return answer;
}

/** A read-only snapshot for the page's status band. Returns the number of fields. */
EMSCRIPTEN_KEEPALIVE int ra_state(int *out, int capacity) {
  int s[RA_FIELDS] = {};
  s[RA_IN_MAP] = isize(screens) == 1 ? 1 : 0;
  s[RA_TREASURE] = gold();
  s[RA_KILLS] = tkills();
  s[RA_TURNS] = turncount;
  s[RA_CAN_MOVE] = canmove ? 1 : 0;
  if(cwt.at) {
    eLand land = cwt.at->land;
    s[RA_LAND] = int(land);
    eItem treasure = treasureType(land);
    s[RA_LAND_ITEMS] = treasure ? items[treasure] : 0;
  }
  int orbs = 0;
  for(int i = 0; i < ittypes; i++)
    if(itemclass(eItem(i)) == IC_ORB && items[i]) orbs++;
  s[RA_ORB_COUNT] = orbs;
  s[RA_RANGED] = haveRangedOrb() ? 1 : 0;
  s[RA_TARGET_ORB] = s[RA_IN_MAP] ? int(orbToTarget) : 0;
  s[RA_WIND] = items[itStrongWind];
  s[RA_CROSSBOW] = bow::crossbow_mode() ? 1 : 0;
  s[RA_FIRE_MODE] = bow::fire_mode ? 1 : 0;
  s[RA_RELOAD] = bow::crossbow_mode() ? items[itCrossbow] : 0;
  s[RA_DEAD_ORBS] = items[itGreenStone];
#if CAP_INV
  s[RA_ORB_STRATEGY] = inv::on ? 1 : 0;
#endif
  if(cwt.at) {
    bool mines = cwt.at->land == laMinefield;
    forCellEx(c2, cwt.at) if(c2->land == laMinefield) mines = true;
    s[RA_MINEFIELD] = mines ? 1 : 0;
  }
  s[RA_SAFETY] = items[itOrbSafety];
  s[RA_TOUCH_MODE] = int(touchmode);
  s[RA_TARGETS] = s[RA_IN_MAP] && canmove && s[RA_RANGED] && ra_ranged_target() ? 1 : 0;
  s[RA_KEEPS] = canmove && !casual && items[itOrbSafety] && !ra_unrecorded() ? 1 : 0;
  s[RA_RECORDS] = !casual && (gold() || items[itOrbSafety] || loaded_from_save) && !ra_unrecorded() ? 1 : 0;
  s[RA_CASUAL] = casual ? 1 : 0;
  s[RA_SAVES] = ra_unrecorded() ? 0 : savecount;
  s[RA_SINCE_SAVE] = turncount - save_turns;
  s[RA_SHMUP] = shmup::on ? 1 : multi::players > 1 ? 2 : 0;
#if CAP_TOUR
  s[RA_TOUR] = tour::on ? 1 : 0;
  if(tour::on) {
    auto& slide = tour::slides[tour::currentslide];
    s[RA_TOUR_SLIDE] = tour::currentslide;
    s[RA_TOUR_LAST] = (slide.flags & tour::FINALSLIDE) ? 1 : 0;
    s[RA_TOUR_COMMAND] = tour::slidecommand != "" ? 1 : 0;
    // Away as handleKeyTour() tells: some slides push a map of their own, in the usual geometry.
    bool away = gamestack::pushed() && (geometry || CHANGED_VARIATION);
    s[RA_TOUR_GEOMETRY] = int(slide.flags & 7) + (away ? 8 : 0);
  }
#endif
  int n = capacity < RA_FIELDS ? capacity : RA_FIELDS;
  for(int i = 0; i < n; i++) out[i] = s[i];
  return RA_FIELDS;
}

/**
 * Sets what a click (a tap) on the map does, among upstream's own touch modes
 * (control.cpp, the touch_interface button): 0 move (as usual), 1 info (help
 * about the cell, no move), 4 ranged (always target a ranged orb there, with
 * the game's error messages, never move). Interface state only, as upstream's
 * button; the others (drag, fire) are not offered. Returns the mode in effect.
 */
EMSCRIPTEN_KEEPALIVE int ra_set_touch_mode(int mode) {
  tmode m = tmode(mode);
  if(m == tmode::move || m == tmode::info || (m == tmode::ranged && mapeditor::drawplayer))
    touchmode = m;
  return int(touchmode);
}

/** An item's English name (static storage, valid until the next call). */
EMSCRIPTEN_KEEPALIVE const char *ra_item_name(int item) {
  static std::string name;
  name = item > 0 && item < ittypes ? iinf[item].name : "";
  return name.c_str();
}

/**
 * Fits the game to its canvas's container (the element with id "this_wide"),
 * as upstream's own fullscreen handler does: upstream's window-resize handler
 * ignores resizes in fullscreen mode, and the page's area changes without a
 * window resize (controls appearing, phone rotation).
 */
EMSCRIPTEN_KEEPALIVE void ra_resize() {
  if(!vid.want_fullscreen) return;
  vid.full = true;
  get_canvas_size();
  setvideomode();
}

/** Messages so far (the game's own log, as its message log screen shows). */
EMSCRIPTEN_KEEPALIVE int ra_log_size() { return isize(gamelog); }

/** Message i's text (static storage, valid until the next call). */
EMSCRIPTEN_KEEPALIVE const char *ra_log_text(int i) {
  static std::string text;
  text = i >= 0 && i < isize(gamelog) ? gamelog[i].msg : "";
  return text.c_str();
}

/** How many times message i repeated in a row (shown as "(x3)"). */
EMSCRIPTEN_KEEPALIVE int ra_log_quantity(int i) {
  return i >= 0 && i < isize(gamelog) ? gamelog[i].quantity : 0;
}

/** The turn message i appeared on. */
EMSCRIPTEN_KEEPALIVE int ra_log_turn(int i) {
  return i >= 0 && i < isize(gamelog) ? gamelog[i].turnstamp : 0;
}

/**
 * What the game shows about the cell under the pointer (its hover text, as
 * drawn at the top of the screen). Static storage, valid until the next call.
 */
EMSCRIPTEN_KEEPALIVE const char *ra_hover_text() {
  static std::string text;
  text = mouseovers;
  return text.c_str();
}

/** The guided tour's command for this slide ("5"), or "" (static storage, valid until the next call). */
EMSCRIPTEN_KEEPALIVE const char *ra_tour_command() {
  static std::string text;
#if CAP_TOUR
  text = tour::on ? tour::slidecommand : "";
#endif
  return text.c_str();
}

/** The current land's English name (static storage, valid until the next call). */
EMSCRIPTEN_KEEPALIVE const char *ra_land_name() {
  static std::string name;
  name = cwt.at ? linf[cwt.at->land].name : "";
  return name.c_str();
}

}

}
