// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Included before every file of the native test build. The game goes through
// its monsters in the order of a hash table (actor::g_data) when it chooses
// which to place, and libc++ hashes a string with another function where size_t
// has 64 bits: a seed would give other monsters. This is the 32-bit function,
// as in WebAssembly, so that the two builds can be compared.
#ifndef ROGUE_ARCHIVE_HASH32_HPP
#define ROGUE_ARCHIVE_HASH32_HPP

#include <cstdint>
#include <cstring>
#include <functional>
#include <string>

template <>
struct std::hash<std::string>
{
    size_t operator()(const std::string& str) const noexcept
    {
        // MurmurHash2
        const uint32_t m = 0x5bd1e995;

        const char* data = str.data();

        uint32_t len = (uint32_t)str.size();

        uint32_t h = len;

        for (; len >= 4; data += 4, len -= 4) {
            uint32_t k = 0;

            memcpy(&k, data, 4);

            k *= m;
            k ^= k >> 24;
            k *= m;
            h *= m;
            h ^= k;
        }

        uint32_t tail = 0;

        memcpy(&tail, data, len);

        if (len > 0) {
            h ^= tail;
            h *= m;
        }

        h ^= h >> 13;
        h *= m;
        h ^= h >> 15;

        return h;
    }
};

#endif  // ROGUE_ARCHIVE_HASH32_HPP
