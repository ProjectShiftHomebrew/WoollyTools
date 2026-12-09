import { loadPyodide } from "pyodide";
import { setGtxRuntimeProviders } from "./gtx.js";
import PYODIDE_ASM from "pyodide/pyodide.asm.js?raw";
import PYODIDE_WASM_URL from "pyodide/pyodide.asm.wasm?url";
import PYODIDE_STDLIB_URL from "pyodide/python_stdlib.zip?url";
import PYODIDE_LOCK_URL from "pyodide/pyodide-lock.json?url";
import GTX_EXTRACT from "./gtx-extractor/gtx_extract.py?raw";
import GTX_DDS from "./gtx-extractor/dds.py?raw";
import GTX_FORM_CONV from "./gtx-extractor/form_conv.py?raw";
import GTX_TEX_REGISTERS from "./gtx-extractor/texRegisters.py?raw";
import GTX_ADDRLIB_INIT from "./gtx-extractor/addrlib/__init__.py?raw";
import GTX_ADDRLIB from "./gtx-extractor/addrlib/addrlib.py?raw";

const PYTHON_FILES = [
  ["gtx_extract.py", GTX_EXTRACT],
  ["dds.py", GTX_DDS],
  ["form_conv.py", GTX_FORM_CONV],
  ["texRegisters.py", GTX_TEX_REGISTERS],
  ["addrlib/__init__.py", GTX_ADDRLIB_INIT],
  ["addrlib/addrlib.py", GTX_ADDRLIB],
];

const PYODIDE_FILES = new Map([
  ["pyodide.asm.wasm", PYODIDE_WASM_URL],
  ["python_stdlib.zip", PYODIDE_STDLIB_URL],
  ["pyodide-lock.json", PYODIDE_LOCK_URL],
]);

let pyodidePromise;

function base64Utf8(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function ensurePyodideFactory() {
  if (typeof globalThis._createPyodideModule === "function") return;
  const source = `data:text/javascript;base64,${base64Utf8(PYODIDE_ASM)}`;
  await import(/* @vite-ignore */ source);
  if (typeof globalThis._createPyodideModule !== "function") {
    throw new Error("The bundled Python runtime did not initialize.");
  }
}

function installBundledResourceFetch() {
  const originalFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const requested = input instanceof Request ? input.url : String(input);
    let fileName = "";
    try {
      fileName = new URL(requested, location.href).pathname.split("/").pop() || "";
    } catch {
      fileName = requested.split("/").pop() || "";
    }
    const bundledUrl = PYODIDE_FILES.get(fileName);
    if (bundledUrl) return originalFetch(bundledUrl, init);
    return originalFetch(input, init);
  };
  return () => {
    globalThis.fetch = originalFetch;
  };
}

async function createOfflinePyodide(onProgress) {
  if (!pyodidePromise) {
    pyodidePromise = (async () => {
      onProgress?.("Starting the bundled offline Python runtime…");
      await ensurePyodideFactory();
      const restoreFetch = installBundledResourceFetch();
      try {
        return await loadPyodide({ indexURL: "file:///woollytools-pyodide/" });
      } finally {
        restoreFetch();
      }
    })().catch((error) => {
      pyodidePromise = undefined;
      throw error;
    });
  }
  return pyodidePromise;
}

export function installOfflineGtxRuntime() {
  setGtxRuntimeProviders({
    createRuntime: createOfflinePyodide,
    async loadSources() {
      return PYTHON_FILES.map(([path, source]) => [path, new TextEncoder().encode(source)]);
    },
  });
}

installOfflineGtxRuntime();
