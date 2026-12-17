# Switch Toolbox → Switch WebBox port inventory

Source: `attached_assets/Switch-Toolbox-master_1793629081732.zip` (KillzXGaming, archived).
The archived source defines **139 file-format classes** (`IFileFormat`) and **16
compression-format classes** (`ICompressionFormat`), plus per-format editor features
(menus, editors, importers). Related platform variants are grouped in the tables below;
the source class count is a reconciliation baseline, not a claim that every class has
its own browser parser.

Status uses five release-gate terms: **supported** means the stated operation is
implemented and has the cited automated evidence; **partially supported** means only
the operations and variants named in the row are supported; **view-only** means
inspection, preview, or extraction without a rebuild; **blocked** means a dependency
or safety limit prevents a safe operation; **unsupported** means no browser handler
exists. Existing labels map as follows: “Done” → supported; “Partial” → partially
supported; “Read-only” → view-only; “Missing” → unsupported. Synthetic fixtures
establish only the tested layout and operation, not compatibility with every
real-world variant.

## Compression (16 source classes)
The browser registry in `web/compression.js` has 17 detection/encoder entries because
the source LZ77 family is split into separate Wii, LZ10, LZ11, and `LZ77`-magic paths.
The 16 source classes are reconciled below; MtaCustomCmp is intentionally blocked and
has no browser handler. Supported compressed files open as a one-file archive that
recompresses on rebuild, and the sidebar “Compression tool” mirrors Switch Toolbox's
Tools → Compression menu.

| Format | Status |
|---|---|
| Yaz0 / SZS | Read/decompress/edit/rebuild (real LZ encoder) |
| LZ77 (LZ10/LZ11, Wii `.lz`, `LZ77` magic) | Read/decompress/edit/rebuild |
| Yay0 | Read/decompress/edit/rebuild |
| MIO0 | Read/decompress/edit/rebuild |
| Zlib | Read/decompress/edit/rebuild |
| Gzip / ZlibGZ | Read/decompress/edit/rebuild |
| LZ4 frame | Read/decompress/edit/rebuild |
| LZ4F (size-prefixed `.cmp`) | Read/decompress/edit/rebuild |
| Zstd (`.zs`, `.zst`) | Read/decompress/edit/rebuild |
| Zstd Kirby `.cmp` | Read/decompress/edit/rebuild |
| ZCMP `.cmp` | Read/decompress/edit/rebuild |
| LZSS | Read/decompress/edit/rebuild (extra: Switch Toolbox cannot compress) |
| LZMA | Read/decompress/edit/rebuild |
| BPE (Good-Feel) | Read/decompress/edit/rebuild inside GFA |
| MeshCodec `MCPK` | Read/decompress/edit/rebuild |
| MtaCustomCmp `.cbtx` (Mario Tennis Aces) | Blocked: closed `LibTennis64.dll`; Switch Toolbox's C# fallback is unfinished |

Evidence: `web/compression.test.js` iterates every browser registry entry and checks
compress → detect → decompress round trips for varied synthetic payloads; it also
cross-checks Yaz0 and Nintendo LZ outputs against independent decoders. The offline
browser smoke additionally compresses and decompresses a synthetic Yaz0 file through
the standalone UI. These checks do not test every game-specific header variant.

## Archives
New archive formats live in `web/switch-archives-extra.js`. They were checked only against files built from the Switch Toolbox layouts, not real game files.

