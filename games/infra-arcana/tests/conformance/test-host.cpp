// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What upstream's tests take from outside: SDL's clock, which stubs.cpp leaves
// to SDL, the time, which they take their random numbers from, and memory.
#include <cstdlib>
#include <ctime>
#include <new>

#include "SDL.h"

Uint32 SDL_GetTicks()
{
    return 0;
}

// The time starts at the same moment in every run (IA_TEST_TIME gives another),
// so that every run is the same. It is a second later each time it is asked
// for: some tests start over until the numbers are what they need, and must get
// others each time.
extern "C" time_t time(time_t* const out)
{
    static time_t s_calls = 0;

    const char* const given = getenv("IA_TEST_TIME");

    const time_t now = (given ? (time_t)atoll(given) : (time_t)1767225600) + s_calls++;

    if (out) {
        *out = now;
    }

    return now;
}

// "Mind leech sting has no effect if the leech is killed by thorns when
// attacking" asks the leech whether it is alive after the game has deleted it
// (test/test_cases/src/test_attack.cpp). What it reads there is chance, in a
// native build as in WebAssembly. Memory is given back a little later here, so
// that the test reads what the game left.
static constexpr size_t s_nr_kept = 1024;

static void* s_kept[s_nr_kept] = {};

static void free_later(void* const memory)
{
    static size_t s_next = 0;

    if (!memory) {
        return;
    }

    std::free(s_kept[s_next]);

    s_kept[s_next] = memory;

    s_next = (s_next + 1) % s_nr_kept;
}

void operator delete(void* const memory) noexcept
{
    free_later(memory);
}

void operator delete(void* const memory, size_t) noexcept
{
    free_later(memory);
}

void* operator new(const size_t size)
{
    void* const memory = std::malloc(size ? size : 1);

    if (!memory) {
        std::abort();
    }

    return memory;
}
