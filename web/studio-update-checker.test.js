import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  fetchVerifiedStudioUpdate,
  fetchVerifiedStudioUpdateFromAny,
  getUpdateManifestUrls,
  UPDATE_MANIFEST_URLS,
} from "./studio-update-checker.js";

const manifestUrl = "https://updates.example.test/woollytools/manifest.json";
const updateUrl = "https://updates.example.test/woollytools/WoollyTools-Studio.html";
const bytes = new TextEncoder().encode("<!doctype html><title>Studio test</title>");
const sha256 = createHash("sha256").update(bytes).digest("hex");

test("update manifests must use HTTPS before making a request", async () => {
  let requestCount = 0;
  await assert.rejects(
    fetchVerifiedStudioUpdate("http://updates.example.test/manifest.json", async () => {
      requestCount += 1;
    }),
    /must use HTTPS/,
  );
  assert.equal(requestCount, 0);
});

test("verified update downloads match the manifest SHA-256", async () => {
  const manifest = { version: "test-version", url: updateUrl, sha256 };
  const result = await fetchVerifiedStudioUpdate(manifestUrl, async (url) => {
    if (url.href === manifestUrl) return new Response(JSON.stringify(manifest));
    if (url.href === updateUrl) return new Response(bytes);
    throw new Error(`Unexpected update request: ${url.href}`);
  });
  assert.equal(result.version, "test-version");
  assert.deepEqual(new Uint8Array(result.bytes), bytes);
});

test("tampered update files are rejected", async () => {
  const manifest = { version: "test-version", url: updateUrl, sha256: "0".repeat(64) };
  await assert.rejects(
    fetchVerifiedStudioUpdate(manifestUrl, async (url) =>
      url.href === manifestUrl
        ? new Response(JSON.stringify(manifest))
        : new Response(bytes)),
    /does not match its SHA-256/,
  );
});

test("non-HTTPS update files are rejected even with an HTTPS manifest", async () => {
  const manifest = { version: "test-version", url: "http://updates.example.test/build.html", sha256 };
  await assert.rejects(
    fetchVerifiedStudioUpdate(manifestUrl, async () => new Response(JSON.stringify(manifest))),
    /file URL must use HTTPS/,
  );
});

test("all configured addresses are tried in order until a valid manifest is found", async () => {
  assert.deepEqual(UPDATE_MANIFEST_URLS, [
    "https://woollytools.projectshift.work/update-checker/",
    "https://woollytools.replit.app/update-checker/",
    "https://woolytools.projectshift.work/update-checker/",
  ]);
  const manifest = { version: "test-version", url: updateUrl, sha256 };
  const requests = [];
  const result = await fetchVerifiedStudioUpdateFromAny(UPDATE_MANIFEST_URLS, async (url) => {
    requests.push(url.href);
    if (url.href === UPDATE_MANIFEST_URLS[0]) return new Response("<!doctype html>", {
      headers: { "content-type": "text/html" },
    });
    if (url.href === UPDATE_MANIFEST_URLS[1]) return new Response(JSON.stringify(manifest));
    if (url.href === updateUrl) return new Response(bytes);
    throw new Error(`Unexpected update request: ${url.href}`);
  });
  assert.equal(result.version, "test-version");
  assert.deepEqual(requests, [UPDATE_MANIFEST_URLS[0], UPDATE_MANIFEST_URLS[1], updateUrl]);
});

test("a hosted preview checks its own manifest before production aliases", () => {
  assert.deepEqual(getUpdateManifestUrls("https://preview.example.test/workspace/"), [
    "https://preview.example.test/update-checker/",
    ...UPDATE_MANIFEST_URLS,
  ]);
  assert.deepEqual(
    getUpdateManifestUrls("file:///downloads/WoollyTools-Studio.html"),
    UPDATE_MANIFEST_URLS,
  );
});

test("all update addresses failing reports that none supplied a valid manifest", async () => {
  const requests = [];
  await assert.rejects(
    fetchVerifiedStudioUpdateFromAny(UPDATE_MANIFEST_URLS, async (url) => {
      requests.push(url.href);
      throw new Error("host unavailable");
    }),
    /No valid update manifest was available at any configured address/,
  );
  assert.deepEqual(requests, UPDATE_MANIFEST_URLS);
});
