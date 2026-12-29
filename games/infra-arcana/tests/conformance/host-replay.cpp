// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The host of the conformance tests, in place of port/host-web.cpp: the same
// file is linked for Linux and for WebAssembly (run by Node). Events come from
// a script, the clock only moves when the game waits, and every screen the
// game shows is written out, so that two builds can be compared line by line.
//
//   ia-replay --seed 4242 --events script.txt    keys, commands (below)
//   ia-replay --seed 4242 --monkey 5000          that many random events
//   ia-replay --seed 4242 --bot-turns 5000       upstream's own bot
//
// Script lines: "key CODE [MODS]", "cmd NR", "pick INDEX KEY", "mark X Y",
// "type TEXT", "time MS", "stairs" (walks to the stairs, step by step, until
// the game asks what to do there; at most 400 events).
#include <cstdio>
#include <cstdlib>
#include <ctime>
#include <deque>
#include <fstream>
#include <random>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

#include "SDL.h"
#include "actor.hpp"
#include "array2.hpp"
#include "direction.hpp"
#include "game_commands.hpp"
#include "game_time.hpp"
#include "host.hpp"
#include "map.hpp"
#include "map_parsing.hpp"
#include "pathfind.hpp"
#include "random.hpp"
#include "state.hpp"
#include "terrain.hpp"

int ia_main(int argc, char** argv);

namespace
{
uint32_t s_seed = 1;
uint32_t s_ticks = 0;
uint32_t s_monkey_state = 1;
int s_nr_monkey_events = 0;
int s_nr_bot_turns = 0;
int s_bot_turn = 0;
int s_nr_sleeps = 0;

// What the game asks now.
std::string s_ask;

struct ScriptEvent
{
    ra::Event event;
    int time;
    int walk;
};

std::deque<ScriptEvent> s_script;

uint32_t hash(uint32_t h, const void* const data, const size_t size)
{
    const auto* const bytes = static_cast<const uint8_t*>(data);

    for (size_t i = 0; i < size; ++i) {
        h = (h ^ bytes[i]) * 16777619u;
    }

    return h;
}

[[noreturn]] void finish()
{
    printf("end ticks %u sleeps %d random %u\n", s_ticks, s_nr_sleeps, (uint32_t)rnd::g_rng());
    fflush(stdout);
    exit(0);
}

uint32_t monkey(const uint32_t n)
{
    s_monkey_state = (s_monkey_state * 1103515245u) + 12345u;

    return (s_monkey_state >> 8) % n;
}

// Mostly walking, with everything else a player might press now and then. Not
// the keys that leave the game.
ra::Event monkey_event()
{
    const uint32_t roll = monkey(100);

    if (roll < 60) {
        return {ra::EventType::cmd, (int)GameCmd::right + (int)monkey(16), 0};
    }

    if (roll < 75) {
        static const int keys[] = {SDLK_RETURN, SDLK_SPACE, SDLK_ESCAPE, SDLK_TAB, 'y', 'n'};

        return {ra::EventType::key, keys[monkey(std::size(keys))], 0};
    }

    if (roll < 85) {
        return {ra::EventType::pick, (int)monkey(20), SDLK_RETURN};
    }

    if (roll < 90) {
        return {ra::EventType::mark, (int)monkey(60), (int)monkey(40)};
    }

    const int first = (int)GameCmd::wait;
    const int last = (int)GameCmd::options;

    return {ra::EventType::cmd, first + (int)monkey((uint32_t)(last - first)), 0};
}

void read_script(const char* const path)
{
    std::ifstream file(path);
    std::string line;

    while (std::getline(file, line)) {
        std::istringstream in(line);
        std::string what;
        ScriptEvent e = {};

        in >> what;

        if (what == "key") {
            e.event.type = ra::EventType::key;
            in >> e.event.a >> e.event.b;
        }
        else if (what == "cmd") {
            e.event.type = ra::EventType::cmd;
            in >> e.event.a;
        }
        else if (what == "pick") {
            e.event.type = ra::EventType::pick;
            in >> e.event.a >> e.event.b;
        }
        else if (what == "mark") {
            e.event.type = ra::EventType::mark;
            in >> e.event.a >> e.event.b;
        }
        else if (what == "time") {
            in >> e.time;
        }
        else if (what == "stairs") {
            e.walk = 400;
        }
        else if (what == "type") {
            in.get();
            for (int c = in.get(); c != EOF; c = in.get()) {
                s_script.push_back({{ra::EventType::key, c, 0}, 0});
            }
            continue;
        }
        else {
            continue;
        }

        s_script.push_back(e);
    }
}

// The next step to the stairs, whether the character knows the way or not.
// False at the stairs' own question, and when the game is over.
bool step_to_stairs(ra::Event& event)
{
    if (!states::contains_state(StateId::game)) {
        return false;
    }

    if (states::current_state()->id() == StateId::popup) {
        if (s_ask.find("escend") != std::string::npos) {
            return false;
        }

        event = {ra::EventType::key, SDLK_SPACE, 0};

        return true;
    }

    if (s_ask.find("\"query\":\"yes-no\"") != std::string::npos) {
        event = {ra::EventType::key, 'y', 0};

        return true;
    }

    if (s_ask.find("\"query\"") != std::string::npos) {
        event = {ra::EventType::key, SDLK_SPACE, 0};

        return true;
    }

    const P origin = map::g_player->m_pos;

    Array2<bool> blocked(map::dims());

    map_parsers::BlocksActor(*map::g_player, ParseActors::no).run(blocked, blocked.rect());

    P stairs(-1, -1);

    for (int x = 0; x < map::w(); ++x) {
        for (int y = 0; y < map::h(); ++y) {
            const terrain::Id id = map::g_terrain.at(x, y)->id();

            if (id == terrain::Id::stairs) {
                stairs = {x, y};
            }

            if ((id == terrain::Id::stairs) || (id == terrain::Id::door)) {
                blocked.at(x, y) = false;
            }
        }
    }

    const std::vector<P> path =
        (stairs.x >= 0) ? pathfind(origin, stairs, blocked) : std::vector<P>();

    if (path.empty()) {
        event = {ra::EventType::cmd, (int)GameCmd::wait, 0};

        return true;
    }

    static const std::pair<Dir, GameCmd> cmds[] = {
        {Dir::right, GameCmd::right},
        {Dir::down, GameCmd::down},
        {Dir::left, GameCmd::left},
        {Dir::up, GameCmd::up},
        {Dir::up_right, GameCmd::up_right},
        {Dir::down_right, GameCmd::down_right},
        {Dir::down_left, GameCmd::down_left},
        {Dir::up_left, GameCmd::up_left}};

    for (const auto& cmd : cmds) {
        if (dir_utils::offset(cmd.first) == (path.back() - origin)) {
            event = {ra::EventType::cmd, (int)cmd.second, 0};
        }
    }

    return true;
}

}  // namespace

