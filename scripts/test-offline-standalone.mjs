import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import nodeAssert from "node:assert/strict";
import JSZip from "jszip";
import { validateStandaloneHtml } from "./standalone-html-checks.mjs";

import initWasm, { extract_gfa, pack_gfa, pack_gfa_layout } from "../web/pkg/woollytools_wasm.js";
import { encodeSarc } from "../web/miyamoto-core.js";
import { decodeMsbt } from "../web/msbt.js";
import { decodeNloc, encodeNloc } from "../web/data-formats.js";
import { extractSarcFile, decompressYaz0 } from "../web/wiiu.js";
import { encodeU8Archive, extractU8Archive } from "../web/u8.js";
import { nintendoLzCompress, yaz0Compress } from "../web/compression.js";
import { readSwitchArchive, setSwitchArchiveGfaRuntime } from "../web/switch-toolbox-workbench.js";

const packageDirectory = path.resolve(import.meta.dirname, "..");
const standalonePath = path.join(packageDirectory, "web/downloads/WoollyTools-Studio.html");
const manifestPath = path.join(packageDirectory, "web/update-checker/index.html");
const chromiumPath = process.env.CHROMIUM_PATH || "/repl/tools/bin/chromium";
const workDirectory = await mkdtemp(path.join(os.tmpdir(), "woollytools-offline-smoke-"));
const profileDirectory = path.join(workDirectory, "profile");
const downloadsDirectory = path.join(workDirectory, "downloads");
const fixturePath = path.join(workDirectory, "offline-smoke.sarc");
const msbtFixturePath = path.join(workDirectory, "offline-control.msbt");
const nlocFixturePath = path.join(workDirectory, "nested-offline-text.nloc");
const barsListFixturePath = path.join(workDirectory, "offline-audio.barslist");
const addedFilePath = path.join(workDirectory, "offline-added.txt");
const archiveAddedFilePath = path.join(workDirectory, "offline-family-added.txt");
const arcFixturePath = path.join(workDirectory, "offline-family.arc");
const szsFixturePath = path.join(workDirectory, "offline-family.szs");
const gfaFixturePath = path.join(workDirectory, "offline-family.gfa");
const compressionFixturePath = path.join(workDirectory, "offline-compression.bin");
let browser;
let socket;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function testStandaloneValidatorRejectsUnsafeArtifacts() {
  const safeFixture = '<script>WebAssembly.instantiate(new Uint8Array()); fetch("data:,");</script>' +
    '<script>window.fetch = (input) => Promise.reject(new Error("Network access is disabled in the standalone offline edition."));' +
    'XMLHttpRequest.prototype.open = function() {};</script>' +
    '<script type="application/wasm">data:application/wasm;base64,AGFzbQEAAAA=</script>';
  const rejectedCases = [
    ['an external script', '<script src="https://example.invalid/app.js"></script>'],
    ['an external stylesheet', '<link rel="stylesheet" href="https://example.invalid/app.css">'],
    ['a stylesheet without an embedded resource', '<link rel="stylesheet">'],
    ['an external CSS import', '<style>@import url("https://example.invalid/app.css");</style>'],
    ['a missing embedded WASM binary', safeFixture.replace("data:application/wasm;base64,AGFzbQEAAAA=", "")],
    ['missing WebAssembly initialization code', safeFixture.replace("WebAssembly.instantiate", "initializeWasm")],
    ['a missing runtime fetch guard', safeFixture.replace("Network access is disabled in the standalone offline edition.", "Offline")],
  ];
  for (const [description, html] of rejectedCases) {
    nodeAssert.throws(() => validateStandaloneHtml(html), undefined, `The validator must reject ${description}.`);
  }
}

function connectDevTools(devtools) {
  const pending = new Map();
  const networkRequests = [];
  const browserErrors = [];
  let nextId = 0;

  devtools.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result || {});
    }
    if (message.method === "Network.requestWillBeSent") {
      networkRequests.push(message.params.request.url);
    }
    if (message.method === "Runtime.exceptionThrown") {
      browserErrors.push(message.params.exceptionDetails.text || "Runtime exception");
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      browserErrors.push(message.params.args.map((arg) => arg.value || arg.description || "").join(" "));
    }
  });

  return {
    devtools,
    networkRequests,
    browserErrors,
    call(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, { resolve, reject });
        devtools.send(JSON.stringify({ id, method, params }));
      });
    },
  };
}

