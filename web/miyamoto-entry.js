import "./miyamoto-browser.css";
import {
  duplicateMiyamotoArea,
  duplicateMiyamotoPlacements,
  moveMiyamotoPlacements,
  moveMiyamotoObjectsToLayer,
  moveMiyamotoSpritesToLayer,
  setMiyamotoObjectDimensions,
  setMiyamotoSpritesInitialState,
  setMiyamotoSpritesZoneId,
  updateMiyamotoZone,
  updateMiyamotoBounds,
  updateMiyamotoEntrance,
  addMiyamotoEntrance,
  deleteMiyamotoEntrance,
  readMiyamotoEventFlags,
  updateMiyamotoEventFlag,
  updateMiyamotoRawCourseBlock,
  parseMiyamotoLevel,
  removeMiyamotoPlacements,
  rebuildMiyamotoSZS,
  selectMiyamotoShapesInRect,
} from "./miyamoto-core.js";
import { filterMiyamotoSprites, getMiyamotoSpriteCategories } from "./miyamoto-catalog.js";
import {
  getMiyamotoSpriteParameterDescriptors,
  readMiyamotoSpriteParameter,
  writeMiyamotoSpriteParameter,
  writeMiyamotoSpriteParameterToGroup,
} from "./miyamoto-sprite-parameters.js";
import { createEditorHistory } from "./editor-history.js";
import spriteCatalog from "./miyamoto-sprite-catalog.json";
import spriteParameters from "./miyamoto-sprite-parameters.json";
import { getMiyamotoSpriteArtworkNames, indexMiyamotoSpriteArtworkFiles } from "./miyamoto-sprite-artwork.js";

const $ = (selector) => document.querySelector(selector);
const canvas = $("#miyamotoCanvas");
const context = canvas.getContext("2d");
const state = {
  level: null,
  area: null,
  layer: 0,
  mode: "objects",
  pendingSpriteType: 0,
  selected: null,
  selectedIds: new Set(),
  zoom: 1,
  panX: 28,
  panY: 28,
  drag: null,
  shapes: [],
  history: createEditorHistory(),
  spriteArtworkFiles: new Map(),
  spriteArtworkImages: new Map(),
  spriteArtworkObjectUrls: new Set(),
};
const fields = {
  tileset: $("#miyamotoTileset"),
  type: $("#miyamotoType"),
  x: $("#miyamotoX"),
  y: $("#miyamotoY"),
  width: $("#miyamotoWidth"),
  height: $("#miyamotoHeight"),
  data: $("#miyamotoData"),
  initialState: $("#miyamotoInitialState"),
  zoneId: $("#miyamotoSpriteZoneId"),
  speed: $("#miyamotoSpeed"),
  acceleration: $("#miyamotoAcceleration"),
  delay: $("#miyamotoDelay"),
};
const COLORS = ["#50c4a0", "#72a8f2", "#efa762", "#d88bf1"];
const MUSIC_TRACKS = [
  "CRASH", "Overworld", "Underground", "Underwater", "Athletic", "Ghost House", "Desert",
  "Snow Overworld", "Lava/Volcano", "Tower", "Castle", "Airship", "Bonus Room",
  "Bowser Boss Room", "Tower Boss Room", "Castle Boss Room", "Toad House", "Bowser Jr. Battle",
  "Forest/Jungle", "Ambush", "Beach", "Lava/Volcano Cave", "Purple Toad House", "Credits",
  "Pre-Castle Boss Area", "Bowser Boss Room (Duplicate)", "Big Bowser Boss Room",
  "Princess Peach's Room", "Final Castle",
];
const SOUND_MODULATIONS = [
  "Normal", "Wall Echo", "Room Echo", "Double Echo", "Cave Echo", "Underwater Echo",
  "Triple Echo", "High Pitch Echo", "Tinny Echo", "Flat", "Dull", "Hollow Echo",
  "Rich", "Triple Underwater", "Ring Echo",
];
const spriteDefinitions = new Map(spriteCatalog.sprites.map((sprite) => [sprite.id, sprite]));
const spriteParameterDefinitions = new Map(spriteParameters.sprites.map((sprite) => [sprite.id, sprite]));
const spriteSearchValues = new Map();
const spriteCategory = $("#miyamotoSpriteCategory");
for (const category of getMiyamotoSpriteCategories(spriteCatalog.sprites)) {
  const option = document.createElement("option");
  option.value = category;
  option.textContent = category;
  spriteCategory.append(option);
}

function renderSpriteDatalist() {
  const category = spriteCategory.value;
  const datalist = $("#miyamotoSpriteList");
  datalist.replaceChildren();
  for (const sprite of filterMiyamotoSprites(spriteCatalog.sprites, category)) {
    const value = `${sprite.name} (#${sprite.id})`;
    spriteSearchValues.set(value, sprite);
    const option = document.createElement("option");
    option.value = value;
    datalist.append(option);
  }
}

renderSpriteDatalist();

function spriteDescription(id) {
  const definition = spriteDefinitions.get(Number(id));
  const description = definition
    ? `${definition.name} · ID ${definition.id}${definition.categories.length ? ` · ${definition.categories.slice(0, 2).join(", ")}` : ""}${definition.notes ? `\n${definition.notes}` : ""}`
    : `Unknown sprite ID ${id}; raw record values will still be preserved.`;
  if (!state.spriteArtworkFiles.size) return description;
  const imageName = getMiyamotoSpriteArtworkNames(id)
    .find((name) => state.spriteArtworkFiles.has(name.toLocaleLowerCase()));
  return `${description}\nArtwork preview: ${imageName ? "loaded" : "not available in the selected folder"}`;
}

function spriteArtworkImage(spriteId) {
  const imageName = getMiyamotoSpriteArtworkNames(spriteId)
    .find((name) => state.spriteArtworkFiles.has(name.toLocaleLowerCase()));
  if (!imageName) return null;
  const key = imageName.toLocaleLowerCase();
  const cached = state.spriteArtworkImages.get(key);
  if (cached) return cached.complete && cached.naturalWidth ? cached : null;
  const imageFile = state.spriteArtworkFiles.get(key);
  if (!imageFile) return null;
  const image = new Image();
  const objectUrl = URL.createObjectURL(imageFile);
  state.spriteArtworkObjectUrls.add(objectUrl);
  state.spriteArtworkImages.set(key, image);
  image.onload = () => draw();
  image.onerror = () => {
    URL.revokeObjectURL(objectUrl);
    state.spriteArtworkObjectUrls.delete(objectUrl);
    state.spriteArtworkImages.delete(key);
    draw();
  };
  image.src = objectUrl;
  return null;
}

function loadSpriteArtworkFiles(files) {
  const indexed = indexMiyamotoSpriteArtworkFiles(files);
  for (const url of state.spriteArtworkObjectUrls) URL.revokeObjectURL(url);
  state.spriteArtworkObjectUrls.clear();
  state.spriteArtworkImages.clear();
  state.spriteArtworkFiles = indexed.files;
  $("#miyamotoSpriteArtworkInfo").textContent =
    `Matched ${indexed.matchedImages}/${indexed.mappedImages} referenced PNGs for ${indexed.spriteTypeCount} sprite types. Files stay in this browser.`;
  if (state.mode === "sprites" && state.selected) {
    $("#miyamotoSpriteInfo").textContent = spriteDescription(state.selected.type);
  }
  draw();
  return indexed;
}

