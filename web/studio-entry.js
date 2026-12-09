import { convertGtxToPngs } from "./gtx.js";
import { checkForStudioUpdate, UPDATE_MANIFEST_URLS } from "./studio-update-checker.js";
import { createEmbeddedEditorViewCache } from "./studio-embedded-views.js";

import "./gtx-runtime-offline.js";

const shell = document.querySelector(".shell");
const notice = document.querySelector(".offline-studio-notice");
const launcher = document.createElement("main");
launcher.className = "studio-launcher";
launcher.id = "studioLauncher";
launcher.innerHTML = `
  <div class="studio-launcher__wrap">
    <div class="studio-launcher__top"><span>WoollyTools Studio</span><span>Offline edition · local processing</span></div>
    <p class="studio-launcher__eyebrow">A small workshop for a woolly world</p>
    <h1>Choose an editor.</h1>
    <p class="studio-launcher__intro">Switch WebBox is available in version 1.0.0. The other editors are marked Coming Soon.</p>
    <div class="studio-launcher__grid">
      <section class="studio-launcher__card studio-launcher__card--pending" aria-labelledby="woollyToolsCardTitle">
        <div class="studio-launcher__icon" aria-hidden="true"><svg viewBox="0 0 48 48"><path d="M8 10h32v28H8zM15 17h7v7h-7zm11 0h7v7h-7zm-11 11h7v7h-7zm11 0h7v7h-7z"/></svg></div>
        <span class="studio-launcher__tag">Coming Soon · v1.0.0</span>
        <h2 id="woollyToolsCardTitle">WoollyTools</h2>
        <p>YWW and Wii U file tools, including supported GFA, BFRES, GTX, MAPBIN, and BSON workflows.</p>
        <button class="studio-launcher__open" id="openWoollyTools" type="button" disabled aria-disabled="true">Coming Soon · v1.0.0</button>
        <p id="studioLaunchStatus" role="status" aria-live="polite"></p>
      </section>
      <section class="studio-launcher__card studio-launcher__card--pending" aria-labelledby="spotlightTitle">
        <div class="studio-launcher__icon" aria-hidden="true"><svg viewBox="0 0 48 48"><path d="M24 5 43 24 24 43 5 24 24 5Zm0 9-10 10 10 10 10-10-10-10Zm0 5 5 5-5 5-5-5 5-5Z"/></svg></div>
        <span class="studio-launcher__tag">Coming Soon · v1.0.0</span>
        <h2 id="spotlightTitle">Spotlight</h2>
        <p>Inspect Super Mario 3D World SZS/SARC stages, edit supported BYML scene positions and structured data, and rebuild local copies.</p>
        <button class="studio-launcher__open" id="openSpotlight" type="button" disabled aria-disabled="true">Coming Soon · v1.0.0</button>
        <p id="spotlightLaunchStatus" role="status" aria-live="polite"></p>
      </section>
      <section class="studio-launcher__card" aria-labelledby="toolboxTitle">
        <div class="studio-launcher__icon" aria-hidden="true"><svg viewBox="0 0 48 48"><path d="m24 5 18 10v18L24 43 6 33V15L24 5Zm0 6-12 7 12 7 12-7-12-7Zm-14 12v7l11 6v-7l-11-6Zm28 0-11 6v7l11-6v-7Z"/></svg></div>
        <span class="studio-launcher__tag">Browser port · offline</span>
        <h2 id="toolboxTitle">Switch WebBox</h2>
        <p>Open Nintendo resources locally, edit supported structured formats, and export files without uploading.</p>
        <button class="studio-launcher__open" id="openSwitchToolbox" type="button">Open Switch WebBox <span aria-hidden="true">→</span></button>
        <p id="switchLaunchStatus" role="status" aria-live="polite"></p>
      </section>
      <section class="studio-launcher__card studio-launcher__card--pending" aria-labelledby="merinoTitle">
        <div class="studio-launcher__icon" aria-hidden="true"><svg viewBox="0 0 48 48"><path d="M8 27c0-10 8-18 18-18 8 0 14 5 14 12 0 6-5 10-11 10h-5c-4 0-6 2-6 5 0 2-2 4-4 4-4 0-6-6-6-13Zm9-7a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm11-2a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7 7a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/></svg></div>
        <span class="studio-launcher__tag">Coming Soon · v1.0.0</span>
        <h2 id="merinoTitle">Merino</h2>
        <p>Browse YWW GFA archives, edit MAPBIN level placements, and rebuild Good-Feel BSON files locally.</p>
        <button class="studio-launcher__open" id="openMerino" type="button" disabled aria-disabled="true">Coming Soon · v1.0.0</button>
        <p id="merinoLaunchStatus" role="status" aria-live="polite"></p>
      </section>
      <section class="studio-launcher__card studio-launcher__card--pending" aria-labelledby="miyamotoTitle">
        <div class="studio-launcher__icon" aria-hidden="true"><svg viewBox="0 0 48 48"><path d="M7 8h14v14H7V8Zm20 0h14v14H27V8ZM7 28h14v13H7V28Zm20 0h14v13H27V28ZM12 13v4h4v-4h-4Zm20 0v4h4v-4h-4ZM12 32v5h4v-5h-4Zm20 0v5h4v-5h-4Z"/></svg></div>
        <span class="studio-launcher__tag">Coming Soon · v1.0.0</span>
        <h2 id="miyamotoTitle">Miyamoto</h2>
        <p>Edit NSMBU/NSLU course objects, sprites, and path nodes inside SZS levels. Desktop tileset rendering and full desktop feature parity are not included.</p>
        <button class="studio-launcher__open" id="openMiyamoto" type="button" disabled aria-disabled="true">Coming Soon · v1.0.0</button>
        <p id="miyamotoLaunchStatus" role="status" aria-live="polite"></p>
      </section>
    </div>
    <p class="studio-launcher__footer">Version 1.0.0 includes Switch WebBox. WoollyTools, Merino, Miyamoto, and Spotlight are Coming Soon. No game data or server storage is included.</p>
  </div>`;
