use gfarch::{Alignment, CompressionType, GFCPOffset, Version};
use js_sys::{Array, Int16Array, Object, Reflect, Uint8Array};
use wasm_bindgen::prelude::*;
pub mod archives;
mod audio;
mod bson;
mod safe_gfa;
mod textures;

/// Encode a PCM16 channel as Nintendo DSP-ADPCM entirely in WebAssembly.
/// The returned object contains the encoded bytes, Q11 coefficient pairs,
/// initial predictor state, and loop predictor state for a FWAV/CWAV writer.
#[wasm_bindgen]
pub fn encode_dsp_adpcm(input: &[i16], loop_start: u32) -> Result<JsValue, JsValue> {
    let encoded = audio::dsp_adpcm::encode_dsp_adpcm(input, loop_start as usize);
    let result = Object::new();
    Reflect::set(
        &result,
        &JsValue::from_str("data"),
        &Uint8Array::from(encoded.data.as_slice()).into(),
    )?;
    Reflect::set(
        &result,
        &JsValue::from_str("coefs"),
        &Int16Array::from(encoded.coefficients.as_slice()).into(),
    )?;
    for (name, value) in [
        ("ps", encoded.predictor_scale as f64),
        ("yn1", encoded.yn1 as f64),
        ("yn2", encoded.yn2 as f64),
        ("loopPs", encoded.loop_predictor_scale as f64),
        ("loopYn1", encoded.loop_yn1 as f64),
        ("loopYn2", encoded.loop_yn2 as f64),
    ] {
        Reflect::set(&result, &JsValue::from_str(name), &JsValue::from_f64(value))?;
    }
    Ok(result.into())
}

/// Decode one Nintendo DSP-ADPCM channel from WebAssembly.
#[wasm_bindgen]
pub fn decode_dsp_adpcm(
    input: &[u8],
    sample_count: u32,
    coefficients: &[i16],
    yn1: i16,
    yn2: i16,
) -> Result<Int16Array, JsValue> {
    let coefficients: [i16; 16] = coefficients
        .try_into()
        .map_err(|_| js_error("DSP-ADPCM needs exactly 16 predictor coefficients."))?;
    let decoded =
        audio::dsp_adpcm::decode_dsp_adpcm(input, sample_count as usize, &coefficients, yn1, yn2)
            .map_err(js_error)?;
    Ok(Int16Array::from(decoded.as_slice()))
}

/// Build a Nintendo SARC archive from browser-provided paths and byte arrays.
#[wasm_bindgen]
pub fn pack_sarc(entries: JsValue, default_alignment: u32) -> Result<Uint8Array, JsValue> {
    let entries = Array::from(&entries);
    let mut prepared = Vec::with_capacity(entries.length() as usize);
    for index in 0..entries.length() {
        let value = entries.get(index);
        let name = Reflect::get(&value, &JsValue::from_str("name"))?
            .as_string()
            .ok_or_else(|| js_error("SARC entries must have a string name."))?;
        let data_value = Reflect::get(&value, &JsValue::from_str("data"))?;
        let data = if data_value.is_null() || data_value.is_undefined() {
            Vec::new()
        } else {
            Uint8Array::new(&data_value).to_vec()
        };
        let alignment_value = Reflect::get(&value, &JsValue::from_str("alignment"))?;
        let alignment = if alignment_value.is_null() || alignment_value.is_undefined() {
            let required = Reflect::get(&value, &JsValue::from_str("requiredAlignment"))?;
            if required.is_null() || required.is_undefined() {
                None
            } else {
                Some(parse_alignment(required)?)
            }
        } else {
            Some(parse_alignment(alignment_value)?)
        };
        prepared.push(archives::sarc::SarcEntry {
            name,
            data,
            alignment,
        });
    }
    let packed = archives::sarc::encode(prepared, default_alignment).map_err(js_error)?;
    Ok(Uint8Array::from(packed.as_slice()))
}

fn parse_alignment(value: JsValue) -> Result<u32, JsValue> {
    let number = value
        .as_f64()
        .ok_or_else(|| js_error("SARC alignments must be numeric powers of two."))?;
    if !number.is_finite() || number < 0.0 || number > u32::MAX as f64 || number.fract() != 0.0 {
        return Err(js_error("SARC alignments must be numeric powers of two."));
    }
    Ok(number as u32)
}

