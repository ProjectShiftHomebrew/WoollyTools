const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;
const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;
const UNSIGNED_INT = 5125;
const encoder = new TextEncoder();

function align4(value) {
  return (value + 3) & ~3;
}

function finiteArray(values, label) {
  if (!values || !Number.isInteger(values.length)) throw new Error(`${label} is missing.`);
  for (const value of values) if (!Number.isFinite(value)) throw new Error(`${label} contains a non-finite number.`);
  return values;
}

export function getBfresGlbExportSummary(parsed, { modelName } = {}) {
  const models = (parsed?.models || []).filter((model) => !modelName || model.name === modelName);
  if (!models.length) throw new Error("No BFRES model matches the selected name.");

  const omitted = new Set([
    "Model input is limited to big-endian Wii U BFRES versions 2.x and 3.x; Switch BFRES and other model families are not decoded.",
    "BFRES animation tracks are not exported.",
    "BFRES materials and bones are read-only; GLB material names and reference-bone nodes do not make them editable.",
  ]);
  for (const warning of parsed.warnings || []) {
    omitted.add(`BFRES model warning: ${warning}`);
  }
  const included = ["positions", "triangle indices", "material names", "available normals", "available UVs"];
  for (const model of models) {
    const bones = model.skeleton?.bones || model.bones || [];
    if (bones.length) included.push("bone hierarchy as reference nodes");
    if (bones.some((bone) => !bone.local)) {
      omitted.add(`Bone rest transforms for ${model.name} are unavailable and were not exported.`);
    }
    if (model.shapes?.some((shape) => shape.skinCount)) {
      omitted.add("Skin weights, inverse-bind matrices, and glTF skin bindings are not exported; the viewer's current posed geometry is baked into positions.");
    }
    if (model.boneCount && !bones.length) {
      omitted.add(`Skeleton transforms for ${model.name} are unavailable and cannot be exported.`);
    }
    const sourceMaterials = model.materialData || [];
    if (sourceMaterials.some((material) => material?.textures?.length || material?.albedo)) {
      omitted.add("BFRES texture images are not embedded; source texture names and sampler settings are retained as material extras.");
    }
    if (sourceMaterials.some((material) => material?.shadingModel || Object.keys(material?.params || {}).length)) {
      omitted.add("BFRES shader assignments and material parameters are retained only as extras; GLB materials use neutral default PBR values.");
    }
    const unsupportedAttributes = (model.shapes || [])
      .flatMap((shape) => (shape.attributes || []).map((attribute) => attribute.name))
      .filter((name) => !["_p0", "_n0", "_u0"].includes(name));
    if (unsupportedAttributes.length) {
      omitted.add(`Vertex attributes not exported: ${[...new Set(unsupportedAttributes)].join(", ")}.`);
    }
  }

  return {
    included: [...new Set(included)],
    omitted: [...omitted],
  };
}

