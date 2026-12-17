# Legacy layout UI operation map

The parser is exposed through `inspectLegacyLayout(input, kind)` in
`web/legacy-layouts.js`. It returns the same analysis shape used by Switch WebBox:
`format`, `metadata`, `entries`, `json`, and `capabilities`.

| Format | Display | Rebuild controls | Save capability |
|---|---|---|---|
| BCLYT | Section order, nested pane tree, pane transforms, material names, UTF-16 text and text styling values | Visible/influence-alpha, alpha, translation, rotation, scale, width, and height | Yes; only those fixed-size pane fields are writable |
| BRLYT | Same summary, including the Wii pane user-data name and byte order | Same fixed-size pane fields | Yes |
| BCLAN | Sections, animation frame/loop settings, textures, pane bindings, tags, tracks, and keyframes | Frame size, loop, and existing keyframe frame/value/slope fields | Yes; counts, offsets, tags, bindings, and section structure stay fixed |
| BRLAN | Same animation values and source section layout | Same fixed-size animation fields | Yes |
| BLO | Section list, pane names and dimensions, and nested `BGN1`/`END1` layout | None | No; Switch Toolbox's BLO `Save` implementation is empty |

Layout and animation rebuilds start from the original byte array. Unrecognized
sections and unedited data remain in place. Pane name/origin, text content,
material definitions, group trees, and animation structure are read-only; the
writer rejects pane identity changes and animation topology changes rather than
rebuilding those structures. Raw section entries remain available to the shared
file browser and archive workflows.

The UI integration should use `capabilities` to hide rebuild actions for BLO and
to show only the controls listed above for each editable family. Hierarchy comes
from `metadata.panes` (`depth`, `parentSectionIndex`, and
`childSectionIndices`) and `metadata.paneHierarchyStatus`; material names are in
`metadata.materials`, text records in `metadata.texts`, and animation tracks in
`metadata.animation.entries[].tags[].tracks[]`. Byte order is explicit in
`metadata.byteOrder`.
