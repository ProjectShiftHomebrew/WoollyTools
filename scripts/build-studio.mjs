import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { validateStandaloneHtml } from "./standalone-html-checks.mjs";

const packageDir = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(packageDir, "../web");
const tempInput = path.join(webDir, ".studio-build-input.html");
const tempOutput = path.join(webDir, ".studio-build-output");
const switchTempInput = path.join(webDir, ".switch-toolbox-build-input.html");
const switchTempOutput = path.join(webDir, ".switch-toolbox-build-output");
const merinoTempInput = path.join(webDir, ".merino-build-input.html");
const merinoTempOutput = path.join(webDir, ".merino-build-output");
const miyamotoTempInput = path.join(webDir, ".miyamoto-build-input.html");
const miyamotoTempOutput = path.join(webDir, ".miyamoto-build-output");
const spotlightTempInput = path.join(webDir, ".spotlight-build-input.html");
const spotlightTempOutput = path.join(webDir, ".spotlight-build-output");
const studioVersion = JSON.parse(await readFile(path.resolve(packageDir, "../package.json"), "utf8")).version;
const downloadDir = path.join(webDir, "downloads");
const outputFile = path.join(downloadDir, "WoollyTools-Studio.html");
const switchOutputFile = path.join(webDir, "switch-toolbox/index.html");
const merinoOutputFile = path.join(webDir, "merino/index.html");
const miyamotoOutputFile = path.join(webDir, "miyamoto/index.html");
const spotlightOutputFile = path.join(webDir, "spotlight/index.html");

const serverOnlyButtons = [
  "extractWiiuBtn",
  "convertRpxBtn",
  "extractBfsarBtn",
  "extractBfwarBtn",
  "extractBarsBtn",
  "extractBfgrpBtn",
  "extractBfseqBtn",
  "extractMsbpBtn",
  "extractSarcBtn",
  "convertAudioBtn",
  "convertBfwavBtn",
];

