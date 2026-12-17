import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import JSZip from "jszip";
import { createServer } from "vite";

const repository = process.env.WOOLLYTOOLS_GITHUB_REPO || "ProjectShiftHomebrew/WoollyTools";
if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) {
  throw new Error("WOOLLYTOOLS_GITHUB_REPO must be an owner/repository pair.");
}

const chromiumPath = process.env.CHROMIUM_PATH || "/repl/tools/bin/chromium";
const packageDirectory = path.resolve(import.meta.dirname, "..");
const workDirectory = await mkdtemp(path.join(os.tmpdir(), "woollytools-editor-branches-"));
const cargoTargetDirectory = path.join(workDirectory, "cargo-target");
const results = [];
const editors = [
  {
    name: "WoollyTools",
    branch: "Branch-WoollyTools-Editor",
    checkout: "woollytools",
    page: "/index.html",
    buildWasm: true,
    operation: "extract a synthetic GFA into a ZIP and verify its file",
  },
  {
    name: "Switch WebBox",
    branch: "Branch-Switch-WebBox-Editor",
    checkout: "switch-webbox",
    page: "/switch-toolbox.template.html",
    buildWasm: true,
    operation: "open a synthetic SARC and find its nested file",
  },
  {
    name: "Merino",
    branch: "Branch-Merino-Editor",
    checkout: "merino",
    page: "/merino.template.html",
    buildWasm: true,
    operation: "open a GFA and rename one archive entry",
  },
  {
    name: "Miyamoto",
    branch: "Branch-Miyamoto-Editor",
    checkout: "miyamoto",
    page: "/miyamoto.template.html",
    buildWasm: false,
    operation: "open and rebuild a synthetic SZS level",
  },
  {
    name: "Spotlight",
    branch: "Branch-Spotlight-Editor",
    checkout: "spotlight",
    page: "/spotlight.template.html",
    buildWasm: false,
    operation: "edit a BYML placement and verify the downloaded file",
  },
];

function run(command, args, { cwd, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${command} ${args.join(" ")} failed (${signal || code}).\n${stderr || stdout}`));
    });
  });
}

function importFrom(filePath) {
  return import(pathToFileURL(filePath).href);
}

async function cloneEditor(editor) {
  const checkoutPath = path.join(workDirectory, editor.checkout);
  await run("git", [
    "clone", "--quiet", "--depth", "1", "--single-branch",
    "--branch", editor.branch, `https://github.com/${repository}.git`, checkoutPath,
  ]);
  const { stdout } = await run("git", ["rev-parse", "HEAD"], { cwd: checkoutPath });
  editor.commit = stdout.trim();
  editor.checkoutPath = checkoutPath;
  await symlink(path.join(packageDirectory, "node_modules"), path.join(checkoutPath, "node_modules"));

  if (editor.buildWasm) {
    const env = {
      ...process.env,
      CARGO_TARGET_DIR: cargoTargetDirectory,
      GLIBC_TUNABLES: process.env.GLIBC_TUNABLES || "glibc.rtld.optional_static_tls=65536",
      RUSTUP_TOOLCHAIN: process.env.RUSTUP_TOOLCHAIN || "1.88.0",
    };
    await run("wasm-pack", [
      "build", "--release", "--target", "web", "--out-dir", "web/pkg", ".",
    ], { cwd: checkoutPath, env });
  }
  return checkoutPath;
}

async function makeGfaFixture(checkoutPath) {
  const wasmDirectory = path.join(checkoutPath, "web/pkg");
  const wasm = await importFrom(path.join(wasmDirectory, "woollytools_wasm.js"));
  wasm.initSync({ module: await readFile(path.join(wasmDirectory, "woollytools_wasm_bg.wasm")) });
  const bytes = wasm.pack_gfa(
    [{ name: "offline-branch-smoke.txt", data: new TextEncoder().encode("branch smoke passed") }],
    "3.1",
    "none",
    false,
  );
  const fixturePath = path.join(workDirectory, "offline-branch-smoke.gfa");
  await writeFile(fixturePath, bytes);
  return fixturePath;
}

