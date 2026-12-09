#!/usr/bin/env python3
"""Extract Miyamoto! sprite labels from its GPL source archive into a compact JSON catalog."""

import json
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path


def main():
    if len(sys.argv) != 3:
        raise SystemExit("usage: generate-miyamoto-sprite-catalog.py MIYAMOTO_SOURCE.zip OUTPUT.json")

    source, output = map(Path, sys.argv[1:])
    with zipfile.ZipFile(source) as archive:
        sprite_root = ET.fromstring(archive.read("Miyamoto-master/miyamotodata/spritedata.xml"))
        category_root = ET.fromstring(archive.read("Miyamoto-master/miyamotodata/spritecategories.xml"))

    categories = {}
    for view in category_root.findall("view"):
        for category in view.findall("category"):
            label = f"{view.get('name', 'Other')} / {category.get('name', 'Other')}"
            for item in category.findall("attach"):
                sprite_id = int(item.get("sprite"))
                categories.setdefault(sprite_id, set()).add(label)

    sprites = []
    seen_ids = set()
    for item in sprite_root.findall("sprite"):
        sprite_id = int(item.get("id"))
        if sprite_id in seen_ids:
            raise SystemExit(f"duplicate sprite id: {sprite_id}")
        seen_ids.add(sprite_id)
        sprites.append({
            "id": sprite_id,
            "name": item.get("name", f"Sprite {sprite_id}"),
            "notes": item.get("notes", ""),
            "categories": sorted(categories.get(sprite_id, [])),
        })

    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps({
        "source": "Miyamoto! sprite data, GPL-3.0",
        "sprites": sprites,
    }, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {len(sprites)} sprite definitions to {output}")


if __name__ == "__main__":
    main()
