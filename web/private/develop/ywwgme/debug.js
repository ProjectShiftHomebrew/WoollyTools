import { chooseExecutable, readLocalArchive, readPrivateZip } from "./archive-input.js";
import { installPrivatePicker } from "./private-picker.js";
import {
  createFolderSource, mergeGameSources, readTitleMetadata,
} from "./game-source.js";
import { mountGameSource } from "./game-mount.js";
import { createCpuRunner } from "./cpu-runner.js";
import createGlslangModule from "./vendor/glslang/glslang.js";

const $ = (id) => document.getElementById(id);
const output = $("consoleOutput");
const gameScreenStatus = $("gameScreenStatus");
const folderInput = $("gameFolder");
const archiveInput = $("gameArchive");
const rawAssetInput = $("rawAssetArchive");
const loadButton = $("loadButton");
const runButton = $("runButton");
const continuousButton = $("continuousButton");
const pauseButton = $("pauseButton");
const resetButton = $("resetButton");
const runtimeState = $("runtimeState");
const ignoreNoncriticalHle = $("ignoreNoncriticalHle");
$("archiveOptions").addEventListener("submit", (event) => event.preventDefault());
let enginePromise;
let engine;
let selectedExecutable;
let selectedIsRpx = false;
let selectedSource;
let gameCodeSource;
let rawAssetSource;
let selectedCppCount = 0;
let preparingSource = false;
let runtimeBusy = false;
let preinitReported = false;
let moduleEntryReported = false;
let shaderCompilerPromise;
let fileSourceTraceCount = 0;

function setSourceInputsDisabled(disabled) {
  folderInput.disabled = archiveInput.disabled = rawAssetInput.disabled = disabled;
}

function syncIgnoreNoncriticalHle() {
  if (engine && typeof engine._yww_set_ignore_noncritical_hle === "function")
    engine._yww_set_ignore_noncritical_hle(ignoreNoncriticalHle.checked ? 1 : 0);
}

ignoreNoncriticalHle.addEventListener("change", syncIgnoreNoncriticalHle);

function prepareShaderCompiler() {
  shaderCompilerPromise ??= createGlslangModule().then((compiler) => {
    globalThis.ywwGlslangCompiler = compiler;
    return compiler;
  });
  return shaderCompilerPromise;
}

function startupPhaseLabel(phase) {
  return ({
    preinit_user: "Heap preinitialization",
    module_entry: "RPX module-load callback",
    main_entry: "Game entry",
  })[phase] || phase || "Game startup";
}

function updateGameScreen(status = {}) {
  if (!gameScreenStatus) return;
  if (Number(status.browserRenderedFrames || 0) > 0) {
    gameScreenStatus.hidden = true;
    return;
  }
  gameScreenStatus.hidden = false;
  gameScreenStatus.textContent = status.browserRendererAttached
    ? "Renderer attached — waiting for the first GX2 frame."
    : "Load a game build to initialize the renderer.";
}

if (new URLSearchParams(location.search).get("shaderTest") === "1") {
  void prepareShaderCompiler().then((compiler) => {
    const words = compiler.compileGLSL(
      "#version 450\nvoid main(){ gl_Position=vec4(0.0,0.0,0.0,1.0); }",
      "vertex",
      false,
      "1.0",
    );
    log(`Browser GLSL compiler test passed (${words.length} SPIR-V words).`, "ok");
  }).catch((error) => {
    log(`Browser GLSL compiler test failed: ${error instanceof Error ? error.message : String(error)}`, "error");
  });
}

function log(message, type = "info") {
  console.info(`[YWW ${type}] ${message}`);
  const line = document.createElement("div");
  const now = new Date();
  const stamp = now.toLocaleTimeString([], { hour12: false });
  line.className = type === "error" ? "log-error" : type === "ok" ? "log-ok" : type === "warn" ? "log-warn" : "";
  line.textContent = `[${stamp}] ${message}`;
  output.append(line);
  while (output.childElementCount > 2000) output.firstElementChild.remove();
  output.scrollTop = output.scrollHeight;
}

function setState(text, state = "idle") {
  $("stateText").textContent = text;
  runtimeState.dataset.state = state;
}

function statusFromWasm() {
  const pointer = engine._yww_get_status_json();
  const raw = engine.UTF8ToString(pointer);
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`Runtime returned invalid status JSON: ${raw}`);
  }
}