async function makeSarcFixture(checkoutPath, filename = "offline-branch-smoke.sarc") {
  const { encodeSarc } = await importFrom(path.join(checkoutPath, "web/miyamoto-core.js"));
  const bytes = encodeSarc([
    { name: "Stage/offline-branch-smoke.txt", data: new TextEncoder().encode("SARC browser smoke") },
  ]);
  const fixturePath = path.join(workDirectory, filename);
  await writeFile(fixturePath, bytes);
  return fixturePath;
}

async function makeMiyamotoFixture(checkoutPath) {
  const { encodeMiyamotoLayer, encodeSarc, wrapYaz0Literals } =
    await importFrom(path.join(checkoutPath, "web/miyamoto-core.js"));
  const course = new Uint8Array(15 * 8);
  const archive = encodeSarc([
    { name: "course/course1.bin", data: course },
    {
      name: "course/course1_bgdatL0.bin",
      data: encodeMiyamotoLayer([
        { id: "1-0-0", tileset: 0, type: 1, x: 120, y: 80, width: 2, height: 2, data: 0 },
      ]),
    },
    { name: "course/course1_bgdatL1.bin", data: encodeMiyamotoLayer([]) },
  ]);
  const fixturePath = path.join(workDirectory, "offline-miyamoto-smoke.szs");
  await writeFile(fixturePath, wrapYaz0Literals(archive));
  return fixturePath;
}

async function makeSpotlightFixture(checkoutPath) {
  const { encodeByaml } = await importFrom(path.join(checkoutPath, "web/byaml.js"));
  const bytes = encodeByaml({
    Objects: [{
      Id: "obj0",
      UnitConfigName: "SmokeCoin",
      Translate: { X: 12, Y: 5, Z: -4 },
      Scale: { X: 1, Y: 1, Z: 1 },
      LayerConfigName: "Common",
    }],
  }, { version: 3, byteOrder: "little-endian" });
  const fixturePath = path.join(workDirectory, "offline-spotlight-smoke.byml");
  await writeFile(fixturePath, bytes);
  return fixturePath;
}

function connectDevTools(devtools) {
  const pending = new Map();
  const requests = [];
  const errors = [];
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
      requests.push(message.params.request.url);
    }
    if (message.method === "Runtime.exceptionThrown") {
      errors.push(message.params.exceptionDetails.text || "Browser exception");
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      errors.push(message.params.args.map((arg) => arg.value || arg.description || "").join(" "));
    }
  });
  return {
    requests,
    errors,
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

async function waitFor(connection, expression, description, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await evaluate(connection, expression);
    if (result.value) return result.value;
    await delay(200);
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
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = targets.find((target) => target.type === "page");
      if (page) return page;
    } catch {
      // Chromium may need a moment to open its debugging endpoint.
    }
    await delay(200);
  }
  throw new Error("Chromium did not expose a page target.");
}

async function setFileInput(connection, selector, filePath) {
  const input = await evaluate(connection, `document.querySelector(${JSON.stringify(selector)})`, false);
  assert(input.objectId, `Could not find file input ${selector}.`);
  const described = await connection.call("DOM.describeNode", { objectId: input.objectId });
  await connection.call("DOM.setFileInputFiles", {
    backendNodeId: described.node.backendNodeId,
    files: [filePath],
  });
}

async function waitForDownload(directory, predicate, description) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const files = await readdir(directory);
    const completed = files.filter((file) => !file.endsWith(".crdownload") && predicate(file));
    if (completed.length) return path.join(directory, completed[0]);
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${description}.`);
}

async function launchBrowser() {
  const profileDirectory = path.join(workDirectory, "chrome-profile");
  const downloadsDirectory = path.join(workDirectory, "downloads");
  await import("node:fs/promises").then(({ mkdir }) => mkdir(downloadsDirectory, { recursive: true }));
  const debuggingPort = await getFreePort();
  const browser = spawn(chromiumPath, [
    "--headless=new",
    "--no-sandbox",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-dev-shm-usage",
    "--disable-extensions",
    "--disable-sync",
    "--no-first-run",
    "--proxy-server=http://127.0.0.1:9",
    "--proxy-bypass-list=<-loopback>;localhost;127.0.0.1;[::1]",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${debuggingPort}`,
    "--remote-allow-origins=*",
    `--user-data-dir=${profileDirectory}`,
    "about:blank",
  ], { stdio: "ignore" });
  const target = await getPageTarget(debuggingPort);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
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
  return { browser, socket, connection, downloadsDirectory };
}

