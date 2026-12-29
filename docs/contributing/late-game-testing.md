# Testing the buttons late in a game

The dock changes with the situation, and most situations are deep in a game: a test that starts a new character and walks about never meets them. So the buttons for late play are tested with each game's **own debug mode**, which takes a strong character there in seconds.

1. **Read what good players do there.** Before judging a dock, look up the game's strategy (its wiki, its guidebook, the source): what a player at half health on the Astral Plane, in Morgoth's throne room or with a horde outside presses first. A button that is right on level 2 can be wrong on level 26 (praying in Gehennom, drinking from a fountain, hitting a floating eye).
2. **Take a character there** with the game's debug mode (below).
3. **Check the buttons** for that place, and let the tester play on: `playWithButtons` (`e2e/late-game.ts`) presses only what the page offers (dock, dialogs, pad, command list), at random with a fixed seed. It reports every situation it met with the buttons offered there, any place where 25 presses in a row changed nothing, and errors on the page. Read the situations: that nothing is stuck does not mean that the right button leads.
4. **Fix the rule, not the case.** What a dock needs to know comes from the game (the port's snapshot), as the player sees it, never from guessing and never from hidden state.

`e2e/late-game.mobile.spec.ts` keeps the places that the shipped builds can reach: Angband, Sil-Q, Brogue, NetHack, Cataclysm, Umoria and NLarn.

## Getting there

| Game | Debug mode | In the shipped build |
|---|---|---|
| Angband | `Ctrl+A` and its commands (`A` advance to level 50, `j` jump to a level, `l` learn, `a` heal, `V` make a kind of item) | yes |
| Sil-Q | `Ctrl+A`, the password in its source (`wizard1.c`), `e` edit, `j` jump | yes |
| Brogue | Title menu → Change mode → Wizard; `Shift+C` makes items | yes |
| Cataclysm | The debug menu, complete only when `debug` has a key: import a `config/keybindings.json` with one | yes |
| Umoria | `Ctrl+W` and Yes, then `Ctrl+D` go to a level, `Ctrl+E` edit the character, `+` more experience, `Ctrl+U` summon, `Ctrl+T` teleport, `Ctrl+A` cure, `%` make an object by its number (only with the roguelike keys). A wizard sees every creature on the level, so the dock is that of a fight more often than for a player; there is no score | yes |
| NLarn | `Ctrl+W` and Yes, then `+` and `-` a level up or down (the volcano comes after the tenth), `Ctrl+X` a level of experience, `*` 1000 gold in the bank (then buy things in the town), `Ctrl+G` make a monster, `Ctrl+F` see the whole level, `Ctrl+T` teleport, `&` heal everything. Dying asks first; there is no score, and no story at the end | yes |
| HyperRogue | Quest status → Special modes → cheat mode, then its capital letters | yes |
| NetHack | `playmode:debug` and a `WIZARDS` line in `sysconf`: the test changes the worker's script as it is loaded; `Ctrl+W` wishes, `Ctrl+V` changes level | with that change |
| DCSS | `&` commands; needs a private build without `NOWIZARD=y` (`scripts/build.sh`) | no |
| Rogue | needs a private build with `MASTER` defined (`port/config.h`) and `wizard` set | no |
| DRL | needs a private data pack: change `OnCreatePlayer` and `OnCreateWorld` in `data/drl/main.lua` | no |
| Infra Arcana | F2 to F10; needs a private build without `-DNDEBUG` | no |
| IVAN | `` ` `` and Yes, then `\|` go to a level, `&` summon, `3` the whole map, `4` through walls, `1` stronger; dying asks first. Needs a private build with `-DWIZARD` (`IVAN_CPPFLAGS` in `scripts/build.sh`) | no |

Private builds are for testing on your own machine: build a copy of the repository with its own `ROGUE_ARCHIVE_CACHE`, stage it into a copy of `apps/web/dist`, and never commit, stage or deploy it.

## Limits

The tester plays at random. It finds dead ends, missing buttons and crashes; it does not play well, so it says nothing about whether a long game is comfortable. That still takes a person.
