use gfarch::{Alignment, CompressionType, GFCPOffset, Version};
use gfbson::{
    from_json as bson_from_json, read as read_bson, to_json as bson_to_json, write as write_bson,
    Endianness,
};
use js_sys::{Array, Object, Reflect, Uint8Array};
use wasm_bindgen::prelude::*;
mod safe_gfa;

fn js_error(message: impl ToString) -> JsValue {
    JsValue::from_str(&message.to_string())
}

/// Decode a Good-Feel BSON buffer into JSON in the browser.
#[wasm_bindgen]
pub fn decode_bson(input: &[u8], pretty: bool) -> Result<String, JsValue> {
    // Good-Feel's version-2 files are big-endian too. gfbson's Auto mode
    // currently recognizes only its current version-3 header as big-endian.
    let version = input
        .get(4..8)
        .and_then(|bytes| <[u8; 4]>::try_from(bytes).ok())
        .map(u32::from_be_bytes);
    let endianness = if version == Some(2) {
        Endianness::Big
    } else {
        Endianness::Auto
    };
    let root = read_bson(input, endianness)
        .map_err(|error| js_error(format!("Could not decode BSON: {error}")))?;
    bson_to_json(&root, pretty)
        .map_err(|error| js_error(format!("Could not convert BSON to JSON: {error}")))
}

/// Rebuild Good-Feel BSON from edited JSON while preserving the source version
/// and byte order selected by the browser editor.
#[wasm_bindgen]
pub fn encode_bson(input: &str, version: u32, byte_order: &str) -> Result<Uint8Array, JsValue> {
    if version != 2 && version != 3 {
        return Err(js_error(
            "Only Good-Feel BSON versions 2 and 3 can be rebuilt.",
        ));
    }
    let endian = match byte_order {
        "big-endian" => Endianness::Big,
        "little-endian" => Endianness::Little,
        _ => return Err(js_error("Choose a valid BSON byte order.")),
    };
    let root = bson_from_json(input)
        .map_err(|error| js_error(format!("Edited BSON JSON is invalid: {error}")))?;
    let bytes = write_bson(&root, version, endian)
        .map_err(|error| js_error(format!("Could not rebuild BSON: {error}")))?;
    Ok(Uint8Array::from(bytes.as_slice()))
}

/// Extract a GfArch archive into JS objects shaped like:
/// [{ name: "file.ext", data: Uint8Array }, ...]
#[wasm_bindgen]
pub fn extract_gfa(input: &[u8]) -> Result<Array, JsValue> {
    if input.len() < 0x30 {
        return Err(js_error("This file is too small to be a valid GFA archive."));
    }
    if &input[0..4] != b"GFAC" {
        return Err(js_error("Invalid GFA header. Expected GFAC."));
    }

    let extracted = safe_gfa::extract(input)
        .map_err(|e| js_error(format!("Tangle/GfArch could not extract this archive: {e}")))?;

    let result = Array::new();
    for (name, bytes) in extracted {
        let entry = Object::new();
        Reflect::set(&entry, &JsValue::from_str("name"), &JsValue::from_str(&name))?;
        let data = Uint8Array::from(bytes.as_slice());
        Reflect::set(&entry, &JsValue::from_str("data"), &data.into())?;
        result.push(&entry.into());
    }
    Ok(result)
}

/// Pack files into GfArch with an explicit GFCP payload offset (0 = default
/// packed layout). Used to preserve a source archive's original offset.
#[wasm_bindgen]
pub fn pack_gfa_with_offset(
    files: Array,
    version: &str,
    compression: &str,
    gfcp_offset: u32,
) -> Result<Uint8Array, JsValue> {
    if gfcp_offset != 0 && gfcp_offset % 0x10 != 0 {
        return Err(js_error("The GFCP payload offset must be 16-byte aligned."));
    }
    pack_gfa_inner(files, version, compression, gfcp_offset as usize, 0x10)
}

/// Pack with an explicit data alignment (shipped YWW archives use 0x2000).
/// Slash-separated names are written as real GfArch directory tables.
#[wasm_bindgen]
pub fn pack_gfa_layout(
    files: Array,
    version: &str,
    compression: &str,
    gfcp_offset: u32,
    alignment: u32,
) -> Result<Uint8Array, JsValue> {
    if gfcp_offset != 0 && gfcp_offset % 0x10 != 0 {
        return Err(js_error("The GFCP payload offset must be 16-byte aligned."));
    }
    if !alignment.is_power_of_two() || !(0x10..=0x10000).contains(&alignment) {
        return Err(js_error("GFA data alignment must be a power of two from 0x10 to 0x10000."));
    }
    if alignment > 0x10 && (gfcp_offset == 0 || gfcp_offset % alignment != 0) {
        return Err(js_error("A GFA data alignment above 0x10 needs a GFCP offset that is a multiple of it."));
    }
    pack_gfa_inner(files, version, compression, gfcp_offset as usize, alignment as usize)
}