/** Writes decoded Wii U BFRES mesh geometry to a standard, self-contained GLB. */
export function bfresModelsToGlb(parsed, { modelName } = {}) {
  if (!Array.isArray(parsed?.models)) throw new Error("BFRES model data is missing.");
  const models = parsed.models.filter((model) => !modelName || model.name === modelName);
  if (!models.length) throw new Error("No BFRES model matches the selected name.");
  const exportSummary = getBfresGlbExportSummary(parsed, { modelName });
  const binaryChunks = [];
  let binaryLength = 0;
  const bufferViews = [];
  const accessors = [];
  const materials = [];
  const materialIndexes = new Map();
  const meshes = [];
  const nodes = [];
  const modelRoots = [];

  function appendBytes(bytes, target) {
    binaryLength = align4(binaryLength);
    const offset = binaryLength;
    binaryChunks.push({ offset, bytes });
    binaryLength += bytes.byteLength;
    const view = { buffer: 0, byteOffset: offset, byteLength: bytes.byteLength };
    if (target) view.target = target;
    bufferViews.push(view);
    return bufferViews.length - 1;
  }

  function appendFloats(values, label, type, components, { bounds = false } = {}) {
    finiteArray(values, label);
    if (values.length % components) throw new Error(`${label} has an invalid component count.`);
    const bytes = new Uint8Array(values.length * 4);
    const view = new DataView(bytes.buffer);
    for (let index = 0; index < values.length; index += 1) view.setFloat32(index * 4, values[index], true);
    const bufferView = appendBytes(bytes, ARRAY_BUFFER);
    const accessor = {
      bufferView,
      componentType: FLOAT,
      count: values.length / components,
      type,
    };
    if (bounds && values.length) {
      const min = Array(components).fill(Infinity);
      const max = Array(components).fill(-Infinity);
      for (let index = 0; index < values.length; index += components) {
        for (let axis = 0; axis < components; axis += 1) {
          min[axis] = Math.min(min[axis], values[index + axis]);
          max[axis] = Math.max(max[axis], values[index + axis]);
        }
      }
      accessor.min = min;
      accessor.max = max;
    }
    accessors.push(accessor);
    return accessors.length - 1;
  }

  for (const model of models) {
    const primitives = [];
    for (const shape of model.shapes || []) {
      const positions = finiteArray(shape.positions, `${model.name}/${shape.name} positions`);
      if (positions.length < 9 || positions.length % 3) throw new Error(`${model.name}/${shape.name} has invalid positions.`);
      const vertexCount = positions.length / 3;
      const attributes = { POSITION: appendFloats(positions, "VEC3", "VEC3", 3, { bounds: true }) };
      if (shape.normals?.length) {
        if (shape.normals.length !== vertexCount * 3) throw new Error(`${model.name}/${shape.name} normals do not match its vertices.`);
        attributes.NORMAL = appendFloats(shape.normals, "VEC3", "VEC3", 3);
      }
      if (shape.uvs?.length) {
        if (shape.uvs.length !== vertexCount * 2) throw new Error(`${model.name}/${shape.name} UVs do not match its vertices.`);
        attributes.TEXCOORD_0 = appendFloats(shape.uvs, "VEC2", "VEC2", 2);
      }
      const indices = shape.indices || [];
      if (!indices.length || indices.length % 3) throw new Error(`${model.name}/${shape.name} has no complete triangle index list.`);
      if (indices.some((index) => !Number.isInteger(index) || index < 0 || index >= vertexCount)) {
        throw new Error(`${model.name}/${shape.name} has an index outside its vertex buffer.`);
      }
      const indexType = vertexCount <= 0x10000 ? UNSIGNED_SHORT : UNSIGNED_INT;
      const indexBytes = indexType === UNSIGNED_SHORT ? new Uint8Array(indices.length * 2) : new Uint8Array(indices.length * 4);
      const indexView = new DataView(indexBytes.buffer);
      indices.forEach((index, i) => indexType === UNSIGNED_SHORT
        ? indexView.setUint16(i * 2, index, true)
        : indexView.setUint32(i * 4, index, true));
      const indexBufferView = appendBytes(indexBytes, ELEMENT_ARRAY_BUFFER);
      let minIndex = Infinity;
      let maxIndex = -Infinity;
      for (const index of indices) {
        minIndex = Math.min(minIndex, index);
        maxIndex = Math.max(maxIndex, index);
      }
      const indexAccessor = {
        bufferView: indexBufferView,
        componentType: indexType,
        count: indices.length,
        type: "SCALAR",
        min: [minIndex],
        max: [maxIndex],
      };
      accessors.push(indexAccessor);
      const sourceMaterial = model.materialData?.[shape.materialIndex];
      const materialName = String(shape.material || sourceMaterial?.name || "Default");
      const materialKey = `${model.name}:${shape.materialIndex ?? materialName}`;
      if (!materialIndexes.has(materialKey)) {
        materialIndexes.set(materialKey, materials.length);
        const extras = {};
        if (sourceMaterial?.shadingModel) extras.woollyToolsShadingModel = sourceMaterial.shadingModel;
        if (sourceMaterial?.shaderArchive) extras.woollyToolsShaderArchive = sourceMaterial.shaderArchive;
        if (sourceMaterial?.textures?.length) {
          extras.woollyToolsTextures = sourceMaterial.textures.map((texture) => ({
            name: texture.name,
            sampler: texture.sampler,
            wrapS: texture.wrapS,
            wrapT: texture.wrapT,
          }));
        }
        if (sourceMaterial?.params && Object.keys(sourceMaterial.params).length) {
          extras.woollyToolsParameters = sourceMaterial.params;
        }
        if (sourceMaterial?.texSrt) extras.woollyToolsTextureTransform = sourceMaterial.texSrt;
        materials.push({
          name: materialName,
          pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 },
          ...(Object.keys(extras).length ? { extras } : {}),
        });
      }
      primitives.push({
        attributes,
        indices: accessors.length - 1,
        material: materialIndexes.get(materialKey),
        mode: 4,
        extras: { woollyToolsShapeName: shape.name },
      });
    }
    const meshIndex = meshes.length;
    meshes.push({ name: model.name, primitives });
    const rootIndex = nodes.length;
    const root = { name: model.name, children: [] };
    nodes.push(root);
    modelRoots.push(rootIndex);

    const bones = model.skeleton?.bones || model.bones || [];
    if (!bones.length) {
      root.mesh = meshIndex;
      continue;
    }

    root.extras = { woollyToolsModelRoot: true };
    const meshNodeIndex = nodes.length;
    nodes.push({ name: `${model.name} mesh`, mesh: meshIndex });
    root.children.push(meshNodeIndex);
    const boneNodeIndexes = bones.map((bone, index) => {
      const node = {
        name: bone.name || `Bone ${index}`,
        extras: { woollyToolsBoneReference: true },
      };
      const matrix = bone.local;
      if (matrix) {
        if (matrix.length !== 16 || [...matrix].some((value) => !Number.isFinite(value))) {
          throw new Error(`${model.name}/${node.name} has an invalid local bone transform.`);
        }
        // BFRES matrices are row-major; glTF node matrices are column-major.
        node.matrix = Array.from({ length: 16 }, (_, element) => matrix[(element % 4) * 4 + Math.floor(element / 4)]);
      }
      nodes.push(node);
      return nodes.length - 1;
    });
    let repairedParent = false;
    const parents = bones.map((bone, index) => {
      if (bone.parentIndex === -1) return -1;
      if (!Number.isInteger(bone.parentIndex) || bone.parentIndex < 0 ||
          bone.parentIndex >= bones.length || bone.parentIndex === index) {
        repairedParent = true;
        return -1;
      }
      return bone.parentIndex;
    });
    for (let index = 0; index < parents.length; index += 1) {
      const seen = new Set();
      let current = index;
      while (current >= 0 && !seen.has(current)) {
        seen.add(current);
        current = parents[current];
      }
      if (current >= 0) {
        parents[index] = -1;
        repairedParent = true;
      }
    }
    if (repairedParent) {
      exportSummary.omitted.push(`Missing, invalid, or cyclic bone-parent links in ${model.name} were rooted to keep the GLB hierarchy valid.`);
    }
    parents.forEach((parentIndex, index) => {
      if (parentIndex < 0) root.children.push(boneNodeIndexes[index]);
      else {
        const parent = nodes[boneNodeIndexes[parentIndex]];
        parent.children ||= [];
        parent.children.push(boneNodeIndexes[index]);
      }
    });
  }

  const binary = new Uint8Array(align4(binaryLength));
  for (const chunk of binaryChunks) binary.set(chunk.bytes, chunk.offset);
  const gltf = {
    asset: {
      version: "2.0",
      generator: "WoollyTools Switch WebBox",
      extras: { woollyToolsExportSummary: exportSummary },
    },
    scene: 0,
    scenes: [{ nodes: modelRoots }],
    nodes,
    meshes,
    materials,
    buffers: [{ byteLength: binary.byteLength }],
    bufferViews,
    accessors,
  };
  const jsonBytesRaw = encoder.encode(JSON.stringify(gltf));
  const jsonLength = align4(jsonBytesRaw.length);
  const totalLength = 12 + 8 + jsonLength + 8 + binary.length;
  if (totalLength > 512 * 1024 * 1024) throw new Error("The exported GLB exceeds the 512 MiB browser limit.");
  const output = new Uint8Array(totalLength);
  const view = new DataView(output.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLength, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  output.fill(0x20, 20, 20 + jsonLength);
  output.set(jsonBytesRaw, 20);
  const binHeader = 20 + jsonLength;
  view.setUint32(binHeader, binary.length, true);
  view.setUint32(binHeader + 4, 0x004e4942, true);
  output.set(binary, binHeader + 8);
  return output;
}
