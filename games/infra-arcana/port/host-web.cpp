// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The host in a browser's worker (adapter/worker.ts), and main(). The
// functions called here are JavaScript (host-web.js); waiting suspends the
// game (Emscripten's Asyncify) and leaves the worker free.
#include <cstring>

#include "host.hpp"

int ia_main(int argc, char** argv);

extern "C" {
void ra_js_present(
    const ra::Op* ops,
    int nr_ops,
    const int32_t* info,
    int nr_info,
    const char* ask,
    int ask_size);

// Waits at most this long (< 0: until there is one) and writes the event.
int ra_js_wait(int32_t* event, int timeout_ms);

void ra_js_sleep(int ms);
void ra_js_flush();
double ra_js_ticks();
uint32_t ra_js_seed();
}

namespace
{
int32_t s_event[3];
}

namespace ra::host
{
uint32_t ticks()
{
    return (uint32_t)ra_js_ticks();
}

void sleep(const uint32_t ms)
{
    ra_js_sleep((int)ms);
}

void present(const Frame& frame)
{
    const int32_t info[] = {
        frame.cols,
        frame.rows,
        frame.cell_w,
        frame.cell_h,
        frame.square_w,
        frame.square_h,
        frame.waiting ? 1 : 0,
        frame.wait_nr,
        frame.map_x,
        frame.map_y,
        frame.map_w,
        frame.map_h};

    ra_js_present(
        frame.ops,
        frame.nr_ops,
        info,
        (int)std::size(info),
        frame.ask ? frame.ask->data() : nullptr,
        frame.ask ? (int)frame.ask->size() : 0);
}

bool wait_event(Event& event, const int timeout_ms)
{
    if (ra_js_wait(s_event, timeout_ms) == 0) {
        return false;
    }

    event = {(EventType)s_event[0], s_event[1], s_event[2]};

    return true;
}

void flush_events()
{
    ra_js_flush();
}

uint32_t seed()
{
    return ra_js_seed();
}

}  // namespace ra::host

int main(int argc, char** argv)
{
    // To go on with a level in progress, the worker starts a new engine, and
    // while that waits here puts the memory of the old one in its place. What
    // returns from the wait is then the old one, where it was.
    if ((argc > 1) && (strcmp(argv[1], "--resume") == 0)) {
        ra_js_wait(s_event, -1);
        return 1;
    }

    return ia_main(argc, argv);
}
