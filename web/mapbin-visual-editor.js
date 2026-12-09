const COLORS = {
  MapObjSet: "#91e6c0",
  MapItemSet: "#f2c879",
  MapEnemySet: "#ff9d9d",
  MapLocator: "#b9a5ff",
  MapPath: "#7dd3fc",
  MapRect: "#f0a6ca",
  MapCircle: "#f2c879",
  MapTerrain: "#9ca3af",
};

const NODE_TYPES = new Map([
  ["MapPolySet", 1],
  ["MapObjSet", 2],
  ["MapItemSet", 3],
  ["MapEnemySet", 4],
  ["MapLocator", 5],
  ["MapPath", 6],
  ["MapRect", 7],
  ["MapCircle", 8],
  ["MapTerrain", 9],
]);
const textEncoder = new TextEncoder();

function zeroParams(count) {
  return {
    intValues: Array(count).fill(0),
    floatValues: Array(count).fill(0),
    stringValues: Array(count).fill(""),
  };
}

function blankNodeData(nodeType, version, x, y, name) {
  const position = { x, y, z: 0 };
  const params = (count) => zeroParams(count);
  const versioned = (threshold, value) => version >= Math.fround(threshold) ? value : null;
  switch (nodeType) {
    case 1:
      return { line: { start: { x, y }, end: { x: x + 4, y }, collisionNormal: { x: 0, y: 0 } }, collisionType: "", unk3: 0 };
    case 2:
      return {
        name, position, unk3: 0, unk4: { x: 0, y: 0 }, unk5: "",
        unk6: versioned(4.43, 0), unk7: versioned(4.44, ""),
        unk8: { x: 0, y: 0 }, unk9: { x: 0, y: 0 },
        unk10: versioned(4.71, 0), unk11: versioned(4.71, 0),
        unk12: versioned(4.71, 0), unk13: versioned(4.71, 0),
        params: params(5), unk14: versioned(4.5, Array.from({ length: 5 }, () => ["", ""])),
      };
    case 3:
      return {
        name, position, unk3: 0, unk4: { x: 0, y: 0 }, unk5: "",
        unk6: versioned(4.43, 0), unk7: versioned(4.44, ""),
        unk8: { x: 0, y: 0 }, unk9: { x: 0, y: 0 },
        unk10: versioned(4.71, 0), unk11: versioned(4.71, 0),
        unk12: versioned(4.71, 0), unk13: versioned(4.71, 0), params: params(5),
      };
    case 4:
      return {
        name, direction: "", orientation: "", position,
        unk7: versioned(4.45, ""),
        unk8: version < Math.fround(4.43) ? "" : null,
        unk9: version < Math.fround(4.43) ? "" : null,
        unk10: version < Math.fround(4.43) ? "" : null,
        unk11: version < Math.fround(4.43) ? 0 : null,
        unk12: version < Math.fround(4.43) ? 0 : null,
        unk13: 0, unk14: versioned(4.42, 0), unk15: versioned(4.44, ""),
        unk16: 0, unk17: 0, unk18: 0, unk19: 0,
        unk20: versioned(4.71, 0), unk21: versioned(4.71, 0),
        unk22: versioned(4.71, 0), unk23: versioned(4.71, 0),
        unk24: versioned(4.72, 0), params: params(5),
      };
    case 5:
      return { name, position, params: params(3) };
    case 6:
      return { name, points: [{ x, y }, { x: x + 4, y }], params: params(3) };
    case 7:
      return { name, boundsStart: { x, y }, boundsEnd: { x: x + 4, y: y + 4 }, params: params(3) };
    case 8:
      return { name, position: { x, y }, radius: 4, params: params(3) };
    case 9: {
      const baseY = y - 4;
      return {
        collisionType: "", position,
        unk3: versioned(4.43, 0), unk4: versioned(4.44, ""),
        unk5: 0, unk6: 0, unk7: 0, unk8: 0,
        unk9: versioned(4.71, 0), unk10: versioned(4.71, 0),
        unk11: versioned(4.71, 0), unk12: versioned(4.71, 0),
        lines: [{
          start: { x: x - 2, y: baseY },
          end: { x: x + 2, y: baseY },
          collisionNormal: { x: 0, y: 1 },
        }],
        params: params(3),
        unk15: versioned(4.6, Array.from({ length: 3 }, () => ["", ""])),
      };
    }
    default:
      throw new Error(`Unsupported MAPBIN node type ${nodeType}.`);
  }
}

