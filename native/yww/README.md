# YWW browser runtime boot probe

This builds the browser runtime behind `/private/develop/ywwgme/`.
It is not yet a verified playable YWW port: actual game startup, rendered
frames, and controls still need to work together before gameplay is confirmed.

## Current gameplay status

This is **not yet a verified playable game build**. Boot and filesystem checks
are not evidence that YWW gameplay works. The browser build has a WebGL2-backed
GX2 draw path and input bridge, but the game still needs to reach its first
real frame and remain controllable before it can be called playable.

The primary browser execution control is **Run continuously**, with Pause
and resume. It repeatedly awaits bounded WASM batches and yields a browser
frame between them. Batch sizes adapt to measured duration; they are not a
total instruction cap. There is only one in-flight call, including while
Asyncify is fetching an asset. Pause waits for the active batch to finish;
real faults terminate the loop instead of being retried automatically.
Manual instruction stepping remains under Advanced debugging. Execution is
browser-local and cannot continue after closing the tab.

Browser-specific support includes absent legacy SI controller ports with
latched transfer/error registers, OSDriver registration through actual guest
getName callbacks, an OS-owned thread-exit trampoline, virtual display-mode
queries, and GX2 default-pool allocation from the game's current loader heap.
GX2 draw/scan events feed a WebGL2-backed renderer; its shader and surface
compatibility is still incomplete and must be verified against real gameplay.

`__preinit_user` can replace the loader's heap handles. Default core OS/GX2
allocations follow the retained cells rather than allocating from the old,
exhausted parent arena. GX2 retains the allocating heap until shutdown so
later changes to the default cannot misdirect the free.

The web page reads the user-selected base RPX into WASM memory and mounts
content/meta files from the user's chosen ZIP or folder on demand. Those files
are not uploaded by the runtime page. The browser engine includes translated
C++ blocks built from the matching decompiled source tree; RPX and game asset
payloads are not embedded.

The selected title's `content/` and `meta/` trees are indexed and exposed
read-only as `/vol/content` and `/vol/meta`. Matching sibling update trees
override base paths in ascending update-version order; code still boots the
selected base executable. Original-labeled paths are excluded. Raw GFA files
are expanded into their game directory paths using the existing Rust/WASM
GfArch parser before the guest filesystem is indexed. Nested GFAs are expanded
recursively within explicit depth, file-count, and memory limits. If a
converted game ZIP omitted original GFA archives, select a raw asset supplement
ZIP alongside it.

ZIPs (including saved private ZIPs) remain open for on-demand, authenticated
range reads. Local folders read their File objects on demand. 7z/RAR keep
their existing 256 MB compressed-input guard. An Asyncify bridge suspends
FSOpenFile while the requested asset is fetched/decompressed, then resumes
the same call. A 256 MB cache evicts only assets without open WASM streams;
an individual larger file or exhausted cache fails explicitly. Game files
converted to different paths/formats are not magically rebuilt into the
original runtime format. Missing files remain normal guest FS errors.

`meta/meta.xml` is read for title information when available; this does not
emulate the rest of Cafe OS title-management APIs. File reads and the
WebGL2-backed draw path run in the browser, but full title compatibility and
successful YWW gameplay are not verified.

Filesystem integration checks (synthetic data only):

```sh
python3 artifacts/woollytools/native/yww/test-filesystem.py
```

## Rebuild

Install Emscripten and Python, then extract the supplied nWiiURecomp source ZIP.
From the workspace root:

```sh
python3 artifacts/woollytools/native/yww/build-runtime.py \
  --source /path/to/extracted/nWiiURecomp-main
```

The build uses a writable Emscripten cache and emits the JS/WASM pair plus
`engine-source.zip` into the existing web directory. Normal WoollyTools
publishing copies these prebuilt assets; it does not need to compile Emscripten.

The runtime uses the upstream memory, CPU interpreter, Cafe services, RPX/ELF
parser and GX2 state tracking from BlackLineInteractive/nWiiURecomp. The build
adds RPL export-section initialization and removes the upstream `_iob`
adjacent-import memory allocation. The browser bridge deliberately disables
the upstream default WWHD-specific native hook map.

The loader resolves `__preinit_user` from the RPL function export table and
executes that guest code before the RPX entry point. Its heap-handle cells
remain alive because the title retains their addresses. `_iob` references
are relocated to the runtime's actual FILE array rather than indexed into
the small import slot. Frame-heap frees update the allocator, and Coreinit
mutexes use a separate system heap so title heap reservations cannot exhaust
them. Foreground-bucket queries report the memory mapped by this runtime.

The console reports the preinitialization stage and its instruction count.
VPAD cross-stick settings and padscore's KPAD initialization, DPD and
MotionPlus configuration are modeled. WPAD allocator callbacks are retained
as guest addresses. No Wii Remote, IR camera, or MotionPlus hardware input is
present in this browser runtime. Missing APIs stop explicitly. The GX2 state
and WebGL renderer path are present, but unsupported guest services, GPU state,
or game resources can still stop startup or prevent a correct frame.

Startup exposes only a generic Cafe-generation BSP version, not a claim about
a specific Wii U board revision. Legacy VI 16-bit reads use the no-device
value of zero. ACR VI address and control registers are stateful. The SI
polling configuration is retained, but no GameCube controller responses are
emulated; other register accesses stop with an explicit unsupported-hardware
fault.

## Regression tests

These use synthetic PPC code and require a native C++20 compiler, not game data:

```sh
python3 artifacts/woollytools/native/yww/test-runtime.py \
  --source /path/to/extracted/nWiiURecomp-main
```

The upstream README declares GPL-3.0. The corresponding source bundle includes
the runtime/parser source, browser changes, build script and GPL text. See
`web/wiiu-extractors/ATTRIBUTIONS.md` for the existing project notices.
