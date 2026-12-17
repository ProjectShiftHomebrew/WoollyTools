import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("Merino exposes safe BSON binary preview controls and exact-byte downloads", async () => {
  const [template, source, styles] = await Promise.all([
    readFile(new URL("./merino.template.html", import.meta.url), "utf8"),
    readFile(new URL("./merino-entry.js", import.meta.url), "utf8"),
    readFile(new URL("./merino-browser.css", import.meta.url), "utf8"),
  ]);
  assert.match(template, /id="merinoBsonBinaryMode"/);
  assert.match(template, /id="merinoBsonBinaryPreviews"[^>]+aria-live="polite"/);
  assert.match(source, /bsonJson\.addEventListener\("input", renderBsonBinaryPreviews\)/);
  assert.match(source, /decodeBsonBinaryBase64\(value\.base64\)/);
  assert.match(source, /replaceBsonBinaryValue\(bsonJson\.value, value\.pathParts, replacement\)/);
  assert.match(source, /replaceInput\.type = "file"/);
  assert.match(source, /download\(`\$\{selectedEntry\.name\.split\("\/"\)\.pop\(\)\}\.binary-\$\{index \+ 1\}\.bin`, bytes\)/);
  assert.match(source, /Invalid binary tag or Base64 encoding\. Download is disabled\./);
  assert.match(source, /Empty binary value/);
  assert.match(styles, /\.merino-bson-binary-card pre/);
});