function renderSpriteParameterEditor(sprite, selectedSprites = sprite ? [sprite] : []) {
  const panel = $("#miyamotoSpriteParameterPanel");
  const fieldsContainer = $("#miyamotoSpriteParameterFields");
  const info = $("#miyamotoSpriteParameterInfo");
  fieldsContainer.replaceChildren();
  const mixedTypes = selectedSprites.some((selected) => Number(selected.type) !== Number(sprite?.type));
  if (selectedSprites.length > 1 && mixedTypes) {
    panel.hidden = false;
    info.textContent = "Select sprites of one type to edit their shared parameter settings together.";
    return;
  }
  const definition = sprite ? spriteParameterDefinitions.get(Number(sprite.type)) : null;
  if (!sprite || !definition?.controls?.length) {
    panel.hidden = true;
    return;
  }
  const { parameters, unsupportedCount } = getMiyamotoSpriteParameterDescriptors(definition);
  panel.hidden = false;
  for (const parameter of parameters) {
    const label = document.createElement("label");
    const caption = document.createElement("span");
    caption.textContent = `${parameter.title || "Sprite setting"} · nybble ${parameter.nybble}`;
    label.append(caption);
    let input;
    if (parameter.kind === "checkbox") {
      input = document.createElement("input");
      input.type = "checkbox";
      const values = selectedSprites.map((selected) => readMiyamotoSpriteParameter(selected, parameter));
      input.checked = values[0];
      input.indeterminate = values.some((value) => value !== values[0]);
    } else if (parameter.kind === "list") {
      input = document.createElement("select");
      const values = selectedSprites.map((selected) => readMiyamotoSpriteParameter(selected, parameter));
      const mixed = values.some((value) => value !== values[0]);
      const current = values[0];
      if (mixed) {
        const mixedOption = document.createElement("option");
        mixedOption.value = "";
        mixedOption.textContent = "Mixed values — choose an option";
        mixedOption.selected = true;
        mixedOption.disabled = true;
        input.append(mixedOption);
      }
      const hasCurrent = parameter.entries.some((entry) => Number(entry.value) === current);
      if (!mixed && !hasCurrent) {
        const unknown = document.createElement("option");
        unknown.value = String(current);
        unknown.textContent = `Unlisted source value ${current} (preserved)`;
        unknown.selected = true;
        unknown.disabled = true;
        input.append(unknown);
      }
      for (const entry of parameter.entries) {
        const option = document.createElement("option");
        option.value = entry.value;
        option.textContent = `${entry.value} · ${entry.text || "Option"}`;
        input.append(option);
      }
      input.value = mixed ? "" : String(current);
    } else {
      input = document.createElement("input");
      input.type = "number";
      input.min = "0";
      input.max = String(parameter.maximum);
      input.step = "1";
      const values = selectedSprites.map((selected) => readMiyamotoSpriteParameter(selected, parameter));
      const mixed = values.some((value) => value !== values[0]);
      input.value = mixed ? "" : String(values[0]);
      if (mixed) input.placeholder = "Mixed values";
    }
    input.addEventListener("change", () => {
      try {
        if (parameter.kind !== "checkbox" && input.value === "") return;
        if (selectedSprites.length > 1) {
          writeMiyamotoSpriteParameterToGroup(selectedSprites, parameter,
            parameter.kind === "checkbox" ? input.checked : input.value);
          setSelection(selectedSprites);
        } else {
          writeMiyamotoSpriteParameter(sprite, parameter,
            parameter.kind === "checkbox" ? input.checked : input.value);
        }
        recordHistory();
        syncInspector();
        draw();
        setStatus(`Updated ${parameter.title || "sprite setting"} for ${definition.name}${selectedSprites.length > 1 ? ` on ${selectedSprites.length} selected sprites` : ""}.`, "success");
      } catch (error) {
        syncInspector();
        setStatus(error.message || String(error), "error");
      }
    });
    label.append(input);
    if (parameter.comment) {
      const note = document.createElement("small");
      note.textContent = parameter.comment.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
      label.append(note);
    }
    fieldsContainer.append(label);
  }
  info.textContent = parameters.length
    ? `${parameters.length} safe settings shown${selectedSprites.length > 1 ? ` for ${selectedSprites.length} same-type sprites` : ""}.${unsupportedCount ? ` ${unsupportedCount} complex or overlapping source fields are left read-only.` : ""}`
    : "The source contains complex or overlapping fields that this browser editor will not guess at.";
}

function setStatus(message, kind = "") {
  const status = $("#miyamotoStatus");
  status.textContent = message;
  status.className = `miyamoto-status ${kind}`;
}

function activeObjects() {
  if (state.mode === "sprites") {
    return state.area?.sprites.filter((sprite) => sprite.layer === state.layer) || [];
  }
  if (state.mode === "paths") {
    return state.area?.paths.flatMap((path) => path.nodes) || [];
  }
  return state.area?.layers[state.layer] || [];
}

function selectedPlacements() {
  return activeObjects().filter((object) => state.selectedIds.has(object.id));
}

function setSelection(objects) {
  const list = Array.isArray(objects) ? objects.filter(Boolean) : objects ? [objects] : [];
  state.selected = list.at(-1) || null;
  state.selectedIds = new Set(list.map((object) => object.id));
}

function setEditorEnabled(enabled) {
  for (const selector of [
    "#miyamotoSave", "#miyamotoArea", "#miyamotoLayer", "#miyamotoMode", "#miyamotoAdd",
    "#miyamotoDelete", "#miyamotoDuplicatePlacement", "#miyamotoCopyCount", "#miyamotoCopyX",
    "#miyamotoCopyY", "#miyamotoSpriteLayerTarget", "#miyamotoApplySpriteLayer",
    "#miyamotoObjectLayerTarget", "#miyamotoApplyObjectLayer", "#miyamotoGroupWidth",
    "#miyamotoGroupHeight", "#miyamotoApplyObjectSize",
    "#miyamotoZoom", "#miyamotoFit", "#miyamotoSnap",
    "#miyamotoZoneSelect", "#miyamotoZoneX", "#miyamotoZoneY", "#miyamotoZoneWidth",
    "#miyamotoZoneHeight", "#miyamotoZoneCameraMode", "#miyamotoZoneCameraZoom",
    "#miyamotoZoneCameraTrack", "#miyamotoZoneMusicSelect", "#miyamotoZoneMusic",
    "#miyamotoZoneSfxMode", "#miyamotoZoneBoss", "#miyamotoZoneType",
    "#miyamotoZoneSpotlight", "#miyamotoZoneFullDark", "#miyamotoApplyZone",
    "#miyamotoBoundUpper", "#miyamotoBoundLower", "#miyamotoBoundUpper2", "#miyamotoBoundLower2",
    "#miyamotoBoundZoomAdjust", "#miyamotoBoundUpperAdjust", "#miyamotoBoundLowerAdjust",
    "#miyamotoBoundUpwardScrolling", "#miyamotoApplyBounds",
    "#miyamotoEntranceSelect", "#miyamotoEntranceX", "#miyamotoEntranceY",
    "#miyamotoEntranceDestArea", "#miyamotoEntranceDestId", "#miyamotoEntranceType",
    "#miyamotoEntrancePlayers", "#miyamotoEntranceCameraX", "#miyamotoEntranceCameraY",
    "#miyamotoEntranceDistance", "#miyamotoEntranceSettings", "#miyamotoEntranceOtherId",
    "#miyamotoEntranceCoinOrder", "#miyamotoEntrancePathId", "#miyamotoEntrancePathNode",
    "#miyamotoEntranceTransition", "#miyamotoApplyEntrance",
    "#miyamotoAddEntrance", "#miyamotoDeleteEntrance",
  ]) {
    $(selector).disabled = !enabled;
  }
  $("#miyamotoDuplicateArea").disabled = !enabled || state.level.areas.length >= 4;
  $("#miyamotoEmpty").hidden = enabled;
  updateHistoryControls();
}

function updateHistoryControls() {
  $("#miyamotoUndo").disabled = !state.level || !state.history.canUndo;
  $("#miyamotoRedo").disabled = !state.level || !state.history.canRedo;
}

function resetHistory() {
  if (state.level) state.history.reset(state.level.areas);
  updateHistoryControls();
}

function recordHistory() {
  if (!state.level) return;
  state.history.push(state.level.areas);
  updateHistoryControls();
}

function restoreHistory(index) {
  if (!state.level) return;
  const areaNumber = state.area?.areaNumber;
  const selectedIds = new Set(state.selectedIds);
  const areas = state.history.moveTo(index);
  if (!areas) return;
  state.level.areas = areas;
  syncAreaSelect(areaNumber);
  if (state.area) {
    setSelection(activeObjects().filter((object) => selectedIds.has(object.id)));
  } else {
    setSelection(null);
  }
  $("#miyamotoDuplicateArea").disabled = !state.level || state.level.areas.length >= 4;
  syncInspector();
  draw();
  updateHistoryControls();
  setStatus(state.history.canRedo ? "Edit undone. You can redo this change." : "Edit restored.", "success");
}

function syncAreaSelect(selectedAreaNumber = null) {
  const select = $("#miyamotoArea");
  select.replaceChildren();
  for (const area of state.level.areas) {
    const option = document.createElement("option");
    option.value = String(area.areaNumber);
    option.textContent = `Area ${area.areaNumber}`;
    select.append(option);
  }
  state.area = state.level.areas.find((area) => area.areaNumber === selectedAreaNumber) || state.level.areas[0] || null;
  if (state.area) select.value = String(state.area.areaNumber);
  $("#miyamotoDuplicateArea").disabled = state.level.areas.length >= 4;
}

