// SPDX-License-Identifier: GPL-2.0-or-later
//
// Memory from operator new is zeroed. The game reads members before it has set
// them (valgrind: a new player's talents, fields of the database that a script
// leaves out, the danger of guards' equipment), so without this a game depends
// on what happened to be in memory, and some of it ends up in the saved games.
// Memory a program gets fresh from the system is zero as well, so this is what
// upstream's own builds see most of the time.
#include <cstdlib>
#include <new>

static void* zeroed(std::size_t size) {
  if (void* memory = std::calloc(1, size ? size : 1)) return memory;
  std::abort();
}

void* operator new(std::size_t size) { return zeroed(size); }
void* operator new[](std::size_t size) { return zeroed(size); }
void operator delete(void* memory) noexcept { std::free(memory); }
void operator delete[](void* memory) noexcept { std::free(memory); }
void operator delete(void* memory, std::size_t) noexcept { std::free(memory); }
void operator delete[](void* memory, std::size_t) noexcept { std::free(memory); }
