// SPDX-License-Identifier: GPL-2.0-or-later
//
// What lies around the character, for the buttons under the map: what is on the
// character's square, who and what is next to it, which enemies are in view,
// and what kinds of things are carried. Only what the game shows the player as
// well: by looking (l), in the inventory, on the panel, in the list of gods
// (p) and in its warnings. States the game keeps secret (leprosy, worms) are
// not here; the player hears of them in the messages alone.
#include "ask.hpp"

#include <algorithm>
#include <cstring>
#include <vector>

#include "char.h"
#include "error.h"
#include "game.h"
#include "god.h"
#include "human.h"
#include "iconf.h"
#include "level.h"
#include "lsquare.h"
#include "lterras.h"
#include "miscitem.h"
#include "proto.h"
#include "rooms.h"
#include "stack.h"
#include "team.h"
#include "worldmap.h"
#include "wsquare.h"
#include "wterras.h"

struct swapweaponcfg;
// Globals of cmdswapweap.cpp and command.cpp without a header.
extern std::vector<swapweaponcfg> vSWCfg;
extern v2 v2RouteTarget;
extern level* LevelRouteGoOn;

namespace
{

const int MOST_NAMES = 8;

struct Foe { const character* who; int distance; v2 pos; };

// The nearest of the squares it stands on.
Foe seen(const character& me, const character* who)
{
  Foe foe = { who, 1 << 20, v2(0, 0) };
  v2 from = me.GetPos();
  for(int c = 0; c < who->GetSquaresUnder(); ++c)
  {
    v2 at = who->GetPos(c);
    int distance = Max(abs(at.X - from.X), abs(at.Y - from.Y));
    if(distance < foe.distance)
      foe.distance = distance, foe.pos = at;
  }
  return foe;
}

bool visible(const character* who)
{
  return who && who->IsEnabled() && !who->IsPlayer() && who->GetSquareUnderSafely() && who->CanBeSeenByPlayer();
}

void write_who(ra::Json& j, const character& me, const Foe& foe)
{
  j.begin('{').field("name", foe.who->GetName(DEFINITE).CStr()).field("distance", foe.distance);
  j.key("at").begin('[').number(foe.pos.X).number(foe.pos.Y).end(']');
  // As the game's own Look: how hurt it is takes some wisdom to see. (Of the
  // undead it says "dead", however well they are.)
  if(me.GetAttribute(WISDOM) > 11 && !foe.who->IsUndead())
    j.field("health", foe.who->GetHitPointDescription().CStr());
  j.end('}');
}

// What is on the character's own square.
void write_here(ra::Json& j, const character& me)
{
  j.key("here").begin('{');
  if(game::IsInWilderness())
  {
    const wsquare* square = static_cast<const wsquare*>(me.GetSquareUnder());
    if(const owterrain* place = square->GetOWTerrain())
      j.field("place", place->GetName(UNARTICLED).CStr());
    j.end('}');
    return;
  }
  lsquare* square = me.GetLSquareUnder();
  const stack* stack = square->GetStack();
  int count = stack->GetVisibleItems(&me);
  if(count)
  {
    j.field("items", count);
    // One thing has a name of its own; of several the first is not special.
    itemvectorvector piles;
    stack->Pile(piles, &me, CENTER);
    if(piles.size() == 1)
      j.field("item", piles[0][0]->GetName(piles[0].size() > 1 ? PLURAL : INDEFINITE).CStr());
    j.flag("edible", stack->SortedItems(&me, &item::IsEatable));
  }
  room* room = square->GetRoom();
  if(room && dynamic_cast<shop*>(room) && room->MasterIsActive())
    j.flag("shop", true);
  if(olterrain* terrain = square->GetOLTerrain())
  {
    j.field("terrain", terrain->GetName(UNARTICLED).CStr());
    if(terrain->IsUpLink())
      j.flag("up", true);
    if(terrain->IsDownLink())
      j.flag("down", true);
    if(terrain->AcceptsOffers())
      j.flag("altar", true);
    if(terrain->IsFountainWithWater())
      j.flag("fountain", true);
    if(dynamic_cast<throne*>(terrain))
      j.flag("throne", true);
    // A bed, a couch: resting is better there.
    if(terrain->GetRestModifier() > 1)
      j.flag("bed", true);
  }
  j.end('}');
}

// What is next to the character.
void write_near(ra::Json& j, const character& me)
{
  int open = 0, shut = 0, chest = 0;
  bool water = false;
  std::vector<Foe> talkers;
  for(int d = 0; d < 9; ++d)
  {
    lsquare* square = d < 8 ? me.GetNaturalNeighbourLSquare(d) : me.GetLSquareUnder();
    if(!square)
      continue;
    if(const olterrain* terrain = square->GetOLTerrain())
    {
      if(dynamic_cast<const olterraincontainer*>(terrain))
        ++chest;
      else if(d < 8 && terrain->CanBeOpened())
        ++shut;
      else if(d < 8 && terrain->IsOpen())
        ++open;
    }
    if(square->IsDipDestination())
      water = true;
    const character* who = d < 8 ? square->GetCharacter() : 0;
    if(visible(who) && who->GetRelation(&me) != HOSTILE
       && std::none_of(talkers.begin(), talkers.end(), [who](const Foe& f) { return f.who == who; }))
      talkers.push_back(seen(me, who));
  }
  j.key("near").begin('{');
  if(shut) j.field("shut", shut);
  if(open) j.field("open", open);
  if(chest) j.field("chest", chest);
  if(water) j.flag("water", true);
  if(!talkers.empty())
  {
    j.key("people").begin('[');
    for(const Foe& who : talkers)
    {
      j.begin('{').field("name", who.who->GetName(DEFINITE).CStr());
      j.flag("team", who.who->GetTeam() == me.GetTeam()).end('}');
    }
    j.end(']');
  }
  j.end('}');
}

// Kinds of things carried, worn or wielded.
void write_carried(ra::Json& j, const character& me)
{
  static const struct { const char* name; sorter fits; bool worn; } KINDS[] =
  {
    { "eat", &item::IsEatable, false }, { "drink", &item::IsDrinkable, false },
    { "read", &item::IsReadable, false }, { "zap", &item::IsZappable, true },
    { "apply", &item::IsAppliable, true },
  };
  j.key("carried").begin('{');
  j.field("items", me.GetStack()->GetItems());
  for(const auto& kind : KINDS)
    if(kind.worn ? me.PossessesItem(kind.fits) : me.GetStack()->SortedItems(&me, kind.fits))
      j.flag(kind.name, true);
  // Ways out of a fight that goes badly, by the names they bear in the inventory.
  bool weapon = false, burning = false;
  std::vector<std::pair<const item*, const char*>> ways;
  itemvector all;
  me.GetStack()->FillItemVector(all);
  for(int c = 0; c < me.GetEquipments(); ++c)
    if(item* worn = me.GetEquipment(c))
      all.push_back(worn), burning |= worn->IsBurning();
  for(size_t i = 0; i < all.size(); ++i)
  {
    const item* thing = all[i];
    const wand* stick = dynamic_cast<const wand*>(thing);
    if(dynamic_cast<const scrollofteleportation*>(thing) && me.CanRead())
      ways.push_back({ thing, "read" });
    else if(stick && stick->GetConfig() == WAND_OF_TELEPORTATION)
      ways.push_back({ thing, "zap" });
    else if(dynamic_cast<const horn*>(thing) && thing->GetConfig() == FEAR)
      ways.push_back({ thing, "apply" });
    if(int(i) < me.GetStack()->GetItems())
    {
      weapon |= thing->IsWeapon(&me);
      burning |= bool(thing->IsBurning());
    }
  }
  if(weapon) j.flag("weapon", true);
  if(burning) j.flag("burning", true);
  if(!ways.empty())
  {
    j.key("escape").begin('[');
    for(size_t i = 0; i < ways.size() && i < size_t(MOST_NAMES); ++i)
      j.begin('{').field("how", ways[i].second).field("name", ways[i].first->GetName(UNARTICLED).CStr()).end('}');
    j.end(']');
  }
  j.end('}');
}

// The gods the character knows, with what the player was told of each: how long
// ago the last prayer was, and in what mood the god was then (the list of the
// command `p` and the game's page about the gods).
void write_gods(ra::Json& j)
{
  // god::PrintRelation's words, from the best mood to the worst.
  static const struct { const char* words; int mood; } MOODS[] =
  {
    { "as a Champion", 4 }, { "extremely pleased", 3 }, { "very pleased", 2 }, { " pleased", 1 },
    { "content", 0 }, { "very angry", -2 }, { "extremely angry", -3 }, { " angry", -1 },
    { "more than any other mortal", -4 },
  };
  j.key("gods").begin('[');
  for(int c = 1; c <= GODS; ++c)
  {
    const god* who = game::GetGod(c);
    if(!who || !who->IsKnown())
      continue;
    j.begin('{').field("name", who->GetName());
    if(who->LastPray >= 0)
      j.field("prayed", long(who->LastPray) * 60 / 2000); // minutes ago, as god::GetCompleteDescription counts
    const char* words = who->GetLastKnownRelation();
    if(ivanconfig::IsShowGodInfo())
      for(const auto& mood : MOODS)
        if(std::strstr(words, mood.words))
        {
          j.field("mood", mood.mood);
          break;
        }
    j.end('}');
  }
  j.end(']');
}

// Whether exploring (`g`, `x`) would find a way: the search of autoexplore::Handle
// (actions.cpp), which goes over squares that were seen to one that was not.
// The first village is known from the start, so there it never does.
bool unexplored(const character& me)
{
  const level* where = me.GetLevel();
  const int width = where->GetXSize();
  std::vector<char> visited(size_t(width) * where->GetYSize());
  std::vector<v2> queue;
  auto visit = [&](v2 from)
  {
    for(int d = 0; d < 8; ++d)
    {
      v2 to = from + game::GetMoveVector(d);
      if(!where->IsValidPos(to) || visited[to.Y * width + to.X])
        continue;
      visited[to.Y * width + to.X] = 1;
      queue.push_back(to);
    }
  };
  visit(me.GetPos());
  for(size_t i = 0; i < queue.size(); ++i)
  {
    v2 at = queue[i];
    const lsquare* square = where->GetLSquare(at);
    if(!square->HasBeenSeen())
      return true;
    if(me.CanTheoreticallyMoveOn(square))
      visit(at);
  }
  return false;
}

}

