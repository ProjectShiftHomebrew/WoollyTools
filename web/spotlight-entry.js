import "./spotlight-browser.css";
import { createEditorHistory } from "./editor-history.js";
import {
  duplicateSpotlightNode,
  duplicateSpotlightNodes,
  duplicateSpotlightSelection,
  findSpotlightCoordinateSequences,
  filterSpotlightSceneNodes,
  findSpotlightSceneNodes,
  listSpotlightEditableProperties,
  addSpotlightSequencePoint,
  appendSpotlightSequenceShape,
  insertSpotlightSequencePoint,
  moveSpotlightSequencePoint,
  removeSpotlightSequencePoint,
  openSpotlightArchive,
  openSpotlightByml,
  rebuildSpotlightArchive,
  rebuildSpotlightByml,
  addSpotlightArchiveEntry,
  removeSpotlightArchiveEntry,
  renameSpotlightArchiveEntry,
  replaceSpotlightArchiveEntry,
  getSpotlightVector,
  getSpotlightPreviewTransform,
  moveSpotlightNodes,
  removeSpotlightNodes,
  spotlightCanvasDragOffset,
  setSpotlightVector,
  setSpotlightScalarProperty,
  setSpotlightScalarPropertyForGroup,
  setSpotlightLayerForGroup,
  transformSpotlightSelection,
  setSpotlightSequencePoint,
} from "./spotlight-core.js";
import {
  matchSpotlightDescription,
  parseSpotlightDescriptionDatabase,
  searchSpotlightDescriptions,
} from "./spotlight-description-database.js";

const $ = (selector) => document.querySelector(selector);
const canvas = $("#spotlightCanvas");
const context = canvas.getContext("2d");
let placementDrag = null;
const state = {
  archive: null,
  directFile: null,
  metadata: null,
  root: null,
  baselineJson: "",
  selectedPath: "",
  selectedNode: null,
  selectedNodeKeys: new Set(),
  nodes: [],
  sequences: [],
  selectedSequenceKey: "",
  selectedSequencePoint: 0,
  replacements: new Map(),
  zoom: 1,
  history: createEditorHistory(),
  historyJson: "",
  selectedArchivePath: "",
  placementSourceKey: "",
  descriptionDatabase: null,
  selectedDescriptionName: "",
};

function setStatus(message, kind = "") {
  const status = $("#spotlightStatus");
  status.textContent = message;
  status.className = `spotlight-status ${kind}`;
}

function selectedEntry() {
  return state.archive?.entries.find((entry) => entry.name === state.selectedPath) || null;
}

function selectedArchiveEntry() {
  return state.archive?.entries.find((entry) => entry.name === state.selectedArchivePath) || null;
}

function renderDescriptionRecord(record) {
  const detail = $("#spotlightDatabaseDetail");
  detail.replaceChildren();
  detail.hidden = !record;
  if (!record) return;
  const heading = document.createElement("h3");
  heading.textContent = record.displayName;
  const description = document.createElement("p");
  description.textContent = record.description;
  detail.append(heading, description);
  if (record.properties.length) {
    const list = document.createElement("dl");
    for (const property of record.properties) {
      const term = document.createElement("dt");
      term.textContent = property.name;
      const note = document.createElement("dd");
      note.textContent = property.description || "No description supplied.";
      list.append(term, note);
    }
    detail.append(list);
  }
}

function renderSpotlightDatabaseSearch() {
  const search = $("#spotlightDatabaseSearch");
  const results = $("#spotlightDatabaseResults");
  const database = state.descriptionDatabase;
  results.replaceChildren();
  search.disabled = !database;
  if (!database) {
    $("#spotlightDatabaseInfo").textContent = "Load this database from your Spotlight distribution to search object descriptions locally.";
    $("#spotlightDatabaseMatch").textContent = "No database loaded.";
    renderDescriptionRecord(null);
    return;
  }
  const found = searchSpotlightDescriptions(database.records, search.value, 100);
  $("#spotlightDatabaseInfo").textContent = `SODD ${database.version} · ${database.records.length.toLocaleString()} entries. The source database stays on this device.`;
  $("#spotlightDatabaseResultCount").textContent = `${found.total.toLocaleString()} matches${found.total > found.records.length ? " · showing first 100" : ""}.`;
  for (const record of found.records) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(record.name === state.selectedDescriptionName));
    button.textContent = `${record.displayName}${record.name !== record.displayName ? ` · ${record.name}` : ""}`;
    button.addEventListener("click", () => {
      state.selectedDescriptionName = record.name;
      renderSpotlightDatabaseSearch();
    });
    results.append(button);
  }
  renderSpotlightDatabaseMatch();
}

function renderSpotlightDatabaseMatch() {
  const database = state.descriptionDatabase;
  if (!database) return;
  const match = matchSpotlightDescription(database.records, state.selectedNode);
  const selectedRecord = database.records.find((record) => record.name === state.selectedDescriptionName);
  $("#spotlightDatabaseMatch").textContent = match
    ? `Selected scene object: ${match.displayName} (${match.name}).`
    : state.selectedNode
      ? "No exact database entry matched the selected scene object."
      : `${database.records.length.toLocaleString()} database entries loaded.`;
  renderDescriptionRecord(match || selectedRecord || null);
}

function renderArchiveTools() {
  const tools = $("#spotlightArchiveTools");
  const select = $("#spotlightArchiveEntry");
  const pathInput = $("#spotlightArchivePath");
  const entry = selectedArchiveEntry();
  tools.hidden = !state.archive;
  select.replaceChildren();
  for (const archiveEntry of state.archive?.entries || []) {
    const option = document.createElement("option");
    option.value = archiveEntry.name;
    option.textContent = `${archiveEntry.name} · ${archiveEntry.data.length.toLocaleString()} B`;
    select.append(option);
  }
  if (!state.archive) {
    state.selectedArchivePath = "";
    pathInput.value = "";
  } else if (!entry && state.archive.entries.length) {
    state.selectedArchivePath = state.archive.entries[0].name;
  }
  select.value = state.selectedArchivePath;
  const current = selectedArchiveEntry();
  if (pathInput.dataset.entryPath !== current?.name) {
    pathInput.value = current?.name || "";
    pathInput.dataset.entryPath = current?.name || "";
  }
  const isArchiveEntry = Boolean(current);
  $("#spotlightRenameEntry").disabled = !isArchiveEntry || !pathInput.value.trim() || pathInput.value === current.name;
  $("#spotlightDeleteEntry").disabled = !isArchiveEntry || state.archive.entries.length <= 1;
  $("#spotlightReplaceEntry").disabled = !isArchiveEntry || !$("#spotlightReplaceFile").files?.length;
  $("#spotlightAddEntry").disabled = !state.archive || !$("#spotlightAddPath").value.trim() || !$("#spotlightAddFile").files?.length;
}

function refreshBymlSelect(preferred = state.selectedPath) {
  const select = $("#spotlightByml");
  const paths = state.archive?.bymlPaths || [];
  select.replaceChildren();
  for (const path of paths) {
    const option = document.createElement("option");
    option.value = path;
    option.textContent = path;
    select.append(option);
  }
  select.disabled = !paths.length;
  const nextPath = paths.includes(preferred) ? preferred : paths[0] || "";
  select.value = nextPath;
  return nextPath;
}

function clearBymlEditor() {
  state.metadata = null;
  state.root = null;
  state.baselineJson = "";
  state.selectedPath = "";
  state.nodes = [];
  state.sequences = [];
  state.selectedSequenceKey = "";
  state.selectedSequencePoint = 0;
  state.selectedNode = null;
  state.selectedNodeKeys = new Set();
  state.historyJson = "";
  $("#spotlightJson").value = "";
  state.history.reset({});
  refreshNodes();
}

