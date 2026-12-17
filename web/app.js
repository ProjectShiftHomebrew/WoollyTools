import init, { decode_bson, extract_gfa, pack_gfa } from "./pkg/woollytools_wasm.js";
import { extractBfres } from "./bfres.js";
import { convertGtxToPngs } from "./gtx.js";
import { decodeBffntSheets, extractBffnt } from "./bffnt.js";
import { decodeMsbt } from "./msbt.js";
import { extractBflim } from "./bflim.js";
import { decodeCtrBflim } from "./ctr-bflim.js";
import { rgbaToPng } from "./dds.js";
import { extractCafeSections } from "./cafe-layout.js";
import { decodeMapbin, encodeMapbin, summarizeMapbin } from "./mapbin.js";
import { MapbinVisualEditor } from "./mapbin-visual-editor.js";
import { mountSwitchToolboxWorkbench } from "./switch-toolbox-workbench.js";
import { installOnlineGtxRuntime } from "./gtx-runtime-online.js";

const $ = (id) => document.getElementById(id);
if (!window.__WOOLLYTOOLS_OFFLINE__) installOnlineGtxRuntime();
mountSwitchToolboxWorkbench($("switchToolboxWorkbench"));
const gfaInput = $("gfaInput");
const folderInput = $("folderInput");
const bfresInput = $("bfresInput");
const gtxInput = $("gtxInput");
const bsonInput = $("bsonInput");
const msbtInput = $("msbtInput");
const bffntInput = $("bffntInput");
const bflimInput = $("bflimInput");
const ctrBflimInput = $("ctrBflimInput");
const audioInput = $("audioInput");
const bfwavInput = $("bfwavInput");
const mapbinInput = $("mapbinInput");
const mapbinVisualNodeSelect = $("mapbinVisualNodeSelect");
const mapbinVisualX = $("mapbinVisualX");
const mapbinVisualY = $("mapbinVisualY");
const mapbinVisualZ = $("mapbinVisualZ");
const mapbinVisualStatus = $("mapbinVisualStatus");
let mapbinVisualEditor;
const rpxInput = $("rpxInput");
const wiiuInput = $("wiiuInput");
const wiiuFolderInput = $("wiiuFolderInput");
let engineReady = false;
let privateLibraryUnlocked = false;
let gHoldTimer = null;
let previousFocus = null;
let bsonObjectUrl = null;
const PRIVATE_ACCESS_HOLD_MS = 10_000;
const ACTIVE_EXTRACTION_STORAGE_KEY = "woollytools.active-extraction";
const LARGE_ARCHIVE_CHUNK_THRESHOLD = 32 * 1024 * 1024;
const LARGE_ARCHIVE_CHUNK_SIZE = 8 * 1024 * 1024;
let statusPollTimer = null;
let driveExportByFileId = new Map();
let driveStatusElements = new Map();
const activeDriveTransfers = new Map();
const driveCallbackReturn = (() => {
  const params = new URLSearchParams(location.hash.replace(/^#/, ""));
  const exportId = params.get("drive-export");
  const error = params.get("drive-export-error");
  if (exportId || error) {
    history.replaceState(null, "", `${location.pathname}${location.search}`);
  }
  return { exportId, error };
})();

function status(message, kind = "") {
  const el = $("engineStatus");
  el.className = `build-status ${kind}`;
  el.innerHTML = `<i></i>${message}`;
}
function showResult(id, message, kind = "") {
  const el = $(id);
  el.className = `result ${kind}`;
  el.textContent = message;
}
function progress(id, active) {
  $(id).classList.toggle("active", active);
}
function createExtractionJobId() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function extractionUi(target = "wiiu") {
  const prefix = ["rpx", "bfsar", "bfwar", "bars", "bfgrp", "bfseq", "msbp", "sarc"].includes(target) ? target : "wiiu";
  return {
    target: prefix,
    progress: `${prefix}Progress`,
    result: `${prefix}Result`,
    download: `${prefix}Download`,
    save: `${prefix}Save`,
    button: prefix === "rpx" ? "convertRpxBtn" : prefix === "bfsar" ? "extractBfsarBtn" : prefix === "bfwar" ? "extractBfwarBtn" : prefix === "bars" ? "extractBarsBtn" : prefix === "bfgrp" ? "extractBfgrpBtn" : prefix === "bfseq" ? "extractBfseqBtn" : prefix === "msbp" ? "extractMsbpBtn" : prefix === "sarc" ? "extractSarcBtn" : "extractWiiuBtn",
  };
}
function readTrackedExtraction() {
  try {
    const job = JSON.parse(sessionStorage.getItem(ACTIVE_EXTRACTION_STORAGE_KEY) || "null");
    return job && /^[a-f0-9]{48}$/.test(job.jobId) ? job : null;
  } catch {
    return null;
  }
}
function saveTrackedExtraction(job) {
  try {
    sessionStorage.setItem(ACTIVE_EXTRACTION_STORAGE_KEY, JSON.stringify(job));
    return true;
  } catch {
    return false;
  }
}
function patchTrackedExtraction(jobId, changes) {
  const current = readTrackedExtraction();
  if (!current || current.jobId !== jobId) return;
  saveTrackedExtraction({ ...current, ...changes });
}
function clearTrackedExtraction(jobId) {
  const current = readTrackedExtraction();
  if (current?.jobId !== jobId) return;
  try {
    sessionStorage.removeItem(ACTIVE_EXTRACTION_STORAGE_KEY);
  } catch {
    // The active extraction still runs on the server if browser storage is unavailable.
  }
  clearTimeout(statusPollTimer);
}
function extractionDisplayMessage(job) {
  const message = job.message || "Checking extraction status…";
  if (job.stage !== "ready" || job.target !== "bfsar") return message;
  const convertedAudio = Number(job.convertedAudio || 0);
  const conversionFailures = Number(job.audioConversionFailures || 0);
  if (convertedAudio > 0) {
    return `${message} Converted ${convertedAudio.toLocaleString()} audio track(s) to WAV.`;
  }
  if (conversionFailures > 0) {
    return `${message} No WAV files were produced because ${conversionFailures.toLocaleString()} audio conversion(s) failed. The original tracks are preserved; see EXTRACTION_REPORT.txt for details.`;
  }
  if (Number(job.bfsarArchiveCount || 0) > 0) {
    return `${message} No audio tracks were converted: this archive yielded no supported standalone wave streams. .seq/.bfseq and .labl files are sequence or label data, not playable audio by themselves.`;
  }
  return message;
}
function renderTrackedExtraction(job) {
  const ui = extractionUi(job.target);
  const busy = ["uploading", "processing", "saving"].includes(job.stage);
  $(ui.button).disabled = busy;
  progress(ui.progress, busy);
  const resultMessage = job.stage === "failed" && job.originalSavedFileId
    ? `${extractionDisplayMessage(job)} The original archive is retained in your private library.`
    : extractionDisplayMessage(job);
  showResult(
    ui.result,
    resultMessage,
    job.stage === "failed" || job.saveFailed ? "bad" : job.stage === "ready" ? "good" : "",
  );
  const download = $(ui.download);
  const save = $(ui.save);
  if (job.stage === "ready" && job.downloadAvailable) {
    download.href = `/api/woollytools/extract/${encodeURIComponent(job.jobId)}/download`;
    const downloadLabel = ui.target === "rpx"
      ? "Download converted ZIP"
      : ui.target === "bfsar"
        ? "Download audio library ZIP"
        : ui.target === "bfwar"
          ? "Download extracted waves ZIP"
          : ui.target === "bars"
            ? "Download extracted BARS audio ZIP"
            : ui.target === "bfgrp"
              ? "Download extracted BFGRP audio ZIP"
              : ui.target === "bfseq"
                ? "Download extracted BFSEQ data ZIP"
                : ui.target === "msbp"
                  ? "Download extracted MSBP project ZIP"
                  : ui.target === "sarc"
                    ? "Download extracted SARC archive ZIP"
                    : "Download extracted ZIP";
    download.textContent = `${downloadLabel}${job.fileCount ? ` · ${Number(job.fileCount).toLocaleString()} files` : ""}`;
    download.hidden = false;
    download.onclick = () => {
      patchTrackedExtraction(job.jobId, { downloadAvailable: false });
      download.hidden = true;
      save.hidden = true;
      save.disabled = true;
    };
  } else {
    download.hidden = true;
  }
  save.dataset.jobId = job.jobId;
  save.hidden = !privateLibraryUnlocked || job.stage !== "ready" ||
    !job.downloadAvailable || job.saved;
  save.disabled = Boolean(job.saved);
  save.textContent = job.saveFailed ? "Retry saving ZIP" : "Save ZIP to private library";
  if (job.saved && privateLibraryUnlocked) void loadSavedFiles();
  if (job.originalSavedFileId && privateLibraryUnlocked) void loadSavedFiles();
}
function scheduleTrackedExtractionPoll(jobId, delay = 2500) {
  clearTimeout(statusPollTimer);
  statusPollTimer = window.setTimeout(() => void refreshTrackedExtraction(jobId), delay);
}
async function refreshTrackedExtraction(jobId = readTrackedExtraction()?.jobId) {
  if (!jobId) return;
  try {
    const response = await fetch(
      `/api/woollytools/extract/${encodeURIComponent(jobId)}/status`,
      { credentials: "same-origin", cache: "no-store" },
    );
    if (response.status === 404) {
      const tracked = readTrackedExtraction();
      if (tracked && Date.now() - Number(tracked.startedAt || 0) < 60_000) {
        scheduleTrackedExtractionPoll(jobId, 3000);
        return;
      }
      const ui = extractionUi(tracked?.target);
      progress(ui.progress, false);
      showResult(ui.result, "This server no longer has the job status. Check saved files or start a new extraction.", "bad");
      $(ui.download).hidden = true;
      $(ui.save).hidden = true;
      return;
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not check extraction status.");
    const tracked = readTrackedExtraction() || {};
    const job = { ...tracked, ...data, jobId };
    saveTrackedExtraction(job);
    renderTrackedExtraction(job);
    if (["uploading", "processing", "saving"].includes(job.stage)) {
      scheduleTrackedExtractionPoll(jobId);
    } else {
      clearTimeout(statusPollTimer);
    }
  } catch {
    scheduleTrackedExtractionPoll(jobId, 5000);
  }
}

function uploadArchiveChunk(jobId, offset, chunk, totalBytes, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", `/api/woollytools/extract/chunked/${encodeURIComponent(jobId)}`);
    request.setRequestHeader("Content-Type", "application/octet-stream");
    request.setRequestHeader("X-WoollyTools-Chunk-Offset", String(offset));
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) onProgress(event.loaded, totalBytes);
    });
    request.addEventListener("load", () => {
      let body = {};
      try {
        body = JSON.parse(request.responseText || "{}");
      } catch {
        // Use the HTTP status when the server did not return JSON.
      }
      if (request.status >= 200 && request.status < 300) resolve(body);
      else reject(new Error(body.error || `Chunk upload failed (HTTP ${request.status}).`));
    });
    request.addEventListener("error", () => reject(new Error("Network interruption while uploading a chunk.")));
    request.addEventListener("abort", () => reject(new Error("Chunk upload was interrupted.")));
    request.send(chunk);
  });
}