async function evaluate(connection, expression, returnByValue = true) {
  const response = await connection.call("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue,
  });
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
  }
  return response.result;
}

async function waitFor(connection, expression, description, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await evaluate(connection, expression);
    if (result.value) return result.value;
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${description}.`);
}

async function getFreePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function getPageTarget(port) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = targets.find((target) => target.type === "page" && target.url.startsWith("file:"));
      if (page) return page;
    } catch {
      // Chrome can take a few seconds to expose its debugging endpoint.
    }
    await delay(250);
  }
  throw new Error("Chromium did not expose the standalone file to DevTools.");
}

async function waitForDownload(directory, description, predicate = () => true, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const files = await readdir(directory);
    const completed = files.filter((file) => !file.endsWith(".crdownload") && predicate(file));
    if (completed.length) return path.join(directory, completed[0]);
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${description}.`);
}

async function setFileInput(connection, expression, filePath) {
  const input = await evaluate(connection, expression, false);
  const described = await connection.call("DOM.describeNode", { objectId: input.objectId });
  await connection.call("DOM.setFileInputFiles", {
    backendNodeId: described.node.backendNodeId,
    files: [filePath],
  });
}

function makeMsbtFixture() {
  const token = Uint8Array.of(0x0e, 0x00, 0x01, 0x00, 0x01, 0x00, 0x02, 0x00, 0xcd, 0x00);
  const text = "Before";
  const suffix = "After";
  const bodyText = new Uint8Array((text.length + suffix.length + 1) * 2 + token.length);
  const view = new DataView(bodyText.buffer);
  let cursor = 0;
  for (const character of text) {
    view.setUint16(cursor, character.charCodeAt(0), true);
    cursor += 2;
  }
  bodyText.set(token, cursor);
  cursor += token.length;
  for (const character of `${suffix}\u0000`) {
    view.setUint16(cursor, character.charCodeAt(0), true);
    cursor += 2;
  }

  const body = new Uint8Array(8 + bodyText.length);
  const bodyView = new DataView(body.buffer);
  bodyView.setUint32(0, 1, true);
  bodyView.setUint32(4, 8, true);
  body.set(bodyText, 8);

  const sectionSize = Math.ceil((16 + body.length) / 16) * 16;
  const section = new Uint8Array(sectionSize).fill(0xab);
  section.set(new TextEncoder().encode("TXT2"));
  new DataView(section.buffer).setUint32(4, body.length, true);
  section.fill(0, 8, 16);
  section.set(body, 16);

  const output = new Uint8Array(32 + section.length);
  output.set(new TextEncoder().encode("MsgStdBn"));
  const header = new DataView(output.buffer);
  header.setUint16(8, 0xfffe, false);
  header.setUint16(10, 0, true);
  output[12] = 1;
  output[13] = 3;
  header.setUint16(14, 1, true);
  header.setUint16(16, 7, true);
  header.setUint32(18, output.length, true);
  output.set(section, 32);
  return output;
}

function makeBarsListFixture() {
  const bytes = new Uint8Array(16);
  bytes.set(new TextEncoder().encode("ARSL"));
  const view = new DataView(bytes.buffer);
  view.setUint16(4, 0xfeff, false);
  view.setUint16(6, 2, false);
  view.setUint32(8, 0, false);
  view.setUint32(12, 1, false);
  return bytes;
}