export function addMapbinNode(data, childKind, x, y, name = "") {
  const nodeType = NODE_TYPES.get(childKind);
  if (!nodeType) throw new Error(`Unsupported MAPBIN child type ${childKind}.`);
  if (!data || !Number.isFinite(Number(data.version)) || !data.root || data.root.nodeType !== 0) {
    throw new Error("Adding a MAPBIN node requires a decoded MapSet root.");
  }
  const positionX = Number(x);
  const positionY = Number(y);
  if (!Number.isFinite(positionX) || !Number.isFinite(positionY)) {
    throw new Error("New MAPBIN node coordinates must be finite.");
  }
  const label = String(name ?? "");
  const nameLimit = nodeType === 2 || nodeType === 3 ? 32 : 64;
  if ([2, 3, 4, 5, 6, 7, 8].includes(nodeType) && textEncoder.encode(label).length > nameLimit) {
    throw new Error(`The new ${childKind} name exceeds its ${nameLimit}-byte limit.`);
  }
  if (!data.root.children || typeof data.root.children !== "object") data.root.children = {};
  const children = data.root.children[childKind] ||= [];
  if (!Array.isArray(children) || children.length >= 100_000) {
    throw new Error(`The MAPBIN ${childKind} child list is invalid or full.`);
  }
  const node = {
    nodeType,
    nodeKind: childKind,
    data: blankNodeData(nodeType, Number(data.version), positionX, positionY, label),
    children: {},
  };
  children.push(node);
  return { node, key: `root/${childKind}[${children.length - 1}]` };
}

function resolveMapbinNode(data, key) {
  if (!data?.root || typeof key !== "string") throw new Error("Select a MAPBIN node before changing it.");
  const nodeKey = key.replace(/\/point \d+$/, "");
  const parts = nodeKey.split("/");
  if (parts.shift() !== "root" || !parts.length) throw new Error("The selected MAPBIN node path is invalid.");
  let parent = data.root;
  let targetChildren;
  let targetIndex = -1;
  for (const [partIndex, part] of parts.entries()) {
    const match = /^([A-Za-z][A-Za-z0-9]*)\[(\d+)\]$/.exec(part);
    if (!match || !NODE_TYPES.has(match[1])) throw new Error("The selected MAPBIN node path is invalid.");
    const [, kind, indexText] = match;
    const index = Number(indexText);
    const children = parent?.children?.[kind];
    if (!Array.isArray(children) || index >= children.length) {
      throw new Error("The selected MAPBIN node no longer exists.");
    }
    if (partIndex === parts.length - 1) {
      targetChildren = children;
      targetIndex = index;
    } else {
      parent = children[index];
    }
  }
  return {
    node: targetChildren[targetIndex],
    siblings: targetChildren,
    index: targetIndex,
    key: nodeKey,
  };
}

