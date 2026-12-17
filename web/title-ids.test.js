import assert from "node:assert/strict";
import test from "node:test";
import { GAME_TITLES, consoleForTitleId, detectGameFromDump, findTitleIdInText, matchGameName, normalizeGameName, readSwitchNacp, readWiiUMetaXml } from "./title-ids.js";

test("name normalization strips regions and version tags", () => {
  assert.equal(normalizeGameName("Yoshi's Woolly World [USA] (v1.0.0)"), "yoshis woolly world");
});

test("offline dictionary resolves common names, aliases and console hints", () => {
  assert.equal(matchGameName("YWW [USA]").console, "WiiU");
  assert.equal(matchGameName("Yoshi's Woolly World [USA]").titleId, "0005000010184D00");
  assert.equal(matchGameName("BotW").titleId, "01007EF00011E000");
  assert.equal(matchGameName("Mario Kart 8", { consoleHint: "WiiU" }).titleId, "000500001010EC00");
  assert.equal(matchGameName("some unknown game"), null);
});

test("expanded offline dictionary remains compact and resolves added games", () => {
  assert.ok(GAME_TITLES.length >= 200);
  assert.ok(new TextEncoder().encode(JSON.stringify(GAME_TITLES)).length < 100_000);
  assert.equal(matchGameName("Hollow Knight [USA]").titleId, "0100633007D48000");
  assert.equal(matchGameName("Stardew Valley (v1.5.4)").titleId, "0100E65002BB8000");
  assert.equal(matchGameName("Minecraft [USA]").titleId, "0100D71004694000");
  assert.equal(matchGameName("Minecraft Story Mode").titleId, "010059C002AC2000");
  assert.equal(matchGameName("Pokemon Let's Go Pikachu").titleId, "010003F003A34000");
  assert.equal(matchGameName("Vampire Survivors").titleId, "010089A0197E4000");
});

test("dictionary covers the requested popular game names and abbreviations", () => {
  const examples = [
    ["YWW [USA]", "WiiU", "0005000010184D00"],
    ["BotW", "Switch", "01007EF00011E000"],
    ["Tears of the Kingdom", "Switch", "0100F2C0115B6000"],
    ["Super Mario 3D World", "WiiU", "0005000010145D00"],
    ["Mario Kart 8", "WiiU", "000500001010EC00"],
    ["Super Smash Bros. Ultimate", "Switch", "01006A800016E000"],
    ["Splatoon 2", "Switch", "01003BC0000A0000"],
    ["Splatoon 3", "Switch", "0100C2500FC20000"],
    ["Animal Crossing: New Horizons", "Switch", "01006F8002326000"],
    ["Super Mario Odyssey", "Switch", "0100000000010000"],
  ];
  for (const [name, consoleHint, titleId] of examples) {
    const match = matchGameName(name, { consoleHint });
    assert.equal(match?.console, consoleHint, `${name} console`);
    assert.equal(match?.titleId, titleId, `${name} title ID`);
  }
});

test("title ID detection recognizes Wii U, 3DS, Switch and disc IDs", () => {
  assert.equal(consoleForTitleId("0005000010184D00"), "WiiU");
  assert.equal(consoleForTitleId("0004000000030800"), "3DS");
  assert.equal(consoleForTitleId("01007EF00011E000"), "Switch");
  assert.equal(findTitleIdInText("dump/01007EF00011E000/romfs"), "01007EF00011E000");
  assert.equal(findTitleIdInText("YWW [USA] [RMEP01]"), "RMEP01");
});

test("metadata readers and dump detection prioritize source metadata", async () => {
  assert.deepEqual(readWiiUMetaXml("<menu><title_id>0005000010184D00</title_id><longname_en>Yoshi's Woolly World</longname_en></menu>"), {
    titleId: "0005000010184D00", name: "Yoshi's Woolly World",
  });
  assert.equal(readWiiUMetaXml("<menu><title_id>01007EF00011E000</title_id></menu>"), null);
  const nacp = new Uint8Array(0x3040);
  nacp.set(new TextEncoder().encode("Breath of the Wild"), 0);
  new DataView(nacp.buffer).setBigUint64(0x3038, 0x01007ef00011e000n, true);
  assert.equal(readSwitchNacp(nacp).titleId, "01007EF00011E000");
  const result = await detectGameFromDump("unknown", [{ path: "meta/meta.xml", read: async () => new TextEncoder().encode("<title_id>0005000010184D00</title_id>") }]);
  assert.equal(result.source, "meta.xml");
});

test("unknown dumps do not invent a title ID and retain a console hint", async () => {
  const result = await detectGameFromDump("Unlisted Project", [
    { path: "romfs/Stage/MainStage.byml", read: async () => new Uint8Array() },
  ]);
  assert.equal(result.source, "folder");
  assert.equal(result.console, "Switch");
  assert.equal(result.name, "Unlisted Project");
  assert.equal(result.titleId, null);
});
