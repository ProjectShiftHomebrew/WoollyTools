import { setGtxRuntimeProviders } from "./gtx.js";

const PYODIDE_VERSION = "0.27.7";
const PYTHON_FILES = [
  "gtx_extract.py",
  "dds.py",
  "form_conv.py",
  "texRegisters.py",
  "addrlib/__init__.py",
  "addrlib/addrlib.py",
];

export function installOnlineGtxRuntime() {
  setGtxRuntimeProviders({
    async createRuntime(onProgress) {
      const root = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
      onProgress?.("Loading the browser texture engine… first use downloads it from the public CDN.");
      const { loadPyodide } = await import(`${root}pyodide.mjs`);
      return loadPyodide({ indexURL: root });
    },
    async loadSources() {
      return Promise.all(
        PYTHON_FILES.map(async (path) => {
          const url = new URL(`./gtx-extractor/${path}`, import.meta.url);
          const response = await fetch(url);
          if (!response.ok) throw new Error(`Could not load the bundled GTX decoder (${path}).`);
          return [path, new Uint8Array(await response.arrayBuffer())];
        }),
      );
    },
  });
}
