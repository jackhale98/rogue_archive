// SPDX-License-Identifier: GPL-2.0-or-later
//
// Upstream's charset.cpp (char.cpp and what goes with it), compiled here
// because only this file knows the names of a character's states. The rest is
// what character::DrawPanel and DrawStats print beside the map.
#include "ask.hpp"

#include "../../Main/Source/charset.cpp"

namespace
{

void write_attribute(ra::Json& j, const character& who, const char* name, int which)
{
  j.begin('{').field("name", name).field("value", who.GetAttribute(which));
  if(who.GetAttribute(which) != who.GetAttribute(which, false))
    j.field("base", who.GetAttribute(which, false));
  j.key("color").color(game::GetAttributeColor(which)).end('}');
}

void write_note(ra::Json& j, const char* text, int color)
{
  j.begin('{').field("text", text).key("color").color(color).end('}');
}

}

void ra::write_status(Json& j)
{
  const character& who = *game::GetPlayer();
  // GetPanelName without the place; upstream leaves it empty in the wilderness.
  festring title;
  title << game::GetVerbalPlayerAlignment() << ' ';
  who.id::AddName(title, UNARTICLED);
  j.field("name", who.GetAssignedName().CStr()).field("title", title.CStr());
  j.field("hp", who.GetHP()).field("maxHp", who.GetMaxHP()).flag("bad", who.IsInBadCondition());
  if(ivanconfig::UseDescriptiveHP())
    j.field("condition", who.GetHitPointDescription().CapitalizeCopy().CStr());

  j.key("attributes").begin('[');
  if(who.IsHumanoid())
  {
    write_attribute(j, who, "AStr", ARM_STRENGTH);
    write_attribute(j, who, "LStr", LEG_STRENGTH);
    write_attribute(j, who, "Dex", DEXTERITY);
  }
  else
    write_attribute(j, who, "Str", ARM_STRENGTH);
  write_attribute(j, who, "Agi", AGILITY);
  write_attribute(j, who, "End", ENDURANCE);
  write_attribute(j, who, "Per", PERCEPTION);
  write_attribute(j, who, "Int", INTELLIGENCE);
  write_attribute(j, who, "Wis", WISDOM);
  write_attribute(j, who, "Will", WILL_POWER);
  write_attribute(j, who, "Cha", CHARISMA);
  write_attribute(j, who, "Mana", MANA);
  j.end(']');
  j.field("height", who.GetSize()).field("weight", long(who.GetTotalCharacterWeight()));
  j.field("gold", who.GetMoney());

  j.field("place", game::IsInWilderness() ? "Wilderness"
    : game::GetCurrentDungeon()->GetShortLevelDescription(game::GetCurrentLevelIndex()).CapitalizeCopy().CStr());
  ivantime time;
  game::GetTime(time);
  j.field("day", time.Day).field("hour", time.Hour).field("minute", time.Min).field("turn", long(game::GetTurn()));

  // The body: limbs are hit, lost and healed one by one.
  j.key("body").begin('[');
  for(int c = 0; c < who.GetBodyParts(); ++c)
  {
    const bodypart* part = who.GetBodyPart(c);
    j.begin('{').field("name", who.GetBodyPartName(c).CStr());
    if(part)
      j.field("hp", part->GetHP()).field("maxHp", part->GetMaxHP()).flag("usable", part->IsUsable());
    j.flag("vital", who.BodyPartIsVital(c));
    j.end('}');
  }
  j.end(']');

  // The lines under the panel, in its colours.
  j.key("notes").begin('[');
  if(who.GetAction())
    write_note(j, festring(who.GetAction()->GetDescription()).CapitalizeCopy().CStr(), WHITE);
  for(int c = 0; c < STATES; ++c)
    if(!(StateData[c].Flags & SECRET) && who.StateIsActivated(1 << c)
       && (1 << c != HASTE || !who.StateIsActivated(SLOW))
       && (1 << c != SLOW || !who.StateIsActivated(HASTE)))
      write_note(j, StateData[c].Description,
                 (1 << c) & who.EquipmentState || who.TemporaryStateCounter[c] >= PERMANENT ? BLUE : WHITE);
  static cchar* const Hunger[] = { "Starving!", "Very hungry", "Hungry", "", "Satiated", "Bloated", "Overfed!" };
  static const int HungerColors[] = { RED, RED, YELLOW, 0, WHITE, WHITE, YELLOW };
  if(who.GetHungerState() != NOT_HUNGRY)
    write_note(j, Hunger[who.GetHungerState()], HungerColors[who.GetHungerState()]);
  static cchar* const Burden[] = { "Overload!", "Stressed", "Burdened" };
  static const int BurdenColors[] = { RED, RED, YELLOW };
  if(who.GetBurdenState() != UNBURDENED)
    write_note(j, Burden[who.GetBurdenState()], BurdenColors[who.GetBurdenState()]);
  if(who.GetTirednessState() != UNTIRED)
    write_note(j, who.GetTirednessState() == FAINTING ? "Fainting!" : "Exhausted",
               who.GetTirednessState() == FAINTING ? RED : YELLOW);
  if(game::IsInWilderness() && game::PlayerHasBoat() && who.IsSwimming())
    write_note(j, "On Ship", WHITE);
  if(game::PlayerIsRunning())
    write_note(j, (festring(who.GetRunDescriptionLine(0)) + " " + who.GetRunDescriptionLine(1)).String.CStr(), WHITE);
  j.end(']');
  j.flag("running", game::PlayerIsRunning());
}
