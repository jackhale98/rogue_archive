// SPDX-License-Identifier: GPL-2.0-or-later
//
// Upstream's felist.cpp, compiled here because only this file knows what an
// entry of a list is.
#include "ask.hpp"

#include "../../FeLib/Source/felist.cpp"

void ra::write_list(Json& j, const felist& list)
{
  bool selectable = list.Flags & SELECTABLE;
  j.flag("selectable", selectable).field("selected", long(list.Selected)).key("title").begin('[');
  for(const felistdescription* line : list.Description)
    j.begin('{').field("text", line->String.CStr()).key("color").color(line->Color).end('}');
  j.end(']').key("entries").begin('[');
  long number = 0;
  for(const felistentry* entry : list.Entry)
  {
    j.begin('{').field("text", entry->String.CStr()).key("color").color(entry->Color);
    if(entry->Marginal)
      j.field("indent", long(entry->Marginal));
    if(entry->ImageKey != NO_IMAGE)
      j.field("image", long(entry->ImageKey));
    if(!entry->Help.IsEmpty())
      j.field("help", entry->Help.CStr());
    if(selectable && entry->Selectable)
      j.field("pick", number++);
    j.end('}');
  }
  j.end(']');
  // Keys that this list understands beside its own.
  if(!list.AlternateKeyList.empty())
  {
    j.key("keys").begin('[');
    for(int key : list.AlternateKeyList)
      j.number(key);
    j.end(']');
  }
}

bool ra::pick_from_list(felist& list, int number)
{
  int selectables = 0;
  for(const felistentry* entry : list.Entry)
    selectables += entry->Selectable;
  if(!(list.Flags & SELECTABLE) || number < 0 || number >= selectables)
    return false;
  list.Selected = number;
  return true;
}
