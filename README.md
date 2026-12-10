# WoollyTools — browser GFA workshop 
---
### NOTE: AI WAS USED IN TRANSALATION OF LIBRARIES OF SWITCH WEBBOX IF YOU DONT LIKE AI YOU DONT HAVE TO USE
# thanks <3 :)
---
WoollyTools is a browser interface around the **same Rust `gfarch` library used by Tangle**. It compiles that Rust library to WebAssembly and replaces Tangle's command-line interface with a browser UI.

It currently provides:
- GFA extraction to a ZIP of the archive's contents
- GFA creation from a selected folder
- GfArch versions 2.0, 3.0 and 3.1
- BPE, LZ10, no compression and zlib
- Optional Yoshi's Woolly World GFCP offset (`0x2000`)
- Partial extraction of indexed files from uncompressed Wii U-style BFRES archives, including FTEX-to-GTX and PNG conversion
- GTX-to-PNG extraction for supported Wii U GX2 surface formats
- Wii U BFLIM-to-PNG conversion for RGBA8 and supported BC texture formats
- BFLYT/BFLAN section extraction to lossless raw blocks plus offsets and section metadata
- BFSAR audio-library extraction from INFO references and the FILE pool, with named assets and a manifest
- BFWAR/BCWAR wave-table extraction with recursive BFWAV/BCWAV decoding
- MAPBIN browser editor: structured JSON export/edit/rebuild for all ten node types
- MSBT message export to JSON, including labels and raw bytes for tagged messages
- BFFNT metadata, character-map, glyph-width, raw texture-sheet extraction, and PNG conversion for supported Wii U formats
- Browser-side MSBT, BFFNT, and BFLIM tools keep selected standalone files on the device
- Server-side recursive extraction of ZIP, 7z, RAR, TAR, GFA, BFRES, SARC/SZS (including Yaz0 decompression), and Rayman Origins IPK containers
- RPX/RPL compressed symbol-name export

## Important distinction

The browser does not run the Tangle terminal program (`clap`/`crossterm`). It calls the underlying `gfarch` Rust library directly — the archive engine that Tangle itself depends on — compiled to WebAssembly. This keeps archive processing in Rust rather than rewriting the format in JavaScript.

The Tangle README identifies Yoshi's Woolly World as GfArch 3.1 with BPE compression, and Poochy & Yoshi's Woolly World as GfArch 3.1 with LZ10. The `gfarch` API documents `0x2000` as the custom GFCP offset for Yoshi's Woolly World.