async function stopBrowser(browser, socket) {
  try {
    socket?.close();
  } catch {
    // The socket may already be closed after a failed browser launch.
  }
  if (browser && browser.exitCode === null) {
    const exited = once(browser, "exit");
    browser.kill("SIGTERM");
    await Promise.race([exited, delay(3_000)]);
    if (browser.exitCode === null) {
      const killed = once(browser, "exit");
      browser.kill("SIGKILL");
      await killed;
    }
  }
}

async function runWoollyTools(connection, downloadsDirectory, gfaFixture) {
  await waitFor(connection, `document.querySelector("#engineStatus")?.textContent.includes("ready")`,
    "the WoollyTools WebAssembly engine");
  await setFileInput(connection, "#gfaInput", gfaFixture);
  await waitFor(connection, `!document.querySelector("#extractBtn").disabled`, "the GFA extract action");
  await evaluate(connection, `document.querySelector("#extractBtn").click()`);
  await waitFor(connection, `document.querySelector("#extractResult").textContent.includes("Success")`,
    "the GFA extraction result");
  const zipPath = await waitForDownload(downloadsDirectory, (file) => file.endsWith("_extracted.zip"),
    "the extracted GFA ZIP");
  const zip = await JSZip.loadAsync(await readFile(zipPath));
  assert.equal(await zip.file("offline-branch-smoke.txt").async("string"), "branch smoke passed");
}

async function runSwitchWebBox(connection, sarcFixture) {
  await waitFor(connection, `document.querySelector("#switchToolboxWorkbench")?.dataset.ready === "true"`,
    "the Switch WebBox workbench");
  await setFileInput(connection, "#switchOpenFiles", sarcFixture);
  await waitFor(connection, `document.querySelector("#switchFileTree").innerText.includes("offline-branch-smoke.txt")`,
    "the SARC entry in the file tree");
}

async function runMerino(connection, gfaFixture) {
  await waitFor(connection, `document.querySelector("#merinoFile")`, "the Merino file picker");
  await setFileInput(connection, "#merinoFile", gfaFixture);
  await waitFor(connection, `document.querySelector("#merinoStatus").textContent.includes("Opened 1 GFA files")`,
    "the GFA open result");
  await waitFor(connection, `document.querySelector("#merinoFileList").innerText.includes("offline-branch-smoke.txt")`,
    "the GFA entry in the Merino file list");
  await evaluate(connection, `document.querySelector('#merinoFileList [role="treeitem"]')?.click()`);
  await waitFor(connection, `!document.querySelector("#merinoGfaEntryPath").disabled`,
    "the selected GFA entry controls");
  await evaluate(connection, `(()=>{const field=document.querySelector("#merinoGfaEntryPath");
    field.value="renamed-offline-smoke.txt";field.dispatchEvent(new Event("input",{bubbles:true}));
    document.querySelector("#merinoRenameGfaEntry").click()})()`);
  await waitFor(connection, `document.querySelector("#merinoFileList").innerText.includes("renamed-offline-smoke.txt")`,
    "the renamed GFA entry");
}

async function runMiyamoto(connection, downloadsDirectory, szsFixture) {
  await waitFor(connection, `document.querySelector("#miyamotoFile")`, "the Miyamoto file picker");
  await setFileInput(connection, "#miyamotoFile", szsFixture);
  await waitFor(connection, `document.querySelector("#miyamotoStatus").textContent.includes("Loaded 1 area")`,
    "the SZS level parser");
  await waitFor(connection, `!document.querySelector("#miyamotoSave").disabled`, "the rebuilt SZS action");
  await evaluate(connection, `document.querySelector("#miyamotoSave").click()`);
  await waitFor(connection, `document.querySelector("#miyamotoStatus").textContent.includes("Saved a new Yaz0/SARC")`,
    "the rebuilt SZS result");
  await waitForDownload(downloadsDirectory, (file) => file.endsWith(".szs"), "the rebuilt SZS download");
}