| Format | Status |
|---|---|
| SARC / SZS | Read/edit/rebuild |
| U8 / ARC | Read/edit/rebuild |
| GFA (Good Feel) | Read/edit/rebuild |
| BEA | Read/edit/rebuild |
| NARC | Read/edit/rebuild (named and nameless NitroFS; nested-folder writer is browser-specific) |
| RARC / CRAR | Read/edit/rebuild |
| DARC | Read/edit/rebuild (Switch Toolbox itself is read-only) |
| LZARC | Read-only |
| LZS | Read-only fixed-record table; malformed table and file ranges rejected |
| TMPK | Read/edit/rebuild |
| APAK | Read/edit/rebuild |
| PKG (Metroid Dread) | Read/edit/rebuild (hash list names; CRC64 for new paths) |
| VIBS (Joy-Con vibration) | Read/edit/rebuild |
| WTA | Read-only |
| GFPAK | Unsupported: source uses hash/path dictionaries and may require proprietary Oodle; no browser handler |
| ME01 / SA01 | Read/edit/rebuild |
| NXARC | Read-only |
| ZIP | Unsupported in the synchronous archive workbench; ZIP import/export elsewhere is not a nested archive reader |
| PKZ (Platinum) | Read-only; uncompressed entries work, Zstandard entries require the initialized Zstd runtime |
| DAT (Bayonetta) | Unsupported: separate title-specific layout, not the Platinum PKZ container |
| BNR (Wii banner) | Read-only U8/LZ-wrapped U8 contents from offset `0x600`; IMD5 wrappers remain unchanged |
| SDF (Snowdrop `.sdftoc`) | Blocked: name table may be zlib/LZ4/Zstd; file payloads reference separate package data |
| TRPAK | Blocked: proprietary Oodle-compressed entries and hashed names need external support |
| PAC (MKAGPDX `pack`) | Read-only |
| PACx (Hedgehog Engine) | Unsupported: multiple container generations, split records, and LZ4 chunk decoding are not ported |
| Sonic Racing `GameData.toc` | Unsupported as an archive: source only exposes a decrypted table view; no entry parser |
| Sonic Racing `SP2` / `SPC` | Blocked: CPU/GPU companion pair; source reader depends on the sibling file and is read-only |
| Sonic Racing `SWU` | Blocked: source reader needs a companion GPU file and is read-only |
| GAR / ZAR (Grezzo) | Unsupported: source reads selected Zelda/system variants but its save path is unfinished |
| LINKDATA (FE Three Houses) | Blocked: index records point into companion `DATA1.bin`; the index alone contains no payload bytes |
| DKCTF PAK | Read-only in Switch Toolbox; browser reader not ported |
| IGA PAK (Crash) | Read/rebuild in Switch Toolbox, but browser reader/writer not ported |
| LM2/LM3/Punch-Out dictionaries | Unsupported as standalone archives; source uses game-specific lookup structures and no generic archive reader |
| HW bin.gz | Unsupported: source expects a decompressed offset/size table; gzip plus platform-specific resource entries are not ported |

Evidence: `web/switch-toolbox-gfa.test.js` checks GFA header parsing, BPE rebuilds,
offsets, nested paths, mutations, and reopened output; `web/switch-toolbox-workbench.test.js`
and `web/switch-toolbox-browser.test.js` cover U8/ARC and SARC/SZS parsing, edits,
rebuilds, and malformed bounds; `web/switch-archives-extra.test.js` covers the listed
extra archive readers/writers and malformed records; `web/sarc-alignment.test.js`
checks the WASM SARC writer. `web/bea.test.js` covers BEA parsing/rebuild behavior.
The offline browser smoke opens, adds an entry to, rebuilds, and reopens synthetic
GFA, U8/LZ11 ARC, Yaz0/SZS, and SARC files. Formats marked blocked or unsupported are
not counted as passing parser coverage.

## Textures
The shared inspector connects completed codecs to the browser file tree and preview/export
surfaces. “Partial” describes the exact browser operations, not desktop Switch Toolbox parity.

