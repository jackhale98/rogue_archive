{ SPDX-License-Identifier: GPL-2.0-only }
{ What the page asks DRL's engine directly, for both displays: where the
  engine is (its session, its layers and what is in them, the player's
  situation), and the few things a screen and a keyboard cannot do well:
  saving from any screen, keeping a save when the page goes away, and
  answering one of DRL's menus by the entry instead of by moving a cursor.

  Added to the program with -dRAHOST (patches/drl/0001: drl.pas names this
  unit then, and sets its Application); DRL's other sources do not know it.
  Everything here is read through DRL's classes (the views' fields are
  protected: the Peek classes below open them), and written only through
  what DRL's own menus call.

  The page calls these while DRL sleeps (Asyncify), between two of its
  frames; none of them waits. ra_drl_state returns JSON in ASCII: text keeps
  Valkyrie's colour tags, a brace, a letter, the text and the closing brace,
  which adapter/engine.ts turns into runs. }
unit rahost;

{$mode objfpc}{$H+}

interface

uses drlapplication;

var
  { DRL's own, which its program declares when this unit is not in it: set
    from the program's first line to its last. }
  Application: TDRLApplication = nil;

{ The engine's state as JSON (adapter/engine.ts has its type). The text is
  the unit's: valid until the next call. }
function ra_drl_state: PAnsiChar; cdecl; public name 'ra_drl_state';

const
  LEAVE_DONE     = 0; { DRL saves and goes back to its main menu }
  LEAVE_NO_GAME  = 1; { no game in progress: nothing to save }
  LEAVE_TRAIT    = 2; { a level was gained: its trait must be chosen first }
  LEAVE_QUESTION = 3; { a question DRL insists on must be answered first }
  LEAVE_BUSY     = 4; { an action is under way: ask again shortly }
  LEAVE_OVER     = 5; { the game has ended: nothing left to save }

{ DRL's own Save & Quit, from whatever screen is up. }
function ra_drl_leave: LongInt; cdecl; public name 'ra_drl_leave';

{ Writes DRL's save and goes on with the game (patches/drl): the same file
  Save & Quit would write now. aAway: nobody is looking, so a [more] prompt
  may go unread (its messages are in DRL's history). Returns the LEAVE_
  codes. }
function ra_drl_keep(aAway: LongInt): LongInt; cdecl; public name 'ra_drl_keep';

{ Uses the first item of this id in the backpack (a pack), as choosing it in
  DRL's inventory does. Returns 0 when it is not between turns, or there is none. }
function ra_drl_use(aID: PAnsiChar): LongInt; cdecl; public name 'ra_drl_use';

{ An answer to the window on top: selects entry aIndex of the window aWindow
  (nothing if aIndex < 0) and gives DRL's interface the event aEvent (a
  VTIG_IE_ or TIG_EV_ number, a UI binding), with Shift if aShift. The next
  frame acts on it as on the key. }
procedure ra_drl_act(aWindow: PAnsiChar; aIndex, aEvent, aShift: LongInt); cdecl; public name 'ra_drl_act';

{ A click at a cell of DRL's 80x25 text (Text display: curses has no mouse). }
procedure ra_drl_click(aX, aY: LongInt); cdecl; public name 'ra_drl_click';

{ Lets go of what ra_drl_act and ra_drl_click pressed, once a frame has seen
  it (a key held down would repeat). }
procedure ra_drl_release; cdecl; public name 'ra_drl_release';

{ Ends a text that only waits to be read: [more], the story, a promotion. }
procedure ra_drl_continue; cdecl; public name 'ra_drl_continue';

implementation

uses
  SysUtils,
  vrlapp, vio, viotypes, vioevent, vtig, vtigio, vutil, vmath, vrltools,
  dfdata, dfitem, dfbeing, dfplayer, dflevel, dfthing, dfhof,
  drlhooks, drlperk, drlbase, drlio, drlcommand, drlkeybindings,
  drlplayerview, drlchoiceview, drlconfirmview, drlmoreview, drlmessagesview,
  drlassemblyview, drlhelpview, drlhelp, drlpagedview, drlrankupview,
  drlplotview, drlmainmenuview, drlhudviews, drlingamemenuview,
  drlsettingsview, drlloadingview;

type
  PeekApplication = class(TRLApplication) end;
  PeekIO = class(TDRLIO) end;
  PeekPlayer = class(TPlayer) end;
  PeekPlayerView = class(TPlayerView) end;
  PeekChoiceView = class(TChoiceView) end;
  PeekConfirmView = class(TConfirmView) end;
  PeekMoreItemView = class(TMoreItemView) end;
  PeekMoreBeingView = class(TMoreBeingView) end;
  PeekMessagesView = class(TMessagesView) end;
  PeekAssemblyView = class(TAssemblyView) end;
  PeekHelpView = class(THelpView) end;
  PeekPagedView = class(TPagedView) end;
  PeekRankUpView = class(TRankUpView) end;
  PeekPlotView = class(TPlotView) end;
  PeekMainMenuView = class(TMainMenuView) end;
  PeekDirection = class(TDirectionQueryLayer) end;
  PeekMoreLayer = class(TMoreLayer) end;
  PeekTargetView = class(TTargetModeView) end;
  PeekLookView = class(TLookModeView) end;

var
  { The JSON being written. }
  Text: AnsiString;
  { The events pressed by the page, to let go of. }
  Pressed: set of Byte = [];
  Clicked: Boolean = False;

{ JSON }

procedure AddQuoted(const aText: AnsiString);
var
  i: Integer;
  c: Byte;
begin
  Text += '"';
  for i := 1 to Length(aText) do
  begin
    c := Ord(aText[i]);
    case c of
      34: Text += '\"';
      92: Text += '\\';
      10: Text += '\n';
      13: ;
      0..9, 11, 12, 14..31, 127..255: Text += '\u' + IntToHex(c, 4);
    else
      Text += aText[i];
    end;
  end;
  Text += '"';
end;

{ A comma, unless at the start of an object or array. }
procedure Comma;
begin
  if (Text <> '') and not (Text[Length(Text)] in ['{', '[', ':']) then Text += ',';
end;

procedure AddKey(const aKey: AnsiString);
begin
  Comma;
  Text += '"' + aKey + '":';
end;

procedure AddText(const aKey, aText: AnsiString);
begin
  AddKey(aKey);
  AddQuoted(aText);
end;

procedure AddNumber(const aKey: AnsiString; aValue: Int64);
begin
  AddKey(aKey);
  Text += IntToStr(aValue);
end;

procedure AddFlag(const aKey: AnsiString; aValue: Boolean);
begin
  { Left out when false. }
  if not aValue then Exit;
  AddKey(aKey);
  Text += 'true';
end;

procedure AddLines(const aKey: AnsiString; aLines: TStringGArray);
var
  i: Integer;
begin
  AddKey(aKey);
  Text += '[';
  if aLines <> nil then
    for i := 0 to Integer(aLines.Size) - 1 do
    begin
      Comma;
      AddQuoted(aLines[i]);
    end;
  Text += ']';
end;

{ DRL }

function CurrentRuntime: TDRLRuntime;
begin
  Result := nil;
  if Application = nil then Exit;
  if PeekApplication(Application).Runtime is TDRLRuntime then
    Result := TDRLRuntime(PeekApplication(Application).Runtime);
end;

function CurrentSession: TDRLSession;
var
  iRuntime: TDRLRuntime;
begin
  iRuntime := CurrentRuntime;
  if iRuntime = nil then Exit(nil);
  Exit(iRuntime.Session);
end;

function CurrentLayers: TIOLayerStack;
var
  iRuntime: TDRLRuntime;
begin
  iRuntime := CurrentRuntime;
  if (iRuntime = nil) or (iRuntime.IO = nil) then Exit(nil);
  Exit(PeekIO(iRuntime.IO).FLayers);
end;

{ The layer that takes the keys: the last one not finished. }
function TopLayer: TIOLayer;
var
  iLayers: TIOLayerStack;
  i: Integer;
begin
  iLayers := CurrentLayers;
  if iLayers <> nil then
    for i := Integer(iLayers.Size) - 1 downto 0 do
      if not iLayers[i].IsFinished then Exit(iLayers[i]);
  Exit(nil);
end;

function SlotTitle(aSlot: TEqSlot): AnsiString;
var
  i: Integer;
  iName: AnsiString;
begin
  { "[ Prepared   ]" }
  iName := SlotName(aSlot);
  Result := '';
  for i := 1 to Length(iName) do
    if not (iName[i] in ['[', ']']) then Result += iName[i];
  Result := Trim(Result);
end;

procedure AddItems(const aKey: AnsiString; aItems: TItemViewArray; aSlots: Boolean; aSession: TDRLSession);
var
  i: Integer;
  iEntry: TItemViewEntry;
  iSlot: TEqSlot;
begin
  AddKey(aKey);
  Text += '[';
  if aItems <> nil then
  begin
    iSlot := Low(TEqSlot);
    for i := 0 to Integer(aItems.Size) - 1 do
    begin
      iEntry := aItems[i];
      Comma;
      Text += '{';
      if iEntry.Item <> nil then
      begin
        AddText('name', iEntry.Name);
        AddText('desc', iEntry.Desc);
        AddText('stats', iEntry.Stats);
        AddText('perks', iEntry.Perks);
        if iEntry.Item.isWearable then AddText('act', 'wear');
        if iEntry.Item.isUsable then AddText('act', 'use');
        AddFlag('ranged', iEntry.Item.isRanged or iEntry.Item.isAmmoPack);
      end;
      AddNumber('color', iEntry.Color);
      if iEntry.QSlot <> 0 then AddNumber('slot', iEntry.QSlot);
      if aSlots then
      begin
        { ReadEq's order: the slots, without the relic's when the rules have none. }
        AddText('place', SlotTitle(iSlot));
        if iSlot < High(TEqSlot) then Inc(iSlot);
      end;
      Text += '}';
    end;
  end;
  Text += ']';
end;

procedure AddTraits(aView: PeekPlayerView);
var
  i: Integer;
  iEntry: TTraitViewEntry;
begin
  AddFlag('choose', aView.FTraitMode);
  AddFlag('first', aView.FTraitFirst);
  AddKey('items');
  Text += '[';
  if aView.FTraits <> nil then
    for i := 0 to Integer(aView.FTraits.Size) - 1 do
    begin
      iEntry := aView.FTraits[i];
      Comma;
      Text += '{';
      AddText('name', iEntry.Name);
      AddText('quote', iEntry.Quote);
      AddText('desc', iEntry.Desc);
      if iEntry.Tags <> '' then AddText('tags', iEntry.Tags);
      if iEntry.Requires <> '' then AddText('requires', iEntry.Requires);
      if iEntry.Blocks <> '' then AddText('blocks', iEntry.Blocks);
      AddNumber('level', iEntry.Value);
      AddFlag('on', iEntry.Available);
      AddFlag('master', iEntry.Master);
      Text += '}';
    end;
  Text += ']';
end;

procedure AddPlayerView(aView: PeekPlayerView);
var
  i: Integer;
  iRes: TResistance;
  iTot, iTor, iFeet: Integer;
begin
  { Each page is read at its first update. }
  if ((aView.FState = PLAYERVIEW_INVENTORY) and (aView.FInv = nil)) or
     ((aView.FState = PLAYERVIEW_EQUIPMENT) and (aView.FEq = nil)) or
     ((aView.FState = PLAYERVIEW_CHARACTER) and (aView.FCharacter[0] = nil)) or
     ((aView.FState = PLAYERVIEW_TRAITS) and (aView.FTraits = nil)) then
  begin
    AddText('kind', 'pending');
    Exit;
  end;
  case aView.FState of
    PLAYERVIEW_INVENTORY:
      begin
        AddText('kind', 'inventory');
        AddText('window', 'inventory');
        AddText('title', aView.FITitle);
        AddText('action', aView.FAction);
        if aView.FSwapMode then
        begin
          AddText('mode', 'swap');
          AddText('place', SlotTitle(aView.FSSlot));
        end
        else
          case aView.FCommandMode of
            0: AddText('mode', 'all');
            COMMAND_USE: AddText('mode', 'use');
            COMMAND_DROP: AddText('mode', 'drop');
            COMMAND_UNLOAD: AddText('mode', 'unload');
          end;
        AddItems('items', aView.FInv, False, aView.FSession);
      end;
    PLAYERVIEW_EQUIPMENT:
      begin
        AddText('kind', 'equipment');
        AddText('window', 'equipment');
        AddItems('items', aView.FEq, True, aView.FSession);
        AddKey('resist');
        Text += '[';
        if aView.FPlayer <> nil then
          for iRes := Low(TResistance) to High(TResistance) do
          begin
            iTot := aView.FPlayer.getTotalResistance(ResIDs[iRes], TARGET_INTERNAL);
            iTor := aView.FPlayer.getTotalResistance(ResIDs[iRes], TARGET_TORSO);
            iFeet := aView.FPlayer.getTotalResistance(ResIDs[iRes], TARGET_FEET);
            if (iTot <> 0) or (iTor <> 0) or (iFeet <> 0) then
            begin
              Comma;
              Text += '{';
              AddText('name', ResNames[iRes]);
              AddNumber('all', iTot);
              AddNumber('torso', iTor);
              AddNumber('feet', iFeet);
              Text += '}';
            end;
          end;
        Text += ']';
      end;
    PLAYERVIEW_CHARACTER:
      begin
        AddText('kind', 'character');
        AddText('title', aView.FCTitle);
        AddKey('parts');
        Text += '[';
        for i := Low(aView.FCharacter) to High(aView.FCharacter) do
          if aView.FCharacter[i] <> nil then
          begin
            Comma;
            Text += '{';
            AddLines('lines', aView.FCharacter[i]);
            Text += '}';
          end;
        Text += ']';
      end;
    PLAYERVIEW_TRAITS:
      begin
        AddText('kind', 'traits');
        AddText('window', 'traits');
        AddTraits(aView);
      end;
  else
    AddText('kind', 'pending');
  end;
end;

procedure AddChoice(aView: PeekChoiceView);
var
  i: Integer;
begin
  AddText('kind', 'choice');
  AddText('window', 'choice_menu');
  AddText('title', aView.FTitle);
  AddText('header', aView.FHeader);
  AddFlag('escape', aView.FEscape);
  AddFlag('wait', aView.FDelay > 0);
  AddKey('items');
  Text += '[';
  if aView.FChoices <> nil then
    for i := 0 to Integer(aView.FChoices.Size) - 1 do
    begin
      Comma;
      Text += '{';
      AddText('name', aView.FChoices[i].Name);
      if aView.FChoices[i].Desc <> '' then AddText('desc', aView.FChoices[i].Desc);
      AddFlag('on', aView.FChoices[i].Enabled);
      Text += '}';
    end;
  Text += ']';
end;

procedure AddPages(aView: PeekPagedView);
var
  i: Integer;
begin
  AddText('kind', 'pages');
  if aView.FContent = nil then Exit;
  AddText('title', aView.FContent.Title);
  AddNumber('page', aView.FPage);
  AddKey('pages');
  Text += '[';
  for i := 0 to Integer(aView.FContent.Pages.Size) - 1 do
  begin
    Comma;
    Text += '{';
    AddText('title', aView.FContent.Titles[i]);
    AddText('header', aView.FContent.Headers[i]);
    AddLines('lines', aView.FContent.Pages[i]);
    Text += '}';
  end;
  Text += ']';
end;

procedure AddHelp(aView: PeekHelpView);
var
  i: Integer;
  iText: AnsiString;
begin
  AddText('kind', 'help');
  if aView.FMode = HELPVIEW_READ then
  begin
    AddText('title', aView.FEntries[aView.FCurrent]);
    AddKey('lines');
    Text += '[';
    for iText in aView.FList[aView.FCurrent].Text do
    begin
      Comma;
      AddQuoted(iText);
    end;
    Text += ']';
    Exit;
  end;
  AddText('window', 'help_view');
  AddKey('items');
  Text += '[';
  { The first entry is DRL's own introduction, which its menu leaves out. }
  for i := 1 to Integer(aView.FEntries.Size) - 1 do
  begin
    Comma;
    AddQuoted(aView.FEntries[i]);
  end;
  Text += ']';
end;

procedure AddMessages(aView: PeekMessagesView);
var
  i: Integer;
begin
  AddText('kind', 'messages');
  AddKey('lines');
  Text += '[';
  if aView.FContent <> nil then
    for i := 0 to Integer(aView.FContent.Size) - 1 do
      if aView.FContent[i] <> '' then
      begin
        Comma;
        AddQuoted(aView.FContent[i]);
      end;
  Text += ']';
end;

procedure AddEntries(aEntries: TMainMenuEntryArray);
var
  i: Integer;
begin
  AddKey('items');
  Text += '[';
  if aEntries <> nil then
    for i := 0 to Integer(aEntries.Size) - 1 do
    begin
      Comma;
      Text += '{';
      AddText('name', aEntries[i].Name);
      AddText('desc', aEntries[i].Desc);
      if aEntries[i].Extra <> '' then AddText('extra', aEntries[i].Extra);
      AddFlag('on', aEntries[i].Allow);
      Text += '}';
    end;
  Text += ']';
end;

procedure AddMainMenu(aView: PeekMainMenuView; aSession: TDRLSession);
begin
  AddText('kind', 'main');
  case aView.FMode of
    MAINMENU_FIRST:
      begin
        AddText('mode', 'text');
        AddText('text', aView.FFirst);
      end;
    MAINMENU_INTRO:
      begin
        AddText('mode', 'text');
        AddText('title', aView.FIntro1);
        AddText('text', aView.FIntro2);
      end;
    MAINMENU_MENU:
      begin
        AddText('mode', 'menu');
        AddText('window', 'mainmenu');
        AddFlag('save', aView.FSaveExists);
        AddFlag('store', aView.FJHCLink);
      end;
    MAINMENU_NEWGAME:
      begin
        AddText('mode', 'newgame');
        AddText('window', 'mainmenu_newgame');
        AddFlag('challenges', aView.FChallenges);
        if aView.FResult <> nil then AddNumber('seed', aView.FResult.Seed);
      end;
    MAINMENU_SEED:
      begin
        AddText('mode', 'seed');
        AddFlag('invalid', aView.FSeedInvalid);
      end;
    MAINMENU_NAME:
      begin
        AddText('mode', 'name');
        AddNumber('max', MaxPlayerName);
      end;
    MAINMENU_DIFFICULTY:
      begin
        AddText('mode', 'difficulty');
        if (aView.FResult <> nil) and (aView.FResult.Challenge <> '') and aSession.Data.Rules.NewMenu
          then AddText('window', 'mainmenu_difficulty_chal')
          else AddText('window', 'mainmenu_difficulty');
        AddEntries(aView.FArrayDiff);
      end;
    MAINMENU_KLASS:
      begin
        AddText('mode', 'class');
        AddText('window', 'mainmenu_klass');
        AddEntries(aView.FArrayKlass);
      end;
    MAINMENU_CTYPE:
      begin
        AddText('mode', 'challengetype');
        AddText('window', 'mainmenu_ctype');
        AddEntries(aView.FArrayCType);
      end;
    MAINMENU_CPICK, MAINMENU_CFIRST, MAINMENU_CSECOND:
      begin
        AddText('mode', 'challenge');
        AddText('window', 'challenges_view');
        AddText('title', aView.FTitleChal);
        AddEntries(aView.FArrayChal);
      end;
    { These windows are known by their titles. }
    MAINMENU_FAIR:
      begin
        AddText('mode', 'fair');
        AddText('window', 'Warning');
      end;
    MAINMENU_BADSAVE: AddText('mode', 'badsave');
    MAINMENU_SAVECOMPAT:
      begin
        AddText('mode', 'savecompat');
        AddText('window', 'Incompatible save file!');
      end;
  else
    AddText('mode', 'other');
  end;
end;

procedure AddTexts(const aTexts: array of TStringGArray);
var
  i: Integer;
begin
  AddKey('parts');
  Text += '[';
  for i := Low(aTexts) to High(aTexts) do
    if aTexts[i] <> nil then
    begin
      Comma;
      Text += '{';
      AddLines('lines', aTexts[i]);
      Text += '}';
    end;
  Text += ']';
end;

procedure AddTarget(aLevel: TLevel; aCoord: TCoord2D);
var
  iBeing: TBeing;
begin
  if (aLevel = nil) or not aLevel.isProperCoord(aCoord) then Exit;
  iBeing := aLevel.Being[aCoord];
  if (iBeing <> nil) and aLevel.isVisible(aCoord) then AddText('being', iBeing.Name);
end;

procedure AddTop(aLayer: TIOLayer; aSession: TDRLSession);
var
  i: Integer;
begin
  AddKey('top');
  if aLayer = nil then
  begin
    Text += 'null';
    Exit;
  end;
  Text += '{';
  { Which layer this is: another of the same kind is another screen. }
  AddNumber('id', PtrUInt(aLayer));
  if aLayer is TPlayerView then AddPlayerView(PeekPlayerView(aLayer))
  else if aLayer is TChoiceView then AddChoice(PeekChoiceView(aLayer))
  else if aLayer is TConfirmView then
  begin
    AddText('kind', 'confirm');
    AddText('window', 'confirm_menu');
    AddText('text', PeekConfirmView(aLayer).FMessage);
    AddText('no', PeekConfirmView(aLayer).FCancel);
    AddText('yes', PeekConfirmView(aLayer).FConfirm);
    AddFlag('abandon', aLayer is TAbandonView);
  end
  else if aLayer is TMoreItemView then
    with PeekMoreItemView(aLayer) do
    begin
      AddText('kind', 'info');
      AddText('title', FTitle);
      AddText('text', FDesc);
      AddTexts(FTexts);
    end
  else if aLayer is TMoreBeingView then
    with PeekMoreBeingView(aLayer) do
    begin
      AddText('kind', 'info');
      if FBeing <> nil then AddText('title', FBeing.Name) else AddText('title', '');
      AddText('text', FDesc);
      if FFull then AddTexts(FTexts) else AddTexts([]);
    end
  else if aLayer is TMessagesView then AddMessages(PeekMessagesView(aLayer))
  else if aLayer is TAssemblyView then
  begin
    AddText('kind', 'assemblies');
    AddLines('lines', PeekAssemblyView(aLayer).FContent);
  end
  else if aLayer is THelpView then AddHelp(PeekHelpView(aLayer))
  else if aLayer is TPagedView then AddPages(PeekPagedView(aLayer))
  else if aLayer is TRankUpView then
  begin
    AddText('kind', 'rank');
    AddKey('lines');
    Text += '[';
    for i := 0 to High(PeekRankUpView(aLayer).FLines) do
    begin
      Comma;
      AddQuoted(PeekRankUpView(aLayer).FLines[i]);
    end;
    Text += ']';
  end
  else if aLayer is TPlotView then
  begin
    AddText('kind', 'plot');
    AddText('text', PeekPlotView(aLayer).FMessage);
  end
  else if aLayer is TMainMenuView then AddMainMenu(PeekMainMenuView(aLayer), aSession)
  else if aLayer is TInGameMenuView then
  begin
    AddText('kind', 'menu');
    AddText('window', 'ingame_menu');
  end
  else if aLayer is TMoreLayer then AddText('kind', 'more')
  else if aLayer is TDirectionQueryLayer then
  begin
    AddText('kind', 'direction');
    AddText('text', PeekDirection(aLayer).FPrompt);
  end
  else if aLayer is TTargetModeView then
  begin
    AddText('kind', 'target');
    AddText('text', PeekTargetView(aLayer).FActionName);
    if aSession <> nil then AddTarget(aSession.Level, PeekTargetView(aLayer).FTarget);
  end
  else if aLayer is TLookModeView then
  begin
    AddText('kind', 'look');
    if aSession <> nil then AddTarget(aSession.Level, PeekLookView(aLayer).FTarget);
  end
  else if aLayer is TScrollSwapLayer then AddText('kind', 'scroll')
  else if aLayer is TSettingsView then AddText('kind', 'settings')
  else if aLayer is TLoadingView then AddText('kind', 'loading')
  else AddText('kind', 'other');
  Text += '}';
end;

procedure AddWeapon(const aKey: AnsiString; aPlayer: TPlayer; aWeapon: TItem; aRest: Boolean);
var
  iAmmo: TItem;
  iName: AnsiString;
begin
  if aWeapon = nil then Exit;
  AddKey(aKey);
  Text += '{';
  AddText('name', aWeapon.Name);
  AddText('info', aWeapon.GetInvName);
  AddFlag('ranged', aWeapon.isRanged);
  AddFlag('melee', aWeapon.isMelee);
  AddFlag('pack', aWeapon.isAmmoPack);
  if aWeapon.isRanged and not aWeapon.Flags[IF_NOAMMO] then
  begin
    AddNumber('ammo', aWeapon.Ammo);
    AddNumber('max', aWeapon.AmmoMax);
    AddNumber('cost', Max(aWeapon.getShotCost(False), 1));
    AddNumber('stock', aPlayer.Inv.CountAmount(aWeapon.AmmoID));
    if aRest and not aWeapon.Flags[IF_NORELOAD] then
    begin
      { What Reload would take from: the pack, the ground, the backpack. }
      iAmmo := PeekPlayer(aPlayer).getAmmoItem(aWeapon);
      AddFlag('reload', (aWeapon.Ammo < aWeapon.AmmoMax) and
        ((iAmmo <> nil) or aWeapon.Flags[IF_AUTOAMMO]));
    end;
  end;
  if aWeapon.HasHook(Hook_OnAltFire) then
  begin
    iName := aWeapon.GetAltFireName;
    if iName = '' then iName := 'Alt fire';
    AddText('altfire', iName);
  end;
  if aWeapon.HasHook(Hook_OnAltReload) then
  begin
    iName := aWeapon.GetAltReloadName;
    if iName = '' then iName := 'Alt reload';
    AddText('altreload', iName);
  end
  else if aRest and (aWeapon = aPlayer.Inv.Slot[efWeapon]) and aWeapon.isRanged and aPlayer.canDualWield then
    AddText('altreload', 'Reload both');
  Text += '}';
end;

procedure AddQuickslots(aSession: TDRLSession);
var
  i, iCount: Integer;
  iItem, iFound: TItem;
begin
  AddKey('quick');
  Text += '[';
  for i := 1 to 9 do
  begin
    iFound := nil;
    iCount := 0;
    with aSession.Player.FQuickSlots[i] do
    begin
      if UID <> 0 then
      begin
        iItem := aSession.UIDs[UID] as TItem;
        if (iItem <> nil) and aSession.Player.Inv.Contains(iItem)
          and ((not aSession.Player.Inv.Equipped(iItem)) or (iItem = aSession.Player.Inv.Slot[efWeapon2])) then
        begin
          iFound := iItem;
          iCount := 1;
        end;
      end
      else if ID <> '' then
        for iItem in aSession.Player.Inv do
          if iItem.isUsable and (iItem.ID = ID) then
          begin
            if iFound = nil then iFound := iItem;
            Inc(iCount, Max(iItem.Amount, 1));
          end;
    end;
    if iFound = nil then Continue;
    Comma;
    Text += '{';
    AddNumber('slot', i);
    AddText('name', iFound.Name);
    AddNumber('count', iCount);
    AddFlag('pack', iFound.isPack);
    Text += '}';
  end;
  Text += ']';
end;

{ The healing packs carried (the items DRL's own monsters use to heal
  themselves), the smallest first. }
procedure AddMedkits(aPlayer: TPlayer);
var
  iLast, iNext, iCount: Integer;
  iItem, iFound: TItem;
begin
  AddKey('medkits');
  Text += '[';
  iLast := 0;
  repeat
    iNext := MaxInt;
    for iItem in aPlayer.Inv do
      if iItem.isPack and iItem.Flags[IF_AIHEALPACK] and (iItem.NID > iLast) and (iItem.NID < iNext) then
        iNext := iItem.NID;
    if iNext = MaxInt then Break;
    iCount := 0;
    iFound := nil;
    for iItem in aPlayer.Inv do
      if iItem.isPack and (iItem.NID = iNext) then
      begin
        Inc(iCount, Max(iItem.Amount, 1));
        iFound := iItem;
      end;
    Comma;
    Text += '{';
    AddText('id', iFound.ID);
    AddText('name', iFound.Name);
    AddNumber('count', iCount);
    Text += '}';
    iLast := iNext;
  until False;
  Text += ']';
end;

procedure AddStatuses(aPlayer: TPlayer);
var
  iPerks: TPerkList;
  i: Integer;
  iLabel: AnsiString;
begin
  AddKey('status');
  Text += '[';
  iPerks := aPlayer.GetPerkList;
  if iPerks <> nil then
    for i := 0 to Integer(iPerks.Size) - 1 do
      with aPlayer.Perks.Definitions.Data[iPerks[i].ID] do
      begin
        iLabel := aPlayer.GetPerkLabel(iPerks[i].ID);
        if iLabel = '' then Continue;
        Comma;
        Text += '{';
        AddText('label', iLabel);
        if Name <> '' then AddText('name', Name);
        AddNumber('color', Color);
        AddFlag('ending', (iPerks[i].Time > 0) and (iPerks[i].Time <= 50));
        Text += '}';
      end;
  Text += ']';
end;

procedure AddPlayer(aSession: TDRLSession);
var
  iPlayer: TPlayer;
  iLevel: TLevel;
  iItem: TItem;
  iScan: TCoord2D;
  iOpen, iClose: Integer;
  iRest: Boolean;
begin
  iPlayer := aSession.Player;
  iLevel := aSession.Level;
  iRest := aSession.AtRest;
  AddKey('player');
  Text += '{';
  AddText('name', iPlayer.Name);
  AddNumber('hp', iPlayer.HP);
  AddNumber('hpMax', iPlayer.HPMax);
  AddNumber('level', iPlayer.ExpLevel);
  if iPlayer.ExpLevel < MaxPlayerLevel - 1 then
    AddNumber('exp', Clamp(((iPlayer.Exp - ExpTable[iPlayer.ExpLevel]) * 100) div
      (ExpTable[iPlayer.ExpLevel + 1] - ExpTable[iPlayer.ExpLevel]), 0, 99));
  AddNumber('foes', iPlayer.EnemiesInVision);
  if iPlayer.NukeActivated > 0 then AddNumber('nuke', iPlayer.NukeActivated);
  if iPlayer.Inv.Slot[efTorso] <> nil then
  begin
    AddText('armor', iPlayer.Inv.Slot[efTorso].GetInvName);
    AddNumber('armorState', iPlayer.Inv.Slot[efTorso].Durability);
  end;
  AddWeapon('weapon', iPlayer, iPlayer.Inv.Slot[efWeapon], iRest);
  AddWeapon('prepared', iPlayer, iPlayer.Inv.Slot[efWeapon2], iRest);
  AddStatuses(iPlayer);
  AddQuickslots(aSession);
  AddMedkits(iPlayer);
  AddFlag('skill', iPlayer.HasHook(Hook_OnUseActive));
  if iLevel <> nil then
  begin
    AddNumber('depth', iLevel.Index);
    AddText('place', iLevel.Name);
    AddFlag('cleared', iLevel.Empty);
    if iLevel.isProperCoord(iPlayer.Position) then
    begin
      AddFlag('stairs', iLevel.cellFlagSet(iPlayer.Position, CF_STAIRS));
      iItem := iLevel.Item[iPlayer.Position];
      if iItem <> nil then
      begin
        AddKey('floor');
        Text += '{';
        AddText('name', iItem.GetInvName);
        AddFlag('take', iItem.isPickupable);
        AddFlag('use', iItem.isUsable);
        AddFlag('wear', iItem.isWearable);
        AddFlag('lever', iItem.isLever);
        AddFlag('unload', (iItem.isRanged or iItem.isAmmoPack) and iItem.isUnloadable
          and not iItem.Flags[IF_NOUNLOAD] and (iItem.Ammo > 0));
        Text += '}';
      end;
      { The doors the Action key would reach, as HandleActionCommand counts them. }
      iOpen := 0;
      iClose := 0;
      for iScan in NewArea(iPlayer.Position, 1).Clamped(iLevel.Area) do
        if iScan <> iPlayer.Position then
        begin
          if iLevel.cellFlagSet(iScan, CF_OPENABLE) then Inc(iOpen)
          else if iLevel.cellFlagSet(iScan, CF_CLOSABLE) then Inc(iClose);
        end;
      if iOpen > 0 then AddNumber('closed', iOpen);
      if iClose > 0 then AddNumber('open', iClose);
    end;
  end;
  Text += '}';
end;

function StateName(aState: TDRLState): AnsiString;
begin
  case aState of
    DSStart: Exit('start');
    DSMenu: Exit('menu');
    DSLoading, DSCrashLoading: Exit('loading');
    DSPlaying: Exit('playing');
    DSEnding: Exit('ending');
    DSSaving: Exit('saving');
    DSNextLevel: Exit('nextlevel');
    DSQuit: Exit('quit');
    DSFinished: Exit('finished');
  end;
  Exit('start');
end;

function ra_drl_state: PAnsiChar; cdecl;
var
  iSession: TDRLSession;
  iLayer: TIOLayer;
begin
  Text := '{';
  try
    iSession := CurrentSession;
    if iSession = nil then
      AddText('session', 'none')
    else
    begin
      AddText('session', StateName(iSession.State));
      AddFlag('rest', iSession.AtRest);
      iLayer := TopLayer;
      AddTop(iLayer, iSession);
      if (iSession.State in [DSPlaying, DSEnding]) and (iSession.Player <> nil) and (iSession.Player.Parent <> nil) then
        AddPlayer(iSession);
    end;
    Text += '}';
  except
    on e: Exception do Text := '{"session":"none"}';
  end;
  Exit(PAnsiChar(Text));
end;

{ Whether the engine can write its save now; if not, why. aMore closes a
  [more] prompt in the way, aLeaving everything that only waits for a key. }
function SaveReady(aSession: TDRLSession; aMore, aLeaving: Boolean): LongInt;
var
  iLayer: TIOLayer;
begin
  if (aSession = nil) or (aSession.State in [DSStart, DSMenu, DSQuit]) or (aSession.Player = nil) then
    Exit(LEAVE_NO_GAME);
  if aSession.State in [DSEnding, DSFinished] then Exit(LEAVE_OVER);
  if aSession.RunStatus.GameWon or aSession.Player.Killed then Exit(LEAVE_OVER);
  if aSession.State <> DSPlaying then Exit(LEAVE_BUSY);
  if aSession.AtRest then Exit(LEAVE_DONE);
  { In the middle of an action. What DRL waits for, if anything: }
  iLayer := TopLayer;
  if iLayer = nil then Exit(LEAVE_BUSY);
  if (iLayer is TPlayerView) and PeekPlayerView(iLayer).FTraitMode then Exit(LEAVE_TRAIT);
  if iLayer is TChoiceView then
  begin
    if not (aLeaving and PeekChoiceView(iLayer).FEscape) then Exit(LEAVE_QUESTION);
    ra_drl_act('', -1, VTIG_IE_CANCEL, 0);
    Exit(LEAVE_BUSY);
  end;
  if (aMore and (iLayer is TMoreLayer)) or (aLeaving and ((iLayer is TPlotView) or (iLayer is TRankUpView))) then
    iLayer.Finish;
  Exit(LEAVE_BUSY);
end;

function ra_drl_leave: LongInt; cdecl;
var
  iSession: TDRLSession;
begin
  iSession := CurrentSession;
  Result := SaveReady(iSession, True, True);
  { As the game menu's Save & Quit (TInGameMenuView) and game.save_and_quit. }
  if Result = LEAVE_DONE then iSession.SetState(DSSaving);
end;

function ra_drl_keep(aAway: LongInt): LongInt; cdecl;
var
  iSession: TDRLSession;
begin
  iSession := CurrentSession;
  Result := SaveReady(iSession, aAway <> 0, False);
  if Result = LEAVE_DONE then iSession.WriteSaveFile(False, True);
end;

function ra_drl_use(aID: PAnsiChar): LongInt; cdecl;
var
  iSession: TDRLSession;
  iItem: TItem;
begin
  iSession := CurrentSession;
  if (iSession = nil) or (not iSession.AtRest) or (TopLayer <> nil) then Exit(0);
  for iItem in iSession.Player.Inv do
    if iItem.isPack and (iItem.ID = AnsiString(aID)) then
    begin
      iSession.QueueCommand(TCommand.Create(COMMAND_USE, iItem));
      Exit(1);
    end;
  Exit(0);
end;

procedure ra_drl_act(aWindow: PAnsiChar; aIndex, aEvent, aShift: LongInt); cdecl;
begin
  if CurrentRuntime = nil then Exit;
  if aIndex >= 0 then VTIG_ResetSelect(AnsiString(aWindow), aIndex);
  if aEvent < 0 then Exit;
  if aShift <> 0 then
  begin
    VTIG_GetIOState.EventState.SetState(VTIG_IE_SHIFT, True);
    Include(Pressed, VTIG_IE_SHIFT);
  end;
  VTIG_GetIOState.EventState.SetState(aEvent, True);
  Include(Pressed, Byte(aEvent));
end;

{ DRL's menus follow the pointer; a click is the event ra_drl_click sends. }
procedure PointAt(const aPos: TPoint);
var
  iEvent: TIOEvent;
begin
  FillChar(iEvent, SizeOf(iEvent), 0);
  iEvent.EType := VEVENT_MOUSEMOVE;
  iEvent.MouseMove.Pos := aPos;
  VTIG_GetIOState.MouseState.HandleEvent(iEvent);
end;

procedure ra_drl_click(aX, aY: LongInt); cdecl;
begin
  if CurrentRuntime = nil then Exit;
  { Valkyrie's cells count from 1. }
  PointAt(Point(aX + 1, aY + 1));
  VTIG_GetIOState.EventState.SetState(VTIG_IE_MCONFIRM, True);
  Include(Pressed, VTIG_IE_MCONFIRM);
  Clicked := True;
end;

procedure ra_drl_release; cdecl;
var
  iEvent: Byte;
begin
  if CurrentRuntime = nil then Exit;
  for iEvent in Pressed do VTIG_GetIOState.EventState.SetState(iEvent, False);
  Pressed := [];
  { The pointer leaves the screen: the console shows none. }
  if Clicked then PointAt(Point(-1, -1));
  Clicked := False;
end;

procedure ra_drl_continue; cdecl;
var
  iLayer: TIOLayer;
begin
  iLayer := TopLayer;
  if (iLayer is TMoreLayer) or (iLayer is TPlotView) or (iLayer is TRankUpView) then iLayer.Finish;
end;

end.
