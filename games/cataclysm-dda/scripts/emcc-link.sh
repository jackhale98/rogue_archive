#!/usr/bin/env bash
# Linker used for upstream's `make NATIVE=emscripten` (as LD): em++, which the
# pinned Emscripten needs to link C++ (upstream's emcc did with 3.1.51).
# Upstream's link command and flags are kept, with two replaced (PORTING.md,
# "Memory"):
#
# - Asyncify by JSPI (JavaScript Promise Integration): the browser suspends the
#   game while it waits, instead of every function on the way being rewritten
#   to save and restore itself. The module is about a third of the size.
# - JavaScript exceptions by WebAssembly's own, which JSPI needs
#   (emcc-compile.sh).
#
# build.sh adds Rogue Archive's object and flags (the page's module interface,
# the link-time wrappers, the data package loader) in a response file named by
# RA_LINK_RSP.
args=()
for arg in "$@"; do
  case "$arg" in
    -fexceptions) args+=(-fwasm-exceptions -sSUPPORT_LONGJMP=wasm) ;;
    -sASYNCIFY) args+=(-sJSPI) ;;
    -sASYNCIFY_STACK_SIZE=*) ;;
    *) args+=("$arg") ;;
  esac
done
exec em++ "${args[@]}" "@${RA_LINK_RSP:?build.sh sets RA_LINK_RSP}"
