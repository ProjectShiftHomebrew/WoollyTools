import { decodeDds, rgbaToPng } from "./dds.js";

let runtimePromise;
let runtimeProvider;
let sourceProvider;
let wasmBlockEncoder = null;

export function setGtxBlockEncoder(encoder) {
  if (encoder !== null && typeof encoder !== "function") {
    throw new TypeError("The GTX block encoder must be a function or null.");
  }
  wasmBlockEncoder = encoder;
}

export function setGtxRuntimeProviders({ createRuntime, loadSources }) {
  if (typeof createRuntime !== "function" || typeof loadSources !== "function") {
    throw new TypeError("GTX runtime providers must include createRuntime and loadSources functions.");
  }
  runtimeProvider = createRuntime;
  sourceProvider = loadSources;
  runtimePromise = undefined;
}

async function loadRuntime(onProgress) {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      if (!runtimeProvider || !sourceProvider) {
        throw new Error("The GTX decoder runtime has not been configured for this edition.");
      }
      const pyodide = await runtimeProvider(onProgress);
      const sourceFiles = await sourceProvider();
      pyodide.FS.mkdirTree("/gtx-extractor");
      pyodide.FS.mkdirTree("/gtx-extractor/addrlib");
      for (const [path, source] of sourceFiles) {
        pyodide.FS.writeFile(`/gtx-extractor/${path}`, source);
      }
      pyodide.runPython(`
import sys
sys.path.insert(0, "/gtx-extractor")
import gtx_extract
class _SafeExit:
    @staticmethod
    def exit(code=0):
        raise RuntimeError("GTX Extractor stopped because the texture is unsupported or invalid.")
gtx_extract.sys = _SafeExit()
gtx_extract.time.sleep = lambda *_args: None
`);
      return pyodide;
    })().catch((error) => {
      runtimePromise = undefined;
      throw error;
    });
  }
  return runtimePromise;
}

function outputNames(fileName, count, imageIndex) {
  const normalized = String(fileName || "texture.gtx").replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  const directory = slash >= 0 ? normalized.slice(0, slash + 1) : "";
  const leaf = normalized.slice(slash + 1);
  const stem = leaf.replace(/\.[^.]+$/, "") || "texture";
  const suffix = count > 1 ? `_${imageIndex}` : "";
  return `${directory}${stem}${suffix}.png`;
}

/**
 * Runs the bundled GTX Extractor in Pyodide, then decodes its DDS output to PNG.
 * The source texture bytes are only written to the browser's in-memory filesystem.
 */
export async function convertGtxToPngs(input, fileName, onProgress, options = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (!bytes.length) throw new Error("The GTX file is empty.");

  const pyodide = await loadRuntime(onProgress);
  onProgress?.("Deswizzling and decoding GTX texture data…");
  pyodide.FS.writeFile("/tmp/woollytools-input.gtx", bytes);
  const metadata = await pyodide.runPythonAsync(`
import json
import gtx_extract

with open("/tmp/woollytools-input.gtx", "rb") as source:
    gfd = gtx_extract.readGFD(source.read())

images = []
errors = []
for index in range(gfd.numImages):
    try:
        header, levels = gtx_extract.get_deswizzled_data(index, gfd)
        if not header or not levels:
            errors.append("Texture " + str(index) + " could not be decoded.")
            continue
        output_path = "/tmp/woollytools-output-" + str(index) + ".dds"
        with open(output_path, "wb") as output:
            output.write(header)
            for level in levels:
                output.write(level)
        images.append({
            "index": index,
            "width": gfd.width[index],
            "height": gfd.height[index],
            "path": output_path,
        })
    except BaseException as error:
        errors.append("Texture " + str(index) + ": " + str(error))
json.dumps({"images": images, "errors": errors})
`);

  let result;
  try {
    result = JSON.parse(metadata);
  } catch {
    throw new Error("The in-browser GTX engine returned an invalid result.");
  }

  const images = [];
  const errors = [...(result.errors || [])];
  for (const item of result.images || []) {
    try {
      const dds = pyodide.FS.readFile(item.path);
      const decoded = decodeDds(dds);
      if (options.alphaOnly) {
        for (let pixel = 0; pixel < decoded.width * decoded.height; pixel += 1) {
          const offset = pixel * 4;
          const alpha = decoded.rgba[offset];
          decoded.rgba[offset] = 255;
          decoded.rgba[offset + 1] = 255;
          decoded.rgba[offset + 2] = 255;
          decoded.rgba[offset + 3] = alpha;
        }
      }
      const png = await rgbaToPng(decoded.width, decoded.height, decoded.rgba);
      images.push({
        name: outputNames(fileName, result.images.length, item.index),
        data: png,
        width: decoded.width,
        height: decoded.height,
      });
      pyodide.FS.unlink(item.path);
    } catch (error) {
      errors.push(`Texture ${item.index}: ${error.message || String(error)}`);
    }
  }

  pyodide.FS.unlink("/tmp/woollytools-input.gtx");
  if (!images.length && !errors.length) {
    throw new Error("No supported textures were found in this GTX file.");
  }
  return { images, errors };
}

