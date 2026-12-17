import { cp, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const destination = new URL("../web/private/develop/ywwgme/vendor/", import.meta.url);
const webVendor = new URL("../web/vendor/", import.meta.url);
await mkdir(webVendor, { recursive: true });
await cp(
  new URL("../node_modules/jszip/dist/jszip.min.js", import.meta.url),
  new URL("jszip.min.js", webVendor),
);
for (const [name, source, files] of [
  ["zip", "../node_modules/@zip.js/zip.js/", [
    "dist/zip-core-external.js", "dist/zip-web-worker.js", "dist/zip-module.wasm", "LICENSE",
  ]],
  ["libarchive", "../node_modules/libarchive.js/", [
    "dist/libarchive.js", "dist/worker-bundle.js", "dist/libarchive.wasm", "LICENSE",
  ]],
  ["glslang", "../node_modules/@webgpu/glslang/", [
    "dist/web-devel-nocompute/glslang.js",
    "dist/web-devel-nocompute/glslang.wasm",
  ]],
]) {
  const target = new URL(`${name}/`, destination);
  await mkdir(target, { recursive: true });
  for (const file of files) {
    const filename = file === "dist/zip-core-external.js" ? "zip.js" : file.split("/").at(-1);
    await cp(new URL(source + file, import.meta.url), new URL(filename, target));
  }
}
await cp(
  new URL("../node_modules/@webgpu/glslang/dist/web-devel-nocompute/glslang.wasm", import.meta.url),
  new URL("../web/private/develop/ywwgme/glslang.wasm", import.meta.url),
);
console.info(`Prepared browser archive readers and GLSL compiler in ${fileURLToPath(destination)}`);
