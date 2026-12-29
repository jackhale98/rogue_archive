/* SPDX-License-Identifier: GPL-3.0-or-later
 *
 * NLarn jumps out of a game that is over, back to its main menu. Here a game is
 * one run of the program, as the page has a start screen of its own, so the
 * program ends there. That also spares the engine what longjmp costs in
 * WebAssembly. Found before the system's through the include path.
 */
#ifndef RA_NLARN_SETJMP_H
#define RA_NLARN_SETJMP_H

typedef int jmp_buf[1];

/* ask.c */
void ra_game_over(void) __attribute__((noreturn));

#define setjmp(buffer) ((void)(buffer), 0)
#define longjmp(buffer, value) ((void)(buffer), (void)(value), ra_game_over())

#endif