window.ywwDebug = Object.freeze({
  status: () => engine ? statusFromWasm() : null,
  peek32: (address) => engine
    ? `0x${engine._yww_debug_read32(Number(address) >>> 0).toString(16).padStart(8, "0")}`
    : "Runtime is not initialized.",
  initUser: () => {
    if (!engine) return null;
    const address = engine._yww_debug_init_user() >>> 0;
    return address === 0xFFFFFFFF ? null : `0x${address.toString(16)}`;
  },
  initTable: () => {
    if (!engine) return null;
    const address = engine._yww_debug_init_table_address() >>> 0;
    const size = engine._yww_debug_init_table_size() >>> 0;
    return address === 0xFFFFFFFF ? null : { address: `0x${address.toString(16)}`, size };
  },
  sections: () => {
    if (!engine) return [];
    const pointer = engine._yww_debug_sections_json() >>> 0;
    if (!pointer) return [];
    return JSON.parse(engine.UTF8ToString(pointer));
  },
  threads: () => engine
    ? engine.UTF8ToString(engine._yww_get_thread_dump())
    : "Runtime is not initialized.",
  hleTrace: () => engine
    ? engine.UTF8ToString(engine._yww_get_hle_trace())
    : "Runtime is not initialized.",
});

async function getEngine() {
  if (typeof WebAssembly.Suspending !== "function" ||
      typeof WebAssembly.promising !== "function") {
    throw new Error(
      "This emulator needs WebAssembly JSPI. Update Chrome/ChromeOS and try again.",
    );
  }
  if (!enginePromise) {
    log("Downloading and initializing the browser WASM runtime.");
    enginePromise = import("./engine.js").then((module) => {
      const factory = module.default || module.createYwwEngine;
      if (typeof factory !== "function") throw new Error("WASM module factory was not found.");
      return factory({
        locateFile: (path) => new URL(path, import.meta.url).href,
        print: (text) => log(`WASM: ${text}`),
        printErr: (text) => log(`WASM warning: ${text}`, "warn"),
      });
    }).catch((error) => {
      enginePromise = undefined;
      throw error;
    });
  }
  return enginePromise;
}

const vpadKeyMap = new Map([
  ["ArrowUp", 0x0200], ["KeyW", 0x0200],
  ["ArrowDown", 0x0100], ["KeyS", 0x0100],
  ["ArrowLeft", 0x0800], ["KeyA", 0x0800],
  ["ArrowRight", 0x0400], ["KeyD", 0x0400],
  ["Space", 0x8000], ["KeyJ", 0x8000],
  ["KeyK", 0x4000], ["KeyU", 0x2000], ["KeyI", 0x1000],
  ["Enter", 0x0008], ["Backspace", 0x0004],
  ["ShiftLeft", 0x0020], ["ShiftRight", 0x0010],
]);
const pressedVpadKeys = new Set();

function updateVpadButtons() {
  if (!engine || typeof engine._yww_set_vpad_buttons !== "function") return;
  let buttons = 0;
  for (const code of pressedVpadKeys) buttons |= vpadKeyMap.get(code) ?? 0;
  engine._yww_set_vpad_buttons(buttons >>> 0);
}

function isTextEntryTarget(target) {
  return target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.matches("input, textarea, select, button"));
}

window.addEventListener("keydown", (event) => {
  if (!vpadKeyMap.has(event.code) || isTextEntryTarget(event.target)) return;
  event.preventDefault();
  pressedVpadKeys.add(event.code);
  updateVpadButtons();
});
window.addEventListener("keyup", (event) => {
  if (!vpadKeyMap.has(event.code)) return;
  pressedVpadKeys.delete(event.code);
  updateVpadButtons();
});
window.addEventListener("blur", () => {
  pressedVpadKeys.clear();
  updateVpadButtons();
});

async function retireSource() {
  runButton.disabled = continuousButton.disabled = true;
  if (engine) { engine._yww_reset(); engine.ywwFileSource = undefined; }
  $("assetSummary").textContent = "Content/meta not indexed yet";
  const previous = selectedSource;
  selectedSource = undefined;
  gameCodeSource = undefined;
  rawAssetSource = undefined;
  if (previous) await previous.close();
}

