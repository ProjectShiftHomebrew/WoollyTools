import assert from "node:assert/strict";
import test from "node:test";

import {
  matchSpotlightDescription,
  parseSpotlightDescriptionDatabase,
  searchSpotlightDescriptions,
} from "./spotlight-description-database.js";

function makeDatabase(records) {
  const payload = new TextEncoder().encode(records.join("\0\0\0"));
  const bytes = new Uint8Array(8 + payload.length);
  bytes.set(new TextEncoder().encode("SODD"));
  bytes.set([1, 3, 1, 0], 4);
  bytes.set(payload, 8);
  return bytes;
}

test("parses searchable Spotlight SODD records and property descriptions", () => {
  const parsed = parseSpotlightDescriptionDatabase(makeDatabase([
    "CameraArea\0CameraArea\0Controls the camera.\0\u0001\0Priority\0Higher values win overlap.",
    "SwitchOnArea\0SwitchOnArea\0Activates its linked switch.\0\u0001\0SwitchAreaOn\0Link name used for activation.",
  ]));
  assert.equal(parsed.version, "1.3.1.0");
  assert.equal(parsed.records.length, 2);
  assert.equal(parsed.records[0].properties[0].name, "Priority");
  assert.deepEqual(searchSpotlightDescriptions(parsed.records, "overlap").records.map((record) => record.name), ["CameraArea"]);
  assert.equal(matchSpotlightDescription(parsed.records, { source: { UnitConfigName: "SwitchOnArea" } }).name, "SwitchOnArea");
});

test("refuses invalid Spotlight database signatures and empty descriptions", () => {
  assert.throws(() => parseSpotlightDescriptionDatabase(new Uint8Array(16)), /not a Spotlight description database/);
  assert.throws(() => parseSpotlightDescriptionDatabase(makeDatabase(["partial\0record"])), /No searchable object descriptions/);
});
