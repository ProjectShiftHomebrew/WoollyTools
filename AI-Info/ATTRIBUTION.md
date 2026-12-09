# Source attribution and license scope

WoollyTools is an independent browser project. It is not affiliated with or
endorsed by Nintendo, the desktop editor authors, or the cited upstream
projects.

## Included or used by the browser tools

- [Tangle](https://github.com/Swiftshine/Tangle) and
  [gfarch-rs](https://github.com/Swiftshine/gfarch-rs): the `gfarch` Rust
  library is MIT-licensed.
- [GTX Extractor](https://github.com/aboood40091/GTX-Extractor) by AboodXD:
  the included texture decoder is GNU GPL version 3; its license is
  `web/gtx-extractor/COPYING`.
- [bpe-rs](https://github.com/Swiftshine/bpe-rs): the vendored crate is
  MIT-licensed; see `rust/vendor/bpe-rs/NOTICE.md`.
- JSZip and pako: bundled in the offline build under their respective
  permissive licenses; the JSZip header and bundled license notices identify
  the upstream projects.
- Pyodide: the offline build bundles the Python runtime; its license and
  notices are included in the release's third-party notices.
- Wii U format references and included extractor components are identified
  in `web/wiiu-extractors/ATTRIBUTIONS.md` and its `licenses/` directory.
- The Miyamoto browser port includes a sprite catalog derived from
  Miyamoto! data distributed under GNU GPL version 3.
- The Switch WebBox Metroid Dread hash-to-path catalogue is derived from
  Switch Toolbox's public hash list and is included with its GPL-3.0
  attribution. It contains names and hashes, not game assets.

The project-level `LICENSE` is GNU GPL version 3. It does not replace or
override the licenses of separately identified third-party components.

## Independent browser ports

The Merino and Spotlight browser tools contain independently implemented
browser-side format tooling. No unlicensed desktop source archive is included
in these branches. The Spotlight desktop source archive supplied for
reference did not include a license file and is not redistributed.

For exact distribution notices, see the release branch's
`THIRD_PARTY_NOTICES.md` and the license files it retains.