if (shell) document.body.insertBefore(launcher, shell);

const embeddedEditorViews = createEmbeddedEditorViewCache(launcher);
const showCachedEmbeddedEditor = (key, status) => embeddedEditorViews.show(key, status);
const hideEmbeddedEditor = (view) => embeddedEditorViews.hide(view);

let editorLoadPromise;
const openButton = document.getElementById("openWoollyTools");
const launchStatus = document.getElementById("studioLaunchStatus");
const backButton = document.createElement("button");
backButton.type = "button";
backButton.className = "studio-launcher__open";
backButton.textContent = "Back to Studio";
backButton.addEventListener("click", () => {
  if (shell) shell.hidden = true;
  launcher.hidden = false;
  launcher.scrollIntoView({ behavior: "smooth", block: "start" });
});
notice?.append(" ", backButton);

async function openWoollyTools() {
  if (!shell || !openButton) throw new Error("The WoollyTools workspace could not be opened.");
  openButton.disabled = true;
  launchStatus.textContent = "Starting the included local tools…";
  try {
    editorLoadPromise ||= import("./app.js").catch((error) => {
      editorLoadPromise = undefined;
      throw error;
    });
    await editorLoadPromise;
    shell.classList.remove("switch-toolbox-only");
    shell.hidden = false;
    launcher.hidden = true;
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (error) {
    launchStatus.textContent = `Could not start WoollyTools: ${error.message || String(error)}`;
  } finally {
    openButton.disabled = false;
  }
}
openButton?.addEventListener("click", () => void openWoollyTools());
async function openSwitchToolbox() {
  const smokeMode = new URLSearchParams(location.search).get("switch-toolbox-smoke") === "1";
  const status = document.getElementById("switchLaunchStatus");
  if (!smokeMode && showCachedEmbeddedEditor("switch-toolbox", status)) return;
  const packed = document.getElementById("embeddedSwitchWebboxGzip")?.textContent?.trim();
  if (packed && !smokeMode) {
    const button = document.getElementById("openSwitchToolbox");
    try {
      if (!("DecompressionStream" in window)) throw new Error("This browser does not support the bundled offline WebBox decoder.");
      if (button) button.disabled = true;
      if (status) status.textContent = "Loading the bundled Switch WebBox…";
      const compressed = Uint8Array.from(atob(packed), (character) => character.charCodeAt(0));
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
      const embeddedHtml = await new Response(stream).text();
      const view = document.createElement("section");
      view.setAttribute("aria-label", "Switch WebBox offline editor");
      view.style.cssText = "position:fixed;inset:0;z-index:10000;background:#11131b";
      const back = document.createElement("button");
      back.type = "button";
      back.textContent = "← Back to Studio";
      back.style.cssText = "position:absolute;z-index:2;top:12px;left:14px;border:1px solid #455064;border-radius:8px;background:#171923;color:#e8edf5;padding:9px 13px;font:700 13px system-ui;cursor:pointer";
      const frame = document.createElement("iframe");
      frame.title = "Switch WebBox";
      frame.style.cssText = "width:100%;height:100%;border:0";
      frame.addEventListener("load", () => {
        frame.contentDocument?.querySelector("[data-switch-webbox-back]")?.addEventListener("click", (event) => {
          event.preventDefault();
          hideEmbeddedEditor(view);
        });
      });
      back.addEventListener("click", () => {
        hideEmbeddedEditor(view);
      });
      view.append(back, frame);
      document.body.append(view);
      embeddedEditorViews.register("switch-toolbox", view);
      launcher.hidden = true;
      frame.srcdoc = embeddedHtml;
      if (status) status.textContent = "";
    } catch (error) {
      if (status) status.textContent = `Could not start Switch WebBox: ${error.message || String(error)}`;
    } finally {
      if (button) button.disabled = false;
    }
    return;
  }
  if (!smokeMode && location.protocol !== "file:") {
    location.assign(new URL("../switch-toolbox/", location.href));
    return;
  }
  if (!smokeMode) {
    const status = document.getElementById("switchLaunchStatus");
    if (status) status.textContent = "The embedded Switch WebBox data is missing from this download.";
    return;
  }
  await openWoollyTools();
  const workbench = document.getElementById("switchToolboxWorkbench");
  const archiveInput = document.getElementById("switchArchiveInput");
  if (shell && !shell.hidden && workbench) {
    shell.classList.add("switch-toolbox-only");
    workbench.scrollIntoView({ behavior: "smooth", block: "start" });
    window.setTimeout(() => archiveInput?.focus(), 450);
  }
}
document.getElementById("openSwitchToolbox")?.addEventListener("click", () => void openSwitchToolbox());
async function openMerino() {
  const status = document.getElementById("merinoLaunchStatus");
  const button = document.getElementById("openMerino");
  if (showCachedEmbeddedEditor("merino", status)) return;
  const packed = document.getElementById("embeddedMerinoGzip")?.textContent?.trim();
  if (!packed && location.protocol !== "file:") {
    location.assign(new URL("../merino/", location.href));
    return;
  }
  if (!packed) {
    if (status) status.textContent = "The embedded Merino editor is missing from this download.";
    return;
  }
  try {
    if (!("DecompressionStream" in window)) throw new Error("This browser does not support the bundled Merino decoder.");
    if (button) button.disabled = true;
    if (status) status.textContent = "Loading the bundled Merino editor…";
    const compressed = Uint8Array.from(atob(packed), (character) => character.charCodeAt(0));
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
    const embeddedHtml = await new Response(stream).text();
    const view = document.createElement("section");
    view.setAttribute("aria-label", "Merino offline editor");
    view.style.cssText = "position:fixed;inset:0;z-index:10000;background:#11131b";
    const back = document.createElement("button");
    back.type = "button";
    back.textContent = "← Back to Studio";
    back.style.cssText = "position:absolute;z-index:2;top:12px;left:14px;border:1px solid #455064;border-radius:8px;background:#171923;color:#e8edf5;padding:9px 13px;font:700 13px system-ui;cursor:pointer";
    const frame = document.createElement("iframe");
    frame.title = "Merino";
    frame.style.cssText = "width:100%;height:100%;border:0";
    const returnToLauncher = () => {
      hideEmbeddedEditor(view);
    };
    back.addEventListener("click", returnToLauncher);
    frame.addEventListener("load", () => {
      frame.contentDocument?.querySelector("[data-merino-back]")?.addEventListener("click", (event) => {
        event.preventDefault();
        returnToLauncher();
      });
    });
    view.append(back, frame);
    document.body.append(view);
    embeddedEditorViews.register("merino", view);
    launcher.hidden = true;
    frame.srcdoc = embeddedHtml;
    if (status) status.textContent = "";
  } catch (error) {
    if (status) status.textContent = `Could not start Merino: ${error.message || String(error)}`;
  } finally {
    if (button) button.disabled = false;
  }
}
document.getElementById("openMerino")?.addEventListener("click", () => void openMerino());
async function openMiyamoto() {
  const status = document.getElementById("miyamotoLaunchStatus");
  const button = document.getElementById("openMiyamoto");
  if (showCachedEmbeddedEditor("miyamoto", status)) return;
  const packed = document.getElementById("embeddedMiyamotoGzip")?.textContent?.trim();
  if (!packed && location.protocol !== "file:") {
    location.assign(new URL("../miyamoto/", location.href));
    return;
  }
  if (!packed) {
    if (status) status.textContent = "The embedded Miyamoto browser editor is missing from this download.";
    return;
  }
  try {
    if (!("DecompressionStream" in window)) throw new Error("This browser does not support the bundled Miyamoto decoder.");
    if (button) button.disabled = true;
    if (status) status.textContent = "Loading the bundled Miyamoto editor…";
    const compressed = Uint8Array.from(atob(packed), (character) => character.charCodeAt(0));
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
    const embeddedHtml = await new Response(stream).text();
    const view = document.createElement("section");
    view.setAttribute("aria-label", "Miyamoto offline course editor");
    view.style.cssText = "position:fixed;inset:0;z-index:10000;background:#11131b";
    const back = document.createElement("button");
    back.type = "button";
    back.textContent = "← Back to Studio";
    back.style.cssText = "position:absolute;z-index:2;top:12px;left:14px;border:1px solid #455064;border-radius:8px;background:#171923;color:#e8edf5;padding:9px 13px;font:700 13px system-ui;cursor:pointer";
    const frame = document.createElement("iframe");
    frame.title = "Miyamoto Browser";
    frame.style.cssText = "width:100%;height:100%;border:0";
    const returnToLauncher = () => {
      hideEmbeddedEditor(view);
    };
    back.addEventListener("click", returnToLauncher);
    frame.addEventListener("load", () => {
      frame.contentDocument?.querySelector("[data-miyamoto-back]")?.addEventListener("click", (event) => {
        event.preventDefault();
        returnToLauncher();
      });
    });
    view.append(back, frame);
    document.body.append(view);
    embeddedEditorViews.register("miyamoto", view);
    launcher.hidden = true;
    frame.srcdoc = embeddedHtml;
    if (status) status.textContent = "";
  } catch (error) {
    if (status) status.textContent = `Could not start Miyamoto: ${error.message || String(error)}`;
  } finally {
    if (button) button.disabled = false;
  }
}
document.getElementById("openMiyamoto")?.addEventListener("click", () => void openMiyamoto());
async function openSpotlight() {
  const status = document.getElementById("spotlightLaunchStatus");
  const button = document.getElementById("openSpotlight");
  if (showCachedEmbeddedEditor("spotlight", status)) return;
  const packed = document.getElementById("embeddedSpotlightGzip")?.textContent?.trim();
  if (!packed && location.protocol !== "file:") {
    location.assign(new URL("../spotlight/", location.href));
    return;
  }
  if (!packed) {
    if (status) status.textContent = "The embedded Spotlight browser editor is missing from this download.";
    return;
  }
  try {
    if (!("DecompressionStream" in window)) throw new Error("This browser does not support the bundled Spotlight decoder.");
    if (button) button.disabled = true;
    if (status) status.textContent = "Loading the bundled Spotlight editor…";
    const compressed = Uint8Array.from(atob(packed), (character) => character.charCodeAt(0));
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
    const embeddedHtml = await new Response(stream).text();
    const view = document.createElement("section");
    view.setAttribute("aria-label", "Spotlight offline stage editor");
    view.style.cssText = "position:fixed;inset:0;z-index:10000;background:#11131b";
    const back = document.createElement("button");
    back.type = "button";
    back.textContent = "← Back to Studio";
    back.style.cssText = "position:absolute;z-index:2;top:12px;left:14px;border:1px solid #455064;border-radius:8px;background:#171923;color:#e8edf5;padding:9px 13px;font:700 13px system-ui;cursor:pointer";
    const frame = document.createElement("iframe");
    frame.title = "Spotlight Browser";
    frame.style.cssText = "width:100%;height:100%;border:0";
    const returnToLauncher = () => {
      hideEmbeddedEditor(view);
    };
    back.addEventListener("click", returnToLauncher);
    frame.addEventListener("load", () => {
      frame.contentDocument?.querySelector("[data-spotlight-back]")?.addEventListener("click", (event) => {
        event.preventDefault();
        returnToLauncher();
      });
    });
    view.append(back, frame);
    document.body.append(view);
    embeddedEditorViews.register("spotlight", view);
    launcher.hidden = true;
    frame.srcdoc = embeddedHtml;
    if (status) status.textContent = "";
  } catch (error) {
    if (status) status.textContent = `Could not start Spotlight: ${error.message || String(error)}`;
  } finally {
    if (button) button.disabled = false;
  }
}
document.getElementById("openSpotlight")?.addEventListener("click", () => void openSpotlight());
document.getElementById("backFromSwitchToolbox")?.addEventListener("click", () => {
  shell?.classList.remove("switch-toolbox-only");
  if (shell) shell.hidden = true;
  launcher.hidden = false;
  launcher.scrollIntoView({ behavior: "smooth", block: "start" });
});

if (UPDATE_MANIFEST_URLS.length) {
  if (notice) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Check for updates";
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        const result = await checkForStudioUpdate();
        window.alert(result.message);
      } catch (error) {
        window.alert(error.message || String(error));
      } finally {
        button.disabled = false;
      }
    });
    notice.append(" ", button);
  }
}