function syncInspector() {
  const object = state.selected;
  const selectedCount = selectedPlacements().length;
  const multiSelected = selectedCount > 1;
  const isSprite = state.mode === "sprites";
  const isPath = state.mode === "paths";
  document.querySelectorAll(".miyamoto-object-only").forEach((element) => { element.hidden = isSprite || isPath; });
  document.querySelectorAll(".miyamoto-sprite-only").forEach((element) => { element.hidden = !isSprite; });
  document.querySelectorAll(".miyamoto-object-group-only").forEach((element) => {
    element.hidden = isSprite || isPath || selectedCount < 2;
  });
  document.querySelectorAll(".miyamoto-path-only").forEach((element) => { element.hidden = !isPath; });
  document.querySelectorAll(".miyamoto-type-only").forEach((element) => { element.hidden = isPath; });
  document.querySelectorAll(".miyamoto-layer-only").forEach((element) => { element.hidden = isPath; });
  $("#miyamotoTypeLabel").textContent = isSprite ? "Sprite ID" : "Object type";
  $("#miyamotoLayer").previousElementSibling.textContent = isSprite ? "Sprite layer" : "Object layer";
  $("#miyamotoAdd").textContent = isPath ? (object ? "Add node" : "Add path") : isSprite ? "Add sprite" : "Add object";
  $("#miyamotoDelete").textContent = selectedCount > 1 ? `Delete selected (${selectedCount})` : isPath ? "Delete node" : "Delete";
  $("#miyamotoAdd").disabled = !state.area;
  fields.type.min = "0";
  fields.type.max = isSprite ? "65535" : "255";
  fields.x.min = fields.y.min = isSprite || isPath ? "0" : "-32768";
  fields.x.max = fields.y.max = isSprite || isPath ? "65535" : "32767";
  $("#miyamotoDelete").disabled = !selectedCount;
  const canDuplicate = selectedCount > 0 && Boolean(state.area);
  $("#miyamotoDuplicatePlacement").disabled = !canDuplicate;
  $("#miyamotoSpriteLayerTarget").disabled = !isSprite || !selectedCount;
  $("#miyamotoApplySpriteLayer").disabled = !isSprite || !selectedCount;
  $("#miyamotoObjectLayerTarget").disabled = isSprite || isPath || !selectedCount;
  $("#miyamotoApplyObjectLayer").disabled = isSprite || isPath || !selectedCount;
  const selectedObjects = !isSprite && !isPath ? selectedPlacements() : [];
  const groupWidths = new Set(selectedObjects.map((placement) => placement.width));
  const groupHeights = new Set(selectedObjects.map((placement) => placement.height));
  $("#miyamotoGroupWidth").value = selectedCount > 1 && groupWidths.size === 1 ? String(selectedObjects[0].width) : "";
  $("#miyamotoGroupHeight").value = selectedCount > 1 && groupHeights.size === 1 ? String(selectedObjects[0].height) : "";
  $("#miyamotoGroupWidth").placeholder = groupWidths.size > 1 ? "Mixed" : "Width";
  $("#miyamotoGroupHeight").placeholder = groupHeights.size > 1 ? "Mixed" : "Height";
  $("#miyamotoGroupWidth").disabled = isSprite || isPath || selectedCount < 2;
  $("#miyamotoGroupHeight").disabled = isSprite || isPath || selectedCount < 2;
  $("#miyamotoApplyObjectSize").disabled = isSprite || isPath || selectedCount < 2;
  $("#miyamotoApplySpriteInitialState").disabled = !isSprite || !selectedCount;
  $("#miyamotoApplySpriteZoneId").disabled = !isSprite || !selectedCount;
  $("#miyamotoCopyCount").disabled = !canDuplicate;
  $("#miyamotoCopyX").disabled = !canDuplicate;
  $("#miyamotoCopyY").disabled = !canDuplicate;
  $("#miyamotoDuplicatePlacement").textContent = multiSelected ? `Duplicate selected group (${selectedCount})` : "Duplicate selected";
  $("#miyamotoSpriteSearch").disabled = !state.level || !isSprite;
  spriteCategory.disabled = !state.level || !isSprite;
  const editableFields = isPath ? new Set(["x", "y", "speed", "acceleration", "delay"])
    : isSprite ? new Set(["type", "x", "y", "initialState", "zoneId"])
      : new Set(["tileset", "type", "x", "y", "width", "height", "data"]);
  for (const [field, input] of Object.entries(fields)) {
    input.disabled = !object || multiSelected || !editableFields.has(field);
  }
  $("#miyamotoPathLoops").disabled = !isPath || !object || multiSelected;
  $("#miyamotoPathLoops").checked = isPath && Boolean(state.area?.paths.find((path) => path.id === object?.pathId)?.loops);
  $("#miyamotoSelection").textContent = multiSelected
    ? `${selectedCount} placements selected · use Delete selected to remove them`
    : object
    ? isSprite
      ? `${spriteDefinitions.get(object.type)?.name || `Sprite ${object.type}`} · ID ${object.type} · layer ${object.layer} · (${object.x}, ${object.y})`
      : isPath
        ? `Path ${object.pathId} · node ${object.nodeIndex + 1} · (${object.x}, ${object.y})`
        : `Layer ${state.layer} · tileset ${object.tileset}, type ${object.type} · ${activeObjects().length.toLocaleString()} objects`
    : isSprite
      ? `Layer ${state.layer} · ${activeObjects().length.toLocaleString()} sprites · click a marker to edit`
      : isPath
        ? `${activeObjects().length.toLocaleString()} path nodes · click a marker to edit`
        : `Layer ${state.layer} · ${activeObjects().length.toLocaleString()} objects · click a rectangle to edit`;
  const catalogId = isSprite ? (object?.type ?? state.pendingSpriteType) : null;
  if (isSprite && object) {
    if (!multiSelected) {
      const definition = spriteDefinitions.get(catalogId);
      $("#miyamotoSpriteSearch").value = definition ? `${definition.name} (#${definition.id})` : "";
      $("#miyamotoSpriteInfo").textContent = spriteDescription(catalogId);
    }
    renderSpriteParameterEditor(object, multiSelected ? selectedPlacements() : [object]);
  } else {
    $("#miyamotoSpriteParameterPanel").hidden = true;
  }
  if (isPath) {
    const path = state.area?.paths.find((candidate) => candidate.id === object?.pathId);
    $("#miyamotoPathInfo").textContent = object
      ? `Path ${object.pathId} · node ${object.nodeIndex + 1} of ${path?.nodes.length || 0} · ${path?.loops ? "looping" : "open"}`
      : `${activeObjects().length.toLocaleString()} path nodes · drag a marker or edit its coordinates`;
  }
  renderRawCourseBlockTools();
  renderZoneEditor();
  renderEntranceEditor();
  renderEventFlags();
  if (!object) return;
  for (const [field, input] of Object.entries(fields)) {
    if (field in object) input.value = String(object[field]);
  }
}

function renderZoneEditor() {
  const area = state.area;
  const panel = $("#miyamotoZoneEditor");
  const select = $("#miyamotoZoneSelect");
  panel.hidden = !area;
  select.replaceChildren();
  const zones = area?.zones || [];
  zones.forEach((zone, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = `Zone ${index + 1} · ${zone.width} × ${zone.height}`;
    select.append(option);
  });
  const previous = Number(select.dataset.zoneIndex);
  const selectedIndex = Number.isInteger(previous) && previous >= 0 && previous < zones.length ? previous : 0;
  select.value = zones.length ? String(selectedIndex) : "";
  select.dataset.zoneIndex = select.value;
  const zone = zones[selectedIndex];
  for (const [selector, value] of [
    ["#miyamotoZoneX", zone?.x],
    ["#miyamotoZoneY", zone?.y],
    ["#miyamotoZoneWidth", zone?.width],
    ["#miyamotoZoneHeight", zone?.height],
    ["#miyamotoZoneCameraMode", zone?.cameraMode],
    ["#miyamotoZoneCameraZoom", zone?.cameraZoom],
    ["#miyamotoZoneCameraTrack", zone?.cameraTrack],
    ["#miyamotoZoneMusic", zone?.music],
    ["#miyamotoZoneType", zone?.type],
  ]) {
    const input = $(selector);
    input.value = value === undefined ? "" : String(value);
    input.disabled = !zone;
  }
  const cameraMode = $("#miyamotoZoneCameraMode");
  cameraMode.querySelectorAll("[data-preserved-value]").forEach((option) => option.remove());
  if (zone && !Array.from(cameraMode.options).some((option) => option.value === String(zone.cameraMode))) {
    const preserved = document.createElement("option");
    preserved.value = String(zone.cameraMode);
    preserved.textContent = `${zone.cameraMode} · Preserve source value`;
    preserved.dataset.preservedValue = "true";
    cameraMode.append(preserved);
  }
  cameraMode.value = zone ? String(zone.cameraMode) : "";
  setZoneScreenHeightOptions(cameraMode.value, zone?.cameraZoom);
  setZoneMusicOptions(zone?.music);
  setZoneSfxOptions(zone?.sfxMode);
  $("#miyamotoZoneBoss").checked = Boolean(zone?.sfxMode & 0x0f);
  $("#miyamotoZoneBoss").disabled = !zone;
  $("#miyamotoZoneSpotlight").checked = Boolean(zone?.visibility & 0x10);
  $("#miyamotoZoneFullDark").checked = Boolean(zone?.visibility & 0x20);
  $("#miyamotoZoneSpotlight").disabled = !zone;
  $("#miyamotoZoneFullDark").disabled = !zone;
  const boundIndex = zone ? (area.cameraBounds || []).findIndex((bound) => bound.id === zone.boundId) : -1;
  const bound = boundIndex >= 0 ? area.cameraBounds[boundIndex] : null;
  const boundSummary = $("#miyamotoBoundSummary");
  boundSummary.textContent = bound
    ? `Record ${boundIndex + 1} · ID ${bound.id}${area.zones.filter((candidate) => candidate.boundId === bound.id).length > 1
      ? " · shared by multiple zones; edits affect every linked zone"
      : " · only linked to this zone"}`
    : zone ? `No camera-bound record matches bound ID ${zone.boundId}. Its original ID and block bytes will be preserved.`
      : "No linked camera-bound record for this zone.";
  for (const [selector, value] of [
    ["#miyamotoBoundUpper", bound ? 80 + bound.upper : undefined],
    ["#miyamotoBoundLower", bound ? 72 - bound.lower : undefined],
    ["#miyamotoBoundUpper2", bound ? 88 + bound.upper2 : undefined],
    ["#miyamotoBoundLower2", bound ? 88 - bound.lower2 : undefined],
    ["#miyamotoBoundZoomAdjust", bound?.multiplayerZoomAdjust === 0x0f ? 0 : bound?.multiplayerZoomAdjust],
    ["#miyamotoBoundUpperAdjust", bound?.upperAdjust],
    ["#miyamotoBoundLowerAdjust", bound ? -bound.lowerAdjust : undefined],
  ]) {
    const input = $(selector);
    input.value = value === undefined ? "" : String(value);
    input.disabled = !bound;
  }
  const upwardScrolling = $("#miyamotoBoundUpwardScrolling");
  upwardScrolling.checked = bound?.multiplayerZoomAdjust === 0x0f;
  upwardScrolling.disabled = !bound;
  $("#miyamotoBoundZoomAdjust").disabled = !bound || upwardScrolling.checked;
  $("#miyamotoApplyBounds").disabled = !bound;
  select.disabled = !zones.length;
  $("#miyamotoApplyZone").disabled = !zone;
  if (!zones.length) {
    panel.querySelector("small").textContent = "This area has no zone records. Camera bounds, backgrounds, and unexposed bytes are preserved.";
  } else {
    panel.querySelector("small").textContent = "Zone rectangles are shown on the canvas. This editor preserves camera bounds, backgrounds, and unexposed bytes.";
  }
}