function setLoaded(enabled) {
  $("#spotlightSave").disabled = !state.archive?.entries.length;
  $("#spotlightByml").disabled = !state.archive?.bymlPaths.length;
  $("#spotlightZoom").disabled = !enabled;
  $("#spotlightFit").disabled = !enabled;
  $("#spotlightEmpty").hidden = enabled && (state.nodes.length > 0 || state.sequences.length > 0);
  updateHistoryControls();
}

function updateHistoryControls() {
  const editable = Boolean(state.metadata && canEncodeByml());
  $("#spotlightUndo").disabled = !editable || !state.history.canUndo;
  $("#spotlightRedo").disabled = !editable || !state.history.canRedo;
}

function resetHistory() {
  if (!state.root) return;
  state.history.reset(state.root);
  state.historyJson = JSON.stringify(state.root);
  updateHistoryControls();
}

function recordHistory() {
  if (!state.root) return;
  const json = JSON.stringify(state.root);
  if (json === state.historyJson) return;
  state.history.push(state.root);
  state.historyJson = json;
  updateHistoryControls();
}

function restoreHistory(index) {
  if (!state.metadata || !canEncodeByml()) return;
  const selectedKey = state.selectedNode?.key || "";
  const root = state.history.moveTo(index);
  if (!root) return;
  const json = JSON.stringify(root);
  const bytes = rebuildSpotlightByml(root, state.metadata);
  state.root = root;
  state.baselineJson = json;
  state.historyJson = json;
  $("#spotlightJson").value = JSON.stringify(root, null, 2);
  if (state.archive && state.selectedPath) state.replacements.set(state.selectedPath, bytes);
  if (state.directFile) state.directFile.data = bytes;
  refreshNodes(selectedKey);
  updateHistoryControls();
  setStatus(state.history.canRedo ? "Edit undone. You can redo this change." : "Edit restored.", "success");
}

function canEncodeByml() {
  return Boolean(state.metadata && !state.metadata.unsupportedTypes.length);
}

function writeVectorInputs(node, key, selectors) {
  const vector = node && key ? getSpotlightVector(node, key) : null;
  for (const axis of ["x", "y", "z"]) {
    const input = $(selectors[axis]);
    input.disabled = !vector || (axis === "y" && !vector.hasY);
    if (vector) input.value = String(vector[axis]);
  }
  return vector;
}

function syncControls() {
  const node = state.selectedNode;
  const selection = selectedNodes();
  const multipleSelected = selection.length > 1;
  const hasByml = Boolean(state.metadata);
  const position = writeVectorInputs(node, node?.positionKey, {
    x: "#spotlightX", y: "#spotlightY", z: "#spotlightZ",
  });
  const rotationKey = node && ["Rotate", "Rotation"].find((key) => getSpotlightVector(node, key));
  const scaleKey = node && ["Scale"].find((key) => getSpotlightVector(node, key));
  writeVectorInputs(node, rotationKey, {
    x: "#spotlightRotateX", y: "#spotlightRotateY", z: "#spotlightRotateZ",
  });
  writeVectorInputs(node, scaleKey, {
    x: "#spotlightScaleX", y: "#spotlightScaleY", z: "#spotlightScaleZ",
  });
  if (multipleSelected) {
    for (const selector of [
      "#spotlightX", "#spotlightY", "#spotlightZ",
      "#spotlightRotateX", "#spotlightRotateY", "#spotlightRotateZ",
      "#spotlightScaleX", "#spotlightScaleY", "#spotlightScaleZ",
    ]) $(selector).disabled = true;
  }
  $("#spotlightApplyPosition").disabled = !node || multipleSelected;
  const canDuplicate = Boolean(selection.length && selection.every((item) => Array.isArray(item.parentArray)));
  $("#spotlightDuplicate").disabled = !canDuplicate;
  $("#spotlightDuplicateCount").disabled = !canDuplicate;
  $("#spotlightDuplicateX").disabled = !canDuplicate;
  $("#spotlightDuplicateZ").disabled = !canDuplicate;
  $("#spotlightDelete").disabled = !selection.length || selection.some((item) => !Array.isArray(item.parentArray));
  $("#spotlightDuplicate").textContent = multipleSelected
    ? `Duplicate selected group (${selection.length})`
    : node?.isZonePlacement ? "Create zone copies" : "Create placement copies";
  $("#spotlightDelete").textContent = multipleSelected
    ? `Delete selected (${selection.length})`
    : node?.isZonePlacement ? "Delete zone placement" : "Delete placement";
  $("#spotlightGroupEditor").hidden = !multipleSelected;
  $("#spotlightMoveSelected").disabled = !multipleSelected || selection.some((item) => !Array.isArray(item.parentArray));
  $("#spotlightTransformSelected").disabled = !multipleSelected || selection.some((item) => !Array.isArray(item.parentArray));
  const zoneLayerControl = $("#spotlightZoneLayerControl");
  zoneLayerControl.hidden = !node || multipleSelected;
  $("#spotlightLayerLabel").textContent = node?.isZonePlacement ? "Zone layer" : "Object layer";
  $("#spotlightZoneLayer").disabled = !node || multipleSelected;
  $("#spotlightZoneLayer").value = node ? String(node.source.LayerConfigName || "Common") : "";
  $("#spotlightJson").disabled = !hasByml;
  $("#spotlightApplyJson").disabled = !hasByml;
  $("#spotlightRebuildByml").disabled = !hasByml || !canEncodeByml();
  $("#spotlightDownloadByml").disabled = !hasByml || !canEncodeByml();
  const sequence = state.sequences.find((candidate) => candidate.key === state.selectedSequenceKey);
  $("#spotlightSelection").textContent = multipleSelected
    ? `${selection.length} scene placements selected · enter ΔX/ΔY/ΔZ to move together or delete the group`
    : node
    ? `${node.label} · ${node.key} · X ${position.x.toFixed(2)} · Z ${position.z.toFixed(2)}`
    : sequence
      ? `${sequence.label} · path point ${state.selectedSequencePoint + 1} of ${sequence.points.length}`
      : `${state.nodes.length.toLocaleString()} positioned objects found. Select a marker or supported path point to edit it.`;
  if (node) {
    $("#spotlightX").value = String(node.position.x);
    $("#spotlightZ").value = String(node.position.z);
  }
  renderPropertyFields();
  renderGroupPropertyEditor();
  renderGroupLayerEditor();
  renderPlacementTemplatePicker();
  renderPlacementBrowser();
  renderSpotlightDatabaseMatch();
}

function renderPlacementBrowser() {
  const input = $("#spotlightPlacementSearch");
  const list = $("#spotlightPlacementList");
  const count = $("#spotlightPlacementCount");
  const scrollTop = list.scrollTop;
  const focusedKey = document.activeElement?.dataset?.nodeKey || "";
  const filtered = filterSpotlightSceneNodes(state.nodes, input.value, 250);
  list.replaceChildren();
  for (const node of filtered.nodes) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "option");
    button.dataset.nodeKey = node.key;
    button.setAttribute("aria-selected", String(state.selectedNodeKeys.has(node.key)));
    button.title = `${node.label} · ${node.key}`;
    button.textContent = `${node.label} · X ${node.position.x.toFixed(1)}, Z ${node.position.z.toFixed(1)}`;
    button.addEventListener("click", () => {
      state.selectedSequenceKey = "";
      setSelectedNodes(node);
      syncControls();
      draw();
    });
    list.append(button);
  }
  list.scrollTop = scrollTop;
  if (focusedKey) {
    [...list.querySelectorAll("button")].find((button) => button.dataset.nodeKey === focusedKey)?.focus({ preventScroll: true });
  }
  if (!state.nodes.length) {
    count.textContent = "Open a BYML scene to list placements.";
  } else if (!filtered.total) {
    count.textContent = `${state.nodes.length.toLocaleString()} placements · no matches`;
  } else {
    count.textContent = `${filtered.total.toLocaleString()} matches · showing ${filtered.nodes.length.toLocaleString()}`;
  }
}