// The date, which a save holds: the same in both builds, whenever they run.
extern "C" time_t time(time_t* const out)
{
    const time_t now = (time_t)1767225600 + (time_t)(s_ticks / 1000);

    if (out) {
        *out = now;
    }

    return now;
}

namespace ra::host
{
uint32_t ticks()
{
    return s_ticks;
}

void sleep(const uint32_t ms)
{
    s_ticks += ms;
    ++s_nr_sleeps;
}

void present(const Frame& frame)
{
    if (frame.ask) {
        s_ask = *frame.ask;
    }

    const uint32_t h = hash(2166136261u, frame.ops, sizeof(Op) * (size_t)frame.nr_ops);

    printf(
        "%s %d ops %d %08x %s\n",
        frame.waiting ? "wait" : "show",
        frame.wait_nr,
        frame.nr_ops,
        h,
        frame.ask ? frame.ask->c_str() : "");
}

bool wait_event(Event& event, const int timeout_ms)
{
    if (s_nr_monkey_events > 0) {
        --s_nr_monkey_events;

        if (monkey(10) == 0) {
            s_ticks += 200;
            return false;
        }

        event = monkey_event();

        return true;
    }

    if (s_script.empty()) {
        finish();
    }

    ScriptEvent& next = s_script.front();

    if (next.walk > 0) {
        --next.walk;

        if (step_to_stairs(event)) {
            return true;
        }

        next.walk = 0;
    }

    const ScriptEvent e = next;

    s_script.pop_front();

    if (e.event.type == ra::EventType::none && e.time == 0) {
        return wait_event(event, timeout_ms);
    }

    if (e.time > 0) {
        s_ticks += (uint32_t)e.time;
        return false;
    }

    event = e.event;

    return true;
}

void flush_events()
{
    // Events are given when the game waits, so none is ever thrown away.
}

uint32_t seed()
{
    return s_seed;
}

}  // namespace ra::host

// Upstream's bot plays without waiting for anything, so the test counts here.
void real_bot_act() asm("__real__ZN3bot3actEv");
void wrap_bot_act() asm("__wrap__ZN3bot3actEv");

void wrap_bot_act()
{
    if (s_bot_turn >= s_nr_bot_turns) {
        finish();
    }

    ++s_bot_turn;

    real_bot_act();

    std::mt19937 next = rnd::g_rng;

    printf(
        "bot %d depth %d turn %d actors %d at %d,%d hp %d random %08x\n",
        s_bot_turn,
        map::g_dlvl,
        game_time::turn_nr(),
        (int)game_time::g_actors.size(),
        map::g_player->m_pos.x,
        map::g_player->m_pos.y,
        map::g_player->m_hp,
        (uint32_t)next());
}

int main(int argc, char** argv)
{
    char* game_args[2] = {argv[0], nullptr};
    int nr_game_args = 1;

    static char bot_arg[] = "--bot";

    for (int i = 1; (i + 1) < argc; i += 2) {
        const std::string arg = argv[i];
        const char* const value = argv[i + 1];

        if (arg == "--seed") {
            s_seed = (uint32_t)strtoul(value, nullptr, 10);
            s_monkey_state = s_seed * 7919u + 1u;
        }
        else if (arg == "--events") {
            read_script(value);
        }
        else if (arg == "--monkey") {
            s_nr_monkey_events = atoi(value);
        }
        else if (arg == "--bot-turns") {
            s_nr_bot_turns = atoi(value);
            game_args[1] = bot_arg;
            nr_game_args = 2;

            // The main menu and the first background are picked by hand.
            for (const int key : {(int)'n', (int)SDLK_RETURN}) {
                s_script.push_back({{ra::EventType::key, key, 0}, 0});
            }
        }
    }

    ia_main(nr_game_args, game_args);

    finish();
}