function setZoneMusicOptions(selectedId) {
  const select = $("#miyamotoZoneMusicSelect");
  select.replaceChildren();
  MUSIC_TRACKS.forEach((name, id) => {
    const option = document.createElement("option");
    option.value = String(id);
    option.textContent = `${id}: ${name}`;
    select.append(option);
  });
  if (selectedId !== undefined && !MUSIC_TRACKS[selectedId]) {
    const preserved = document.createElement("option");
    preserved.value = String(selectedId);
    preserved.textContent = `${selectedId}: preserve custom music ID`;
    preserved.dataset.preservedValue = "true";
    select.append(preserved);
  }
  select.value = selectedId === undefined ? "" : String(selectedId);
  select.disabled = !state.area?.zones?.length;
}

function setZoneSfxOptions(selectedValue) {
  const select = $("#miyamotoZoneSfxMode");
  select.replaceChildren();
  SOUND_MODULATIONS.forEach((name, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = `${index}: ${name}`;
    select.append(option);
  });
  const selectedMode = selectedValue === undefined ? undefined : selectedValue >> 4;
  if (selectedMode !== undefined && !SOUND_MODULATIONS[selectedMode]) {
    const preserved = document.createElement("option");
    preserved.value = String(selectedMode);
    preserved.textContent = `${selectedMode}: preserve source value`;
    preserved.dataset.preservedValue = "true";
    select.append(preserved);
  }
  select.value = selectedMode === undefined ? "" : String(selectedMode);
  select.disabled = !state.area?.zones?.length;
}

function setZoneScreenHeightOptions(cameraModeValue, selectedIndex) {
  const cameraMode = Number(cameraModeValue);
  const group = [1, 1, 2, 3, 3, 3, 1, 1][cameraMode] || 1;
  const heights = {
    1: [
      "14 → 19", "14 → 19 → 24", "14 → 19 → 28", "20 → 24", "19 → 24 → 28",
      "17 → 24", "17 → 24 → 28", "17 → 20", "7 → 11 → 28 **", "17 → 20.5 → 24",
      "17 → 20 → 28", "20 → unknown → unknown",
    ],
    2: [
      "14 → 19", "14 → 19 → 24", "14 → 19 → 28", "19 → 19 → 24", "19 → 24 → 28",
      "19 → 24 → 28", "17 → 24 → 28", "17 → 20.5 → 24", "17 → unknown → unknown",
    ],
    3: ["14", "19", "24", "28", "17", "20", "16", "28", "7 *", "10.5 *"],
  }[group];
  const select = $("#miyamotoZoneCameraZoom");
  select.replaceChildren();
  heights.forEach((height, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = `${index}: ${height} blocks`;
    select.append(option);
  });
  if (selectedIndex !== undefined && !heights[selectedIndex]) {
    const preserved = document.createElement("option");
    preserved.value = String(selectedIndex);
    preserved.textContent = `${selectedIndex}: preserve source value`;
    select.append(preserved);
  }
  select.value = selectedIndex === undefined ? "" : String(selectedIndex);
  select.disabled = !state.area?.zones?.length;
  return heights.length;
}

function renderEntranceEditor() {
  const area = state.area;
  const panel = $("#miyamotoEntranceEditor");
  const select = $("#miyamotoEntranceSelect");
  panel.hidden = !area;
  select.replaceChildren();
  const entrances = area?.entrances || [];
  entrances.forEach((entrance, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = `Entrance ${entrance.id} · (${entrance.x}, ${entrance.y})`;
    select.append(option);
  });
  const previous = Number(select.dataset.entranceIndex);
  const selectedIndex = Number.isInteger(previous) && previous >= 0 && previous < entrances.length ? previous : 0;
  select.value = entrances.length ? String(selectedIndex) : "";
  select.dataset.entranceIndex = select.value;
  const entrance = entrances[selectedIndex];
  for (const [selector, value] of [
    ["#miyamotoEntranceX", entrance?.x],
    ["#miyamotoEntranceY", entrance?.y],
    ["#miyamotoEntranceDestArea", entrance?.destinationArea],
    ["#miyamotoEntranceDestId", entrance?.destinationEntrance],
    ["#miyamotoEntranceType", entrance?.type],
    ["#miyamotoEntrancePlayers", entrance?.players],
    ["#miyamotoEntranceCameraX", entrance?.cameraX],
    ["#miyamotoEntranceCameraY", entrance?.cameraY],
    ["#miyamotoEntranceDistance", entrance?.playerDistance],
    ["#miyamotoEntranceSettings", entrance?.settings],
    ["#miyamotoEntranceOtherId", entrance?.otherId],
    ["#miyamotoEntranceCoinOrder", entrance?.coinOrder],
    ["#miyamotoEntrancePathId", entrance?.pathId],
    ["#miyamotoEntrancePathNode", entrance?.pathNodeIndex],
    ["#miyamotoEntranceTransition", entrance?.transition],
  ]) {
    const input = $(selector);
    input.value = value === undefined ? "" : String(value);
    input.disabled = !entrance;
  }
  select.disabled = !entrances.length;
  $("#miyamotoApplyEntrance").disabled = !entrance;
  $("#miyamotoAddEntrance").disabled = !area || entrances.length >= 256;
  $("#miyamotoDeleteEntrance").disabled = !entrance;
  $("#miyamotoEntranceInfo").textContent = entrances.length
    ? "Entrance position markers are shown on the canvas. Camera, zone, settings, and other bytes are preserved."
    : "This area has no entrance records.";
}

function renderEventFlags() {
  const area = state.area;
  const panel = $("#miyamotoEventEditor");
  const container = $("#miyamotoEventFlags");
  panel.hidden = !area;
  container.replaceChildren();
  const flags = readMiyamotoEventFlags(area);
  if (!flags) {
    $("#miyamotoEventInfo").textContent = "This area has no complete 24-byte options block; event editing is unavailable and source data stays unchanged.";
    return;
  }
  $("#miyamotoEventInfo").textContent = "Toggle source event bits 0–63. Timer, entry, and other options remain unchanged.";
  flags.forEach((enabled, bit) => {
    const label = document.createElement("label");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = enabled;
    checkbox.setAttribute("aria-label", `Event flag ${bit}`);
    checkbox.addEventListener("change", () => {
      try {
        updateMiyamotoEventFlag(area, bit, checkbox.checked);
        recordHistory();
        setStatus(`Course event flag ${bit} ${checkbox.checked ? "enabled" : "disabled"}.`, "success");
      } catch (error) {
        checkbox.checked = !checkbox.checked;
        setStatus(`Event flag edit refused: ${error.message || String(error)}`, "error");
      }
    });
    const text = document.createElement("span");
    text.textContent = String(bit);
    label.append(checkbox, text);
    container.append(label);
  });
}

const STRUCTURED_COURSE_BLOCKS = new Set([7, 8, 9, 13, 14]);
const RAW_COURSE_BLOCK_EDIT_MAX = 64 * 1024;

function formatCourseBlockHex(bytes) {
  const rows = [];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    rows.push(Array.from(bytes.subarray(offset, offset + 16), (byte) =>
      byte.toString(16).padStart(2, "0").toUpperCase()).join(" "));
  }
  return rows.join("\n");
}

function renderRawCourseBlockTools() {
  const panel = $("#miyamotoRawCourseBlockTools");
  const select = $("#miyamotoCourseBlock");
  const textarea = $("#miyamotoCourseBlockHex");
  const apply = $("#miyamotoApplyCourseBlock");
  const info = $("#miyamotoCourseBlockInfo");
  const area = state.area;
  panel.hidden = !area;
  select.replaceChildren();
  if (!area) {
    textarea.value = "";
    textarea.disabled = true;
    apply.disabled = true;
    return;
  }
  const eligible = area.courseBlocks
    .map((block, index) => ({ block, index }))
    .filter(({ block, index }) => block.size && !STRUCTURED_COURSE_BLOCKS.has(index));
  for (const { block, index } of area.courseBlocks.map((block, index) => ({ block, index }))) {
    const option = document.createElement("option");
    option.value = String(index);
    const role = STRUCTURED_COURSE_BLOCKS.has(index) ? " · structured" : block.size ? "" : " · empty";
    option.textContent = `Block ${index + 1} · ${block.size.toLocaleString()} bytes${role}`;
    option.disabled = !block.size || STRUCTURED_COURSE_BLOCKS.has(index);
    select.append(option);
  }
  const previous = Number(select.dataset.blockIndex);
  const next = eligible.some(({ index }) => index === previous) ? previous : eligible[0]?.index;
  select.value = next === undefined ? "" : String(next);
  select.dataset.blockIndex = select.value;
  const blockIndex = Number(select.value);
  const block = area.courseBlocks[blockIndex];
  if (!block || !block.size) {
    textarea.value = "";
    textarea.disabled = true;
    apply.disabled = true;
    info.textContent = "No unsupported non-empty course blocks are available for raw editing.";
    return;
  }
  const source = area.rawCourseBlocks?.[blockIndex] ||
    area.courseSource.subarray(block.offset, block.offset + block.size);
  const editable = !STRUCTURED_COURSE_BLOCKS.has(blockIndex) && source.length <= RAW_COURSE_BLOCK_EDIT_MAX;
  const preview = source.subarray(0, Math.min(source.length, RAW_COURSE_BLOCK_EDIT_MAX));
  textarea.value = formatCourseBlockHex(preview);
  textarea.disabled = !editable;
  apply.disabled = !editable;
  info.textContent = editable
    ? `Block ${blockIndex + 1} · ${source.length.toLocaleString()} bytes. Keep the exact byte count; changes are saved into a rebuilt copy.`
    : `Block ${blockIndex + 1} is ${source.length.toLocaleString()} bytes. Raw editing is limited to 64 KiB per block.`;
}

