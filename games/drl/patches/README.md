# DRL patches

DRL's own source has one small patch (`patches/drl/`), which changes no rule: it lets the game be saved while it goes on. The port otherwise adds files (`port/`): what the page asks of DRL (`port/rahost.pas`), the console's curses, the few FreePascal units WebAssembly lacks, and for the Tiles display the library tables and the OpenGL 3.3 to WebGL 2 bridge (`port/libraries.c`, `port/webgl.js`: shaders are rewritten as they are compiled, not patched). Three small patches are needed elsewhere, each to a dependency; the Tiles display adds none (SDL 3 is built unmodified; two of its functions about the window are answered by `port/libraries.c`). `scripts/build.sh` applies them in order (`NNNN-*.patch` per directory); `scripts/ensure-fpc.sh` applies the compiler's.

## `drl/0001-keep-a-save-while-playing.patch` (DRL)

**Why:** DRL writes its save only when it stops (Save & Quit), and Continue game removes it. A browser closes a page without telling it: a phone does so with any page that is not in front, and the run was gone.

**What:** `TDRLSession.WriteSaveFile` takes a second argument, `aKeep`: the save Save & Quit writes, after which the player is put back into the level and the run goes on in the state Continue game would load. The count of saves DRL shows in its mortem and its clock are not touched. `TDRLSession.AtRest` says the play loop is waiting for the next event with no action under way: only then is a save written. A run that ends (death, abandoned, won) deletes a save kept during it, so nothing can be played again. `TLevel.RestoreActiveBeing` belongs to the first. The Tiles display's save also holds the level's decals (blood, marks on walls), which DRL writes after ending the effects they still wait for; `TDRLSpriteMap.WriteDecals` writes the same bytes from a copy, so that the running game's picture does not jump when a save is kept. `drl.pas` names the port's unit `rahost` when it is compiled with `-dRAHOST`, and leaves the program's variable `Application` to it (the way to the running game); without it the program is upstream's.

**Gameplay:** none. One save, always replaced by a later state of the same run, never kept past its end. **Test:** the native-against-WebAssembly replays (`tests/conformance`): a seeded game with saves kept on the way shows the same screens as the native game without them, and continuing from a kept save shows the same screens as continuing from Save & Quit's. **Upstream:** not submitted.

## `fpc/0001-wasm32-c-varargs.patch` (FreePascal compiler)

**Why:** FreePascal's WebAssembly backend could not call C functions with variable arguments. A call to a `varargs` function with any variable argument stopped the compiler ("Internal error 2021091801": the evaluation stack did not balance, because the call's function type left the variable arguments out), and the backend passed them as extra WebAssembly parameters, which is not clang's ABI. FPC Valkyrie calls `luaL_error` and `lua_pushfstring` with variable arguments in about 50 places.

**What:** clang's ABI for variadic functions on wasm32: one extra `i32` parameter after the fixed ones, the address of a buffer in linear memory holding the variable arguments after the default promotions (which FreePascal already applies), each at its natural alignment. `twasmcallnode` (`compiler/wasm32/nwasmcal.pas`) stores the arguments in a temp and passes its address; every varargs function type gets the extra parameter (`symcpu.pas`); and the variable arguments' parameter offsets continue after the fixed ones instead of restarting at 0 (`cpupara.pas`), so they are pushed after them.

**Gameplay:** none (a compiler change). **Test:** a Pascal call of C's `printf` with a string, an integer, a 64-bit integer, a double and a character formats them correctly; Valkyrie's Lua errors reach Lua with their formatted messages. **Upstream:** not submitted (the project does not take AI-generated submissions from us); worth reporting to FreePascal by a maintainer.

## `fpcvalkyrie/0001-vutil-tansistringarray-fpc-3.3.patch`

**Why:** FreePascal 3.3's `SysUtils` defines `TAnsiStringArray`, as Valkyrie's `vutil` does. In a unit that uses both (`vstoreinterface`, `vsteam`), the implementation section sees `SysUtils`' type and the interface `vutil`'s: "Function header doesn't match any method". Upstream builds with FreePascal 3.2.2, which has no such type.

**What:** with FreePascal 3.3 or later, `vutil.TAnsiStringArray` is `SysUtils.TAnsiStringArray` (the same type under both names); earlier compilers are unaffected. **Gameplay:** none.

## `lua/0001-lua-integer-64-bit.patch` (Lua 5.1.5)

**Why:** FPC Valkyrie declares `lua_Integer` as `Int64` (`libs/vluatypes.inc`), which Lua 5.1's `ptrdiff_t` is on the 64-bit desktops DRL is built for, but not on wasm32 (32 bits): `wasm-ld` reported signature mismatches for `lua_tointeger` and `lua_pushinteger`, which would trap when called.

**What:** `LUA_INTEGER` is `long long`, so Lua and the game agree, and integers behave as on the desktop builds. **Gameplay:** none (it makes WebAssembly match the desktop).