function renderPlacementTemplatePicker() {
  const section = $("#spotlightCreateFromType");
  const select = $("#spotlightPlacementTemplate");
  const selected = state.selectedNode;
  const enabled = Boolean(selected && Array.isArray(selected.parentArray) && selectedNodes().length === 1);
  section.hidden = !enabled;
  select.replaceChildren();
  if (!enabled) {
    $("#spotlightCreatePlacement").disabled = true;
    state.placementSourceKey = "";
    return;
  }
  const candidates = state.nodes.filter((node) => node.parentArray === selected.parentArray);
  for (const candidate of candidates) {
    const option = document.createElement("option");
    option.value = candidate.key;
    option.textContent = `${candidate.label} · ${candidate.source.Id || candidate.key}`;
    select.append(option);
  }
  const current = candidates.some((node) => node.key === select.dataset.selectedKey)
    ? select.dataset.selectedKey
    : selected.key;
  select.value = candidates.some((node) => node.key === current) ? current : (candidates[0]?.key || "");
  select.dataset.selectedKey = select.value;
  $("#spotlightCreatePlacement").disabled = candidates.length === 0;
  if (state.placementSourceKey !== selected.key) {
    $("#spotlightNewPlacementX").value = String(selected.position.x + 100);
    $("#spotlightNewPlacementZ").value = String(selected.position.z);
    state.placementSourceKey = selected.key;
  }
}

function renderPropertyFields() {
  const root = $("#spotlightPropertyFields");
  const node = state.selectedNode;
  const multipleSelected = selectedNodes().length > 1;
  root.replaceChildren();
  $("#spotlightScalarInspector").hidden = !node || multipleSelected;
  if (!node || multipleSelected) {
    $("#spotlightApplyProperties").disabled = true;
    return;
  }
  const properties = listSpotlightEditableProperties(node);
  for (const property of properties) {
    const label = document.createElement("label");
    label.textContent = property.key;
    const input = document.createElement("input");
    input.dataset.spotlightProperty = property.key;
    if (property.type === "boolean") {
      input.type = "checkbox";
      input.checked = property.value;
    } else if (property.type === "number") {
      input.type = "number";
      input.step = "any";
      input.value = String(property.value);
    } else {
      input.type = "text";
      input.value = property.value;
    }
    label.append(input);
    root.append(label);
  }
  $("#spotlightApplyProperties").disabled = properties.length === 0;
  $("#spotlightPropertyInfo").textContent = properties.length
    ? `${properties.length} existing text, number, and boolean fields. IDs and transform vectors stay protected.`
    : "No editable scalar fields were found on this placement.";
}

function renderGroupPropertyEditor() {
  const selection = selectedNodes();
  const select = $("#spotlightGroupProperty");
  const valueInput = $("#spotlightGroupPropertyValue");
  const apply = $("#spotlightApplyGroupProperty");
  const previous = select.value;
  select.replaceChildren();
  const fields = selection.map((node) => new Map(
    listSpotlightEditableProperties(node).map((property) => [property.key, property]),
  ));
  const common = fields.length > 1
    ? [...fields[0].values()].filter((property) =>
      fields.every((candidate) => candidate.get(property.key)?.type === property.type))
    : [];
  for (const property of common) {
    const option = document.createElement("option");
    option.value = property.key;
    option.textContent = property.key;
    select.append(option);
  }
  select.disabled = !common.length;
  const property = common.find((candidate) => candidate.key === previous) || common[0];
  if (property) select.value = property.key;
  valueInput.disabled = !property;
  apply.disabled = !property;
  if (!property) {
    $("#spotlightGroupPropertyInfo").textContent = "No scalar property is shared by every selected placement.";
    return;
  }
  const values = fields.map((candidate) => candidate.get(property.key).value);
  const mixed = values.some((value) => value !== values[0]);
  valueInput.type = property.type === "boolean" ? "checkbox" : property.type === "number" ? "number" : "text";
  valueInput.step = property.type === "number" ? "any" : "";
  valueInput.indeterminate = property.type === "boolean" && mixed;
  if (property.type === "boolean") {
    valueInput.checked = Boolean(values[0]);
  } else {
    valueInput.value = mixed ? "" : String(values[0]);
    valueInput.placeholder = mixed ? "Mixed values" : "";
  }
  $("#spotlightGroupPropertyInfo").textContent =
    `${common.length} shared scalar properties · ${mixed ? "selected values differ" : "same current value"} · IDs and transforms are excluded.`;
}

function renderGroupLayerEditor() {
  const selection = selectedNodes();
  const input = $("#spotlightGroupLayer");
  const apply = $("#spotlightApplyGroupLayer");
  const layers = selection.map((node) => String(node.source.LayerConfigName || "Common"));
  const mixed = layers.some((layer) => layer !== layers[0]);
  input.disabled = selection.length < 2;
  apply.disabled = selection.length < 2;
  input.value = mixed ? "" : (layers[0] || "");
  input.placeholder = mixed ? "Mixed layers" : "Layer name";
}

function renderPathTools() {
  const panel = $("#spotlightPathTools");
  const sequenceSelect = $("#spotlightPathSequence");
  const pointSelect = $("#spotlightPathPoint");
  panel.hidden = !state.sequences.length;
  sequenceSelect.replaceChildren();
  for (const sequence of state.sequences) {
    const option = document.createElement("option");
    option.value = sequence.key;
    option.textContent = `${sequence.label} · ${sequence.points.length} points`;
    sequenceSelect.append(option);
  }
  if (!state.sequences.length) {
    $("#spotlightPathInfo").textContent = "No supported coordinate sequences were found.";
    return;
  }
  if (!state.sequences.some((sequence) => sequence.key === state.selectedSequenceKey)) {
    state.selectedSequenceKey = state.sequences[0].key;
    state.selectedSequencePoint = 0;
  }
  sequenceSelect.value = state.selectedSequenceKey;
  const sequence = state.sequences.find((candidate) => candidate.key === state.selectedSequenceKey);
  state.selectedSequencePoint = Math.max(0, Math.min(state.selectedSequencePoint, sequence.points.length - 1));
  pointSelect.replaceChildren();
  sequence.coordinates.forEach((point, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = `Point ${index + 1} · X ${point.x.toFixed(2)}, Z ${point.z.toFixed(2)}`;
    pointSelect.append(option);
  });
  pointSelect.value = String(state.selectedSequencePoint);
  const point = sequence.coordinates[state.selectedSequencePoint];
  $("#spotlightPathX").value = String(point.x);
  $("#spotlightPathY").value = String(point.y);
  $("#spotlightPathY").disabled = !point.hasY;
  $("#spotlightPathZ").value = String(point.z);
  $("#spotlightPathTemplatePoints").disabled = $("#spotlightPathTemplate").value !== "circle";
  $("#spotlightApplyPathPoint").disabled = false;
  $("#spotlightAddPathPoint").disabled = sequence.points.length >= 50_000;
  $("#spotlightInsertPathPoint").disabled = sequence.points.length >= 50_000;
  $("#spotlightMovePathPointUp").disabled = state.selectedSequencePoint <= 0;
  $("#spotlightMovePathPointDown").disabled = state.selectedSequencePoint >= sequence.points.length - 1;
  $("#spotlightDeletePathPoint").disabled = sequence.points.length <= 2;
  $("#spotlightPathInfo").textContent = `${sequence.key} · ${sequence.points.length} coordinate points. Add appends from the last point; Insert copies the selected point 100 units forward on X.`;
}