| Format | Browser status | Switch Toolbox source behavior / limitation |
|---|---|---|
| BNTX | Done | Texture previews and supported replacement are browser-implemented; array/face work remains separate |
| GTX | Done | Browser preview/export and supported BFRES replacement use the local GTX engine |
| DDS | Done | Browser preview/export |
| BFLIM (Wii U, 3DS) | Partial (Wii U wrapped as GTX; 3DS preview) | Source previews and offers replacement; Wii U replacement is a separate task |
| BCLIM | Partial (3DS preview: L8, A8, LA4, LA8, HiLo8, RGB565, RGBX8, RGBA5551, RGBA4, RGBA8, ETC1/ETC1A4, L4/A4) | Source image editor is view-only; BC/sRGB/RGB10A2 variants are not decoded here |
| XTX | Partial (2D RGBA8 and BC1–BC5 preview/export as PNG; one image layer; ASTC/BC7 decoder not included) | Source decodes Tegra formats, exports textures, and supports replacement/editing |
| NUTEXB | Partial (RGBA8 and BC1–BC5 preview/export as PNG; one image layer; ASTC/BC7 decoder not included) | Source decodes Tegra formats and supports replacement/editing |
| NUT | Missing | Source reads multi-texture containers and supports viewing; no image edit flag |
| BTI | Missing (classic GX viewer task) | Source supports GameCube texture preview and replacement |
| TPL | Missing (classic GX viewer task) | Source reads multi-texture GX containers and exposes texture replacement/editing |
| TEX3DS raw `.tex` | Partial (base-level preview and same-size base-level PNG replacement for mapped uncompressed PICA formats; RGB8 unsupported) | Source exposes replacement; existing mip bytes stay unchanged; ETC replacement still needs a verified encoder |
| SIR0 texture wrapper | Missing | Source checks for an SIR0 signature but then reads raw TEX dimensions at byte zero; no valid fixture confirms the layout |
| MT `.tex` Switch variant | Missing | Source decodes Tegra formats and has a replacement entry point |
| CTPK | Partial (multi-image, single-face mapped PICA preview; base mip only) | Source reads multi-texture 3DS package for preview; texture wrappers are view-only |
| TXTG | Partial (Zstandard surface extraction as native-layout files and metadata; no PNG preview or replacement in the workbench) | Source previews and supports replacement/editing; browser leaves Tegra deswizzling and pixel-format decoding to a later local decoder integration |
| MTXT | Missing | Source wraps an XTX inside gzip and saves the container |
| TVOL | Missing | Source previews contained PC/Switch texture data; no image edit flag |
| WTB / WTP | Missing | Source reads WTA texture metadata and may require matching external `.wtp` data; no image edit flag |
| ASTC | Missing (separate ASTC/BC7 task) | Source has raw texture support, but this browser port does not decode ASTC |
| TGA | Partial (unpaletted true-color 16/24/32-bit and grayscale 8/16-bit; raw/RLE preview/export as PNG) | Source opens through its TGA image reader; source texture editor is view-only |
| G1T | Missing | Source previews extracted textures; texture wrappers are view-only |
| CTXB | Partial (3DS PICA base-level preview and same-size PNG replacement for supported single-level formats) | Source previews CTXB textures and exposes texture replacement/import; browser refuses payload-size changes and does not rebuild texture tables |
| IGZ textures | Missing | Source previews Switch textures and supports replacement/editing |
| TXE (Pikmin) | Missing (classic GX viewer task) | Source exposes texture replacement/editing for legacy GameCube texture data |
| DKCTF TXTR | Missing | Source reads internal compressed TXTR resources inside DKCTF containers; not a standalone texture converter |
| Strikers RLT | Missing (classic GX viewer task) | Source reads legacy GX texture families; wrappers are view-only |

`texture-legacy.js` readers are connected to the shared inspector and file tree. Generated PNG
children keep texture names under a `textures/` path; native TXTG surface files are explicitly
identified as unconverted bytes. `texture-legacy.test.js` uses synthetic fixtures for format
variants, malformed offsets, payload bounds, UI dispatch, and rebuild checks. CTXB uses the
existing CTR PICA decoder; RGBA replacement is limited to supported uncompressed, single-level
textures and must preserve the original payload size.
The synthetic RGBA8 replacement fixture reopens with at most one channel value of error.
TXTG exposes Zstandard-decoded surface bytes and channel/mip metadata; callers supply the
local Zstandard codec, and an optional native deswizzle/pixel decoder for visual previews.
Replacement requires every mip for one array level and fixed compressed-size slots. BCLIM
and CTPK use the existing CTR PICA decoder without changing source bytes. The bounded 3DS TEX
writer changes only base-image bytes, preserves the header and remaining payload, and refuses
ETC formats without an encoder. XTX and NUTEXB
read Tegra headers, mip tables, and supported tiled or tight-linear RGBA8 / BC1–BC5 levels.
These codecs do not change source bytes. Tegra arrays, non-2D XTX targets, ASTC, BC7, and
unknown formats remain explicit limitations. TGA reports its orientation and alpha behavior
and rejects palettes, interleaved rows, unsupported depths, and malformed RLE.

