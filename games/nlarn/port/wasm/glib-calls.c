/* SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Ten functions of GLib call a function of the game with an argument more than
 * it takes ("compare these two" as "compare these two, with this data"). That
 * works on every machine GLib is made for, but WebAssembly checks a call and
 * stops the program. These stand in front of them (scripts/glib.sh, --wrap), so
 * that GLib itself stays as it is published.
 */
#include <glib.h>

static int compare(gconstpointer a, gconstpointer b, gpointer with)
{
    return (*(GCompareFunc *)with)(a, b);
}

void __wrap_g_array_sort(GArray *array, GCompareFunc by)
{
    g_array_sort_with_data(array, compare, &by);
}

void __wrap_g_ptr_array_sort(GPtrArray *array, GCompareFunc by)
{
    g_ptr_array_sort_with_data(array, compare, &by);
}

GList *__wrap_g_list_sort(GList *list, GCompareFunc by)
{
    return g_list_sort_with_data(list, compare, &by);
}

GList *__wrap_g_list_insert_sorted(GList *list, gpointer data, GCompareFunc by)
{
    return g_list_insert_sorted_with_data(list, data, compare, &by);
}

GSList *__wrap_g_slist_sort(GSList *list, GCompareFunc by)
{
    return g_slist_sort_with_data(list, compare, &by);
}

GSList *__wrap_g_slist_insert_sorted(GSList *list, gpointer data, GCompareFunc by)
{
    return g_slist_insert_sorted_with_data(list, data, compare, &by);
}

void __wrap_g_list_free_full(GList *list, GDestroyNotify forget)
{
    for (GList *each = list; each; each = each->next)
        forget(each->data);
    g_list_free(list);
}

void __wrap_g_slist_free_full(GSList *list, GDestroyNotify forget)
{
    for (GSList *each = list; each; each = each->next)
        forget(each->data);
    g_slist_free(list);
}

void __wrap_g_queue_clear_full(GQueue *queue, GDestroyNotify forget)
{
    if (forget)
        for (GList *each = queue->head; each; each = each->next)
            forget(each->data);
    g_queue_clear(queue);
}

void __wrap_g_queue_free_full(GQueue *queue, GDestroyNotify forget)
{
    __wrap_g_queue_clear_full(queue, forget);
    g_queue_free(queue);
}
