const IMAGE_SETS = new Set(["MapObjSet", "MapItemSet", "MapLocator"]);
const IMAGE_NAME = /^[A-Za-z0-9_-]{1,120}\.png$/i;

function imageName(value, label) {
  if (typeof value !== "string" || !IMAGE_NAME.test(value)) {
    throw new Error(`${label} must be a plain PNG filename.`);
  }
  return value;
}

export function parseMerinoImageCatalog(input) {
  let source;
  try {
    source = typeof input === "string" ? JSON.parse(input) : input;
  } catch (error) {
    throw new Error(`Image catalog is not valid JSON: ${error.message || String(error)}`);
  }
  if (!source || Array.isArray(source) || typeof source !== "object") {
    throw new Error("Image catalog must be an object keyed by MAPBIN set names.");
  }
  const catalog = {};
  let objectCount = 0;
  let variantCount = 0;
  for (const [setName, objects] of Object.entries(source)) {
    if (!IMAGE_SETS.has(setName)) continue;
    if (!objects || Array.isArray(objects) || typeof objects !== "object") {
      throw new Error(`${setName} must contain an image catalog.`);
    }
    catalog[setName] = {};
    for (const [objectName, definition] of Object.entries(objects)) {
      if (!definition || Array.isArray(definition) || typeof definition !== "object") {
        throw new Error(`${setName}.${objectName} must be an image definition.`);
      }
      const anchor = definition.anchor ?? "center";
      if (!["center", "bottom_center"].includes(anchor)) {
        throw new Error(`${setName}.${objectName} has an unsupported image anchor.`);
      }
      const variants = definition.variants ?? [];
      if (!Array.isArray(variants) || variants.length > 100) {
        throw new Error(`${setName}.${objectName}.variants must be an array of at most 100 entries.`);
      }
      const normalizedVariants = variants.map((variant, index) => {
        if (!variant || Array.isArray(variant) || typeof variant !== "object") {
          throw new Error(`${setName}.${objectName}.variants[${index}] must be an object.`);
        }
        if (variant.when) {
          const { data_type: dataType, slot, expected_value: expectedValue } = variant.when;
          if (!["int", "bool"].includes(dataType) || !Number.isInteger(slot) || slot < 0 || slot > 4 ||
              (dataType === "bool" ? typeof expectedValue !== "boolean" : !Number.isInteger(expectedValue))) {
            throw new Error(`${setName}.${objectName}.variants[${index}] has an unsupported condition.`);
          }
          return {
            when: { dataType, slot, expectedValue },
            displayImage: imageName(variant.then?.display_image, `${setName}.${objectName}.variants[${index}].then.display_image`),
          };
        }
        if (variant.copy) {
          const { data_type: dataType, slot } = variant.copy;
          if (dataType !== "float" || !Number.isInteger(slot) || slot < 0 || slot > 4 || variant.to !== "rotation") {
            throw new Error(`${setName}.${objectName}.variants[${index}] has an unsupported copied property.`);
          }
          return { copyRotationSlot: slot };
        }
        throw new Error(`${setName}.${objectName}.variants[${index}] must define a supported condition or rotation.`);
      });
      catalog[setName][objectName] = {
        displayImage: imageName(definition.display_image, `${setName}.${objectName}.display_image`),
        anchor,
        variants: normalizedVariants,
      };
      objectCount += 1;
      variantCount += variants.length;
    }
  }
  if (!objectCount) throw new Error("Image catalog contains no supported MAPBIN object sets.");
  return { catalog, objectCount, variantCount };
}

export function resolveMerinoObjectImage(catalog, node) {
  const definition = catalog?.[node?.kind]?.[node?.name];
  if (!definition) return null;
  let displayImage = definition.displayImage;
  let rotation = 0;
  const params = node.sourceData?.params;
  for (const variant of definition.variants) {
    if (variant.when) {
      const data = params?.intValues;
      const current = data?.[variant.when.slot];
      const expected = variant.when.dataType === "bool" ? Number(variant.when.expectedValue) : variant.when.expectedValue;
      if (Number(current) === expected) displayImage = variant.displayImage;
    } else if (variant.copyRotationSlot !== undefined) {
      const value = Number(params?.floatValues?.[variant.copyRotationSlot]);
      if (Number.isFinite(value)) rotation = value;
    }
  }
  return { displayImage, anchor: definition.anchor, rotation };
}