Evidence: `web/bntx.test.js`, `web/ctr-bflim.test.js`, `web/texture-legacy.test.js`,
`web/gtx.test.js`, `web/bc1.test.js`, and `web/gx-texture.test.js` test the named
preview, export, replacement, and refusal paths using synthetic buffers. Array/cube
layers, unsupported codecs, and unimplemented formats remain outside those passing
cases; the standalone offline browser smoke does not exercise texture previews or
replacement.

## Audio

Capability key: **parse** = container/header fields are read; **resolve** = named tracks or companion references are mapped; **play** = decodable locally or playable by the browser; **convert** = PCM/WAV conversion; **extract** = child payload files; **replace** = replace an existing payload; **rebuild** = write a complete edited container. “No” means unsupported, not inferred from a file extension. Tests use synthetic fixtures only.

| Family | Parse | Resolve | Play | Convert | Extract | Replace | Rebuild / limits |
|---|---|---|---|---|---|---|---|
| BARS | Header, endian, AMTA, offsets | AMTA names and indexed assets | FWAV/CWAV/FSTM/CSTM local decoder; RSTM/RWAV raw only | Those four Nintendo containers to WAV | Named audio/metadata; unknown payloads as `.dat` | FWAV/CWAV/FSTM/CSTM only; shared payloads refused | Rebuilds a replacement and relocates offsets; no add/delete or unknown-codec conversion |
| BFGRP | INFO/FILE records | Numeric file and archive indices; no semantic track names | Embedded supported Nintendo children via existing decoders | Child containers supported by the bulk converter | Recognized and unknown payloads | No | No; source reader itself is read-only |
| BFSAR | STRG/INFO/FILE sections | Named sound, bank, group, and wave references where present | FWAV/CWAV/FSTM/CSTM children | Those four containers to WAV | Raw sections and recognized FILE-pool assets | Matching FWAV/CWAV/FSTM/CSTM | Replaces in-place or appends only when FILE is final; no general section growth/rebuild |
| BFWAR / BCWAR | INFO/FILE wave archive | Indexed wave references | FWAV/CWAV children | Supported wave to WAV | Wave payloads | Matching FWAV/CWAV | In-place or final FILE-section append only |
| FWAV / BFWAV, CWAV / BCWAV | Header, channels, rate, loop, PCM8/16, DSP/IMA codec metadata | Single wave | PCM8/16, DSP-ADPCM, IMA-ADPCM decoder | Supported codecs to PCM WAV | N/A | No UI-level IMA replacement; existing editor supports PCM16/DSP paths | Builder writes DSP-ADPCM or PCM16; no IMA encoder |
| FSTM / BFSTM, CSTM / BCSTM | Header, blocks, channels, rate, loop, codec metadata | Single stream | PCM8/16, DSP-ADPCM, IMA metadata/decoder | Supported codecs to PCM WAV | N/A | Existing editor accepts DSP-ADPCM stream replacement | Builder writes DSP-ADPCM; no general codec-preserving stream writer |
| RSTM / BRSTM, RWAV / BRWAV | Recognized by BARS and existing server converter; no browser metadata parser | No local track table | Server conversion path only | Supported server converter inputs to WAV | Raw from BARS, otherwise no local extraction | No | No local builder |
| IDSP | Header, per-channel DSP coefficients/context, interleave, sample and loop fields | Per-channel metadata | Local DSP-ADPCM decode | Local WAV conversion; keeps safe source stem | N/A | No editor replacement flow | Local IDSP builder from PCM; no container-editor integration yet |
| HPS | Header, linked blocks, per-channel DSP contexts and loop target | Block chain and channels | Local DSP-ADPCM decode | Local WAV conversion | N/A | No editor replacement flow | Local HPS builder from PCM; loop points must align to block boundaries |
| PCK (AKPK) | Version 1/2 header, languages, companion-bank IDs, sound records and offsets | Hash-derived `.wem` filenames and language IDs; companion BNK files matched by their BKHD bank IDs | Wwise PCM WEM payloads convert to same-basename WAV files with codec, channel, rate, bit-depth, sample-count, and duration metadata; original WEM bytes remain available | Browser decoding supports PCM; ADPCM, XMA, Vorbis, AAC, ATRAC9, Opus, and unknown codecs are reported and retained | Extracts named WEM files and adds WAV files for supported PCM sounds | Version 1 existing sound payloads only | Version 1 replacement rebuild; version 2 extract-only; no add/delete or companion-bank editing |
| BARSLIST (ARSL) | 16-byte header and byte order only | No | No | No | No | No | No; Switch Toolbox source does not parse records or define companion resolution |
| WAV | RIFF chunks, PCM/float samples, channel count and rate | Single recording | Browser-native playback | PCM/float decode and PCM WAV encode | N/A | N/A | Writes PCM WAV |
| MP3 / OGG | No local metadata parser | No | Browser-native playback when supported | No local converter | N/A | N/A | No local builder |