try {
  testStandaloneValidatorRejectsUnsafeArtifacts();
  const standaloneBytes = await readFile(standalonePath);
  const standaloneHtml = standaloneBytes.toString("utf8");
  const standaloneValidation = validateStandaloneHtml(standaloneHtml);
  const manifestHtml = await readFile(manifestPath, "utf8");
  const manifest = JSON.parse(manifestHtml);
  const sha256 = createHash("sha256").update(standaloneBytes).digest("hex");
  assert(manifest.version === "1.0.0", "The update manifest is not version 1.0.0.");
  assert(manifest.sha256 === sha256, "The standalone HTML checksum does not match the update manifest.");
  assert((await stat(standalonePath)).size > 20_000_000, "The standalone HTML is unexpectedly small.");

  await initWasm({ module_or_path: await readFile(path.join(packageDirectory, "web/pkg/woollytools_wasm_bg.wasm")) });
  setSwitchArchiveGfaRuntime({
    extract: (bytes) => extract_gfa(bytes),
    pack: (files, version, compression, gfcpOffset, alignment = 0x10) =>
      pack_gfa_layout(files, version, compression, gfcpOffset, alignment),
  });
  await writeFile(fixturePath, encodeSarc([
    { name: "offline-smoke.txt", data: new TextEncoder().encode("Offline embedded editor check") },
  ]));
  await writeFile(arcFixturePath, nintendoLzCompress(encodeU8Archive([
    { name: "offline-arc.txt", data: new TextEncoder().encode("ARC/U8 offline edit") },
  ]), 0x11));
  await writeFile(szsFixturePath, yaz0Compress(encodeSarc([
    { name: "offline-szs.txt", data: new TextEncoder().encode("SZS/SARC offline edit") },
  ])));
  await writeFile(gfaFixturePath, pack_gfa([
    { name: "offline-gfa.txt", data: new TextEncoder().encode("GFA offline edit") },
  ], "3.1", "bpe", true));
  await writeFile(archiveAddedFilePath, new TextEncoder().encode("Added through the offline editor"));
  await writeFile(compressionFixturePath, new TextEncoder().encode("Standalone compression tool check\n".repeat(200)));
  await writeFile(msbtFixturePath, makeMsbtFixture());
  await writeFile(nlocFixturePath, encodeNloc({
    format: "NLOC",
    byteOrder: "little-endian",
    languageId: 1,
    unknown0x10: 0,
    entries: [{ id: 42, text: "Before" }],
  }));
  await writeFile(barsListFixturePath, makeBarsListFixture());
  await writeFile(addedFilePath, new TextEncoder().encode("Saved and reopened offline"));
  await mkdir(downloadsDirectory);
  const port = await getFreePort();
  browser = spawn(chromiumPath, [
    "--headless=new",
    "--no-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--disable-dev-shm-usage",
    "--disable-background-networking",
    "--host-resolver-rules=MAP * ~NOTFOUND",
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${port}`,
    "--remote-allow-origins=*",
    `--user-data-dir=${profileDirectory}`,
    pathToFileURL(standalonePath).href,
  ], { stdio: "ignore" });

  const target = await getPageTarget(port);
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  const connection = connectDevTools(socket);

  await connection.call("Page.enable");
  await connection.call("Runtime.enable");
  await connection.call("Network.enable");
  await connection.call("DOM.enable");
  await connection.call("Browser.setDownloadBehavior", {
    behavior: "allow",
    downloadPath: downloadsDirectory,
  });

  const title = (await evaluate(connection, "document.title")).value;
  assert(title.includes("v1.0.0"), "The standalone page title does not show v1.0.0.");
  await waitFor(connection, "!!document.querySelector('#openSwitchToolbox')", "the Studio launcher");
  const launcherAccess = await evaluate(connection, `(()=>({
    switchWebboxEnabled:!document.querySelector("#openSwitchToolbox").disabled,
    lockedEditors:["openWoollyTools","openMerino","openMiyamoto","openSpotlight"].map(id=>{
      const button=document.querySelector("#"+id);
      return {id,disabled:button?.disabled===true,comingSoon:button?.textContent.includes("Coming Soon · v1.0.0")===true};
    })
  }))()`);
  assert(launcherAccess.value.switchWebboxEnabled, "Switch WebBox must be enabled in the release launcher.");
  assert(
    launcherAccess.value.lockedEditors.every((editor) => editor.disabled && editor.comingSoon),
    "Every unavailable editor must remain disabled and labeled Coming Soon in the standalone launcher.",
  );
  await evaluate(connection, 'document.querySelector("#openSwitchToolbox").click()');

  const editorState = await waitFor(
    connection,
    `(()=>{const doc=document.querySelector('[aria-label="Switch WebBox offline editor"] iframe')?.contentDocument;
      const workbench=doc?.querySelector("#switchToolboxWorkbench");
      return doc?.readyState==="complete" && workbench?.dataset.ready==="true"
        ? {projectsInitiallyCollapsed:doc.querySelector("#switchProjectPanel")?.open===false} : null})()`,
    "the embedded Switch WebBox and initialized WASM runtime",
  );
  assert(editorState.projectsInitiallyCollapsed, "The Projects section should start collapsed.");

  const networkGuardState = await evaluate(connection, `(async()=>({
    fetchBlocked:await window.fetch("https://offline-check.invalid/runtime-probe")
      .then(()=>false, error=>error.message.includes("Network access is disabled")),
    xhrBlocked:(()=>{try{const request=new XMLHttpRequest();request.open("GET","https://offline-check.invalid/runtime-probe");return false}
      catch(error){return error.message.includes("Network access is disabled")}})()
  }))()`);
  assert(networkGuardState.value.fetchBlocked, "The standalone fetch guard allowed an external runtime request.");
  assert(networkGuardState.value.xhrBlocked, "The standalone XMLHttpRequest guard allowed an external runtime request.");

  await evaluate(connection, `document.querySelector('[aria-label="Switch WebBox offline editor"] iframe')
    .contentDocument.querySelector("#switchProjectPanel>summary").click()`);
  const projectPanelState = await evaluate(connection, `(()=>{const doc=document.querySelector(
    '[aria-label="Switch WebBox offline editor"] iframe').contentDocument;
    const field=doc.querySelector("#switchProjectName");field.focus();
    const style=doc.defaultView.getComputedStyle(field);
    return {open:doc.querySelector("#switchProjectPanel").open,
      focusVisible:field.matches(":focus-visible"),outlineStyle:style.outlineStyle,outlineWidth:style.outlineWidth,
      patchToolsCollapsed:!doc.querySelector("#switchPatchTools").open};
  })()`);
  assert(projectPanelState.value.open, "The Projects panel did not open.");
  assert(projectPanelState.value.focusVisible && projectPanelState.value.outlineStyle === "solid"
    && projectPanelState.value.outlineWidth === "2px", "Focused workbench controls need a visible 2px focus ring.");
  assert(projectPanelState.value.patchToolsCollapsed, "Optional patch tools should remain secondary and collapsed by default.");
  await evaluate(connection, `document.querySelector('[aria-label="Switch WebBox offline editor"] iframe')
    .contentDocument.querySelector("#switchProjectPanel>summary").click()`);
  const projectsClosed = (await evaluate(connection, `!document.querySelector('[aria-label="Switch WebBox offline editor"] iframe')
    .contentDocument.querySelector("#switchProjectPanel").open`)).value;
  assert(projectsClosed, "The Projects section did not close.");

  await setFileInput(connection, `document.querySelector('[aria-label="Switch WebBox offline editor"] iframe')
    .contentDocument.querySelector("#switchOpenFiles")`, fixturePath);
  const fileTree = await waitFor(
    connection,
    `(()=>{const text=document.querySelector('[aria-label="Switch WebBox offline editor"] iframe')
      .contentDocument.querySelector("#switchFileTree")?.innerText||"";
      return text.includes("offline-smoke.txt") ? text : ""})()`,
    "the synthetic SARC entry to appear in the file tree",
  );

  const iframe = `document.querySelector('[aria-label="Switch WebBox offline editor"] iframe').contentDocument`;
  await evaluate(connection, `(()=>{const doc=${iframe};
    const row=[...doc.querySelectorAll(".switch-tree-row")].find(item=>item.querySelector(".switch-tree-name")?.textContent==="offline-smoke.sarc");
    if(!row) throw new Error("The synthetic archive row is missing.");
    row.querySelector(".switch-tree-select").click();
  })()`);
  await waitFor(connection, `!${iframe}.querySelector("#switchArchiveEditTools").hidden`, "archive edit controls");
  await evaluate(connection, `${iframe}.querySelector("#switchDownloadOriginal").click()`);
  await waitForDownload(downloadsDirectory, "the original synthetic archive",
    (file) => file === "offline-smoke.sarc");
  await evaluate(connection, `${iframe}.querySelector("#switchDownloadEntries").click()`);
  await waitForDownload(downloadsDirectory, "the synthetic archive contents ZIP",
    (file) => file === "offline-smoke.sarc.contents.zip");
  await evaluate(connection, `${iframe}.querySelector("#switchArchiveAddPath").value="offline-added.txt"`);
  await setFileInput(connection, `${iframe}.querySelector("#switchArchiveAddFiles")`, addedFilePath);
  await evaluate(connection, `${iframe}.querySelector("#switchAddArchiveEntry").click()`);
  await waitFor(connection, `${iframe}.querySelector("#switchBrowserStatus").textContent.includes("Added 1 file")`,
    "an archive entry to be added");
  await evaluate(connection, `${iframe}.querySelector("#switchRebuildArchive").click()`);
  await waitFor(connection, `${iframe}.querySelector("#switchBrowserStatus").textContent.includes("tracked in Projects")`,
    "the rebuilt archive to be tracked in the project");
  const rebuiltArchivePath = await waitForDownload(
    downloadsDirectory,
    "the rebuilt archive download",
    (file) => file === "offline-smoke.rebuilt.sarc",
  );
  assert(path.basename(rebuiltArchivePath) === "offline-smoke.rebuilt.sarc",
    "Rebuilt archive downloads should preserve the source filename and extension.");
  const projectModifiedCount = await evaluate(connection,
    `${iframe}.querySelector("#switchProjectModifiedCount").textContent`);
  assert(projectModifiedCount.value.includes("1 modified"), "The rebuilt archive was not tracked in Projects.");

  async function editArchiveInBrowser({
    fixture,
    fileName,
    addedPath,
    rebuiltName,
    reopen,
  }) {
    await setFileInput(connection, `${iframe}.querySelector("#switchOpenFiles")`, fixture);
    await waitFor(connection, `${iframe}.querySelector("#switchFileTree").innerText.includes(${JSON.stringify(fileName)})`,
      `${fileName} to appear in the file tree`);
    await evaluate(connection, `(()=>{const doc=${iframe};
      const row=[...doc.querySelectorAll(".switch-tree-row")].find(item=>item.querySelector(".switch-tree-name")?.textContent===${JSON.stringify(fileName)});
      if(!row) throw new Error(${JSON.stringify(`The ${fileName} archive row is missing.`)});
      row.querySelector(".switch-tree-select").click();
    })()`);
    await waitFor(connection, `!${iframe}.querySelector("#switchArchiveEditTools").hidden`, `${fileName} archive edit controls`);
    await evaluate(connection, `${iframe}.querySelector("#switchArchiveAddPath").value=${JSON.stringify(addedPath)}`);
    await setFileInput(connection, `${iframe}.querySelector("#switchArchiveAddFiles")`, archiveAddedFilePath);
    await evaluate(connection, `${iframe}.querySelector("#switchAddArchiveEntry").click()`);
    await waitFor(connection, `${iframe}.querySelector("#switchBrowserStatus").textContent.includes("Added 1 file")`,
      `a file to be added to ${fileName}`);
    await evaluate(connection, `${iframe}.querySelector("#switchRebuildArchive").click()`);
    const output = await waitForDownload(downloadsDirectory, `the rebuilt ${fileName}`, (file) => file === rebuiltName);
    const rebuiltBytes = new Uint8Array(await readFile(output));
    const reopened = reopen(rebuiltBytes);
    assert(reopened.some((entry) => entry.name === addedPath || entry.path === addedPath),
      `${fileName} rebuild did not preserve the newly added path.`);
    return `${fileName}: add, rebuild, and reopen passed`;
  }

  const arcEdit = await editArchiveInBrowser({
    fixture: arcFixturePath,
    fileName: "offline-family.arc",
    addedPath: "offline-added.txt",
    rebuiltName: "offline-family.rebuilt.arc",
    reopen: (bytes) => extractU8Archive(bytes).entries,
  });
  const szsEdit = await editArchiveInBrowser({
    fixture: szsFixturePath,
    fileName: "offline-family.szs",
    addedPath: "offline-added.txt",
    rebuiltName: "offline-family.rebuilt.szs",
    reopen: (bytes) => extractSarcFile(decompressYaz0(bytes)),
  });
  const gfaEdit = await editArchiveInBrowser({
    fixture: gfaFixturePath,
    fileName: "offline-family.gfa",
    addedPath: "offline-added.txt",
    rebuiltName: "offline-family.rebuilt.gfa",
    reopen: (bytes) => readSwitchArchive(bytes, "offline-family.gfa").entries,
  });

  await setFileInput(connection, `${iframe}.querySelector("#switchCompressionFile")`, compressionFixturePath);
  await evaluate(connection, `(()=>{const select=${iframe}.querySelector("#switchCompressionFormat");
    select.value="yaz0";select.dispatchEvent(new Event("change",{bubbles:true}));
    ${iframe}.querySelector("#switchCompressionCompress").click();
  })()`);
  const compressedPath = await waitForDownload(downloadsDirectory, "the standalone Yaz0 compression output",
    (file) => file === "offline-compression.bin.yaz0");
  nodeAssert.deepEqual(decompressYaz0(await readFile(compressedPath)),
    new Uint8Array(await readFile(compressionFixturePath)));
  await setFileInput(connection, `${iframe}.querySelector("#switchCompressionFile")`, compressedPath);
  await evaluate(connection, `${iframe}.querySelector("#switchCompressionDecompress").click()`);
  const decompressedPath = await waitForDownload(downloadsDirectory, "the standalone Yaz0 decompression output",
    (file) => file === "offline-compression.bin");
  nodeAssert.deepEqual(new Uint8Array(await readFile(decompressedPath)),
    new Uint8Array(await readFile(compressionFixturePath)));

  await evaluate(connection, `(()=>{const doc=${iframe};
    const set=(selector,value)=>{const input=doc.querySelector(selector);input.value=value;
      input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));};
    set("#switchProjectName","OfflineSmokeProject");
    set("#switchProjectConsole","WiiU");
    set("#switchProjectGameId","0005000010184D00");
    set("#switchProjectModName","OfflineTest");
    doc.querySelector("#switchProjectSave").click();
  })()`);
  const snapshotPath = await waitForDownload(
    downloadsDirectory,
    "the saved project snapshot",
    (file) => file.endsWith(".woollytools-wbx"),
  );
  const snapshotZip = await JSZip.loadAsync(await readFile(snapshotPath));
  const snapshotMetadata = JSON.parse(await snapshotZip.file("project.json").async("string"));
  nodeAssert.equal(snapshotMetadata.projectName, "OfflineSmokeProject");
  nodeAssert.equal(snapshotMetadata.console, "WiiU");
  nodeAssert.equal(snapshotMetadata.gameId, "0005000010184D00");
  nodeAssert.equal(snapshotMetadata.manifest.length, 4,
    "The snapshot should contain the rebuilt SARC plus the three additional archive fixtures.");
  const savedArchiveBytes = await snapshotZip.file("files/offline-smoke.sarc").async("uint8array");
  const savedEntries = extractSarcFile(savedArchiveBytes);
  nodeAssert.equal(new TextDecoder().decode(savedEntries.find((entry) => entry.name === "offline-added.txt").data),
    "Saved and reopened offline");

  await evaluate(connection, `(()=>{const doc=${iframe};
    doc.querySelector("#switchProjectName").value="OverwrittenName";
    doc.querySelector("#switchProjectConsole").value="Switch";
  })()`);
  await setFileInput(connection, `${iframe}.querySelector("#switchProjectLoad")`, snapshotPath);
  await waitFor(connection, `${iframe}.querySelector("#switchProjectName").value==="OfflineSmokeProject"
    && ${iframe}.querySelector("#switchProjectConsole").value==="WiiU"
    && ${iframe}.querySelector("#switchProjectModifiedCount").textContent.includes("modified")`,
  "the project snapshot and edited archive to reload");

  await setFileInput(connection, `${iframe}.querySelector("#switchOpenFiles")`, msbtFixturePath);
  await waitFor(connection, `${iframe}.querySelector("#switchFileTree").innerText.includes("offline-control.msbt")`,
    "the synthetic MSBT file to appear in the file tree");
  await evaluate(connection, `(()=>{const doc=${iframe};
    const row=[...doc.querySelectorAll(".switch-tree-row")].find(item=>item.querySelector(".switch-tree-name")?.textContent==="offline-control.msbt");
    if(!row) throw new Error("The synthetic MSBT row is missing.");
    row.querySelector(".switch-tree-select").click();
  })()`);
  await waitFor(connection, `!${iframe}.querySelector("#switchMsbtTools").hidden`, "MSBT edit controls");
  await evaluate(connection, `${iframe}.querySelector("#switchMsbtExportCsv").click()`);
  await waitForDownload(downloadsDirectory, "the synthetic MSBT CSV",
    (file) => file === "offline-control.csv");
  await evaluate(connection, `(()=>{const doc=${iframe};const editor=doc.querySelector("#switchMsbtJson");
    const data=JSON.parse(editor.value);
    data.messages[0].text=data.messages[0].text.replace("Before","Edited");
    editor.value=JSON.stringify(data,null,2);
    editor.dispatchEvent(new Event("input",{bubbles:true}));
    doc.querySelector("#switchMsbtDownload").click();
  })()`);
  const editedMsbtPath = await waitForDownload(
    downloadsDirectory,
    "the rebuilt MSBT file",
    (file) => file.endsWith(".edited.msbt"),
  );
  const editedMsbt = decodeMsbt(await readFile(editedMsbtPath));
  nodeAssert.equal(editedMsbt.messages[0].text,
    "Edited⟦MSBT:0e00010001000200cd00⟧After");
  nodeAssert.deepEqual(editedMsbt.messages[0].controlTokens, [{ rawHex: "0e00010001000200cd00" }]);

  await setFileInput(connection, `${iframe}.querySelector("#switchOpenFiles")`, nlocFixturePath);
  await waitFor(connection, `${iframe}.querySelector("#switchFileTree").innerText.includes("nested-offline-text.nloc")`,
    "the synthetic NLOC file to appear in the file tree");
  await evaluate(connection, `(()=>{const doc=${iframe};
    const row=[...doc.querySelectorAll(".switch-tree-row")].find(item=>item.querySelector(".switch-tree-name")?.textContent==="nested-offline-text.nloc");
    if(!row) throw new Error("The synthetic NLOC row is missing.");
    row.querySelector(".switch-tree-select").click();
  })()`);
  await waitFor(connection, `!${iframe}.querySelector("#switchFamilyTools").hidden
    && !${iframe}.querySelector("#switchFamilySaveRow").hidden`, "NLOC edit and rebuild controls");
  await evaluate(connection, `(()=>{const doc=${iframe};const editor=doc.querySelector("#switchFamilyJson");
    const data=JSON.parse(editor.value);data.entries[0].text="Edited";
    editor.value=JSON.stringify(data,null,2);
    doc.querySelector("#switchFamilySave").click();
  })()`);
  const editedNlocPath = await waitForDownload(
    downloadsDirectory,
    "the rebuilt NLOC file",
    (file) => file === "nested-offline-text.edited.nloc",
  );
  nodeAssert.equal(decodeNloc(await readFile(editedNlocPath)).entries[0].text, "Edited");
  nodeAssert.equal(decodeNloc(await readFile(nlocFixturePath)).entries[0].text, "Before",
    "Rebuilding must not mutate the uploaded NLOC source.");

  await setFileInput(connection, `${iframe}.querySelector("#switchOpenFiles")`, barsListFixturePath);
  await waitFor(connection, `${iframe}.querySelector("#switchFileTree").innerText.includes("offline-audio.barslist")`,
    "the synthetic BARSLIST file to appear in the file tree");
  await evaluate(connection, `(()=>{const doc=${iframe};
    const row=[...doc.querySelectorAll(".switch-tree-row")].find(item=>item.querySelector(".switch-tree-name")?.textContent==="offline-audio.barslist");
    if(!row) throw new Error("The synthetic BARSLIST row is missing.");
    row.querySelector(".switch-tree-select").click();
  })()`);
  const unsupportedControls = await waitFor(connection, `(()=>{const doc=${iframe};
    const panel=doc.querySelector("#switchFamilyTools");
    return !panel.hidden&&doc.querySelector("#switchFamilySaveRow").hidden
      ? {note:doc.querySelector("#switchFamilyNote").textContent} : null})()`,
  "BARSLIST read-only explanation");
  assert(unsupportedControls.note.includes("Record parsing and companion resolution are unsupported"),
    "BARSLIST must expose its exact unsupported read-only scope.");

  const bfresOffline = "NOT_TESTED: this smoke test uses synthetic fixtures only; real BFRES browser flows are not included.";

  const externalRequests = connection.networkRequests.filter((url) => /^https?:/i.test(url));
  assert(externalRequests.length === 0, `The offline page made external requests: ${externalRequests.join(", ")}`);
  assert(connection.browserErrors.length === 0, `Browser errors: ${connection.browserErrors.join("; ")}`);

  const featureResults = [
    { feature: "Standalone file:// launch and embedded WebAssembly", status: "PASS" },
    { feature: "Switch WebBox enabled; other release editors locked", status: "PASS" },
    { feature: "Blocked external requests and browser errors", status: "PASS" },
    { feature: "SARC edit, rebuild, and project snapshot save/reload", status: "PASS" },
    { feature: "U8/ARC edit, rebuild, and reopen", status: "PASS", detail: arcEdit },
    { feature: "Yaz0/SZS edit, rebuild, and reopen", status: "PASS", detail: szsEdit },
    { feature: "GFA edit, rebuild, and reopen", status: "PASS", detail: gfaEdit },
    { feature: "Standalone Yaz0 compression and decompression", status: "PASS" },
    { feature: "Original resource, archive ZIP, and MSBT CSV filenames", status: "PASS" },
    { feature: "MSBT edit with control-token preservation", status: "PASS" },
    { feature: "NLOC browser rebuild preserves filename and source bytes", status: "PASS" },
    { feature: "BARSLIST browser inspection clearly stays read-only", status: "PASS" },
    {
      feature: "Real YWW BFRES viewer and supported export/edit flows",
      status: "NOT_TESTED",
      detail: bfresOffline,
    },
    {
      feature: "Other format parsers and editing workflows",
      status: "NOT_TESTED",
      detail: "This smoke run makes no support claim for formats outside its listed fixtures and flows.",
    },
  ];
  console.log(JSON.stringify({
    result: "PASS",
    version: manifest.version,
    standalonePath,
    standaloneBytes: standaloneBytes.length,
    embeddedWasmBinaries: standaloneValidation.embeddedWasmCount,
    sha256,
    embeddedEditor: "loaded from the compressed Studio iframe via file://",
    launcherAccess: {
      enabled: ["Switch WebBox"],
      locked: launcherAccess.value.lockedEditors.map((editor) => editor.id),
    },
    projectsToggle: "collapsed by default; opens and closes",
    syntheticArchive: fileTree,
    archiveEditing: "added a file, rebuilt the SARC, and reopened the saved copy",
    exports: "downloaded the original SARC, contents ZIP, and MSBT CSV with source-based names",
    projectSnapshot: "saved and reloaded metadata and the rebuilt archive from a local ZIP",
    msbtEditing: "edited text around a control token and preserved its bytes in the downloaded MSBT",
    bfresOffline,
    featureResults,
    coverageLimitations: featureResults.filter((result) => result.status !== "PASS"),
    externalRequests: externalRequests.length,
    browserErrors: connection.browserErrors.length,
  }, null, 2));
} finally {
  try {
    socket?.close();
  } catch {
    // The WebSocket may already be closed after a failed browser launch.
  }
  if (browser && browser.exitCode === null) {
    const exited = once(browser, "exit");
    browser.kill("SIGTERM");
    await Promise.race([exited, delay(5_000)]);
    if (browser.exitCode === null) {
      const killed = once(browser, "exit");
      browser.kill("SIGKILL");
      await killed;
    }
  }
  await rm(workDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
