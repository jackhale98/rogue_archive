// SPDX-License-Identifier: GPL-2.0-or-later
//
// For the native reference build only. The game places the sites of the world,
// and lays out a few item lists, with std::random_shuffle. LLVM's draws
// ptrdiff_t numbers, so that a 64-bit program shuffles differently from a
// 32-bit one (WebAssembly's pointers have 32 bits). This is the same shuffle
// with 32-bit numbers, so that the two builds can be compared.
#pragma once
#include <algorithm>
#include <random>

namespace std {
template <class Iterator>
void ra_random_shuffle(Iterator first, Iterator last) {
  int d = static_cast<int>(last - first);
  if (d <= 1) return;
  uniform_int_distribution<int> uid;
  __rs_default g = __rs_get();
  for (--last, --d; first < last; ++first, --d) {
    int i = uid(g, uniform_int_distribution<int>::param_type(0, d));
    if (i != 0) swap(*first, *(first + i));
  }
}
} // namespace std
#define random_shuffle ra_random_shuffle
