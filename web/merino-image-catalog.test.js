import assert from "node:assert/strict";
import test from "node:test";

import { parseMerinoImageCatalog, resolveMerinoObjectImage } from "./merino-image-catalog.js";

test("parses safe Merino image catalogs and resolves parameter variants", () => {
  const source = {
    MapObjSet: {
      windmill: {
        display_image: "windmill.png",
        anchor: "bottom_center",
        variants: [
          { when: { data_type: "int", slot: 0, expected_value: 2 }, then: { display_image: "windmill_full.png" } },
          { copy: { data_type: "float", slot: 1 }, to: "rotation" },
        ],
      },
    },
    UnsupportedSet: { ignored: { display_image: "ignored.png" } },
  };
  const parsed = parseMerinoImageCatalog(source);
  assert.equal(parsed.objectCount, 1);
  assert.equal(parsed.variantCount, 2);
  assert.deepEqual(resolveMerinoObjectImage(parsed.catalog, {
    kind: "MapObjSet",
    name: "windmill",
    sourceData: { params: { intValues: [2], floatValues: [0, 1.25] } },
  }), { displayImage: "windmill_full.png", anchor: "bottom_center", rotation: 1.25 });
});

test("refuses paths, invalid anchors, and invalid image-variant slots", () => {
  assert.throws(() => parseMerinoImageCatalog({ MapObjSet: { bad: { display_image: "../bad.png" } } }), /plain PNG filename/);
  assert.throws(() => parseMerinoImageCatalog({ MapObjSet: { bad: { display_image: "ok.png", anchor: "top" } } }), /unsupported image anchor/);
  assert.throws(() => parseMerinoImageCatalog({
    MapObjSet: { bad: { display_image: "ok.png", variants: [{ when: { data_type: "int", slot: 9, expected_value: 1 }, then: { display_image: "x.png" } }] } },
  }), /unsupported condition/);
});