The BFRES extractor follows the partial approach in [BFRES-Extractor by LordNed](https://github.com/LordNed/BFRES-Extractor): indexed subfiles and embedded files are packaged as raw files, and FTEX data is wrapped as GTX. It does not reconstruct complete 3D models.

The bulk extractor uploads one archive or a selected folder to the Replit API, recursively expands supported formats, and offers one ZIP containing the remaining files and folders. It supports ZIP, 7z, RAR, TAR, GFA, BFRES, SARC/SZS, IPK, BSON, MSBT/WMBT, BFFNT/BCFNT/BRFNT, GTX, supported Wii U BFLIM textures, BFLYT/BFLAN section extraction, BFSAR audio-library extraction, BFWAR/BCWAR wave extraction, MAPBIN JSON export, and supported game audio. BFWAV is decoded by the vgmstream CLI before conversion to the selected audio format. MSBT becomes JSON beside its source; MAPBIN produces an editable same-folder JSON sidecar while retaining the original; BFFNT becomes a same-folder directory with metadata, original sheets, and PNGs for supported Wii U formats; supported BFLIM formats become PNG beside their source; BFLYT/BFLAN keep their originals and gain raw-section folders with metadata; BFSAR keeps its source and gains named audio assets from its FILE pool, recursively expands nested BFWAR/BCWAR wave archives, and converts supported BFWAV/BCWAV streams to the selected audio format. Standalone BFWAR/BCWAR cards perform the same wave extraction. BFLYT JSON includes text-pane strings and pane transforms. BFLAN metadata summarizes animation names, frame ranges, groups, textures, pane/tag structure, and supported constant, step, and Hermite keyframes. BFSAR files that do not match a recognized audio-container magic are listed in the audio-library manifest rather than emitted as anonymous `.bin` files. Known Wii U formats without a decoder here—including BFSHA, BNTX, and several audio/container variants—are kept unchanged and reported in the ZIP. The extraction report lists the unconverted file-extension counts to help identify which YWW formats still need support. Temporary files are deleted after download or after 30 minutes. The app limits each upload to 16 GiB and temporary job data to 18 GiB; actual available storage and runtime limits may be lower. This does not turn a game's executable into a browser-playable WASM game. The standalone Studio now contains format-focused browser tools for Switch WebBox, Merino, Miyamoto, and Spotlight; none reproduces every feature of its desktop counterpart.

GTX texture conversion uses [GTX Extractor v5.4 by AboodXD](https://github.com/aboood40091/GTX-Extractor), licensed under GNU GPL v3. Its Python decoder runs in Pyodide in the browser; the first conversion downloads the Python runtime from jsDelivr. Texture files remain local to the browser. The supplied `web/gtx-extractor/` source and license are included, and the project is distributed under GPL-3.0; see `LICENSE`.

## Published repository

This repository keeps the editor source and the standalone offline build on separate branches. It does not include an active GitHub Pages deployment workflow. Use the `release/1.0.0` branch for the offline WoollyTools Studio file.

## Local development

Requires Rust, `wasm-pack`, and the `wasm32-unknown-unknown` target:

```sh
rustup target add wasm32-unknown-unknown
wasm-pack build --release --target web --out-dir web/pkg .
```

The project root contains `Cargo.toml`, so pass `.` as the crate path; `--manifest-path`
is a Cargo option rather than a `wasm-pack build` option. Serve the `web` folder
over HTTP (not `file://`) after building.

## Run on Replit

The Replit web workflow builds the WebAssembly package and serves the supplied
`web/` folder automatically. To start it manually, run:

```sh
pnpm --filter @workspace/woollytools run dev
```

## Technical notes

- Rust dependency: `gfarch = 0.6.0`, with its `zlib` feature enabled.
- The app uses JSZip from jsDelivr for the standalone browser tools. The bulk extractor uses Replit's API, `libarchive`/`bsdtar`, and a streamed ZIP download.
- GTX decoding uses Pyodide from jsDelivr and the included GPL-3.0 GTX Extractor source.
- MSBT and BFFNT standalone readers are bundled JavaScript modules and process files in the browser.
- BFFNT preserves raw sheets and converts supported Wii U Cafe RGBA8, RGB8, LA8, L8, A8, L4, A4, and BC4 sheets to PNG. Other encodings remain raw; font re-import is not included.
- BFLIM conversion reuses the bundled GTX Extractor GX2 address decoder and currently supports only the format IDs listed in its parser; unsupported BFLIM variants remain unchanged in bulk jobs.
- BFLYT exports split and preserve raw top-level sections plus text-pane and common pane metadata; it does not render layouts. BFLAN metadata includes supported Constant, Step, and Hermite keyframes, but does not preview or edit animations.
- The Merino browser port opens local GFA archives and individual MAPBIN/BSON-family files, provides the MAPBIN placement canvas and Good-Feel BSON JSON editing, and can rebuild GFA v3.1/BPE archives. It does not yet include Merino's parameter/image catalogs or render game models.
- The Miyamoto browser port opens local NSMBU/NSLU SZS level archives, edits course object placements on each area layer, and rebuilds a new Yaz0/SARC SZS copy. It does not include the desktop editor's tileset rendering, sprite catalog, paths/events, or every editing dialog.
- The Spotlight browser port opens local SZS/SARC stage archives, edits supported BYML placement coordinates and structured data, and rebuilds a new archive. It does not include the desktop editor's OpenGL model renderer, object database, zones, or every editing tool; its supplied source archive has no license file and is not redistributed.
- BFSAR resolves named sound-library references and extracts recognized FILE-pool assets. Supported BFWAV/BFSTM entries become WAV in bulk; sequences, banks, groups, and unsupported payloads remain native and are listed in the manifest/report.
- BFWAV uses the open-source vgmstream CLI, installed as a separate Nix system dependency, to decode PCM before the normal FFmpeg output conversion.
- Standalone GFA/BFRES/GTX tools still process locally in the browser; the bulk extractor sends its selected input to Replit for temporary processing.

## Attribution

Tangle: https://github.com/Swiftshine/Tangle  
GfArch Rust library: https://github.com/Swiftshine/gfarch-rs  
The `gfarch` crate is published under the MIT license. This project is an independent browser wrapper and is not affiliated with or endorsed by the original authors.
