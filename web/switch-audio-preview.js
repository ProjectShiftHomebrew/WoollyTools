const BROWSER_AUDIO_TYPES = Object.freeze({
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".oga": "audio/ogg",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".wav": "audio/wav",
});

const GAME_AUDIO_EXTENSIONS = new Set([
  ".bfwav",
  ".bfstm",
  ".bcstm",
  ".brstm",
  ".bcwav",
  ".adx",
  ".hca",
  ".msf",
  ".xwma",
]);
const MAX_DECODED_WAV_BYTES = 256 * 1024 * 1024;

export function classifySwitchAudioPreview(filename) {
  const extension = String(filename).toLowerCase().match(/\.[^.\\/]+$/)?.[0] || "";
  if (BROWSER_AUDIO_TYPES[extension]) return { mode: "native", mime: BROWSER_AUDIO_TYPES[extension] };
  if (GAME_AUDIO_EXTENSIONS.has(extension)) return { mode: "decode", mime: "" };
  return null;
}

function normalizeWavPath(path) {
  const source = String(path || "").replace(/\\/g, "/");
  if (!source || source.startsWith("/") || /^[a-z]:/i.test(source) || source.includes("\0")) {
    throw new Error("The audio decoder returned an unsafe WAV path.");
  }
  const segments = source.split("/").filter((segment) => segment && segment !== ".");
  if (!segments.length || segments.some((segment) => segment === "..")) {
    throw new Error("The audio decoder returned a WAV path outside its output folder.");
  }
  const safeSegments = segments.map((segment) =>
    segment.replace(/[<>:"|?*\x00-\x1f]/g, "_").replace(/[. ]+$/g, "") || "_");
  const normalized = safeSegments.join("/");
  if (!/\.wav$/i.test(normalized)) throw new Error(`The decoded file ${normalized} is not a WAV.`);
  return normalized;
}

function uniqueWavPath(path, used) {
  const normalized = normalizeWavPath(path);
  const key = normalized.toLocaleLowerCase("en-US");
  if (!used.has(key)) {
    used.add(key);
    return normalized;
  }
  const slash = normalized.lastIndexOf("/");
  const directory = slash >= 0 ? normalized.slice(0, slash + 1) : "";
  const filename = slash >= 0 ? normalized.slice(slash + 1) : normalized;
  const stem = filename.replace(/\.wav$/i, "");
  let suffix = 2;
  let candidate = `${directory}${stem}-${suffix}.wav`;
  while (used.has(candidate.toLocaleLowerCase("en-US"))) {
    suffix += 1;
    candidate = `${directory}${stem}-${suffix}.wav`;
  }
  used.add(candidate.toLocaleLowerCase("en-US"));
  return candidate;
}

export async function readConvertedWavZip(zipBytes, JSZip, maxOutputBytes = MAX_DECODED_WAV_BYTES) {
  if (!JSZip || typeof JSZip.loadAsync !== "function") {
    throw new Error("The local ZIP reader is unavailable in this browser session.");
  }
  const archive = await JSZip.loadAsync(zipBytes);
  const files = Object.values(archive.files || {}).filter((file) => !file.dir && /\.wav$/i.test(file.name));
  if (!files.length) throw new Error("The audio decoder returned no WAV files.");
  const results = [];
  const usedPaths = new Set();
  let totalBytes = 0;
  for (const file of files) {
    const data = await file.async("uint8array");
    if (!(data instanceof Uint8Array) || data.length < 44) {
      throw new Error(`The decoded WAV ${file.name} is empty or truncated.`);
    }
    totalBytes += data.length;
    if (totalBytes > maxOutputBytes) {
      throw new RangeError(`Decoded audio exceeds the ${Math.floor(maxOutputBytes / (1024 * 1024))} MiB browser limit.`);
    }
    const signature = String.fromCharCode(...data.subarray(0, 4));
    const form = String.fromCharCode(...data.subarray(8, 12));
    if (!["RIFF", "RF64"].includes(signature) || form !== "WAVE") {
      throw new Error(`The converted file ${file.name} does not have a valid RIFF/RF64 WAV header.`);
    }
    results.push({ name: uniqueWavPath(file.name, usedPaths), data });
  }
  return results;
}