/**
 * Tiles a DDS texture into a GTX/GFD container in the same browser-only Python
 * runtime used by the extractor. This is used for size-preserving BFRES edits.
 */
export async function encodeDdsToGtx(input, onProgress, options = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 128 || new TextDecoder().decode(bytes.subarray(0, 4)) !== "DDS ") {
    throw new Error("Choose a complete DDS texture before encoding GTX.");
  }

  const tileMode = options.tileMode ?? 0;
  const swizzle = options.swizzle ?? 0;
  const srgb = options.srgb ? 1 : 0;
  const format = options.format ?? "BC1";
  const formatIds = {
    BC1: srgb ? 0x431 : 0x31,
    BC2: srgb ? 0x432 : 0x32,
    BC3: srgb ? 0x433 : 0x33,
    BC4: 0x34,
    BC5: 0x35,
  };
  const expectedFormat = formatIds[format];
  if (expectedFormat === undefined || (srgb && !["BC1", "BC2", "BC3"].includes(format))) {
    throw new Error(`GX2 ${format} ${srgb ? "sRGB" : "UNORM"} encoding is not supported.`);
  }
  if (bytes.length < 128 || new TextDecoder().decode(bytes.subarray(0, 4)) !== "DDS ") {
    throw new Error("Choose a complete DDS texture before encoding GTX.");
  }
  const ddsView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const expectedWidth = ddsView.getUint32(16, true);
  const expectedHeight = ddsView.getUint32(12, true);
  const expectedMipCount = ddsView.getUint32(28, true) || 1;
  if (!Number.isInteger(tileMode) || tileMode < 0 || tileMode > 16) {
    throw new Error("GX2 tile mode must be between 0 and 16.");
  }
  if (!Number.isInteger(swizzle) || swizzle < 0 || swizzle > 7) {
    throw new Error("GX2 swizzle must be between 0 and 7.");
  }

  const pyodide = await loadRuntime(onProgress);
  onProgress?.("Tiling the BC texture for Wii U GX2…");
  const inputPath = "/tmp/woollytools-replacement.dds";
  const outputPath = "/tmp/woollytools-replacement.gtx";
  pyodide.FS.writeFile(inputPath, bytes);
  const encodedMetadata = await pyodide.runPythonAsync(`
import json
import gtx_extract

input_path = ${JSON.stringify(inputPath)}
output_path = ${JSON.stringify(outputPath)}
tile_mode = ${tileMode}
swizzle = ${swizzle}
srgb = ${srgb}
width, height, format_id, _fourcc, _size, _selectors, mip_count, _data = gtx_extract.dds.readDDS(input_path, srgb)
expected_format = ${expectedFormat}
if width <= 0 or height <= 0 or format_id != expected_format:
    raise ValueError("The DDS format does not match the requested GX2 block format.")
payload = gtx_extract.writeGFD(input_path, tile_mode, swizzle, srgb, 0, 32, 1)
header = gtx_extract.GFDHeader().pack(b"Gfx2", 32, 7, 1, 2, 1, 0, 0)
eof = gtx_extract.GFDBlockHeader().pack(b"BLK{", 32, 1, 0, 1, 0, 0, 0)
with open(output_path, "wb") as target:
    target.write(header)
    target.write(payload)
    target.write(eof)
gfd = gtx_extract.readGFD(open(output_path, "rb").read())
json.dumps({
    "width": gfd.width[0],
    "height": gfd.height[0],
    "format": gfd.format[0],
    "numMips": gfd.numMips[0],
    "tileMode": gfd.tileMode[0],
    "swizzle": gfd.swizzle[0],
    "imageSize": gfd.imageSize[0],
    "mipSize": gfd.mipSize[0],
})
`);

  let metadata;
  try {
    metadata = JSON.parse(encodedMetadata);
  } catch {
    throw new Error("The in-browser GTX encoder returned invalid texture metadata.");
  }
  if (metadata.width !== expectedWidth || metadata.height !== expectedHeight ||
      metadata.format !== expectedFormat ||
      (tileMode !== 0 && metadata.tileMode !== tileMode) ||
      ((metadata.swizzle >>> 8) & 7) !== swizzle ||
      metadata.numMips !== expectedMipCount ||
      metadata.imageSize <= 0 || metadata.mipSize < 0) {
    throw new Error("The GTX encoder produced incompatible GX2 texture metadata.");
  }

  const gtx = pyodide.FS.readFile(outputPath).slice();
  pyodide.FS.unlink(inputPath);
  pyodide.FS.unlink(outputPath);
  return { gtx, metadata };
}

