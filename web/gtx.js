import { decodeDds, rgbaToPng } from "./dds.js";

let runtimePromise;
let runtimeProvider;
let sourceProvider;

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
if width <= 0 or height <= 0 or format_id != 0x31:
    raise ValueError("The custom Yoshi slot requires a BC1/DXT1 DDS texture.")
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
  const expectedFormat = srgb ? 0x431 : 0x31;
  if (metadata.format !== expectedFormat) {
    throw new Error("The GTX encoder produced an unexpected GX2 texture format.");
  }

  const gtx = pyodide.FS.readFile(outputPath).slice();
  pyodide.FS.unlink(inputPath);
  pyodide.FS.unlink(outputPath);
  return { gtx, metadata };
}
