import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const studioEntry = await readFile(new URL("./studio-entry.js", import.meta.url), "utf8");
const portalHtml = await readFile(new URL("./studio-portal/index.html", import.meta.url), "utf8");
const toolboxTemplate = await readFile(new URL("./switch-toolbox.template.html", import.meta.url), "utf8");
const buildScript = await readFile(new URL("../scripts/build-studio.mjs", import.meta.url), "utf8");
const packageMetadata = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

function buttonMarkup(id) {
  const match = studioEntry.match(new RegExp(`<button\\b[^>]*\\bid="${id}"[^>]*>[\\s\\S]*?<\\/button>`));
  assert.ok(match, `Missing launcher button ${id}`);
  return match[0];
}

test("Switch WebBox is the only editor enabled in version 1.0.0", () => {
  const switchButton = buttonMarkup("openSwitchToolbox");
  assert.doesNotMatch(switchButton, /\bdisabled\b/);
  assert.match(switchButton, /Open Switch WebBox/);

  for (const id of ["openWoollyTools", "openMerino", "openMiyamoto", "openSpotlight"]) {
    const button = buttonMarkup(id);
    assert.match(button, /\bdisabled\b/);
    assert.match(button, /Coming Soon · v1\.0\.0/);
  }

  assert.match(studioEntry, /Version 1\.0\.0 includes Switch WebBox/);
});

test("the portal does not link directly to the locked editor routes", () => {
  for (const editor of ["merino", "miyamoto", "spotlight"]) {
    assert.doesNotMatch(portalHtml, new RegExp(`href="/${editor}/"`));
    assert.match(portalHtml, new RegExp(`${editor} · Coming Soon`, "i"));
  }
  assert.match(portalHtml, /href="\/switch-toolbox\/"[^>]*>Open Switch WebBox/);
});

test("release metadata agrees across the package, About, page title, and update checker", async () => {
  const version = packageMetadata.version;
  const escapedVersion = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const versionPattern = new RegExp(escapedVersion);
  assert.equal(version, "1.0.0");
  assert.match(studioEntry, versionPattern);
  assert.match(portalHtml, versionPattern);
  assert.match(toolboxTemplate, new RegExp(`v${escapedVersion}`));
  assert.match(buildScript, /version:\s*studioVersion/);

  const updateManifest = JSON.parse(await readFile(new URL("./update-checker/index.html", import.meta.url), "utf8"));
  assert.equal(updateManifest.version, version);
});