function mipDimension(value, level) {
  return Math.max(1, Math.floor(value / (2 ** level)));
}

function downsampleRgba8(source, width, height) {
  const nextWidth = mipDimension(width, 1);
  const nextHeight = mipDimension(height, 1);
  const output = new Uint8Array(nextWidth * nextHeight * 4);
  for (let y = 0; y < nextHeight; y += 1) {
    for (let x = 0; x < nextWidth; x += 1) {
      let alphaTotal = 0;
      let redTotal = 0;
      let greenTotal = 0;
      let blueTotal = 0;
      for (let dy = 0; dy < 2; dy += 1) {
        for (let dx = 0; dx < 2; dx += 1) {
          const sampleX = Math.min(width - 1, x * 2 + dx);
          const sampleY = Math.min(height - 1, y * 2 + dy);
          const offset = (sampleY * width + sampleX) * 4;
          const alpha = source[offset + 3];
          alphaTotal += alpha;
          redTotal += source[offset] * alpha;
          greenTotal += source[offset + 1] * alpha;
          blueTotal += source[offset + 2] * alpha;
        }
      }
      const target = (y * nextWidth + x) * 4;
      output[target] = alphaTotal ? Math.round(redTotal / alphaTotal) : 0;
      output[target + 1] = alphaTotal ? Math.round(greenTotal / alphaTotal) : 0;
      output[target + 2] = alphaTotal ? Math.round(blueTotal / alphaTotal) : 0;
      output[target + 3] = Math.round(alphaTotal / 4);
    }
  }
  return { width: nextWidth, height: nextHeight, data: output };
}

/**
 * Encodes a same-dimension RGBA replacement as a BC DDS mip chain for GTX.
 * The caller supplies source GX2 tile settings to encodeDdsToGtx.
 */
