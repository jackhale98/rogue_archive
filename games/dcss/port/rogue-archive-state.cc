// SPDX-License-Identifier: GPL-2.0-or-later
/*
 * Rogue Archive: what the page needs to know that DCSS does not tell its
 * WebTiles client. Compiled with upstream's own flags and headers and linked
 * beside upstream's objects (scripts/build.sh); no upstream source is modified.
 *
 *   ra_state()  read-only: the skill menu's contents (upstream draws that menu
 *               only on a terminal or in local tiles, never in a headless
 *               WebTiles game: ui.cc UIRoot::render), and what the touch
 *               controls offer buttons for (items underfoot, spells...). It
 *               hands the page one JSON object each time the game waits.
 *   ra_save()   upstream's own "save everything before pause", as its Android
 *               build does when the app goes to the background (files.cc
 *               save_game(), syscalls.cc nativeSaveGame()), only while the
 *               game waits for a command.
 *
 * Nothing here changes a game rule or answers a prompt.
 */
#include "AppHdr.h"

#include <emscripten.h>

#include <map>
#include <string>
#include <vector>

#include "ability.h"
#include "clua.h"
#include "env.h"
#include "files.h"
#include "initfile.h"
#include "invent.h"
#include "item-name.h"
#include "item-prop.h"
#include "items.h"
#include "json.h"
#include "json-wrapper.h"
#include "libutil.h"
#include "macro.h"
#include "menu.h"
#include "message.h"
#include "player.h"
#include "precision-menu.h"
#include "skills.h"
#include "spl-book.h"
#include "state.h"
#include "stringutil.h"
#include "terrain.h"
#include "unwind.h"

// The skill menu keeps its entries, switches and help line private.
#pragma clang diagnostic ignored "-Wkeyword-macro"
#define private public
#include "skill-menu.h"
#undef private

extern SkillMenu skm;

EM_JS(void, ra_post_state, (const char *json), {
    if (Module.raState) Module.raState(UTF8ToString(json));
});

// The text of a menu item, without the spaces that line up its column.
static JsonNode *_text(const TextItem *item)
{
    return json_mkstring(item ? trimmed_string(item->get_text()) : string());
}

static JsonNode *_skill_switch(skill_menu_switch id, const SkillMenuSwitch *sw)
{
    static const map<skill_menu_switch, const char *> ids =
    {
        { SKM_MODE, "mode" }, { SKM_DO, "do" }, { SKM_SHOW, "show" },
        { SKM_LEVEL, "level" }, { SKM_VIEW, "view" },
    };
    SkillMenuSwitch *mutable_switch = const_cast<SkillMenuSwitch *>(sw);
    JsonNode *node = json_mkobject();
    json_append_member(node, "id", json_mkstring(ids.at(id)));
    const vector<int> &keys = sw->get_hotkeys();
    json_append_member(node, "key", json_mknumber(keys.empty() ? 0 : keys[0]));
    JsonNode *choices = json_mkarray();
    for (skill_menu_state state : sw->m_states)
        json_append_element(choices, json_mkstring(mutable_switch->get_name(state)));
    json_append_member(node, "choices", choices);
    json_append_member(node, "current",
                       json_mkstring(mutable_switch->get_name(sw->m_state)));
    return node;
}

