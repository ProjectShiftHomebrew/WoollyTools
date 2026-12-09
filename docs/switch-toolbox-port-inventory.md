# Switch Toolbox → Switch WebBox port inventory

Source: `attached_assets/Switch-Toolbox-master_*.zip` (KillzXGaming, archived).
Switch Toolbox defines **139 file formats** (`IFileFormat` classes), **16 compression
formats** (`ICompressionFormat`), plus per-format editor features (menus, editors, importers).

Status: **Done** = opens and the editing Switch Toolbox offers works in the browser ·
**Partial** = opens/views but some Switch Toolbox editing is missing · **Missing** = not ported.
"(view)" means Switch Toolbox itself only previews that format.

## Compression (16)
All codecs are in `web/compression.js`; compressed files open as a one-file archive that
recompresses on rebuild, and the sidebar "Compression tool" mirrors Switch Toolbox's
Tools → Compression menu.

| Format | Status |
|---|---|
| Yaz0 / SZS | Done (real LZ encoder, was literal-only) |
| LZ77 (LZ10/LZ11, Wii `.lz`, `LZ77` magic) | Done |
| Yay0 | Done (Switch Toolbox's own Yay0 is a stub) |
| MIO0 | Done (Switch Toolbox's own MIO0 is a stub) |
| Zlib | Done |
| Gzip / ZlibGZ | Done |
| LZ4 frame | Done |
| LZ4F (size-prefixed `.cmp`) | Done |
| Zstd (`.zs`, `.zst`) | Done |
| Zstd Kirby `.cmp` | Done |
| ZCMP `.cmp` | Done |
| LZSS | Done (also compresses; Switch Toolbox cannot) |
| LZMA | Done |
| BPE (Good-Feel) | Done (inside GFA) |
| MeshCodec `MCPK` | Done |
| MtaCustomCmp `.cbtx` (Mario Tennis Aces) | Blocked: Switch Toolbox calls a closed native DLL (LibTennis64.dll); its C# fallback is unfinished |

## Archives
New archive formats live in `web/switch-archives-extra.js`. They were checked only against files built from the Switch Toolbox layouts, not real game files.

| Format | Status |
|---|---|
| SARC / SZS | Done |
| U8 / ARC | Done |
| GFA (Good Feel) | Done |
| BEA | Done |
| NARC | Done (named and nameless NitroFS; nested folders rebuild, which Switch Toolbox refuses) |
| RARC / CRAR | Done |
| DARC | Done (also rebuilds; Switch Toolbox is read-only) |
| LZARC | Done (read-only, as in Switch Toolbox) |
| LZS | Missing |
| TMPK | Done |
| APAK | Done |
| PKG (Metroid Dread) | Done (hash list names, CRC64 for new files) |
| VIBS (Joy-Con vibration) | Done |
| WTA | Done (read-only, as in Switch Toolbox) |
| GFPAK | Missing |
| ME01 / SA01 | Done |
| NXARC | Done (read-only, as in Switch Toolbox) |
| ZIP | Missing |
| PKZ / DAT (Platinum) | Missing |
| BNR (Wii banner) | Missing |
| SDF (Snowdrop) | Missing |
| TRPAK | Missing |
| PAC (MKAGPDX) ×2 | Missing |
| Sonic Racing: GameDataToc, SP2, SPC, SWU | Missing |
| GAR (Grezzo) | Missing |
| LINKDATA (FE Three Houses) | Missing |
| PACx (Hedgehog) | Missing |
| DKCTF PAK | Missing |
| IGA PAK (Crash) | Missing |
| LM2/LM3/Punch-Out dictionaries | Missing |
| HW bin.gz | Missing |

## Textures
| Format | Status |
|---|---|
| BNTX | Done |
| GTX | Done |
| DDS | Done |
| BFLIM (Wii U, 3DS) | Partial (view; replace missing) |
| BCLIM | Missing |
| XTX | Missing |
| NUTEXB | Missing |
| NUT | Missing |
| BTI | Missing |
| TPL | Missing |
| TEX (3DS, ×3 variants) | Missing |
| CTPK | Missing |
| TXTG | Missing |
| MTXT | Missing |
| TVOL | Missing |
| WTB | Missing |
| ASTC | Missing |
| TGA | Missing |
| G1T | Missing |
| CTXB | Missing |
| IGZ textures | Missing |
| TXE (Pikmin) | Missing |
| DKCTF TXTR | Missing |
| Strikers RLT | Missing |

## Audio
| Format | Status |
|---|---|
| BARS / BFGRP / BFSAR | Partial (extract waves; no rebuild) |
| BFWAV, BFSTM, BCSTM, BCWAV, BRSTM, BRWAV | Partial (server conversion only) |
| IDSP, HPS, WAV, MP3, OGG | Missing |
| PCK, BARSLIST | Missing |

## Layout / UI
| Format | Status |
|---|---|
| BFLYT / BFLAN | Done |
| BCLYT / BCLAN (3DS) | Missing |
| BRLYT / BRLAN (Wii) | Missing |
| BLO (GameCube) | Missing |

## Models / scenes
| Format | Status |
|---|---|
| BFRES view (models, textures, FSKA) | Done |
| BFRES editing: model import (DAE/FBX/OBJ/CSV), material editor, object add/delete/replace, bone editing, all animation types (SRT/param/pattern/visibility/shape/scene), export/import sub-sections | Missing |
| BCH / BCRES | Missing |
| BMD / BDL | Missing |
| CMB, CSAB, ZSI | Missing |
| GMX | Missing |
| GFBMDL, GFBANM, GFBANMCFG, TRANM | Missing |
| G1M | Missing |
| HedgeModel | Missing |
| MDL (LM1), MT Model, HSF, MOD (Pikmin) | Missing |
| MKAGPDX / LM2 Arcade models | Missing |
| Strikers RLG / SAnim | Missing |
| DKCTF CMDL | Missing |
| CSV models | Missing |

## Data / text
| Format | Status |
|---|---|
| BYAML / BYML | Done |
| AAMP | Done |
| BCSV | Done |
| MSBT | Done |
| MSBP | Done (view) |
| KCL | Done |
| BSON (Good Feel) | Done |
| MAPBIN | Done |
| FSEQ | Done |
| BSMAT | Missing |
| NKN CSV | Missing |
| NLOC | Missing |
| LUAC | Missing |
| DKCTF MSBT | Missing |
| XLINK | Missing |
| Course MapCamera | Missing |
| TPHD file-size table | Missing |

## Effects / fonts / shaders
| Format | Status |
|---|---|
| PTCL | Partial (colors + texture replace) |
| EFCF effect table | Missing |
| EFF (Namco) | Missing |
| BFFNT / BCFNT / BRFNT | Partial (Cafe only) |
| BFTTF | Missing |
| BFSHA, BNSH, SHARC, SHARCFB, NUSHDB, NVNSH | Missing (view) |

## ROM / disc
| Format | Status |
|---|---|
| GameCube ISO | Missing |
| 3DS NCSD, NCCH, RomFS | Missing |