function selectedSequence() {
  return state.sequences.find((sequence) => sequence.key === state.selectedSequenceKey) || null;
}

function selectedNodes() {
  return state.nodes.filter((node) => state.selectedNodeKeys.has(node.key));
}

function setSelectedNodes(nodes) {
  const list = Array.isArray(nodes) ? nodes.filter(Boolean) : nodes ? [nodes] : [];
  state.selectedNodeKeys = new Set(list.map((node) => node.key));
  state.selectedNode = list.at(-1) || null;
}

function refreshNodes(preserveKey = "", selectedSource = null) {
  const previousSelection = new Set(state.selectedNodeKeys);
  state.nodes = state.root ? findSpotlightSceneNodes(state.root) : [];
  const previousSequenceKey = state.selectedSequenceKey;
  state.sequences = state.root ? findSpotlightCoordinateSequences(state.root) : [];
  if (state.sequences.some((sequence) => sequence.key === previousSequenceKey)) {
    state.selectedSequenceKey = previousSequenceKey;
  } else {
    state.selectedSequenceKey = state.sequences[0]?.key || "";
    state.selectedSequencePoint = 0;
  }
  const primary = (selectedSource && state.nodes.find((node) => node.source === selectedSource))
    || state.nodes.find((node) => node.key === preserveKey)
    || null;
  const retained = state.nodes.filter((node) => previousSelection.has(node.key));
  if (primary && !retained.some((node) => node.key === primary.key)) retained.push(primary);
  state.selectedNodeKeys = new Set(retained.map((node) => node.key));
  state.selectedNode = primary || retained.at(-1) || null;
  setLoaded(Boolean(state.archive || state.directFile));
  renderArchiveTools();
  renderPathTools();
  syncControls();
  draw();
}

function commitCurrentByml() {
  if (!state.metadata || !state.root) return;
  const editedRoot = JSON.parse($("#spotlightJson").value);
  if (JSON.stringify(editedRoot) === state.baselineJson) {
    return state.replacements.get(state.selectedPath)
      || selectedEntry()?.data
      || state.directFile?.data;
  }
  if (!canEncodeByml()) {
    throw new Error("This BYML contains typed values the current writer cannot safely preserve; it remains read-only.");
  }
  const bytes = rebuildSpotlightByml(editedRoot, state.metadata);
  state.root = editedRoot;
  state.baselineJson = JSON.stringify(editedRoot);
  recordHistory();
  if (state.archive && state.selectedPath) state.replacements.set(state.selectedPath, bytes);
  if (state.directFile) state.directFile.data = bytes;
  return bytes;
}

function loadByml(path, directEntry = null) {
  if (state.metadata) commitCurrentByml();
  const entry = directEntry || state.archive?.entries.find((candidate) => candidate.name === path);
  if (!entry) throw new Error(`BYML path ${path} is no longer in the archive.`);
  const cached = state.replacements.get(path);
  const sourceBytes = cached || entry.data;
  state.metadata = openSpotlightByml(sourceBytes);
  state.root = state.metadata.root;
  state.baselineJson = JSON.stringify(state.root);
  resetHistory();
  state.selectedPath = path;
  state.selectedArchivePath = path;
  state.selectedNodeKeys = new Set();
  $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
  refreshNodes();
  const readonlyReason = state.metadata.unsupportedTypes.length
    ? ` Unsupported value types ${state.metadata.unsupportedTypes.join(", ")} are read-only.`
    : state.metadata.pathCount
      ? ` ${state.metadata.pathCount} BYML path entries will be preserved during rebuild.`
      : "";
  setStatus(`Opened ${path || entry.name}: BYML v${state.metadata.version}, ${state.metadata.byteOrder}. ${state.nodes.length.toLocaleString()} positions found.${readonlyReason}`, canEncodeByml() ? "success" : "");
}

function fitNodes() {
  if (placementDrag?.active && placementDrag.view) return placementDrag.view;
  const bounds = canvas.getBoundingClientRect();
  const positions = [
    ...state.nodes.map((node) => node.position),
    ...state.sequences.flatMap((sequence) => sequence.coordinates),
  ];
  if (!positions.length) return { centerX: 0, centerZ: 0, scale: 1 };
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of positions) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z);
    maxZ = Math.max(maxZ, point.z);
  }
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;
  const rangeX = Math.max(100, maxX - minX);
  const rangeZ = Math.max(100, maxZ - minZ);
  return {
    centerX,
    centerZ,
    scale: Math.min((bounds.width - 90) / rangeX, (bounds.height - 90) / rangeZ, 1.2) * state.zoom,
  };
}

