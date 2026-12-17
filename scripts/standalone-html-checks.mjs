const WASM_DATA_URL = /data:application\/wasm;base64,([A-Za-z0-9+/]+={0,2})/g;

function getAttribute(attributes, name) {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return attributes.match(new RegExp(`\\b${escapedName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))
    ?.slice(1)
    .find((value) => value !== undefined) ?? null;
}

function isEmbeddedResource(value) {
  return value === null || /^(?:data|blob):/i.test(value) || value.startsWith("#");
}

export function validateStandaloneHtml(html, { requireOfflineGuards = true } = {}) {
  const problems = [];
  for (const [, attributes] of html.matchAll(/<script\b([^>]*)>/gi)) {
    const src = getAttribute(attributes, "src");
    if (src !== null) problems.push(`External script reference: ${src}`);
  }

  for (const [, attributes] of html.matchAll(/<link\b([^>]*)>/gi)) {
    const rel = getAttribute(attributes, "rel") || "";
    const href = getAttribute(attributes, "href");
    if (/\bstylesheet\b/i.test(rel) && (!href || !isEmbeddedResource(href))) {
      problems.push(`External stylesheet reference: ${href}`);
    }
  }

  const cssSources = [
    ...[...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(([, css]) => css),
    ...[...html.matchAll(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)]
      .map(([, doubleQuoted, singleQuoted]) => doubleQuoted ?? singleQuoted),
  ];
  for (const css of cssSources) {
    for (const [, href] of css.matchAll(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?/gi)) {
      if (!isEmbeddedResource(href)) problems.push(`External CSS import: ${href}`);
    }
    for (const [, url] of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) {
      if (!isEmbeddedResource(url.trim())) problems.push(`External CSS resource: ${url.trim()}`);
    }
  }

  let embeddedWasmCount = 0;
  for (const [, encoded] of html.matchAll(WASM_DATA_URL)) {
    const wasm = Buffer.from(encoded, "base64");
    if (wasm.length >= 8 && wasm.subarray(0, 4).equals(Buffer.from([0, 0x61, 0x73, 0x6d]))) {
      embeddedWasmCount += 1;
    }
  }
  if (embeddedWasmCount === 0) {
    problems.push("No valid embedded WebAssembly binary was found.");
  }
  if (!/WebAssembly\.instantiate(?:Streaming)?/.test(html)) {
    problems.push("The bundled runtime has no WebAssembly initialization code.");
  }

  if (requireOfflineGuards) {
    if (!html.includes("Network access is disabled in the standalone offline edition.")) {
      problems.push("The standalone fetch network guard is missing.");
    }
    if (!html.includes("XMLHttpRequest.prototype.open")) {
      problems.push("The standalone XMLHttpRequest network guard is missing.");
    }
  }

  if (problems.length) {
    throw new Error(`Standalone HTML validation failed:\n- ${problems.join("\n- ")}`);
  }
  return { embeddedWasmCount };
}
