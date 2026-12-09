const MAX_PARAMETERS = 250_000;
const encoder = new TextEncoder();

export function listAampParameters(root, query = "") {
  const normalizedQuery = String(query).trim().toLowerCase();
  const results = [];
  let visited = 0;
  const addObjectParameters = (object, path, context) => {
    if (!Array.isArray(object?.parameters)) return;
    object.parameters.forEach((parameter, index) => {
      if (++visited > MAX_PARAMETERS) throw new Error("AAMP parameter count exceeds the safe editor limit.");
      const record = {
        path: [...path, "parameters", index],
        hash: String(parameter?.hash ?? "unknown"),
        type: String(parameter?.type ?? "unknown"),
        value: parameter?.value,
        context,
      };
      if (!normalizedQuery || `${record.hash} ${record.type} ${context}`.toLowerCase().includes(normalizedQuery)) {
        results.push(record);
      }
    });
  };
  const walkList = (list, path, parentContext, depth) => {
    if (depth > 64) throw new Error("AAMP list nesting exceeds the safe editor limit.");
    const context = `${parentContext} › List ${list?.hash ?? "unknown"}`;
    for (const [index, object] of (Array.isArray(list?.objects) ? list.objects : []).entries()) {
      addObjectParameters(object, [...path, "objects", index], `${context} › Object ${object?.hash ?? "unknown"}`);
    }
    for (const [index, child] of (Array.isArray(list?.lists) ? list.lists : []).entries()) {
      walkList(child, [...path, "lists", index], context, depth + 1);
    }
  };
  if (!root || typeof root !== "object" || Array.isArray(root)) throw new TypeError("AAMP root must be an object.");
  for (const [index, object] of (Array.isArray(root.objects) ? root.objects : []).entries()) {
    addObjectParameters(object, ["objects", index], `Root › Object ${object?.hash ?? "unknown"}`);
  }
  for (const [index, list] of (Array.isArray(root.lists) ? root.lists : []).entries()) {
    walkList(list, ["lists", index], "Root", 1);
  }
  return results;
}

function validatedValue(type, input) {
  if (type === "Bool") {
    if (typeof input !== "boolean") throw new TypeError("Choose true or false.");
    return input;
  }
  if (type === "Int") {
    if (typeof input === "string" && !input.trim()) throw new TypeError("Enter a signed 32-bit integer.");
    const value = Number(input);
    if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff) throw new RangeError("Enter a signed 32-bit integer.");
    return value;
  }
  if (type === "UInt") {
    if (typeof input === "string" && !input.trim()) throw new TypeError("Enter an unsigned 32-bit integer.");
    const value = Number(input);
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new RangeError("Enter an unsigned 32-bit integer.");
    return value;
  }
  if (type === "Float") {
    if (typeof input === "string" && !input.trim()) throw new TypeError("Enter a finite 32-bit floating-point number.");
    const value = Number(input);
    if (!Number.isFinite(value) || !Number.isFinite(Math.fround(value))) throw new RangeError("Enter a finite 32-bit floating-point number.");
    return Math.fround(value);
  }
  const vectorSizes = { Vec2: 2, Vec3: 3, Vec4: 4, Color: 4, Quaternion: 4 };
  if (vectorSizes[type]) {
    if (!Array.isArray(input) || input.length !== vectorSizes[type] ||
        input.some((value) => (typeof value === "string" && !value.trim()) ||
          !Number.isFinite(Number(value)) || !Number.isFinite(Math.fround(Number(value))))) {
      throw new TypeError(`${type} needs ${vectorSizes[type]} finite float components.`);
    }
    return input.map((value) => Math.fround(Number(value)));
  }
  const stringLimits = { String32: 32, String64: 64, String256: 256, StringRef: 1024 };
  if (stringLimits[type]) {
    const value = String(input);
    if (encoder.encode(value).length >= stringLimits[type]) {
      throw new RangeError(`${type} must fit in fewer than ${stringLimits[type]} UTF-8 bytes.`);
    }
    return value;
  }
  const bufferTypes = { BufferInt: "int", BufferFloat: "float", BufferUInt: "uint", BufferBinary: "byte" };
  if (bufferTypes[type]) {
    if (!Array.isArray(input) || input.length > MAX_PARAMETERS) throw new TypeError(`${type} must be a JSON array.`);
    const valid = {
      int: (value) => Number.isInteger(value) && value >= -0x80000000 && value <= 0x7fffffff,
      uint: (value) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff,
      byte: (value) => Number.isInteger(value) && value >= 0 && value <= 255,
      float: (value) => Number.isFinite(Number(value)) && Number.isFinite(Math.fround(Number(value))),
    }[bufferTypes[type]];
    if (!input.every(valid)) throw new RangeError(`${type} contains an invalid value.`);
    return bufferTypes[type] === "float" ? input.map((value) => Math.fround(Number(value))) : input;
  }
  const curveCount = /^Curve([1-4])$/.exec(type)?.[1];
  if (curveCount) {
    const count = Number(curveCount);
    if (!Array.isArray(input) || input.length !== count || input.some((curve) =>
      !Array.isArray(curve?.flags) || curve.flags.length !== 2 ||
      curve.flags.some((flag) => !Number.isInteger(flag) || flag < 0 || flag > 0xffffffff) ||
      !Array.isArray(curve.samples) || curve.samples.length !== 30 ||
      curve.samples.some((sample) => !Number.isFinite(Number(sample)) || !Number.isFinite(Math.fround(Number(sample))))
    )) throw new TypeError(`${type} needs ${count} curves with two flags and 30 finite samples each.`);
    return input.map((curve) => ({ flags: [...curve.flags], samples: curve.samples.map((sample) => Math.fround(Number(sample))) }));
  }
  if (type.startsWith("Unknown")) throw new Error("Unknown AAMP parameter types stay read-only.");
  throw new Error(`Unsupported AAMP parameter type: ${type}.`);
}

export function setAampParameterValue(root, path, input) {
  if (!Array.isArray(path) || path.length < 4 || path.length > 130 || path.length % 2 !== 0) {
    throw new TypeError("AAMP parameter path is invalid.");
  }
  let current = root;
  for (let index = 0; index < path.length - 2; index += 2) {
    const segment = path[index];
    if (!["lists", "objects"].includes(segment)) {
      throw new Error("AAMP parameter path contains an unsupported collection.");
    }
    const itemIndex = path[index + 1];
    if (!Number.isInteger(itemIndex) || itemIndex < 0 || !Array.isArray(current?.[segment]) ||
        itemIndex >= current[segment].length) {
      throw new Error("AAMP parameter path no longer exists.");
    }
    current = current[segment][itemIndex];
  }
  if (path.at(-2) !== "parameters" || !Number.isInteger(path.at(-1)) ||
      !Array.isArray(current?.parameters) || !current.parameters[path.at(-1)]) {
    throw new Error("AAMP parameter path does not point to a parameter.");
  }
  const parameter = current.parameters[path.at(-1)];
  const value = validatedValue(parameter.type, input);
  parameter.value = value;
  return value;
}
