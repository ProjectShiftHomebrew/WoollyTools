import initWasm, { decode_bson, encode_bson, extract_gfa, pack_gfa } from "./pkg/woollytools_wasm.js";
import { decodeMapbin, encodeMapbin, summarizeMapbin } from "./mapbin.js";
import {
  addMapbinNode,
  duplicateMapbinNode,
  duplicateMapbinNodes,
  MapbinVisualEditor,
  removeMapbinNodes,
  updateMapbinNodeData,
  updateMapbinNodeName,
} from "./mapbin-visual-editor.js";
import {
  getMerinoEntryPage,
  getMerinoFilteredEntries,
  createMerinoFilteredZip,
} from "./merino-list.js";
import {
  addGfaEntries,
  replaceGfaEntries,
  createGfaEntryPaths,
  removeGfaEntries,
  removeGfaEntry,
  renameGfaEntry,
  renameGfaEntries,
} from "./merino-gfa-edits.js";
import { createMerinoHistory } from "./merino-history.js";
import {
  createMerinoImagePreviewBlob,
  getMerinoImagePreviewMime,
} from "./merino-image-preview.js";
import {
  getMerinoObjectDefinition,
  parseMerinoObjectCatalog,
  writeMerinoObjectParameter,
} from "./merino-object-catalog.js";
import { parseMerinoImageCatalog, resolveMerinoObjectImage } from "./merino-image-catalog.js";
import {
  decodeBsonBinaryBase64,
  listBsonBinaryValues,
  replaceBsonBinaryValue,
  rebuildBsonJson,
} from "./switch-toolbox-browser.js";
import "./merino-browser.css";

await initWasm();

const $ = (selector) => document.querySelector(selector);
const fileInput = $("#merinoFile");
const searchInput = $("#merinoSearch");
const exportFilteredZipButton = $("#merinoExportFilteredZip");
const deleteFilteredEntriesButton = $("#merinoDeleteFilteredEntries");
const renameFilteredEntriesButton = $("#merinoRenameFilteredEntries");
const renameSourcePrefix = $("#merinoRenameSourcePrefix");
const renameDestinationPrefix = $("#merinoRenameDestinationPrefix");
const fileList = $("#merinoFileList");
const status = $("#merinoStatus");
const selectedName = $("#merinoSelectedName");
const selectedPath = $("#merinoSelectedPath");
const formatBadge = $("#merinoFormat");
const mapbinPanel = $("#merinoMapbinEditor");
const bsonPanel = $("#merinoBsonEditor");
const readOnlyPanel = $("#merinoReadOnly");
const metadata = $("#merinoMetadata");
const mapbinCanvas = $("#merinoMapbinCanvas");
const mapbinNode = $("#merinoMapbinNode");
const mapbinName = $("#merinoMapbinName");
const mapbinX = $("#merinoMapbinX");
const mapbinY = $("#merinoMapbinY");
const mapbinZ = $("#merinoMapbinZ");
const mapbinInfo = $("#merinoMapbinInfo");
const mapbinNodeJson = $("#merinoNodeJson");
const objectCatalogFile = $("#merinoObjectCatalogFile");
const objectCatalogInfo = $("#merinoObjectCatalogInfo");
const downloadObjectDataButton = $("#merinoDownloadObjectData");
const objectParameterPanel = $("#merinoObjectParameterPanel");
const objectParameterHeading = $("#merinoObjectParameterHeading");
const objectParameterDescription = $("#merinoObjectParameterDescription");
const objectParameterFields = $("#merinoObjectParameterFields");
const bsonJson = $("#merinoBsonJson");
const bsonInfo = $("#merinoBsonInfo");
const bsonBinaryMode = $("#merinoBsonBinaryMode");
const bsonBinaryPreviews = $("#merinoBsonBinaryPreviews");
const encoder = { encode: (json, version, byteOrder) => encode_bson(json, version, byteOrder) };

const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
const FILES_PER_PAGE = 500;
let archive = null;
let selectedEntry = null;
let mapbinData = null;
let mapbinEditor = null;
let bsonHeader = null;
let objectCatalog = null;
let imageCatalog = null;
let objectImageRaw = "";
let cachedCatalogs = null;
const objectImageCache = new Map();
let activeKind = null;
let imagePreviewUrl = "";
let searchTerm = "";
let visibleEntryCount = FILES_PER_PAGE;
const history = createMerinoHistory(30);
const gfaEntryPath = $("#merinoGfaEntryPath");
const gfaAddPrefix = $("#merinoGfaAddPrefix");
const gfaAddFiles = $("#merinoGfaAddFiles");
const gfaAddFolder = $("#merinoGfaAddFolder");
const replaceExistingGfaPaths = $("#merinoReplaceExistingGfaPaths");
const addGfaFilesButton = $("#merinoAddGfaFiles");
const renameGfaEntryButton = $("#merinoRenameGfaEntry");
const deleteGfaEntryButton = $("#merinoDeleteGfaEntry");
const MERINO_OBJECT_DATA_URL = "https://raw.githubusercontent.com/Swiftshine/yww-objectdb/main/objectdata.json";
const MERINO_IMAGE_DATA_URL = "https://raw.githubusercontent.com/Swiftshine/yww-merino-image/main/imagedata.json";
const MERINO_IMAGE_BASE_URL = "https://raw.githubusercontent.com/Swiftshine/yww-merino-image/main/image";

function selectedGfaAddFiles() {
  return [...(gfaAddFiles.files || []), ...(gfaAddFolder.files || [])];
}