function offsetMapbinNode(node, dx, dy) {
  const shiftPoint = (point) => {
    if (!point || !Number.isFinite(Number(point.x)) || !Number.isFinite(Number(point.y))) return;
    const x = Number(point.x) + dx;
    const y = Number(point.y) + dy;
    const maxFloat32 = 3.4028234663852886e38;
    if (![x, y].every((value) => Number.isFinite(value) && Math.abs(value) <= maxFloat32)) {
      throw new RangeError("The duplicate offset would exceed MAPBIN's finite 32-bit coordinate range.");
    }
    point.x = x;
    point.y = y;
  };
  const data = node?.data;
  if (data && typeof data === "object") {
    shiftPoint(data.position);
    for (const point of data.points || []) shiftPoint(point);
    shiftPoint(data.boundsStart);
    shiftPoint(data.boundsEnd);
    shiftPoint(data.line?.start);
    shiftPoint(data.line?.end);
    for (const line of data.lines || []) {
      shiftPoint(line.start);
      shiftPoint(line.end);
    }
  }
  for (const children of Object.values(node?.children || {})) {
    if (Array.isArray(children)) children.forEach((child) => offsetMapbinNode(child, dx, dy));
  }
}

export function duplicateMapbinNode(data, key, dx = 4, dy = 4) {
  const offsetX = Number(dx);
  const offsetY = Number(dy);
  if (![offsetX, offsetY].every(Number.isFinite)) {
    throw new TypeError("MAPBIN duplicate offsets must be finite numbers.");
  }
  const resolved = resolveMapbinNode(data, key);
  const clone = typeof structuredClone === "function"
    ? structuredClone(resolved.node)
    : JSON.parse(JSON.stringify(resolved.node));
  offsetMapbinNode(clone, offsetX, offsetY);
  const index = resolved.index + 1;
  resolved.siblings.splice(index, 0, clone);
  const duplicateKey = `${resolved.key.slice(0, resolved.key.lastIndexOf("/") + 1)}${resolved.key.slice(resolved.key.lastIndexOf("/") + 1).replace(/\[\d+\]$/, `[${index}]`)}`;
  const selectedKey = clone.nodeType === 6 ? `${duplicateKey}/point 1` : duplicateKey;
  return { node: clone, key: duplicateKey, selectedKey };
}

export function duplicateMapbinNodes(data, keys, dx = 4, dy = 4) {
  const offsetX = Number(dx);
  const offsetY = Number(dy);
  if (![offsetX, offsetY].every((value) => Number.isFinite(value) && Number.isFinite(Math.fround(value)))) {
    throw new TypeError("MAPBIN duplicate offsets must be finite 32-bit numbers.");
  }
  if (!Array.isArray(keys) || !keys.length || keys.length > 20_000) {
    throw new Error("Select one or more MAPBIN nodes to duplicate.");
  }
  if (new Set(keys).size !== keys.length || keys.some((key) => typeof key !== "string" || key.includes("/point "))) {
    throw new Error("Select unique MAPBIN nodes; individual path points cannot be duplicated as nodes.");
  }
  const plans = keys.map((key) => {
    const resolved = resolveMapbinNode(data, key);
    const clone = typeof structuredClone === "function"
      ? structuredClone(resolved.node)
      : JSON.parse(JSON.stringify(resolved.node));
    offsetMapbinNode(clone, offsetX, offsetY);
    return { key: resolved.key, siblings: resolved.siblings, index: resolved.index, clone };
  });
  for (const plan of plans) {
    if (plans.some((other) => other !== plan && other.key.startsWith(`${plan.key}/`))) {
      throw new Error("A MAPBIN parent and its child cannot be duplicated in the same group.");
    }
  }
  plans.sort((left, right) => right.index - left.index);
  for (const plan of plans) plan.siblings.splice(plan.index + 1, 0, plan.clone);
  const nodes = collectMapbinNodes(data);
  return plans.map((plan) => {
    const selected = nodes.find((node) => node.sourceData === plan.clone.data);
    if (!selected) throw new Error("The duplicated MAPBIN node has no supported placement marker.");
    return { node: plan.clone, key: selected.key.replace(/\/point \d+$/, ""), selectedKey: selected.key };
  });
}