function draw() {
  const bounds = canvas.getBoundingClientRect();
  const width = bounds.width;
  const height = bounds.height;
  if (!width || !height) return;
  const ratio = Math.max(1, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.fillStyle = "#11141d";
  context.fillRect(0, 0, width, height);
  context.strokeStyle = "rgba(154,170,192,.1)";
  context.lineWidth = 1;
  context.beginPath();
  for (let x = 0; x <= width; x += 32) { context.moveTo(x + .5, 0); context.lineTo(x + .5, height); }
  for (let y = 0; y <= height; y += 32) { context.moveTo(0, y + .5); context.lineTo(width, y + .5); }
  context.stroke();
  const view = fitNodes();
  const cx = width / 2;
  const cy = height / 2;
  for (const sequence of state.sequences) {
    const screenPoints = sequence.coordinates.map((point) => ({
      x: cx + (point.x - view.centerX) * view.scale,
      y: cy - (point.z - view.centerZ) * view.scale,
    }));
    if (screenPoints.length > 1) {
      context.beginPath();
      context.moveTo(screenPoints[0].x, screenPoints[0].y);
      for (const point of screenPoints.slice(1)) context.lineTo(point.x, point.y);
      context.strokeStyle = "rgba(107,210,241,.72)";
      context.lineWidth = 2;
      context.stroke();
    }
    screenPoints.forEach((point, index) => {
      const selectedPoint = sequence.key === state.selectedSequenceKey && index === state.selectedSequencePoint;
      context.beginPath();
      context.arc(point.x, point.y, selectedPoint ? 5 : 3, 0, Math.PI * 2);
      context.fillStyle = selectedPoint ? "#fff0cf" : "#70d7f2";
      context.fill();
      if (selectedPoint) {
        context.strokeStyle = "#ffffff";
        context.lineWidth = 1;
        context.stroke();
      }
    });
  }
  for (const node of state.nodes) {
    node.screenX = cx + (node.position.x - view.centerX) * view.scale;
    node.screenY = cy - (node.position.z - view.centerZ) * view.scale;
    const selected = state.selectedNodeKeys.has(node.key);
    const transform = getSpotlightPreviewTransform(node);
    const baseRadius = selected ? 8 : 5;
    const radiusX = Math.min(44, baseRadius * transform.scaleX);
    const radiusZ = Math.min(44, baseRadius * transform.scaleZ);
    node.hitRadius = Math.max(radiusX, radiusZ) + 7;
    context.save();
    context.translate(node.screenX, node.screenY);
    context.rotate(-transform.yawDegrees * Math.PI / 180);
    context.beginPath();
    context.ellipse(0, 0, radiusX, radiusZ, 0, 0, Math.PI * 2);
    context.fillStyle = selected ? "rgba(255,240,207,.24)" : "rgba(255,199,121,.16)";
    context.fill();
    context.strokeStyle = selected ? "#ffffff" : "#b8864e";
    context.lineWidth = selected ? 2 : 1;
    context.stroke();
    const headingLength = Math.max(radiusX, radiusZ) + 8;
    context.beginPath();
    context.moveTo(0, 1);
    context.lineTo(0, -headingLength);
    context.moveTo(-3, -headingLength + 5);
    context.lineTo(0, -headingLength);
    context.lineTo(3, -headingLength + 5);
    context.strokeStyle = selected ? "#ffffff" : "#ffc779";
    context.lineWidth = selected ? 2 : 1.5;
    context.stroke();
    context.beginPath();
    context.arc(0, 0, selected ? 3 : 2, 0, Math.PI * 2);
    context.fillStyle = selected ? "#fff0cf" : "#ffc779";
    context.fill();
    context.restore();
    if (selected) {
      context.fillStyle = "#eef2f8";
      context.font = "11px system-ui,sans-serif";
      context.fillText(node.label, node.screenX + radiusX + 10, node.screenY - 8);
    }
  }
  context.fillStyle = "#8d98ab";
  context.font = "10px system-ui,sans-serif";
  const pathPointCount = state.sequences.reduce((total, sequence) => total + sequence.points.length, 0);
  context.fillText(`${state.selectedPath || "No BYML selected"} · ${state.nodes.length} placements · ${pathPointCount} path points`, 12, height - 12);
}

function hitTestScene(x, y, bounds) {
  const nodeHit = state.nodes
    .map((node) => ({ node, distance: Math.hypot(node.screenX - x, node.screenY - y) }))
    .filter((item) => item.distance < Math.max(16, item.node.hitRadius || 0))
    .sort((left, right) => left.distance - right.distance)[0] || null;
  const view = fitNodes();
  const cx = bounds.width / 2;
  const cy = bounds.height / 2;
  const pathHit = state.sequences.flatMap((sequence) => sequence.coordinates.map((point, index) => ({
    sequence,
    index,
    distance: Math.hypot(cx + (point.x - view.centerX) * view.scale - x, cy - (point.z - view.centerZ) * view.scale - y),
  }))).filter((item) => item.distance < 16).sort((left, right) => left.distance - right.distance)[0] || null;
  return { nodeHit: nodeHit?.node || null, nodeDistance: nodeHit?.distance ?? Infinity, pathHit };
}

function download(bytes, filename) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

$("#spotlightFile").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    setStatus(`Reading ${file.name} locally…`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    state.archive = null;
    state.directFile = null;
    state.metadata = null;
    state.root = null;
    state.baselineJson = "";
    state.baselineJson = "";
    state.replacements = new Map();
    state.selectedArchivePath = "";
    $("#spotlightArchiveEntry").replaceChildren();
    $("#spotlightArchivePath").dataset.entryPath = "";
    if (/\.(byml|byaml)$/i.test(file.name)) {
      state.directFile = { name: file.name, data: bytes };
      state.selectedPath = file.name;
      loadByml(file.name, state.directFile);
      return;
    }
    state.archive = openSpotlightArchive(bytes, file.name);
    state.directFile = null;
    const select = $("#spotlightByml");
    const firstByml = refreshBymlSelect("");
    if (!state.archive.bymlPaths.length) {
      refreshNodes();
      setStatus(`Opened ${file.name} (${state.archive.entries.length} files), but no .byml/.byaml entries were found.`, "error");
      return;
    }
    select.value = firstByml;
    loadByml(firstByml);
    renderArchiveTools();
  } catch (error) {
    state.archive = null;
    state.directFile = null;
    state.metadata = null;
    state.root = null;
    refreshNodes();
    setStatus(error.message || String(error), "error");
  } finally {
    event.target.value = "";
  }
});

$("#spotlightDescriptionDatabase").addEventListener("change", async (event) => {
  const file = event.currentTarget.files?.[0];
  if (!file) return;
  if (file.size > 16 * 1024 * 1024) {
    setStatus("Spotlight description databases are limited to 16 MiB.", "error");
    event.currentTarget.value = "";
    return;
  }
  try {
    const parsed = parseSpotlightDescriptionDatabase(new Uint8Array(await file.arrayBuffer()));
    state.descriptionDatabase = parsed;
    state.selectedDescriptionName = "";
    renderSpotlightDatabaseSearch();
    setStatus(`Loaded ${parsed.records.length.toLocaleString()} descriptions from ${file.name}.`, "success");
  } catch (error) {
    setStatus(`Could not load Spotlight description database: ${error.message || String(error)}`, "error");
  }
});

