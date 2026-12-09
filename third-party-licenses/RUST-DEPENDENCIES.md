# Rust/WebAssembly dependency notices

Direct Rust dependencies recorded in the corresponding source branch's Cargo.lock:

| Crate | Version | License | Upstream |
| --- | --- | --- | --- |
| gfarch | 0.6.0 | MIT | https://github.com/Swiftshine/gfarch-rs |
| gfbson | 0.1.0 | MIT | https://github.com/Swiftshine/gfbson |
| wasm-bindgen | 0.2.130 | MIT OR Apache-2.0 | https://github.com/wasm-bindgen/wasm-bindgen |
| js-sys | 0.3.107 | MIT OR Apache-2.0 | https://github.com/wasm-bindgen/wasm-bindgen/tree/master/crates/js-sys |
| ruzstd | 0.9.1 | MIT | https://github.com/KillingSpark/zstd-rs |
| lz4_flex | 0.11.7 | MIT | https://github.com/pseitz/lz4_flex |
| lzma-rs | 0.3.0 | MIT | https://github.com/gendx/lzma-rs |
| flate2 | 1.1.10 | MIT OR Apache-2.0 | https://github.com/rust-lang/flate2-rs |
| bpe-rs | 0.1.1 | MIT | https://github.com/Swiftshine/bpe-rs |

This release includes the selected MIT license texts and Apache License 2.0 under this directory. The vendored `bpe-rs` copy has the local encoder block-size correction documented in `bpe-rs-NOTICE.md`.