async function runSpotlight(connection, downloadsDirectory, bymlFixture, checkoutPath) {
  await waitFor(connection, `document.querySelector("#spotlightFile")`, "the Spotlight file picker");
  await setFileInput(connection, "#spotlightFile", bymlFixture);
  await waitFor(connection, `document.querySelector("#spotlightStatus").textContent.includes("1 positions found")`,
    "the BYML placement parser");
  await evaluate(connection, `(()=>{const editor=document.querySelector("#spotlightJson");
    const root=JSON.parse(editor.value);root.Objects[0].Translate.X=42;
    editor.value=JSON.stringify(root,null,2);
    document.querySelector("#spotlightApplyJson").click();
    document.querySelector("#spotlightDownloadByml").click()})()`);
  const downloadedPath = await waitForDownload(downloadsDirectory, (file) => file.endsWith(".byml"),
    "the edited BYML download");
  const { decodeByaml } = await importFrom(path.join(checkoutPath, "web/byaml.js"));
  const decoded = decodeByaml(await readFile(downloadedPath));
  assert.equal(decoded.root.Objects[0].Translate.X, 42);
}

async function testEditor(editor) {
  const checkoutPath = await cloneEditor(editor);
  const fixturePaths = {};
  if (editor.name === "WoollyTools" || editor.name === "Merino") {
    fixturePaths.gfa = await makeGfaFixture(checkoutPath);
  }
  if (editor.name === "Switch WebBox") {
    fixturePaths.sarc = await makeSarcFixture(checkoutPath);
  }
  if (editor.name === "Miyamoto") {
    fixturePaths.szs = await makeMiyamotoFixture(checkoutPath);
  }
  if (editor.name === "Spotlight") {
    fixturePaths.byml = await makeSpotlightFixture(checkoutPath);
  }

  const server = await createServer({
    configFile: false,
    root: path.join(checkoutPath, "web"),
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, strictPort: false },
    appType: "mpa",
  });
  await server.listen();
  const address = server.httpServer.address();
  const { browser, socket, connection, downloadsDirectory } = await launchBrowser();
  try {
    await connection.call("Page.navigate", {
      url: `http://127.0.0.1:${address.port}${editor.page}`,
    });
    await waitFor(connection, `document.readyState === "complete"`, `${editor.name} entry page`);
    const pageTitle = (await evaluate(connection, "document.title")).value;
    assert(pageTitle, `${editor.name} entry page has no title.`);
    if (editor.name === "WoollyTools") {
      await runWoollyTools(connection, downloadsDirectory, fixturePaths.gfa);
    } else if (editor.name === "Switch WebBox") {
      await runSwitchWebBox(connection, fixturePaths.sarc);
    } else if (editor.name === "Merino") {
      await runMerino(connection, fixturePaths.gfa);
    } else if (editor.name === "Miyamoto") {
      await runMiyamoto(connection, downloadsDirectory, fixturePaths.szs);
    } else {
      await runSpotlight(connection, downloadsDirectory, fixturePaths.byml, checkoutPath);
    }
    const outsideRequests = connection.requests.filter((url) => {
      try {
        const parsed = new URL(url);
        return ["http:", "https:"].includes(parsed.protocol) &&
          !["localhost", "127.0.0.1"].includes(parsed.hostname);
      } catch {
        return false;
      }
    });
    assert.equal(outsideRequests.length, 0,
      `The offline smoke attempted external requests: ${outsideRequests.join(", ")}`);
    assert.equal(connection.errors.length, 0,
      `Browser errors: ${connection.errors.join("; ")}`);
    return { commit: editor.commit, pageTitle, operation: editor.operation, status: "PASS" };
  } finally {
    await stopBrowser(browser, socket);
    await server.close();
  }
}

try {
  for (const editor of editors) {
    try {
      const result = await testEditor(editor);
      results.push({ editor: editor.name, branch: editor.branch, ...result });
    } catch (error) {
      results.push({
        editor: editor.name,
        branch: editor.branch,
        commit: editor.commit || null,
        operation: editor.operation,
        status: "FAIL",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  console.log(JSON.stringify({
    result: results.every(({ status }) => status === "PASS") ? "PASS" : "FAIL",
    network: "External DNS is blocked and browser HTTP traffic uses an unavailable local proxy; only loopback is bypassed.",
    matrix: results,
  }, null, 2));
  if (results.some(({ status }) => status !== "PASS")) process.exitCode = 1;
} finally {
  if (process.env.KEEP_BRANCH_SMOKE_CHECKOUTS !== "1") {
    await rm(workDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } else {
    console.error(`Retained branch smoke checkouts at ${workDirectory}`);
  }
}
