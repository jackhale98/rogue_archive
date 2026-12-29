# Infra Arcana patches

**None.** The port compiles pinned upstream source unmodified. It adds its own files for drawing, input and sound (`port/io.cpp`, `port/audio.cpp`) in place of upstream's `src/io*.cpp` and `src/audio.cpp`, and puts wrappers in front of a few functions when it links (`IA_WRAPPED` in `scripts/sources.sh`).

If a patch ever becomes necessary:

- Name it `NNNN-short-description.patch` (applied in order by `scripts/sources.sh`).
- Add a section here: why it exists, whether it touches gameplay (it must not), the test demonstrating the need, and any upstream issue or merge request that could remove it.
- Keep platform changes separate from anything else.