// The open skill menu, as skill-menu.cc would draw it; null when it is closed.
static JsonNode *_skill_menu()
{
    if (!skm.m_ff || !skm.m_help)
        return nullptr;
    JsonNode *menu = json_mkobject();
    json_append_member(menu, "title", _text(skm.m_title));
    json_append_member(menu, "help", _text(skm.m_help));
    json_append_member(menu, "experience", json_mkbool(skm.is_set(SKMF_EXPERIENCE)));
    json_append_member(menu, "describing", json_mkbool(skm.is_set(SKMF_HELP)));
    json_append_member(menu, "targeting", json_mkbool(skm.is_set(SKMF_SET_TARGET)));
    // "[?] Help", "[=] set a skill target", "[-] clear all targets".
    json_append_member(menu, "describe", _text(skm.m_help_button));
    json_append_member(menu, "target", _text(skm.m_middle_button));
    json_append_member(menu, "clear", _text(skm.m_clear_targets_button));
    // Leaving is refused while this is false (SkillMenu::do_skill_enabled_check).
    json_append_member(menu, "training",
                       json_mkbool(skills_being_trained() || !trainable_skills()));

    JsonNode *switches = json_mkarray();
    for (const auto &entry : skm.m_switches)
        if (entry.second)
            json_append_element(switches, _skill_switch(entry.first, entry.second));
    json_append_member(menu, "switches", switches);

    JsonNode *rows = json_mkarray();
    for (int col = 0; col < SK_ARR_COL; ++col)
        for (int ln = 0; ln < SK_ARR_LN; ++ln)
        {
            SkillMenuEntry &entry = skm.m_skills[ln][col];
            const skill_type sk = entry.m_sk;
            if (sk == SK_TITLE)
            {
                if (col == 0)
                    json_append_member(menu, "column", _text(entry.m_progress));
                continue;
            }
            if (is_invalid_skill(sk) || !entry.m_name)
                continue;
            JsonNode *row = json_mkobject();
            const vector<int> &keys = entry.m_name->get_hotkeys();
            json_append_member(row, "name", json_mkstring(skill_name(sk)));
            json_append_member(row, "key",
                               json_mknumber(entry.is_selectable() && !keys.empty() ? keys[0] : 0));
            json_append_member(row, "level", _text(entry.m_level));
            json_append_member(row, "value", _text(entry.m_progress));
            json_append_member(row, "aptitude",
                               json_mkstring(trimmed_string(
                                   formatted_string::parse_string(entry.m_aptitude->get_text())
                                       .tostring())));
            // 0 off, 1 on, 2 focused (skills.h training_status).
            json_append_member(row, "train", json_mknumber(you.train[sk]));
            json_append_member(row, "trainable", json_mkbool(you.can_currently_train[sk]));
            json_append_member(row, "mastered", json_mkbool(entry.mastered()));
            const int real = you.skill(sk, 10, true), now = you.skill(sk, 10, false);
            json_append_member(row, "change", json_mknumber(now > real ? 1 : now < real ? -1 : 0));
            json_append_element(rows, row);
        }
    json_append_member(menu, "skills", rows);
    return menu;
}

// A character is being played, on a level (not creation, the arena or the end).
static bool _playing()
{
    return you.save && crawl_state.need_save && you.on_current_level
           && !crawl_state.game_is_arena() && in_bounds(you.pos());
}

extern "C" {

EMSCRIPTEN_KEEPALIVE void ra_state(void)
{
    JsonWrapper state(json_mkobject());
    const bool command = crawl_state.waiting_for_command;
    json_append_member(state.node, "command", json_mkbool(command));
    if (command && _playing())
    {
        const int items = you.visible_igrd(you.pos());
        const int movable = items == NON_ITEM ? 0 : count_movable_items(items);
        json_append_member(state.node, "items", json_mknumber(movable));
        if (movable == 1)
        {
            int item = items;
            while (item != NON_ITEM && item_is_stationary(env.item[item]))
                item = env.item[item].link;
            if (item != NON_ITEM)
                json_append_member(state.node, "item",
                                   json_mkstring(env.item[item].name(DESC_PLAIN)));
        }
        json_append_member(state.node, "feature",
                           json_mkstring(dungeon_feature_name(env.grid(you.pos()))));
        json_append_member(state.node, "spells", json_mknumber(you.spell_no));
        json_append_member(state.node, "memorise", json_mkbool(player_has_available_spells()));
        json_append_member(state.node, "abilities", json_mkbool(!your_talents(false).empty()));
        json_append_member(state.node, "training",
                           json_mkbool(skills_being_trained() || !trainable_skills()));
    }
    // How many pages the pack's menus turn through (invent.cc InvMenu::cycle_page
    // passes over the empty ones).
    int pages = 0;
    for (int selector : { (int) OSEL_GEAR, (int) OBJ_POTIONS, (int) OBJ_SCROLLS,
                          (int) OSEL_EVOKABLE_ALL })
        if (any_items_of_type(selector))
            pages++;
    json_append_member(state.node, "pages", json_mknumber(pages));
    if (JsonNode *skills = _skill_menu())
        json_append_member(state.node, "skills", skills);
    ra_post_state(state.to_string().c_str());
}

// Returns 1 when the game was saved (it goes on; the save file is the same
// one its next save writes), 0 when this is not a moment it can be saved.
EMSCRIPTEN_KEEPALIVE int ra_save(void)
{
    if (!crawl_state.waiting_for_command || !_playing() || crawl_state.saving_game
        || crawl_state.seen_hups || Options.no_save || you.entering_level
        || crawl_state.disables[DIS_SAVE_CHECKPOINTS])
    {
        return 0;
    }
    try
    {
        {
            // What leaving the game saves besides the checkpoint, in the order
            // save_game() has it under __ANDROID__.
            unwind_bool saving(crawl_state.saving_game, true);
            clua.save_persist();
            if (crawl_state.unsaved_macros)
                macro_save();
            save_level(level_id::current());
        }
        save_game(false);
        return 1;
    }
    catch (...)
    {
        return 0;
    }
}

} // extern "C"
