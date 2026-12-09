function parseNybbleRange(control) {
  if (control.bit || !/^\d+(?:-\d+)?$/.test(String(control.nybble || ""))) return null;
  const [start, end = start] = String(control.nybble).split("-").map(Number);
  return Number.isInteger(start) && Number.isInteger(end) && start >= 1 && end <= 24 && start <= end
    ? { start, end, length: end - start + 1 }
    : null;
}

function getNybble(raw, index) {
  const byte = raw[8 + Math.floor((index - 1) / 2)];
  return (index - 1) % 2 === 0 ? byte >>> 4 : byte & 0x0f;
}

function setNybble(raw, index, value) {
  const byteIndex = 8 + Math.floor((index - 1) / 2);
  const old = raw[byteIndex];
  raw[byteIndex] = (index - 1) % 2 === 0
    ? ((value & 0x0f) << 4) | (old & 0x0f)
    : (old & 0xf0) | (value & 0x0f);
}

function overlaps(left, right) {
  return left.start <= right.end && right.start <= left.end;
}

export function getMiyamotoSpriteParameterDescriptors(definition) {
  const controls = (definition?.controls || []).map((control, index) => ({
    ...control,
    index,
    range: parseNybbleRange(control),
    unsupported: "",
  }));
  const checkboxesByNybble = new Map();

  for (const control of controls) {
    if (control.kind === "checkbox" && control.range?.length === 1) {
      const group = checkboxesByNybble.get(control.range.start) || [];
      group.push(control);
      checkboxesByNybble.set(control.range.start, group);
    }
  }

  for (const [nybble, group] of checkboxesByNybble) {
    const claimedMasks = new Set();
    for (const control of group) {
      const mask = control.mask === undefined ? null : Number(control.mask);
      if (mask !== null) {
        if (!Number.isInteger(mask) || mask < 1 || mask > 15 || claimedMasks.has(mask)) {
          control.unsupported = "invalid or overlapping checkbox mask";
        } else {
          control.editMask = mask;
          claimedMasks.add(mask);
        }
      }
    }
    for (const control of group) {
      if (control.unsupported || control.editMask) continue;
      let mask = 1;
      while (claimedMasks.has(mask) && mask <= 8) mask <<= 1;
      if (mask > 8) {
        control.unsupported = "no independent checkbox bit remains";
      } else {
        control.editMask = mask;
        claimedMasks.add(mask);
      }
    }
    for (const field of controls) {
      if (field !== group[0] && field.kind !== "checkbox" && field.range &&
          field.range.start <= nybble && field.range.end >= nybble) {
        for (const control of group) control.unsupported = "overlaps another value field";
        field.unsupported = "overlaps checkbox settings";
      }
    }
  }

  for (const control of controls) {
    if (control.kind === "bitfield" || !control.range || !["value", "list", "checkbox"].includes(control.kind)) {
      control.unsupported ||= "unsupported bit or nybble layout";
      continue;
    }
    if (control.kind === "checkbox" && control.range.length !== 1) {
      control.unsupported ||= "checkbox spans multiple nybbles";
      continue;
    }
    if (control.kind !== "checkbox") {
      const conflicts = controls.filter((other) =>
        other !== control && other.range && overlaps(control.range, other.range));
      if (conflicts.length) {
        control.unsupported ||= "overlaps another parameter field";
        for (const conflict of conflicts) {
          if (conflict.kind !== "checkbox" || conflict.unsupported !== "overlaps another value field") {
            conflict.unsupported ||= "overlaps another parameter field";
          }
        }
      }
    }
    const maximum = (16 ** control.range.length) - 1;
    if (control.kind === "list" && (!Array.isArray(control.entries) || !control.entries.length ||
        control.entries.some((entry) => !/^\d+$/.test(entry.value) || Number(entry.value) > maximum))) {
      control.unsupported ||= "list has values outside its encoded field";
    }
    control.maximum = maximum;
  }
  return {
    parameters: controls.filter((control) => !control.unsupported),
    unsupportedCount: controls.filter((control) => control.unsupported).length,
  };
}

export function readMiyamotoSpriteParameter(sprite, parameter) {
  if (!(sprite?.raw instanceof Uint8Array) || !parameter?.range) {
    throw new Error("Select a sprite parameter with valid source bytes.");
  }
  if (parameter.kind === "checkbox") {
    return (getNybble(sprite.raw, parameter.range.start) & parameter.editMask) !== 0;
  }
  let value = 0;
  for (let index = parameter.range.start; index <= parameter.range.end; index += 1) {
    value = (value * 16) + getNybble(sprite.raw, index);
  }
  return value;
}

export function writeMiyamotoSpriteParameter(sprite, parameter, value) {
  if (!(sprite?.raw instanceof Uint8Array) || !parameter?.range) {
    throw new Error("Select a sprite parameter with valid source bytes.");
  }
  if (parameter.kind === "checkbox") {
    const current = getNybble(sprite.raw, parameter.range.start);
    setNybble(sprite.raw, parameter.range.start, value ? current | parameter.editMask : current & ~parameter.editMask);
    return;
  }
  const numericValue = Number(value);
  if (!Number.isInteger(numericValue) || numericValue < 0 || numericValue > parameter.maximum) {
    throw new RangeError(`Value must be an integer from 0 to ${parameter.maximum}.`);
  }
  let remaining = numericValue;
  for (let index = parameter.range.end; index >= parameter.range.start; index -= 1) {
    setNybble(sprite.raw, index, remaining & 0x0f);
    remaining = Math.floor(remaining / 16);
  }
}

export function writeMiyamotoSpriteParameterToGroup(sprites, parameter, value) {
  if (!Array.isArray(sprites) || !sprites.length || new Set(sprites).size !== sprites.length) {
    throw new Error("Select one or more unique sprites before changing a shared setting.");
  }
  const staged = sprites.map((sprite) => {
    if (!(sprite?.raw instanceof Uint8Array)) throw new Error("Every selected sprite needs valid source bytes.");
    return { sprite, copy: { ...sprite, raw: new Uint8Array(sprite.raw) } };
  });
  for (const item of staged) writeMiyamotoSpriteParameter(item.copy, parameter, value);
  for (const { sprite, copy } of staged) sprite.raw.set(copy.raw);
  return sprites;
}
