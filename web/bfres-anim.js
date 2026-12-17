// Wii U (Cafe) BFRES skeletal animation (FSKA) reader and sampler.
import { composeBone, worldMatrices } from "./bfres-model.js";

const textDecoder = new TextDecoder();

function makeReader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ensure = (offset, length, label) => {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + length > bytes.length) {
      throw new Error(`Invalid FSKA: ${label} points outside the file.`);
    }
  };
  const r = {
    u8: (o) => { ensure(o, 1, "byte"); return bytes[o]; },
    i8: (o) => { ensure(o, 1, "byte"); return view.getInt8(o); },
    u16: (o) => { ensure(o, 2, "u16"); return view.getUint16(o, false); },
    i16: (o) => { ensure(o, 2, "i16"); return view.getInt16(o, false); },
    u32: (o) => { ensure(o, 4, "u32"); return view.getUint32(o, false); },
    i32: (o) => { ensure(o, 4, "i32"); return view.getInt32(o, false); },
    f32: (o) => { ensure(o, 4, "f32"); return view.getFloat32(o, false); },
    rel: (o) => { const value = r.i32(o); return value ? o + value : 0; },
    magic: (o) => { ensure(o, 4, "signature"); return textDecoder.decode(bytes.subarray(o, o + 4)); },
    string: (o) => {
      const start = r.rel(o);
      if (!start) return "";
      let end = start;
      while (end < bytes.length && end - start < 4096 && bytes[end]) end += 1;
      return textDecoder.decode(bytes.subarray(start, end));
    },
  };
  return r;
}

const CURVE_COEFFICIENTS = { 0: 4, 1: 2, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1 };

/** Read a Cafe AnimCurve (0x24 bytes in 3.4+, 0x20 before). */
export function readCurve(r, offset, version) {
  const flags = r.u16(offset);
  const keyCount = r.u16(offset + 2);
  const targetOffset = r.u32(offset + 4);
  const startFrame = r.f32(offset + 8);
  const endFrame = r.f32(offset + 12);
  const scale = r.f32(offset + 16);
  const base = r.f32(offset + 20);
  const hasDelta = version >= 0x03040000;
  const framesOffset = r.rel(offset + (hasDelta ? 0x1c : 0x18));
  const keysOffset = r.rel(offset + (hasDelta ? 0x20 : 0x1c));
  const frameType = flags & 3;
  const keyType = (flags >> 2) & 3;
  const curveType = (flags >> 4) & 7;
  const coefficientCount = CURVE_COEFFICIENTS[curveType];
  if (!coefficientCount) throw new Error(`Unsupported animation curve type ${curveType}.`);
  if (keyCount > 65535 || !framesOffset || !keysOffset) throw new Error("Animation curve has no keys.");
  const frames = new Float32Array(keyCount);
  for (let index = 0; index < keyCount; index += 1) {
    frames[index] = frameType === 0 ? r.f32(framesOffset + index * 4)
      : frameType === 1 ? r.i16(framesOffset + index * 2) / 32
        : r.u8(framesOffset + index);
  }
  const keys = new Float32Array(keyCount * coefficientCount);
  const floatCurve = curveType <= 2;
  const multiplier = scale || 1;
  for (let index = 0; index < keys.length; index += 1) {
    const rawValue = keyType === 0 ? r.f32(keysOffset + index * 4)
      : keyType === 1 ? r.i16(keysOffset + index * 2)
        : r.i8(keysOffset + index);
    // The first coefficient of each key carries the offset; slopes are only scaled.
    keys[index] = floatCurve
      ? (index % coefficientCount === 0 ? base : 0) + rawValue * multiplier
      : rawValue;
  }
  return { targetOffset, startFrame, endFrame, frameType, keyType, curveType, frames, keys, coefficientCount };
}

/** Evaluate a curve at a frame (cubic/linear coefficient segments, baked arrays). */
export function sampleCurve(curve, frame) {
  const { frames, keys, coefficientCount, curveType } = curve;
  if (!frames.length) return 0;
  if (curveType === 2) {
    // Baked float: one key per frame from the start frame.
    const index = Math.max(0, Math.min(frames.length - 1, Math.round(frame - curve.startFrame)));
    return keys[index];
  }
  let segment = 0;
  while (segment + 1 < frames.length && frames[segment + 1] <= frame) segment += 1;
  const begin = frames[segment];
  const end = segment + 1 < frames.length ? frames[segment + 1] : curve.endFrame;
  const span = end - begin;
  const t = span > 0 ? Math.max(0, Math.min(1, (frame - begin) / span)) : 0;
  const c = segment * coefficientCount;
  if (curveType === 0) return keys[c] + keys[c + 1] * t + keys[c + 2] * t * t + keys[c + 3] * t * t * t;
  if (curveType === 1) return keys[c] + keys[c + 1] * t;
  return keys[c];
}

