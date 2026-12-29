/* SPDX-License-Identifier: GPL-3.0-or-later
 *
 * NLarn prints where it was when it crashes. WebAssembly has no way to look at
 * its own stack; the browser reports it instead.
 */
#ifndef RA_NLARN_EXECINFO_H
#define RA_NLARN_EXECINFO_H

static inline int backtrace(void **buffer, int size)
{
    (void)buffer;
    (void)size;
    return 0;
}

static inline char **backtrace_symbols(void *const *buffer, int size)
{
    (void)buffer;
    (void)size;
    return 0;
}

static inline void backtrace_symbols_fd(void *const *buffer, int size, int fd)
{
    (void)buffer;
    (void)size;
    (void)fd;
}

#endif
