{ SPDX-License-Identifier: GPL-2.0-only }
{ FreePascal's Unix unit for wasip1, which has none (see baseunix.pas): the
  names FPC Valkyrie's and DRL's Unix code paths use from it. }
unit unix;

{$mode objfpc}

interface

uses baseunix;

type
  size_t = baseunix.size_t;
  ssize_t = baseunix.ssize_t;

{ Flushes a file to storage (vlog, in Valkyrie's development branch). }
function FpFsync(fd: LongInt): LongInt;
{ Runs a shell command: there is no shell. DRL's only one opens a web page
  (xdg-open and its address), which the page does (port/host.js ra_open_url). }
function fpSystem(const Command: RawByteString): LongInt;

implementation

function FpFsync(fd: LongInt): LongInt;
begin
  Result := baseunix.FpFsync(fd);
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