/// Compress a linear RGBA8 texture to BC1 blocks in WebAssembly.
#[wasm_bindgen]
pub fn encode_bc1(input: &[u8], width: u32, height: u32) -> Result<Uint8Array, JsValue> {
    let encoded = textures::bc1::encode_rgba8(width, height, input).map_err(js_error)?;
    Ok(Uint8Array::from(encoded.as_slice()))
}

/// Decode BC1 blocks to a linear RGBA8 image in WebAssembly.
#[wasm_bindgen]
pub fn decode_bc1(input: &[u8], width: u32, height: u32) -> Result<Uint8Array, JsValue> {
    let decoded = textures::bc1::decode_rgba8(width, height, input).map_err(js_error)?;
    Ok(Uint8Array::from(decoded.as_slice()))
}

/// Compress an RGBA8 image to a supported BC block format.
#[wasm_bindgen]
pub fn encode_bc(kind: &str, input: &[u8], width: u32, height: u32) -> Result<Uint8Array, JsValue> {
    let encoded = match kind {
        "BC1" => textures::bc1::encode_rgba8(width, height, input),
        "BC2" => textures::bc::encode_bc2(width, height, input),
        "BC3" => textures::bc::encode_bc3(width, height, input),
        "BC4" => textures::bc::encode_bc4(width, height, input),
        "BC5" => textures::bc::encode_bc5(width, height, input),
        _ => Err(format!(
            "Unsupported block-compressed texture format: {kind}."
        )),
    }
    .map_err(js_error)?;
    Ok(Uint8Array::from(encoded.as_slice()))
}

/// Decode one ETC1/ETC1A4 color block to 4x4 RGBA8 pixels in WebAssembly.
#[wasm_bindgen]
pub fn decode_etc1_block(color: &[u8], alpha: &[u8]) -> Result<Uint8Array, JsValue> {
    let decoded = textures::etc1::decode_block(color, alpha).map_err(js_error)?;
    Ok(Uint8Array::from(decoded.as_slice()))
}

/// Decode a tiled ETC1/ETC1A4 3DS texture to cropped RGBA8 pixels in WebAssembly.
#[wasm_bindgen]
pub fn decode_etc1_texture(
    input: &[u8],
    width: u32,
    height: u32,
    storage_width: u32,
    storage_height: u32,
    has_alpha: bool,
) -> Result<Uint8Array, JsValue> {
    let decoded = textures::etc1::decode_texture(
        input,
        width,
        height,
        storage_width,
        storage_height,
        has_alpha,
    )
    .map_err(js_error)?;
    Ok(Uint8Array::from(decoded.as_slice()))
}

/// Decode a tiled, uncompressed 3DS BFLIM texture to RGBA8 in WebAssembly.
#[wasm_bindgen]
pub fn decode_ctr_uncompressed(
    input: &[u8],
    width: u32,
    height: u32,
    storage_width: u32,
    storage_height: u32,
    format: u8,
) -> Result<Uint8Array, JsValue> {
    let decoded = textures::ctr::decode_uncompressed(
        input,
        width,
        height,
        storage_width,
        storage_height,
        format,
    )
    .map_err(js_error)?;
    Ok(Uint8Array::from(decoded.as_slice()))
}

/// Decode a classic GameCube/Wii GX texture to cropped RGBA8 in WebAssembly.
#[wasm_bindgen]
pub fn decode_gx_texture(
    input: &[u8],
    width: u32,
    height: u32,
    storage_width: u32,
    storage_height: u32,
    format: u8,
) -> Result<Uint8Array, JsValue> {
    let decoded =
        textures::gx::decode_texture(input, width, height, storage_width, storage_height, format)
            .map_err(js_error)?;
    Ok(Uint8Array::from(decoded.as_slice()))
}

/// Deswizzle one Tegra X1 block-linear BNTX mip in WebAssembly.
#[wasm_bindgen]
pub fn deswizzle_tegra_mip(
    input: &[u8],
    width: u32,
    height: u32,
    bytes_per_block: u32,
    tile_mode: u32,
    block_height_log2: u32,
    is_orin: bool,
) -> Result<Uint8Array, JsValue> {
    let decoded = textures::tegra::deswizzle_mip(
        input,
        width,
        height,
        bytes_per_block,
        tile_mode,
        block_height_log2,
        is_orin,
    )
    .map_err(js_error)?;
    Ok(Uint8Array::from(decoded.as_slice()))
}

fn js_error(message: impl ToString) -> JsValue {
    JsValue::from_str(&message.to_string())
}

