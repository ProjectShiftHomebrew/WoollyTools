const MAX_DATABASE_BYTES = 16 * 1024 * 1024;
const MAX_RECORDS = 20_000;
const MAX_TEXT_LENGTH = 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });

function splitRecord(record) {
  return record.split("\0")
    .map((value) => value.replace(/[\u0001-\u0003]/g, "").trim())
    .filter(Boolean);
}

export function parseSpotlightDescriptionDatabase(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  if (bytes.byteLength > MAX_DATABASE_BYTES) {
    throw new RangeError(`Spotlight description databases are limited to ${MAX_DATABASE_BYTES / 1024 / 1024} MiB.`);
  }
  if (bytes.byteLength < 12 || decoder.decode(bytes.subarray(0, 4)) !== "SODD") {
    throw new Error("This is not a Spotlight description database (SODD).");
  }
  let text;
  try {
    text = decoder.decode(bytes.subarray(8));
  } catch {
    throw new Error("The SODD database contains invalid UTF-8 text.");
  }
  const records = [];
  for (const chunk of text.split(/\0{3,}/)) {
    if (!chunk.trim()) continue;
    const fields = splitRecord(chunk);
    if (fields.length < 3) continue;
    if (fields.some((field) => field.length > MAX_TEXT_LENGTH)) {
      throw new RangeError("A SODD description exceeds the 1 MiB field limit.");
    }
    const properties = [];
    for (let index = 3; index < fields.length; index += 2) {
      const name = fields[index];
      const description = fields[index + 1] || "";
      if (name) properties.push({ name, description });
    }
    records.push({
      name: fields[0],
      displayName: fields[1],
      description: fields[2],
      properties,
    });
    if (records.length > MAX_RECORDS) throw new RangeError(`SODD databases are limited to ${MAX_RECORDS.toLocaleString()} records.`);
  }
  if (!records.length) throw new Error("No searchable object descriptions were found in the SODD database.");
  const version = [...bytes.subarray(4, 8)].join(".");
  return { version, records };
}

export function searchSpotlightDescriptions(records, query = "", limit = 100) {
  if (!Array.isArray(records) || !Number.isInteger(limit) || limit < 1 || limit > 1000) {
    throw new RangeError("Description search limit must be from 1 to 1000.");
  }
  const normalized = String(query).trim().toLocaleLowerCase("en-US");
  const matches = normalized
    ? records.filter((record) => [
      record.name,
      record.displayName,
      record.description,
      ...record.properties.flatMap(({ name, description }) => [name, description]),
    ].join(" ").toLocaleLowerCase("en-US").includes(normalized))
    : records;
  return { records: matches.slice(0, limit), total: matches.length };
}

export function matchSpotlightDescription(records, node) {
  if (!Array.isArray(records) || !node?.source) return null;
  const values = [
    node.source.UnitConfigName,
    node.source.ObjName,
    node.source.Name,
    node.source.name,
    node.source.UnitName,
    node.source.type,
  ].filter((value) => typeof value === "string").map((value) => value.toLocaleLowerCase("en-US"));
  if (!values.length) return null;
  return records.find((record) =>
    values.includes(record.name.toLocaleLowerCase("en-US")) ||
    values.includes(record.displayName.toLocaleLowerCase("en-US"))) || null;
}
