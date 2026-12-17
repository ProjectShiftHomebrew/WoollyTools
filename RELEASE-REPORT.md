# WoollyTools Studio 1.0.0 — Verification Report

**Verification date:** 2026-12-15
**Overall release status:** **READY FOR USER-INITIATED PUBLISH WITH DOCUMENTED LIMITATIONS** — the user elected to proceed with v1.0.0 after reviewing the remaining gaps. Passing the scripted gate does not establish parity with all 139 archived file-format classes or all real-world variants. The inventory records unsupported and limited operations, 14 tests are skipped (most require unavailable local game assets), and several supported families were not exercised in the offline browser.
**Checklist summary:** 7 **PASSED**, 16 **PARTIAL**, 0 **BLOCKED** (23 tasks total).

## Standalone artifact

- **File:** `artifacts/woollytools/web/downloads/WoollyTools-Studio.html`
- **Size:** 30,742,051 bytes
- **SHA-256:** `1b383b9507239b7af56db10e93b10e7bf8b89a52a28da6f2f99b71dc8de5968a`
- **Version:** 1.0.0
- **WASM build:** `wasm-pack build --release --target web --out-dir web/pkg .` — **PASSED**
- **Standalone build:** `pnpm --filter @workspace/woollytools run build:studio` — **PASSED**
- The package version, standalone title, update manifest version, and SHA-256 match the generated artifact.

## Verification results

- Rust: **35 library tests and 6 binary tests passed**, 0 failed.
- JavaScript: **730 total; 716 passed**, 0 failed, **14 skipped**.
- Workspace typecheck: **PASSED**.
- Release WASM compilation: **PASSED**.
- Standalone single-file build and checksum/manifest validation: **PASSED**.
- Browser/editor integration tests: **77 passed**, 0 failed.
- Full scripted release gate: **14 stages passed, 0 failed; all 8 round-trip suites passed**. Ten tests were skipped in those suites: one real-YWW MSBT check and nine BFRES checks requiring the local YWW dump.
- Offline `file://` Chromium test: **PASSED** for the synthetic flows below; **0 external requests** and **0 browser errors**.

### Format parity gate

- The archived Switch Toolbox source was reconciled to **139 `IFileFormat` classes** and **16 `ICompressionFormat` classes**. The inventory includes all 139 source class names, with aliases mapped to user-facing format rows.
- The browser compression registry has **17 detection/encoder entries** because the source LZ77 family is represented by multiple variants. `web/compression.test.js` round-trips every registry entry; MtaCustomCmp remains blocked because its required external library is unavailable and the source fallback is unfinished.
- The inventory uses release-gate statuses (supported, partially supported, view-only, blocked, unsupported) and links each family to its exact automated test files and operation scope. Unsupported and blocked formats are not counted as passing parser tests.
- Coverage is not complete parity: archive, text, and select compression flows run through the standalone browser, but texture, audio playback/conversion, layout, and BFRES workflows do not. The format inventory and unsupported real-world cases remain release blockers.
- **Skipped JavaScript checks:** 9 BFRES real-YWW fixture checks, 2 PTCL real-YWW fixture checks, 1 real-YWW MSBT control-token check, 1 shipped-YWW-GFA table check, and 1 C++ stdio/WASM integration check. The YWW dump and fixture-dependent inputs were not present; the C++ check is explicitly skipped by its test condition. Synthetic equivalents do not replace these checks.

### Offline flows exercised

The standalone page was opened from `file://` with external network resolution disabled and synthetic fixtures only. The test confirmed that Switch WebBox is enabled while the other release editors remain locked, and that the Projects panel starts collapsed and can be opened and closed. It added a file to synthetic SARC, GFA, U8/LZ11 ARC, and Yaz0/SZS archives, rebuilt them in the browser, and reopened the rebuilt outputs. It also compressed and decompressed a synthetic Yaz0 file through the compression tool; saved and reloaded a project snapshot; edited an MSBT message around an opaque control token; rebuilt NLOC; and confirmed that BARSLIST stays read-only. The smoke test checked download names, visible keyboard focus styling, collapsed optional patch tools, zero external requests, and zero browser errors.

This does **not** verify full format parity or the full Task 20 checklist. BFRES viewing/import/export, texture preview/replacement, audio playback/conversion, layout editing, and most other format workflows were not exercised by this offline test.

## 23-task verification matrix