function resizeCanvas() {
  const bounds = canvas.getBoundingClientRect();
  const ratio = Math.max(1, window.devicePixelRatio || 1);
  canvas.width = Math.round(bounds.width * ratio);
  canvas.height = Math.round(bounds.height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  draw();
}

function draw() {
  const bounds = canvas.getBoundingClientRect();
  const width = bounds.width;
  const height = bounds.height;
  if (!width || !height) return;
  context.clearRect(0, 0, width, height);
  context.fillStyle = "#11141d";
  context.fillRect(0, 0, width, height);
  const unit = 16 * state.zoom;
  if (unit > 5) {
    context.beginPath();
    context.strokeStyle = "rgba(154, 170, 192, .11)";
    context.lineWidth = 1;
    const firstX = ((state.panX % unit) + unit) % unit;
    const firstY = ((state.panY % unit) + unit) % unit;
    for (let x = firstX; x < width; x += unit) {
      context.moveTo(Math.round(x) + 0.5, 0);
      context.lineTo(Math.round(x) + 0.5, height);
    }
    for (let y = firstY; y < height; y += unit) {
      context.moveTo(0, Math.round(y) + 0.5);
      context.lineTo(width, Math.round(y) + 0.5);
    }
    context.stroke();
  }
  state.shapes = [];
  for (const [index, zone] of (state.area?.zones || []).entries()) {
    const x = state.panX + (zone.x / 16) * unit;
    const y = state.panY + (zone.y / 16) * unit;
    const w = (zone.width / 16) * unit;
    const h = (zone.height / 16) * unit;
    if (x + w < 0 || y + h < 0 || x > width || y > height) continue;
    context.fillStyle = "rgba(255, 209, 102, .035)";
    context.strokeStyle = "rgba(255, 209, 102, .58)";
    context.lineWidth = 1;
    context.fillRect(x, y, w, h);
    context.strokeRect(x, y, w, h);
    context.fillStyle = "rgba(255, 224, 156, .9)";
    context.font = "10px system-ui,sans-serif";
    context.fillText(`Zone ${index + 1}`, x + 4, y + 13);
  }
  for (const entrance of state.area?.entrances || []) {
    const x = state.panX + (entrance.x / 16) * unit;
    const y = state.panY + (entrance.y / 16) * unit;
    if (x < -16 || y < -16 || x > width + 16 || y > height + 16) continue;
    context.beginPath();
    context.arc(x + unit / 2, y + unit / 2, Math.max(5, Math.min(8, unit / 3)), 0, Math.PI * 2);
    context.fillStyle = "#8cb8ff";
    context.strokeStyle = "#dce8ff";
    context.lineWidth = 1;
    context.fill();
    context.stroke();
    context.fillStyle = "#dce8ff";
    context.font = "9px ui-monospace,monospace";
    context.fillText(`E${entrance.id}`, x + 8, y + 10);
  }
  const objects = activeObjects();
  if (state.mode === "paths") {
    context.beginPath();
    context.strokeStyle = "rgba(156, 228, 196, .45)";
    context.lineWidth = Math.max(1, 2 * state.zoom);
    for (const path of state.area?.paths || []) {
      path.nodes.forEach((node, index) => {
        const x = state.panX + (node.x / 16) * unit;
        const y = state.panY + (node.y / 16) * unit;
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
      if (path.loops && path.nodes.length > 1) {
        const first = path.nodes[0];
        context.lineTo(state.panX + (first.x / 16) * unit, state.panY + (first.y / 16) * unit);
      }
    }
    context.stroke();
  }
  for (const object of objects) {
    const pointMode = state.mode === "sprites" || state.mode === "paths";
    const x = state.panX + (pointMode ? object.x / 16 : object.x) * unit;
    const y = state.panY + (pointMode ? object.y / 16 : object.y) * unit;
    const w = pointMode ? Math.max(14, unit * 0.8) : Math.max(1, object.width) * unit;
    const h = pointMode ? Math.max(14, unit * 0.8) : Math.max(1, object.height) * unit;
    if (x + w < 0 || y + h < 0 || x > width || y > height) continue;
    const color = COLORS[state.mode === "sprites" ? object.type % COLORS.length
      : state.mode === "paths" ? object.pathId % COLORS.length : object.tileset] || COLORS[0];
    const selected = state.selectedIds.has(object.id);
    const artwork = state.mode === "sprites" ? spriteArtworkImage(object.type) : null;
    let artworkBounds = null;
    context.fillStyle = selected ? `${color}60` : `${color}24`;
    context.strokeStyle = selected ? "#f5f8ff" : `${color}cf`;
    context.lineWidth = selected ? 2 : 1;
    if (pointMode) {
      context.beginPath();
      context.arc(x + w / 2, y + h / 2, Math.max(7, Math.min(w, h) / 2), 0, Math.PI * 2);
      context.fill();
      context.stroke();
    } else {
      context.fillRect(x, y, w, h);
      context.strokeRect(x, y, w, h);
    }
    if (artwork) {
      const maximumExtent = unit * 8;
      const scale = Math.min(state.zoom / 3.75, maximumExtent / artwork.naturalWidth, maximumExtent / artwork.naturalHeight);
      const imageWidth = Math.max(1, artwork.naturalWidth * scale);
      const imageHeight = Math.max(1, artwork.naturalHeight * scale);
      const imageX = x + w / 2 - imageWidth / 2;
      const imageY = y + h / 2 - imageHeight / 2;
      context.drawImage(artwork, imageX, imageY, imageWidth, imageHeight);
      artworkBounds = { x: imageX, y: imageY, width: imageWidth, height: imageHeight };
      if (selected) {
        context.strokeStyle = "#f5f8ff";
        context.lineWidth = 2;
        context.strokeRect(imageX - 2, imageY - 2, imageWidth + 4, imageHeight + 4);
      }
    }
    if (pointMode || (w > 25 && h > 18)) {
      context.fillStyle = "#eef4fa";
      context.font = `${Math.max(9, Math.min(12, 10 * state.zoom))}px ui-monospace,monospace`;
      context.fillText(state.mode === "sprites" ? String(object.type)
        : state.mode === "paths" ? `${object.pathId}:${object.nodeIndex + 1}` : `${object.tileset}:${object.type}`, x + 4, y + 13);
    }
    state.shapes.push({ object, x, y, w, h, artworkBounds });
  }
  if (state.drag?.kind === "marquee") {
    const left = Math.min(state.drag.startX, state.drag.currentX);
    const top = Math.min(state.drag.startY, state.drag.currentY);
    const width = Math.abs(state.drag.currentX - state.drag.startX);
    const height = Math.abs(state.drag.currentY - state.drag.startY);
    context.fillStyle = "rgba(127, 224, 190, .12)";
    context.strokeStyle = "rgba(153, 238, 207, .9)";
    context.lineWidth = 1;
    context.fillRect(left, top, width, height);
    context.strokeRect(left + 0.5, top + 0.5, width, height);
  }
  context.fillStyle = "#8d98ab";
  context.font = "10px system-ui,sans-serif";
  context.fillText(`Area ${state.area?.areaNumber || "—"} · ${state.mode === "paths" ? `${objects.length} path nodes` : `Layer ${state.layer} · ${objects.length} ${state.mode}`}`, 12, height - 12);
}

function canvasPoint(event) {
  const bounds = canvas.getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

function tilePoint(point) {
  const unit = 16 * state.zoom;
  return {
    x: Math.round((point.x - state.panX) / unit),
    y: Math.round((point.y - state.panY) / unit),
  };
}

function hitTest(point) {
  for (let index = state.shapes.length - 1; index >= 0; index -= 1) {
    const shape = state.shapes[index];
    if (point.x >= shape.x && point.x <= shape.x + shape.w && point.y >= shape.y && point.y <= shape.y + shape.h) {
      return shape.object;
    }
  }
  return null;
}

function download(bytes, name) {
  const blob = new Blob([bytes], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

$("#miyamotoFile").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    setStatus(`Reading ${file.name} in this browser…`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const parsed = parseMiyamotoLevel(bytes, file.name);
    state.level = parsed;
    syncAreaSelect();
    state.layer = 0;
    setSelection(null);
    resetHistory();
    $("#miyamotoArea").value = String(state.area.areaNumber);
    setEditorEnabled(true);
    syncInspector();
    draw();
    const objectCount = parsed.areas.reduce((sum, area) => sum + area.layers.reduce((layerSum, list) => layerSum + list.length, 0), 0);
    const spriteCount = parsed.areas.reduce((sum, area) => sum + area.sprites.length, 0);
    const pathNodeCount = parsed.areas.reduce((sum, area) => sum + area.paths.reduce((count, path) => count + path.nodes.length, 0), 0);
    setStatus(`Loaded ${parsed.areas.length} area${parsed.areas.length === 1 ? "" : "s"}: ${objectCount.toLocaleString()} objects, ${spriteCount.toLocaleString()} sprites, and ${pathNodeCount.toLocaleString()} path nodes from ${file.name}.`, "success");
  } catch (error) {
    state.level = null;
    state.area = null;
    setSelection(null);
    setEditorEnabled(false);
    syncInspector();
    draw();
    setStatus(error.message || String(error), "error");
  } finally {
    event.target.value = "";
  }
});

$("#miyamotoSpriteArtworkFolder").addEventListener("change", (event) => {
  try {
    const result = loadSpriteArtworkFiles(event.target.files);
    setStatus(`Loaded ${result.matchedImages} local Miyamoto sprite images. Switch to the Sprite view to see matching artwork on the canvas.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  } finally {
    event.target.value = "";
  }
});

$("#miyamotoArea").addEventListener("change", (event) => {
  state.area = state.level?.areas.find((area) => area.areaNumber === Number(event.target.value)) || null;
  setSelection(null);
  syncInspector();
  draw();
});

$("#miyamotoCourseBlock").addEventListener("change", (event) => {
  event.target.dataset.blockIndex = event.target.value;
  renderRawCourseBlockTools();
});

$("#miyamotoZoneSelect").addEventListener("change", (event) => {
  event.target.dataset.zoneIndex = event.target.value;
  renderZoneEditor();
});

$("#miyamotoZoneCameraMode").addEventListener("change", (event) => {
  const zoomSelect = $("#miyamotoZoneCameraZoom");
  const currentIndex = Number(zoomSelect.value);
  const optionCount = setZoneScreenHeightOptions(event.target.value, currentIndex);
  if (!Number.isInteger(currentIndex) || currentIndex < 0 || currentIndex >= optionCount) {
    setZoneScreenHeightOptions(event.target.value, 0);
  }
});

$("#miyamotoZoneMusicSelect").addEventListener("change", (event) => {
  if (event.target.value !== "") $("#miyamotoZoneMusic").value = event.target.value;
});

$("#miyamotoZoneMusic").addEventListener("change", (event) => {
  setZoneMusicOptions(event.target.value === "" ? undefined : Number(event.target.value));
});

$("#miyamotoBoundUpwardScrolling").addEventListener("change", (event) => {
  $("#miyamotoBoundZoomAdjust").disabled = !state.area?.cameraBounds?.length || event.target.checked;
});

$("#miyamotoEntranceSelect").addEventListener("change", (event) => {
  event.target.dataset.entranceIndex = event.target.value;
  renderEntranceEditor();
});

$("#miyamotoAddEntrance").addEventListener("click", () => {
  if (!state.area) return;
  try {
    const entrance = addMiyamotoEntrance(state.area);
    $("#miyamotoEntranceSelect").dataset.entranceIndex = String(state.area.entrances.length - 1);
    recordHistory();
    renderEntranceEditor();
    draw();
    setStatus(`Added Entrance ${entrance.id}. Set its destination, then save a rebuilt SZS copy.`, "success");
  } catch (error) {
    setStatus(`Could not add entrance: ${error.message || String(error)}`, "error");
  }
});

$("#miyamotoDeleteEntrance").addEventListener("click", () => {
  if (!state.level || !state.area) return;
  const index = Number($("#miyamotoEntranceSelect").value);
  try {
    const entrance = deleteMiyamotoEntrance(state.level, state.area, index);
    $("#miyamotoEntranceSelect").dataset.entranceIndex = String(Math.max(0, index - 1));
    recordHistory();
    renderEntranceEditor();
    draw();
    setStatus(`Deleted Entrance ${entrance.id}. Save a rebuilt SZS copy to keep the change.`, "success");
  } catch (error) {
    setStatus(`Could not delete entrance: ${error.message || String(error)}`, "error");
  }
});

$("#miyamotoApplyEntrance").addEventListener("click", () => {
  if (!state.area) return;
  try {
    const index = Number($("#miyamotoEntranceSelect").value);
    const entrance = updateMiyamotoEntrance(state.area, index, {
      x: Number($("#miyamotoEntranceX").value),
      y: Number($("#miyamotoEntranceY").value),
      destinationArea: Number($("#miyamotoEntranceDestArea").value),
      destinationEntrance: Number($("#miyamotoEntranceDestId").value),
      type: Number($("#miyamotoEntranceType").value),
      players: Number($("#miyamotoEntrancePlayers").value),
      cameraX: Number($("#miyamotoEntranceCameraX").value),
      cameraY: Number($("#miyamotoEntranceCameraY").value),
      playerDistance: Number($("#miyamotoEntranceDistance").value),
      settings: Number($("#miyamotoEntranceSettings").value),
      otherId: Number($("#miyamotoEntranceOtherId").value),
      coinOrder: Number($("#miyamotoEntranceCoinOrder").value),
      pathId: Number($("#miyamotoEntrancePathId").value),
      pathNodeIndex: Number($("#miyamotoEntrancePathNode").value),
      transition: Number($("#miyamotoEntranceTransition").value),
    });
    recordHistory();
    renderEntranceEditor();
    draw();
    setStatus(`Updated Entrance ${entrance.id}. Save a rebuilt SZS copy to keep the change.`, "success");
  } catch (error) {
    setStatus(`Entrance edit refused: ${error.message || String(error)}`, "error");
  }
});

$("#miyamotoApplyZone").addEventListener("click", () => {
  if (!state.area) return;
  try {
    const index = Number($("#miyamotoZoneSelect").value);
    const sourceSfxMode = state.area.zones[index].sfxMode;
    const bossFlag = $("#miyamotoZoneBoss").checked;
    const sourceBossFlag = Boolean(sourceSfxMode & 0x0f);
    const sfxLowNibble = bossFlag === sourceBossFlag
      ? sourceSfxMode & 0x0f
      : bossFlag ? 0x01 : 0x00;
    const zone = updateMiyamotoZone(state.area, index, {
      x: Number($("#miyamotoZoneX").value),
      y: Number($("#miyamotoZoneY").value),
      width: Number($("#miyamotoZoneWidth").value),
      height: Number($("#miyamotoZoneHeight").value),
      cameraMode: Number($("#miyamotoZoneCameraMode").value),
      cameraZoom: Number($("#miyamotoZoneCameraZoom").value),
      cameraTrack: Number($("#miyamotoZoneCameraTrack").value),
      music: Number($("#miyamotoZoneMusic").value),
      sfxMode: (Number($("#miyamotoZoneSfxMode").value) << 4) | sfxLowNibble,
      type: Number($("#miyamotoZoneType").value),
      spotlight: $("#miyamotoZoneSpotlight").checked,
      fullDark: $("#miyamotoZoneFullDark").checked,
    });
    recordHistory();
    renderZoneEditor();
    draw();
    setStatus(`Updated Zone ${index + 1} camera and visibility settings. Save a rebuilt SZS copy to keep the change.`, "success");
  } catch (error) {
    setStatus(`Zone edit refused: ${error.message || String(error)}`, "error");
  }
});

$("#miyamotoApplyBounds").addEventListener("click", () => {
  if (!state.area) return;
  const zoneIndex = Number($("#miyamotoZoneSelect").value);
  const zone = state.area.zones?.[zoneIndex];
  const boundIndex = zone
    ? (state.area.cameraBounds || []).findIndex((bound) => bound.id === zone.boundId)
    : -1;
  try {
    const bound = updateMiyamotoBounds(state.area, boundIndex, {
      upper: Number($("#miyamotoBoundUpper").value) - 80,
      lower: 72 - Number($("#miyamotoBoundLower").value),
      upper2: Number($("#miyamotoBoundUpper2").value) - 88,
      lower2: 88 - Number($("#miyamotoBoundLower2").value),
      multiplayerZoomAdjust: $("#miyamotoBoundUpwardScrolling").checked
        ? 0x0f
        : Number($("#miyamotoBoundZoomAdjust").value),
      upperAdjust: Number($("#miyamotoBoundUpperAdjust").value),
      lowerAdjust: -Number($("#miyamotoBoundLowerAdjust").value),
    });
    recordHistory();
    renderZoneEditor();
    setStatus(`Updated camera-bound record ${boundIndex + 1} (ID ${bound.id}). Save a rebuilt SZS copy to keep the change.`, "success");
  } catch (error) {
    setStatus(`Camera-bound edit refused: ${error.message || String(error)}`, "error");
  }
});

$("#miyamotoApplyCourseBlock").addEventListener("click", () => {
  if (!state.area) return;
  const blockIndex = Number($("#miyamotoCourseBlock").value);
  try {
    const bytes = updateMiyamotoRawCourseBlock(
      state.area,
      blockIndex,
      $("#miyamotoCourseBlockHex").value,
    );
    recordHistory();
    syncInspector();
    setStatus(`Updated raw course block ${blockIndex + 1} (${bytes.length.toLocaleString()} bytes). Save to rebuild a separate SZS copy.`, "success");
  } catch (error) {
    setStatus(`Raw course block edit refused: ${error.message || String(error)}`, "error");
  }
});

$("#miyamotoDuplicateArea").addEventListener("click", () => {
  if (!state.level || !state.area) return;
  try {
    const previousNumber = state.area.areaNumber;
    const newArea = duplicateMiyamotoArea(state.level, previousNumber);
    state.layer = 0;
    $("#miyamotoLayer").value = "0";
    syncAreaSelect(newArea.areaNumber);
    setSelection(null);
    recordHistory();
    syncInspector();
    draw();
    updateHistoryControls();
    setStatus(`Duplicated Area ${previousNumber} as Area ${newArea.areaNumber}. Edit it independently, then save the rebuilt SZS.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});

$("#miyamotoLayer").addEventListener("change", (event) => {
  state.layer = Number(event.target.value);
  setSelection(null);
  syncInspector();
  draw();
});

$("#miyamotoMode").addEventListener("change", (event) => {
  state.mode = event.target.value;
  setSelection(null);
  syncInspector();
  draw();
});

$("#miyamotoPathLoops").addEventListener("change", (event) => {
  if (state.mode !== "paths" || !state.selected) return;
  const path = state.area.paths.find((candidate) => candidate.id === state.selected.pathId);
  if (!path) return;
  path.loops = event.target.checked;
  syncInspector();
  draw();
  recordHistory();
  setStatus(`Path ${path.id} ${path.loops ? "will loop" : "will stay open"} when rebuilt.`, "success");
});

$("#miyamotoSpriteSearch").addEventListener("change", (event) => {
  const definition = spriteSearchValues.get(event.target.value);
  if (!definition) {
    setStatus("Choose a sprite from the source catalog list.", "error");
    return;
  }
  state.pendingSpriteType = definition.id;
  if (state.mode === "sprites" && state.selected) {
    state.selected.type = definition.id;
    recordHistory();
  }
  syncInspector();
  draw();
  setStatus(`${definition.name} selected from Miyamoto's sprite catalog.`, "success");
});

spriteCategory.addEventListener("change", () => {
  renderSpriteDatalist();
  const category = spriteCategory.value || "all categories";
  setStatus(`Sprite catalog filtered to ${category}. Search by name or ID to choose a sprite.`, "success");
});

$("#miyamotoZoom").addEventListener("input", (event) => {
  state.zoom = Number(event.target.value);
  draw();
});

$("#miyamotoFit").addEventListener("click", () => {
  state.zoom = 1;
  state.panX = 28;
  state.panY = 28;
  $("#miyamotoZoom").value = "1";
  draw();
});

$("#miyamotoSnap").addEventListener("change", () => {
  setStatus($("#miyamotoSnap").checked
    ? "Sprite and path dragging snaps to 16-pixel tiles."
    : "Sprite and path dragging now uses individual coordinate units.", "success");
});

function reindexPathNodes(path) {
  path.nodes.forEach((node, index) => {
    node.nodeIndex = index;
    node.id = `${state.area.areaNumber}-path-${path.id}-node-${index}`;
  });
}

$("#miyamotoAdd").addEventListener("click", () => {
  if (!state.area) return;
  const point = tilePoint({ x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 });
  if (state.mode === "paths") {
    let path = state.selected
      ? state.area.paths.find((candidate) => candidate.id === state.selected.pathId)
      : null;
    if (!path) {
      const used = new Set(state.area.paths.map((candidate) => candidate.id));
      let pathId = 0;
      while (pathId < 90 && used.has(pathId)) pathId += 1;
      if (pathId >= 90) {
        setStatus("No safe path ID is available; the special ID 90 is reserved.", "error");
        return;
      }
      path = { id: pathId, unknown: 0, loops: false, nodes: [], raw: new Uint8Array(12) };
      state.area.paths.push(path);
    }
    const previous = path.nodes.at(-1);
    const node = {
      id: `${state.area.areaNumber}-path-${path.id}-node-${path.nodes.length}`,
      pathId: path.id,
      nodeIndex: path.nodes.length,
      x: Math.max(0, Math.min(65535, point.x * 16)),
      y: Math.max(0, Math.min(65535, point.y * 16)),
      speed: previous?.speed ?? 1,
      acceleration: previous?.acceleration ?? 1,
      delay: 0,
      raw: previous?.raw.slice() || new Uint8Array(20),
    };
    path.nodes.push(node);
    reindexPathNodes(path);
    setSelection(node);
    syncInspector();
    draw();
    recordHistory();
    setStatus(`Added node ${node.nodeIndex + 1} to path ${path.id}.`, "success");
    return;
  }
  if (state.mode === "sprites") {
    const sprite = {
      id: `${state.area.areaNumber}-sprite-new-${Date.now()}`,
      type: state.pendingSpriteType,
      x: Math.max(0, Math.min(65535, point.x * 16)),
      y: Math.max(0, Math.min(65535, point.y * 16)),
      zoneId: 0,
      layer: state.layer,
      initialState: 0,
      raw: new Uint8Array(24),
    };
    state.area.sprites.push(sprite);
    setSelection(sprite);
    syncInspector();
    draw();
    recordHistory();
    setStatus("Added a sprite record with a safe default ID. Choose the sprite ID and initial state before saving.", "success");
    return;
  }
  const object = {
    id: `${state.area.areaNumber}-${state.layer}-new-${Date.now()}`,
    tileset: 0,
    type: 28,
    x: Math.max(-32768, Math.min(32767, point.x)),
    y: Math.max(-32768, Math.min(32767, point.y)),
    width: 1,
    height: 1,
    data: 13,
    reserved: new Uint8Array(5),
  };
  activeObjects().push(object);
  setSelection(object);
  syncInspector();
  draw();
  recordHistory();
  setStatus("Added an editable object record. Set its tileset, type, size, and data before saving.", "success");
});

$("#miyamotoDuplicatePlacement").addEventListener("click", () => {
  const placements = selectedPlacements();
  if (!state.area || !placements.length) return;
  try {
    const copies = duplicateMiyamotoPlacements(
      state.area,
      state.layer,
      state.mode,
      placements.length > 1 ? placements : placements[0],
      Number($("#miyamotoCopyCount").value),
      Number($("#miyamotoCopyX").value),
      Number($("#miyamotoCopyY").value),
    );
    setSelection(copies);
    syncInspector();
    draw();
    recordHistory();
    setStatus(`Created ${copies.length} ${state.mode === "paths" ? "path-node" : state.mode === "sprites" ? "sprite" : "course-object"} ${copies.length === 1 ? "copy" : "copies"} from ${placements.length} selected source${placements.length === 1 ? "" : "s"}. Save the rebuilt SZS to keep them.`, "success");
  } catch (error) {
    setStatus(`Could not duplicate placement: ${error.message || String(error)}`, "error");
  }
});

$("#miyamotoDelete").addEventListener("click", () => {
  const placements = selectedPlacements();
  if (!placements.length || !state.area) return;
  try {
    removeMiyamotoPlacements(state.area, state.layer, state.mode, placements);
    setSelection(null);
    syncInspector();
    draw();
    recordHistory();
    setStatus(`Deleted ${placements.length} selected ${state.mode === "paths" ? "path node" : state.mode === "sprites" ? "sprite" : "object"}${placements.length === 1 ? "" : "s"}. Save the rebuilt SZS to keep the change.`, "success");
  } catch (error) {
    setStatus(`Could not delete placements: ${error.message || String(error)}`, "error");
  }
});

$("#miyamotoApplySpriteLayer").addEventListener("click", () => {
  const sprites = state.mode === "sprites" ? selectedPlacements() : [];
  if (!sprites.length || !state.area) return;
  const targetLayer = Number($("#miyamotoSpriteLayerTarget").value);
  try {
    const moved = moveMiyamotoSpritesToLayer(state.area, sprites, targetLayer);
    state.layer = targetLayer;
    $("#miyamotoLayer").value = String(targetLayer);
    setSelection(moved);
    syncInspector();
    draw();
    recordHistory();
    setStatus(`Moved ${moved.length} selected sprite${moved.length === 1 ? "" : "s"} to layer ${targetLayer}. Save the rebuilt SZS to keep the change.`, "success");
  } catch (error) {
    setStatus(`Could not change sprite layer: ${error.message || String(error)}`, "error");
  }
});

$("#miyamotoApplyObjectLayer").addEventListener("click", () => {
  const objects = state.mode === "objects" ? selectedPlacements() : [];
  if (!objects.length || !state.area) return;
  const sourceLayer = state.layer;
  const targetLayer = Number($("#miyamotoObjectLayerTarget").value);
  try {
    const moved = moveMiyamotoObjectsToLayer(state.area, sourceLayer, targetLayer, objects);
    state.layer = targetLayer;
    $("#miyamotoLayer").value = String(targetLayer);
    setSelection(moved);
    syncInspector();
    draw();
    recordHistory();
    setStatus(`Moved ${moved.length} selected course object${moved.length === 1 ? "" : "s"} from layer ${sourceLayer} to layer ${targetLayer}. Save the rebuilt SZS to keep the change.`, "success");
  } catch (error) {
    setStatus(`Could not move course objects: ${error.message || String(error)}`, "error");
  }
});

$("#miyamotoApplyObjectSize").addEventListener("click", () => {
  const objects = state.mode === "objects" ? selectedPlacements() : [];
  if (objects.length < 2 || !state.area) return;
  const widthText = $("#miyamotoGroupWidth").value.trim();
  const heightText = $("#miyamotoGroupHeight").value.trim();
  if (!widthText || !heightText) {
    setStatus("Enter a width and height before applying the group size.", "error");
    return;
  }
  try {
    const changed = setMiyamotoObjectDimensions(state.area, objects, Number(widthText), Number(heightText));
    setSelection(changed);
    syncInspector();
    draw();
    recordHistory();
    setStatus(`Set ${changed.length} selected course objects to ${widthText} × ${heightText}. Save the rebuilt SZS to keep the change.`, "success");
  } catch (error) {
    setStatus(`Could not resize selected objects: ${error.message || String(error)}`, "error");
  }
});

$("#miyamotoApplySpriteInitialState").addEventListener("click", () => {
  const sprites = state.mode === "sprites" ? selectedPlacements() : [];
  if (!sprites.length || !state.area) return;
  const initialState = Number(fields.initialState.value);
  try {
    const changed = setMiyamotoSpritesInitialState(state.area, sprites, initialState);
    setSelection(changed);
    syncInspector();
    draw();
    recordHistory();
    setStatus(`Set initial state ${initialState} on ${changed.length} selected sprite${changed.length === 1 ? "" : "s"}. Save the rebuilt SZS to keep the change.`, "success");
  } catch (error) {
    setStatus(`Could not update sprite initial states: ${error.message || String(error)}`, "error");
  }
});

$("#miyamotoApplySpriteZoneId").addEventListener("click", () => {
  const sprites = state.mode === "sprites" ? selectedPlacements() : [];
  if (!sprites.length || !state.area) return;
  const zoneId = Number(fields.zoneId.value);
  try {
    const changed = setMiyamotoSpritesZoneId(state.area, sprites, zoneId);
    setSelection(changed);
    syncInspector();
    draw();
    recordHistory();
    setStatus(`Set zone ID ${zoneId} on ${changed.length} selected sprite${changed.length === 1 ? "" : "s"}. Save the rebuilt SZS to keep the change.`, "success");
  } catch (error) {
    setStatus(`Could not update sprite zone IDs: ${error.message || String(error)}`, "error");
  }
});

for (const [field, input] of Object.entries(fields)) {
  input.addEventListener("change", () => {
    if (!state.selected) return;
    const value = Number(input.value);
    const floatField = field === "speed" || field === "acceleration";
    const max = field === "type" ? (state.mode === "sprites" ? 65535 : 255)
      : ["x", "y"].includes(field) ? (state.mode === "sprites" || state.mode === "paths" ? 65535 : 32767)
        : field === "initialState" || field === "zoneId" ? 255
          : field === "tileset" ? 3
            : field === "data" ? 255
              : field === "delay" ? 32767
                : 65535;
    const min = field === "delay" || (["x", "y"].includes(field) && !state.mode.match(/^(sprites|paths)$/))
      ? -32768
      : 0;
    if (!Number.isFinite(value) || (floatField
      ? !Number.isFinite(Math.fround(value))
      : !Number.isInteger(value) || value < min || value > max)) {
      setStatus(floatField ? `${field} must be a finite 32-bit number.` : `${field} must be a whole number from ${min} to ${max}.`, "error");
      syncInspector();
      return;
    }
    state.selected[field] = value;
    if (state.mode === "sprites" && field === "type") state.pendingSpriteType = value;
    syncInspector();
    draw();
    recordHistory();
    setStatus("Object changed in memory. Save rebuilt SZS to keep it.", "success");
  });
}

$("#miyamotoUndo").addEventListener("click", () => restoreHistory(state.history.index - 1));
$("#miyamotoRedo").addEventListener("click", () => restoreHistory(state.history.index + 1));

window.addEventListener("keydown", (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA)$/.test(target.tagName))) return;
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

$("#miyamotoSave").addEventListener("click", () => {
  if (!state.level) return;
  try {
    const rebuilt = rebuildMiyamotoSZS(state.level);
    const basename = state.level.fileName.replace(/\.(szs|sarc|arc)$/i, "") || "level";
    download(rebuilt, `${basename}.browser-edited.szs`);
    setStatus("Saved a new Yaz0/SARC level copy. The original file was left unchanged.", "success");
  } catch (error) {
    setStatus(`Could not rebuild this level: ${error.message || String(error)}`, "error");
  }
});

canvas.addEventListener("pointerdown", (event) => {
  if (!state.level) return;
  canvas.focus({ preventScroll: true });
  const point = canvasPoint(event);
  const object = hitTest(point);
  const additiveSelection = event.shiftKey || event.ctrlKey || event.metaKey;
  const existingSelection = selectedPlacements();
  if (additiveSelection && object) {
    const selection = new Map(existingSelection.map((placement) => [placement.id, placement]));
    if (selection.has(object.id)) selection.delete(object.id);
    else selection.set(object.id, object);
    setSelection([...selection.values()]);
  } else if (!object && additiveSelection) {
    setSelection(existingSelection);
  } else if (!object || existingSelection.length <= 1 || !state.selectedIds.has(object.id)) {
    setSelection(object);
  }
  if (!object && additiveSelection) {
    state.drag = {
      kind: "marquee",
      startX: point.x,
      startY: point.y,
      currentX: point.x,
      currentY: point.y,
      baseSelection: existingSelection,
    };
  } else if (object && !additiveSelection) {
    const tile = tilePoint(point);
    const pointMode = state.mode === "sprites" || state.mode === "paths";
    const snapped = !pointMode || $("#miyamotoSnap").checked;
    const pointerCoordinate = snapped
      ? tile
      : { x: Math.round((point.x - state.panX) / state.zoom), y: Math.round((point.y - state.panY) / state.zoom) };
    const placements = selectedPlacements();
    state.drag = {
      kind: "object",
      placements,
      originalPositions: placements.map(({ x, y }) => ({ x, y })),
      pointMode,
      snapped,
      lastPointerX: pointerCoordinate.x,
      lastPointerY: pointerCoordinate.y,
    };
  } else if (!object) {
    state.drag = { kind: "pan", startX: point.x, startY: point.y, panX: state.panX, panY: state.panY };
  } else {
    state.drag = null;
  }
  canvas.setPointerCapture(event.pointerId);
  syncInspector();
  draw();
});

canvas.addEventListener("pointermove", (event) => {
  if (!state.drag) return;
  const point = canvasPoint(event);
  if (state.drag.kind === "marquee") {
    state.drag.currentX = point.x;
    state.drag.currentY = point.y;
    const selection = selectMiyamotoShapesInRect(
      state.shapes,
      { x: state.drag.startX, y: state.drag.startY },
      point,
      state.drag.baseSelection,
    );
    setSelection(selection);
    syncInspector();
  } else if (state.drag.kind === "object") {
    const tile = tilePoint(point);
    const pointerCoordinate = state.drag.snapped
      ? tile
      : { x: Math.round((point.x - state.panX) / state.zoom), y: Math.round((point.y - state.panY) / state.zoom) };
    const multiplier = state.drag.pointMode && state.drag.snapped ? 16 : 1;
    const dx = (pointerCoordinate.x - state.drag.lastPointerX) * multiplier;
    const dy = (pointerCoordinate.y - state.drag.lastPointerY) * multiplier;
    try {
      if (dx || dy) {
        moveMiyamotoPlacements(state.drag.placements, dx, dy, state.mode);
        state.drag.lastPointerX = pointerCoordinate.x;
        state.drag.lastPointerY = pointerCoordinate.y;
      }
      syncInspector();
      setStatus(state.drag.placements.length > 1
        ? `Moved ${state.drag.placements.length} selected placements together. Save rebuilt SZS to keep the change.`
        : `${state.mode === "sprites" ? "Sprite" : state.mode === "paths" ? "Path node" : "Object"} moved in memory. Save rebuilt SZS to keep it.`, "success");
    } catch (error) {
      setStatus(error.message || String(error), "error");
    }
  } else {
    state.panX = state.drag.panX + point.x - state.drag.startX;
    state.panY = state.drag.panY + point.y - state.drag.startY;
  }
  draw();
});

function endDrag() {
  if (state.drag?.kind === "object" &&
      state.drag.placements.some((placement, index) =>
        placement.x !== state.drag.originalPositions[index].x || placement.y !== state.drag.originalPositions[index].y)) {
    recordHistory();
    setStatus(`Moved ${state.drag.placements.length} selected placement${state.drag.placements.length === 1 ? "" : "s"}. Undo is available; save rebuilt SZS to keep the change.`, "success");
  }
  state.drag = null;
}
canvas.addEventListener("pointerup", endDrag);
canvas.addEventListener("pointercancel", endDrag);
window.addEventListener("resize", resizeCanvas);

canvas.tabIndex = 0;
canvas.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "a") {
    event.preventDefault();
    const placements = activeObjects();
    setSelection(placements);
    syncInspector();
    draw();
    setStatus(`Selected all ${placements.length} visible ${state.mode === "sprites" ? "sprites" : state.mode === "paths" ? "path nodes" : "objects"} in this view.`, "success");
    return;
  }
  if (event.key === "Escape" && state.selectedIds.size) {
    event.preventDefault();
    setSelection(null);
    syncInspector();
    draw();
    setStatus("Selection cleared.", "success");
    return;
  }
  const placements = selectedPlacements();
  if (!placements.length) return;
  if (event.key === "Delete" || event.key === "Backspace") {
    event.preventDefault();
    $("#miyamotoDelete").click();
    return;
  }
  const directions = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  const direction = directions[event.key];
  if (!direction) return;
  event.preventDefault();
  const pointMode = state.mode === "sprites" || state.mode === "paths";
  const step = pointMode && $("#miyamotoSnap").checked && !event.shiftKey ? 16 : 1;
  try {
    moveMiyamotoPlacements(placements, direction[0] * step, direction[1] * step, state.mode);
    syncInspector();
    draw();
    recordHistory();
    setStatus(`Moved ${placements.length} selected ${state.mode === "sprites" ? "sprite" : state.mode === "paths" ? "path node" : "object"}${placements.length === 1 ? "" : "s"} with the arrow keys.`, "success");
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
});
resizeCanvas();