async function describeSource() {
  const summary = selectedSource.summary;
  $("assetSummary").textContent =
    `${summary.content.toLocaleString()} content files · ${summary.meta.toLocaleString()} meta files · ${summary.overrides.toLocaleString()} update overrides · ${formatBytes(summary.bytes)} indexed`;
  log(`Base title directory: ${summary.baseRoot ?? "(no code/content/meta title layout found)"}`);
  for (const root of summary.updateRoots) log(`Update asset overlay: ${root}`);
  if (summary.rawAssetRoot) log(`Raw original content/meta layer: ${summary.rawAssetRoot}`);
  if (!summary.content) log("No content directory was found beside the selected code folder. This selection can only perform a CPU probe.", "warn");
  try {
    const meta = await readTitleMetadata(selectedSource);
    if (meta) log(`Read meta/meta.xml: ${meta.title || "(untitled)"} · title ID ${meta.titleId || "unknown"} · region ${meta.region || "unknown"}`, "ok");
    else log("No meta/meta.xml found. Other available meta files remain indexed.", "warn");
  } catch (error) {
    log(`Title metadata could not be read: ${error.message}`, "warn");
  }
}

folderInput.addEventListener("change", async () => {
  if (runtimeBusy || preparingSource) return;
  preparingSource = true;
  setSourceInputsDisabled(true);
  loadButton.disabled = runButton.disabled = resetButton.disabled = true;
  selectedExecutable = undefined;
  selectedIsRpx = false;
  try {
  await retireSource();
  const files = folderInput.files;
  const executableCandidates = [];
  selectedCppCount = 0;
  let headers = 0;
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    const path = file.webkitRelativePath || file.name;
    if (/\.(elf|rpx)$/i.test(path)) executableCandidates.push({ path, file });
    if (file.name.toLowerCase().endsWith(".cpp")) selectedCppCount++;
    if (/\.(h|hpp)$/i.test(file.name)) headers++;
    if ((index + 1) % 2000 === 0) {
      log(`Scanning selected folder: ${(index + 1).toLocaleString()} of ${files.length.toLocaleString()} files.`);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  const baseExecutable = chooseExecutable(executableCandidates, { preferUpdate: false })?.file;
  selectedExecutable = chooseExecutable(executableCandidates, {
    preferUpdate: new URLSearchParams(location.search).get("build") === "update",
  })?.file;
  runButton.disabled = true;
  resetButton.disabled = true;
  if (!files.length) {
    $("selection").textContent = "No folder selected";
    loadButton.disabled = true;
    return;
  }
  if (!selectedExecutable) {
    $("selection").textContent = `${files.length.toLocaleString()} files selected; no ELF/RPX found`;
    log("Folder selection has no eligible executable. Choose the base pj023.rpx or a converted ELF outside paths marked Original.", "error");
    loadButton.disabled = true;
    return;
  }
  const selectedPath = selectedExecutable.webkitRelativePath || selectedExecutable.name;
  selectedIsRpx = /\.rpx$/i.test(selectedPath);
  $("selection").textContent =
    `${selectedPath} · ${formatBytes(selectedExecutable.size)} · ${selectedCppCount.toLocaleString()} C++ files · ${headers.toLocaleString()} headers`;
  log(`Selected game folder with ${files.length.toLocaleString()} files; executable is ${selectedPath}.`);
  log(`${selectedCppCount.toLocaleString()} C++ shards and ${headers.toLocaleString()} headers detected. The game-enabled WASM build registers translated blocks while keeping relocation-sensitive blocks interpreted.`, "info");
   selectedSource = await createFolderSource(files, selectedPath, {
     log,
     assetBasePath: baseExecutable?.webkitRelativePath || baseExecutable?.name || selectedPath,
   });
  gameCodeSource = selectedSource;
  await describeSource();
  loadButton.disabled = false;
  } catch (error) {
    loadButton.disabled = true;
    log(`Could not index the game folder: ${error.message}`, "error");
  } finally {
    preparingSource = false;
    setSourceInputsDisabled(false);
  }
});

async function selectRawAssets(source) {
  if (!gameCodeSource || !selectedExecutable) {
    log("Select the repaired decompiled ZIP first. An Original ZIP can supply raw assets only, never executable code.", "error");
    return;
  }
  preparingSource = true;
  setSourceInputsDisabled(true);
  const label = source.filename;
  $("selection").textContent = `Reading raw assets from ${label}…`;
  setState("Reading Original content/meta directory…", "running");
  try {
    const result = await readPrivateZip(source, {
      log, assetOnly: true,
      includeUpdates: new URLSearchParams(location.search).get("updates") !== "0",
    });
    if (engine) {
      engine._yww_reset();
      engine.ywwFileSource = undefined;
    }
    const previous = rawAssetSource;
    rawAssetSource = result.source;
    selectedSource = mergeGameSources(gameCodeSource, rawAssetSource);
    if (previous) await previous.close();
    await describeSource();
    loadButton.disabled = false;
    runButton.disabled = resetButton.disabled = true;
    $("selection").textContent = `${selectedExecutable.name} + raw assets from ${label}`;
    setState("Raw assets ready; reload the executable", "ready");
    log("Original ZIP content/meta files are mounted as raw assets only; the decompiled executable remains selected.", "ok");
  } catch (error) {
    setState("Raw asset ZIP could not be opened", "error");
    log(error instanceof Error ? error.message : String(error), "error");
  } finally {
    setSourceInputsDisabled(false);
    preparingSource = false;
  }
}

async function selectLocalRawAssets(file) {
  if (!gameCodeSource || !selectedExecutable) {
    log("Select the repaired decompiled ZIP first, then add the raw asset supplement.", "error");
    return;
  }
  if (preparingSource || runtimeBusy) return;
  preparingSource = true;
  setSourceInputsDisabled(true);
  const label = file.name;
  $("selection").textContent = `Reading raw assets from ${label}…`;
  setState("Reading supplemental content/meta files…", "running");
  try {
    const result = await readLocalArchive(file, { log, assetOnly: true });
    if (engine) {
      engine._yww_reset();
      engine.ywwFileSource = undefined;
    }
    const previous = rawAssetSource;
    rawAssetSource = result.source;
    selectedSource = mergeGameSources(gameCodeSource, rawAssetSource);
    if (previous) await previous.close();
    await describeSource();
    loadButton.disabled = false;
    runButton.disabled = resetButton.disabled = true;
    $("selection").textContent = `${selectedExecutable.name} + raw assets from ${label}`;
    setState("Raw asset supplement ready; reload the executable", "ready");
    log("Supplemental raw assets are merged locally; the decompiled executable remains selected.", "ok");
  } catch (error) {
    setState("Raw asset supplement could not be opened", "error");
    log(error instanceof Error ? error.message : String(error), "error");
  } finally {
    setSourceInputsDisabled(false);
    preparingSource = false;
  }
}

async function selectArchive(source, privateSource = false, { assetOnly = false } = {}) {
  if (preparingSource || runtimeBusy) return;
  if (assetOnly) {
    if (!privateSource) {
      log("Raw asset-only selection is available for saved private ZIPs.", "error");
      return;
    }
    await selectRawAssets(source);
    return;
  }
  preparingSource = true;
  selectedExecutable = undefined;
  selectedIsRpx = false;
  selectedCppCount = 0;
  loadButton.disabled = true;
  runButton.disabled = true;
  resetButton.disabled = true;
  setSourceInputsDisabled(true);
  const label = privateSource ? source.filename : source.name;
  $("selection").textContent = `Reading ${label}…`;
  setState("Reading archive directory…", "running");
  log(`Opening ${privateSource ? "saved private ZIP" : "local archive"}: ${label}`);
  try {
    await retireSource();
    const result = privateSource
      ? await readPrivateZip(source, {
        log,
        includeUpdates: new URLSearchParams(location.search).get("updates") !== "0",
        preferElf: new URLSearchParams(location.search).get("format") === "elf",
        build: new URLSearchParams(location.search).get("build") === "update"
          ? "update" : "base",
      })
      : await readLocalArchive(source, {
        log,
        password: $("archivePassword").value,
        includeUpdates: new URLSearchParams(location.search).get("updates") !== "0",
        preferElf: new URLSearchParams(location.search).get("format") === "elf",
        build: new URLSearchParams(location.search).get("build") === "update"
          ? "update" : "base",
      });
    selectedExecutable = result.file;
    selectedIsRpx = /\.rpx$/i.test(result.path);
    selectedSource = result.source;
    gameCodeSource = result.source;
    rawAssetSource = undefined;
    selectedCppCount = result.cppCount;
    $("selection").textContent =
      `${label} → ${result.path} · ${formatBytes(result.file.size)}`;
    $("cppShards").textContent = result.cppCount.toLocaleString();
    await describeSource();
    loadButton.disabled = false;
    setState("Executable selected; ready to load into WASM", "ready");
    log(`Executable ready. Content/meta will be mounted on demand when you load the runtime.`, "ok");
  } catch (error) {
    setState("Archive could not be opened", "error");
    $("selection").textContent = "No executable selected";
    log(error instanceof Error ? error.message : String(error), "error");
  } finally {
    $("archivePassword").value = "";
    setSourceInputsDisabled(false);
    preparingSource = false;
  }
}

archiveInput.addEventListener("change", () => {
  const file = archiveInput.files[0];
  if (file) void selectArchive(file);
  archiveInput.value = "";
});
rawAssetInput.addEventListener("change", () => {
  const file = rawAssetInput.files[0];
  if (file) void selectLocalRawAssets(file);
  rawAssetInput.value = "";
});
installPrivatePicker({
  log,
  canOpen: () => !preparingSource && !runtimeBusy,
  onSelect: (file, options) => selectArchive(file, true, options),
});

loadButton.addEventListener("click", async () => {
  if (!selectedExecutable || !selectedSource || runtimeBusy || preparingSource) return;
  runtimeBusy = true;
  setSourceInputsDisabled(true);
  loadButton.disabled = true;
  runButton.disabled = true;
  resetButton.disabled = true;
  preinitReported = false;
  moduleEntryReported = false;
  let executablePointer = 0;
  setState(`Starting browser renderer and loading ${selectedIsRpx ? "RPX" : "ELF"}…`, "running");
  try {
    log("Starting the local GLSL-to-SPIR-V compiler for Wii U shaders.");
    await prepareShaderCompiler();
    log("Browser shader compiler ready.", "ok");
    engine = await getEngine();
    log("Browser WASM module instantiated.", "ok");
    updateVpadButtons();
    log("Initialized Wii U controller input.", "ok");
    engine._yww_reset();
    log("Reset the emulated runtime state.", "ok");
    await mountGameSource(engine, selectedSource, { log });
    const fileSource = engine.ywwFileSource;
    if (fileSource && !fileSource.__ywwTraceWrapped) {
      const ensureFile = fileSource.ensure.bind(fileSource);
      fileSource.ensure = async (path) => {
        const trace = ++fileSourceTraceCount;
        window.ywwFileTrace ||= [];
        window.ywwFileTrace.push({ sequence: trace, event: "request", path });
        if (trace <= 20) console.info(`[YWW file] request ${path}`);
        try {
          const result = await ensureFile(path);
          window.ywwFileTrace.push({ sequence: trace, event: "available", path });
          if (trace <= 20) console.info(`[YWW file] ready ${path}`);
          return result;
        } catch (error) {
          window.ywwFileTrace.push({
            sequence: trace, event: "failed", path,
            error: error?.message || String(error),
          });
          if (trace <= 20) console.error(`[YWW file] failed ${path}: ${error.message || error}`);
          throw error;
        }
      };
      fileSource.__ywwTraceWrapped = true;
    }
    log("Mounted the game-file index; lazy reads will activate after executable loading.", "ok");
    log(`Reading ${selectedExecutable.name} (${formatBytes(selectedExecutable.size)}) in this browser.`);
    engine.ywwRuntimeStarted = false;
    engine.ywwResetSuspendingTableFunctions?.();
    const bytes = new Uint8Array(await selectedExecutable.arrayBuffer());
    setState("Preparing executable bytes in WASM memory…", "running");
    executablePointer = engine._malloc(bytes.byteLength);
    if (!executablePointer) throw new Error("Could not allocate WASM memory for the executable.");
    engine.writeArrayToMemory(bytes, executablePointer);
    engine._yww_mark_executable_staged();
    log(`Copied ${formatBytes(bytes.byteLength)} directly into WASM memory.`);
    log(`Parsing ${selectedIsRpx ? "RPX" : "ELF"} sections, relocations, imports, and game entry point.`);
    let executableLoaded;
    try {
      executableLoaded = await engine._yww_load_executable(
        executablePointer, bytes.byteLength, selectedCppCount, selectedIsRpx ? 1 : 0,
      );
      log("WASM executable-load call returned to browser JavaScript.", "ok");
    } finally {
      engine._free(executablePointer);
      executablePointer = 0;
    }
    if (!executableLoaded) {
      throw new Error(statusFromWasm().error || "The runtime rejected the executable.");
    }
    syncIgnoreNoncriticalHle();
    log("Counting translated native-code shards.");
    const nativeShardTotal = Number(engine._yww_native_shard_count());
    log(`Native shard count returned: ${nativeShardTotal}.`, "ok");
    const interpreterOnly = new URLSearchParams(location.search).get("native") === "0";
    if (interpreterOnly && nativeShardTotal > 0) {
      log("Interpreter-only diagnostic selected; translated C++ shards will not be registered.", "warn");
    } else if (nativeShardTotal > 0) {
      const batchSize = 8;
      const progressInterval = Math.max(batchSize, Math.ceil(nativeShardTotal / 10));
      let nextProgress = progressInterval;
      let registered = 0;
      setState(`Registering translated game code: 0/${nativeShardTotal.toLocaleString()}`, "running");
      log(`Registering ${nativeShardTotal.toLocaleString()} translated C++ shards in responsive batches.`);
      while (registered < nativeShardTotal) {
        const next = Number(await engine._yww_register_native_block_batch(batchSize));
        if (!Number.isInteger(next) || next <= registered) {
          throw new Error(`Native block registration stopped at shard ${registered} of ${nativeShardTotal}.`);
        }
        registered = next;
        if (registered >= nextProgress || registered === nativeShardTotal) {
          setState(`Registering translated game code: ${registered.toLocaleString()}/${nativeShardTotal.toLocaleString()}`, "running");
          log(`Registered ${registered.toLocaleString()} of ${nativeShardTotal.toLocaleString()} translated C++ shards.`);
          nextProgress += progressInterval;
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    engine._yww_enable_file_source();
    log("Activated lazy game-file reads after executable loading.", "ok");
    const status = statusFromWasm();
    updateGameScreen(status);
    $("entryPoint").textContent = status.entryPoint || "—";
    $("cppShards").textContent = Number(status.translatedCppShards || 0).toLocaleString();
    $("nativeBlocks").textContent = Number(status.nativeBlocksRegistered || 0).toLocaleString();
    $("currentPc").textContent = status.pc || status.entryPoint || "—";
    $("startupPhase").textContent = startupPhaseLabel(status.startupPhase);
    setState("Executable loaded; ready to run continuously", "ready");
    log(`WASM runtime loaded the game entry point at ${status.entryPoint}.`, "ok");
    log(`Parsed ${status.sections} sections, ${status.relocations} relocations, and ${status.imports} imports.`, "ok");
    log(`${selectedIsRpx ? "RPX" : "ELF"} SHA-256: ${status.sha256}`);
    if (status.browserRendererAttached) log("Connected GX2 draw and scan-buffer events to the browser game canvas.", "ok");
    if (new URLSearchParams(location.search).get("webglSmokeTest") === "1") {
      const passed = engine._yww_webgl_smoke_test() === 1;
      log(
        passed
          ? "WebGL2 shader, texture, indexed-draw, and readback smoke test passed."
          : `WebGL2 smoke test failed: ${statusFromWasm().error || "no rendered pixels"}`,
        passed ? "ok" : "error",
      );
    }
    if (status.ywwStackFrameExpanded) {
      log("Applied the YWW parser stack-frame compatibility patch before guest startup.", "warn");
    }
    if (status.preinitRequired) log("The loader will execute the guest __preinit_user export before title startup.", "ok");
    if (status.cafeDataBindings) log(`Bound ${status.cafeDataBindings} Cafe data references to their runtime-owned storage.`, "ok");
    log("The game has not rendered. Run continuously to advance startup until Pause or a real runtime stop. Graphics support is still incomplete.", "warn");
    log("Filesystem reads now fetch indexed content/meta files on demand. Converted-only assets may still differ from the original paths/formats requested by game code.", "warn");
    runButton.disabled = false;
    continuousButton.disabled = false;
    resetButton.disabled = false;
  } catch (error) {
    setState("Load failed", "error");
    console.error("YWW runtime load failed:", error);
    log(error instanceof Error ? (error.stack || error.message) : String(error), "error");
    loadButton.disabled = false;
  } finally {
    if (executablePointer && engine?._free) engine._free(executablePointer);
    runtimeBusy = false;
    setSourceInputsDisabled(false);
  }
});

async function executeCpuBatch(budget, continuous = false) {
    engine.ywwRuntimeStarted = true;
    if (!await engine._yww_run(budget))
      throw new Error(statusFromWasm().error || "Guest execution failed.");
    const fileError = engine.ywwFileSource?.takeLastError?.() || "";
    if (fileError) {
      if (!$("continueRecoverable").checked) throw new Error(fileError);
      log(`Continuing after recoverable game-file error: ${fileError}`, "warn");
    }
    const status = statusFromWasm();
    updateGameScreen(status);
    $("startupPhase").textContent = startupPhaseLabel(status.startupPhase);
    if (status.preinitRequired && status.preinitCompleted && !preinitReported) {
      preinitReported = true;
      log(`Guest heap preinitialization returned after ${Number(status.preinitInstructions).toLocaleString()} instructions; title startup callbacks are continuing.`, "ok");
    }
    if (status.moduleEntryRequired && status.moduleEntryCompleted && !moduleEntryReported) {
      moduleEntryReported = true;
      log(`RPX module-load callback returned after ${Number(status.moduleEntryInstructions).toLocaleString()} instructions; the game entrypoint is ready.`, "ok");
    }
    $("currentPc").textContent = status.pc || "—";
    $("instructionCount").textContent = Number(status.instructions || 0).toLocaleString();
    if (status.category === "instruction_budget") {
      setState(continuous ? "Running continuously…" : "Manual batch finished; runtime can continue",
               continuous ? "running" : "ready");
      if (!continuous) log(`Step completed: PC ${status.pc}, ${Number(status.stepInstructions).toLocaleString()} instructions this run.`, "ok");
    } else {
      const label = status.category === "guest_exit" ? "Guest exited" : `Guest stopped: ${status.category}`;
      setState(label, status.category === "guest_exit" ? "ready" : "error");
      log(`${label} at PC ${status.pc}: ${status.reason || "no reason provided"}`, status.category === "guest_exit" ? "ok" : "error");
      const threadState = ({
        0: "suspended",
        1: "ready",
        2: "running",
        4: "waiting",
        8: "finished",
      })[Number(status.mainThreadState)] || `unknown (${status.mainThreadState ?? "not reported"})`;
      const schedulerState = ({
        0: "suspended",
        1: "ready",
        2: "running",
        3: "waiting",
        4: "finished",
      })[Number(status.schedulerMainState)] || `unknown (${status.schedulerMainState ?? "not reported"})`;
      log(`Startup snapshot: ${status.startupPhase}; ${Number(status.preinitInstructions || 0).toLocaleString()} preinit instructions; OS thread ${threadState}; scheduler thread ${schedulerState}, wait ${status.schedulerWaitObject || "0x0"}, affinity ${status.schedulerAffinity ?? "?"}, pinned core ${status.schedulerPinnedCore ?? "?"}, slot ${status.schedulerSlot ?? "?"}; threads ${status.schedulerThreadCount ?? "?"}, current ${status.schedulerCurrentThread || "0x0"}, last active ${status.schedulerLastActiveThread || "0x0"}, last slice ${status.schedulerLastSliceCategory ?? "?"}/${Number(status.schedulerLastSliceDelta || 0).toLocaleString()} at ${status.schedulerLastSlicePc || "0x0"}, run entries ${status.schedulerRunEntries ?? "?"}; HLE lookup ${status.stopPcHasHleHandler === undefined ? "unknown" : status.stopPcHasHleHandler ? "registered" : "missing"}; ${Number(status.nativeBlocksExecuted || 0).toLocaleString()} native blocks executed.`, "warn");
      if (status.module || status.symbol) log(`Unresolved service: ${status.module}:${status.symbol}`, "error");
      if (status.category === "guest_fault") log(`Fault address ${status.faultAddress}, width ${status.faultWidth}.`, "error");
      if (status.rawInstruction) log(`Faulting PowerPC instruction: ${status.rawInstruction}`, "warn");
      if (status.category === "guest_fault" && Array.isArray(status.gpr)) {
        const selected = [3, 4, 5, 6, 7, 8, 9, 10, 27, 28, 29, 30, 31];
        log(`Guest registers: ${selected.map((index) => `r${index}=${status.gpr[index]}`).join(" ")}`, "warn");
      }
      if (status.category === "guest_fault" && window.ywwDebug?.threads) {
        for (const thread of window.ywwDebug.threads().trim().split("\n")) {
          if (thread) log(`Guest thread: ${thread}`, "warn");
        }
      }
    }
    if ((!continuous || status.category !== "instruction_budget") && status.hleTrace?.length) {
      log(`Recent system-service calls (${status.hleTrace.length}):`);
      for (const call of status.hleTrace) {
        log(`  ${call.module}:${call.symbol} at ${call.address} — ${call.returned ? "returned" : "did not return"}`);
      }
    }
    if ((!continuous || status.category !== "instruction_budget") && status.pcHistory?.length)
      log(`Recent PCs: ${status.pcHistory.slice(-8).join(" → ")}`);
    return status;
}

let savedLoadDisabled = true;
function beginCpuExecution() {
  savedLoadDisabled = loadButton.disabled;
  runtimeBusy = true;
  setSourceInputsDisabled(true);
  resetButton.disabled = true;
  loadButton.disabled = runButton.disabled = continuousButton.disabled = true;
}
function endCpuExecution(resumable) {
  runtimeBusy = false;
  setSourceInputsDisabled(false);
  resetButton.disabled = false;
  loadButton.disabled = savedLoadDisabled;
  runButton.disabled = continuousButton.disabled = !resumable;
  pauseButton.disabled = true;
}
function executionError(error) {
  setState("Execution failed; reset before retrying", "error");
  console.error("YWW guest execution failed:", error);
  log(error instanceof Error ? (error.stack || error.message) : String(error), "error");
  try {
    const status = statusFromWasm();
    if (status.error) log(`WASM status: ${status.error}`, "error");
    if (status.hleTrace?.length) {
      log(`Recent system-service calls (${status.hleTrace.length}):`);
      for (const call of status.hleTrace)
        log(`  ${call.module}:${call.symbol} at ${call.address} — ${call.returned ? "returned" : "did not return"}`);
    }
    if (status.pcHistory?.length)
      log(`Recent PCs: ${status.pcHistory.slice(-8).join(" → ")}`);
  } catch (statusError) {
    log(`WASM status snapshot unavailable: ${statusError instanceof Error ? statusError.message : statusError}`, "warn");
  }
}

runButton.addEventListener("click", async () => {
  if (!engine || runtimeBusy || preparingSource) return;
  beginCpuExecution();
  setState("Executing one CPU batch…", "running");
  let resumable = false;
  try {
    const budget = Number($("budget").value);
    log(`Manual step: up to ${budget.toLocaleString()} guest instructions.`);
    resumable = (await executeCpuBatch(budget)).category === "instruction_budget";
  } catch (error) {
    executionError(error);
  } finally {
    endCpuExecution(resumable);
  }
});

let lastProgressLog = 0;
const continuousRunner = createCpuRunner({
  step: (budget) => executeCpuBatch(budget, true),
  initialBudget: 100000,
  minBudget: 10000,
  maxBudget: 200000,
  targetMs: 16,
  onStatus: (status) => {
    if (status.category === "instruction_budget" && performance.now() - lastProgressLog > 1000) {
      log(`Continuous execution: ${Number(status.instructions || 0).toLocaleString()} instructions; PC ${status.pc}.`);
      lastProgressLog = performance.now();
    }
  },
});
continuousButton.addEventListener("click", async () => {
  if (!engine || runtimeBusy || preparingSource) return;
  beginCpuExecution();
  pauseButton.disabled = false;
  lastProgressLog = performance.now();
  setState("Running continuously…", "running");
  log("Continuous CPU execution started. Batches yield to the browser; there is no total instruction cap.");
  let resumable = false;
  try {
    const result = await continuousRunner.start();
    resumable = !result.status || result.status.category === "instruction_budget";
    if (result.paused) {
      setState("Execution paused", "ready");
      log("Execution paused after the active batch. Run continuously to resume.", "ok");
    }
  } catch (error) {
    executionError(error);
  } finally {
    endCpuExecution(resumable);
  }
});
pauseButton.addEventListener("click", () => {
  if (!continuousRunner.running) return;
  continuousRunner.pause();
  pauseButton.disabled = true;
  setState("Pausing after the active batch…", "running");
});

resetButton.addEventListener("click", () => {
  if (!engine || runtimeBusy) return;
  engine._yww_reset();
  updateGameScreen();
  $("entryPoint").textContent = "—";
  $("currentPc").textContent = "—";
  $("instructionCount").textContent = "0";
  $("cppShards").textContent = "0";
  $("nativeBlocks").textContent = "0";
  runButton.disabled = true;
  continuousButton.disabled = true;
  resetButton.disabled = true;
  loadButton.disabled = !selectedExecutable;
  setState("Runtime reset", "idle");
  log("Runtime and guest state were reset.", "warn");
  $("startupPhase").textContent = "Not loaded";
  preinitReported = false;
  moduleEntryReported = false;
});

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}

$("copyLog").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(output.innerText);
    log("Console copied to clipboard.", "ok");
  } catch {
    log("Clipboard permission denied; use Download log instead.", "warn");
  }
});

$("downloadLog").addEventListener("click", () => {
  const blob = new Blob([output.innerText], { type: "text/plain" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "yww-browser-runtime.log";
  link.click();
  URL.revokeObjectURL(link.href);
  log("Downloaded the current console output.", "ok");
});

$("clearLog").addEventListener("click", () => { output.replaceChildren(); });
window.addEventListener("error", (event) => log(`Browser error: ${event.message}`, "error"));
window.addEventListener("unhandledrejection", (event) => log(`Unhandled browser error: ${event.reason}`, "error"));
log("YWW runtime test page loaded. Select the generated conversion folder to begin.");
