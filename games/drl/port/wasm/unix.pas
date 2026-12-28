{ SPDX-License-Identifier: GPL-2.0-only }
{ FreePascal's Unix unit for wasip1, which has none. The WebAssembly build is
  compiled as a Unix one (-dUNIX), so that FPC Valkyrie takes the code paths
  of its Linux build (the curses console, dlopen) without patches; these are
  the names Valkyrie's and DRL's Unix code paths use from it. }
unit unix;

{$mode objfpc}

interface

type
  { In the SDL bindings' declarations (wasm32's C ABI). }
  size_t = LongWord;

{ Flushes a file to storage (vlog), on WASI's fd_sync. }
function FpFsync(fd: LongInt): LongInt;
{ Runs a shell command: there is no shell. DRL's only one opens a web page
  (xdg-open and its address), which the page does (port/host.js ra_open_url). }
function fpSystem(const Command: RawByteString): LongInt;

implementation

uses wasiapi;

function FpFsync(fd: LongInt): LongInt;
begin
  if __wasi_fd_sync(fd) = __WASI_ERRNO_SUCCESS then Result := 0 else Result := -1;
end;

procedure ra_open_url(url: PAnsiChar); cdecl; external name 'ra_open_url';

function fpSystem(const Command: RawByteString): LongInt;
const
  Open = 'xdg-open ';
begin
  if Copy(Command, 1, Length(Open)) = Open then
  begin
    ra_open_url(PAnsiChar(Copy(Command, Length(Open) + 1, Length(Command))));
    Exit(0);
  end;
  { As when the command is not found. }
  Result := 127 shl 8;
end;

end.