| Task | Status | Evidence and remaining work |
| --- | --- | --- |
| 1. Recursive virtual archive and wrapper tree | **PARTIAL** | Archive trees and wrapper readers have automated coverage; lazy directory access and 7–20 GB memory behavior are not fully verified. |
| 2. Audio library resolver and wave player | **PARTIAL** | Audio parsing, decoding, playback/export, and archive operations have tests; the complete requested format/resolver matrix is not verified. |
| 3. Offline texture and bitmap-font pipeline | **PARTIAL** | BNTX, BFLIM, ETC1, and font paths have tests; the complete format, mip, channel, and legacy-console matrix is not verified. |
| 4. 3D viewport and GLB export | **PARTIAL** | GLB generation tests cover supported geometry and document skeletal, texture, and attribute omissions. This final verification did not load a BFRES model fixture; BCH/BMD coverage and full requested export parity remain unverified. |
| 5. In-tree archive mutation and native packers | **PASSED** | Tests cover SARC/SZS and U8 mutation, the WASM SARC packer and alignment, GFA edits, plus DARC/RARC writer-read round trips and nested archive updates. |
| 6. MSBT and BFLYT round-trip editors | **PARTIAL** | MSBT text edits preserve control-token bytes, including real YWW samples; BFLYT edits have tests, but the full requested section/label/attribute coverage is not established. |
| 7. BYAML, AAMP, MAPBIN, and BSON editors | **PARTIAL** | BYAML/AAMP round trips and MAPBIN/BSON editor paths have tests; full type preservation and apply-to-parent workflows across every format remain unverified. |
| 8. Texture injection and re-swizzling | **PARTIAL** | BNTX and selected BFLIM texture replacement paths are tested; full GTX/GX2 and every requested target-format encoder are not implemented or verified. |
| 9. BFRES mesh injection and relocation-table rebuild | **PARTIAL** | The implementation is constrained to static, unskinned Wii U BFRES 3.x meshes with compatible layout. Synthetic GLB validation ran, but this verification did not exercise a BFRES read-modify-reopen flow. Vertex-count changes, adding/removing shapes, skinning/transforms, and complete version-correct BFRES/RLT/runtime verification remain unsupported. |
| 10. DSP-ADPCM encoding and archive injection | **PARTIAL** | DSP-ADPCM encoding and several audio archive replacements pass round trips; the complete requested WAV-to-FWAV/BFSTM container matrix is not verified. |
| 11. KCL, shader, and particle tools | **PARTIAL** | KCL generation and BNSH/PTCL inspection/editing have tests; all requested viewers, texture replacement, and console variants are not verified. |
| 12. Projects, exact paths, and changelog | **PASSED** | Tests cover memory-only modified-file tracking, exact layered paths, portable snapshot load/save, direct folder export with metadata, revert, and changelog/credits output. Source files are indexed lazily from the folder picker. |
| 13. Offline utilities | **PARTIAL** | Offline title lookup, diffs, exports, safety checks, and hashes have coverage; the complete folder auto-detection and batch-ripper matrix is not verified. |
| 14. RSTB, snapshots, mod merger, and presets | **PASSED** | Tests verify RSTB allocation refresh on export and resume, portable snapshots, BYAML/MSBT mod merges and conflicts, and Switch/Wii U export layouts. |
| 15. Workbench UI and context tools | **PARTIAL** | Full-viewport split layout, collapsible Projects panel, tabs, palette, and archive tools exist; every requested keyboard-accessible context action and animation is not verified. |
| 16. Eight synthetic binary round-trip suites | **PARTIAL** | All eight release E2E groups passed. Fourteen JavaScript checks were skipped, including nine BFRES tests requiring a local YWW dump; complete BFRES relocation/runtime rebuild coverage remains unverified or unsupported. |
| 17. Release WASM compilation | **PASSED** | `wasm-pack build --release --target web --out-dir web/pkg .` completed successfully against the current Rust source. |
| 18. Automated test verification | **PARTIAL** | The full `test:release` gate passed all 14 stages, including all eight round-trip groups, typecheck, production build, and offline smoke. JavaScript reported 716 passed and 14 skipped; skipped checks include real-YWW BFRES, PTCL, MSBT, and GFA fixtures plus one C++ stdio/WASM integration check. |
| 19. Single-file offline HTML build | **PASSED** | The rebuilt standalone HTML contains 2 embedded WASM binaries; its exact byte size, version, and SHA-256 match the update manifest. |
| 20. Offline browser verification | **PARTIAL** | Synthetic file:// checks passed for SARC/GFA/U8-ARC/Yaz0-SZS editing and rebuilds, Yaz0 compression/decompression, project snapshot save/reload, MSBT token preservation, NLOC rebuild, BARSLIST read-only labeling, filename preservation, focus styling, zero external requests, and zero browser errors. BFRES, texture preview/replacement, audio playback/conversion, layouts, and most formats were not tested in the browser. |
| 21. Final polish and asset-integrity audit | **PARTIAL** | The audit added visible focus rings and stops BFRES animation when selection changes. The synthetic offline smoke verified archive filename preservation, collapsed optional patch tools, project-panel focus styling, and zero external requests/errors. Full editor-by-editor UI, cleanup, and export coverage remains incomplete. |
| 22. Special thanks and open-source attributions | **PASSED** | Attribution/dedication tests pass; the modal is integrated, and project exports include `CREDITS.md`. |
| 23. Final verification report | **PASSED** | This report records the 23-task matrix, artifact metadata, evidence, limitations, and actual test outcomes without claiming overall release readiness. |

## Release decision

The artifact is rebuilt and the full scripted gate passes. The user elected to publish v1.0.0 with the documented limitations: the inventory contains unsupported and blocked formats, family-specific operation limits, synthetic-only validation, and offline-browser coverage gaps. Tasks 1–4, 6–11, 13, 15, 16, 18, 20, and 21 retain partial requirements. This is not a claim of full 23/23 completion or complete format parity.