export function makeBcDdsFromRgba(
  rgba,
  width,
  height,
  mipCount,
  kind = "BC1",
  encodeBlock = wasmBlockEncoder,
) {
  const pixels = rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba || 0);
  const pixelCount = width * height;
  const blockBytes = kind === "BC1" || kind === "BC4" ? 8 :
    ["BC2", "BC3", "BC5"].includes(kind) ? 16 : 0;
  if (!blockBytes) throw new Error(`PNG replacement does not support ${kind} encoding.`);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width <= 0 || height <= 0 || width > 16_384 || height > 16_384 ||
      !Number.isSafeInteger(pixelCount) || pixelCount > 16 * 1024 * 1024 ||
      pixels.length !== pixelCount * 4) {
    throw new Error("GTX PNG pixels must have valid dimensions and exactly matching RGBA data.");
  }
  const maxMips = Math.floor(Math.log2(Math.max(width, height))) + 1;
  if (!Number.isInteger(mipCount) || mipCount < 1 || mipCount > maxMips || mipCount > 14) {
    throw new Error(`The GTX texture mip count must be between 1 and ${Math.min(maxMips, 14)}.`);
  }
  if (typeof encodeBlock !== "function") {
    throw new Error("The local Rust/WASM block encoder is not initialized.");
  }

  const mips = [{ width, height, data: pixels }];
  while (mips.length < mipCount) {
    const previous = mips.at(-1);
    mips.push(downsampleRgba8(previous.data, previous.width, previous.height));
  }
  const payloads = mips.map((mip) => {
    const encoded = encodeBlock(kind, mip.data, mip.width, mip.height);
    const bytes = encoded instanceof Uint8Array ? encoded : new Uint8Array(encoded);
    const expected = Math.ceil(mip.width / 4) * Math.ceil(mip.height / 4) * blockBytes;
    if (bytes.length !== expected) {
      throw new Error(`The ${kind} encoder returned ${bytes.length} bytes; expected ${expected}.`);
    }
    return bytes;
  });

  const isDx10 = kind === "BC4" || kind === "BC5";
  const headerSize = isDx10 ? 148 : 128;
  const outputSize = headerSize + payloads.reduce((sum, payload) => sum + payload.length, 0);
  const dds = new Uint8Array(outputSize);
  const view = new DataView(dds.buffer);
  const set = (offset, value) => view.setUint32(offset, value >>> 0, true);
  dds.set([0x44, 0x44, 0x53, 0x20], 0);
  set(4, 124);
  set(8, 0x00081007 | (mipCount > 1 ? 0x00020000 : 0));
  set(12, height);
  set(16, width);
  set(20, payloads[0].length);
  set(28, mipCount);
  set(76, 32);
  set(80, 4);
  const fourCC = {
    BC1: "DXT1",
    BC2: "DXT3",
    BC3: "DXT5",
    BC4: "DX10",
    BC5: "DX10",
  }[kind];
  dds.set(new TextEncoder().encode(fourCC), 84);
  set(108, mipCount > 1 ? 0x00401008 : 0x1000);
  if (isDx10) {
    set(128, kind === "BC4" ? 80 : 83);
    set(132, 3);
    set(136, 0);
    set(140, 1);
    set(144, 0);
  }
  let offset = headerSize;
  for (const payload of payloads) {
    dds.set(payload, offset);
    offset += payload.length;
  }
  return dds;
}

export function makeBc1DdsFromRgba(rgba, width, height, mipCount, encodeBlock = wasmBlockEncoder) {
  return makeBcDdsFromRgba(rgba, width, height, mipCount, "BC1", encodeBlock);
}

export async function encodeRgbaToGtx(rgba, width, height, mipCount, onProgress, options = {}) {
  const format = options.format ?? "BC1";
  const dds = makeBcDdsFromRgba(
    rgba,
    width,
    height,
    mipCount,
    format,
    options.encodeBlock || wasmBlockEncoder,
  );
  return encodeDdsToGtx(dds, onProgress, {
    tileMode: options.tileMode,
    swizzle: options.swizzle,
    srgb: options.srgb,
    format,
  });
}