void ra::write_scene(Json& j)
{
  const character& me = *game::GetPlayer();
  bool outside = game::IsInWilderness();
  write_here(j, me);
  if(!outside)
    write_near(j, me);

  std::vector<Foe> foes;
  int team = 0;
  bool danger = false;
  if(!outside)
    for(int t = 0; t < game::GetTeams(); ++t)
      for(const character* who : game::GetTeam(t)->GetMember())
        if(visible(who))
        {
          if(who->GetTeam() == me.GetTeam())
            ++team;
          else if(who->GetRelation(&me) == HOSTILE)
          {
            foes.push_back(seen(me, who));
            // "You sense danger!" was said when it came into view.
            danger |= ivanconfig::GetWarnAboutDanger() && (who->WarnFlags & WARNED);
          }
        }
  std::stable_sort(foes.begin(), foes.end(), [](const Foe& a, const Foe& b)
  {
    return a.distance != b.distance ? a.distance < b.distance
      : a.pos.Y != b.pos.Y ? a.pos.Y < b.pos.Y : a.pos.X < b.pos.X;
  });
  j.key("foes").begin('[');
  for(size_t i = 0; i < foes.size() && i < size_t(MOST_NAMES); ++i)
    write_who(j, me, foes[i]);
  j.end(']');
  if(danger)
    j.flag("danger", true);
  if(team)
    j.field("team", team);

  write_carried(j, me);
  write_gods(j);
  if(me.IsBurning())
    j.flag("burning", true);
  if(me.StateIsActivated(PANIC))
    j.flag("panicked", true);
  j.field("hunger", me.GetHungerState() - NOT_HUNGRY).field("load", UNBURDENED - me.GetBurdenState());
  j.field("tired", UNTIRED - me.GetTirednessState());
  if(!vSWCfg.empty()) // weapons chosen for the command `x`
    j.flag("pairs", true);

  // Where the game's own walk can go: stairs seen on this level, and the place
  // it was on its way to.
  j.key("ways").begin('{');
  if(!outside)
  {
    if(!game::ListFeaturesOnLevel(me.GetPos(), '>').empty())
      j.flag("down", true);
    if(!game::ListFeaturesOnLevel(me.GetPos(), '<').empty())
      j.flag("up", true);
    if(LevelRouteGoOn == me.GetLevel() && !v2RouteTarget.Is0() && v2RouteTarget != me.GetPos())
      j.flag("on", true);
    if(unexplored(me))
      j.flag("unknown", true);
  }
  j.end('}');
}
