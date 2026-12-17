export const UPDATE_MANIFEST_URLS = [
  "https://woollytools.projectshift.work/update-checker/",
  "https://woollytools.replit.app/update-checker/",
  "https://woolytools.projectshift.work/update-checker/",
];

const HASH_PATTERN = /^[a-f0-9]{64}$/i;

export function getUpdateManifestUrls(currentPageUrl = globalThis.location?.href) {
  const urls = [];
  if (currentPageUrl) {
    try {
      const current = new URL(currentPageUrl);
      if (current.protocol === "https:" || current.protocol === "http:") {
        urls.push(new URL("/update-checker/", current.origin).href);
      }
    } catch {
      // Local files and invalid locations fall back to the configured release hosts.
    }
  }
  urls.push(...UPDATE_MANIFEST_URLS);
  return [...new Set(urls)];
}

export async function fetchVerifiedStudioUpdate(manifestUrlValue, fetchImpl) {
  const manifestUrl = new URL(manifestUrlValue);
  if (manifestUrl.protocol !== "https:") {
    throw new Error("The update manifest URL must use HTTPS.");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("The safe update connection is unavailable.");
  }

  const manifestResponse = await fetchImpl(manifestUrl, {
    cache: "no-store",
    credentials: "omit",
  });
  if (!manifestResponse.ok) {
    throw new Error(`Update manifest request failed (HTTP ${manifestResponse.status}).`);
  }
  const manifest = await manifestResponse.json();
  if (
    typeof manifest.version !== "string" ||
    typeof manifest.url !== "string" ||
    typeof manifest.sha256 !== "string" ||
    !HASH_PATTERN.test(manifest.sha256)
  ) {
    throw new Error("The update manifest is missing a version, HTTPS file URL, or valid SHA-256 hash.");
  }

  const updateUrl = new URL(manifest.url, manifestUrl);
  if (updateUrl.protocol !== "https:") {
    throw new Error("The standalone update file URL must use HTTPS.");
  }
  const fileResponse = await fetchImpl(updateUrl, {
    cache: "no-store",
    credentials: "omit",
  });
  if (!fileResponse.ok) {
    throw new Error(`Update download failed (HTTP ${fileResponse.status}).`);
  }
  const bytes = await fileResponse.arrayBuffer();
  if (!crypto.subtle?.digest) {
    throw new Error("This browser cannot verify the update file’s SHA-256 hash.");
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const actualHash = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  if (actualHash.toLowerCase() !== manifest.sha256.toLowerCase()) {
    throw new Error("Update verification failed: the downloaded file does not match its SHA-256 hash.");
  }

  return { version: manifest.version, bytes };
}

export async function fetchVerifiedStudioUpdateFromAny(manifestUrls, fetchImpl) {
  const failures = [];
  for (const manifestUrl of manifestUrls) {
    try {
      return await fetchVerifiedStudioUpdate(manifestUrl, fetchImpl);
    } catch (error) {
      failures.push(`${manifestUrl}: ${error.message || String(error)}`);
    }
  }
  throw new Error(
    `No valid update manifest was available at any configured address. ${failures.join(" | ")}`,
  );
}

export async function checkForStudioUpdate() {
  if (!UPDATE_MANIFEST_URLS.length) {
    return { status: "skipped", message: "Update checks are not configured." };
  }
  if (!navigator.onLine) {
    return { status: "skipped", message: "You are offline; no update request was made." };
  }
  if (typeof window.__WOOLLYTOOLS_UPDATE_FETCH__ !== "function") {
    return { status: "skipped", message: "The safe update connection is unavailable." };
  }

  const { version, bytes } = await fetchVerifiedStudioUpdateFromAny(
    getUpdateManifestUrls(),
    window.__WOOLLYTOOLS_UPDATE_FETCH__,
  );
  if (!window.confirm(`Verified WoollyTools Studio ${version}. Download it as a separate file?`)) {
    return { status: "cancelled", message: "The current standalone file was left unchanged." };
  }

  const blobUrl = URL.createObjectURL(new Blob([bytes], { type: "text/html" }));
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = "WoollyTools-Studio.html";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  return { status: "downloaded", message: `Verified version ${version} is downloading as a separate file.` };
}