/// Pack an array of { name: string, data: Uint8Array } objects into GfArch.
#[wasm_bindgen]
pub fn pack_gfa(
    files: Array,
    version: &str,
    compression: &str,
    yww_offset: bool,
) -> Result<Uint8Array, JsValue> {
    // Tangle's GfArch implementation documents 0x2000 as the Yoshi's Woolly
    // World GFCP offset. Leave this selectable for other games/archives.
    pack_gfa_inner(files, version, compression, if yww_offset { 0x2000 } else { 0 }, 0x10)
}

fn pack_gfa_inner(
    files: Array,
    version: &str,
    compression: &str,
    custom_offset: usize,
    alignment: usize,
) -> Result<Uint8Array, JsValue> {
    if files.length() == 0 {
        return Err(js_error("Choose a folder containing at least one file."));
    }

    let archive_version = match version {
        "2.0" => Version::V2,
        "3.0" => Version::V3,
        "3.1" => Version::V3_1,
        _ => return Err(js_error("Unsupported GfArch version. Choose 2.0, 3.0, or 3.1.")),
    };

    let compression_type = match compression {
        "none" => CompressionType::None,
        "bpe" => CompressionType::BPE,
        "lz10" => CompressionType::LZ10,
        "zlib" => CompressionType::Zlib,
        _ => return Err(js_error("Unsupported compression type.")),
    };

    let mut entries: Vec<(String, Vec<u8>)> = Vec::with_capacity(files.length() as usize);
    for index in 0..files.length() {
        let item = files.get(index);
        let name = Reflect::get(&item, &JsValue::from_str("name"))?
            .as_string()
            .ok_or_else(|| js_error(format!("File {} has no valid name.", index + 1)))?;

        let data_value = Reflect::get(&item, &JsValue::from_str("data"))?;
        let data = Uint8Array::new(&data_value);
        let mut bytes = vec![0u8; data.length() as usize];
        data.copy_to(&mut bytes);
        entries.push((name, bytes));
    }

    let tree = entries.iter().any(|(name, _)| name.contains('/') || name.contains('\\'));
    let rows = if tree { Some(safe_gfa::tree_layout(&entries).map_err(js_error)?) } else { None };
    if let Some(rows) = &rows {
        entries = rows.iter().map(|(name, data, _, _, _)| (name.clone(), data.clone())).collect();
    }

    let offset = if custom_offset == 0 {
        GFCPOffset::Default
    } else {
        let table_end = 0x30
            + entries.len() * 0x10
            + entries.iter().map(|(name, _)| name.len() + 1).sum::<usize>();
        if table_end > custom_offset {
            return Err(js_error(format!(
                "The GFA file table (0x{table_end:x} bytes) does not fit before GFCP offset 0x{custom_offset:x}."
            )));
        }
        GFCPOffset::Custom(custom_offset)
    };

    let mut archive = gfarch::pack_from_files(
        &entries,
        archive_version,
        compression_type,
        offset,
        if alignment == 0x10 { Alignment::Default } else { Alignment::Custom(alignment) },
    );
    if let Some(rows) = &rows {
        safe_gfa::apply_tree_flags(&mut archive, rows);
    }

    Ok(Uint8Array::from(archive.as_slice()))
}

/// Decompress a Zstandard stream (one or more frames), as used by BEA assets.
#[wasm_bindgen]
pub fn zstd_decompress(input: &[u8], expected_size: u32) -> Result<Uint8Array, JsValue> {
    use std::io::Read;
    let mut output = Vec::with_capacity(expected_size as usize);
    let mut source = input;
    while !source.is_empty() {
        let mut decoder = ruzstd::decoding::StreamingDecoder::new(&mut source)
            .map_err(|error| js_error(format!("Invalid Zstandard frame: {error}")))?;
        decoder.read_to_end(&mut output)
            .map_err(|error| js_error(format!("Zstandard decompression failed: {error}")))?;
    }
    if expected_size != 0 && output.len() != expected_size as usize {
        return Err(js_error(format!(
            "Zstandard data expanded to {} bytes, but the archive records {expected_size}.",
            output.len()
        )));
    }
    Ok(Uint8Array::from(output.as_slice()))
}

/// Compress bytes as a single Zstandard frame (roughly zstd level 1).
#[wasm_bindgen]
pub fn zstd_compress(input: &[u8]) -> Uint8Array {
    let output = ruzstd::encoding::compress_to_vec(input, ruzstd::encoding::CompressionLevel::Fastest);
    Uint8Array::from(output.as_slice())
}

// ---- Switch Toolbox compression formats (Zlib, Gzip, raw Deflate, LZ4, LZ4F, LZMA) ----

