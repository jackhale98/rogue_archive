// SPDX-License-Identifier: CC-BY-SA-3.0
//
// What Rogue Archive's two port files share (rogue-archive-web.cpp: the
// game's state and screen; rogue-archive-ui.cpp: what it asks the player).
#pragma once

#include <string>

class input_context;
class main_menu;

/** Appends text as a JSON string. */
void ra_json_string( std::string &out, const std::string &text );

/** The keybinding context the game waits in, or nullptr. */
const input_context *ra_waiting_context();

/** The main menu while it is up, or nullptr. */
main_menu *ra_main_menu();

/** In a game (not at the main menu). */
bool ra_in_game();

/** Ends the game's wait for input, so that it looks for an answer or a request to save. */
void ra_wake();

/** Whether the player's answer waits to be read. */
bool ra_has_answer();

/**
 * The player's next answer for this context: the action handle_input returns
 * (nullptr: none), with the key event that goes with it in place.
 */
const std::string *ra_take_answer( input_context &ctxt );
