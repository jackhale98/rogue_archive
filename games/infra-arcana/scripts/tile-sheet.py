#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Puts upstream's map tiles into one picture, for the page to draw (adapter/tiles.ts).

    tile-sheet.py <upstream checkout> <tiles.png>

Upstream has a file for each tile, 20 by 20 pixels in black and white only (its
io.cpp insists on that), and gives them their colours as it draws. The sheet
has 16 in a row, in the order of gfx::TileId, whose numbers the frames carry
(port/host.hpp). It is written uncompressed, so that it is the same file
whatever zlib the build machine has.
"""
import re
import struct
import sys
import zlib
from pathlib import Path

SIZE = 20
COLUMNS = 16


def chunks(data):
    at = 8
    while at < len(data):
        length, kind = struct.unpack(">I4s", data[at : at + 8])
        yield kind, data[at + 8 : at + 8 + length]
        at += 12 + length


def read_tile(path):
    """The tile as rows of booleans: white or not."""
    parts = list(chunks(path.read_bytes()))
    width, height, depth, colour, _, _, interlaced = struct.unpack(">IIBBBBB", dict(parts)[b"IHDR"])
    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[colour]
    if (width, height) != (SIZE, SIZE) or interlaced or depth not in (1, 8):
        sys.exit(f"error: {path.name} is not a plain picture of {SIZE} by {SIZE} pixels")
    raw = zlib.decompress(b"".join(body for kind, body in parts if kind == b"IDAT"))
    step = max(1, channels * depth // 8)
    stride = (width * channels * depth + 7) // 8
    palette = dict(parts).get(b"PLTE", b"")
    before = bytes(stride)
    rows = []
    for y in range(height):
        start = y * (stride + 1)
        method, line = raw[start], bytearray(raw[start + 1 : start + 1 + stride])
        for i in range(stride):
            left = line[i - step] if i >= step else 0
            up = before[i]
            corner = before[i - step] if i >= step else 0
            if method == 1:
                line[i] = (line[i] + left) & 255
            elif method == 2:
                line[i] = (line[i] + up) & 255
            elif method == 3:
                line[i] = (line[i] + (left + up) // 2) & 255
            elif method == 4:
                guess = left + up - corner
                nearest = min((left, up, corner), key=lambda value: abs(guess - value))
                line[i] = (line[i] + nearest) & 255
        before = bytes(line)
        row = []
        for x in range(width):
            if depth == 1:
                pixel = [(line[x // 8] >> (7 - x % 8)) & 1]
                if colour == 0:
                    pixel = [pixel[0] * 255]
            else:
                pixel = list(line[x * channels : (x + 1) * channels])
            if colour == 3:
                pixel = list(palette[pixel[0] * 3 : pixel[0] * 3 + 3])
            elif colour in (4, 6) and pixel.pop() != 255:
                sys.exit(f"error: {path.name} has a pixel that can be seen through")
            if set(pixel) not in ({0}, {255}):
                sys.exit(f"error: {path.name} has a pixel that is neither black nor white")
            row.append(pixel[0] == 255)
        rows.append(row)
    return rows


def tile_files(source):
    """The tiles' file names, by their number in gfx::TileId."""
    header = (source / "include/gfx.hpp").read_text()
    body = re.search(r"enum class TileId\s*\{(.*?)\}", header, re.S).group(1)
    names = [name.strip() for name in re.sub(r"//.*", "", body).split(",") if name.strip()]
    if names.pop() != "END" or any("=" in name for name in names):
        sys.exit("error: gfx::TileId is not a plain list any more")
    table = dict(re.findall(r'\{gfx::TileId::(\w+), "([^"]+)"\}', (source / "src/gfx.cpp").read_text()))
    return [table[name] for name in names]


def main():
    source, out = Path(sys.argv[1]), Path(sys.argv[2])
    files = tile_files(source)
    height = -(-len(files) // COLUMNS) * SIZE
    stride = COLUMNS * SIZE // 8
    lines = [bytearray(stride) for _ in range(height)]
    for number, name in enumerate(files):
        top, left = number // COLUMNS * SIZE, number % COLUMNS * SIZE
        for y, row in enumerate(read_tile(source / "installed_files/gfx/tiles/20x20" / name)):
            for x, white in enumerate(row):
                if white:
                    lines[top + y][(left + x) // 8] |= 128 >> (left + x) % 8
    pixels = b"".join(b"\0" + bytes(line) for line in lines)
    if len(pixels) > 0xFFFF:
        sys.exit("error: the sheet no longer fits one block")
    # One stored (uncompressed) block.
    stream = (
        b"\x78\x01\x01"
        + struct.pack("<HH", len(pixels), len(pixels) ^ 0xFFFF)
        + pixels
        + struct.pack(">I", zlib.adler32(pixels))
    )
    png = b"\x89PNG\r\n\x1a\n"
    header = struct.pack(">IIBBBBB", COLUMNS * SIZE, height, 1, 0, 0, 0, 0)
    for kind, body in ((b"IHDR", header), (b"IDAT", stream), (b"IEND", b"")):
        png += struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    out.write_bytes(png)
    print(f"Put {len(files)} tiles into {out.name}")


main()