function formatBytes(value) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KiB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MiB`;
  return `${(value / 1024 ** 3).toFixed(2)} GiB`;
}

function setStatus(message, state = "neutral") {
  status.textContent = message;
  status.dataset.state = state;
}

function getMerinoCanvasImage(node) {
  if (!imageCatalog) return null;
  const resolved = resolveMerinoObjectImage(imageCatalog, node);
  if (!resolved) return null;
  let image = objectImageCache.get(resolved.displayImage);
  if (!image) {
    image = new Image();
    image.crossOrigin = "anonymous";
    objectImageCache.set(resolved.displayImage, image);
    image.onload = () => mapbinEditor?.render();
    image.onerror = () => {
      objectImageCache.delete(resolved.displayImage);
      objectCatalogInfo.textContent = `Could not load ${resolved.displayImage} from the Merino image repository. Marker shapes remain available.`;
    };
    image.src = `${MERINO_IMAGE_BASE_URL}/${encodeURIComponent(node.kind)}/${encodeURIComponent(resolved.displayImage)}`;
  }
  return { image, anchor: resolved.anchor, rotation: resolved.rotation };
}

function applyMerinoCatalogs(objectJson, imageJson, sourceLabel) {
  const parsedObjects = parseMerinoObjectCatalog(objectJson);
  const parsedImages = parseMerinoImageCatalog(imageJson);
  objectCatalog = parsedObjects.catalog;
  imageCatalog = parsedImages.catalog;
  objectImageRaw = typeof imageJson === "string" ? imageJson : JSON.stringify(imageJson);
  objectImageCache.clear();
  cachedCatalogs = {
    objectJson: typeof objectJson === "string" ? objectJson : JSON.stringify(objectJson),
    imageJson: objectImageRaw,
    sourceLabel,
  };
  if (mapbinEditor) mapbinEditor.setNodeImageResolver(getMerinoCanvasImage);
  objectCatalogInfo.textContent = `${sourceLabel} · ${parsedObjects.objectCount.toLocaleString()} objects, ${parsedObjects.parameterCount.toLocaleString()} settings, ${parsedImages.objectCount.toLocaleString()} sprites; images load only when used.`;
  return { parsedObjects, parsedImages };
}

function restoreMerinoCatalogs() {
  try {
    const cached = cachedCatalogs;
    if (!cached?.objectJson || !cached?.imageJson) return;
    applyMerinoCatalogs(cached.objectJson, cached.imageJson, cached.sourceLabel || "Saved Merino data");
  } catch (error) {
    objectCatalogInfo.textContent = `Saved Merino data could not be loaded: ${error.message || String(error)}`;
  }
}

async function downloadLatestMerinoCatalogs() {
  downloadObjectDataButton.disabled = true;
  objectCatalogInfo.textContent = "Fetching the latest object settings and sprite index from the Merino source repositories…";
  try {
    const responses = await Promise.all([
      fetch(MERINO_OBJECT_DATA_URL, { cache: "no-store" }),
      fetch(MERINO_IMAGE_DATA_URL, { cache: "no-store" }),
    ]);
    for (const response of responses) {
      if (!response.ok) throw new Error(`Merino data request failed with HTTP ${response.status}.`);
    }
    const [objectJson, imageJson] = await Promise.all(responses.map((response) => response.text()));
    const { parsedObjects, parsedImages } = applyMerinoCatalogs(
      objectJson,
      imageJson,
      "Latest data from the Merino public repositories",
    );
    setStatus(`Loaded ${parsedObjects.objectCount.toLocaleString()} object definitions and ${parsedImages.objectCount.toLocaleString()} sprite definitions.`, "success");
  } catch (error) {
    objectCatalogInfo.textContent = `Could not fetch latest Merino data: ${error.message || String(error)} Upload objectdata.json manually or retry when online.`;
    setStatus(`Merino data download failed: ${error.message || String(error)}`, "error");
  } finally {
    downloadObjectDataButton.disabled = false;
  }
}

function clearMerinoImagePreview() {
  if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
  imagePreviewUrl = "";
  const image = $("#merinoPreviewImage");
  image.removeAttribute("src");
  image.hidden = true;
  $("#merinoImagePreview").hidden = true;
  $("#merinoImagePreviewStatus").textContent = "";
}

function renderMerinoImagePreview(entry) {
  clearMerinoImagePreview();
  if (!getMerinoImagePreviewMime(entry.name)) return false;
  const panel = $("#merinoImagePreview");
  const image = $("#merinoPreviewImage");
  const message = $("#merinoImagePreviewStatus");
  panel.hidden = false;
  try {
    const blob = createMerinoImagePreviewBlob(entry.name, entry.data);
    const url = URL.createObjectURL(blob);
    imagePreviewUrl = url;
    image.onload = () => {
      if (imagePreviewUrl !== url) return;
      image.hidden = false;
      message.textContent = `Previewed locally · ${formatBytes(entry.data.length)}. The source entry is unchanged.`;
    };
    image.onerror = () => {
      if (imagePreviewUrl !== url) return;
      image.hidden = true;
      message.textContent = "The browser could not decode this file as an image.";
    };
    image.src = url;
    message.textContent = "Loading image preview from this device…";
  } catch (error) {
    message.textContent = `Preview unavailable: ${error.message || String(error)}`;
  }
  return true;
}

function captureProject() {
  return {
    kind: archive?.kind || "",
    name: archive?.name || "",
    selectedName: selectedEntry?.name || "",
    entries: archive?.entries.map((entry) => ({ name: entry.name, data: entry.data })) || [],
  };
}

function updateHistoryControls() {
  $("#merinoUndo").disabled = !archive || !history.canUndo;
  $("#merinoRedo").disabled = !archive || !history.canRedo;
}

function resetProjectHistory() {
  history.reset(captureProject());
  updateHistoryControls();
}

function sameBytes(left, right) {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  return left.every((byte, index) => byte === right[index]);
}

function recordProjectHistory() {
  const snapshot = captureProject();
  const current = history.moveTo(history.index);
  if (current && current.kind === snapshot.kind && current.name === snapshot.name &&
      current.entries.length === snapshot.entries.length &&
      current.entries.every((entry, index) => entry.name === snapshot.entries[index].name &&
        entry.data === snapshot.entries[index].data)) return;
  history.push(snapshot);
  updateHistoryControls();
}

function safeName(name) {
  return name.replace(/[\\/:*?"<>|]+/g, "_");
}

function download(name, bytes, type = "application/octet-stream") {
  const blob = new Blob([bytes], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = safeName(name);
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function isBson(name) {
  return /\.(bson|mappath|mapscene)$/i.test(name);
}

function getBsonHeader(bytes) {
  if (bytes.length < 16 || new TextDecoder().decode(bytes.subarray(0, 4)) !== "BSON") {
    throw new Error("This is not a valid Good-Feel BSON file.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bigVersion = view.getUint32(4, false);
  const littleVersion = view.getUint32(4, true);
  const byteOrder = bigVersion === 2 || bigVersion === 3 ? "big-endian" : "little-endian";
  const version = byteOrder === "big-endian" ? bigVersion : littleVersion;
  if (version !== 2 && version !== 3) throw new Error(`BSON version ${version} is not supported.`);
  return { version, byteOrder };
}

function renderList() {
  fileList.replaceChildren();
  const filteredEntries = archive?.kind === "GFA" ? getMerinoFilteredEntries(archive.entries, searchTerm) : [];
  exportFilteredZipButton.disabled = archive?.kind !== "GFA" || filteredEntries.length === 0;
  deleteFilteredEntriesButton.disabled = archive?.kind !== "GFA" || !searchTerm || filteredEntries.length === 0;
  deleteFilteredEntriesButton.textContent = `Delete filtered files (${filteredEntries.length.toLocaleString()})`;
  const showGfaPathActions = archive?.kind === "GFA";
  renameSourcePrefix.closest("label").hidden = !showGfaPathActions;
  renameDestinationPrefix.closest("label").hidden = !showGfaPathActions;
  renameFilteredEntriesButton.hidden = !showGfaPathActions;
  renameFilteredEntriesButton.disabled = archive?.kind !== "GFA" || !searchTerm || filteredEntries.length === 0;
  renameFilteredEntriesButton.textContent = `Rename filtered paths (${filteredEntries.length.toLocaleString()})`;
  if (!archive?.entries.length) {
    const empty = document.createElement("p");
    empty.className = "merino-empty";
    empty.textContent = archive ? "This GFA contains no files." : "Open a .gfa archive to list its files.";
    fileList.append(empty);
    return;
  }
  const page = getMerinoEntryPage(archive.entries, searchTerm, 0, visibleEntryCount);
  for (const entry of page.visible) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "treeitem");
    button.setAttribute("aria-selected", String(entry === selectedEntry));
    button.textContent = entry.name;
    button.addEventListener("click", () => selectEntry(entry));
    fileList.append(button);
  }
  if (!page.total) {
    const empty = document.createElement("p");
    empty.className = "merino-empty";
    empty.textContent = "No archive paths match this filter.";
    fileList.append(empty);
    return;
  }
  const footer = document.createElement("div");
  footer.className = "merino-list-footer";
  const count = document.createElement("span");
  count.textContent = `Showing ${page.visible.length.toLocaleString()} of ${page.total.toLocaleString()} files`;
  footer.append(count);
  if (page.hasMore) {
    const more = document.createElement("button");
    more.type = "button";
    more.textContent = `Load next ${FILES_PER_PAGE.toLocaleString()}`;
    more.addEventListener("click", () => {
      visibleEntryCount = Math.min(page.total, visibleEntryCount + FILES_PER_PAGE);
      renderList();
    });
    footer.append(more);
  }
  fileList.append(footer);
}

function renderMapbinObjectParameters(node, selectedNodes = node ? [node] : []) {
  objectParameterFields.replaceChildren();
  objectParameterPanel.hidden = !node || selectedNodes.length !== 1;
  if (!node || selectedNodes.length !== 1) return;
  if (!objectCatalog) {
    objectParameterPanel.hidden = false;
    objectParameterHeading.textContent = "Object settings";
    objectParameterDescription.textContent = "Load Merino objectdata.json above to display named parameter controls.";
    return;
  }
  const definition = getMerinoObjectDefinition(objectCatalog, node);
  if (!definition) {
    objectParameterPanel.hidden = false;
    objectParameterHeading.textContent = "No catalog definition";
    objectParameterDescription.textContent = `No objectdata.json entry matches ${node.kind} · ${node.name}. Raw node data remains available below.`;
    return;
  }
  objectParameterPanel.hidden = false;
  objectParameterHeading.textContent = definition.displayName;
  objectParameterDescription.textContent = [definition.description, definition.note].filter(Boolean).join(" ");
  const params = node.sourceData?.params;
  for (const [name, parameter] of Object.entries(definition.parameters)) {
    const dataField = parameter.dataType === "float" ? "floatValues"
      : parameter.dataType === "string" ? "stringValues"
        : "intValues";
    const slotAvailable = Array.isArray(params?.[dataField]) && parameter.slot < params[dataField].length;
    const label = document.createElement("label");
    label.className = "merino-parameter-field";
    label.textContent = name;
    let input;
    if (parameter.dataType === "dropdown_int" && slotAvailable) {
      input = document.createElement("select");
      const current = params[dataField][parameter.slot];
      if (!parameter.values.some((option) => option.value === current)) {
        const currentOption = document.createElement("option");
        currentOption.value = String(current);
        currentOption.textContent = `Current value: ${current}`;
        input.append(currentOption);
      }
      for (const option of parameter.values) {
        const element = document.createElement("option");
        element.value = String(option.value);
        element.textContent = `${option.label} (${option.value})`;
        input.append(element);
      }
      input.value = String(current);
    } else {
      input = document.createElement("input");
      if (parameter.dataType === "bool") {
        input.type = "checkbox";
        input.checked = Number(params?.[dataField]?.[parameter.slot]) !== 0;
      } else if (parameter.dataType === "string") {
        input.type = "text";
        input.value = String(params?.[dataField]?.[parameter.slot] ?? "");
      } else {
        input.type = "number";
        input.step = parameter.dataType === "float" ? "any" : "1";
        input.value = String(params?.[dataField]?.[parameter.slot] ?? "");
      }
    }
    input.disabled = !slotAvailable;
    label.append(input);
    const notes = [parameter.description, parameter.note, ...parameter.notes].filter(Boolean);
    if (!slotAvailable) notes.unshift(`This object does not have parameter slot ${parameter.slot}.`);
    if (notes.length) {
      const help = document.createElement("small");
      help.textContent = notes.join(" ");
      label.append(help);
    }
    if (slotAvailable) {
      input.addEventListener("change", () => {
        const previous = params[dataField][parameter.slot];
        const value = parameter.dataType === "bool" ? input.checked : input.value;
        try {
          writeMerinoObjectParameter(node.sourceData, parameter, value);
          commitMapbin();
          mapbinNodeJson.value = JSON.stringify(node.sourceData, null, 2);
          setStatus(`Updated ${name} on ${definition.displayName}. Save or rebuild the MAPBIN to keep it.`, "success");
        } catch (error) {
          params[dataField][parameter.slot] = previous;
          if (parameter.dataType === "bool") input.checked = Boolean(previous);
          else input.value = String(previous);
          setStatus(`Could not update ${name}: ${error.message || String(error)}`, "error");
        }
      });
    }
    objectParameterFields.append(label);
  }
  if (!Object.keys(definition.parameters).length) {
    objectParameterDescription.textContent = [definition.description, definition.note, "This catalog entry has no named settings."]
      .filter(Boolean).join(" ");
  }
}

function updateMapbinCoordinates(node, selectedNodes = node ? [node] : []) {
  const groupSelected = selectedNodes.length > 1;
  const editable = Boolean(node && !groupSelected);
  const editableName = Boolean(editable && [2, 3, 4, 5, 6, 7, 8].includes(node.nodeType) &&
    typeof node.sourceData.name === "string");
  $("#merinoApplyPosition").disabled = !editable;
  $("#merinoApplyNodeName").disabled = !editableName;
  $("#merinoRebuildMapbin").disabled = !mapbinData;
  $("#merinoAddMapbinNode").disabled = !mapbinData;
  const deletable = selectedNodes.length > 0 && selectedNodes.every((selected) =>
    /\/point \d+$/.test(selected.key) || /\[\d+\]$/.test(selected.key));
  const duplicable = selectedNodes.length === 1 || (selectedNodes.length > 1 && selectedNodes.every((selected) =>
    !/\/point \d+$/.test(selected.key) && /\[\d+\]$/.test(selected.key)));
  $("#merinoDeleteMapbinNode").disabled = !deletable;
  $("#merinoDeleteMapbinNode").textContent = groupSelected
    ? `Delete selected (${selectedNodes.length})`
    : "Delete selected node";
  $("#merinoDuplicateMapbinNode").disabled = !duplicable;
  $("#merinoDuplicateMapbinNode").textContent = groupSelected
    ? `Duplicate selected (${selectedNodes.length})`
    : "Duplicate selected node";
  $("#merinoDuplicateMapbinNode").disabled = !editable;
  $("#merinoApplyNodeData").disabled = !editable;
  mapbinName.disabled = !editableName;
  mapbinX.disabled = mapbinY.disabled = mapbinZ.disabled = !editable;
  $("#merinoMapbinSelectionInfo").textContent = groupSelected
    ? `${selectedNodes.length} nodes selected. Shift/Ctrl-click toggles selection; drag any selected marker to move them together.`
    : node
      ? `${node.kind} · ${node.name}. Shift/Ctrl-click another marker to move a group.`
      : "Click a marker to select it; Shift/Ctrl-click to select several.";
  mapbinNodeJson.value = node ? JSON.stringify(node.sourceData, null, 2) : "";
  renderMapbinObjectParameters(node, selectedNodes);
  if (!node) {
    mapbinName.value = "";
    mapbinX.value = "";
    mapbinY.value = "";
    mapbinZ.value = "";
    return;
  }
  mapbinNode.value = node.key;
  mapbinName.value = editableName ? node.sourceData.name : "";
  mapbinName.disabled = !editableName;
  mapbinX.value = String(node.point.x);
  mapbinY.value = String(node.point.y);
  mapbinZ.value = String(node.point.z);
}

function renderMapbin() {
  const entry = selectedEntry;
  const isMapbin = Boolean(entry && entry.name.toLowerCase().endsWith(".mapbin"));
  mapbinPanel.hidden = !isMapbin;
  if (!isMapbin) {
    mapbinData = null;
    mapbinNode.replaceChildren();
    mapbinNodeJson.value = "";
    updateMapbinCoordinates(null);
    return;
  }
  try {
    const parsed = decodeMapbin(entry.data);
    mapbinData = parsed.data;
    mapbinEditor ||= new MapbinVisualEditor(mapbinCanvas, {
      getNodeImage: getMerinoCanvasImage,
      onSelect: updateMapbinCoordinates,
      onChange: (_editedData, _editedNode, selectedNodes) => {
        try {
          commitMapbin();
        } catch (error) {
          setStatus(`Could not rebuild MAPBIN: ${error.message || String(error)}`, "error");
          return;
        }
        const movedCount = selectedNodes?.length || 1;
        mapbinInfo.textContent = `${movedCount} MAPBIN placement${movedCount === 1 ? "" : "s"} moved. Rebuild the archive or save the GFA copy to keep the change.`;
        setStatus(`Level placement group updated (${movedCount} node${movedCount === 1 ? "" : "s"}).`, "success");
      },
    });
    mapbinEditor.setNodeImageResolver(getMerinoCanvasImage);
    const nodes = mapbinEditor.setData(mapbinData);
    mapbinNode.replaceChildren();
    for (const node of nodes) {
      const option = document.createElement("option");
      option.value = node.key;
      option.textContent = node.label;
      mapbinNode.append(option);
    }
    updateMapbinCoordinates(mapbinEditor.getSelected(), mapbinEditor.getSelectedNodes());
    updateMapbinCoordinates(mapbinEditor.getSelected(), mapbinEditor.getSelectedNodes());
    $("#merinoAddMapbinNode").disabled = false;
    $("#merinoRebuildMapbin").disabled = false;
    const summary = summarizeMapbin(mapbinData);
    mapbinInfo.textContent = nodes.length
      ? `${nodes.length.toLocaleString()} positioned nodes · ${JSON.stringify(summary)}`
      : `No positioned nodes found · ${JSON.stringify(summary)}`;
  } catch (error) {
    mapbinData = null;
    updateMapbinCoordinates(null);
    $("#merinoAddMapbinNode").disabled = true;
    $("#merinoDeleteMapbinNode").disabled = true;
    $("#merinoRebuildMapbin").disabled = true;
    mapbinInfo.textContent = `Could not open MAPBIN: ${error.message || String(error)}`;
  }
}

function renderBson() {
  const entry = selectedEntry;
  const isBsonFile = Boolean(entry && isBson(entry.name));
  bsonPanel.hidden = !isBsonFile;
  if (!isBsonFile) {
    bsonHeader = null;
    bsonJson.value = "";
    bsonBinaryPreviews.replaceChildren();
    return;
  }
  try {
    bsonHeader = getBsonHeader(entry.data);
    bsonJson.value = decode_bson(entry.data, true);
    renderBsonBinaryPreviews();
    bsonInfo.textContent = `Good-Feel BSON v${bsonHeader.version} · ${bsonHeader.byteOrder}. Editing a selected archive entry updates the in-memory GFA copy only.`;
    setStatus(`Loaded ${entry.name} as Good-Feel BSON.`, "success");
  } catch (error) {
    bsonHeader = null;
    bsonBinaryPreviews.replaceChildren();
    bsonInfo.textContent = `Could not open BSON: ${error.message || String(error)}`;
  }
}

function renderBsonBinaryPreviews() {
  bsonBinaryPreviews.replaceChildren();
  let values;
  try {
    values = listBsonBinaryValues(bsonJson.value);
  } catch (error) {
    const message = document.createElement("small");
    message.textContent = `Binary previews unavailable until the JSON is valid: ${error.message || String(error)}`;
    bsonBinaryPreviews.append(message);
    return;
  }
  if (!values.length) {
    const message = document.createElement("small");
    message.textContent = "No tagged BSON binary values in the current JSON.";
    bsonBinaryPreviews.append(message);
    return;
  }
  for (const [index, value] of values.entries()) {
    const card = document.createElement("section");
    card.className = "merino-bson-binary-card";
    const heading = document.createElement("strong");
    heading.textContent = value.path;
    const detail = document.createElement("small");
    const preview = document.createElement("pre");
    const downloadButton = document.createElement("button");
    const replaceButton = document.createElement("button");
    const replaceInput = document.createElement("input");
    downloadButton.type = "button";
    downloadButton.textContent = "Download exact bytes";
    downloadButton.disabled = !value.valid;
    replaceButton.type = "button";
    replaceButton.textContent = "Replace from file";
    replaceButton.disabled = !value.valid;
    replaceButton.setAttribute("aria-label", `Replace ${value.path} from file`);
    replaceInput.type = "file";
    replaceInput.hidden = true;
    replaceInput.tabIndex = -1;
    const sourceEntry = selectedEntry;
    if (!value.valid) {
      detail.textContent = "Invalid binary tag or Base64 encoding. Download is disabled.";
      preview.textContent = "No bytes were decoded.";
    } else {
      detail.textContent = value.byteLength === 0
        ? "Empty binary value · 0 bytes."
        : `${value.byteLength.toLocaleString()} bytes.`;
      if (value.byteLength === 0) {
        preview.textContent = "Empty binary value.";
      } else {
        const bytes = decodeBsonBinaryBase64(value.base64, 2048);
        const truncated = bytes.length < value.byteLength;
        if (bsonBinaryMode.value === "text") {
          try {
            preview.textContent = new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: truncated }) +
              (truncated ? "\n… preview truncated; download the full value" : "");
          } catch {
            preview.textContent = "This payload is not valid UTF-8 text. Switch to hexadecimal preview.";
          }
        } else {
          const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(" ");
          preview.textContent = hex + (truncated ? "\n… preview truncated; download the full value" : "");
        }
      }
    }
    downloadButton.addEventListener("click", () => {
      if (!selectedEntry || !value.valid) return;
      const bytes = decodeBsonBinaryBase64(value.base64);
      download(`${selectedEntry.name.split("/").pop()}.binary-${index + 1}.bin`, bytes);
      setStatus(`Downloaded ${value.path} as ${bytes.length.toLocaleString()} exact bytes.`, "success");
    });
    replaceButton.addEventListener("click", () => replaceInput.click());
    replaceInput.addEventListener("change", async () => {
      const file = replaceInput.files?.[0];
      if (!file) return;
      try {
        const replacement = new Uint8Array(await file.arrayBuffer());
        if (selectedEntry !== sourceEntry || activeKind !== "bson") {
          throw new Error("The selected BSON file changed before the replacement finished loading.");
        }
        bsonJson.value = replaceBsonBinaryValue(bsonJson.value, value.pathParts, replacement);
        renderBsonBinaryPreviews();
        setStatus(`Replaced ${value.path} with ${file.name} (${replacement.length.toLocaleString()} bytes).`, "success");
      } catch (error) {
        setStatus(`Could not replace ${value.path}: ${error.message || String(error)}`, "error");
      } finally {
        replaceInput.value = "";
      }
    });
    card.append(heading, detail, preview, replaceButton, replaceInput, downloadButton);
    bsonBinaryPreviews.append(card);
  }
}

function selectEntry(entry) {
  if (selectedEntry && selectedEntry !== entry) {
    try {
      if (activeKind === "mapbin") commitMapbin();
      if (activeKind === "bson") commitBson();
    } catch (error) {
      setStatus(`Resolve the current editor before switching files: ${error.message || String(error)}`, "error");
      return;
    }
  }
  clearMerinoImagePreview();
  selectedEntry = entry;
  gfaEntryPath.value = entry.name;
  gfaEntryPath.disabled = archive?.kind !== "GFA";
  renameGfaEntryButton.disabled = archive?.kind !== "GFA";
  deleteGfaEntryButton.disabled = archive?.kind !== "GFA";
  addGfaFilesButton.disabled = archive?.kind !== "GFA" || !selectedGfaAddFiles().length;
  $("#merinoDownloadFile").disabled = false;
  selectedName.textContent = entry.name.split("/").pop();
  selectedPath.textContent = `${entry.name} · ${formatBytes(entry.data.length)}`;
  formatBadge.textContent = entry.name.toLowerCase().endsWith(".mapbin")
    ? "MAPBIN LEVEL"
    : isBson(entry.name)
      ? "GOOD-FEEL BSON"
      : "ARCHIVE FILE";
  metadata.textContent = JSON.stringify({
    path: entry.name,
    bytes: entry.data.length,
    formattedSize: formatBytes(entry.data.length),
    archive: archive?.kind || "individual file",
  }, null, 2);
  mapbinPanel.hidden = true;
  bsonPanel.hidden = true;
  readOnlyPanel.hidden = true;
  if (entry.name.toLowerCase().endsWith(".mapbin")) {
    renderMapbin();
    activeKind = "mapbin";
  } else if (isBson(entry.name)) {
    renderBson();
    activeKind = "bson";
  } else {
    activeKind = null;
    readOnlyPanel.hidden = false;
    const imagePreviewAvailable = renderMerinoImagePreview(entry);
    setStatus(imagePreviewAvailable
      ? "Opening this local raster image. The source archive entry stays unchanged."
      : "This file is preserved in the archive; no dedicated Merino editor is available for its format.");
  }
  renderList();
}

function commitActiveEditor() {
  if (activeKind === "mapbin") commitMapbin();
  if (activeKind === "bson") commitBson();
}

function clearSelectedEntry() {
  clearMerinoImagePreview();
  selectedEntry = null;
  activeKind = null;
  mapbinData = null;
  bsonHeader = null;
  $("#merinoDownloadFile").disabled = true;
  selectedName.textContent = "No file selected";
  selectedPath.textContent = archive ? `${archive.entries.length.toLocaleString()} files in ${archive.name}` : "No file selected.";
  formatBadge.textContent = "GOOD-FEEL ARCHIVE";
  mapbinPanel.hidden = true;
  bsonPanel.hidden = true;
  readOnlyPanel.hidden = false;
  metadata.textContent = "";
  gfaEntryPath.value = "";
  gfaEntryPath.disabled = true;
  renameGfaEntryButton.disabled = true;
  deleteGfaEntryButton.disabled = true;
}

function commitMapbin({ downloadFile = false } = {}) {
  if (!selectedEntry || !mapbinData || activeKind !== "mapbin") return;
  const bytes = encodeMapbin(mapbinData);
  if (!sameBytes(selectedEntry.data, bytes)) {
    selectedEntry.data = bytes;
    recordProjectHistory();
  }
  selectedPath.textContent = `${selectedEntry.name} · ${formatBytes(bytes.length)}`;
  if (downloadFile) {
    download(`${selectedEntry.name.replace(/\.mapbin$/i, "")}.edited.mapbin`, bytes);
  }
  setStatus("Rebuilt MAPBIN. The edited bytes are ready in this in-memory project.", "success");
}

function commitBson({ downloadFile = false } = {}) {
  if (!selectedEntry || !bsonHeader || activeKind !== "bson") return;
  const result = rebuildBsonJson(bsonJson.value, bsonHeader, encoder);
  if (!sameBytes(selectedEntry.data, result.bytes)) {
    selectedEntry.data = result.bytes;
    recordProjectHistory();
  }
  if (downloadFile) {
    const ext = selectedEntry.name.match(/\.[^.]+$/)?.[0] || ".bson";
    download(`${selectedEntry.name.replace(/\.[^.]+$/, "")}.edited${ext}`, result.bytes);
  }
  setStatus("Validated and rebuilt BSON. The edited bytes are ready in this in-memory project.", "success");
}

async function openFile(file) {
  if (!file) return;
  if (file.size > MAX_ARCHIVE_BYTES) {
    setStatus(`Files are limited to ${formatBytes(MAX_ARCHIVE_BYTES)} in this browser editor.`, "error");
    return;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = file.name;
  const extension = name.match(/\.[^.]+$/)?.[0]?.toLowerCase() || "";
  if (extension === ".gfa") {
    setStatus(`Reading ${name} locally…`);
    const extracted = Array.from(extract_gfa(bytes), (entry) => ({
      name: String(entry.name),
      data: new Uint8Array(entry.data),
    }));
    archive = { kind: "GFA", name, entries: extracted };
    $("#merinoSearch").disabled = false;
    $("#merinoSaveArchive").disabled = !extracted.length;
    $("#merinoArchiveOptions").hidden = false;
    searchInput.value = "";
    searchTerm = "";
    visibleEntryCount = FILES_PER_PAGE;
    selectedEntry = null;
    activeKind = null;
    mapbinData = null;
    bsonHeader = null;
    gfaEntryPath.value = "";
    gfaEntryPath.disabled = true;
    renameGfaEntryButton.disabled = true;
    deleteGfaEntryButton.disabled = true;
    gfaAddFiles.value = "";
    gfaAddFolder.value = "";
    replaceExistingGfaPaths.checked = false;
    addGfaFilesButton.disabled = true;
    resetProjectHistory();
    selectedName.textContent = "No file selected";
    selectedPath.textContent = `${extracted.length.toLocaleString()} files · ${formatBytes(bytes.length)}`;
    formatBadge.textContent = "GOOD-FEEL ARCHIVE";
    mapbinPanel.hidden = true;
    bsonPanel.hidden = true;
    readOnlyPanel.hidden = false;
    metadata.textContent = JSON.stringify({
      archive: name,
      entryCount: extracted.length,
      sourceBytes: bytes.length,
      rebuiltAs: "GFA v3.1 · BPE · default offset",
    }, null, 2);
    renderList();
    setStatus(`Opened ${extracted.length.toLocaleString()} GFA files locally.`, "success");
    return;
  }
  if (!extension.match(/^\.(mapbin|bson|mappath|mapscene)$/)) {
    setStatus("Open a GFA archive, MAPBIN, or Good-Feel BSON file.", "error");
    return;
  }
  selectedEntry = null;
  mapbinData = null;
  bsonHeader = null;
  activeKind = null;
  archive = { kind: "single", name, entries: [{ name, data: bytes }] };
  $("#merinoSearch").disabled = true;
  $("#merinoSaveArchive").disabled = true;
  $("#merinoArchiveOptions").hidden = true;
  fileList.replaceChildren();
  selectedEntry = archive.entries[0];
  selectEntry(selectedEntry);
  resetProjectHistory();
}

fileInput.addEventListener("change", () => {
  void openFile(fileInput.files?.[0]).catch((error) => {
    setStatus(`Could not open file: ${error.message || String(error)}`, "error");
  });
});

searchInput.addEventListener("input", () => {
  searchTerm = searchInput.value.trim().toLowerCase();
  visibleEntryCount = FILES_PER_PAGE;
  renderList();
});

exportFilteredZipButton.addEventListener("click", async () => {
  if (archive?.kind !== "GFA") return;
  try {
    if (activeKind === "mapbin") commitMapbin();
    if (activeKind === "bson") commitBson();
    const entries = getMerinoFilteredEntries(archive.entries, searchTerm);
    if (!entries.length) throw new Error("No GFA files match the current filter.");
    exportFilteredZipButton.disabled = true;
    setStatus(`Packaging ${entries.length.toLocaleString()} filtered GFA files…`);
    const bytes = await createMerinoFilteredZip(archive.entries, searchTerm);
    download(`${archive.name.replace(/\.gfa$/i, "")}.filtered.zip`, bytes, "application/zip");
    setStatus(`Downloaded ${entries.length.toLocaleString()} filtered GFA files as a ZIP.`, "success");
  } catch (error) {
    setStatus(`Could not export filtered GFA files: ${error.message || String(error)}`, "error");
  } finally {
    exportFilteredZipButton.disabled = archive?.kind !== "GFA" ||
      getMerinoFilteredEntries(archive.entries, searchTerm).length === 0;
  }
});

deleteFilteredEntriesButton.addEventListener("click", () => {
  if (archive?.kind !== "GFA" || !searchTerm) return;
  const targets = getMerinoFilteredEntries(archive.entries, searchTerm);
  if (!targets.length) return;
  const confirmed = window.confirm(
    `Remove ${targets.length.toLocaleString()} GFA entries matching “${searchTerm}”? You can undo this edit.`,
  );
  if (!confirmed) return;
  try {
    commitActiveEditor();
    const removed = removeGfaEntries(archive.entries, targets);
    const selectionWasRemoved = selectedEntry && removed.includes(selectedEntry);
    recordProjectHistory();
    if (selectionWasRemoved) {
      selectedEntry = null;
      activeKind = null;
      mapbinData = null;
      bsonHeader = null;
      const nextEntry = archive.entries[0] || null;
      if (nextEntry) selectEntry(nextEntry);
      else clearSelectedEntry();
    }
    $("#merinoSaveArchive").disabled = archive.entries.length === 0;
    renderList();
    setStatus(`Removed ${removed.length.toLocaleString()} filtered GFA entries. Use Undo to restore them.`, "success");
  } catch (error) {
    setStatus(`Could not remove filtered GFA entries: ${error.message || String(error)}`, "error");
  }
});

renameFilteredEntriesButton.addEventListener("click", () => {
  if (archive?.kind !== "GFA" || !searchTerm) return;
  const targets = getMerinoFilteredEntries(archive.entries, searchTerm);
  if (!targets.length) return;
  const source = renameSourcePrefix.value.trim();
  const destination = renameDestinationPrefix.value.trim();
  if (!source) {
    setStatus("Enter the existing path prefix to rename.", "error");
    return;
  }
  const targetLabel = destination || "the archive root";
  if (!window.confirm(
    `Rename ${targets.length.toLocaleString()} filtered entries under “${source}” to “${targetLabel}”? You can undo this edit.`,
  )) return;
  try {
    commitActiveEditor();
    renameGfaEntries(archive.entries, targets, source, destination);
    recordProjectHistory();
    renderList();
    if (selectedEntry) selectEntry(selectedEntry);
    setStatus(`Renamed ${targets.length.toLocaleString()} filtered GFA paths. Use Undo to restore their previous names.`, "success");
  } catch (error) {
    setStatus(`Could not rename filtered GFA paths: ${error.message || String(error)}`, "error");
  }
});

$("#merinoDownloadFile").addEventListener("click", () => {
  if (!selectedEntry) return;
  try {
    if (activeKind === "mapbin") commitMapbin();
    if (activeKind === "bson") commitBson();
    download(selectedEntry.name.split("/").pop(), selectedEntry.data);
    setStatus(`Downloaded ${selectedEntry.name.split("/").pop()}.`, "success");
  } catch (error) {
    setStatus(`Could not rebuild selected file: ${error.message || String(error)}`, "error");
  }
});

$("#merinoSaveArchive").addEventListener("click", () => {
  if (archive?.kind !== "GFA") return;
  try {
    if (activeKind === "mapbin") commitMapbin();
    if (activeKind === "bson") commitBson();
    const files = [...archive.entries]
      .sort((left, right) => left.name.toLowerCase().localeCompare(right.name.toLowerCase()))
      .map(({ name, data }) => ({ name, data }));
    const rebuilt = pack_gfa(files, "3.1", "bpe", false);
    download(`${archive.name.replace(/\.gfa$/i, "")}.edited.gfa`, rebuilt);
    setStatus(`Rebuilt ${files.length.toLocaleString()} files as a new GFA v3.1 archive.`, "success");
  } catch (error) {
    setStatus(`Could not rebuild GFA: ${error.message || String(error)}`, "error");
  }
});

objectCatalogFile.addEventListener("change", async () => {
  const file = objectCatalogFile.files?.[0];
  if (!file) return;
  if (file.size > 16 * 1024 * 1024) {
    objectCatalogInfo.textContent = "Object catalogs are limited to 16 MiB.";
    setStatus("Could not load object catalog: file exceeds the 16 MiB limit.", "error");
    objectCatalogFile.value = "";
    return;
  }
  try {
    const loaded = parseMerinoObjectCatalog(await file.text());
    objectCatalog = loaded.catalog;
    objectCatalogInfo.textContent = `${file.name} · ${loaded.objectCount.toLocaleString()} objects and ${loaded.parameterCount.toLocaleString()} named settings loaded locally.${imageCatalog ? " Merino sprites remain enabled." : " Fetch the latest object and image data for sprite previews."}`;
    updateMapbinCoordinates(mapbinEditor?.getSelected(), mapbinEditor?.getSelectedNodes() || []);
    setStatus(`Loaded ${loaded.objectCount.toLocaleString()} object definitions from ${file.name}.`, "success");
  } catch (error) {
    objectCatalogInfo.textContent = error.message || String(error);
    setStatus(`Could not load object catalog: ${error.message || String(error)}`, "error");
  }
});
downloadObjectDataButton.addEventListener("click", downloadLatestMerinoCatalogs);

$("#merinoMapbinNode").addEventListener("change", () => mapbinEditor?.select(mapbinNode.value));
$("#merinoApplyNodeName").addEventListener("click", () => {
  const selectedNode = mapbinEditor?.getSelected();
  if (!selectedNode || !mapbinData || activeKind !== "mapbin") return;
  try {
    const key = selectedNode.key;
    updateMapbinNodeName(mapbinData, key, mapbinName.value);
    const nodes = mapbinEditor.setData(mapbinData);
    mapbinNode.replaceChildren();
    for (const node of nodes) {
      const option = document.createElement("option");
      option.value = node.key;
      option.textContent = node.label;
      mapbinNode.append(option);
    }
    mapbinEditor.select(key);
    commitMapbin();
    mapbinInfo.textContent = "Node name updated. Rebuild MAPBIN or save the GFA copy to keep the edit.";
    setStatus("Updated the MAPBIN node name; unresolved name references remain read-only.", "success");
  } catch (error) {
    setStatus(`Could not update MAPBIN node name: ${error.message || String(error)}`, "error");
  }
});
$("#merinoAddMapbinNode").addEventListener("click", () => {
  if (!mapbinData || !mapbinEditor || activeKind !== "mapbin") return;
  try {
    const { key } = addMapbinNode(
      mapbinData,
      $("#merinoMapbinNewType").value,
      mapbinX.value === "" ? 0 : Number(mapbinX.value),
      mapbinY.value === "" ? 0 : Number(mapbinY.value),
      $("#merinoMapbinNewName").value,
    );
    const nodes = mapbinEditor.setData(mapbinData);
    mapbinNode.replaceChildren();
    for (const node of nodes) {
      const option = document.createElement("option");
      option.value = node.key;
      option.textContent = node.label;
      mapbinNode.append(option);
    }
    mapbinEditor.select(key);
    commitMapbin();
    mapbinInfo.textContent = `Added ${key.slice(key.lastIndexOf("/") + 1)}. Edit its properties, then save or download the rebuilt MAPBIN.`;
    setStatus(`Added a ${$("#merinoMapbinNewType").value} node at the selected X/Y coordinates.`, "success");
  } catch (error) {
    setStatus(`Could not add MAPBIN node: ${error.message || String(error)}`, "error");
  }
});
$("#merinoDeleteMapbinNode").addEventListener("click", () => {
  const selectedNodes = mapbinEditor?.getSelectedNodes() || [];
  if (!selectedNodes.length || !mapbinData || activeKind !== "mapbin") return;
  try {
    const keys = selectedNodes.map((node) => node.key);
    const removedCount = removeMapbinNodes(mapbinData, keys);
    mapbinEditor.setSelection([]);
    const nodes = mapbinEditor.setData(mapbinData);
    mapbinNode.replaceChildren();
    for (const node of nodes) {
      const option = document.createElement("option");
      option.value = node.key;
      option.textContent = node.label;
      mapbinNode.append(option);
    }
    updateMapbinCoordinates(mapbinEditor.getSelected(), mapbinEditor.getSelectedNodes());
    commitMapbin();
    mapbinInfo.textContent = `Deleted ${removedCount} selected MAPBIN placement${removedCount === 1 ? "" : "s"}. Undo is available in the editor history.`;
    setStatus(`Deleted ${removedCount} selected MAPBIN placement${removedCount === 1 ? "" : "s"}. Use Undo to restore them if needed.`, "success");
  } catch (error) {
    setStatus(`Could not delete MAPBIN node: ${error.message || String(error)}`, "error");
  }
});
$("#merinoDuplicateMapbinNode").addEventListener("click", () => {
  const selectedNodes = mapbinEditor?.getSelectedNodes() || [];
  if (!selectedNodes.length || !mapbinData || activeKind !== "mapbin") return;
  try {
    const offsetX = Number($("#merinoMapbinDuplicateX").value);
    const offsetY = Number($("#merinoMapbinDuplicateY").value);
    const duplicates = selectedNodes.length > 1
      ? duplicateMapbinNodes(mapbinData, selectedNodes.map((node) => node.key), offsetX, offsetY)
      : [duplicateMapbinNode(mapbinData, selectedNodes[0].key, offsetX, offsetY)];
    const nodes = mapbinEditor.setData(mapbinData);
    mapbinNode.replaceChildren();
    for (const node of nodes) {
      const option = document.createElement("option");
      option.value = node.key;
      option.textContent = node.label;
      mapbinNode.append(option);
    }
    const selectedKey = duplicates.at(-1).selectedKey;
    mapbinEditor.select(selectedKey);
    commitMapbin();
    mapbinInfo.textContent = duplicates.length > 1
      ? `Duplicated ${duplicates.length} selected MAPBIN nodes with the requested offset.`
      : `Duplicated the selected node as ${selectedKey}. Undo is available in the editor history.`;
    setStatus(`Duplicated ${duplicates.length} MAPBIN node${duplicates.length === 1 ? "" : "s"} and shifted their positioned data.`, "success");
  } catch (error) {
    setStatus(`Could not duplicate MAPBIN node: ${error.message || String(error)}`, "error");
  }
});
$("#merinoApplyPosition").addEventListener("click", () => {
  if (!mapbinEditor) return;
  const values = [mapbinX.value, mapbinY.value, mapbinZ.value].map(Number);
  if (values.some((value) => !Number.isFinite(value))) {
    setStatus("Enter finite coordinates for X, Y, and Z.", "error");
    return;
  }
  mapbinEditor.setSelectedPosition(...values);
});
$("#merinoApplyNodeData").addEventListener("click", () => {
  const selectedNode = mapbinEditor?.getSelected();
  if (!selectedNode || !mapbinData) return;
  try {
    const edited = JSON.parse(mapbinNodeJson.value);
    updateMapbinNodeData(mapbinData, selectedNode.key, edited);
    const nodes = mapbinEditor.setData(mapbinData);
    mapbinNode.replaceChildren();
    for (const node of nodes) {
      const option = document.createElement("option");
      option.value = node.key;
      option.textContent = node.label;
      mapbinNode.append(option);
    }
    mapbinEditor.select(selectedNode.key);
    mapbinInfo.textContent = "Selected MAPBIN node properties updated. Rebuild MAPBIN to save the change.";
    setStatus("MAPBIN node data edited. Download or save the rebuilt archive to keep it.", "success");
  } catch (error) {
    setStatus(`Could not apply MAPBIN node data: ${error.message || String(error)}`, "error");
  }
});
$("#merinoRebuildMapbin").addEventListener("click", () => {
  try {
    commitMapbin({ downloadFile: true });
  } catch (error) {
    setStatus(`MAPBIN rebuild refused: ${error.message || String(error)}`, "error");
  }
});

$("#merinoValidateBson").addEventListener("click", () => {
  try {
    const result = rebuildBsonJson(bsonJson.value, bsonHeader, encoder);
    bsonInfo.textContent = `Valid Good-Feel BSON JSON · rebuild size ${formatBytes(result.bytes.length)}.`;
    setStatus("BSON JSON validated.", "success");
  } catch (error) {
    bsonInfo.textContent = error.message || String(error);
    setStatus(`BSON validation failed: ${error.message || String(error)}`, "error");
  }
});
$("#merinoRebuildBson").addEventListener("click", () => {
  try {
    commitBson({ downloadFile: true });
  } catch (error) {
    bsonInfo.textContent = error.message || String(error);
    setStatus(`BSON rebuild refused: ${error.message || String(error)}`, "error");
  }
});
bsonJson.addEventListener("input", renderBsonBinaryPreviews);
bsonBinaryMode.addEventListener("change", renderBsonBinaryPreviews);
$("#merinoImportJsonButton").addEventListener("click", () => $("#merinoImportJson").click());
$("#merinoImportJson").addEventListener("change", async () => {
  const file = $("#merinoImportJson").files?.[0];
  if (!file) return;
  bsonJson.value = await file.text();
  renderBsonBinaryPreviews();
  setStatus(`Imported ${file.name} into the BSON editor. Validate before rebuilding.`, "success");
});
$("#merinoExportJson").addEventListener("click", () => {
  if (!selectedEntry || activeKind !== "bson") return;
  const blob = new Blob([bsonJson.value, "\n"], { type: "application/json;charset=utf-8" });
  download(`${selectedEntry.name.split("/").pop()}.json`, blob);
  setStatus("Exported BSON editor contents as JSON.", "success");
});

gfaEntryPath.addEventListener("input", () => {
  renameGfaEntryButton.disabled = archive?.kind !== "GFA" || !selectedEntry ||
    !gfaEntryPath.value.trim() || gfaEntryPath.value === selectedEntry.name;
});

renameGfaEntryButton.addEventListener("click", () => {
  if (archive?.kind !== "GFA" || !selectedEntry) return;
  try {
    commitActiveEditor();
    renameGfaEntry(archive.entries, selectedEntry, gfaEntryPath.value);
    recordProjectHistory();
    renderList();
    selectEntry(selectedEntry);
    setStatus(`Renamed GFA entry to ${selectedEntry.name}. Save the archive to download the edited copy.`, "success");
  } catch (error) {
    setStatus(`Could not rename GFA entry: ${error.message || String(error)}`, "error");
  }
});

deleteGfaEntryButton.addEventListener("click", () => {
  if (archive?.kind !== "GFA" || !selectedEntry) return;
  try {
    commitActiveEditor();
    const removedName = selectedEntry.name;
    removeGfaEntry(archive.entries, selectedEntry);
    recordProjectHistory();
    $("#merinoSaveArchive").disabled = !archive.entries.length;
    clearSelectedEntry();
    renderList();
    setStatus(`Removed ${removedName}. Save the archive to download the edited copy.`, "success");
  } catch (error) {
    setStatus(`Could not remove GFA entry: ${error.message || String(error)}`, "error");
  }
});

const updateGfaAddButton = () => {
  const hasFiles = selectedGfaAddFiles().length > 0;
  addGfaFilesButton.disabled = archive?.kind !== "GFA" || !hasFiles;
  addGfaFilesButton.textContent = replaceExistingGfaPaths.checked ? "Replace matching GFA files" : "Add to GFA";
};
gfaAddFiles.addEventListener("change", updateGfaAddButton);
gfaAddFolder.addEventListener("change", updateGfaAddButton);
replaceExistingGfaPaths.addEventListener("change", updateGfaAddButton);

addGfaFilesButton.addEventListener("click", async () => {
  if (archive?.kind !== "GFA") return;
  const files = selectedGfaAddFiles();
  if (!files.length) return;
  try {
    const addedSize = files.reduce((total, file) => total + file.size, 0);
    if (addedSize > MAX_ARCHIVE_BYTES) {
      throw new Error(`Choose files totaling no more than ${formatBytes(MAX_ARCHIVE_BYTES)} per import.`);
    }
    const prefix = gfaAddPrefix.value.trim().replace(/\\/g, "/").replace(/\/+$/, "");
    const entryPaths = createGfaEntryPaths(files, prefix);
    const additions = await Promise.all(files.map(async (file, index) => ({
        name: entryPaths[index],
        data: new Uint8Array(await file.arrayBuffer()),
      })));
    if (replaceExistingGfaPaths.checked && !window.confirm(
      `Replace ${additions.length.toLocaleString()} GFA files at matching archive paths? You can undo this edit.`,
    )) return;
    commitActiveEditor();
    const added = replaceExistingGfaPaths.checked
      ? replaceGfaEntries(archive.entries, additions)
      : addGfaEntries(archive.entries, additions);
    recordProjectHistory();
    $("#merinoSaveArchive").disabled = false;
    gfaAddFiles.value = "";
    gfaAddFolder.value = "";
    if (replaceExistingGfaPaths.checked && selectedEntry && added.includes(selectedEntry)) {
      activeKind = null;
      mapbinData = null;
      bsonHeader = null;
      await selectEntry(selectedEntry);
    }
    updateGfaAddButton();
    renderList();
    setStatus(`${replaceExistingGfaPaths.checked ? "Replaced" : "Added"} ${added.length.toLocaleString()} file${added.length === 1 ? "" : "s"} ${replaceExistingGfaPaths.checked ? "in" : "to"} the GFA copy. Save the archive to download it.`, "success");
  } catch (error) {
    setStatus(`Could not add files to GFA: ${error.message || String(error)}`, "error");
  }
});

function restoreProjectHistory(direction) {
  if (!archive) return;
  try {
    commitActiveEditor();
    const targetIndex = history.index + direction;
    const snapshot = history.moveTo(targetIndex);
    if (!snapshot) return;
    archive = {
      kind: snapshot.kind,
      name: snapshot.name,
      entries: snapshot.entries.map((entry) => ({ name: entry.name, data: entry.data })),
    };
    selectedEntry = null;
    mapbinData = null;
    bsonHeader = null;
    activeKind = null;
    $("#merinoSearch").disabled = archive.kind !== "GFA";
    $("#merinoSaveArchive").disabled = archive.kind !== "GFA" || !archive.entries.length;
    $("#merinoArchiveOptions").hidden = archive.kind !== "GFA";
    addGfaFilesButton.disabled = archive.kind !== "GFA" || !selectedGfaAddFiles().length;
    if (archive.kind === "GFA") {
      visibleEntryCount = FILES_PER_PAGE;
      gfaEntryPath.value = "";
      gfaEntryPath.disabled = true;
      renameGfaEntryButton.disabled = true;
      deleteGfaEntryButton.disabled = true;
    }
    const restored = archive.entries.find((entry) => entry.name === snapshot.selectedName);
    if (restored) selectEntry(restored);
    else clearSelectedEntry();
    renderList();
    updateHistoryControls();
    setStatus(direction < 0 ? "Edit undone. Use Redo to restore it." : "Edit redone.", "success");
  } catch (error) {
    setStatus(`Could not restore edit history: ${error.message || String(error)}`, "error");
  }
}

$("#merinoUndo").addEventListener("click", () => restoreProjectHistory(-1));
$("#merinoRedo").addEventListener("click", () => restoreProjectHistory(1));
window.addEventListener("keydown", (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA)$/.test(target.tagName))) return;
  const key = event.key.toLowerCase();
  if (key === "z" && event.shiftKey) {
    event.preventDefault();
    restoreProjectHistory(1);
  } else if (key === "z") {
    event.preventDefault();
    restoreProjectHistory(-1);
  } else if (key === "y") {
    event.preventDefault();
    restoreProjectHistory(1);
  }
});
window.addEventListener("pagehide", clearMerinoImagePreview);

restoreMerinoCatalogs();
setStatus("Local GFA, MAPBIN, and BSON tools ready.", "success");