const offlineBootstrap = `
<script>
  window.__WOOLLYTOOLS_OFFLINE__ = true;
  document.documentElement.classList.add("offline-studio");
  const serverOnlyButtons = ${JSON.stringify(serverOnlyButtons)};
  for (const id of serverOnlyButtons) {
    document.getElementById(id)?.closest("article")?.setAttribute("hidden", "");
  }
  const shell = document.querySelector(".shell");
  if (shell) shell.hidden = true;
  const offlineNotice = document.createElement("div");
  offlineNotice.className = "offline-studio-notice";
  offlineNotice.textContent = "Offline Studio — processing stays on this device. Server-only extraction, audio conversion, and private storage are unavailable in this standalone file.";
  shell?.prepend(offlineNotice);
  const nativeFetch = window.fetch.bind(window);
  window.__WOOLLYTOOLS_UPDATE_FETCH__ = nativeFetch;
  window.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (/^(data|blob):/i.test(url)) return nativeFetch(input, init);
    return Promise.reject(new Error("Network access is disabled in the standalone offline edition."));
  };
  const nativeXhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url, ...rest) {
    if (!/^(data|blob):/i.test(String(url))) {
      throw new Error("Network access is disabled in the standalone offline edition.");
    }
    return nativeXhrOpen.call(this, method, url, ...rest);
  };
  const footer = document.querySelector(".footnote");
  if (footer) footer.innerHTML = '<div><span class="dot"></span><b>Offline processing</b><p>Available local tools run on this device. No archive or texture is uploaded.</p></div><div><span class="dot"></span><b>Included runtime</b><p>WASM, ZIP support, and the GTX Python runtime are bundled in this file.</p></div><div><span class="dot"></span><b>Editor scope</b><p>Version ${studioVersion} includes Switch WebBox. Other editors are Coming Soon.</p></div>';
  const style = document.createElement("style");
  style.textContent = [
    '.offline-studio-notice{margin:16px auto;padding:12px 16px;max-width:1160px;border:1px solid #83a99e;border-radius:12px;background:#edf7f2;color:#193f38;font:600 14px/1.5 system-ui,sans-serif}',
    '.offline-studio [hidden]{display:none!important}',
    '.studio-launcher{min-height:100vh;box-sizing:border-box;padding:clamp(24px,6vw,84px);background:#11131b;color:#f4f5fa;font-family:Inter,ui-sans-serif,system-ui,sans-serif}',
    '.studio-launcher__wrap{max-width:1080px;margin:0 auto}',
    '.studio-launcher__top{display:flex;justify-content:space-between;align-items:center;padding-bottom:20px;border-bottom:1px solid #ffffff12;color:#91e6c0;font-size:12px;font-weight:800;letter-spacing:.16em;text-transform:uppercase}',
    '.studio-launcher__eyebrow{margin:clamp(44px,9vh,92px) 0 16px;color:#91e6c0;font-size:12px;font-weight:800;letter-spacing:.16em;text-transform:uppercase}',
    '.studio-launcher h1{max-width:760px;margin:0;color:#f4f5fa;font-size:clamp(42px,7vw,78px);font-weight:800;line-height:.98;letter-spacing:-.045em}',
    '.studio-launcher__intro{max-width:620px;margin:24px 0 42px;color:#a3a9bb;font-size:17px;line-height:1.7}',
    '.studio-launcher__grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;align-items:stretch}',
    '.studio-launcher__card{min-width:0;aspect-ratio:1/1;border:1px solid #303548;border-radius:18px;background:linear-gradient(160deg,#202433,#191c27);padding:clamp(18px,2vw,26px);display:flex;flex-direction:column;box-shadow:0 18px 55px #0004;animation:studio-card-in .55s cubic-bezier(.2,.8,.2,1) both}',
    '.studio-launcher__card--pending{background:linear-gradient(160deg,#1d202c,#191c27)}',
    '.studio-launcher__icon{width:52px;height:52px;flex:0 0 auto;display:grid;place-items:center;margin-bottom:14px;border:1px solid #91e6c066;border-radius:14px;background:#91e6c012;color:#91e6c0}',
    '.studio-launcher__icon svg{width:34px;height:34px;fill:currentColor}',
    '.studio-launcher__tag{color:#91e6c0;font-size:11px;font-weight:800;letter-spacing:.13em;text-transform:uppercase}',
    '.studio-launcher h2{margin:11px 0 8px;color:#f4f5fa;font-size:clamp(18px,2vw,24px);letter-spacing:-.5px}',
    '.studio-launcher__card p{color:#a3a9bb;font-size:13px;line-height:1.5}',
    '.studio-launcher__open{width:100%;display:inline-flex;align-items:center;justify-content:space-between;gap:12px;margin-top:auto;border:0;border-radius:10px;background:#91e6c0;color:#14241e;padding:12px 14px;font:800 13px system-ui,sans-serif;cursor:pointer;transition:transform .2s,background .2s}',
    '.studio-launcher__open:hover{transform:translateY(-1px);background:#b8f4d9}',
    '.studio-launcher__open:focus-visible{outline:3px solid #b9a5ff;outline-offset:3px}',
    '.studio-launcher__open:disabled{opacity:.7;cursor:wait}',
    '.studio-launcher__status{display:block;margin-top:auto;padding:12px 0 2px;color:#737b91;font-size:11px;font-weight:750;letter-spacing:.04em}',
    '.studio-launcher__card--pending .studio-launcher__icon{border-color:#b9a5ff44;background:#b9a5ff0c;color:#b9a5ff}',
    '.studio-launcher__card--pending .studio-launcher__tag{color:#b9a5ff}',
    '.studio-launcher__card--pending .studio-launcher__open{background:#303548;color:#a3a9bb;cursor:not-allowed;opacity:1}',
    '.studio-launcher__card--pending .studio-launcher__open:hover{transform:none;background:#303548}',
    '#studioLaunchStatus{min-height:18px;margin:8px 0 0;font-size:11px}',
    '.studio-launcher__footer{margin-top:30px;color:#737b91;font-size:11px;letter-spacing:.12em;text-transform:uppercase}',
    '@keyframes studio-card-in{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:translateY(0)}}',
    '@media(max-width:800px){.studio-launcher__grid{grid-template-columns:repeat(2,minmax(0,1fr))}.studio-launcher__top{align-items:flex-start;gap:16px}}',
    '@media(max-width:560px){.studio-launcher__grid{grid-template-columns:minmax(0,1fr)}.studio-launcher__card{aspect-ratio:1/1}}',
    '@media(prefers-reduced-motion:reduce){.studio-launcher__card{animation:none}.studio-launcher__open{transition:none}}',
  ].join("");
  document.head.append(style);
</script>`;