$("#spotlightByml").addEventListener("change", (event) => {
  try {
    state.selectedArchivePath = event.target.value;
    loadByml(event.target.value);
    renderArchiveTools();
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#spotlightArchiveEntry").addEventListener("change", (event) => {
  state.selectedArchivePath = event.target.value;
  const entry = selectedArchiveEntry();
  const path = $("#spotlightArchivePath");
  path.value = entry?.name || "";
  path.dataset.entryPath = entry?.name || "";
  renderArchiveTools();
});

$("#spotlightArchivePath").addEventListener("input", renderArchiveTools);
$("#spotlightReplaceFile").addEventListener("change", renderArchiveTools);
$("#spotlightAddPath").addEventListener("input", renderArchiveTools);
$("#spotlightAddFile").addEventListener("change", renderArchiveTools);

$("#spotlightRenameEntry").addEventListener("click", () => {
  const entry = selectedArchiveEntry();
  if (!state.archive || !entry) return;
  try {
    if (state.metadata) commitCurrentByml();
    const oldPath = entry.name;
    const selectedByml = state.selectedPath === oldPath;
    renameSpotlightArchiveEntry(state.archive, entry, $("#spotlightArchivePath").value);
    if (state.replacements.has(oldPath)) {
      const bytes = state.replacements.get(oldPath);
      state.replacements.delete(oldPath);
      state.replacements.set(entry.name, bytes);
    }
    state.selectedArchivePath = entry.name;
    const nextByml = refreshBymlSelect(selectedByml && /\.(byml|byaml)$/i.test(entry.name)
      ? entry.name
      : state.selectedPath);
    if (selectedByml) {
      clearBymlEditor();
      if (nextByml) loadByml(nextByml);
    }
    renderArchiveTools();
    setStatus(`Renamed stage entry to ${entry.name}. Save the stage to export the changed copy.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#spotlightDeleteEntry").addEventListener("click", () => {
  const entry = selectedArchiveEntry();
  if (!state.archive || !entry || state.archive.entries.length <= 1) return;
  try {
    if (state.metadata) commitCurrentByml();
    const oldPath = entry.name;
    const selectedByml = state.selectedPath === oldPath;
    removeSpotlightArchiveEntry(state.archive, entry);
    state.replacements.delete(oldPath);
    state.selectedArchivePath = state.archive.entries[0]?.name || "";
    const nextByml = refreshBymlSelect(selectedByml ? "" : state.selectedPath);
    if (selectedByml) {
      clearBymlEditor();
      if (nextByml) loadByml(nextByml);
    }
    renderArchiveTools();
    setStatus(`Removed ${oldPath} from the in-memory stage. Save the stage to download the changed copy.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#spotlightReplaceEntry").addEventListener("click", async () => {
  const entry = selectedArchiveEntry();
  const file = $("#spotlightReplaceFile").files?.[0];
  if (!state.archive || !entry || !file) return;
  try {
    if (file.size > 512 * 1024 * 1024) throw new Error("Replacement files are limited to 512 MiB.");
    if (state.metadata) commitCurrentByml();
    const oldPath = entry.name;
    const selectedByml = state.selectedPath === oldPath;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const stageBytes = state.archive.entries.reduce((total, current) => total + current.data.length, 0);
    if (stageBytes - entry.data.length + bytes.length > 512 * 1024 * 1024) {
      throw new Error("The rebuilt stage is limited to 512 MiB of uncompressed files.");
    }
    replaceSpotlightArchiveEntry(state.archive, entry, bytes);
    state.replacements.delete(oldPath);
    $("#spotlightReplaceFile").value = "";
    if (selectedByml) {
      clearBymlEditor();
      loadByml(oldPath, entry);
    }
    renderArchiveTools();
    setStatus(`Replaced ${oldPath} in the in-memory stage copy.`, "success");
  } catch (error) {
    setStatus(`Could not replace stage entry: ${error.message || String(error)}`, "error");
  }
});

$("#spotlightAddEntry").addEventListener("click", async () => {
  const path = $("#spotlightAddPath").value;
  const file = $("#spotlightAddFile").files?.[0];
  if (!state.archive || !file) return;
  try {
    if (file.size > 512 * 1024 * 1024) throw new Error("Added files are limited to 512 MiB.");
    if (state.metadata) commitCurrentByml();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const stageBytes = state.archive.entries.reduce((total, current) => total + current.data.length, 0);
    if (stageBytes + bytes.length > 512 * 1024 * 1024) {
      throw new Error("The rebuilt stage is limited to 512 MiB of uncompressed files.");
    }
    const entry = addSpotlightArchiveEntry(state.archive, path, bytes);
    $("#spotlightAddPath").value = "";
    $("#spotlightAddFile").value = "";
    state.selectedArchivePath = entry.name;
    refreshBymlSelect(state.selectedPath);
    renderArchiveTools();
    setStatus(`Added ${entry.name} to the in-memory stage copy.`, "success");
  } catch (error) {
    setStatus(`Could not add stage entry: ${error.message || String(error)}`, "error");
  }
});

$("#spotlightApplyPosition").addEventListener("click", () => {
  if (!state.selectedNode) return;
  try {
    const key = state.selectedNode.key;
    const node = state.selectedNode;
    const layer = $("#spotlightZoneLayer").value.trim();
    if (!layer) throw new Error("A scene placement must keep a non-empty layer name.");
    const rotationKey = ["Rotate", "Rotation"].find((field) => getSpotlightVector(node, field));
    const scale = getSpotlightVector(node, "Scale");
    const position = [
      $("#spotlightX").value,
      $("#spotlightY").value || node.position.y,
      $("#spotlightZ").value,
    ].map(Number);
    const rotation = rotationKey
      ? ["#spotlightRotateX", "#spotlightRotateY", "#spotlightRotateZ"].map((selector) => Number($(selector).value))
      : null;
    const scaleValues = scale
      ? ["#spotlightScaleX", "#spotlightScaleY", "#spotlightScaleZ"].map((selector) => Number($(selector).value))
      : null;
    if ([...position, ...(rotation || []), ...(scaleValues || [])].some((value) => !Number.isFinite(value))) {
      throw new Error("Enter finite values for all enabled transform fields.");
    }
    setSpotlightVector(node, node.positionKey, ...position);
    if (rotationKey) setSpotlightVector(node, rotationKey, ...rotation);
    if (scaleValues) setSpotlightVector(node, "Scale", ...scaleValues);
    node.source.LayerConfigName = layer;
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    refreshNodes(key);
    setStatus(node.isZonePlacement
      ? "Zone transform and layer updated in memory. Rebuild BYML before saving the stage."
      : "Object transform and layer updated in memory. Rebuild BYML before saving the stage.", "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#spotlightApplyProperties").addEventListener("click", () => {
  const node = state.selectedNode;
  if (!node) return;
  try {
    const candidate = { ...node, source: structuredClone(node.source) };
    for (const input of $("#spotlightPropertyFields").querySelectorAll("[data-spotlight-property]")) {
      const key = input.dataset.spotlightProperty;
      const current = candidate.source[key];
      const value = input.type === "checkbox"
        ? input.checked
        : input.type === "number"
          ? input.valueAsNumber
          : input.value;
      setSpotlightScalarProperty(candidate, key, value);
      if (typeof current === "number" && !Number.isFinite(value)) {
        throw new TypeError(`${key} must contain a valid number.`);
      }
    }
    Object.assign(node.source, candidate.source);
    const key = node.key;
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    refreshNodes(key);
    setStatus("Placement properties updated in memory. Rebuild BYML before exporting the stage.", "success");
  } catch (error) {
    setStatus(`Could not apply placement properties: ${error.message || String(error)}`, "error");
  }
});

$("#spotlightGroupProperty").addEventListener("change", renderGroupPropertyEditor);
$("#spotlightApplyGroupProperty").addEventListener("click", () => {
  const selection = selectedNodes();
  const key = $("#spotlightGroupProperty").value;
  const property = selection.length > 1
    ? listSpotlightEditableProperties(selection[0]).find((candidate) => candidate.key === key)
    : null;
  if (!property) return;
  const input = $("#spotlightGroupPropertyValue");
  const value = input.type === "checkbox" ? input.checked
    : input.type === "number" ? input.valueAsNumber : input.value;
  try {
    setSpotlightScalarPropertyForGroup(selection, key, value);
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    refreshNodes("", selection[0].source);
    setStatus(`Set ${key} on ${selection.length} selected placements. Rebuild BYML before exporting the stage.`, "success");
  } catch (error) {
    setStatus(`Could not apply ${key} to the selected placements: ${error.message || String(error)}`, "error");
  }
});

$("#spotlightApplyGroupLayer").addEventListener("click", () => {
  const selection = selectedNodes();
  if (selection.length < 2) return;
  const layer = $("#spotlightGroupLayer").value;
  try {
    setSpotlightLayerForGroup(selection, layer);
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    refreshNodes("", selection[0].source);
    setStatus(`Set layer “${layer.trim()}” on ${selection.length} selected placements. Rebuild BYML before exporting the stage.`, "success");
  } catch (error) {
    setStatus(`Could not update the selected layer: ${error.message || String(error)}`, "error");
  }
});

$("#spotlightDuplicate").addEventListener("click", () => {
  if (!state.selectedNode) return;
  try {
    const count = Number($("#spotlightDuplicateCount").value);
    const spacingX = Number($("#spotlightDuplicateX").value);
    const spacingZ = Number($("#spotlightDuplicateZ").value);
    const selection = selectedNodes();
    const copies = selection.length > 1
      ? duplicateSpotlightSelection(selection, count, spacingX, spacingZ)
      : duplicateSpotlightNodes(state.selectedNode, count, spacingX, spacingZ);
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    refreshNodes("", copies.at(-1));
    setStatus(selection.length > 1
      ? `Created ${copies.length} copies of ${selection.length} selected placements with fresh IDs and the chosen X/Z spacing. Rebuild BYML before saving the stage.`
      : `${copies.length} ${state.selectedNode?.isZonePlacement ? "zone" : "placement"} cop${copies.length === 1 ? "y" : "ies"} created with fresh IDs and the chosen X/Z spacing. Rebuild BYML before saving the stage.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#spotlightPlacementTemplate").addEventListener("change", (event) => {
  event.target.dataset.selectedKey = event.target.value;
});

$("#spotlightCreatePlacement").addEventListener("click", () => {
  const selected = state.selectedNode;
  const template = state.nodes.find((node) => node.key === $("#spotlightPlacementTemplate").value);
  if (!selected || !template || template.parentArray !== selected.parentArray) {
    setStatus("Choose an example object from the selected stage list first.", "error");
    return;
  }
  const x = Number($("#spotlightNewPlacementX").value);
  const z = Number($("#spotlightNewPlacementZ").value);
  if (!Number.isFinite(x) || !Number.isFinite(z) ||
      !Number.isFinite(template.position?.x) || !Number.isFinite(template.position?.z)) {
    setStatus("New placement coordinates must be finite numbers.", "error");
    return;
  }
  const expectedIdPrefix = template.isZonePlacement ? "zone" : "obj";
  if (Object.hasOwn(template.source, "Id") &&
      (typeof template.source.Id !== "string" || !new RegExp(`^${expectedIdPrefix}\\d+$`).test(template.source.Id))) {
    setStatus("This object uses an ID format the browser editor cannot safely regenerate; its record was not copied.", "error");
    return;
  }
  try {
    const created = duplicateSpotlightNode(template, x - template.position.x, z - template.position.z);
    state.selectedNodeKeys.clear();
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    refreshNodes("", created);
    setStatus(`Added ${template.label} at X ${x} / Z ${z} using an existing stage object record. Rebuild BYML before exporting.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#spotlightMoveSelected").addEventListener("click", () => {
  const selection = selectedNodes();
  if (selection.length < 2) return;
  try {
    const offsets = ["#spotlightGroupX", "#spotlightGroupY", "#spotlightGroupZ"].map((selector) => $(selector).valueAsNumber);
    if (!offsets.every(Number.isFinite)) throw new Error("Enter finite values for ΔX, ΔY, and ΔZ.");
    const selectedKey = state.selectedNode?.key || "";
    moveSpotlightNodes(selection, ...offsets);
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    refreshNodes(selectedKey);
    setStatus(`Moved ${selection.length} selected placements together. Rebuild BYML before saving the stage.`, "success");
  } catch (error) {
    setStatus(`Could not move selected placements: ${error.message || String(error)}`, "error");
  }
});

$("#spotlightTransformSelected").addEventListener("click", () => {
  const selection = selectedNodes();
  if (selection.length < 2) return;
  try {
    const angle = $("#spotlightGroupRotateY").valueAsNumber;
    const scale = $("#spotlightGroupScaleFactor").valueAsNumber;
    const selectedKey = state.selectedNode?.key || "";
    const result = transformSpotlightSelection(selection, angle, scale);
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    refreshNodes(selectedKey);
    setStatus(
      `Rotated/scaled ${result.transformed} placements around the group center; updated ${result.rotated} yaw and ${result.scaled} object scale vectors. Rebuild BYML before saving.`,
      "success",
    );
  } catch (error) {
    setStatus(`Could not transform selected placements: ${error.message || String(error)}`, "error");
  }
});

$("#spotlightDelete").addEventListener("click", () => {
  const selection = selectedNodes();
  if (!selection.length) return;
  try {
    const wasZone = selection.every((node) => node.isZonePlacement);
    removeSpotlightNodes(selection);
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    setSelectedNodes(null);
    refreshNodes();
    setStatus(wasZone
      ? `Removed ${selection.length} zone placement${selection.length === 1 ? "" : "s"} in memory. Rebuild BYML and save the stage to export.`
      : `Removed ${selection.length} selected placement${selection.length === 1 ? "" : "s"} in memory. Rebuild BYML and save the stage to export.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#spotlightRebuildByml").addEventListener("click", () => {
  try {
    const bytes = commitCurrentByml();
    refreshNodes(state.selectedNode?.key || "");
    setStatus(`Rebuilt ${state.selectedPath} (${bytes.length.toLocaleString()} bytes).`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#spotlightApplyJson").addEventListener("click", () => {
  try {
    const root = JSON.parse($("#spotlightJson").value);
    const bytes = rebuildSpotlightByml(root, state.metadata);
    state.root = root;
    state.baselineJson = JSON.stringify(root);
    recordHistory();
    if (state.archive) state.replacements.set(state.selectedPath, bytes);
    if (state.directFile) state.directFile.data = bytes;
    refreshNodes();
    setStatus("Structured BYML edits applied. Save the rebuilt BYML or stage archive to export.", "success");
  } catch (error) {
    setStatus(`Could not apply BYML JSON: ${error.message || String(error)}`, "error");
  }
});

$("#spotlightDownloadByml").addEventListener("click", () => {
  try {
    const bytes = commitCurrentByml();
    const name = state.selectedPath.replace(/\.(byml|byaml)$/i, ".edited.byml");
    download(bytes, name);
    setStatus("Downloaded a rebuilt BYML copy. The original file was left unchanged.", "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#spotlightPlacementSearch").addEventListener("input", renderPlacementBrowser);
$("#spotlightDatabaseSearch").addEventListener("input", renderSpotlightDatabaseSearch);

$("#spotlightSave").addEventListener("click", () => {
  try {
    if (!state.archive) throw new Error("Open a SARC/SZS stage archive to save the full stage.");
    commitCurrentByml();
    const bytes = rebuildSpotlightArchive(state.archive, state.replacements);
    const base = state.archive.fileName.replace(/\.(szs|sarc)$/i, "") || "stage";
    download(bytes, `${base}.browser-edited${/\.szs$/i.test(state.archive.fileName) ? ".szs" : ".sarc"}`);
    setStatus("Saved a rebuilt stage archive. The original was left unchanged.", "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#spotlightZoom").addEventListener("input", (event) => {
  state.zoom = Number(event.target.value);
  draw();
});

$("#spotlightFit").addEventListener("click", () => {
  state.zoom = 1;
  $("#spotlightZoom").value = "1";
  draw();
});

$("#spotlightPathSequence").addEventListener("change", (event) => {
  state.selectedSequenceKey = event.target.value;
  state.selectedSequencePoint = 0;
  state.selectedNode = null;
  renderPathTools();
  syncControls();
  draw();
});

$("#spotlightPathPoint").addEventListener("change", (event) => {
  state.selectedSequencePoint = Number(event.target.value) || 0;
  state.selectedNode = null;
  renderPathTools();
  syncControls();
  draw();
});

$("#spotlightPathTemplate").addEventListener("change", (event) => {
  $("#spotlightPathTemplatePoints").disabled = event.target.value !== "circle";
});

$("#spotlightAppendPathTemplate").addEventListener("click", () => {
  const sequence = selectedSequence();
  if (!sequence) return;
  const shape = $("#spotlightPathTemplate").value;
  try {
    const result = appendSpotlightSequenceShape(
      sequence,
      shape,
      $("#spotlightPathTemplatePoints").value,
      $("#spotlightPathTemplateSize").value,
    );
    state.selectedSequencePoint = result.firstIndex + result.count - 1;
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    refreshNodes();
    setStatus(`Appended ${shape} path points to ${sequence.label}. Rebuild BYML before exporting the stage.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#spotlightApplyPathPoint").addEventListener("click", () => {
  const sequence = selectedSequence();
  if (!sequence) return;
  const index = state.selectedSequencePoint;
  const current = sequence.coordinates[index];
  try {
    setSpotlightSequencePoint(
      sequence,
      index,
      $("#spotlightPathX").value,
      current.hasY ? $("#spotlightPathY").value : current.y,
      $("#spotlightPathZ").value,
    );
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    refreshNodes();
    setStatus(`Updated point ${index + 1} in ${sequence.label}. Rebuild BYML before exporting the stage.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#spotlightAddPathPoint").addEventListener("click", () => {
  const sequence = selectedSequence();
  if (!sequence) return;
  try {
    state.selectedSequencePoint = addSpotlightSequencePoint(sequence);
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    refreshNodes();
    setStatus(`Added a point to ${sequence.label}. Rebuild BYML before exporting the stage.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#spotlightInsertPathPoint").addEventListener("click", () => {
  const sequence = selectedSequence();
  if (!sequence) return;
  try {
    state.selectedSequencePoint = insertSpotlightSequencePoint(
      sequence,
      state.selectedSequencePoint,
    );
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    refreshNodes();
    setStatus(`Inserted a point after the selection in ${sequence.label}. Rebuild BYML before exporting the stage.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

function moveSelectedPathPoint(offset) {
  const sequence = selectedSequence();
  if (!sequence) return;
  const destination = state.selectedSequencePoint + offset;
  try {
    state.selectedSequencePoint = moveSpotlightSequencePoint(
      sequence,
      state.selectedSequencePoint,
      destination,
    );
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    refreshNodes();
    setStatus(`Moved the selected point to position ${destination + 1} in ${sequence.label}. Rebuild BYML before exporting the stage.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
}

$("#spotlightMovePathPointUp").addEventListener("click", () => moveSelectedPathPoint(-1));
$("#spotlightMovePathPointDown").addEventListener("click", () => moveSelectedPathPoint(1));

$("#spotlightDeletePathPoint").addEventListener("click", () => {
  const sequence = selectedSequence();
  if (!sequence) return;
  try {
    removeSpotlightSequencePoint(sequence, state.selectedSequencePoint);
    state.selectedSequencePoint = Math.min(state.selectedSequencePoint, sequence.points.length - 1);
    recordHistory();
    $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
    refreshNodes();
    setStatus(`Removed a point from ${sequence.label}. Rebuild BYML before exporting the stage.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#spotlightUndo").addEventListener("click", () => restoreHistory(state.history.index - 1));
$("#spotlightRedo").addEventListener("click", () => restoreHistory(state.history.index + 1));

window.addEventListener("keydown", (event) => {
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA)$/.test(target.tagName))) return;
  if (target === canvas && (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "a") {
    event.preventDefault();
    const placements = state.nodes.filter((node) => Array.isArray(node.parentArray));
    setSelectedNodes(placements);
    syncControls();
    draw();
    setStatus(`Selected all ${placements.length} scene placements.`, "success");
    return;
  }
  if (target === canvas && event.key === "Escape" && state.selectedNodeKeys.size) {
    event.preventDefault();
    setSelectedNodes([]);
    syncControls();
    draw();
    setStatus("Selection cleared.", "success");
    return;
  }
  if (target === canvas && !event.ctrlKey && !event.metaKey && !event.altKey) {
    const selection = selectedNodes();
    if ((event.key === "Delete" || event.key === "Backspace") && selection.length) {
      event.preventDefault();
      $("#spotlightDelete").click();
      return;
    }
    const step = event.shiftKey ? 10 : 1;
    const offset = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    }[event.key];
    if (offset && selection.length) {
      event.preventDefault();
      try {
        const selectedKey = state.selectedNode?.key || "";
        moveSpotlightNodes(selection, offset[0], 0, offset[1]);
        recordHistory();
        $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
        refreshNodes(selectedKey);
        setStatus(`Nudged ${selection.length} selected placement${selection.length === 1 ? "" : "s"} by ${step}. Undo is available.`, "success");
      } catch (error) {
        setStatus(`Could not nudge placement: ${error.message || String(error)}`, "error");
      }
      return;
    }
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === "z" && event.shiftKey) {
    event.preventDefault();
    restoreHistory(state.history.index + 1);
  } else if (key === "z") {
    event.preventDefault();
    restoreHistory(state.history.index - 1);
  } else if (key === "y") {
    event.preventDefault();
    restoreHistory(state.history.index + 1);
  }
});

canvas.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || !state.nodes.length) return;
  canvas.focus({ preventScroll: true });
  const bounds = canvas.getBoundingClientRect();
  const x = event.clientX - bounds.left;
  const y = event.clientY - bounds.top;
  const { nodeHit, nodeDistance, pathHit } = hitTestScene(x, y, bounds);
  if (!nodeHit || (pathHit && pathHit.distance < nodeDistance)) return;
  if (!state.selectedNodeKeys.has(nodeHit.key)) {
    setSelectedNodes(nodeHit);
    syncControls();
    draw();
  }
  const view = fitNodes();
  placementDrag = {
    pointerId: event.pointerId,
    startX: x,
    startY: y,
    view,
    lastDx: 0,
    lastDz: 0,
    active: false,
  };
  canvas.setPointerCapture(event.pointerId);
  event.preventDefault();
});

canvas.addEventListener("pointermove", (event) => {
  if (!placementDrag || placementDrag.pointerId !== event.pointerId) return;
  const bounds = canvas.getBoundingClientRect();
  const x = event.clientX - bounds.left;
  const y = event.clientY - bounds.top;
  if (!placementDrag.active && Math.hypot(x - placementDrag.startX, y - placementDrag.startY) < 3) return;
  placementDrag.active = true;
  const desiredOffset = spotlightCanvasDragOffset(
    x - placementDrag.startX,
    y - placementDrag.startY,
    placementDrag.view.scale,
  );
  const dx = desiredOffset.x - placementDrag.lastDx;
  const dz = desiredOffset.z - placementDrag.lastDz;
  if (!dx && !dz) return;
  try {
    const selectedKey = state.selectedNode?.key || "";
    moveSpotlightNodes(selectedNodes(), dx, 0, dz);
    placementDrag.lastDx = desiredOffset.x;
    placementDrag.lastDz = desiredOffset.z;
    refreshNodes(selectedKey);
    setStatus(`Moved ${selectedNodes().length} placement${selectedNodes().length === 1 ? "" : "s"} on the scene canvas.`, "success");
  } catch (error) {
    setStatus(`Could not move placement: ${error.message || String(error)}`, "error");
  }
});

function finishPlacementDrag(event) {
  if (!placementDrag || (event && placementDrag.pointerId !== event.pointerId)) return;
  const moved = placementDrag.active && (placementDrag.lastDx !== 0 || placementDrag.lastDz !== 0);
  placementDrag = null;
  if (!moved) return;
  recordHistory();
  $("#spotlightJson").value = JSON.stringify(state.root, null, 2);
  syncControls();
  draw();
  setStatus(`Moved ${selectedNodes().length} selected placement${selectedNodes().length === 1 ? "" : "s"}. Undo is available; rebuild BYML to export.`, "success");
}
canvas.addEventListener("pointerup", finishPlacementDrag);
canvas.addEventListener("pointercancel", finishPlacementDrag);

canvas.addEventListener("click", (event) => {
  const bounds = canvas.getBoundingClientRect();
  const x = event.clientX - bounds.left;
  const y = event.clientY - bounds.top;
  const { nodeHit, nodeDistance, pathHit } = hitTestScene(x, y, bounds);
  if (pathHit && (!nodeHit || pathHit.distance < nodeDistance)) {
    setSelectedNodes(null);
    state.selectedSequenceKey = pathHit.sequence.key;
    state.selectedSequencePoint = pathHit.index;
    renderPathTools();
  } else if (nodeHit) {
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    const current = selectedNodes();
    if (additive) {
      const selection = new Map(current.map((node) => [node.key, node]));
      if (selection.has(nodeHit.key)) selection.delete(nodeHit.key);
      else selection.set(nodeHit.key, nodeHit);
      setSelectedNodes([...selection.values()]);
    } else if (current.length > 1 && state.selectedNodeKeys.has(nodeHit.key)) {
      setSelectedNodes([...current.filter((node) => node.key !== nodeHit.key), nodeHit]);
    } else {
      setSelectedNodes(nodeHit);
    }
  } else {
    setSelectedNodes(null);
  }
  syncControls();
  draw();
});

window.addEventListener("resize", draw);