async function getChunkedUploadStatus(jobId) {
  const response = await fetch(`/api/woollytools/extract/${encodeURIComponent(jobId)}/status`, {
    credentials: "same-origin",
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Could not check the upload position.");
  return data;
}

async function uploadCloudArchiveChunk(jobId, offset, chunk, onProgress) {
  const requestPart = async (action) => {
    const response = await fetch(`/api/woollytools/extract/chunked/${encodeURIComponent(jobId)}/${action}`, {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ offset }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Private cloud upload failed (HTTP ${response.status}).`);
    return data;
  };
  const part = await requestPart("cloud-part");
  await new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", part.url);
    request.setRequestHeader("Content-Type", "application/octet-stream");
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) onProgress(event.loaded);
    });
    request.addEventListener("load", () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new Error(`Private cloud storage rejected a part (HTTP ${request.status}).`));
    });
    request.addEventListener("error", () => reject(new Error("The private cloud upload connection was interrupted.")));
    request.addEventListener("abort", () => reject(new Error("The private cloud upload was interrupted.")));
    request.send(chunk);
  });
  return requestPart("cloud-confirm");
}

async function uploadLargeArchiveInChunks(file, jobId, autoSaveRequested, ui) {
  let uploadStarted = false;
  let completionAccepted = false;
  let uploadedBytes = 0;
  try {
    const startResponse = await fetch("/api/woollytools/extract/chunked/start", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-WoollyTools-Job-ID": jobId,
        "X-WoollyTools-Auto-Save": autoSaveRequested ? "true" : "false",
      },
      body: JSON.stringify({
        mode: "archive",
        filename: file.name,
        size: file.size,
        audioFormat: ["bfsar", "bfwar", "bars", "bfgrp"].includes(ui.target)
          ? "wav"
          : $("bulkAudioFormat").value,
      }),
    });
    const startData = await startResponse.json().catch(() => ({}));
    if (!startResponse.ok) {
      if (autoSaveRequested && startResponse.status === 413 &&
          /available server storage/i.test(startData.error || "")) {
        throw new Error("This server is running the old disk-limited uploader. Publish the current cloud-upload build, refresh this page, and unlock private access again.");
      }
      throw new Error(startData.error || `Could not start upload (HTTP ${startResponse.status}).`);
    }
    uploadStarted = true;
    const cloudUpload = startData.storage === "cloud";
    if (autoSaveRequested && !cloudUpload) {
      throw new Error("The server did not enable private cloud upload. This upload was stopped instead of using limited local disk. Publish the current build and refresh this page.");
    }
    const chunkSize = Math.min(
      LARGE_ARCHIVE_CHUNK_SIZE,
      Math.max(256 * 1024, Number(startData.chunkSize) || LARGE_ARCHIVE_CHUNK_SIZE),
    );
    uploadedBytes = Number(startData.receivedBytes) || 0;
    const totalChunks = Math.ceil(file.size / chunkSize);

    while (uploadedBytes < file.size) {
      const start = uploadedBytes;
      const end = Math.min(file.size, start + chunkSize);
      const chunk = file.slice(start, end);
      let saved = false;
      for (let attempt = 0; attempt < 3 && !saved; attempt += 1) {
        try {
          const reportPartProgress = (loaded) => {
            const current = Math.min(file.size, start + loaded);
            const percent = Math.floor((current / file.size) * 100);
            showResult(
              ui.result,
              `Uploading to ${cloudUpload ? "private cloud storage" : "Replit"}… ${percent}% (${formatBytes(current)} of ${formatBytes(file.size)}) · chunk ${Math.floor(start / chunkSize) + 1} of ${totalChunks}`,
            );
          };
          const result = cloudUpload
            ? await uploadCloudArchiveChunk(jobId, start, chunk, reportPartProgress)
            : await uploadArchiveChunk(jobId, start, chunk, file.size, reportPartProgress);
          if (Number(result.receivedBytes) !== end) {
            throw new Error("The server did not confirm the complete chunk.");
          }
          uploadedBytes = end;
          saved = true;
        } catch (error) {
          try {
            const state = await getChunkedUploadStatus(jobId);
            const serverOffset = Number(state.receivedBytes) || 0;
            if (serverOffset === end) {
              uploadedBytes = end;
              saved = true;
            } else if (serverOffset === start && attempt < 2) {
              await new Promise((resolve) => window.setTimeout(resolve, 500 * (attempt + 1)));
              continue;
            } else {
              throw error;
            }
          } catch {
            throw error;
          }
        }
      }
      if (!saved) throw new Error("Could not confirm the saved upload chunk.");
      patchTrackedExtraction(jobId, {
        stage: "uploading",
        uploadedBytes,
        message: `Uploaded ${formatBytes(uploadedBytes)} of ${formatBytes(file.size)} to ${cloudUpload ? "private cloud storage" : "Replit"}.`,
      });
    }

    showResult(ui.result, "Upload complete. Replit is starting the recursive extraction…");
    const completeResponse = await fetch(
      `/api/woollytools/extract/chunked/${encodeURIComponent(jobId)}/complete`,
      { method: "POST", credentials: "same-origin" },
    );
    const completeData = await completeResponse.json().catch(() => ({}));
    if (!completeResponse.ok) {
      throw new Error(completeData.error || `Could not start extraction (HTTP ${completeResponse.status}).`);
    }
    completionAccepted = true;
    const tracked = {
      ...(readTrackedExtraction() || {}),
      ...completeData,
      jobId,
      target: ui.target,
      stage: completeData.stage === "saving" ? "saving" : "processing",
      message: completeData.message || "Upload complete. Extraction is running on Replit…",
      autoSaveRequested,
      downloadAvailable: false,
    };
    saveTrackedExtraction(tracked);
    renderTrackedExtraction(tracked);
    scheduleTrackedExtractionPoll(jobId, 750);
  } catch (error) {
    if (completionAccepted) {
      patchTrackedExtraction(jobId, {
        stage: "processing",
        message: "Upload complete. Checking extraction status…",
      });
      scheduleTrackedExtractionPoll(jobId, 1000);
      return;
    }
    if (uploadStarted) {
      await fetch(`/api/woollytools/extract/chunked/${encodeURIComponent(jobId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      }).catch(() => undefined);
      try {
        const state = await getChunkedUploadStatus(jobId);
        if (["processing", "saving", "ready"].includes(state.stage)) {
          const job = { ...(readTrackedExtraction() || {}), ...state, jobId, target: ui.target };
          saveTrackedExtraction(job);
          renderTrackedExtraction(job);
          scheduleTrackedExtractionPoll(jobId, 750);
          return;
        }
        const failedJob = {
          ...(readTrackedExtraction() || {}),
          ...state,
          jobId,
          target: ui.target,
          stage: state.stage || "failed",
          message: state.message || (error instanceof Error ? error.message : "The large upload failed."),
          downloadAvailable: false,
        };
        saveTrackedExtraction(failedJob);
        renderTrackedExtraction(failedJob);
      } catch {
        patchTrackedExtraction(jobId, {
          stage: "failed",
          message: `Upload stopped at ${formatBytes(uploadedBytes)} of ${formatBytes(file.size)}. ${error instanceof Error ? error.message : "Please retry."}`,
        });
        renderTrackedExtraction(readTrackedExtraction() || {
          jobId,
          target: ui.target,
          stage: "failed",
          message: error instanceof Error ? error.message : "The large upload failed.",
        });
      }
    } else {
      clearTrackedExtraction(jobId);
      showResult(ui.result, error instanceof Error ? error.message : "The large upload could not start.", "bad");
      progress(ui.progress, false);
      refreshExtractionButton(ui.target);
    }
  }
}
function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function safeName(name) {
  return (name || "archive").split(/[\\/]/).pop().replace(/\.[^.]+$/, "") || "archive";
}

function setWiiuButtonState() {
  const hasFiles = Boolean(wiiuInput.files.length || wiiuFolderInput.files.length);
  $("extractWiiuBtn").disabled = !hasFiles;
}
function setRpxButtonState() {
  $("convertRpxBtn").disabled = !rpxInput.files.length;
}
function refreshExtractionButton(target) {
  if (target === "rpx") setRpxButtonState();
  else if (target === "bfsar") $("extractBfsarBtn").disabled = !$("bfsarInput").files.length;
  else if (target === "bfwar") $("extractBfwarBtn").disabled = !$("bfwarInput").files.length;
  else if (target === "bars") $("extractBarsBtn").disabled = !$("barsInput").files.length;
  else if (target === "bfgrp") $("extractBfgrpBtn").disabled = !$("bfgrpInput").files.length;
  else if (target === "bfseq") $("extractBfseqBtn").disabled = !$("bfseqInput").files.length;
  else if (target === "msbp") $("extractMsbpBtn").disabled = !$("msbpInput").files.length;
  else if (target === "sarc") $("extractSarcBtn").disabled = !$("sarcInput").files.length;
  else setWiiuButtonState();
}

function setPrivateLibraryUI() {
  if (window.__WOOLLYTOOLS_OFFLINE__) return;
  $("privateLibrary").hidden = !privateLibraryUnlocked;
  $("bulkUploadLimit").textContent = privateLibraryUnlocked
    ? "private cloud capacity (no app file-size cap; extraction still needs local working space)"
    : "16 GiB upload and 18 GiB temporary data";
  const tracked = readTrackedExtraction();
  for (const target of ["wiiu", "rpx", "bfsar", "bfwar", "bars", "bfgrp", "bfseq", "msbp", "sarc"]) {
    const saveButton = $(extractionUi(target).save);
    saveButton.hidden = !privateLibraryUnlocked ||
      !tracked ||
      (tracked.target || "wiiu") !== target ||
      tracked.jobId !== saveButton.dataset.jobId ||
      tracked.stage !== "ready" ||
      !tracked.downloadAvailable ||
      tracked.saved;
  }
  if (privateLibraryUnlocked) void loadSavedFiles();
  else {
    for (const controller of activeDriveTransfers.values()) controller.abort();
    activeDriveTransfers.clear();
    driveExportByFileId = new Map();
    driveStatusElements = new Map();
    $("savedFileList").replaceChildren();
    $("libraryResult").textContent = "";
    $("wiiuSave").hidden = true;
    $("rpxSave").hidden = true;
    $("bfsarSave").hidden = true;
    $("bfwarSave").hidden = true;
    $("barsSave").hidden = true;
    $("bfgrpSave").hidden = true;
    $("bfseqSave").hidden = true;
    $("msbpSave").hidden = true;
    $("sarcSave").hidden = true;
  }
}

function readableDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Saved" : date.toLocaleString();
}

function renderDriveExportStatus(container, driveExport, fileId, busy = false) {
  container.replaceChildren();
  container.className = "drive-export-status";
  if (!driveExport) return;

  const label = document.createElement("span");
  label.className = "drive-export-label";
  const actions = document.createElement("div");
  actions.className = "drive-export-actions";

  if (driveExport.stage === "uploading") {
    const percent = driveExport.totalBytes > 0
      ? Math.min(100, Math.floor(driveExport.uploadedBytes / driveExport.totalBytes * 100))
      : 0;
    label.textContent =
      `Sending to ${driveExport.accountEmail || "selected Google account"} · ${percent}% ` +
      `(${formatBytes(driveExport.uploadedBytes)} of ${formatBytes(driveExport.totalBytes)})`;
    const meter = document.createElement("progress");
    meter.max = 100;
    meter.value = percent;
    meter.setAttribute("aria-label", "Google Drive transfer progress");
    const resume = document.createElement("button");
    resume.type = "button";
    resume.textContent = busy ? "Sending…" : "Resume";
    resume.disabled = busy || activeDriveTransfers.has(driveExport.id);
    resume.addEventListener("click", () => void resumeDriveExport(driveExport.id));
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel transfer";
    cancel.disabled = busy;
    cancel.addEventListener("click", () => void cancelDriveExport(driveExport.id, cancel));
    actions.append(resume, cancel);
    container.append(label, meter, actions);
  } else if (driveExport.stage === "awaiting_oauth" || driveExport.stage === "authorizing") {
    label.textContent = driveExport.stage === "awaiting_oauth"
      ? "Waiting for Google account selection. You can start again if that page was closed."
      : "Google is authorizing this account…";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", () => void cancelDriveExport(driveExport.id, cancel));
    actions.append(cancel);
    container.append(label, actions);
  } else if (driveExport.stage === "complete") {
    label.textContent = `Copied to Google Drive${driveExport.accountEmail ? ` · ${driveExport.accountEmail}` : ""}`;
    if (driveExport.driveWebViewLink) {
      const open = document.createElement("a");
      open.href = driveExport.driveWebViewLink;
      open.target = "_blank";
      open.rel = "noopener noreferrer";
      open.textContent = "Open in Google Drive";
      actions.append(open);
    }
    container.append(label, actions);
  } else if (driveExport.stage === "failed") {
    label.textContent = driveExport.errorMessage || "Google Drive transfer failed. Choose Send to Google Drive to start again.";
    container.append(label);
  } else if (driveExport.stage === "cancelled") {
    label.textContent = "The previous Google Drive transfer was cancelled.";
    container.append(label);
  }
}

async function loadSavedFiles() {
  const list = $("savedFileList");
  try {
    const [response, exportsResponse] = await Promise.all([
      fetch("/api/woollytools/library", { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/woollytools/library/drive-exports", { credentials: "same-origin", cache: "no-store" }),
    ]);
    if (response.status === 401) {
      privateLibraryUnlocked = false;
      setPrivateLibraryUI();
      $("libraryResult").textContent = "Private access expired. Hold G for 10 seconds and enter the passphrase again.";
      return;
    }
    if (!response.ok) throw new Error((await response.json()).error || "Could not load saved files.");
    const { files } = await response.json();
    let exports = [];
    if (exportsResponse.ok) {
      exports = (await exportsResponse.json()).exports || [];
    }
    driveExportByFileId = new Map();
    for (const item of exports) {
      if (!driveExportByFileId.has(item.savedFileId)) {
        driveExportByFileId.set(item.savedFileId, item);
      }
    }
    driveStatusElements = new Map();
    list.replaceChildren();
    if (!files.length) {
      const empty = document.createElement("div");
      empty.className = "library-empty";
      empty.textContent = "No saved extractions yet. Save a completed bulk extraction to keep a private copy.";
      list.append(empty);
      $("libraryResult").textContent = "";
      return;
    }
    for (const file of files) {
      const row = document.createElement("article");
      row.className = "saved-file-row";
      const details = document.createElement("div");
      details.className = "saved-file-meta";
      const name = document.createElement("b");
      name.textContent = file.filename;
      const meta = document.createElement("small");
      meta.textContent =
        `${formatBytes(Number(file.sizeBytes))} · ${Number(file.fileCount).toLocaleString()} files · ` +
        `${Number(file.archiveCount).toLocaleString()} archives · saved ${readableDate(file.createdAt)}` +
        (Number(file.warningCount) ? ` · ${file.warningCount} report warning(s)` : "");
      details.append(name, meta);
      const driveStatus = document.createElement("div");
      driveStatusElements.set(file.id, driveStatus);
      const latestDriveExport = driveExportByFileId.get(file.id);
      renderDriveExportStatus(driveStatus, latestDriveExport, file.id);
      details.append(driveStatus);

      const actions = document.createElement("div");
      actions.className = "saved-file-actions";
      const download = document.createElement("a");
      download.href = `/api/woollytools/library/${encodeURIComponent(file.id)}/download`;
      download.textContent = "Download";
      const sendToDrive = document.createElement("button");
      sendToDrive.type = "button";
      sendToDrive.className = "drive-send-button";
      sendToDrive.textContent = "Send to Google Drive";
      sendToDrive.disabled = ["awaiting_oauth", "authorizing", "uploading"].includes(latestDriveExport?.stage);
      sendToDrive.addEventListener("click", () => void startDriveExport(file.id, sendToDrive));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Delete";
      remove.addEventListener("click", () => void deleteSavedFile(file.id, remove));
      actions.append(download, sendToDrive, remove);
      row.append(details, actions);
      list.append(row);
    }
    $("libraryResult").textContent = `${files.length} saved ZIP file(s).`;
    $("libraryResult").className = "result";

    if (driveCallbackReturn.error) {
      $("libraryResult").textContent = driveCallbackReturn.error === "cancelled"
        ? "Google account selection was cancelled. The private ZIP is unchanged."
        : "Google Drive could not start this transfer. Check the saved file status and try again.";
      $("libraryResult").className = driveCallbackReturn.error === "cancelled" ? "result" : "result bad";
    }
    if (driveCallbackReturn.exportId) {
      const returnedExport = exports.find((item) => item.id === driveCallbackReturn.exportId);
      if (returnedExport?.stage === "uploading") {
        void resumeDriveExport(returnedExport.id);
      } else if (returnedExport?.stage !== "complete") {
        $("libraryResult").textContent = "Google account selected. The Drive transfer needs attention; check its status below.";
        $("libraryResult").className = "result bad";
      }
    }
  } catch (error) {
    $("libraryResult").textContent = error.message || String(error);
    $("libraryResult").className = "result bad";
  }
}

async function startDriveExport(fileId, button) {
  if (!privateLibraryUnlocked) return;
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = "Opening account chooser…";
  try {
    const response = await fetch(
      `/api/woollytools/library/${encodeURIComponent(fileId)}/drive-export/start`,
      { method: "POST", credentials: "same-origin", cache: "no-store" },
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not start the Google Drive export.");
    const url = new URL(data.authorizationUrl);
    if (url.origin !== "https://accounts.google.com" || url.pathname !== "/o/oauth2/v2/auth") {
      throw new Error("The Google account chooser returned an invalid address.");
    }
    location.assign(url.href);
  } catch (error) {
    $("libraryResult").textContent = error.message || String(error);
    $("libraryResult").className = "result bad";
    button.disabled = false;
    button.textContent = originalText;
  }
}

const driveSleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function resumeDriveExport(exportId) {
  if (!privateLibraryUnlocked || activeDriveTransfers.has(exportId)) return;
  const controller = new AbortController();
  activeDriveTransfers.set(exportId, controller);
  let unchangedChunks = 0;
  let networkRetries = 0;
  try {
    while (!controller.signal.aborted) {
      const response = await fetch(
        `/api/woollytools/library/drive-exports/${encodeURIComponent(exportId)}/next`,
        {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        },
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if ((response.status === 409 || response.status === 503) && networkRetries < 5) {
          networkRetries += 1;
          $("libraryResult").textContent = data.error || "Checking the last confirmed Drive chunk…";
          $("libraryResult").className = "result";
          await driveSleep(Math.min(1000 * networkRetries, 5000));
          continue;
        }
        throw new Error(data.error || "Drive transfer paused. Choose Resume to continue.");
      }
      networkRetries = 0;
      const previous = driveExportByFileId.get(data.savedFileId);
      driveExportByFileId.set(data.savedFileId, data);
      const statusElement = driveStatusElements.get(data.savedFileId);
      if (statusElement) renderDriveExportStatus(statusElement, data, data.savedFileId, true);
      if (data.stage === "complete") {
        $("libraryResult").textContent = `ZIP copied to ${data.accountEmail || "Google Drive"}. It was not downloaded to this device.`;
        $("libraryResult").className = "result good";
        if (statusElement) renderDriveExportStatus(statusElement, data, data.savedFileId);
        break;
      }
      if (data.stage !== "uploading") {
        throw new Error(data.errorMessage || "Drive transfer ended before the ZIP was copied.");
      }
      unchangedChunks = previous && previous.uploadedBytes === data.uploadedBytes
        ? unchangedChunks + 1
        : 0;
      if (unchangedChunks >= 3) {
        throw new Error("Google Drive has not confirmed another chunk yet. Resume to retry.");
      }
    }
  } catch (error) {
    if (error.name !== "AbortError") {
      $("libraryResult").textContent = error.message || "Drive transfer paused. Choose Resume to continue.";
      $("libraryResult").className = "result bad";
      const item = [...driveExportByFileId.values()].find((entry) => entry.id === exportId);
      const statusElement = item && driveStatusElements.get(item.savedFileId);
      if (item && statusElement) renderDriveExportStatus(statusElement, item, item.savedFileId);
    }
  } finally {
    activeDriveTransfers.delete(exportId);
    const item = [...driveExportByFileId.values()].find((entry) => entry.id === exportId);
    const statusElement = item && driveStatusElements.get(item.savedFileId);
    if (item && statusElement && item.stage === "uploading") {
      renderDriveExportStatus(statusElement, item, item.savedFileId);
    }
  }
}

async function cancelDriveExport(exportId, button) {
  if (!window.confirm("Cancel this Google Drive transfer? The saved ZIP in private storage will remain unchanged.")) return;
  button.disabled = true;
  activeDriveTransfers.get(exportId)?.abort();
  try {
    const response = await fetch(`/api/woollytools/library/drive-exports/${encodeURIComponent(exportId)}`, {
      method: "DELETE",
      credentials: "same-origin",
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok && response.status !== 204) {
      throw new Error(data.error || "Could not cancel the Drive transfer.");
    }
    await loadSavedFiles();
  } catch (error) {
    $("libraryResult").textContent = error.message || String(error);
    $("libraryResult").className = "result bad";
    button.disabled = false;
  }
}

async function deleteSavedFile(fileId, button) {
  if (!window.confirm("Delete this saved ZIP from private server storage? This cannot be undone.")) return;
  button.disabled = true;
  try {
    const response = await fetch(`/api/woollytools/library/${encodeURIComponent(fileId)}`, {
      method: "DELETE",
      credentials: "same-origin",
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Could not delete the saved ZIP.");
    }
    $("libraryResult").textContent = "Saved ZIP deleted from server storage.";
    $("libraryResult").className = "result good";
    await loadSavedFiles();
  } catch (error) {
    $("libraryResult").textContent = error.message || String(error);
    $("libraryResult").className = "result bad";
    button.disabled = false;
  }
}

async function restorePrivateLibrarySession() {
  try {
    const response = await fetch("/api/woollytools/library", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (response.ok) {
      privateLibraryUnlocked = true;
      setPrivateLibraryUI();
    } else if (
      response.status === 401 &&
      (driveCallbackReturn.exportId || driveCallbackReturn.error)
    ) {
      showPrivateAccessPrompt();
    }
  } catch {
    // Keep the private area hidden until the user explicitly opens it.
  }
}

async function saveExtractionToLibrary(jobId, button) {
  const ui = extractionUi(readTrackedExtraction()?.target);
  if (!privateLibraryUnlocked) {
    $(ui.result).textContent = "Complete access verification before using this action.";
    $(ui.result).className = "result bad";
    return;
  }
  button.disabled = true;
  button.textContent = "Saving private ZIP…";
  showResult(ui.result, "Streaming the extracted ZIP into your private server storage…");
  try {
    const response = await fetch(`/api/woollytools/extract/${encodeURIComponent(jobId)}/save`, {
      method: "POST",
      credentials: "same-origin",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Save failed (HTTP ${response.status}).`);
    button.textContent = "Saved to private library";
    showResult(
      ui.result,
      `Saved ${data.fileCount.toLocaleString()} files (${formatBytes(data.sizeBytes)}) to the shared private library.`,
      "good",
    );
    patchTrackedExtraction(jobId, { saved: true, saveFailed: false });
    button.hidden = true;
    await loadSavedFiles();
  } catch (error) {
    button.disabled = false;
    button.textContent = "Save ZIP to private library";
    showResult(ui.result, error.message || String(error), "bad");
  }
}

function closePrivateAccessPrompt() {
  $("unlockGate").hidden = true;
  $("accessPhraseInput").value = "";
  if (previousFocus instanceof HTMLElement) previousFocus.focus();
  previousFocus = null;
}

async function openPrivateLibrary() {
  const input = $("accessPhraseInput");
  const submit = $("unlockForm").querySelector("button[type='submit']");
  submit.disabled = true;
  $("unlockFeedback").textContent = "Checking private access…";
  try {
    const response = await fetch("/api/woollytools/private-access", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passphrase: input.value }),
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Private access was not accepted.");
    privateLibraryUnlocked = true;
    closePrivateAccessPrompt();
    setPrivateLibraryUI();
  } catch (error) {
    input.value = "";
    $("unlockFeedback").textContent = error.message || String(error);
    input.focus();
  } finally {
    submit.disabled = false;
  }
}

function showPrivateAccessPrompt() {
  gHoldTimer = null;
  if (privateLibraryUnlocked) return;
  previousFocus = document.activeElement;
  $("unlockGate").hidden = false;
  $("unlockFeedback").textContent = "Anyone with this shared passphrase can access every saved ZIP.";
  $("accessPhraseInput").focus();
}

function cancelGHold() {
  if (gHoldTimer !== null) {
    clearTimeout(gHoldTimer);
    gHoldTimer = null;
  }
}

if (!window.__WOOLLYTOOLS_OFFLINE__) {
  document.addEventListener("keydown", (event) => {
    if (
      privateLibraryUnlocked ||
      !$("unlockGate").hidden ||
      event.repeat ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.key.toLowerCase() !== "g" ||
      event.target instanceof Element &&
        event.target.closest("input, textarea, select, [contenteditable='true']")
    ) return;
    event.preventDefault();
    cancelGHold();
    gHoldTimer = window.setTimeout(showPrivateAccessPrompt, PRIVATE_ACCESS_HOLD_MS);
  });

  document.addEventListener("keyup", (event) => {
    if (event.key.toLowerCase() === "g") cancelGHold();
  });
  window.addEventListener("blur", cancelGHold);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) cancelGHold();
  });

  $("unlockForm").addEventListener("submit", (event) => {
    event.preventDefault();
    void openPrivateLibrary();
  });
  $("unlockCancel").addEventListener("click", closePrivateAccessPrompt);
  $("lockPrivateLibrary").addEventListener("click", async () => {
    try {
      await fetch("/api/woollytools/private-access", {
        method: "DELETE",
        credentials: "same-origin",
        cache: "no-store",
      });
    } catch (error) {
      console.warn("Could not clear the private-library cookie:", error);
    } finally {
      privateLibraryUnlocked = false;
      setPrivateLibraryUI();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("unlockGate").hidden) closePrivateAccessPrompt();
  });

  setPrivateLibraryUI();
  if (driveCallbackReturn.exportId || driveCallbackReturn.error) {
    void restorePrivateLibrarySession();
  }
  void refreshTrackedExtraction();
}

try {
  await init();
  engineReady = true;
  status("Rust / WASM engine ready", "ready");
  $("engineNotice").classList.add("hidden");
  $("extractBtn").disabled = !gfaInput.files.length;
  $("packBtn").disabled = !folderInput.files.length;
  $("decodeBsonBtn").disabled = !bsonInput.files.length;
} catch (error) {
  console.error(error);
  status("WASM build not deployed");
  $("engineNotice").querySelector("span").textContent =
    `The Rust/WASM engine could not start: ${error instanceof Error ? error.message : String(error)}`;
}

gfaInput.addEventListener("change", () => {
  const file = gfaInput.files[0];
  $("gfaSelected").textContent = file ? `${file.name} · ${formatBytes(file.size)}` : "No archive selected";
  $("extractBtn").disabled = !engineReady || !file;
  showResult("extractResult", "");
});
folderInput.addEventListener("change", () => {
  const files = [...folderInput.files];
  const total = files.reduce((n, f) => n + f.size, 0);
  $("folderSelected").textContent = files.length ? `${files.length} files · ${formatBytes(total)}` : "No folder selected";
  $("packBtn").disabled = !engineReady || !files.length;
  showResult("packResult", "");
});
bfresInput.addEventListener("change", () => {
  const file = bfresInput.files[0];
  $("bfresSelected").textContent = file ? `${file.name} · ${formatBytes(file.size)}` : "No archive selected";
  $("extractBfresBtn").disabled = !file;
  showResult("bfresResult", "");
});
gtxInput.addEventListener("change", () => {
  const file = gtxInput.files[0];
  $("gtxSelected").textContent = file ? `${file.name} · ${formatBytes(file.size)}` : "No texture selected";
  $("extractGtxBtn").disabled = !file;
  showResult("gtxResult", "");
});
function updateAudioSelection(clearResult = false) {
  const files = [...audioInput.files];
  const total = files.reduce((sum, file) => sum + file.size, 0);
  $("audioSelected").textContent = files.length
    ? `${files.length} file(s) · ${formatBytes(total)}`
    : "No audio files selected";
  const tooLarge = files.some((file) => file.size > 512 * 1024 * 1024) ||
    total > 2 * 1024 * 1024 * 1024 || files.length > 100;
  $("convertAudioBtn").disabled = !files.length || tooLarge;
  if (tooLarge) {
    showResult("audioResult", "Limit: 100 files, 512 MiB per file, and 2 GiB total.", "bad");
  } else if (clearResult) {
    showResult("audioResult", "");
  }
}
audioInput.addEventListener("change", () => updateAudioSelection(true));
$("audioOutput").addEventListener("change", () => showResult("audioResult", ""));
bfwavInput.addEventListener("change", () => {
  const file = bfwavInput.files[0];
  $("bfwavSelected").textContent = file ? `${file.name} · ${formatBytes(file.size)}` : "No BFWAV file selected";
  $("convertBfwavBtn").disabled = !file || file.size > 512 * 1024 * 1024;
  showResult("bfwavResult", file?.size > 512 * 1024 * 1024 ? "BFWAV files are limited to 512 MiB." : "");
});
rpxInput.addEventListener("change", () => {
  const file = rpxInput.files[0];
  $("rpxSelected").textContent = file
    ? `${file.name} · ${formatBytes(file.size)}`
    : "No RPX/RPL file selected";
  setRpxButtonState();
  $("rpxDownload").hidden = true;
  $("rpxSave").hidden = true;
  $("rpxSave").disabled = false;
  showResult("rpxResult", "");
});
bsonInput.addEventListener("change", () => {
  const file = bsonInput.files[0];
  $("bsonSelected").textContent = file
    ? `${file.name} · ${formatBytes(file.size)}`
    : "No BSON file selected";
  $("decodeBsonBtn").disabled = !engineReady || !file;
  $("bsonDownload").hidden = true;
  if (bsonObjectUrl) URL.revokeObjectURL(bsonObjectUrl);
  bsonObjectUrl = null;
  showResult("bsonResult", "");
});
$("decodeBsonBtn").addEventListener("click", async () => {
  const file = bsonInput.files[0];
  if (!file || !engineReady) return;
  $("decodeBsonBtn").disabled = true;
  $("bsonDownload").hidden = true;
  progress("bsonProgress", true);
  showResult("bsonResult", "Decoding BSON in WebAssembly…");
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const json = decode_bson(bytes, true);
    const blob = new Blob([json, "\n"], { type: "application/json;charset=utf-8" });
    if (bsonObjectUrl) URL.revokeObjectURL(bsonObjectUrl);
    bsonObjectUrl = URL.createObjectURL(blob);
    const download = $("bsonDownload");
    download.href = bsonObjectUrl;
    download.download = `${safeName(file.name)}.json`;
    download.textContent = `Download ${safeName(file.name)}.json`;
    download.hidden = false;
    showResult("bsonResult", `Converted ${file.name} to JSON.`, "good");
  } catch (error) {
    showResult(
      "bsonResult",
      `Could not convert this BSON file: ${error instanceof Error ? error.message : String(error)}`,
      "bad",
    );
  } finally {
    progress("bsonProgress", false);
    $("decodeBsonBtn").disabled = !engineReady || !bsonInput.files.length;
  }
});
msbtInput.addEventListener("change", () => {
  const file = msbtInput.files[0];
  $("msbtSelected").textContent = file
    ? `${file.name} · ${formatBytes(file.size)}`
    : "No MSBT file selected";
  $("convertMsbtBtn").disabled = !file;
  showResult("msbtResult", "");
});
$("convertMsbtBtn").addEventListener("click", async () => {
  const file = msbtInput.files[0];
  if (!file) return;
  $("convertMsbtBtn").disabled = true;
  progress("msbtProgress", true);
  showResult("msbtResult", "Reading MSBT sections and messages…");
  try {
    const result = decodeMsbt(new Uint8Array(await file.arrayBuffer()));
    const blob = new Blob([`${JSON.stringify(result, null, 2)}\n`], {
      type: "application/json;charset=utf-8",
    });
    saveBlob(blob, `${safeName(file.name)}.json`);
    showResult(
      "msbtResult",
      `Exported ${result.messageCount.toLocaleString()} message(s) from ${file.name} as JSON.`,
      "good",
    );
  } catch (error) {
    showResult("msbtResult", error.message || String(error), "bad");
  } finally {
    progress("msbtProgress", false);
    $("convertMsbtBtn").disabled = !msbtInput.files.length;
  }
});
bffntInput.addEventListener("change", () => {
  const file = bffntInput.files[0];
  $("bffntSelected").textContent = file
    ? `${file.name} · ${formatBytes(file.size)}`
    : "No font file selected";
  $("extractBffntBtn").disabled = !file || file.size > 128 * 1024 * 1024;
  showResult("bffntResult", "");
  if (file?.size > 128 * 1024 * 1024) {
    showResult("bffntResult", "BFFNT files are limited to 128 MiB.", "bad");
  }
});
$("extractBffntBtn").addEventListener("click", async () => {
  const file = bffntInput.files[0];
  if (!file || file.size > 128 * 1024 * 1024) return;
  $("extractBffntBtn").disabled = true;
  progress("bffntProgress", true);
  showResult("bffntResult", "Reading font tables and texture sheets…");
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const extracted = extractBffnt(bytes);
    const textures = await decodeBffntSheets(bytes, extracted);
    const zip = new JSZip();
    const folder = `${safeName(file.name)}_font/`;
    for (const entry of extracted.entries) zip.file(`${folder}${entry.name}`, entry.data);
    for (const image of textures.images) zip.file(`${folder}${image.name}`, image.data);
    zip.file(`${folder}texture_png_report.json`, `${JSON.stringify({
      convertedSheets: textures.images.map(({ name, width, height, formatCode }) => ({ name, width, height, formatCode })),
      warnings: textures.warnings,
      rawSheetsPreserved: extracted.entries.filter((entry) => /^sheet_/.test(entry.name)).map((entry) => entry.name),
    }, null, 2)}\n`);
    const blob = await zip.generateAsync({
      type: "blob",
      compression: "DEFLATE",
      compressionOptions: { level: 3 },
    });
    saveBlob(blob, `${safeName(file.name)}_font.zip`);
    showResult(
      "bffntResult",
      `Exported ${extracted.metadata.platform} font data, ${textures.images.length} PNG sheet(s), and ${extracted.entries.length - 1} original payload(s) to ZIP (${formatBytes(blob.size)}). ${textures.warnings.length ? `${textures.warnings.length} sheet(s) stayed raw; see texture_png_report.json.` : extracted.metadata.textureExportNote}`,
      "good",
    );
  } catch (error) {
    showResult("bffntResult", error.message || String(error), "bad");
  } finally {
    progress("bffntProgress", false);
    $("extractBffntBtn").disabled = !bffntInput.files.length;
  }
});
function updateWiiuSelection(changedInput) {
  const otherInput = changedInput === wiiuInput ? wiiuFolderInput : wiiuInput;
  otherInput.value = "";
  const files = [...wiiuInput.files, ...wiiuFolderInput.files];
  const total = files.reduce((sum, file) => sum + file.size, 0);
  $("wiiuSelected").textContent = files.length
    ? `${files.length} file(s) · ${formatBytes(total)}`
    : "No files selected";
  setWiiuButtonState();
  $("wiiuDownload").hidden = true;
  $("wiiuSave").hidden = true;
  $("wiiuSave").disabled = false;
  $("wiiuSave").textContent = "Save ZIP to private library";
  showResult("wiiuResult", "");
}
wiiuInput.addEventListener("change", () => updateWiiuSelection(wiiuInput));
wiiuFolderInput.addEventListener("change", () => updateWiiuSelection(wiiuFolderInput));
$("wiiuSave").addEventListener("click", () => {
  const jobId = $("wiiuSave").dataset.jobId;
  if (jobId) void saveExtractionToLibrary(jobId, $("wiiuSave"));
});
$("rpxSave").addEventListener("click", () => {
  const jobId = $("rpxSave").dataset.jobId;
  if (jobId) void saveExtractionToLibrary(jobId, $("rpxSave"));
});
$("wiiuDownload").addEventListener("click", () => {
  $("wiiuSave").hidden = true;
});
$("rpxDownload").addEventListener("click", () => {
  $("rpxSave").hidden = true;
});
function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

$("extractBtn").addEventListener("click", async () => {
  const file = gfaInput.files[0];
  if (!file || !engineReady) return;
  progress("extractProgress", true);
  $("extractBtn").disabled = true;
  showResult("extractResult", "Reading archive and extracting files…");
  try {
    const input = new Uint8Array(await file.arrayBuffer());
    const extracted = extract_gfa(input);
    if (!extracted.length) throw new Error("The archive contains no files.");
    const zip = new JSZip();
    for (const item of extracted) {
      const name = String(item.name || "unnamed_file").replace(/^[/\\]+/, "");
      zip.file(name, item.data);
    }
    const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
    saveBlob(blob, `${safeName(file.name)}_extracted.zip`);
    showResult("extractResult", `Success — ${extracted.length} files extracted into a ZIP (${formatBytes(blob.size)}).`, "good");
  } catch (error) {
    console.error(error);
    showResult("extractResult", error.message || String(error), "bad");
  } finally {
    progress("extractProgress", false);
    $("extractBtn").disabled = !gfaInput.files.length;
  }
});

$("extractBfresBtn").addEventListener("click", async () => {
  const file = bfresInput.files[0];
  if (!file) return;
  progress("bfresProgress", true);
  $("extractBfresBtn").disabled = true;
  showResult("bfresResult", "Reading BFRES and extracting indexed files…");
  try {
    const extracted = extractBfres(new Uint8Array(await file.arrayBuffer()));
    if (!extracted.entries.length) {
      throw new Error("No indexed files were found in this BFRES archive.");
    }
    const zip = new JSZip();
    for (const entry of extracted.entries) {
      zip.file(entry.name, entry.data);
    }
    const textureEntries = extracted.entries.filter((entry) => /\.gtx$/i.test(entry.name));
    const warnings = [...extracted.warnings];
    let pngCount = 0;
    for (const [index, entry] of textureEntries.entries()) {
      showResult(
        "bfresResult",
        `Converting BFRES texture ${index + 1} of ${textureEntries.length} to PNG…`,
      );
      try {
        const converted = await convertGtxToPngs(entry.data, entry.name, (message) => {
          showResult("bfresResult", message);
        });
        for (const image of converted.images) {
          zip.file(image.name, image.data);
          pngCount += 1;
        }
        warnings.push(...converted.errors.map((message) => `${entry.name}: ${message}`));
      } catch (error) {
        warnings.push(`${entry.name}: ${error.message || String(error)}`);
      }
    }
    const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
    saveBlob(blob, `${safeName(file.name)}_extracted.zip`);
    const warningText = warnings.length ? ` ${warnings.length} texture conversion warning(s).` : "";
    showResult(
      "bfresResult",
      `Success — ${extracted.entries.length} extracted files and ${pngCount} PNG texture(s) from ${extracted.groupCount} BFRES sections packaged into a ZIP (${formatBytes(blob.size)}).${warningText}`,
      "good",
    );
    if (warnings.length) console.warn("BFRES texture conversion warnings:", warnings);
  } catch (error) {
    console.error(error);
    showResult("bfresResult", error.message || String(error), "bad");
  } finally {
    progress("bfresProgress", false);
    $("extractBfresBtn").disabled = !bfresInput.files.length;
  }
});

$("extractGtxBtn").addEventListener("click", async () => {
  const file = gtxInput.files[0];
  if (!file) return;
  progress("gtxProgress", true);
  $("extractGtxBtn").disabled = true;
  showResult("gtxResult", "Preparing the in-browser GTX decoder…");
  try {
    const converted = await convertGtxToPngs(
      new Uint8Array(await file.arrayBuffer()),
      file.name,
      (message) => showResult("gtxResult", message),
    );
    if (!converted.images.length) {
      throw new Error(converted.errors.join(" ") || "No supported textures were found in this GTX file.");
    }
    const zip = new JSZip();
    for (const image of converted.images) zip.file(image.name, image.data);
    const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
    saveBlob(blob, `${safeName(file.name)}_pngs.zip`);
    const warningText = converted.errors.length
      ? ` ${converted.errors.length} texture(s) could not be decoded.`
      : "";
    showResult(
      "gtxResult",
      `Success — ${converted.images.length} PNG image(s) packaged into a ZIP (${formatBytes(blob.size)}).${warningText}`,
      "good",
    );
    if (converted.errors.length) console.warn("GTX conversion warnings:", converted.errors);
  } catch (error) {
    console.error(error);
    showResult("gtxResult", error.message || String(error), "bad");
  } finally {
    progress("gtxProgress", false);
    $("extractGtxBtn").disabled = !gtxInput.files.length;
  }
});

bflimInput.addEventListener("change", () => {
  const file = bflimInput.files[0];
  $("bflimSelected").textContent = file
    ? `${file.name} · ${formatBytes(file.size)}`
    : "No BFLIM file selected";
  $("extractBflimBtn").disabled = !file;
  showResult("bflimResult", "");
});
$("extractBflimBtn").addEventListener("click", async () => {
  const file = bflimInput.files[0];
  if (!file) return;
  $("extractBflimBtn").disabled = true;
  progress("bflimProgress", true);
  showResult("bflimResult", "Reading the Wii U BFLIM header…");
  try {
    const parsed = extractBflim(new Uint8Array(await file.arrayBuffer()));
    const converted = await convertGtxToPngs(
      parsed.gtx,
      file.name,
      (message) => showResult("bflimResult", message),
      { alphaOnly: parsed.metadata.alphaOnly },
    );
    if (!converted.images.length) {
      throw new Error(converted.errors.join(" ") || "No supported BFLIM texture could be decoded.");
    }
    const zip = new JSZip();
    const folder = `${safeName(file.name)}_textures/`;
    zip.file(`${folder}metadata.json`, `${JSON.stringify(parsed.metadata, null, 2)}\n`);
    for (const image of converted.images) zip.file(`${folder}${image.name}`, image.data);
    if (converted.errors.length) {
      zip.file(`${folder}warnings.txt`, `${converted.errors.join("\n")}\n`);
    }
    const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
    saveBlob(blob, `${safeName(file.name)}_textures.zip`);
    const warningText = converted.errors.length
      ? ` ${converted.errors.length} texture warning(s) are included in the ZIP.`
      : "";
    showResult(
      "bflimResult",
      `Exported ${converted.images.length} ${parsed.metadata.formatName} PNG(s) at ${parsed.metadata.width}×${parsed.metadata.height} to ZIP (${formatBytes(blob.size)}).${warningText}`,
      "good",
    );
  } catch (error) {
    showResult("bflimResult", error.message || String(error), "bad");
  } finally {
    progress("bflimProgress", false);
    $("extractBflimBtn").disabled = !bflimInput.files.length;
  }
});

ctrBflimInput.addEventListener("change", () => {
  const file = ctrBflimInput.files[0];
  $("ctrBflimSelected").textContent = file
    ? `${file.name} · ${formatBytes(file.size)}`
    : "No 3DS BFLIM selected";
  $("extractCtrBflimBtn").disabled = !file;
  showResult("ctrBflimResult", "");
});

$("extractCtrBflimBtn").addEventListener("click", async () => {
  const file = ctrBflimInput.files[0];
  if (!file) return;
  $("extractCtrBflimBtn").disabled = true;
  progress("ctrBflimProgress", true);
  showResult("ctrBflimResult", "Decoding the Nintendo 3DS texture in this browser…");
  try {
    const parsed = decodeCtrBflim(new Uint8Array(await file.arrayBuffer()));
    const png = await rgbaToPng(parsed.width, parsed.height, parsed.rgba);
    saveBlob(new Blob([png], { type: "image/png" }), `${safeName(file.name)}.png`);
    showResult(
      "ctrBflimResult",
      `Exported ${parsed.metadata.format} PNG · ${parsed.width}×${parsed.height} · ${formatBytes(png.length)}.`,
      "good",
    );
  } catch (error) {
    console.error(error);
    showResult("ctrBflimResult", error.message || String(error), "bad");
  } finally {
    progress("ctrBflimProgress", false);
    $("extractCtrBflimBtn").disabled = !ctrBflimInput.files.length;
  }
});

function setupCafeSectionCard({
  inputId,
  selectedId,
  buttonId,
  progressId,
  resultId,
  expectedMagic,
  parser,
}) {
  const input = $(inputId);
  const button = $(buttonId);
  input.addEventListener("change", () => {
    const file = input.files[0];
    $(selectedId).textContent = file ? `${file.name} · ${formatBytes(file.size)}` : `No ${expectedMagic} file selected`;
    button.disabled = !file;
    showResult(resultId, "");
  });
  button.addEventListener("click", async () => {
    const file = input.files[0];
    if (!file) return;
    button.disabled = true;
    progress(progressId, true);
    showResult(resultId, `Reading the ${expectedMagic} header and section table…`);
    try {
      if (file.size > 128 * 1024 * 1024) {
        throw new Error("Standalone section export is limited to 128 MiB per file.");
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = parser ? parser(bytes) : extractCafeSections(bytes, expectedMagic);
      const folder = `${safeName(file.name)}_sections`;
      const zip = new JSZip();
      zip.file(`${folder}/sections.json`, `${JSON.stringify({
        ...parsed.metadata,
        sourceFile: file.name,
        sections: parsed.sections,
      }, null, 2)}\n`);
      for (const entry of parsed.entries) zip.file(`${folder}/${entry.name}`, entry.data);
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
      saveBlob(blob, `${folder}.zip`);
      showResult(
        resultId,
        `Exported ${parsed.sections.length} raw section(s) and a reconstruction header to ZIP (${formatBytes(blob.size)}).`,
        "good",
      );
    } catch (error) {
      console.error(error);
      showResult(resultId, error.message || String(error), "bad");
    } finally {
      progress(progressId, false);
      button.disabled = !input.files.length;
    }
  });
}

setupCafeSectionCard({
  inputId: "bflytInput",
  selectedId: "bflytSelected",
  buttonId: "extractBflytBtn",
  progressId: "bflytProgress",
  resultId: "bflytResult",
  expectedMagic: "BFLYT",
});
setupCafeSectionCard({
  inputId: "bflanInput",
  selectedId: "bflanSelected",
  buttonId: "extractBflanBtn",
  progressId: "bflanProgress",
  resultId: "bflanResult",
  expectedMagic: "BFLAN",
});
function updateAudioArchiveSelection(inputId, selectedId, buttonId, downloadId, saveId, resultId, label) {
  const file = $(inputId).files[0];
  $(selectedId).textContent = file ? `${file.name} · ${formatBytes(file.size)}` : label;
  $(buttonId).disabled = !file || file.size > 512 * 1024 * 1024;
  $(downloadId).hidden = true;
  $(saveId).hidden = true;
  showResult(resultId, "");
  if (file?.size > 512 * 1024 * 1024) showResult(resultId, "This file exceeds the 512 MiB temporary extraction limit.", "bad");
}
$("bfsarInput").addEventListener("change", () => {
  updateAudioArchiveSelection("bfsarInput", "bfsarSelected", "extractBfsarBtn", "bfsarDownload", "bfsarSave", "bfsarResult", "No BFSAR file selected");
});
$("extractBfsarBtn").addEventListener("click", () => {
  const file = $("bfsarInput").files[0];
  if (file && file.size <= 512 * 1024 * 1024) void startServerExtraction([file], "folder", "bfsar");
});
$("bfsarSave").addEventListener("click", () => {
  const jobId = $("bfsarSave").dataset.jobId;
  if (jobId) void saveExtractionToLibrary(jobId, $("bfsarSave"));
});
$("bfsarDownload").addEventListener("click", () => {
  $("bfsarSave").hidden = true;
});
$("bfwarInput").addEventListener("change", () => {
  updateAudioArchiveSelection("bfwarInput", "bfwarSelected", "extractBfwarBtn", "bfwarDownload", "bfwarSave", "bfwarResult", "No BFWAR file selected");
});
$("extractBfwarBtn").addEventListener("click", () => {
  const file = $("bfwarInput").files[0];
  if (file && file.size <= 512 * 1024 * 1024) void startServerExtraction([file], "folder", "bfwar");
});
$("bfwarSave").addEventListener("click", () => {
  const jobId = $("bfwarSave").dataset.jobId;
  if (jobId) void saveExtractionToLibrary(jobId, $("bfwarSave"));
});
$("bfwarDownload").addEventListener("click", () => {
  $("bfwarSave").hidden = true;
});
$("barsInput").addEventListener("change", () => {
  updateAudioArchiveSelection("barsInput", "barsSelected", "extractBarsBtn", "barsDownload", "barsSave", "barsResult", "No BARS file selected");
});
$("extractBarsBtn").addEventListener("click", () => {
  const file = $("barsInput").files[0];
  if (file && file.size <= 512 * 1024 * 1024) void startServerExtraction([file], "folder", "bars");
});
$("barsSave").addEventListener("click", () => {
  const jobId = $("barsSave").dataset.jobId;
  if (jobId) void saveExtractionToLibrary(jobId, $("barsSave"));
});
$("barsDownload").addEventListener("click", () => {
  $("barsSave").hidden = true;
});
$("bfgrpInput").addEventListener("change", () => {
  updateAudioArchiveSelection("bfgrpInput", "bfgrpSelected", "extractBfgrpBtn", "bfgrpDownload", "bfgrpSave", "bfgrpResult", "No BFGRP file selected");
});
$("extractBfgrpBtn").addEventListener("click", () => {
  const file = $("bfgrpInput").files[0];
  if (file && file.size <= 512 * 1024 * 1024) void startServerExtraction([file], "folder", "bfgrp");
});
$("bfgrpSave").addEventListener("click", () => {
  const jobId = $("bfgrpSave").dataset.jobId;
  if (jobId) void saveExtractionToLibrary(jobId, $("bfgrpSave"));
});
$("bfgrpDownload").addEventListener("click", () => {
  $("bfgrpSave").hidden = true;
});
$("bfseqInput").addEventListener("change", () => {
  updateAudioArchiveSelection("bfseqInput", "bfseqSelected", "extractBfseqBtn", "bfseqDownload", "bfseqSave", "bfseqResult", "No BFSEQ file selected");
});
$("extractBfseqBtn").addEventListener("click", () => {
  const file = $("bfseqInput").files[0];
  if (file && file.size <= 512 * 1024 * 1024) void startServerExtraction([file], "folder", "bfseq");
});
$("bfseqSave").addEventListener("click", () => {
  const jobId = $("bfseqSave").dataset.jobId;
  if (jobId) void saveExtractionToLibrary(jobId, $("bfseqSave"));
});
$("bfseqDownload").addEventListener("click", () => {
  $("bfseqSave").hidden = true;
});
$("msbpInput").addEventListener("change", () => {
  updateAudioArchiveSelection("msbpInput", "msbpSelected", "extractMsbpBtn", "msbpDownload", "msbpSave", "msbpResult", "No MSBP project selected");
});
$("extractMsbpBtn").addEventListener("click", () => {
  const file = $("msbpInput").files[0];
  if (file && file.size <= 512 * 1024 * 1024) void startServerExtraction([file], "folder", "msbp");
});
$("msbpSave").addEventListener("click", () => {
  const jobId = $("msbpSave").dataset.jobId;
  if (jobId) void saveExtractionToLibrary(jobId, $("msbpSave"));
});
$("msbpDownload").addEventListener("click", () => {
  $("msbpSave").hidden = true;
});
$("sarcInput").addEventListener("change", () => {
  updateAudioArchiveSelection("sarcInput", "sarcSelected", "extractSarcBtn", "sarcDownload", "sarcSave", "sarcResult", "No SARC/SZS file selected");
});
$("extractSarcBtn").addEventListener("click", () => {
  const file = $("sarcInput").files[0];
  if (file && file.size <= 512 * 1024 * 1024) void startServerExtraction([file], "folder", "sarc");
});
$("sarcSave").addEventListener("click", () => {
  const jobId = $("sarcSave").dataset.jobId;
  if (jobId) void saveExtractionToLibrary(jobId, $("sarcSave"));
});
$("sarcDownload").addEventListener("click", () => {
  $("sarcSave").hidden = true;
});

function syncMapbinVisualSelection(node) {
  const fields = [mapbinVisualX, mapbinVisualY, mapbinVisualZ];
  const applyButton = $("applyMapbinPositionBtn");
  const hasSelection = Boolean(node);
  mapbinVisualNodeSelect.disabled = !hasSelection;
  fields.forEach((field) => { field.disabled = !hasSelection; });
  applyButton.disabled = !hasSelection;
  if (!node) {
    mapbinVisualStatus.textContent = "Load a MAPBIN to view its positioned nodes.";
    return;
  }
  if (![...mapbinVisualNodeSelect.options].some((option) => option.value === node.key)) {
    const option = document.createElement("option");
    option.value = node.key;
    option.textContent = node.label.slice(0, 140);
    mapbinVisualNodeSelect.append(option);
  }
  mapbinVisualNodeSelect.value = node.key;
  mapbinVisualX.value = String(Number(node.point.x.toFixed(3)));
  mapbinVisualY.value = String(Number(node.point.y.toFixed(3)));
  mapbinVisualZ.value = String(Number((node.point.z || 0).toFixed(3)));
  mapbinVisualZ.disabled = !node.hasZ;
  mapbinVisualStatus.textContent = `${node.kind} · ${node.name} · drag its marker or enter coordinates, then rebuild the MAPBIN.`;
}

function populateMapbinVisual(data) {
  const nodes = mapbinVisualEditor.setData(data);
  mapbinVisualNodeSelect.replaceChildren();
  if (!nodes.length) {
    const option = document.createElement("option");
    option.textContent = "No positioned nodes found";
    mapbinVisualNodeSelect.append(option);
    syncMapbinVisualSelection(null);
    return;
  }
  for (const node of nodes.slice(0, 2_000)) {
    const option = document.createElement("option");
    option.value = node.key;
    option.textContent = node.label.slice(0, 140);
    mapbinVisualNodeSelect.append(option);
  }
  if (nodes.length > 2_000) {
    const option = document.createElement("option");
    option.disabled = true;
    option.textContent = `List limited to first 2,000 of ${nodes.length.toLocaleString()} nodes`;
    mapbinVisualNodeSelect.append(option);
  }
  mapbinVisualStatus.textContent =
    `${nodes.length.toLocaleString()} positioned nodes. Drag markers in the schematic view or choose one to edit its coordinates.`;
  syncMapbinVisualSelection(mapbinVisualEditor.getSelected());
}

mapbinVisualEditor = new MapbinVisualEditor($("mapbinCanvas"), {
  onSelect: syncMapbinVisualSelection,
  onChange: (data) => {
    $("mapbinJson").value = `${JSON.stringify(data, null, 2)}\n`;
    refreshMapbinButtons();
    mapbinVisualStatus.textContent = "Position updated. Rebuild MAPBIN to export the change.";
  },
});

mapbinVisualNodeSelect.addEventListener("change", () => {
  mapbinVisualEditor.select(mapbinVisualNodeSelect.value);
});

$("applyMapbinPositionBtn").addEventListener("click", () => {
  const x = Number(mapbinVisualX.value);
  const y = Number(mapbinVisualY.value);
  const z = Number(mapbinVisualZ.value || 0);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    mapbinVisualStatus.textContent = "Enter finite numeric coordinates before applying.";
    return;
  }
  mapbinVisualEditor.setSelectedPosition(x, y, z);
});

let mapbinJsonPreviewTimer = null;
$("mapbinJson").addEventListener("input", () => {
  clearTimeout(mapbinJsonPreviewTimer);
  mapbinJsonPreviewTimer = setTimeout(() => {
    try {
      populateMapbinVisual(JSON.parse($("mapbinJson").value));
    } catch {
      mapbinVisualStatus.textContent = "Schematic preview paused until the JSON is valid.";
    }
  }, 500);
});

function refreshMapbinButtons() {
  const enabled = Boolean(mapbinInput.files.length) && !$("mapbinJson").disabled;
  $("downloadMapbinJsonBtn").disabled = !enabled;
  $("rebuildMapbinBtn").disabled = !enabled;
}

mapbinInput.addEventListener("change", async () => {
  const file = mapbinInput.files[0];
  $("mapbinSelected").textContent = file ? `${file.name} · ${formatBytes(file.size)}` : "No MAPBIN file selected";
  $("mapbinJson").value = "";
  $("mapbinJson").disabled = true;
  $("mapbinSummary").textContent = "";
  populateMapbinVisual(null);
  showResult("mapbinResult", "");
  refreshMapbinButtons();
  if (!file) return;
  if (file.size > 128 * 1024 * 1024) {
    showResult("mapbinResult", "MAPBIN files are limited to 128 MiB.", "bad");
    return;
  }
  progress("mapbinProgress", true);
  try {
    const decoded = decodeMapbin(new Uint8Array(await file.arrayBuffer()));
    const nodeCounts = Object.entries(summarizeMapbin(decoded.data))
      .filter(([, count]) => count > 0)
      .map(([name, count]) => `${name}: ${count}`)
      .join(" · ");
    $("mapbinJson").value = `${JSON.stringify(decoded.data, null, 2)}\n`;
    $("mapbinJson").disabled = false;
    populateMapbinVisual(decoded.data);
    $("mapbinSummary").textContent =
      `Version ${decoded.info.version.toFixed(2)} · ${decoded.info.nodeCount.toLocaleString()} nodes${nodeCounts ? ` · ${nodeCounts}` : ""}`;
    showResult("mapbinResult", "Parsed locally. Edit the JSON, then rebuild the MAPBIN file.", "good");
  } catch (error) {
    console.error(error);
    showResult("mapbinResult", error.message || String(error), "bad");
  } finally {
    progress("mapbinProgress", false);
    refreshMapbinButtons();
  }
});

$("downloadMapbinJsonBtn").addEventListener("click", () => {
  const file = mapbinInput.files[0];
  if (!file) return;
  try {
    const data = JSON.parse($("mapbinJson").value);
    const json = `${JSON.stringify(data, null, 2)}\n`;
    saveBlob(new Blob([json], { type: "application/json" }), `${safeName(file.name)}_mapbin.json`);
    showResult("mapbinResult", `Downloaded edited MAPBIN data as JSON (${formatBytes(new TextEncoder().encode(json).length)}).`, "good");
  } catch (error) {
    showResult("mapbinResult", error.message || String(error), "bad");
  }
});

$("rebuildMapbinBtn").addEventListener("click", () => {
  const file = mapbinInput.files[0];
  if (!file) return;
  progress("mapbinProgress", true);
  $("rebuildMapbinBtn").disabled = true;
  $("downloadMapbinJsonBtn").disabled = true;
  try {
    const data = JSON.parse($("mapbinJson").value);
    const bytes = encodeMapbin(data);
    saveBlob(new Blob([bytes], { type: "application/octet-stream" }), `${safeName(file.name)}_edited.mapbin`);
    showResult("mapbinResult", `Rebuilt MAPBIN and downloaded it (${formatBytes(bytes.length)}).`, "good");
  } catch (error) {
    console.error(error);
    showResult("mapbinResult", error.message || String(error), "bad");
  } finally {
    progress("mapbinProgress", false);
    refreshMapbinButtons();
  }
});

$("convertAudioBtn").addEventListener("click", async () => {
  const files = [...audioInput.files];
  if (!files.length) return;
  const format = $("audioOutput").value;
  const button = $("convertAudioBtn");
  progress("audioProgress", true);
  button.disabled = true;
  showResult("audioResult", `Uploading ${files.length} audio file(s) for conversion…`);
  try {
    const form = new FormData();
    form.append("format", format);
    for (const file of files) form.append("files", file, file.webkitRelativePath || file.name);
    const response = await fetch("/api/woollytools/audio/convert", {
      method: "POST",
      body: form,
      credentials: "same-origin",
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || `Audio conversion failed (HTTP ${response.status}).`);
    }
    const blob = await response.blob();
    if (!blob.size) throw new Error("The server returned an empty ZIP.");
    saveBlob(blob, `woollytools-audio-${format}.zip`);
    const convertedCount = Number(response.headers.get("X-Converted-Audio-Files") || files.length);
    showResult(
      "audioResult",
      `Success — ${convertedCount} file(s) converted to ${format.toUpperCase()} and downloaded as a ZIP (${formatBytes(blob.size)}). Check AUDIO_CONVERSION_REPORT.txt for any skipped files.`,
      "good",
    );
  } catch (error) {
    console.error(error);
    showResult("audioResult", error.message || String(error), "bad");
  } finally {
    progress("audioProgress", false);
    updateAudioSelection();
  }
});

$("convertBfwavBtn").addEventListener("click", async () => {
  const file = bfwavInput.files[0];
  if (!file) return;
  const button = $("convertBfwavBtn");
  progress("bfwavProgress", true);
  button.disabled = true;
  showResult("bfwavResult", "Uploading BFWAV for decoding…");
  try {
    const form = new FormData();
    form.append("format", "wav");
    form.append("files", file, file.name);
    const response = await fetch("/api/woollytools/audio/convert", {
      method: "POST",
      body: form,
      credentials: "same-origin",
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || `BFWAV conversion failed (HTTP ${response.status}).`);
    }
    const blob = await response.blob();
    if (!blob.size) throw new Error("The server returned an empty ZIP.");
    saveBlob(blob, `${safeName(file.name)}_wav.zip`);
    showResult("bfwavResult", `Converted to WAV and downloaded as a ZIP (${formatBytes(blob.size)}).`, "good");
  } catch (error) {
    console.error(error);
    showResult("bfwavResult", error.message || String(error), "bad");
  } finally {
    progress("bfwavProgress", false);
    button.disabled = !bfwavInput.files.length || bfwavInput.files[0].size > 512 * 1024 * 1024;
  }
});

async function startServerExtraction(files, mode, target = "wiiu") {
  const ui = extractionUi(target);
  if (!files.length) return;
  let jobId;
  try {
    jobId = createExtractionJobId();
  } catch {
    showResult(ui.result, "This browser cannot create a secure extraction ID. Use the current tab and try again.", "bad");
    return;
  }
  const autoSaveRequested = privateLibraryUnlocked;
  saveTrackedExtraction({
    jobId,
    target: ui.target,
    filename: files[0]?.name || "game archive",
    autoSaveRequested,
    stage: "uploading",
    startedAt: Date.now(),
    downloadAvailable: false,
    saved: false,
  });
  progress(ui.progress, true);
  $(ui.button).disabled = true;
  $(ui.download).hidden = true;
  $(ui.save).hidden = true;
  $(ui.save).disabled = false;
  $(ui.save).dataset.jobId = "";
  showResult(
    ui.result,
    privateLibraryUnlocked
      ? "Uploading to private cloud storage. Extraction will run on Replit…"
      : "Uploading files to Replit. Extraction will run in temporary server storage…",
  );
  if (mode === "archive" && files.length === 1 &&
      (privateLibraryUnlocked || files[0].size >= LARGE_ARCHIVE_CHUNK_THRESHOLD)) {
    await uploadLargeArchiveInChunks(files[0], jobId, autoSaveRequested, ui);
    return;
  }
  const form = new FormData();
  form.append("mode", mode);
  form.append("audioFormat", ["bfsar", "bfwar", "bars", "bfgrp"].includes(target) ? "wav" : $("bulkAudioFormat").value);
  for (const file of files) {
    form.append("files", file, file.webkitRelativePath || file.name);
  }

  const request = new XMLHttpRequest();
  let responseCursor = 0;
  let pendingServerText = "";
  let finalEvent = null;
  const consumeServerEvents = (flush = false) => {
    const text = request.responseText || "";
    pendingServerText += text.slice(responseCursor);
    responseCursor = text.length;
    const lines = pendingServerText.split("\n");
    pendingServerText = lines.pop() || "";
    if (flush && pendingServerText.trim()) {
      lines.push(pendingServerText);
      pendingServerText = "";
    }
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line);
        if (event.type === "started") {
          patchTrackedExtraction(jobId, {
            stage: event.stage === "uploading" ? "uploading" : "processing",
            message: event.message,
            autoSaveRequested: Boolean(event.autoSave),
          });
          showResult(ui.result, event.message || "Upload complete. Extraction is running on the server.");
        } else if (event.type === "progress") {
          patchTrackedExtraction(jobId, { message: event.message });
          showResult(ui.result, event.message);
        } else if (event.type === "ready" || event.type === "error") {
          finalEvent = event;
        }
      } catch {
        // Ignore an incomplete line until the server sends its newline.
      }
    }
  };
  request.open("POST", "/api/woollytools/extract");
  request.setRequestHeader("X-WoollyTools-Job-ID", jobId);
  request.setRequestHeader("X-WoollyTools-Auto-Save", autoSaveRequested ? "true" : "false");
  request.upload.addEventListener("progress", (event) => {
    if (event.lengthComputable) {
      const percent = Math.floor((event.loaded / event.total) * 100);
      showResult(ui.result, `Uploading to Replit… ${percent}%`);
    }
  });
  request.upload.addEventListener("load", () => {
    showResult(ui.result, "Upload complete. Replit is extracting nested archives and preparing the ZIP…");
  });
  request.addEventListener("progress", () => consumeServerEvents());
  request.addEventListener("load", () => {
    consumeServerEvents(true);
    if (request.status < 200 || request.status >= 300) {
      let response = {};
      try {
        response = JSON.parse(request.responseText || "{}");
      } catch {
        // Use the generic message if the server did not return JSON.
      }
      const bodyText = (request.responseText || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
      const details = response.error || bodyText || request.statusText || "No error details were returned.";
      const sizeHint = request.status === 413
        ? " The upload may exceed the app or preview request-size limit."
        : "";
      showResult(ui.result, `HTTP ${request.status}: ${details.slice(0, 400)}${sizeHint}`, "bad");
      progress(ui.progress, false);
      if ([401, 409, 429, 415].includes(request.status)) {
        clearTrackedExtraction(jobId);
      } else {
        scheduleTrackedExtractionPoll(jobId, 1000);
      }
      refreshExtractionButton(ui.target);
      return;
    }

    if (request.status === 202) {
      let accepted = {};
      try {
        accepted = JSON.parse(request.responseText || "{}");
      } catch {
        // The job ID was saved before upload; status polling can still recover it.
      }
      const tracked = {
        ...(readTrackedExtraction() || {}),
        ...accepted,
        jobId,
        target: ui.target,
        stage: "processing",
        message: accepted.message || "Upload complete. Extraction is continuing on the server…",
        autoSaveRequested,
      };
      saveTrackedExtraction(tracked);
      renderTrackedExtraction(tracked);
      scheduleTrackedExtractionPoll(jobId, 750);
      return;
    }

    if (finalEvent?.type === "error") {
      patchTrackedExtraction(jobId, {
        stage: "failed",
        message: finalEvent.message || "Extraction failed.",
      });
      showResult(ui.result, finalEvent.message || "Extraction failed.", "bad");
      progress(ui.progress, false);
      refreshExtractionButton(ui.target);
      return;
    }
    if (finalEvent?.type !== "ready") {
      showResult(ui.result, "The server ended without a completion message. Please retry.", "bad");
      progress(ui.progress, false);
      scheduleTrackedExtractionPoll(jobId, 1000);
      refreshExtractionButton(ui.target);
      return;
    }

    const result = finalEvent;
    const finalJob = {
      ...(readTrackedExtraction() || {}),
      jobId: result.jobId || jobId,
      target: ui.target,
      stage: "ready",
      message: result.message || "Extraction complete.",
      autoSaveRequested,
      saved: Boolean(result.autoSaved),
      saveFailed: Boolean(result.saveError),
      downloadAvailable: true,
      fileCount: result.fileCount,
      archiveCount: result.archiveCount,
      warningCount: result.warningCount,
      convertedAudio: result.convertedAudio,
      audioConversionFailures: result.audioConversionFailures,
      bfsarArchiveCount: result.bfsarArchiveCount,
    };
    const warningSummary = result.warningCount
      ? ` ${result.warningCount} warning(s) are listed in EXTRACTION_REPORT.txt inside the ZIP.`
      : "";
    finalJob.message =
      `${finalJob.message} Expanded ${result.archiveCount.toLocaleString()} archive(s) and found ${result.fileCount.toLocaleString()} files. ` +
      `${finalJob.saved ? "The ZIP was saved automatically." : "Downloading clears the temporary job."} ` +
      `It expires in ${result.expiresInMinutes} minutes.${warningSummary}`;
    saveTrackedExtraction(finalJob);
    renderTrackedExtraction(finalJob);
    if (finalJob.saved && privateLibraryUnlocked) void loadSavedFiles();
    progress(ui.progress, false);
    refreshExtractionButton(ui.target);
  });
  request.addEventListener("error", () => {
    patchTrackedExtraction(jobId, {
      stage: "processing",
      message: "Connection interrupted. Checking whether the server received the upload; do not restart it yet.",
    });
    showResult(ui.result, "Connection interrupted. Checking the server job status; do not upload again yet.");
    progress(ui.progress, true);
    scheduleTrackedExtractionPoll(jobId, 1000);
  });
  request.addEventListener("abort", () => {
    patchTrackedExtraction(jobId, {
      stage: "processing",
      message: "Connection ended. Checking whether the server received the upload; do not restart it yet.",
    });
    showResult(ui.result, "Connection ended. Checking the server job status; do not upload again yet.");
    progress(ui.progress, true);
    scheduleTrackedExtractionPoll(jobId, 1000);
  });
  request.send(form);
}

$("extractWiiuBtn").addEventListener("click", () => {
  const files = [...wiiuInput.files, ...wiiuFolderInput.files];
  const mode = wiiuFolderInput.files.length ? "folder" : "archive";
  void startServerExtraction(files, mode, "wiiu");
});
$("convertRpxBtn").addEventListener("click", () => {
  const file = rpxInput.files[0];
  if (file) void startServerExtraction([file], "archive", "rpx");
});

$("packBtn").addEventListener("click", async () => {
  const selected = [...folderInput.files];
  if (!selected.length || !engineReady) return;
  progress("packProgress", true);
  $("packBtn").disabled = true;
  showResult("packResult", "Reading files and building GFA archive…");
  try {
    const entries = [];
    for (const file of selected) {
      const name = file.webkitRelativePath
        ? file.webkitRelativePath.split("/").slice(1).join("/")
        : file.name;
      entries.push({ name: name || file.name, data: new Uint8Array(await file.arrayBuffer()) });
    }
    const bytes = pack_gfa(
      entries,
      $("version").value,
      $("compression").value,
      $("ywwOffset").checked
    );
    const blob = new Blob([bytes], { type: "application/octet-stream" });
    const folderName = selected[0].webkitRelativePath?.split("/")[0] || "archive";
    saveBlob(blob, `${folderName}.gfa`);
    showResult("packResult", `Success — built ${folderName}.gfa (${formatBytes(blob.size)}) from ${entries.length} files.`, "good");
  } catch (error) {
    console.error(error);
    showResult("packResult", error.message || String(error), "bad");
  } finally {
    progress("packProgress", false);
    $("packBtn").disabled = !folderInput.files.length;
  }
});

$("compression").addEventListener("change", () => {
  const compression = $("compression").value;
  if (compression === "lz10") {
    $("version").value = "3.1";
  }
});
