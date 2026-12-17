# Wii U extractor attributions

## SARC/SZS

The browser-side SARC/SZS reader is a JavaScript implementation of the format behavior documented by NWPlayer123's `SARCExtract.py` included in the supplied WiiUTools archive. That source states: “no rights reserved, feel free to do whatever.”

## BARS and BFGRP audio archives

The BARS and BFGRP readers are independent JavaScript implementations of the documented archive layouts. Format behavior was cross-checked against the supplied NinToolbox `lib-bars.c` (GPL-2.0-or-later) and Switch Toolbox `BFGRP.cs` / `AudioCommon.cs` (GPL-3.0). No C# or C parser implementation was copied into these readers.

## MSBP and FSEQ

The MSBP section and string-table reader follows the format structures in the supplied Switch Toolbox `MSBP.cs` (GPL-3.0). The FSEQ DATA-section reader follows the NintendoWare container layout documented in the supplied NinToolbox `lib-sequence.c` (GPL-2.0-or-later); the supplied Yoshi's Woolly World FSEQ fixtures were used for validation. These are independent JavaScript readers, not copied source.

## IPK

The browser-side IPK reader follows the entry layout used by NWPlayer123's `IPKExtract.py`, supplied in WiiUTools. The supplied script includes this permission and notice:

> Copyright (C) 2015, NWPlayer123  
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, pulverize, distribute, synergize, compost, defenestrate, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> If the Author of the Software (the "Author") needs a place to crash and you have a sofa available, you should maybe give the Author a break and let them sleep on your couch.
>
> If you are caught in a dire situation wherein you only have enough time to save one person out of a group, and the Author is a member of that group, you must save the Author.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO BLAH BLAH BLAH ISN"T IT FUNNY HOW UPPER-CASE MAKES IT SOUND LIKE THE LICENSE IS ANGRY AND SHOUTING AT YOU.

## RPX/RPL symbol parsing

The RPX/RPL symbol-section layout is based on the supplied WiiUTools `RPXTools/symbols.py` by NWPlayer123.

## RPX to ELF and C++ source