export function removeMapbinNode(data, key) {
  if (!data?.root || typeof key !== "string" || key.includes("/point ")) {
    throw new Error("Select a MAPBIN node, not a path marker, before deleting.");
  }
  const parts = key.split("/");
  if (parts.shift() !== "root" || !parts.length) throw new Error("The selected MAPBIN node path is invalid.");
  let parent = data.root;
  let targetChildren;
  let targetIndex = -1;
  for (const [partIndex, part] of parts.entries()) {
    const match = /^([A-Za-z][A-Za-z0-9]*)\[(\d+)\]$/.exec(part);
    if (!match || !NODE_TYPES.has(match[1])) throw new Error("The selected MAPBIN node path is invalid.");
    const [, kind, indexText] = match;
    const index = Number(indexText);
    const children = parent?.children?.[kind];
    if (!Array.isArray(children) || index >= children.length) {
      throw new Error("The selected MAPBIN node no longer exists.");
    }
    if (partIndex === parts.length - 1) {
      targetChildren = children;
      targetIndex = index;
    } else {
      parent = children[index];
    }
  }
  return targetChildren.splice(targetIndex, 1)[0];
}

export function removeMapbinNodes(data, keys) {
  if (!Array.isArray(keys) || !keys.length || keys.length > 20_000) {
    throw new Error("Select one or more MAPBIN nodes to delete.");
  }
  const unique = new Set(keys);
  if (unique.size !== keys.length || keys.some((key) => typeof key !== "string")) {
    throw new Error("The MAPBIN selection contains duplicate or invalid node keys.");
  }
  const nodeOperations = [];
  const pointOperations = [];
  const physicalBases = new Set();
  for (const key of keys) {
    const pointMatch = /^(.*)\/point (\d+)$/.exec(key);
    const baseKey = pointMatch ? pointMatch[1] : key;
    const resolved = resolveMapbinNode(data, key);
    if (pointMatch) {
      if (resolved.node.nodeType !== 6 || !Array.isArray(resolved.node.data?.points)) {
        throw new Error("Only MAPBIN path points can be deleted by point selection.");
      }
      const pointIndex = Number(pointMatch[2]) - 1;
      if (!Number.isInteger(pointIndex) || pointIndex < 0 || pointIndex >= resolved.node.data.points.length) {
        throw new Error("The selected MAPBIN path point no longer exists.");
      }
      pointOperations.push({
        key,
        baseKey,
        array: resolved.node.data.points,
        index: pointIndex,
      });
    } else {
      if (physicalBases.has(baseKey)) throw new Error("A MAPBIN node was selected more than once.");
      physicalBases.add(baseKey);
      nodeOperations.push({ key, baseKey, siblings: resolved.siblings, index: resolved.index });
    }
  }
  const pointBases = new Set(pointOperations.map((operation) => operation.baseKey));
  const allBases = [...physicalBases, ...pointBases];
  for (const base of physicalBases) {
    if (pointBases.has(base) || allBases.some((other) => other !== base && other.startsWith(`${base}/`))) {
      throw new Error("Select a path or its points, and avoid selecting a parent with its children.");
    }
  }
  const removeFromArrays = (operations, field) => {
    const groups = new Map();
    for (const operation of operations) {
      const array = operation[field];
      const group = groups.get(array) || [];
      group.push(operation);
      groups.set(array, group);
    }
    for (const [array, group] of groups) {
      group.sort((left, right) => right.index - left.index);
      for (const operation of group) {
        array.splice(operation.index, 1);
      }
    }
  };
  removeFromArrays(pointOperations, "array");
  removeFromArrays(nodeOperations, "siblings");
  return keys.length;
}

function displayName(node, data) {
  const value = data.name;
  if (typeof value === "string" && value.trim()) return value;
  if (value && Number.isInteger(value.unresolvedIndex)) return `unresolved #${value.unresolvedIndex}`;
  return `${node.nodeKind || `Node ${node.nodeType}`}`;
}

function setXY(point, x, y) {
  point.x = Number(x);
  point.y = Number(y);
}

