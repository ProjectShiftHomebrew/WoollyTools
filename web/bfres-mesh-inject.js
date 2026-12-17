import { composeBone, readBfresModels } from "./bfres-model.js";

const decoder = new TextDecoder();
const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const MAX_IMPORT_BYTES = 512 * 1024 * 1024;

function fail(message) {
  throw new Error(message);
}

function requireRange(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
      offset < 0 || length < 0 || offset + length > bytes.length) {
    fail(`${label} points outside the file.`);
  }
}

function asBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  fail("Expected a binary GLB or BFRES file.");
}

function readGlb(input) {
  const bytes = asBytes(input);
  requireRange(bytes, 0, 12, "GLB header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) fail("The selected file is not a GLB.");
  if (view.getUint32(4, true) !== 2) fail("Only glTF binary version 2 is supported.");
  if (view.getUint32(8, true) !== bytes.length) fail("The GLB declared length does not match the file.");
  if (bytes.length > MAX_IMPORT_BYTES) fail("The GLB exceeds the 512 MiB browser import limit.");

  let cursor = 12;
  let jsonBytes = null;
  let binaryChunk = null;
  while (cursor < bytes.length) {
    requireRange(bytes, cursor, 8, "GLB chunk header");
    const chunkLength = view.getUint32(cursor, true);
    const chunkType = view.getUint32(cursor + 4, true);
    const chunkStart = cursor + 8;
    requireRange(bytes, chunkStart, chunkLength, "GLB chunk");
    if (chunkLength % 4 !== 0) fail("GLB chunk lengths must be aligned to four bytes.");
    if (chunkType === JSON_CHUNK) {
      if (jsonBytes) fail("The GLB contains more than one JSON chunk.");
      jsonBytes = bytes.subarray(chunkStart, chunkStart + chunkLength);
    } else if (chunkType === BIN_CHUNK) {
      if (binaryChunk) fail("The GLB contains more than one binary chunk.");
      binaryChunk = bytes.subarray(chunkStart, chunkStart + chunkLength);
    }
    cursor = chunkStart + chunkLength;
  }
  if (cursor !== bytes.length || !jsonBytes || !binaryChunk) {
    fail("The GLB must contain one JSON chunk and one embedded binary chunk.");
  }

  let gltf;
  try {
    gltf = JSON.parse(decoder.decode(jsonBytes).trim());
  } catch (error) {
    fail(`The GLB JSON is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (gltf?.asset?.version !== "2.0") fail("The GLB does not declare glTF 2.0.");
  if (gltf.extensionsRequired?.length || gltf.extensionsUsed?.length) {
    fail("GLB extensions are not supported by the fixed-layout BFRES importer.");
  }
  if (gltf.animations?.length) fail("Animated GLB import is not supported; the BFRES remains unchanged.");
  if (gltf.skins?.length) fail("Skinned GLB import is not supported; the BFRES remains unchanged.");
  if (!Array.isArray(gltf.buffers) || gltf.buffers.length !== 1 ||
      gltf.buffers[0].uri || !Number.isSafeInteger(gltf.buffers[0].byteLength)) {
    fail("The GLB must use one embedded binary buffer.");
  }
  if (gltf.buffers[0].byteLength > binaryChunk.length) {
    fail("The GLB binary buffer is shorter than its declared byte length.");
  }
  const binary = binaryChunk.subarray(0, gltf.buffers[0].byteLength);
  return { gltf, binary };
}

const COMPONENTS = Object.freeze({
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
});

const COMPONENT_BYTES = Object.freeze({
  5120: 1,
  5121: 1,
  5122: 2,
  5123: 2,
  5125: 4,
  5126: 4,
});

function readAccessor(gltf, binary, accessorIndex, {
  type,
  componentTypes,
  normalizedComponentTypes = [],
  label,
}) {
  const accessor = gltf.accessors?.[accessorIndex];
  if (!accessor || !Number.isSafeInteger(accessor.count) || accessor.count < 1) {
    fail(`${label} references an invalid accessor.`);
  }
  if (accessor.sparse) fail(`${label} uses a sparse accessor, which this importer does not support.`);
  if (type && accessor.type !== type) fail(`${label} must use a ${type} accessor.`);
  const normalized = accessor.normalized === true;
  if (normalized && !normalizedComponentTypes.includes(accessor.componentType)) {
    fail(`${label} uses a normalized accessor unsupported by this importer.`);
  }
  if (!normalized && normalizedComponentTypes.includes(accessor.componentType)) {
    fail(`${label} integer components must use glTF normalization.`);
  }
  if (!COMPONENTS[accessor.type]) fail(`${label} uses an unsupported accessor type.`);
  if (componentTypes && !componentTypes.includes(accessor.componentType)) {
    fail(`${label} uses an unsupported component type.`);
  }
  const componentBytes = COMPONENT_BYTES[accessor.componentType];
  if (!componentBytes) fail(`${label} uses an unsupported component type.`);
  const viewIndex = accessor.bufferView;
  const bufferView = gltf.bufferViews?.[viewIndex];
  if (!bufferView || bufferView.buffer !== 0 ||
      !Number.isSafeInteger(bufferView.byteLength) || bufferView.byteLength < 0) {
    fail(`${label} references an invalid buffer view.`);
  }
  const viewOffset = bufferView.byteOffset ?? 0;
  const accessorOffset = accessor.byteOffset ?? 0;
  const elementBytes = COMPONENTS[accessor.type] * componentBytes;
  const stride = bufferView.byteStride ?? elementBytes;
  if (!Number.isSafeInteger(viewOffset) || !Number.isSafeInteger(accessorOffset) ||
      !Number.isSafeInteger(bufferView.byteLength) ||
      !Number.isSafeInteger(stride) || accessorOffset < 0 || stride < elementBytes ||
      stride % componentBytes !== 0 || accessorOffset % componentBytes !== 0) {
    fail(`${label} has an invalid byte offset or stride.`);
  }
  if (bufferView.byteStride !== undefined &&
      (bufferView.byteStride < 4 || bufferView.byteStride > 252 || bufferView.byteStride % 4 !== 0)) {
    fail(`${label} uses a byte stride outside the glTF range.`);
  }
  const lastEnd = viewOffset + accessorOffset + stride * (accessor.count - 1) + elementBytes;
  const viewEnd = viewOffset + bufferView.byteLength;
  if (!Number.isSafeInteger(lastEnd) || !Number.isSafeInteger(viewEnd) ||
      viewEnd > binary.length || lastEnd > viewEnd) {
    fail(`${label} reads beyond its buffer view.`);
  }

  const data = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
  const result = new Array(accessor.count);
  const readComponent = (offset) => {
    switch (accessor.componentType) {
      case 5120: return data.getInt8(offset);
      case 5121: return data.getUint8(offset);
      case 5122: return data.getInt16(offset, true);
      case 5123: return data.getUint16(offset, true);
      case 5125: return data.getUint32(offset, true);
      case 5126: return data.getFloat32(offset, true);
      default: fail(`${label} uses an unsupported component type.`);
    }
  };
  const decodeComponent = (value) => {
    if (!normalized) return value;
    switch (accessor.componentType) {
      case 5120: return Math.max(value / 127, -1);
      case 5121: return value / 255;
      case 5122: return Math.max(value / 32767, -1);
      case 5123: return value / 65535;
      default: fail(`${label} uses an unsupported normalized component type.`);
    }
  };
  for (let index = 0; index < accessor.count; index += 1) {
    const offset = viewOffset + accessorOffset + index * stride;
    if (COMPONENTS[accessor.type] === 1) {
      result[index] = decodeComponent(readComponent(offset));
    } else {
      const values = new Array(COMPONENTS[accessor.type]);
      for (let component = 0; component < values.length; component += 1) {
        values[component] = decodeComponent(readComponent(offset + component * componentBytes));
        if (!Number.isFinite(values[component])) fail(`${label} contains a non-finite value.`);
      }
      result[index] = values;
    }
  }
  return { accessor, values: result };
}

function identityTransform(node) {
  if (node.matrix) {
    return Array.isArray(node.matrix) && node.matrix.length === 16 &&
      node.matrix.every((value, index) => value === (index % 5 === 0 ? 1 : 0));
  }
  return (!node.translation || (node.translation.length === 3 && node.translation.every((value) => value === 0))) &&
    (!node.rotation || (node.rotation.length === 4 &&
      node.rotation.every((value, index) => value === (index === 3 ? 1 : 0)))) &&
    (!node.scale || (node.scale.length === 3 && node.scale.every((value) => value === 1)));
}

function readReferenceBoneTransform(node) {
  if (node.matrix !== undefined) {
    if (!Array.isArray(node.matrix) || node.matrix.length !== 16 ||
        node.matrix.some((value) => !Number.isFinite(value))) {
      fail("A GLB reference bone has an invalid transform matrix.");
    }
    return Array.from({ length: 16 }, (_, element) =>
      node.matrix[(element % 4) * 4 + Math.floor(element / 4)]);
  }
  const translation = node.translation ?? [0, 0, 0];
  const rotation = node.rotation ?? [0, 0, 0, 1];
  const scale = node.scale ?? [1, 1, 1];
  if (translation.length !== 3 || rotation.length !== 4 || scale.length !== 3 ||
      [...translation, ...rotation, ...scale].some((value) => !Number.isFinite(value))) {
    fail("A GLB reference bone has invalid translation, rotation, or scale values.");
  }
  return Array.from(composeBone(scale, rotation, translation, true));
}

/** Reads the supported static triangle subset of a GLB without dropping required data. */
export function parseGlbMeshImport(input) {
  const { gltf, binary } = readGlb(input);
  if (!Array.isArray(gltf.meshes) || !gltf.meshes.length ||
      !Array.isArray(gltf.nodes) || !gltf.nodes.length) {
    fail("The GLB has no mesh scene to import.");
  }
  const sceneIndex = gltf.scene ?? 0;
  const scene = gltf.scenes?.[sceneIndex];
  if (!scene || !Array.isArray(scene.nodes)) fail("The GLB has no valid active scene.");

  const meshNodes = [];
  const visitedNodes = new Set();
  const visitNode = (nodeIndex, role = "scene", referenceBones = [], parentBone = null) => {
    const node = gltf.nodes[nodeIndex];
    if (!node || visitedNodes.has(nodeIndex)) fail("The GLB scene contains an invalid or repeated node.");
    visitedNodes.add(nodeIndex);

    if (role === "bone" || (role === "model-child" && node.extras?.woollyToolsBoneReference === true)) {
      if (node.extras?.woollyToolsBoneReference !== true || node.mesh !== undefined || node.skin !== undefined) {
        fail("Only WoollyTools reference-bone hierarchies may be ignored by the fixed-layout importer.");
      }
      const name = String(node.name || "");
      referenceBones.push({
        name,
        parent: parentBone,
        local: readReferenceBoneTransform(node),
      });
      for (const child of node.children || []) visitNode(child, "bone", referenceBones, name);
      return;
    }
    if (role === "model-root") {
      if (node.extras?.woollyToolsModelRoot !== true || node.mesh !== undefined ||
          node.skin !== undefined || !identityTransform(node)) {
        fail("Hierarchical GLB nodes are not supported by the fixed-layout importer.");
      }
      for (const child of node.children || []) {
        visitNode(child, gltf.nodes[child]?.extras?.woollyToolsBoneReference ? "bone" : "model-child", referenceBones);
      }
      return;
    }
    if (node.children?.length) fail("Hierarchical GLB nodes are not supported by the fixed-layout importer.");
    if (node.skin !== undefined) fail("Skinned GLB nodes are not supported by the fixed-layout importer.");
    if (!identityTransform(node)) fail("Transformed GLB nodes are not supported; apply transforms before import.");
    if (!Number.isSafeInteger(node.mesh) || !gltf.meshes[node.mesh]) fail("Every scene node must reference a mesh.");
    meshNodes.push({ node, mesh: gltf.meshes[node.mesh], referenceBones });
  };
  for (const nodeIndex of scene.nodes) {
    const node = gltf.nodes[nodeIndex];
    visitNode(nodeIndex, node?.extras?.woollyToolsModelRoot ? "model-root" : "scene", []);
  }
  if (meshNodes.length !== gltf.meshes.length) {
    fail("Every GLB mesh must be referenced once by the active scene.");
  }
  if (visitedNodes.size !== gltf.nodes.length) {
    fail("Every GLB node must belong to the active, flat scene.");
  }

  const models = meshNodes.map(({ node, mesh }, modelIndex) => {
    if (!Array.isArray(mesh.primitives) || !mesh.primitives.length) {
      fail(`GLB mesh ${mesh.name || modelIndex} contains no primitives.`);
    }
    const shapes = mesh.primitives.map((primitive, shapeIndex) => {
      if (primitive.mode !== undefined && primitive.mode !== 4) {
        fail(`GLB primitive ${shapeIndex + 1} is not a triangle list.`);
      }
      if (primitive.targets?.length) fail("Morph-target meshes are not supported by the BFRES importer.");
      const attributes = primitive.attributes || {};
      const allowed = new Set(["POSITION", "NORMAL", "TEXCOORD_0"]);
      const unsupported = Object.keys(attributes).filter((name) => !allowed.has(name));
      if (unsupported.length) {
        fail(`Unsupported required vertex attributes: ${unsupported.join(", ")}.`);
      }
      if (!Number.isSafeInteger(attributes.POSITION)) {
        fail(`GLB primitive ${shapeIndex + 1} has no POSITION accessor.`);
      }
      const position = readAccessor(gltf, binary, attributes.POSITION, {
        type: "VEC3", componentTypes: [5126], label: `Primitive ${shapeIndex + 1} POSITION`,
      }).values;
      const normals = attributes.NORMAL === undefined ? null : readAccessor(gltf, binary, attributes.NORMAL, {
        type: "VEC3",
        componentTypes: [5126, 5120, 5122],
        normalizedComponentTypes: [5120, 5122],
        label: `Primitive ${shapeIndex + 1} NORMAL`,
      }).values;
      const uvs = attributes.TEXCOORD_0 === undefined ? null : readAccessor(gltf, binary, attributes.TEXCOORD_0, {
        type: "VEC2",
        componentTypes: [5126, 5121, 5123],
        normalizedComponentTypes: [5121, 5123],
        label: `Primitive ${shapeIndex + 1} TEXCOORD_0`,
      }).values;
      if (normals && normals.length !== position.length) fail("GLB NORMAL count does not match POSITION.");
      if (uvs && uvs.length !== position.length) fail("GLB TEXCOORD_0 count does not match POSITION.");
      let indices;
      if (primitive.indices === undefined) {
        indices = Array.from({ length: position.length }, (_, index) => index);
      } else {
        indices = readAccessor(gltf, binary, primitive.indices, {
          type: "SCALAR", componentTypes: [5121, 5123, 5125],
          label: `Primitive ${shapeIndex + 1} indices`,
        }).values;
      }
      if (indices.length < 3 || indices.length % 3 !== 0) {
        fail(`GLB primitive ${shapeIndex + 1} does not contain complete triangles.`);
      }
      if (indices.some((index) => index >= position.length)) {
        fail(`GLB primitive ${shapeIndex + 1} has an index outside its POSITION accessor.`);
      }
      let materialName = "Default";
      if (primitive.material !== undefined) {
        const material = gltf.materials?.[primitive.material];
        if (!material) fail(`GLB primitive ${shapeIndex + 1} references a missing material.`);
        const pbr = material.pbrMetallicRoughness || {};
        if (material.normalTexture || material.occlusionTexture || material.emissiveTexture ||
            material.extensions || material.alphaMode || material.doubleSided ||
            (material.emissiveFactor && material.emissiveFactor.some((value) => value !== 0)) ||
            (pbr.baseColorTexture || pbr.metallicRoughnessTexture) ||
            (pbr.baseColorFactor && pbr.baseColorFactor.some((value) => value !== 1)) ||
            (pbr.metallicFactor !== undefined && pbr.metallicFactor !== 0) ||
            (pbr.roughnessFactor !== undefined && pbr.roughnessFactor !== 1)) {
          fail(`GLB material "${material.name || primitive.material}" has properties that cannot be represented in BFRES.`);
        }
        materialName = String(material.name || `material_${primitive.material}`);
      }
      const shapeName = primitive.extras?.woollyToolsShapeName;
      if (typeof shapeName !== "string" || !shapeName.trim()) {
        fail(`GLB primitive ${shapeIndex + 1} is missing WoollyTools shape identity metadata.`);
      }
      return {
        name: shapeName,
        material: materialName,
        positions: Float32Array.from(position.flat()),
        normals: normals ? Float32Array.from(normals.flat()) : null,
        uvs: uvs ? Float32Array.from(uvs.flat()) : null,
        indices: Uint32Array.from(indices),
      };
    });
    return {
      name: String(mesh.name || node.name || `model_${modelIndex}`),
      shapes,
      referenceBones: meshNodes[modelIndex].referenceBones,
    };
  });

  const modelNames = new Set();
  for (const model of models) {
    if (modelNames.has(model.name)) fail(`The GLB repeats model name "${model.name}".`);
    modelNames.add(model.name);
  }
  return { models };
}

class BigEndianReader {
  constructor(bytes) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  u8(offset, label = "byte") {
    requireRange(this.bytes, offset, 1, label);
    return this.view.getUint8(offset);
  }

  u16(offset, label = "u16") {
    requireRange(this.bytes, offset, 2, label);
    return this.view.getUint16(offset, false);
  }

  u32(offset, label = "u32") {
    requireRange(this.bytes, offset, 4, label);
    return this.view.getUint32(offset, false);
  }

  i32(offset, label = "relative pointer") {
    requireRange(this.bytes, offset, 4, label);
    return this.view.getInt32(offset, false);
  }

  rel(fieldOffset, label = "relative pointer") {
    const value = this.i32(fieldOffset, label);
    const target = value ? fieldOffset + value : 0;
    if (target) requireRange(this.bytes, target, 1, label);
    return target;
  }

  string(fieldOffset, label = "name") {
    const start = this.rel(fieldOffset, label);
    if (!start) return "";
    let end = start;
    const limit = Math.min(this.bytes.length, start + 4096);
    while (end < limit && this.bytes[end] !== 0) end += 1;
    if (end === limit) fail(`The BFRES ${label} is unterminated or too long.`);
    return decoder.decode(this.bytes.subarray(start, end));
  }

  dict(fieldOffset, label) {
    const start = this.rel(fieldOffset, `${label} dictionary pointer`);
    if (!start) return [];
    const count = this.u32(start + 4, `${label} count`);
    if (count > 100_000) fail(`The BFRES ${label} dictionary is too large.`);
    requireRange(this.bytes, start + 24, count * 16, `${label} dictionary nodes`);
    return Array.from({ length: count }, (_, index) => {
      const node = start + 24 + index * 16;
      return {
        name: this.string(node + 8, `${label} name`),
        offset: this.rel(node + 12, `${label} data pointer`),
      };
    });
  }
}

function bfresModelLayouts(bytes, version, requestedName) {
  const reader = new BigEndianReader(bytes);
  if (decoder.decode(bytes.subarray(0, 4)) !== "FRES") fail("The selected file is not a BFRES.");
  if (reader.u16(8, "BFRES byte order") !== 0xfeff) {
    fail("Only big-endian Wii U BFRES files are supported by this fixed-layout importer.");
  }
  if (version < 0x03000000 || version >= 0x04000000) {
    fail("Only Wii U BFRES 3.x files are supported by this fixed-layout importer.");
  }
  const models = reader.dict(0x20, "model").filter((model) => model.name === requestedName);
  if (models.length !== 1) fail(`The BFRES has no unique model named "${requestedName}".`);
  return models.map(({ name, offset }) => {
    if (!offset || decoder.decode(bytes.subarray(offset, offset + 4)) !== "FMDL") {
      fail(`BFRES model "${name}" has no FMDL record.`);
    }
    const vertexArray = reader.rel(offset + 16, `${name} vertex array pointer`);
    const vertexCount = reader.u16(offset + 32, `${name} vertex buffer count`);
    requireRange(bytes, vertexArray, vertexCount * 0x20, `${name} vertex buffer array`);
    const vertexBuffers = Array.from({ length: vertexCount }, (_, index) => {
      const at = vertexArray + index * 0x20;
      if (decoder.decode(bytes.subarray(at, at + 4)) !== "FVTX") {
        fail(`BFRES model "${name}" has an invalid FVTX record.`);
      }
      const attributeCount = reader.u8(at + 4, "FVTX attribute count");
      const bufferCount = reader.u8(at + 5, "FVTX buffer count");
      const count = reader.u32(at + 8, "FVTX vertex count");
      if (!count || count > 4_000_000) fail("The BFRES FVTX vertex count is outside the browser limit.");
      const attributesAt = reader.rel(at + 16, "FVTX attribute array pointer");
      const buffersAt = reader.rel(at + 24, "FVTX buffer array pointer");
      requireRange(bytes, attributesAt, attributeCount * 0x0c, "FVTX attributes");
      requireRange(bytes, buffersAt, bufferCount * 0x18, "FVTX buffer descriptors");
      const attributes = Array.from({ length: attributeCount }, (_, attributeIndex) => {
        const item = attributesAt + attributeIndex * 0x0c;
        return {
          name: reader.string(item, "FVTX attribute name"),
          bufferIndex: reader.u8(item + 4, "FVTX attribute buffer index"),
          offset: reader.u16(item + 6, "FVTX attribute offset"),
          format: reader.u32(item + 8, "FVTX attribute format"),
        };
      });
      const buffers = Array.from({ length: bufferCount }, (_, bufferIndex) => {
        const item = buffersAt + bufferIndex * 0x18;
        const size = reader.u32(item + 4, "FVTX buffer size");
        const stride = reader.u16(item + 12, "FVTX buffer stride");
        const dataOffset = reader.rel(item + 20, "FVTX buffer data pointer");
        if (!size || !stride || !dataOffset) fail("The BFRES FVTX buffer has incomplete data.");
        requireRange(bytes, dataOffset, size, "FVTX vertex data");
        return { size, stride, dataOffset };
      });
      if (attributes.some((attribute) => !buffers[attribute.bufferIndex])) {
        fail(`BFRES model "${name}" has an attribute with an invalid buffer index.`);
      }
      return { vertexCount: count, attributes, buffers };
    });

    const shapeEntries = reader.dict(offset + 20, `${name} shape`);
    const materials = reader.dict(offset + 24, `${name} material`).map(({ name: materialName }) => materialName);
    const shapes = shapeEntries.map(({ name: shapeName, offset: shapeOffset }) => {
      if (!shapeOffset || decoder.decode(bytes.subarray(shapeOffset, shapeOffset + 4)) !== "FSHP") {
        fail(`BFRES shape "${shapeName}" has no FSHP record.`);
      }
      const materialIndex = reader.u16(shapeOffset + 14, `${shapeName} material index`);
      const vertexBufferIndex = reader.u16(shapeOffset + 18, `${shapeName} FVTX index`);
      const meshCount = reader.u8(shapeOffset + 0x17, `${shapeName} LOD count`);
      const meshArray = reader.rel(shapeOffset + 0x24, `${shapeName} LOD pointer`);
      const vertexBuffer = vertexBuffers[vertexBufferIndex];
      if (!vertexBuffer) fail(`BFRES shape "${shapeName}" references a missing FVTX.`);
      if (meshCount !== 1 || !meshArray) {
        fail(`BFRES shape "${shapeName}" must have exactly one LOD for in-place mesh import.`);
      }
      const primitiveType = reader.u32(meshArray, `${shapeName} primitive type`);
      const indexFormat = reader.u32(meshArray + 4, `${shapeName} index format`);
      const indexCount = reader.u32(meshArray + 8, `${shapeName} index count`);
      const subMeshCount = reader.u16(meshArray + 12, `${shapeName} submesh count`);
      const subMeshArray = reader.rel(meshArray + 16, `${shapeName} submesh pointer`);
      const indexBuffer = reader.rel(meshArray + 20, `${shapeName} index buffer pointer`);
      const firstVertex = reader.u32(meshArray + 24, `${shapeName} first vertex`);
      if (primitiveType !== 4) fail(`BFRES shape "${shapeName}" is not stored as a triangle list.`);
      if (subMeshCount > 1) fail(`BFRES shape "${shapeName}" has multiple submeshes not supported by mesh import.`);
      if (subMeshCount === 1 && !subMeshArray) {
        fail(`BFRES shape "${shapeName}" has a missing submesh record.`);
      }
      const width = indexFormat === 1 || indexFormat === 9 ? 4 :
        indexFormat === 0 || indexFormat === 4 || indexFormat === 8 ? 2 : 0;
      if (!width) fail(`BFRES shape "${shapeName}" uses unsupported index format 0x${indexFormat.toString(16)}.`);
      const indexSize = reader.u32(indexBuffer + 4, `${shapeName} index buffer size`);
      const indexDataOffset = reader.rel(indexBuffer + 20, `${shapeName} index data pointer`);
      if (indexCount > indexSize / width) fail(`BFRES shape "${shapeName}" index data is truncated.`);
      requireRange(bytes, indexDataOffset, indexCount * width, `${shapeName} index data`);
      return {
        name: shapeName,
        offset: shapeOffset,
        material: materials[materialIndex] || `material_${materialIndex}`,
        vertexBufferIndex,
        vertexBuffer,
        lod: {
          primitiveType,
          indexFormat,
          indexCount,
          indexCountField: meshArray + 8,
          width,
          littleEndian: indexFormat === 0 || indexFormat === 1,
          indexDataOffset,
          firstVertex,
          indexBufferOffset: indexBuffer,
          indexBufferSizeField: indexBuffer + 4,
          indexDataPointerField: indexBuffer + 20,
          subMeshCount,
          subMeshOffset: subMeshCount ? reader.u32(subMeshArray, `${shapeName} submesh start`) : 0,
          subMeshLengthField: subMeshCount ? subMeshArray + 4 : 0,
          subMeshLength: subMeshCount ? reader.u32(subMeshArray + 4, `${shapeName} submesh length`) : 0,
        },
      };
    });
    return { name, offset, vertexBuffers, shapes };
  });
}

function halfToFloat(bits) {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >>> 10) & 0x1f;
  const fraction = bits & 0x3ff;
  if (exponent === 0) return sign * 2 ** -14 * (fraction / 1024);
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

function floatToHalf(value) {
  if (!Number.isFinite(value)) fail("The GLB contains a non-finite vertex value.");
  const input = new Float32Array([value]);
  const bits = new Uint32Array(input.buffer)[0];
  const sign = (bits >>> 16) & 0x8000;
  const exponent = (bits >>> 23) & 0xff;
  let mantissa = bits & 0x7fffff;
  if (exponent === 0xff) fail("The GLB contains a vertex value outside the BFRES half-float range.");
  let halfExponent = exponent - 127 + 15;
  if (halfExponent >= 31) fail("A GLB vertex value is outside the BFRES half-float range.");
  if (halfExponent <= 0) {
    if (halfExponent < -10) return sign;
    mantissa |= 0x800000;
    const shift = 14 - halfExponent;
    const rounded = (mantissa + (1 << (shift - 1)) - 1 + ((mantissa >> shift) & 1)) >> shift;
    return sign | rounded;
  }
  mantissa += 0xfff + ((mantissa >> 13) & 1);
  if (mantissa & 0x800000) {
    mantissa = 0;
    halfExponent += 1;
    if (halfExponent >= 31) fail("A GLB vertex value is outside the BFRES half-float range.");
  }
  return sign | (halfExponent << 10) | (mantissa >> 13);
}

function writeTracked(output, offset, bytes, writes) {
  requireRange(output, offset, bytes.length, "BFRES output data");
  for (let index = 0; index < bytes.length; index += 1) {
    const at = offset + index;
    const value = bytes[index];
    const previous = writes.get(at);
    if (previous !== undefined && previous !== value) {
      fail("The GLB edits conflict where BFRES shapes share a vertex or index buffer.");
    }
    writes.set(at, value);
    output[at] = value;
  }
}

function encodeVector(format, components, originalBytes, label) {
  if (components.some((value) => !Number.isFinite(value))) fail(`${label} contains a non-finite value.`);
  const output = originalBytes.slice();
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
  const writeFloat = (offset, value) => view.setFloat32(offset, value, false);
  switch (format) {
    case 0x80f: // GX2 half-float VEC4; preserve the source's fourth component.
      if (components.length < 3) fail(`${label} must have three components.`);
      for (let i = 0; i < 3; i += 1) view.setUint16(i * 2, floatToHalf(components[i]), false);
      break;
    case 0x808: // GX2 half-float VEC2.
      if (components.length !== 2) fail(`${label} format requires two components.`);
      components.forEach((value, index) => view.setUint16(index * 2, floatToHalf(value), false));
      break;
    case 0x80d: // GX2 float32 VEC2.
      if (components.length !== 2) fail(`${label} format requires two components.`);
      components.forEach((value, index) => writeFloat(index * 4, value));
      break;
    case 0x811: // GX2 float32 VEC3.
      if (components.length < 3) fail(`${label} must have three components.`);
      components.slice(0, 3).forEach((value, index) => writeFloat(index * 4, value));
      break;
    case 0x813: // GX2 float32 VEC4; preserve the source's fourth component.
      if (components.length < 3) fail(`${label} must have three components.`);
      components.slice(0, 3).forEach((value, index) => writeFloat(index * 4, value));
      break;
    case 0x20b: { // signed-normalized 10:10:10; preserve the top two bits.
      if (components.length < 3) fail(`${label} must have three components.`);
      const encode = (value) => {
        if (value < -1.001 || value > 1.001) fail(`${label} is outside the signed-normalized range.`);
        return Math.round(Math.max(-1, Math.min(1, value)) * 511) & 0x3ff;
      };
      const packed = ((view.getUint32(0, false) & 0xc0000000) |
        encode(components[0]) |
        (encode(components[1]) << 10) |
        (encode(components[2]) << 20)) >>> 0;
      view.setUint32(0, packed, false);
      break;
    }
    case 0x4: // unsigned normalized byte VEC2.
      if (components.length !== 2) fail(`${label} format requires two components.`);
      components.forEach((value, index) => {
        if (value < 0 || value > 1) fail(`${label} uses a value outside the unsigned-normalized range.`);
        view.setUint8(index, Math.round(value * 255));
      });
      break;
    default:
      fail(`${label} uses a BFRES vertex format (0x${format.toString(16)}) that cannot be rewritten safely.`);
  }
  return output;
}

function attributeByteLength(format) {
  switch (format) {
    case 0x80f: return 8;
    case 0x808: return 4;
    case 0x80d: return 8;
    case 0x811: return 12;
    case 0x813: return 16;
    case 0x20b: return 4;
    case 0x4: return 2;
    default: return 0;
  }
}

function writeVertexAttribute(output, vertexBuffer, attributeName, vectors, writes) {
  if (!vectors) return;
  const attribute = vertexBuffer.attributes.find((item) => item.name === attributeName);
  if (!attribute) fail(`The target BFRES has no ${attributeName} vertex attribute.`);
  const buffer = vertexBuffer.buffers[attribute.bufferIndex];
  const length = attributeByteLength(attribute.format);
  if (!length || attribute.offset + length > buffer.stride) {
    fail(`${attributeName} uses an unsupported or invalid BFRES attribute layout.`);
  }
  const finalByte = Math.max(0, vectors.length - 1) * buffer.stride + attribute.offset + length;
  if (finalByte > buffer.size) {
    fail(`${attributeName} exceeds its target BFRES vertex buffer.`);
  }
  vectors.forEach((vector, index) => {
    const at = buffer.dataOffset + index * buffer.stride + attribute.offset;
    const current = output.subarray(at, at + length);
    const encoded = encodeVector(attribute.format, vector, current, attributeName);
    writeTracked(output, at, encoded, writes);
  });
}

function withinExistingBounds(before, after, label) {
  for (let axis = 0; axis < 3; axis += 1) {
    let minimum = Infinity;
    let maximum = -Infinity;
    for (let index = axis; index < before.length; index += 3) {
      minimum = Math.min(minimum, before[index]);
      maximum = Math.max(maximum, before[index]);
    }
    for (let index = axis; index < after.length; index += 3) {
      if (after[index] < minimum - 1e-5 || after[index] > maximum + 1e-5) {
        fail(`${label} expands its existing bounds; this fixed-layout importer will not leave stale BFRES bounds.`);
      }
    }
  }
}

function encodeIndexBuffer(indices, lod, label) {
  const output = new Uint8Array(indices.length * lod.width);
  const view = new DataView(output.buffer);
  indices.forEach((index, position) => {
    const adjusted = index - lod.firstVertex;
    const max = lod.width === 2 ? 0xffff : 0xffffffff;
    if (!Number.isSafeInteger(adjusted) || adjusted < 0 || adjusted > max) {
      fail(`${label} has an index outside the target BFRES index range.`);
    }
    if (lod.width === 2) view.setUint16(position * 2, adjusted, lod.littleEndian);
    else view.setUint32(position * 4, adjusted, lod.littleEndian);
  });
  return output;
}

/**
 * Replaces matching unskinned Wii U BFRES geometry. Vertex counts remain fixed;
 * changed index buffers are appended and existing size/pointer fields are updated.
 */
export function injectBfresMeshGlb(inputBfres, inputGlb, { modelName } = {}) {
  const bytes = asBytes(inputBfres);
  requireRange(bytes, 0, 0x6c, "BFRES header");
  const reader = new BigEndianReader(bytes);
  const version = reader.u32(4, "BFRES version");
  const parsed = parseGlbMeshImport(inputGlb);
  const requestedName = modelName || parsed.models[0]?.name;
  const imported = parsed.models.find((model) => model.name === requestedName);
  if (!imported) fail(`The GLB has no model named "${requestedName}".`);

  const targetParsed = readBfresModels(bytes);
  const source = targetParsed.models.find((model) => model.name === requestedName);
  if (!source) fail(`The BFRES has no model named "${requestedName}".`);
  const identity = (matrix) => matrix?.length === 16 &&
    matrix.every((value, index) => Math.abs(value - (index % 5 === 0 ? 1 : 0)) <= 1e-6);
  if (source.shapes.some((shape) => shape.skinCount ||
      (source.skeleton.bones.length > 0 &&
        (!source.skeleton.bones[shape.shapeBone] ||
          !identity(source.skeleton.bones[shape.shapeBone].world))))) {
    fail("Skinned or transformed BFRES geometry is not supported yet; no source bytes were changed.");
  }
  if (source.shapes.length !== imported.shapes.length) {
    fail("The GLB must replace every existing BFRES shape; adding or removing shapes requires a full relocation rebuild.");
  }
  const sourceBoneReferences = source.skeleton.bones.map((bone) => ({
    name: bone.name || "",
    parent: bone.parentIndex >= 0 ? source.skeleton.bones[bone.parentIndex]?.name || "" : null,
    local: bone.local ? Array.from(bone.local) : [],
  })).sort((a, b) => `${a.name}\0${a.parent}`.localeCompare(`${b.name}\0${b.parent}`));
  const importedBoneReferences = (imported.referenceBones || [])
    .map((bone) => ({ name: bone.name, parent: bone.parent, local: bone.local }))
    .sort((a, b) => `${a.name}\0${a.parent}`.localeCompare(`${b.name}\0${b.parent}`));
  const boneReferencesMatch = sourceBoneReferences.length === importedBoneReferences.length &&
    sourceBoneReferences.every((reference, index) =>
      reference.name === importedBoneReferences[index].name &&
      reference.parent === importedBoneReferences[index].parent &&
      reference.local.length === importedBoneReferences[index].local.length &&
      reference.local.every((value, element) =>
        Math.abs(value - importedBoneReferences[index].local[element]) <= 1e-5));
  if (!boneReferencesMatch) {
    fail("GLB bone names, transforms, and hierarchy must match the BFRES; bone editing requires a verified skeleton rebuild.");
  }
  const layouts = bfresModelLayouts(bytes, version, requestedName);
  const layout = layouts.find((model) => model.name === requestedName);
  if (!layout || layout.shapes.length !== source.shapes.length) {
    fail("The BFRES shape layout does not match its decoded model.");
  }
  const glbByName = new Map(imported.shapes.map((shape) => [shape.name, shape]));
  if (glbByName.size !== imported.shapes.length) fail("The GLB repeats a shape identity.");
  const sourceByName = new Map(source.shapes.map((shape) => [shape.name, shape]));
  if (sourceByName.size !== source.shapes.length) fail("The BFRES repeats a shape name.");

  let output = bytes.slice();
  const writes = new Map();
  const indexBufferStates = new Map();
  const appendedIndexBuffers = new Map();
  for (const shapeLayout of layout.shapes) {
    const original = sourceByName.get(shapeLayout.name);
    const incoming = glbByName.get(shapeLayout.name);
    if (!original || !incoming) fail(`The GLB is missing BFRES shape "${shapeLayout.name}".`);
    if (incoming.material !== original.material) {
      fail(`Material "${incoming.material}" does not match BFRES shape "${shapeLayout.name}" material "${original.material}".`);
    }
    if (incoming.positions.length !== original.vertexCount * 3) {
      fail(`Shape "${shapeLayout.name}" changes its vertex count; full FVTX/RLT rebuild is required.`);
    }
    if (shapeLayout.lod.indexCount !== original.indices.length) {
      fail(`Shape "${shapeLayout.name}" has unindexed trailing data; dynamic index replacement is unsafe.`);
    }
    if (!incoming.indices.length || incoming.indices.length % 3) {
      fail(`Shape "${shapeLayout.name}" must keep a complete triangle list.`);
    }
    withinExistingBounds(original.positions, incoming.positions, shapeLayout.name);
    const vertexBuffer = shapeLayout.vertexBuffer;
    writeVertexAttribute(output, vertexBuffer, "_p0",
      Array.from({ length: original.vertexCount }, (_, index) => incoming.positions.subarray(index * 3, index * 3 + 3)), writes);

    const normalAttribute = vertexBuffer.attributes.some((item) => item.name === "_n0");
    const uvAttribute = vertexBuffer.attributes.some((item) => item.name === "_u0");
    if (incoming.normals && !normalAttribute) fail(`Shape "${shapeLayout.name}" has no BFRES normal attribute.`);
    if (incoming.uvs && !uvAttribute) fail(`Shape "${shapeLayout.name}" has no BFRES UV attribute.`);
    if (incoming.normals && incoming.normals.length !== original.vertexCount * 3) {
      fail(`Shape "${shapeLayout.name}" NORMAL count does not match its vertices.`);
    }
    if (incoming.uvs && incoming.uvs.length !== original.vertexCount * 2) {
      fail(`Shape "${shapeLayout.name}" TEXCOORD_0 count does not match its vertices.`);
    }
    writeVertexAttribute(output, vertexBuffer, "_n0", incoming.normals
      ? Array.from({ length: original.vertexCount }, (_, index) => incoming.normals.subarray(index * 3, index * 3 + 3))
      : null, writes);
    writeVertexAttribute(output, vertexBuffer, "_u0", incoming.uvs
      ? Array.from({ length: original.vertexCount }, (_, index) => incoming.uvs.subarray(index * 2, index * 2 + 2))
      : null, writes);

    const { lod } = shapeLayout;
    const indexBytes = encodeIndexBuffer(incoming.indices, lod, shapeLayout.name);
    const isResized = incoming.indices.length !== lod.indexCount;
    const priorState = indexBufferStates.get(lod.indexBufferOffset);
    if (priorState && priorState !== (isResized ? "appended" : "fixed")) {
      fail(`BFRES shape "${shapeLayout.name}" shares an index buffer with a shape using a different index count.`);
    }
    indexBufferStates.set(lod.indexBufferOffset, isResized ? "appended" : "fixed");
    if (isResized) {
      if (lod.subMeshCount === 1 &&
          (lod.subMeshOffset !== 0 || lod.subMeshLength !== lod.indexCount)) {
        fail(`BFRES shape "${shapeLayout.name}" has a partial submesh range that cannot be resized safely.`);
      }
      const previous = appendedIndexBuffers.get(lod.indexBufferOffset);
      if (previous && (previous.bytes.length !== indexBytes.length ||
          previous.bytes.some((value, index) => value !== indexBytes[index]))) {
        fail(`BFRES shape "${shapeLayout.name}" shares an index buffer with different imported indices.`);
      }
      if (previous) previous.lods.push(lod);
      else appendedIndexBuffers.set(lod.indexBufferOffset, {
        bytes: indexBytes,
        sizeField: lod.indexBufferSizeField,
        pointerField: lod.indexDataPointerField,
        count: incoming.indices.length,
        lods: [lod],
      });
    } else {
      indexBytes.forEach((value, index) => {
        writeTracked(output, lod.indexDataOffset + index, Uint8Array.of(value), writes);
      });
      if (lod.subMeshCount === 1 && lod.subMeshLength !== lod.indexCount) {
        fail(`BFRES shape "${shapeLayout.name}" has an unexpected submesh range.`);
      }
    }
  }

  if (appendedIndexBuffers.size) {
    const alignment = 0x20;
    const align = (value) => Math.ceil(value / alignment) * alignment;
    let outputSize = output.length;
    for (const block of appendedIndexBuffers.values()) {
      outputSize = align(outputSize) + block.bytes.length;
    }
    if (outputSize > MAX_IMPORT_BYTES || outputSize > 0xffffffff) {
      fail("The resized BFRES index buffers exceed the browser or format file-size limit.");
    }
    const expanded = new Uint8Array(outputSize);
    expanded.set(output);
    output = expanded;
    const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
    let cursor = bytes.length;
    for (const block of appendedIndexBuffers.values()) {
      cursor = align(cursor);
      output.set(block.bytes, cursor);
      const relativeOffset = cursor - block.pointerField;
      if (relativeOffset < -0x80000000 || relativeOffset > 0x7fffffff) {
        fail("The new BFRES index data is outside the relative-pointer range.");
      }
      view.setUint32(block.sizeField, block.bytes.length, false);
      view.setInt32(block.pointerField, relativeOffset, false);
      for (const lod of block.lods) {
        view.setUint32(lod.indexCountField, block.count, false);
        if (lod.subMeshCount === 1) view.setUint32(lod.subMeshLengthField, block.count, false);
      }
      cursor += block.bytes.length;
    }
    view.setUint32(0x0c, output.length, false);
  }

  const rebuilt = readBfresModels(output);
  const rebuiltModel = rebuilt.models.find((model) => model.name === requestedName);
  if (!rebuiltModel || rebuiltModel.shapes.length !== imported.shapes.length || rebuilt.warnings.length) {
    fail("The rebuilt BFRES did not reopen cleanly.");
  }
  for (const incoming of imported.shapes) {
    const shape = rebuiltModel.shapes.find((candidate) => candidate.name === incoming.name);
    if (!shape || shape.vertexCount !== incoming.positions.length / 3 ||
        shape.indices.length !== incoming.indices.length) {
      fail(`The rebuilt BFRES shape "${incoming.name}" does not match the GLB topology.`);
    }
    for (let index = 0; index < shape.indices.length; index += 1) {
      if (shape.indices[index] !== incoming.indices[index]) {
        fail(`The rebuilt BFRES shape "${incoming.name}" has a different index at ${index}.`);
      }
    }
    for (let index = 0; index < shape.positions.length; index += 1) {
      if (Math.abs(shape.positions[index] - incoming.positions[index]) > 0.002) {
        fail(`The rebuilt BFRES shape "${incoming.name}" differs from the GLB at position ${index}.`);
      }
    }
  }
  return output;
}
