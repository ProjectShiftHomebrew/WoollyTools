import assert from "node:assert/strict";
import test from "node:test";
import { classifySwitchAudioPreview, readConvertedWavZip } from "./switch-audio-preview.js";

function wavHeader() {
  const bytes = new Uint8Array(44);
  bytes.set(new TextEncoder().encode("RIFF"), 0);
  bytes.set(new TextEncoder().encode("WAVE"), 8);
  return bytes;
}

test("classifies browser-playable files separately from game audio needing decode", () => {
  assert.deepEqual(classifySwitchAudioPreview("sounds/menu.WAV"), { mode: "native", mime: "audio/wav" });
  assert.deepEqual(classifySwitchAudioPreview("stream.bfwav"), { mode: "decode", mime: "" });
  assert.deepEqual(classifySwitchAudioPreview("music.bfstm"), { mode: "decode", mime: "" });
  assert.equal(classifySwitchAudioPreview("message.msbt"), null);
});

test("reads validated WAV files from the audio decoder ZIP", async () => {
  const data = wavHeader();
  const JSZip = {
    async loadAsync(bytes) {
      assert.equal(bytes, "zip-bytes");
      return {
        files: {
          "track.wav": { name: "track.wav", dir: false, async: async () => data },
          "folder/": { name: "folder/", dir: true },
          "notes.txt": { name: "notes.txt", dir: false, async: async () => data },
        },
      };
    },
  };
  const result = await readConvertedWavZip("zip-bytes", JSZip);
  assert.equal(result.length, 1);
  assert.equal(result[0].name, "track.wav");
  assert.deepEqual(result[0].data, data);
});

test("normalizes decoded WAV paths and gives duplicate names unique export paths", async () => {
  const data = wavHeader();
  const result = await readConvertedWavZip("zip", {
    async loadAsync() {
      return {
        files: {
          "audio\\menu.wav": { name: "audio\\menu.wav", dir: false, async: async () => data },
          "audio/./menu.wav": { name: "audio/./menu.wav", dir: false, async: async () => data },
        },
      };
    },
  });
  assert.deepEqual(result.map(({ name }) => name), ["audio/menu.wav", "audio/menu-2.wav"]);
});

test("rejects unsafe decoder paths and decoded output over the byte limit", async () => {
  const data = wavHeader();
  await assert.rejects(readConvertedWavZip("zip", {
    async loadAsync() {
      return { files: { "../escape.wav": { name: "../escape.wav", dir: false, async: async () => data } } };
    },
  }), /outside its output folder/i);
  await assert.rejects(readConvertedWavZip("zip", {
    async loadAsync() {
      return { files: { "track.wav": { name: "track.wav", dir: false, async: async () => data } } };
    },
  }, 43), /exceeds the 0 MiB browser limit/i);
});

test("rejects missing ZIP readers and malformed decoder output", async () => {
  await assert.rejects(readConvertedWavZip("zip", null), /ZIP reader is unavailable/i);
  await assert.rejects(readConvertedWavZip("zip", {
    async loadAsync() {
      return { files: { "empty.wav": { name: "empty.wav", dir: false, async: async () => new Uint8Array(2) } } };
    },
  }), /empty or truncated/i);
  await assert.rejects(readConvertedWavZip("zip", {
    async loadAsync() {
      return { files: { "bad.wav": { name: "bad.wav", dir: false, async: async () => new Uint8Array(44) } } };
    },
  }), /valid RIFF\/RF64 WAV header/i);
});