export function collectMapbinNodes(data) {
  const nodes = [];
  if (!data?.root) return nodes;

  const add = (node, path, kind, name, point, write, sourceData, suffix = "") => {
    if (!point || !Number.isFinite(Number(point.x)) || !Number.isFinite(Number(point.y))) return;
    nodes.push({
      key: `${path}${suffix}`,
      label: `${kind} · ${name}${suffix.replaceAll("/", " ")}`,
      kind,
      nodeType: node.nodeType,
      name,
      sourceData,
      point: { x: Number(point.x), y: Number(point.y), z: Number(point.z) || 0 },
      hasZ: Object.hasOwn(point, "z"),
      setPosition: write,
    });
  };

  const visit = (node, path, depth) => {
    if (!node || depth > 128 || nodes.length >= 20_000) return;
    const content = node.data || {};
    const kind = node.nodeKind || `Node ${node.nodeType}`;
    const name = displayName(node, content);

    if ([2, 3, 4, 5, 8, 9].includes(node.nodeType) && content.position) {
      add(node, path, kind, name, content.position, (x, y, z) => {
        content.position.x = x;
        content.position.y = y;
        if ("z" in content.position) content.position.z = z;
      }, content);
    } else if (node.nodeType === 6 && Array.isArray(content.points)) {
      content.points.forEach((point, index) => {
        add(node, path, kind, name, point, (x, y) => setXY(point, x, y), content, `/point ${index + 1}`);
      });
    } else if (node.nodeType === 7 && content.boundsStart && content.boundsEnd) {
      const center = {
        x: (Number(content.boundsStart.x) + Number(content.boundsEnd.x)) / 2,
        y: (Number(content.boundsStart.y) + Number(content.boundsEnd.y)) / 2,
      };
      add(node, path, kind, name, center, (x, y) => {
        const dx = x - center.x;
        const dy = y - center.y;
        content.boundsStart.x += dx;
        content.boundsStart.y += dy;
        content.boundsEnd.x += dx;
        content.boundsEnd.y += dy;
        center.x = x;
        center.y = y;
      }, content);
    }

    for (const [childKind, children] of Object.entries(node.children || {})) {
      if (!Array.isArray(children)) continue;
      children.forEach((child, index) => visit(child, `${path}/${childKind}[${index}]`, depth + 1));
    }
  };

  visit(data.root, "root", 0);
  return nodes;
}

export function moveMapbinNodes(nodes, dx, dy) {
  if (!Array.isArray(nodes) || !nodes.length || nodes.length > 20_000) {
    throw new Error("Select one or more positioned MAPBIN nodes to move.");
  }
  const offsetX = Number(dx);
  const offsetY = Number(dy);
  if (![offsetX, offsetY].every((value) => Number.isFinite(value) && Number.isFinite(Math.fround(value)))) {
    throw new TypeError("MAPBIN movement offsets must be finite 32-bit numbers.");
  }
  const seen = new Set();
  const plans = nodes.map((node) => {
    if (!node?.key || typeof node.setPosition !== "function" || !node.point ||
        !Number.isFinite(Number(node.point.x)) || !Number.isFinite(Number(node.point.y)) ||
        seen.has(node.key)) {
      throw new Error("Every selected MAPBIN node must be unique and have a valid position.");
    }
    seen.add(node.key);
    const x = Number(node.point.x) + offsetX;
    const y = Number(node.point.y) + offsetY;
    if (![x, y].every((value) => Number.isFinite(value) && Number.isFinite(Math.fround(value)))) {
      throw new RangeError("Group movement would exceed MAPBIN's finite 32-bit coordinate range; no nodes were moved.");
    }
    return { node, x, y };
  });
  for (const { node, x, y } of plans) {
    node.setPosition(x, y, node.point.z);
    node.point.x = x;
    node.point.y = y;
  }
  return nodes;
}

