import test from "node:test";
import assert from "node:assert/strict";
import { decodeDds } from "./dds.js";
import { makeBc1DdsFromRgba, makeBcDdsFromRgba } from "./gtx.js";

test("GTX PNG encoding builds a compatible BC1 DDS mip chain", () => {
  const rgba = new Uint8Array(8 * 8 * 4);
  for (let pixel = 0; pixel < 64; pixel += 1) {
    rgba.set([pixel * 3, 80, 200, 255], pixel * 4);
  }
  const calls = [];
  const dds = makeBc1DdsFromRgba(rgba, 8, 8, 2, (kind, mip, width, height) => {
    calls.push({ kind, width, height, bytes: mip.length });
    return new Uint8Array(Math.ceil(width / 4) * Math.ceil(height / 4) * 8).fill(width);
  });
  const view = new DataView(dds.buffer);
  assert.equal(new TextDecoder().decode(dds.subarray(0, 4)), "DDS ");
  assert.equal(view.getUint32(12, true), 8);
  assert.equal(view.getUint32(16, true), 8);
  assert.equal(new TextDecoder().decode(dds.subarray(84, 88)), "DXT1");
  assert.equal(view.getUint32(28, true), 2);
  assert.deepEqual(calls.map(({ kind, width, height }) => [kind, width, height]), [
    ["BC1", 8, 8], ["BC1", 4, 4],
  ]);
  assert.equal(dds.length, 128 + 32 + 8);
});

test("GTX BC1 mip generation filters RGB by alpha", () => {
  const rgba = new Uint8Array(8 * 8 * 4);
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      rgba.set(x === 0 && y === 0 ? [255, 0, 0, 0] : [0, 0, 255, 255], (y * 8 + x) * 4);
    }
  }
  let mipFirstPixel;
  makeBc1DdsFromRgba(rgba, 8, 8, 2, (_kind, mip, width) => {
    if (width === 4) mipFirstPixel = [...mip.subarray(0, 4)];
    return new Uint8Array(Math.ceil(width / 4) ** 2 * 8);
  });
  assert.deepEqual(mipFirstPixel, [0, 0, 255, 191]);
});

test("GTX PNG encoding rejects bad pixels, unsupported mip counts, and absent encoders", () => {
  assert.throws(() => makeBc1DdsFromRgba(new Uint8Array(15), 2, 2, 1, () => new Uint8Array(8)), /exactly matching RGBA data/i);
  assert.throws(() => makeBc1DdsFromRgba(new Uint8Array(4 * 4 * 4), 4, 4, 4, () => new Uint8Array(8)), /mip count/i);
  assert.throws(() => makeBc1DdsFromRgba(new Uint8Array(4 * 4 * 4), 4, 4, 1, null), /encoder is not initialized/i);
  assert.throws(
    () => makeBc1DdsFromRgba(new Uint8Array(4 * 4 * 4), 4, 4, 1, () => new Uint8Array(7)),
    /expected 8/i,
  );
});

test("GTX PNG DDS builder emits decodable BC2–BC5 payloads and matching mip chains", () => {
  const formats = [
    ["BC2", "DXT3", 16],
    ["BC3", "DXT5", 16],
    ["BC4", "DX10", 8],
    ["BC5", "DX10", 16],
  ];
  const rgba = new Uint8Array(8 * 8 * 4);
  for (let pixel = 0; pixel < 64; pixel += 1) {
    rgba.set([90, 130, 210, 170], pixel * 4);
  }

  for (const [kind, fourCC, blockBytes] of formats) {
    const dds = makeBcDdsFromRgba(rgba, 8, 8, 2, kind, (encoderKind, mip, width, height) => {
      assert.equal(encoderKind, kind);
      const expected = Math.ceil(width / 4) * Math.ceil(height / 4) * blockBytes;
      const payload = new Uint8Array(expected);
      if (kind === "BC2") {
        payload.fill(0xaa, 0, expected / 2);
        for (let offset = 8; offset < expected; offset += 8) {
          payload[offset] = 0x1a;
          payload[offset + 1] = 0x5c;
          payload[offset + 2] = 0x1a;
          payload[offset + 3] = 0x5c;
        }
      } else if (kind === "BC3") {
        for (let offset = 0; offset < expected; offset += 16) {
          payload[offset] = 170;
          payload[offset + 1] = 169;
          payload[offset + 8] = 0x1a;
          payload[offset + 9] = 0x5c;
          payload[offset + 10] = 0x1a;
          payload[offset + 11] = 0x5c;
        }
      } else if (kind === "BC4") {
        for (let offset = 0; offset < expected; offset += 8) {
          payload[offset] = 90;
          payload[offset + 1] = 89;
        }
      } else {
        for (let offset = 0; offset < expected; offset += 16) {
          payload[offset] = 90;
          payload[offset + 1] = 89;
          payload[offset + 8] = 130;
          payload[offset + 9] = 129;
        }
      }
      return payload;
    });
    const dataOffset = fourCC === "DX10" ? 148 : 128;
    const expectedPayloadLength = 4 * blockBytes + blockBytes;
    assert.equal(dds.length, dataOffset + expectedPayloadLength);
    assert.equal(new TextDecoder().decode(dds.subarray(84, 88)), fourCC);
    if (fourCC === "DX10") {
      const view = new DataView(dds.buffer);
      assert.equal(view.getUint32(128, true), kind === "BC4" ? 80 : 83);
      assert.equal(view.getUint32(132, true), 3);
      assert.equal(view.getUint32(140, true), 1);
    }
    const decoded = decodeDds(dds);
    assert.equal(decoded.width, 8);
    assert.equal(decoded.height, 8);
    const pixel = [...decoded.rgba.subarray(0, 4)];
    if (kind === "BC2" || kind === "BC3") {
      assert.ok(Math.abs(pixel[3] - 170) <= 8, `${kind} alpha ${pixel[3]} is outside tolerance`);
    }
    if (kind === "BC2" || kind === "BC3" || kind === "BC5") {
      assert.ok(Math.abs(pixel[0] - 90) <= 8, `${kind} red ${pixel[0]} is outside tolerance`);
      assert.ok(Math.abs(pixel[1] - 130) <= 8, `${kind} green ${pixel[1]} is outside tolerance`);
    } else {
      assert.ok(Math.abs(pixel[0] - 90) <= 8, `${kind} channel ${pixel[0]} is outside tolerance`);
    }
  }
});
