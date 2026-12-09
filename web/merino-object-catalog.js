const SET_NAMES = new Set([
  "MapObjSet",
  "MapItemSet",
  "MapEnemySet",
  "MapLocator",
  "MapPath",
  "MapRect",
  "MapCircle",
  "MapTerrain",
]);
const DATA_TYPES = new Set(["int", "float", "string", "bool", "dropdown_int"]);
const encoder = new TextEncoder();

export function parseMerinoObjectCatalog(input) {
  let source;
  try {
    source = typeof input === "string" ? JSON.parse(input) : input;
  } catch (error) {
    throw new Error(`Object catalog is not valid JSON: ${error.message || String(error)}`);
  }
  if (!source || Array.isArray(source) || typeof source !== "object") {
    throw new Error("Object catalog must be a JSON object keyed by MAPBIN set names.");
  }
  const catalog = {};
  let objectCount = 0;
  let parameterCount = 0;
  for (const [setName, objects] of Object.entries(source)) {
    if (!SET_NAMES.has(setName)) continue;
    if (!objects || Array.isArray(objects) || typeof objects !== "object") {
      throw new Error(`${setName} must contain an object catalog.`);
    }
    catalog[setName] = {};
    for (const [objectName, definition] of Object.entries(objects)) {
      if (!definition || Array.isArray(definition) || typeof definition !== "object") {
        throw new Error(`${setName}.${objectName} must be an object definition.`);
      }
      const parameters = definition.parameters ?? {};
      if (!parameters || Array.isArray(parameters) || typeof parameters !== "object") {
        throw new Error(`${setName}.${objectName}.parameters must be an object.`);
      }
      const normalizedParameters = {};
      for (const [name, value] of Object.entries(parameters)) {
        const type = value?.data_type;
        const slot = value?.slot;
        if (!DATA_TYPES.has(type) || !Number.isInteger(slot) || slot < 0 || slot > 4) {
          throw new Error(`${setName}.${objectName}.${name} has an unsupported type or parameter slot.`);
        }
        const options = type === "dropdown_int" ? value.values : null;
        if (type === "dropdown_int" &&
            (!options || Array.isArray(options) || typeof options !== "object" ||
             !Object.values(options).length ||
             Object.values(options).some((option) => !Number.isInteger(option) || option < -0x80000000 || option > 0x7fffffff))) {
          throw new Error(`${setName}.${objectName}.${name} needs a dropdown values object of signed integers.`);
        }
        normalizedParameters[name] = {
          dataType: type,
          slot,
          description: typeof value.description === "string" ? value.description : "",
          note: typeof value.note === "string" ? value.note : "",
          notes: Array.isArray(value.notes) ? value.notes.filter((note) => typeof note === "string") : [],
          values: options ? Object.entries(options).map(([label, option]) => ({ label, value: option })) : [],
        };
        parameterCount += 1;
      }
      catalog[setName][objectName] = {
        displayName: typeof definition.display_name === "string" ? definition.display_name : objectName,
        description: typeof definition.description === "string" ? definition.description : "",
        note: typeof definition.note === "string" ? definition.note : "",
        parameters: normalizedParameters,
      };
      objectCount += 1;
    }
  }
  if (!objectCount) throw new Error("Object catalog contains no supported MAPBIN object sets.");
  return { catalog, objectCount, parameterCount };
}

export function getMerinoObjectDefinition(catalog, node) {
  if (!catalog || !node || typeof node.kind !== "string" || typeof node.name !== "string") return null;
  return catalog[node.kind]?.[node.name] || null;
}

export function writeMerinoObjectParameter(nodeData, parameter, input) {
  if (!nodeData || !parameter || !Number.isInteger(parameter.slot)) {
    throw new Error("Select a MAPBIN object with a supported parameter first.");
  }
  const params = nodeData.params;
  if (!params || typeof params !== "object") throw new Error("This MAPBIN object has no parameter block.");
  let field;
  let value;
  switch (parameter.dataType) {
    case "int":
    case "dropdown_int":
      field = "intValues";
      value = Number(input);
      if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff) {
        throw new RangeError("Enter a signed 32-bit integer.");
      }
      if (parameter.dataType === "dropdown_int" && !parameter.values.some((option) => option.value === value)) {
        throw new RangeError("Choose one of the catalog's listed values.");
      }
      break;
    case "bool":
      field = "intValues";
      if (typeof input !== "boolean") throw new TypeError("Choose true or false.");
      value = input ? 1 : 0;
      break;
    case "float":
      field = "floatValues";
      value = Number(input);
      if (!Number.isFinite(value) || !Number.isFinite(Math.fround(value))) {
        throw new RangeError("Enter a finite 32-bit floating-point value.");
      }
      value = Math.fround(value);
      break;
    case "string":
      field = "stringValues";
      value = String(input);
      if (value.includes("\0") || encoder.encode(value).byteLength > 64) {
        throw new RangeError("Enter text without null characters that fits the 64-byte field.");
      }
      break;
    default:
      throw new Error(`Unsupported MAPBIN parameter type ${parameter.dataType}.`);
  }
  if (!Array.isArray(params[field]) || parameter.slot >= params[field].length) {
    throw new RangeError(`Parameter slot ${parameter.slot} is not present in this MAPBIN object.`);
  }
  params[field][parameter.slot] = value;
  return value;
}