fn read_all(mut reader: impl std::io::Read, limit: usize, label: &str) -> Result<Uint8Array, JsValue> {
    use std::io::Read;
    let mut output = Vec::new();
    (&mut reader)
        .take(limit as u64 + 1)
        .read_to_end(&mut output)
        .map_err(|error| js_error(format!("Could not decompress {label}: {error}")))?;
    if output.len() > limit {
        return Err(js_error(format!("{label} data expands beyond the {limit}-byte browser limit.")));
    }
    Ok(Uint8Array::from(output.as_slice()))
}

fn write_all(mut writer: impl std::io::Write, input: &[u8], label: &str) -> Result<(), JsValue> {
    writer
        .write_all(input)
        .map_err(|error| js_error(format!("Could not compress {label}: {error}")))
}

/// kind: "zlib", "gzip" or "deflate" (raw).
#[wasm_bindgen]
pub fn inflate_data(input: &[u8], kind: &str, limit: usize) -> Result<Uint8Array, JsValue> {
    match kind {
        "zlib" => read_all(flate2::read::ZlibDecoder::new(input), limit, "Zlib"),
        "gzip" => read_all(flate2::read::MultiGzDecoder::new(input), limit, "Gzip"),
        "deflate" => read_all(flate2::read::DeflateDecoder::new(input), limit, "Deflate"),
        other => Err(js_error(format!("Unknown deflate container {other}."))),
    }
}

#[wasm_bindgen]
pub fn deflate_data(input: &[u8], kind: &str) -> Result<Uint8Array, JsValue> {
    let level = flate2::Compression::best();
    let output = match kind {
        "zlib" => {
            let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), level);
            write_all(&mut encoder, input, "Zlib")?;
            encoder.finish()
        }
        "gzip" => {
            let mut encoder = flate2::write::GzEncoder::new(Vec::new(), level);
            write_all(&mut encoder, input, "Gzip")?;
            encoder.finish()
        }
        "deflate" => {
            let mut encoder = flate2::write::DeflateEncoder::new(Vec::new(), level);
            write_all(&mut encoder, input, "Deflate")?;
            encoder.finish()
        }
        other => return Err(js_error(format!("Unknown deflate container {other}."))),
    }
    .map_err(|error| js_error(format!("Could not compress: {error}")))?;
    Ok(Uint8Array::from(output.as_slice()))
}

/// Raw LZ4 block with a known decompressed size.
#[wasm_bindgen]
pub fn lz4_block_decompress(input: &[u8], size: usize) -> Result<Uint8Array, JsValue> {
    lz4_flex::block::decompress(input, size)
        .map(|output| Uint8Array::from(output.as_slice()))
        .map_err(|error| js_error(format!("Could not decompress LZ4 block: {error}")))
}

#[wasm_bindgen]
pub fn lz4_block_compress(input: &[u8]) -> Uint8Array {
    Uint8Array::from(lz4_flex::block::compress(input).as_slice())
}

/// LZ4 frame (magic 0x184D2204).
#[wasm_bindgen]
pub fn lz4_frame_decompress(input: &[u8], limit: usize) -> Result<Uint8Array, JsValue> {
    read_all(lz4_flex::frame::FrameDecoder::new(input), limit, "LZ4 frame")
}

#[wasm_bindgen]
pub fn lz4_frame_compress(input: &[u8]) -> Result<Uint8Array, JsValue> {
    let info = lz4_flex::frame::FrameInfo::new()
        .block_size(lz4_flex::frame::BlockSize::Max1MB)
        .content_checksum(true)
        .content_size(Some(input.len() as u64));
    let mut encoder = lz4_flex::frame::FrameEncoder::with_frame_info(info, Vec::new());
    write_all(&mut encoder, input, "LZ4 frame")?;
    let output = encoder
        .finish()
        .map_err(|error| js_error(format!("Could not compress LZ4 frame: {error}")))?;
    Ok(Uint8Array::from(output.as_slice()))
}

/// LZMA "alone" stream (13-byte header: properties, dictionary size, u64 size).
#[wasm_bindgen]
pub fn lzma_decompress(input: &[u8], limit: usize) -> Result<Uint8Array, JsValue> {
    let mut output = Vec::new();
    let options = lzma_rs::decompress::Options { memlimit: Some(limit), ..Default::default() };
    lzma_rs::lzma_decompress_with_options(&mut std::io::BufReader::new(input), &mut output, &options)
        .map_err(|error| js_error(format!("Could not decompress LZMA: {error:?}")))?;
    Ok(Uint8Array::from(output.as_slice()))
}

#[wasm_bindgen]
pub fn lzma_compress(input: &[u8]) -> Result<Uint8Array, JsValue> {
    let mut output = Vec::new();
    let options = lzma_rs::compress::Options {
        unpacked_size: lzma_rs::compress::UnpackedSize::WriteToHeader(Some(input.len() as u64)),
    };
    lzma_rs::lzma_compress_with_options(&mut std::io::BufReader::new(input), &mut output, &options)
        .map_err(|error| js_error(format!("Could not compress LZMA: {error}")))?;
    Ok(Uint8Array::from(output.as_slice()))
}