PCK sound names follow Switch Toolbox's hexadecimal hash naming. Companion bank references are matched only against the bank ID in a supplied Wwise `BKHD` chunk; filenames are not used to infer a match. PCM sounds gain same-basename WAV outputs and remain alongside their original WEM bytes. Missing banks, empty sample data, malformed WEM data, and codecs without a browser decoder are reported without changing source bytes. The handler refuses malformed records or unsupported PCK v2 rebuilding. BARSLIST's archived handler only reads the fixed header and leaves its load/save methods empty, so this port reports that limitation without guessing a record layout.

The browser workbench exposes PCK WEM/WAV children and safe version-1 existing-sound replacement; other PCK versions or layouts remain extraction-only. IDSP/HPS files decode locally to a playable WAV child, but the original containers are not rebuilt from edits. BARSLIST opens as an explicit header-only read-only resource.

Evidence: `web/bars.test.js`, `web/bfsar.test.js`, `web/nintendo-audio.test.js`,
`web/switch-audio-preview.test.js`, and `web/switch-toolbox-browser.test.js` cover
the specific parse, decode, extract, and replacement paths named above with synthetic
audio. The offline browser smoke checks BARSLIST's read-only explanation but does not
play or convert audio.

## Layout / UI
| Format | Status |
|---|---|
| BFLYT / BFLAN | Done |
| BCLYT / BCLAN (3DS) | Partial (layout panes/material names/text and animation keyframes; fixed-layout pane and keyframe edits) |
| BRLYT / BRLAN (Wii) | Partial (layout panes/material names/text and animation keyframes; fixed-layout pane and keyframe edits) |
| BLO (GameCube) | Partial (view-only pane summaries; Switch Toolbox's Save method is empty) |

Evidence: `web/cafe-layout.test.js` and `web/bflan-preview.test.js` cover fixed-layout
edits and animation-keyframe inspection using synthetic data. The standalone offline
browser smoke does not open layout files.

## Models / scenes

The archived Switch Toolbox source contains native handlers for the formats below,
but those handlers are not browser support. The browser model path is intentionally
limited to the versioned Wii U BFRES subset described here; no other model family
is detected, previewed, or rebuilt by Switch WebBox.

| Format | Status |
|---|---|
| Wii U BFRES 2.x model view | Partial — big-endian model, shape, material-name, and bone data; no 2.x mesh import |
| Wii U BFRES 3.x model view | Partial — big-endian model, shape, material, bone, and geometry preview |
| Wii U BFRES FSKA animation preview | Partial — BFRES 3.x only; preview/sample tracks, no animation edits |
| Wii U BFRES OBJ/GLB export | Partial — geometry and names; GLB keeps reference bones/material extras, not BFRES animation, skin bindings, or texture images |
| Wii U BFRES GLB geometry import | Partial — 3.x static unskinned shapes only; matching shape/material names and vertex counts; appends changed index data via existing pointer fields; rejects added/deleted shapes, skinning, changed bones/materials, unsupported attributes/layouts, and out-of-bounds edits |
| Switch BFRES | Missing — little-endian Switch model layouts are not decoded by the Cafe reader |
| BFRES materials, bones, and animation editing | Missing — material/bone fields are read-only; GLB/OBJ do not write BFRES animation tracks |
| BFRES section/subfile import or rebuild | Missing — only indexed payload extraction and compatible texture payload replacement exist |
| BCH / BCRES | Missing — archived source uses SPICA H3D/CGFX handlers; no browser parser or converter |
| BMD / BDL | Missing — archived source uses SuperBMD/J3D; no browser parser or converter |
| CMB | Missing — archived source has a Grezzo model handler; no browser parser or converter |
| CSAB | Missing — archived source has a Grezzo animation handler; no browser parser or converter |
| ZSI | Missing — archived source has a Grezzo scene handler; no browser parser or converter |
| GMX | Missing — archived source previews the format and exports DAE; no browser parser or converter |
| GFBMDL | Missing — archived source reads Game Freak FlatBuffer model data; no browser parser or converter |
| GFBANM | Missing — archived source reads Game Freak animation data; no browser parser or converter |
| GFBANMCFG | Missing — archived source reads Game Freak animation configuration; no browser parser or converter |
| TRANM | Missing — no browser format reader or converter |
| G1M | Missing — archived source has chunked model/skeleton support; no browser parser or converter |
| HedgeModel | Missing — archived source only identifies the header family; no browser model reader |
| MDL (LM1, Luigi's Mansion) | Missing — no browser reader |
| MT Model | Missing — archived source has a game-specific model handler; no browser reader |
| HSF | Missing — no browser reader |
| MOD (Pikmin) | Missing — no browser reader |
| MKAGPDX model | Missing — no browser reader |
| LM2 Arcade model | Missing — no browser reader |
| Strikers RLG | Missing — archived source has a game-specific model handler; no browser reader |
| Strikers SAnim | Missing — archived source has animation data support; no browser reader |
| DKCTF CMDL | Missing — archived source has a game-specific model handler; no browser reader |
| CSV models | Missing — no browser model importer or exporter |

BFRES model reader version gate: big-endian Wii U/Cafe 2.x and 3.x. Model geometry
exports as OBJ/GLB. FSKA preview is 3.x only. GLB geometry import is restricted to
static Wii U BFRES 3.x and is not a full BFRES writer: it preserves existing model,
material, bone, and pointer layouts, and changed index buffers are appended through
existing pointers. Full section relocation, RLT/runtime validation, topology changes
that require new shapes or vertex counts, skinning changes, material edits, bone
edits, and animation import/export remain unsupported. Only synthetic fixtures and
the project’s optional lawfully supplied Yoshi’s Woolly World fixtures exercise the
reader; no commercial dump is part of the committed test suite.

Evidence: `web/bfres-model.test.js`, `web/glb-export.test.js`, and
`web/bfres-mesh-inject.test.js` cover the constrained Wii U BFRES reader/export/import
paths with synthetic fixtures. Nine real-YWW-fixture BFRES tests were skipped in this
gate because the local YWW dump was not present. The standalone offline browser smoke
does not exercise BFRES.

### BFRES parity and operation limits

The archived reference has Wii U and Switch BFRES readers/writers, model import
settings, FMAT/FSHP/FSKL editors, and several animation handlers. The browser version
does not claim parity with those native editors:

| Capability | Archived Switch Toolbox | Browser Switch WebBox |
|---|---|---|
| Read/model view | Wii U and Switch handlers with version-specific resource libraries | Big-endian Wii U/Cafe 2.x and 3.x only; unsupported major versions and byte orders are rejected |
| Mesh preview | Native model renderer and model import/export tools | Geometry, normals, UVs, shape/material names, and skeleton pose preview when decoded |
| Material view/edit | FMAT/material editors and texture/sampler fields | Read-only parsed material names, sampler/albedo references, and supported parameters; no BFRES material writes |
| Bone view/edit | FSKL/skeleton editor | Bone names, hierarchy, transforms, rigid/smooth pose preview; no bone writes |
| Animation | Multiple skeletal, material, visibility, shape, and scene animation handlers | FSKA skeletal preview/sampling for 3.x only; no other animation families and no animation writes |
| Geometry export | Generic model export plus format-specific tools | OBJ and GLB; posed geometry is baked, animation tracks and skin bindings are omitted |
| Geometry import | DAE, FBX, OBJ, and CSV model import workflows | GLB only, static and unskinned, Wii U 3.x only; fixed shape/material/vertex identities |
| Structural edits | Model/section edits through the native resource writer | No add/delete/replace models or shapes; no section import/export or full rebuild |

The fixed-layout GLB import can update supported position/normal/UV attribute bytes
and replace triangle index payloads through existing relative-pointer fields. It
checks the reopened BFRES after writing. It refuses changes that require new vertex
buffers, model/shape records, material or bone rewrites, skinning changes, unsupported
attribute layouts, or stale bounds. Although the reference writer supports more, this
browser writer has not verified RLT rebuilding or target-runtime behavior, so the
limited import must not be presented as general BFRES editing.

The remaining rows in the model table are assessed as separate file families. The
archived source identifies distinct handlers for them, but the browser artifact has
no corresponding readers or converters. Formats with game-specific external
dependencies, proprietary layouts, or only a source handler remain explicitly
Missing until an isolated browser implementation passes synthetic round-trip and
malformed-input tests.

## Data / text
| Format | Status |
|---|---|
| BYAML / BYML | Done |
| AAMP | Done |
| BCSV | Done |
| MSBT | Done |
| MSBP | Done (view) |
| KCL | Done |
| BSON (Good Feel) | Partial (parse/edit/rebuild supported JSON values; preserve typed binary and null; exact-byte binary preview/download; local-file binary replacement is not verified here) |
| MAPBIN | Done |
| FSEQ | Done |
| BSMAT | Done (typed uniforms, known/unknown enum values, reserved and trailing bytes preserved) |
| NKN CSV | Done (AES-CBC UTF-8 CSV edit/rebuild; 128-byte zero padding) |
| NLOC | Done (UTF-16LE/BE text editing; IDs and header fields retained) |
| LUAC | Partial (header inspection only; source decompiler requires external `unluac.jar`, no rebuild) |
| DKCTF MSBT | Partial (read-only wrapper/chunk extraction; no wrapper save implementation) |
| XLINK | Partial (read-only source tables; unsupported tables remain in original bytes) |
| Course MapCamera | Done (known 49-byte record edit/rebuild; trailing bytes retained) |
| TPHD file-size table | Done (ordered rows and duplicate paths preserved; rebuild writer added) |

The shared format panel exposes verified rebuilds for BSMAT, NKN, NLOC, Course MapCamera, and TPHD, and labels LUAC, XLINK, and DKCTF MSBT as read-only. BSMAT rejects unsupported uniform storage codes instead of guessing. NLOC and TPHD records remain ordered arrays so repeated IDs/paths are not collapsed by a map. All new format tests use synthetic binary fixtures; no commercial game dumps are included.

Evidence: `web/data-formats.test.js`, `web/byaml.test.js`, `web/aamp.test.js`,
`web/bcsv.test.js`, `web/msbt.test.js`, and `web/mapbin-visual-editor.test.js`
cover the described binary parse/edit/rebuild operations. BSON typed-value and
exact-byte preview/download checks are in `web/switch-toolbox-browser.test.js`,
`web/switch-toolbox-workbench.test.js`, and the Rust BSON tests. The standalone
offline browser smoke exercises MSBT editing with control-token preservation and
NLOC rebuilding; its real-YWW MSBT fixture check was skipped because that fixture
was absent.

## Effects / fonts / shaders
| Format | Status |
|---|---|
| PTCL | Partial (colors + texture replace) |
| EFCF / EFCC effect table | Partial (metadata + safe numeric row edits in the shared panel; preserves strings and unknown bytes) |
| EFF (Namco) | Partial (extracts embedded VFXB child unchanged; platform simulation unavailable) |
| BFFNT (Cafe), BCFNT (CTR), BRFNT (Wii) | Partial (individual format/platform classification; sheet extraction; Cafe sheet preview and safe metrics/map edits) |
| BFTTF / BFOTF | Partial (decrypts embedded OpenType/TrueType font for raw export; no edit or font renderer) |
| BFSHA (Wii U FSHA 3.x) | Partial (metadata and native stage export; GPU shader recompilation unsupported) |
| BFSHA (Switch) | Identified only (Switch archive header; native BfshaLibrary parsing is not ported) |
| BNSH | Partial (metadata and raw stage/source export; GPU code is not disassembled or recompiled) |
| SHARC | Partial (source/program metadata and unchanged Shift-JIS source-byte export) |
| SHARCFB (Wii U) | Partial (program metadata and unchanged native GX2 binary export) |
| SHARCFB (Switch NX) | Identified only (variation payload layout is not decoded) |
| NUSHDB | Partial (program metadata and unchanged native payload export; Switch Toolbox's platform decompiler is unavailable) |
| NVNSH | Identified only (opaque native NVN binary; no valid browser shader preview) |

Evidence: `web/effect-font-shader.test.js`, `web/bffnt-preview.test.js`, and
`web/ptcl.test.js` cover the identified inspection and safe edit/export operations
with synthetic inputs. The two YWW PTCL fixture checks were skipped because the local
dump was not present; no standalone browser preview is claimed for these families.

## ROM / disc
| Format | Status |
|---|---|
| GameCube ISO / GCM | Partial (read-only FST file listing; 512 MiB workbench input limit) |
| 3DS NCSD, NCCH, ExeFS, RomFS | Partial (read-only unencrypted ExeFS and RomFS listings; NCCH decryption unavailable) |

See [disc and ROM reader notes](disc-rom-reader-notes.md) for the source comparison, supported cases, and safety limits.

Evidence: `web/switch-toolbox-browser.test.js` checks synthetic GameCube FST reading
and unencrypted 3DS NCCH/NCSD ExeFS/RomFS listings, lazy file ranges, and malformed
bounds. These are read-only checks, not tests of commercial images or encrypted
partitions.

## Source-class aliases not used as table labels

These archived source names map to the family rows above. This crosswalk prevents
human-readable labels from hiding a source class during the 139-class reconciliation.
The evidence references are family-level synthetic tests; a row that says “no browser
handler” is an inventory comparison, not a passing parser test.

| Archived source class | Gate status and exact browser operation / evidence |
|---|---|
| `DAT_Bayonetta` | Unsupported — no Bayonetta DAT parser; no browser test. Do not confuse it with the separate Platinum PKZ reader. |
| `MKGPDX_PAC` | View-only — read-only MKAGPDX PAC entries; `web/switch-archives-extra.test.js`. |
| `GameDataToc` | Unsupported as an archive — source table view is not a browser entry parser; no browser test. |
| `IGA_PAK` | Unsupported — no Crash IGA PAK reader or writer; no browser test. |
| `BinGzArchive` | Unsupported — no HW bin.gz resource reader; no browser test. |
| `IGZ_TEX` | Unsupported — no IGZ texture resource reader; no browser test. |
| `CsvModel` | Unsupported — no CSV model importer/exporter; no browser test. |
| `CModel` | Unsupported — no DKCTF model reader; no browser test. |
| `CTexture` | Unsupported — no DKCTF CTexture reader; no browser test. |
| `BXFNT` | Unsupported — no BXFNT bundle handler; separate BFFNT/BCFNT/BRFNT font operations are listed above and tested in `web/bffnt-preview.test.js`. |
| `LM1_MDL` | Unsupported — no LM1 MDL reader; no browser test. |
| `LM2_ARCADE_Model` | Unsupported — no LM2 Arcade model reader; no browser test. |
| `MKAGPDX_Model` | Unsupported — no MKAGPDX model reader; no browser test. |
| `MT_Model` | Unsupported — no MT model reader; no browser test. |
| `MT_TEX` | Unsupported — no MT `.tex` reader; no browser test. |
| `LM2_DICT`, `LM3_DICT`, `PO_DICT` | Unsupported as standalone archives — no browser readers for these game-specific lookup structures; no browser test. |
| `StrikersRLG`, `StrikersRLT`, `StrikersSAnim` | Unsupported — no Mario Strikers model, texture-wrapper, or animation handlers; no browser test. |
| `NLG_NLOC` | Supported — edit UTF-16LE/BE strings and rebuild while retaining IDs/header fields; `web/data-formats.test.js`; standalone browser rebuild is also tested. |
| `GCDisk` | Partially supported — read-only GameCube FST listing, lazy file reads, and bounds validation; `web/switch-toolbox-browser.test.js`. |
| `GTXFile` | Supported for the listed browser scope — texture preview/export and supported BFRES texture replacement; `web/gtx.test.js`, `web/bntx.test.js`, and `web/switch-toolbox-browser.test.js`. |
| `Course_MapCamera_bin` | Supported — edit known fixed-size records and rebuild while preserving trailing bytes; `web/data-formats.test.js`. |
| `TPFileSizeTable` | Supported — preserve ordered rows and duplicate paths when rebuilding; `web/data-formats.test.js`. |