if (new URLSearchParams(location.search).get("gtx-runtime-smoke") === "1") {
  await openYwwLevelEditor();
  const report = document.createElement("output");
  report.id = "offlineGtxRuntimeSmoke";
  report.dataset.editor = shell && !shell.hidden && document.getElementById("mapbinCanvas") ? "yww-level-editor" : "missing";
  report.textContent = "Loading bundled GTX runtime…";
  document.body.append(report);
  try {
    await convertGtxToPngs(new Uint8Array(32), "smoke.gtx");
    throw new Error("The invalid GTX smoke input unexpectedly decoded.");
  } catch (error) {
    const expectedInvalidInput = String(error.message || error).includes("Invalid file header!");
    report.dataset.result = expectedInvalidInput ? "passed" : "failed";
    report.textContent = expectedInvalidInput
      ? `Offline GTX runtime loaded and rejected malformed input safely: ${error.message || String(error)}`
      : `Offline GTX runtime smoke failed: ${error.message || String(error)}`;
  }
}
if (new URLSearchParams(location.search).get("switch-toolbox-smoke") === "1") {
  await openSwitchToolbox();
  const report = document.createElement("output");
  report.id = "switchToolboxSmoke";
  report.dataset.editor = shell && !shell.hidden && document.getElementById("switchArchiveInput") ? "switch-toolbox" : "missing";
  report.textContent = report.dataset.editor === "switch-toolbox" ? "Switch Toolbox browser workbench opened." : "Switch Toolbox browser workbench failed to open.";
  document.body.append(report);
}
if (new URLSearchParams(location.search).get("editor") === "switch-toolbox") {
  await openSwitchToolbox();
}