/** Read every FSKA skeletal animation in a Wii U BFRES. */
export function readBfresSkeletalAnimations(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const r = makeReader(bytes);
  if (r.magic(0) !== "FRES") throw new Error("This file does not have a BFRES FRES header.");
  if (r.u16(8) !== 0xfeff) throw new Error("Only big-endian Wii U BFRES animations are supported.");
  const version = r.u32(4);
  const majorVersion = version >>> 24;
  if (majorVersion !== 2 && majorVersion !== 3) {
    throw new Error(`Wii U BFRES animation versions 2.x and 3.x are supported; version ${majorVersion}.x is not.`);
  }
  const group = r.rel(0x28);
  if (!group) return { animations: [], warnings: [] };
  const count = r.u32(group + 4);
  if (count > 10000) throw new Error("This BFRES lists too many skeletal animations.");
  const animations = [];
  const warnings = [];
  for (let index = 0; index < count; index += 1) {
    const node = group + 24 + index * 16;
    const name = r.string(node + 8);
    try {
      const offset = r.rel(node + 12);
      if (r.magic(offset) !== "FSKA") throw new Error("missing FSKA header");
      if (version < 0x03000000) throw new Error("FSKA headers from BFRES 2.x are not supported yet");
      const flags = r.u32(offset + 0x0c);
      const frameCount = r.i32(offset + 0x10);
      const boneAnimCount = r.u16(offset + 0x14);
      const boneArray = r.rel(offset + 0x20);
      const bones = [];
      for (let boneIndex = 0; boneIndex < boneAnimCount; boneIndex += 1) {
        const base = boneArray + boneIndex * 0x18;
        const boneFlags = r.u32(base);
        const curveCount = r.u8(base + 0x0a);
        const curvesOffset = r.rel(base + 0x10);
        const baseOffset = r.rel(base + 0x14);
        // Base values in BoneAnimData order: scale (3), rotate (4), translate (3).
        const values = {};
        let cursor = baseOffset;
        if (baseOffset && boneFlags & (1 << 3)) { values.scale = [0, 1, 2].map((k) => r.f32(cursor + k * 4)); cursor += 12; }
        if (baseOffset && boneFlags & (1 << 4)) { values.rotate = [0, 1, 2, 3].map((k) => r.f32(cursor + k * 4)); cursor += 16; }
        if (baseOffset && boneFlags & (1 << 5)) { values.translate = [0, 1, 2].map((k) => r.f32(cursor + k * 4)); cursor += 12; }
        const curves = [];
        for (let curveIndex = 0; curveIndex < curveCount; curveIndex += 1) {
          curves.push(readCurve(r, curvesOffset + curveIndex * (version >= 0x03040000 ? 0x24 : 0x20), version));
        }
        bones.push({ name: r.string(base + 4), flags: boneFlags, base: values, curves });
      }
      animations.push({
        name,
        frameCount,
        loop: Boolean(flags & (1 << 2)),
        euler: (flags & 0x3000) === 0x1000,
        bones,
      });
    } catch (error) {
      warnings.push(`Skeletal animation ${name} could not be decoded: ${error.message || String(error)}`);
    }
  }
  return { animations, warnings };
}

const TARGETS = {
  0x04: ["scale", 0], 0x08: ["scale", 1], 0x0c: ["scale", 2],
  // Cafe BoneAnimData order: flags, scale xyz, translate xyz(w), rotate xyzw.
  0x10: ["translate", 0], 0x14: ["translate", 1], 0x18: ["translate", 2],
  0x20: ["rotate", 0], 0x24: ["rotate", 1], 0x28: ["rotate", 2], 0x2c: ["rotate", 3],
};

/** Posed world matrices for a model skeleton at a frame of an animation. */
export function sampleSkeletonPose(skeleton, animation, frame) {
  const byName = new Map(animation.bones.map((bone) => [bone.name, bone]));
  const locals = skeleton.bones.map((bone) => {
    const animated = byName.get(bone.name);
    if (!animated) return bone.local;
    const scale = [...(animated.base.scale || bone.scale)];
    const rotate = [...(animated.base.rotate || bone.rotation)];
    const translate = [...(animated.base.translate || bone.translation)];
    const channels = { scale, rotate, translate };
    for (const curve of animated.curves) {
      const target = TARGETS[curve.targetOffset];
      if (target) channels[target[0]][target[1]] = sampleCurve(curve, frame);
    }
    if (!animation.euler) {
      const length = Math.hypot(...rotate) || 1;
      for (let k = 0; k < 4; k += 1) rotate[k] /= length;
    }
    return composeBone(scale, rotate, translate, !animation.euler);
  });
  return worldMatrices(skeleton.bones, locals);
}
