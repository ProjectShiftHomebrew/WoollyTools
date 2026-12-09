const MAX_PIXELS = 32 * 1024 * 1024;

function pack565(red, green, blue) {
  return (
    (Math.round((red * 31) / 255) << 11) |
    (Math.round((green * 63) / 255) << 5) |
    Math.round((blue * 31) / 255)
  );
}

function unpack565(value) {
  return [
    Math.round((((value >>> 11) & 31) * 255) / 31),
    Math.round((((value >>> 5) & 63) * 255) / 63),
    Math.round(((value & 31) * 255) / 31),
  ];
}

function colorDistance(left, right) {
  const red = left[0] - right[0];
  const green = left[1] - right[1];
  const blue = left[2] - right[2];
  return red * red + green * green + blue * blue;
}

function encodeBlock(rgba, width, height, blockX, blockY) {
  const colors = [];
  let transparent = false;
  for (let pixel = 0; pixel < 16; pixel += 1) {
    const x = Math.min(width - 1, blockX * 4 + (pixel & 3));
    const y = Math.min(height - 1, blockY * 4 + (pixel >> 2));
    const offset = (y * width + x) * 4;
    const color = [rgba[offset], rgba[offset + 1], rgba[offset + 2], rgba[offset + 3]];
    colors.push(color);
    if (color[3] < 128) transparent = true;
  }

  let endpointA = colors[0];
  let endpointB = colors[0];
  let farthestDistance = -1;
  for (let a = 0; a < colors.length; a += 1) {
    if (transparent && colors[a][3] < 128) continue;
    for (let b = a + 1; b < colors.length; b += 1) {
      if (transparent && colors[b][3] < 128) continue;
      const distance = colorDistance(colors[a], colors[b]);
      if (distance > farthestDistance) {
        farthestDistance = distance;
        endpointA = colors[a];
        endpointB = colors[b];
      }
    }
  }

  let colorA = pack565(endpointA[0], endpointA[1], endpointA[2]);
  let colorB = pack565(endpointB[0], endpointB[1], endpointB[2]);
  if (transparent ? colorA > colorB : colorA < colorB) {
    [colorA, colorB] = [colorB, colorA];
  }
  if (!transparent && colorA === colorB) {
    if (colorA < 0xffff) colorA += 1;
    else colorB -= 1;
  }

  const first = unpack565(colorA);
  const second = unpack565(colorB);
  const palette =
    colorA > colorB
      ? [
          first,
          second,
          first.map((value, index) => Math.floor((2 * value + second[index]) / 3)),
          first.map((value, index) => Math.floor((value + 2 * second[index]) / 3)),
        ]
      : [
          first,
          second,
          first.map((value, index) => Math.floor((value + second[index]) / 2)),
          [0, 0, 0],
        ];

  let indexes = 0;
  for (let pixel = 0; pixel < colors.length; pixel += 1) {
    const color = colors[pixel];
    let bestIndex = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    if (transparent && color[3] < 128) {
      bestIndex = 3;
    } else {
      const paletteLimit = transparent || colorA <= colorB ? 3 : 4;
      for (let index = 0; index < paletteLimit; index += 1) {
        const distance = colorDistance(color, palette[index]);
        if (distance < bestDistance) {
          bestIndex = index;
          bestDistance = distance;
        }
      }
    }
    indexes |= bestIndex << (pixel * 2);
  }

  return [colorA & 0xff, colorA >>> 8, colorB & 0xff, colorB >>> 8,
    indexes & 0xff, (indexes >>> 8) & 0xff, (indexes >>> 16) & 0xff, indexes >>> 24];
}

function encodeLevel(width, height, rgba) {
  const blocksWide = Math.ceil(width / 4);
  const blocksHigh = Math.ceil(height / 4);
  const output = new Uint8Array(blocksWide * blocksHigh * 8);
  let cursor = 0;
  for (let blockY = 0; blockY < blocksHigh; blockY += 1) {
    for (let blockX = 0; blockX < blocksWide; blockX += 1) {
      output.set(encodeBlock(rgba, width, height, blockX, blockY), cursor);
      cursor += 8;
    }
  }
  return output;
}

function downsample(width, height, rgba) {
  const nextWidth = Math.max(1, width >> 1);
  const nextHeight = Math.max(1, height >> 1);
  const next = new Uint8Array(nextWidth * nextHeight * 4);
  for (let y = 0; y < nextHeight; y += 1) {
    for (let x = 0; x < nextWidth; x += 1) {
      const target = (y * nextWidth + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        let sum = 0;
        let count = 0;
        for (let dy = 0; dy < 2; dy += 1) {
          for (let dx = 0; dx < 2; dx += 1) {
            const sourceX = Math.min(width - 1, x * 2 + dx);
            const sourceY = Math.min(height - 1, y * 2 + dy);
            sum += rgba[(sourceY * width + sourceX) * 4 + channel];
            count += 1;
          }
        }
        next[target + channel] = Math.round(sum / count);
      }
    }
  }
  return { width: nextWidth, height: nextHeight, rgba: next };
}

/**
 * Encodes RGBA pixels as a DXT1 DDS with a full or caller-selected mip chain.
 * The simple block fit is intended for in-game custom textures, not archival
 * texture mastering.
 */
export function encodeBc1Dds(width, height, rgbaInput, mipCount) {
  const rgba = rgbaInput instanceof Uint8Array ? rgbaInput : new Uint8Array(rgbaInput);
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > MAX_PIXELS ||
    rgba.length !== width * height * 4
  ) {
    throw new Error("The BC1 input dimensions or RGBA pixel data are invalid.");
  }

  const maximumMipCount = Math.floor(Math.log2(Math.max(width, height))) + 1;
  const requestedMipCount = mipCount ?? maximumMipCount;
  if (!Number.isInteger(requestedMipCount) || requestedMipCount < 1 || requestedMipCount > maximumMipCount) {
    throw new Error(`Mip count must be between 1 and ${maximumMipCount}.`);
  }

  const levels = [];
  let level = { width, height, rgba };
  for (let index = 0; index < requestedMipCount; index += 1) {
    levels.push(encodeLevel(level.width, level.height, level.rgba));
    if (index + 1 < requestedMipCount) level = downsample(level.width, level.height, level.rgba);
  }

  const dataSize = levels.reduce((size, item) => size + item.length, 0);
  const output = new Uint8Array(128 + dataSize);
  const view = new DataView(output.buffer);
  output.set([0x44, 0x44, 0x53, 0x20], 0);
  view.setUint32(4, 124, true);
  view.setUint32(8, 0x0002100f, true);
  view.setUint32(12, height, true);
  view.setUint32(16, width, true);
  view.setUint32(20, levels[0].length, true);
  view.setUint32(28, requestedMipCount, true);
  view.setUint32(76, 32, true);
  view.setUint32(80, 4, true);
  output.set([0x44, 0x58, 0x54, 0x31], 84);
  view.setUint32(108, requestedMipCount > 1 ? 0x00401008 : 0x00001000, true);
  let cursor = 128;
  for (const item of levels) {
    output.set(item, cursor);
    cursor += item.length;
  }
  return output;
}