/// Decode a Good-Feel BSON buffer into JSON in the browser.
#[wasm_bindgen]
pub fn decode_bson(input: &[u8], pretty: bool) -> Result<String, JsValue> {
    bson::decode(input, pretty).map_err(|error| js_error(format!("Could not decode BSON: {error}")))
}

/// Rebuild Good-Feel BSON from edited JSON while preserving the source version
/// and byte order selected by the browser editor.
#[wasm_bindgen]
pub fn encode_bson(input: &str, version: u32, byte_order: &str) -> Result<Uint8Array, JsValue> {
    let bytes = bson::encode(input, version, byte_order)
        .map_err(|error| js_error(format!("Could not rebuild BSON: {error}")))?;
    Ok(Uint8Array::from(bytes.as_slice()))
}

/// Extract a GfArch archive into JS objects shaped like:
/// [{ name: "file.ext", data: Uint8Array }, ...]
#[wasm_bindgen]
pub fn extract_gfa(input: &[u8]) -> Result<Array, JsValue> {
    if input.len() < 0x30 {
        return Err(js_error(
            "This file is too small to be a valid GFA archive.",
        ));
    }
    if &input[0..4] != b"GFAC" {
        return Err(js_error("Invalid GFA header. Expected GFAC."));
    }

    let extracted = safe_gfa::extract(input)
        .map_err(|e| js_error(format!("Tangle/GfArch could not extract this archive: {e}")))?;

    let result = Array::new();
    for (name, bytes) in extracted {
        let entry = Object::new();
        Reflect::set(
            &entry,
            &JsValue::from_str("name"),
            &JsValue::from_str(&name),
        )?;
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
        return Err(js_error(
            "GFA data alignment must be a power of two from 0x10 to 0x10000.",
        ));
    }
    if alignment > 0x10 && (gfcp_offset == 0 || gfcp_offset % alignment != 0) {
        return Err(js_error(
            "A GFA data alignment above 0x10 needs a GFCP offset that is a multiple of it.",
        ));
    }
    pack_gfa_inner(
        files,
        version,
        compression,
        gfcp_offset as usize,
        alignment as usize,
    )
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
    pack_gfa_inner(
        files,
        version,
        compression,
        if yww_offset { 0x2000 } else { 0 },
        0x10,
    )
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
        _ => {
            return Err(js_error(
                "Unsupported GfArch version. Choose 2.0, 3.0, or 3.1.",
            ))
        }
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

    let tree = entries
        .iter()
        .any(|(name, _)| name.contains('/') || name.contains('\\'));
    let rows = if tree {
        Some(safe_gfa::tree_layout(&entries).map_err(js_error)?)
    } else {
        None
    };
    if let Some(rows) = &rows {
        entries = rows
            .iter()
            .map(|(name, data, _, _, _)| (name.clone(), data.clone()))
            .collect();
    }

    let offset = if custom_offset == 0 {
        GFCPOffset::Default
    } else {
        let table_end = 0x30
            + entries.len() * 0x10
            + entries
                .iter()
                .map(|(name, _)| name.len() + 1)
                .sum::<usize>();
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
        if alignment == 0x10 {
            Alignment::Default
        } else {
            Alignment::Custom(alignment)
        },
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
        decoder
            .read_to_end(&mut output)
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
    let output =
        ruzstd::encoding::compress_to_vec(input, ruzstd::encoding::CompressionLevel::Fastest);
    Uint8Array::from(output.as_slice())
}

// ---- Switch Toolbox compression formats (Zlib, Gzip, raw Deflate, LZ4, LZ4F, LZMA) ----

fn read_all(
    mut reader: impl std::io::Read,
    limit: usize,
    label: &str,
) -> Result<Uint8Array, JsValue> {
    use std::io::Read;
    let mut output = Vec::new();
    (&mut reader)
        .take(limit as u64 + 1)
        .read_to_end(&mut output)
        .map_err(|error| js_error(format!("Could not decompress {label}: {error}")))?;
    if output.len() > limit {
        return Err(js_error(format!(
            "{label} data expands beyond the {limit}-byte browser limit."
        )));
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
    read_all(
        lz4_flex::frame::FrameDecoder::new(input),
        limit,
        "LZ4 frame",
    )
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
    let options = lzma_rs::decompress::Options {
        memlimit: Some(limit),
        ..Default::default()
    };
    lzma_rs::lzma_decompress_with_options(
        &mut std::io::BufReader::new(input),
        &mut output,
        &options,
    )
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