export function updateMapbinNodeData(data, key, updatedData) {
  if (!updatedData || Array.isArray(updatedData) || typeof updatedData !== "object") {
    throw new TypeError("MAPBIN node data must be a JSON object.");
  }
  const node = collectMapbinNodes(data).find((candidate) => candidate.key === key);
  if (!node) throw new Error("The selected MAPBIN node is no longer available.");
  for (const property of Object.keys(node.sourceData)) delete node.sourceData[property];
  Object.assign(node.sourceData, updatedData);
  return node;
}

export function updateMapbinNodeName(data, key, name) {
  const selected = collectMapbinNodes(data).find((candidate) => candidate.key === key);
  if (!selected) throw new Error("The selected MAPBIN node is no longer available.");
  if (![2, 3, 4, 5, 6, 7, 8].includes(selected.nodeType) || typeof selected.sourceData.name !== "string") {
    throw new Error("This MAPBIN node has no safely editable plain-text name.");
  }
  const value = String(name);
  if (value.includes("\u0000")) throw new Error("MAPBIN node names cannot contain a null character.");
  const byteLimit = [2, 3, 4].includes(selected.nodeType) ? 32 : 64;
  if (textEncoder.encode(value).length > byteLimit) {
    throw new Error(`This MAPBIN node name exceeds its ${byteLimit}-byte field limit.`);
  }
  selected.sourceData.name = value;
  selected.name = value;
  const pointMarker = selected.key.match(/\/point \d+$/)?.[0] || "";
  selected.label = `${selected.kind} · ${value}${pointMarker.replaceAll("/", " ")}`;
  return selected;
}