const originalHtml = await readFile(path.join(webDir, "index.html"), "utf8");
const appScript = '<script type="module" src="./app.js"></script>';
if (!originalHtml.includes(appScript)) {
  throw new Error("Could not find the WoollyTools app entry in web/index.html.");
}

const buildHtml = originalHtml
  .replace("<title>WoollyTools — GFA Workshop</title>", `<title>WoollyTools Studio v${studioVersion} — Offline Edition</title>`)
  .replace(
    /<section class="tool-card private-library" id="privateLibrary"[\s\S]*?<\/section>/,
    "",
  )
  .replace(
    /<section class="unlock-gate" id="unlockGate"[\s\S]*?<\/section>/,
    "",
  )
  .replace('<script src="./vendor/jszip.min.js"></script>', "<script>/*__JSZIP_INLINE__*/</script>")
  .replace(appScript, `${offlineBootstrap}\n<script type="module" src="./studio-entry.js"></script>`);

await writeFile(tempInput, buildHtml);
await mkdir(downloadDir, { recursive: true });

try {
  await build({
    configFile: false,
    root: webDir,
    publicDir: false,
    plugins: [
      {
        name: "woollytools-offline-app-entry",
        transform(code, id) {
          if (!id.endsWith("/web/app.js")) return null;
          return code
            .replace('import { installOnlineGtxRuntime } from "./gtx-runtime-online.js";', "")
            .replace("if (!window.__WOOLLYTOOLS_OFFLINE__) installOnlineGtxRuntime();", "");
        },
      },
      viteSingleFile(),
    ],
    build: {
      target: "esnext",
      outDir: tempOutput,
      emptyOutDir: true,
      assetsInlineLimit: 32 * 1024 * 1024,
      rollupOptions: {
        input: tempInput,
        output: { inlineDynamicImports: true },
      },
    },
  });

  let html = await readFile(path.join(tempOutput, ".studio-build-input.html"), "utf8");
  const zipScript = await readFile(path.join(webDir, "vendor/jszip.min.js"), "utf8");
  html = html.replace("<script>/*__JSZIP_INLINE__*/</script>", `<script>${zipScript}</script>`);
  html = html.replaceAll("/api/woollytools/", "/offline-disabled/");
  html = html.replaceAll("https://cdn.jsdelivr.net/pyodide/v", "offline://runtime-disabled/");
  html = html.replaceAll("https://accounts.google.com", "offline://account-disabled");
  validateStandaloneHtml(html);
  await writeFile(outputFile, html);
  console.info(`Built ${outputFile} (${Buffer.byteLength(html)} bytes, ${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MiB).`);

  const switchTemplate = await readFile(path.join(webDir, "switch-toolbox.template.html"), "utf8");
  const switchEntry = '<script type="module" src="./switch-toolbox-entry.js"></script>';
  if (!switchTemplate.includes(switchEntry)) {
    throw new Error("Could not find the Switch Toolbox browser page entry.");
  }
  await writeFile(switchTempInput, switchTemplate.replace(switchEntry, '<script type="module" src="./switch-toolbox-entry.js"></script>'));
  await build({
    configFile: false,
    root: webDir,
    publicDir: false,
    plugins: [viteSingleFile()],
    build: {
      target: "esnext",
      outDir: switchTempOutput,
      emptyOutDir: true,
      assetsInlineLimit: 32 * 1024 * 1024,
      rollupOptions: {
        input: switchTempInput,
        output: { inlineDynamicImports: true },
      },
    },
  });
  let switchHtml = await readFile(path.join(switchTempOutput, ".switch-toolbox-build-input.html"), "utf8");
  switchHtml = switchHtml.replace(
    "<script>/*__JSZIP_INLINE__*/</script>",
    `<script>${await readFile(path.join(webDir, "vendor/jszip.min.js"), "utf8")}</script>`,
  );
  if (/<(?:script|link)[^>]+(?:src|href)="\.\/(?:switch-toolbox-entry\.js|styles\.css)/i.test(switchHtml)) {
    throw new Error("The standalone Switch Toolbox page still references a local script or stylesheet.");
  }
  await mkdir(path.dirname(switchOutputFile), { recursive: true });
  await writeFile(switchOutputFile, switchHtml);
  console.info(`Built dedicated Switch Toolbox page at ${switchOutputFile} (${(Buffer.byteLength(switchHtml) / 1024).toFixed(0)} KiB).`);
  const embeddedSource = switchHtml.replace(
    'href="/" aria-label="Back to WoollyTools Studio"',
    'href="#" data-switch-webbox-back aria-label="Back to Studio"',
  );
  const embeddedSwitchWebbox = `<script id="embeddedSwitchWebboxGzip" type="application/octet-stream">${gzipSync(Buffer.from(embeddedSource)).toString("base64")}</script>`;
  if (!html.includes("</body>")) throw new Error("The standalone Studio page has no closing body tag for the embedded Switch WebBox.");
  html = html.replace("</body>", `${embeddedSwitchWebbox}</body>`);
  await writeFile(outputFile, html);
  console.info(`Embedded Switch WebBox offline page (${(Buffer.byteLength(embeddedSwitchWebbox) / 1024 / 1024).toFixed(1)} MiB compressed and encoded).`);

  const merinoTemplate = await readFile(path.join(webDir, "merino.template.html"), "utf8");
  const merinoEntry = '<script type="module" src="./merino-entry.js"></script>';
  if (!merinoTemplate.includes(merinoEntry)) {
    throw new Error("Could not find the Merino browser page entry.");
  }
  await writeFile(merinoTempInput, merinoTemplate);
  await build({
    configFile: false,
    root: webDir,
    publicDir: false,
    plugins: [viteSingleFile()],
    build: {
      target: "esnext",
      outDir: merinoTempOutput,
      emptyOutDir: true,
      assetsInlineLimit: 32 * 1024 * 1024,
      rollupOptions: {
        input: merinoTempInput,
        output: { inlineDynamicImports: true },
      },
    },
  });
  const merinoHtml = await readFile(path.join(merinoTempOutput, ".merino-build-input.html"), "utf8");
  if (/<(?:script|link)[^>]+(?:src|href)="\.\/(?:merino-entry\.js|merino-browser\.css)/i.test(merinoHtml)) {
    throw new Error("The standalone Merino page still references a local script or stylesheet.");
  }
  await mkdir(path.dirname(merinoOutputFile), { recursive: true });
  await writeFile(merinoOutputFile, merinoHtml);
  console.info(`Built dedicated Merino page at ${merinoOutputFile} (${(Buffer.byteLength(merinoHtml) / 1024).toFixed(0)} KiB).`);
  const embeddedMerinoSource = merinoHtml.replace(
    'href="/" data-merino-back',
    'href="#" data-merino-back',
  );
  const embeddedMerino = `<script id="embeddedMerinoGzip" type="application/octet-stream">${gzipSync(Buffer.from(embeddedMerinoSource)).toString("base64")}</script>`;
  html = html.replace("</body>", `${embeddedMerino}</body>`);
  await writeFile(outputFile, html);
  console.info(`Embedded Merino offline page (${(Buffer.byteLength(embeddedMerino) / 1024 / 1024).toFixed(1)} MiB compressed and encoded).`);

  const miyamotoTemplate = await readFile(path.join(webDir, "miyamoto.template.html"), "utf8");
  const miyamotoEntry = '<script type="module" src="./miyamoto-entry.js"></script>';
  if (!miyamotoTemplate.includes(miyamotoEntry)) {
    throw new Error("Could not find the Miyamoto browser page entry.");
  }
  await writeFile(miyamotoTempInput, miyamotoTemplate);
  await build({
    configFile: false,
    root: webDir,
    publicDir: false,
    plugins: [viteSingleFile()],
    build: {
      target: "esnext",
      outDir: miyamotoTempOutput,
      emptyOutDir: true,
      rollupOptions: {
        input: miyamotoTempInput,
        output: { inlineDynamicImports: true },
      },
    },
  });
  const miyamotoHtml = await readFile(path.join(miyamotoTempOutput, ".miyamoto-build-input.html"), "utf8");
  if (/<(?:script|link)[^>]+(?:src|href)="\.\/(?:miyamoto-entry\.js|miyamoto-browser\.css)/i.test(miyamotoHtml)) {
    throw new Error("The standalone Miyamoto page still references a local script or stylesheet.");
  }
  await mkdir(path.dirname(miyamotoOutputFile), { recursive: true });
  await writeFile(miyamotoOutputFile, miyamotoHtml);
  console.info(`Built Miyamoto browser page at ${miyamotoOutputFile} (${(Buffer.byteLength(miyamotoHtml) / 1024).toFixed(0)} KiB).`);
  const embeddedMiyamotoSource = miyamotoHtml.replace(
    'href="/" id="miyamotoBack"',
    'href="#" data-miyamoto-back',
  );
  const embeddedMiyamoto = `<script id="embeddedMiyamotoGzip" type="application/octet-stream">${gzipSync(Buffer.from(embeddedMiyamotoSource)).toString("base64")}</script>`;
  html = html.replace("</body>", `${embeddedMiyamoto}</body>`);
  await writeFile(outputFile, html);
  console.info(`Embedded Miyamoto offline page (${(Buffer.byteLength(embeddedMiyamoto) / 1024).toFixed(0)} KiB compressed and encoded).`);

  const spotlightTemplate = await readFile(path.join(webDir, "spotlight.template.html"), "utf8");
  const spotlightEntry = '<script type="module" src="./spotlight-entry.js"></script>';
  if (!spotlightTemplate.includes(spotlightEntry)) {
    throw new Error("Could not find the Spotlight browser page entry.");
  }
  await writeFile(spotlightTempInput, spotlightTemplate);
  await build({
    configFile: false,
    root: webDir,
    publicDir: false,
    plugins: [viteSingleFile()],
    build: {
      target: "esnext",
      outDir: spotlightTempOutput,
      emptyOutDir: true,
      rollupOptions: {
        input: spotlightTempInput,
        output: { inlineDynamicImports: true },
      },
    },
  });
  const spotlightHtml = await readFile(path.join(spotlightTempOutput, ".spotlight-build-input.html"), "utf8");
  if (/<(?:script|link)[^>]+(?:src|href)="\.\/(?:spotlight-entry\.js|spotlight-browser\.css)/i.test(spotlightHtml)) {
    throw new Error("The standalone Spotlight page still references a local script or stylesheet.");
  }
  await mkdir(path.dirname(spotlightOutputFile), { recursive: true });
  await writeFile(spotlightOutputFile, spotlightHtml);
  console.info(`Built Spotlight browser page at ${spotlightOutputFile} (${(Buffer.byteLength(spotlightHtml) / 1024).toFixed(0)} KiB).`);
  const embeddedSpotlightSource = spotlightHtml.replace(
    'href="/" id="spotlightBack"',
    'href="#" data-spotlight-back',
  );
  const embeddedSpotlight = `<script id="embeddedSpotlightGzip" type="application/octet-stream">${gzipSync(Buffer.from(embeddedSpotlightSource)).toString("base64")}</script>`;
  html = html.replace("</body>", `${embeddedSpotlight}</body>`);
  const finalValidation = validateStandaloneHtml(html);
  await writeFile(outputFile, html);
  const outputBytes = Buffer.byteLength(html);
  console.info(`Validated final standalone HTML with ${finalValidation.embeddedWasmCount} embedded WASM binaries.`);
  console.info(`Final standalone output: ${outputFile} (${outputBytes} bytes, ${(outputBytes / 1024 / 1024).toFixed(2)} MiB).`);
  console.info(`Embedded Spotlight offline page (${(Buffer.byteLength(embeddedSpotlight) / 1024).toFixed(0)} KiB compressed and encoded).`);

  const finalBytes = await readFile(outputFile);
  const updateManifest = {
    version: studioVersion,
    url: "../downloads/WoollyTools-Studio.html",
    sha256: createHash("sha256").update(finalBytes).digest("hex"),
  };
  const updateManifestDir = path.join(webDir, "update-checker");
  await mkdir(updateManifestDir, { recursive: true });
  await writeFile(
    path.join(updateManifestDir, "index.html"),
    `${JSON.stringify(updateManifest, null, 2)}\n`,
  );
  console.info(`Built update manifest for WoollyTools Studio ${updateManifest.version}.`);
} finally {
  await Promise.all([
    rm(tempInput, { force: true }),
    rm(tempOutput, { recursive: true, force: true }),
    rm(switchTempInput, { force: true }),
    rm(switchTempOutput, { recursive: true, force: true }),
    rm(merinoTempInput, { force: true }),
    rm(merinoTempOutput, { recursive: true, force: true }),
    rm(miyamotoTempInput, { force: true }),
    rm(miyamotoTempOutput, { recursive: true, force: true }),
    rm(spotlightTempInput, { force: true }),
    rm(spotlightTempOutput, { recursive: true, force: true }),
  ]);
}
