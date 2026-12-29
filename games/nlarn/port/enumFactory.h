/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * Enumerations whose constants know their names, as NLarn's headers use them:
 *
 *     #define COLOUR_ENUM(CONSTANT) CONSTANT(RED,) CONSTANT(BLUE, = 5)
 *     DECLARE_ENUM(colour, COLOUR_ENUM)    in a header
 *     DEFINE_ENUM(colour, COLOUR_ENUM)     in one source file
 *
 * gives the type colour, colour_string(BLUE), which is "BLUE", and
 * colour_value("BLUE"), which is 5. A value without a constant has the name "",
 * and a name without one has the value 0: that is what the callers expect.
 *
 * Written for this port from how NLarn calls it. It takes the place of the
 * header of the same name in upstream's inc/external, which came with other
 * terms: the port's directory is searched first (scripts/sources.sh).
 */
#ifndef ROGUE_ARCHIVE_NLARN_ENUM_FACTORY_H
#define ROGUE_ARCHIVE_NLARN_ENUM_FACTORY_H

#include <string.h>

#define RA_ENUM_CONSTANT(name, value) name value,
#define RA_ENUM_NAMED(name, value) { name, #name },

#define DECLARE_ENUM(type, CONSTANTS)                                          \
    typedef enum type { CONSTANTS(RA_ENUM_CONSTANT) } type;                    \
    const char *type##_string(type value);                                     \
    type type##_value(const char *name);

#define DEFINE_ENUM(type, CONSTANTS)                                           \
    static const struct { type value; const char *name; } type##_names[] =     \
        { CONSTANTS(RA_ENUM_NAMED) };                                          \
    enum { type##_count = sizeof type##_names / sizeof *type##_names };        \
                                                                               \
    const char *type##_string(type value)                                      \
    {                                                                          \
        for (int i = 0; i < type##_count; i++)                                 \
            if (type##_names[i].value == value) return type##_names[i].name;   \
        return "";                                                             \
    }                                                                          \
                                                                               \
    type type##_value(const char *name)                                        \
    {                                                                          \
        for (int i = 0; i < type##_count; i++)                                 \
            if (strcmp(type##_names[i].name, name) == 0)                       \
                return type##_names[i].value;                                  \
        return (type)0;                                                        \
    }

#endif