export class MapbinVisualEditor {
  constructor(canvas, { onSelect = () => {}, onChange = () => {}, getNodeImage = () => null } = {}) {
    this.canvas = canvas;
    this.context = canvas?.getContext("2d");
    this.onSelect = onSelect;
    this.onChange = onChange;
    this.getNodeImage = getNodeImage;
    this.data = null;
    this.nodes = [];
    this.selectedKey = null;
    this.selectedKeys = new Set();
    this.dragKey = null;
    this.dragKeys = new Set();
    this.dragWorld = null;
    this.transform = null;

    this.canvas?.addEventListener("keydown", (event) => this.keyDown(event));
    this.canvas?.addEventListener("pointerdown", (event) => this.pointerDown(event));
    this.canvas?.addEventListener("pointermove", (event) => this.pointerMove(event));
    this.canvas?.addEventListener("pointerup", () => this.pointerUp());
    this.canvas?.addEventListener("pointercancel", () => this.pointerUp());
    if (this.canvas && typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.render());
      this.resizeObserver.observe(this.canvas);
    } else {
      window.addEventListener("resize", () => this.render());
    }
    this.render();
  }

  setNodeImageResolver(getNodeImage) {
    this.getNodeImage = typeof getNodeImage === "function" ? getNodeImage : () => null;
    this.render();
  }

  setData(data) {
    this.data = data;
    this.nodes = collectMapbinNodes(data);
    const availableKeys = new Set(this.nodes.map((node) => node.key));
    this.selectedKeys = new Set([...this.selectedKeys].filter((key) => availableKeys.has(key)));
    if (!this.selectedKeys.size && this.nodes[0]) this.selectedKeys.add(this.nodes[0].key);
    if (!this.selectedKeys.has(this.selectedKey)) this.selectedKey = [...this.selectedKeys].at(-1) || null;
    this.render();
    this.onSelect(this.getSelected(), this.getSelectedNodes());
    return this.nodes;
  }

  getSelected() {
    return this.nodes.find((node) => node.key === this.selectedKey) || null;
  }

  getSelectedNodes() {
    return this.nodes.filter((node) => this.selectedKeys.has(node.key));
  }

  setSelection(keys, primaryKey = null) {
    const validKeys = new Set(this.nodes.map((node) => node.key));
    const selected = [...new Set(keys)].filter((key) => validKeys.has(key));
    this.selectedKeys = new Set(selected);
    this.selectedKey = primaryKey && this.selectedKeys.has(primaryKey)
      ? primaryKey
      : selected.at(-1) || null;
    this.render();
    this.onSelect(this.getSelected(), this.getSelectedNodes());
  }

  select(key) {
    if (!this.nodes.some((node) => node.key === key)) return;
    this.setSelection([key], key);
  }

  setSelectedPosition(x, y, z = 0) {
    const selected = this.getSelected();
    if (this.selectedKeys.size !== 1 || !selected || !Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) return false;
    selected.setPosition(Number(x), Number(y), Number(z) || 0);
    selected.point.x = Number(x);
    selected.point.y = Number(y);
    if (selected.hasZ) selected.point.z = Number(z) || 0;
    this.render();
    this.onSelect(selected, this.getSelectedNodes());
    this.onChange(this.data, selected);
    return true;
  }

  canvasPoint(event) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  worldToScreen(point) {
    const t = this.transform;
    return {
      x: t.left + (point.x - t.minX) * t.scale,
      y: t.top + (t.maxY - point.y) * t.scale,
    };
  }

  screenToWorld(point) {
    const t = this.transform;
    return {
      x: t.minX + (point.x - t.left) / t.scale,
      y: t.maxY - (point.y - t.top) / t.scale,
    };
  }

  keyDown(event) {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "a") {
      event.preventDefault();
      this.setSelection(this.nodes.map((node) => node.key));
      return;
    }
    if (event.key === "Escape" && this.selectedKeys.size) {
      event.preventDefault();
      this.setSelection([]);
    }
  }

  pointerDown(event) {
    if (!this.transform || !this.nodes.length) return;
    const point = this.canvasPoint(event);
    let nearest = null;
    let distance = 20;
    for (const node of this.nodes) {
      const screen = this.worldToScreen(node.point);
      const current = Math.hypot(screen.x - point.x, screen.y - point.y);
      if (current < distance) {
        nearest = node;
        distance = current;
      }
    }
    if (!nearest) return;
    const isAdditive = event.shiftKey || event.ctrlKey || event.metaKey;
    if (isAdditive) {
      const next = new Set(this.selectedKeys);
      if (next.has(nearest.key)) next.delete(nearest.key);
      else next.add(nearest.key);
      this.setSelection([...next], next.has(nearest.key) ? nearest.key : null);
      if (!next.has(nearest.key)) return;
    } else if (!this.selectedKeys.has(nearest.key)) {
      this.select(nearest.key);
    } else {
      this.setSelection([...this.selectedKeys], nearest.key);
    }
    this.dragKey = nearest.key;
    this.dragKeys = new Set(this.selectedKeys);
    this.dragWorld = this.screenToWorld(point);
    this.canvas.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  }

  pointerMove(event) {
    if (!this.dragKey || !this.dragWorld) return;
    const point = this.screenToWorld(this.canvasPoint(event));
    const dx = point.x - this.dragWorld.x;
    const dy = point.y - this.dragWorld.y;
    if (!dx && !dy) return;
    const selected = this.nodes.filter((entry) => this.dragKeys.has(entry.key));
    moveMapbinNodes(selected, dx, dy);
    this.dragWorld = point;
    this.render();
    this.onSelect(this.getSelected(), this.getSelectedNodes());
  }

  pointerUp() {
    if (!this.dragKey) return;
    const selected = this.getSelected();
    this.dragKey = null;
    this.dragKeys.clear();
    this.dragWorld = null;
    if (selected) {
      this.onSelect(selected, this.getSelectedNodes());
      this.onChange(this.data, selected, this.getSelectedNodes());
    }
  }

  render() {
    if (!this.canvas || !this.context) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const width = Math.round(rect.width * dpr);
    const height = Math.round(rect.height * dpr);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const ctx = this.context;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.fillStyle = "#11131b";
    ctx.fillRect(0, 0, rect.width, rect.height);

    const visibleNodes = this.nodes.slice(0, 5_000);
    if (!visibleNodes.length) {
      this.transform = null;
      ctx.fillStyle = "#a3a9bb";
      ctx.font = "13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Load a MAPBIN to view its positioned nodes", rect.width / 2, rect.height / 2);
      return;
    }

    let minX = Math.min(...visibleNodes.map((node) => node.point.x));
    let maxX = Math.max(...visibleNodes.map((node) => node.point.x));
    let minY = Math.min(...visibleNodes.map((node) => node.point.y));
    let maxY = Math.max(...visibleNodes.map((node) => node.point.y));
    if (maxX - minX < 1) { minX -= 50; maxX += 50; }
    if (maxY - minY < 1) { minY -= 50; maxY += 50; }
    const margin = 30;
    const scale = Math.max(0.0001, Math.min(
      (rect.width - margin * 2) / (maxX - minX),
      (rect.height - margin * 2) / (maxY - minY),
    ));
    const contentW = (maxX - minX) * scale;
    const contentH = (maxY - minY) * scale;
    this.transform = {
      minX, maxY, scale,
      left: (rect.width - contentW) / 2,
      top: (rect.height - contentH) / 2,
    };

    ctx.strokeStyle = "#ffffff12";
    ctx.lineWidth = 1;
    for (let index = 0; index <= 10; index += 1) {
      const x = margin + ((rect.width - margin * 2) * index) / 10;
      const y = margin + ((rect.height - margin * 2) * index) / 10;
      ctx.beginPath(); ctx.moveTo(x, margin); ctx.lineTo(x, rect.height - margin); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(margin, y); ctx.lineTo(rect.width - margin, y); ctx.stroke();
    }

    for (const node of visibleNodes) {
      const point = this.worldToScreen(node.point);
      const selected = this.selectedKeys.has(node.key);
      const primary = node.key === this.selectedKey;
      const sprite = this.getNodeImage?.(node);
      if (sprite?.image?.complete && sprite.image.naturalWidth > 0) {
        const imageScale = Math.min(1, 56 / Math.max(sprite.image.naturalWidth, sprite.image.naturalHeight));
        const width = sprite.image.naturalWidth * imageScale;
        const height = sprite.image.naturalHeight * imageScale;
        ctx.save();
        ctx.translate(point.x, point.y);
        if (Number.isFinite(sprite.rotation) && sprite.rotation) ctx.rotate(sprite.rotation);
        const top = sprite.anchor === "bottom_center" ? -height : -height / 2;
        ctx.drawImage(sprite.image, -width / 2, top, width, height);
        if (selected) {
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = primary ? 2 : 1.4;
          ctx.strokeRect(-width / 2 - 2, top - 2, width + 4, height + 4);
        }
        ctx.restore();
      } else {
        ctx.beginPath();
        if (node.kind === "MapItemSet") {
          ctx.moveTo(point.x, point.y - 7); ctx.lineTo(point.x + 7, point.y);
          ctx.lineTo(point.x, point.y + 7); ctx.lineTo(point.x - 7, point.y); ctx.closePath();
        } else if (node.kind === "MapObjSet" || node.kind === "MapEnemySet" || node.kind === "MapTerrain") {
          ctx.roundRect(point.x - 6, point.y - 6, 12, 12, 3);
        } else {
          ctx.arc(point.x, point.y, 6, 0, Math.PI * 2);
        }
        ctx.fillStyle = COLORS[node.kind] || "#91e6c0";
        ctx.fill();
        if (selected) {
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = primary ? 2 : 1.4;
          ctx.stroke();
        }
      }
    }
    ctx.fillStyle = "#a3a9bb";
    ctx.font = "10px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(
      `${visibleNodes.length.toLocaleString()} positioned nodes${this.nodes.length > visibleNodes.length ? " · showing first 5,000" : ""} · drag a marker to move it`,
      12, rect.height - 10,
    );
  }
}