- [wiiurpxtool](https://github.com/0CBH/wiiurpxtool), copyright 2016 CBH, is used to decompress RPX/RPL files to ELF. It is licensed under GNU GPL version 3. The license text is included in [`licenses/GPL-3.0.txt`](./licenses/GPL-3.0.txt).
- Selected analyzer and C++ code-generator files from [nWiiURecomp](https://github.com/BlackLineInteractive/nWiiURecomp) are used to emit translated PowerPC blocks. Its CPU interpreter, RPX/ELF loader and Cafe runtime also power the YWW browser boot-debug probe. The supplied README declares GPL-3.0; its archive contained a 404 placeholder instead of a license file. The same GPL-3.0 license text is included above. The boot probe links a corresponding-source download beside its console; that bundle contains runtime source and browser changes, but no game code or assets.

Generated C++ is not a standalone executable or a playable browser game. It depends on the nWiiURecomp Cafe runtime, and unsupported blocks are listed in the generated conversion report.

## Good-Feel BSON JSON editor

The Good-Feel BSON reader and writer use a checked, typed implementation that preserves v2/v3 byte order, null nodes, and binary nodes. The `gfbson` Rust crate by Swiftshine, licensed under MIT, was consulted for format compatibility; its license is included at [`licenses/gfbson-MIT.txt`](./licenses/gfbson-MIT.txt).

## MSBT message extraction

The MSBT reader exports labeled message text, message IDs, section summaries, and the original bytes for messages containing control markers. Its section layout follows the MSBT structures in the supplied Switch Toolbox source and the attached MSBTConverter project. The attached MSBTConverter archive does not include its required `CLMS` git submodule, so its full YAML editing/round-trip application is not included; WoollyTools currently provides a tested, read-only JSON export.

## BFFNT font extraction

The BFFNT header, font metric, character-map, character-width, and sheet-offset parsing follows the format structures in the attached BFFNT Font Editor (MIT) and the supplied Switch Toolbox BXFNT reader. The MIT notice is included at [`licenses/bffnt-font-editor-MIT.txt`](./licenses/bffnt-font-editor-MIT.txt). WoollyTools exports metadata plus the original texture payloads. Wii U GX2 sheets remain in their original GPU layout and are not mislabeled as PNG; this is not the attached desktop editor's GUI or a full font re-import workflow.

## BFLIM texture conversion

The BFLIM footer/header reader follows the Wii U image structure used by Switch Toolbox's BFLIM reader. Supported GX2 image payloads are wrapped as a temporary GFD texture and decoded by the bundled GTX Extractor v5.4 (GPL-3.0; see the GTX license link in the app). Only RGBA8 and selected BC formats are enabled; other format IDs are rejected rather than exported as incorrect images. Temporary GFD/DDS files are removed after conversion.

## Nintendo 3DS BFLIM resources

The separate CTR BFLIM decoder follows the format mapping and 8×8 texture tiling from the supplied Switch Toolbox `BFLIM.cs` and `Swizzle_3DS.cs`, plus its ETC1/ETC1A4 block layout from `ETC1.cs` (GPL-3.0). The ETC1 block interpretation is based on the cited SPICA texture-compression implementation. The browser decoder handles the formats verified in the supplied Yoshi/Poochy resources and reports unverified/unsupported format IDs instead of guessing. This converts resources for inspection; it does not itself port the 3DS mode logic into the Wii U executable.

## BFLYT/BFLAN section extraction

The Cafe FLYT/FLAN header and top-level section boundaries follow the Switch Toolbox Wii U layout readers. WoollyTools exports the header and complete section bytes with offsets/sizes in JSON so the source can be reconstructed losslessly. BFLYT metadata includes pane transforms and text strings; BFLAN metadata decodes supported Constant, Step, and Hermite keyframes. This is not the Windows layout editor and does not render or re-import layouts or animations.

## BYAML/BYML preview and editing

The browser BYAML/BYML reader and conservative JSON-to-binary writer are JavaScript ports of the corresponding data logic in the supplied Switch Toolbox `BymlReader.cs`, `ByamlWriter.cs`, and `BYML.cs` sources. Switch Toolbox is licensed under GPL-3.0; the port is distributed under GPL-3.0, whose full text is included at [`licenses/GPL-3.0.txt`](./licenses/GPL-3.0.txt). The writer supports common strings, booleans, null, signed 32-bit integers, 32-bit floats, unsigned 32-bit values, signed/unsigned 64-bit integers, doubles, arrays, dictionaries, path arrays, and path-index references. Explicit typed scalars use JSON objects with `$byamlType` and `value` fields; 64-bit values outside JavaScript's safe integer range are decimal strings. Unsupported typed values are refused.

## AAMP parameter archives

The browser AAMP reader supports v1 and v2 archive trees, endian detection, scalar/vector values, strings, buffers, and curves. AAMP v1 trees can be edited as JSON and rebuilt in either byte order; v2 currently supports preview and JSON export only. Its layout was cross-checked against the supplied NinToolbox `lib-aamp.h` / `lib-aamp.c` and Switch Toolbox AAMP integration; the browser implementation is JavaScript and does not bundle either desktop parser.

## BFSAR audio-library extraction

The independent FSAR parser reads STRG name entries, INFO references, and embedded FILE-pool offsets to extract recognized Nintendo audio containers under their archive names. Its layout was checked against the user-provided NinToolbox BFSAR parser and sample; no NinToolbox C source is bundled. Unknown FILE-pool payloads are reported instead of being labeled as `.bin`.

## BFWAR/BCWAR wave extraction

The wave-table parser reads FWAR/CWAR INFO references and FILE-pool ranges, then extracts recognized FWAV/CWAV payloads with explicit extensions. It is independently implemented and validated against wave archives embedded in the supplied NinToolbox sample. The NinToolbox project is GPL-2.0; its source is used only as a format-layout reference and is not copied into WoollyTools.

## BFWAV audio decoding

WoollyTools invokes the separate [`vgmstream`](https://github.com/vgmstream/vgmstream) CLI installed from Nixpkgs to decode BFWAV to PCM WAV before the selected output conversion. The packaged project reports ISC, MIT, and BSD-2-Clause licenses; no vgmstream source is copied into this repository.

## MAPBIN level data

The supplied Merino archive describes the Yoshi's Woolly World MAPBIN field layout. Its archive did not include an explicit license file, so no Merino source code is bundled; WoollyTools has an independent browser-side parser and writer for the binary data.

## BFFNT font sheets

The BFFNT sheet support was informed by the user-provided BFFNT Font Editor project (MIT License). WoollyTools keeps the original sheets and independently decodes supported Wii U sheet formats to PNG.

MIT License
Copyright (c) 2026 BFFNT Font Editor Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Scope

The offline Studio includes a Switch Toolbox–inspired SARC/SZS archive browser: path search, safe text/image previews, individual downloads, and ZIP export. It uses the independent browser reader described above and does not bundle or port the desktop C# application. Other Switch Toolbox formats and editing workflows remain separate work.

The YWW browser runtime test uses **zip.js** (BSD-3-Clause) for local and authenticated HTTP-range ZIP reading and **libarchive.js** (MIT) for browser 7z/RAR decoding. Their original notices are distributed in `private/develop/ywwgme/vendor/zip/LICENSE` and `private/develop/ywwgme/vendor/libarchive/LICENSE`. The native libarchive notice is also distributed in `private/develop/ywwgme/LIBARCHIVE-LICENSE.txt`.

Upstream projects: https://github.com/gildas-lormeau/zip.js and https://github.com/nika-begiashvili/libarchivejs (native archive engine: https://github.com/libarchive/libarchive).

These tools are focused format readers, not ports of the full Switch Toolbox, Nintoolbox, or Merino desktop applications. Switch Toolbox covers many unrelated consoles and game engines; only format tools exposed in WoollyTools are supported by its standalone cards or bulk extractor.
