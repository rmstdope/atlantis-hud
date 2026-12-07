# Atlantis Little Helper map fixtures

A map exported by **Atlantis Little Helper** (ALH, the "AH" client: its own source files are named
`ah*.cpp`) from its *Export Hexes* dialog. `CAhApp::ExportHexes` and `CAtlaParser::SaveOneHex`
(`ahapp.cpp` and `atlaparser.cpp` in `Atlantis-PBEM/Atlantis-Little-Helper`) write it: for each hex
the region's stored description (its header line, underline and attribute lines, up to but not
including `Exits:`), a `Products:` line composed again from the parsed products — so a hex carries
the game's products line twice — then `Exits:` and the exits, then the unit lines and the
structures.

By default it has **no report header and no turn stamp**, so the file names neither a faction nor a
turn. Ticking *Include turn no for ACL* in that dialog welds an AtlaClient stamp (`;<turn>`) onto
the first underline of each hex instead, and such a file is an AtlaClient map
(`tests/fixtures/atlaclient/`).

They live here rather than in `tests/fixtures/reports/` for the reason the AtlaClient maps do: an
ALH map is not a turn report, and every guard over that directory lists `.rep` files only.

## The fixtures

| file | hexes | good for |
|---|---|---|
| `alh-export.txt` | 2 | the default export: no header, no stamp, units and a structure in one hex, none in the other |

## Where it came from

**Built, not captured** (ah-9aa9o): no ALH export was attached to gh-2064. It is laid out line for
line as `SaveOneHex` writes one, from two region blocks of the committed report
`tests/fixtures/reports/neworigins-3.0.0-g7-f95-t71.rep` — swamp (10,50) and ocean (26,52). Replace
or add a captured export when a player shares one.
