const SWIZZLE_8X8: [usize; 64] = [
    0, 1, 8, 9, 2, 3, 10, 11, 16, 17, 24, 25, 18, 19, 26, 27, 4, 5, 12, 13, 6, 7, 14, 15, 20, 21,
    28, 29, 22, 23, 30, 31, 32, 33, 40, 41, 34, 35, 42, 43, 48, 49, 56, 57, 50, 51, 58, 59, 36, 37,
    44, 45, 38, 39, 46, 47, 52, 53, 60, 61, 54, 55, 62, 63,
];

fn expand4(value: u8) -> u8 {
    (value & 15) * 17
}

fn expand5(value: u16) -> u8 {
    let value = value & 31;
    ((value << 3) | (value >> 2)) as u8
}

fn expand6(value: u16) -> u8 {
    let value = value & 63;
    ((value << 2) | (value >> 4)) as u8
}

fn bits_per_pixel(format: u8) -> Result<usize, String> {
    match format {
        0..=2 => Ok(8),
        3..=5 | 7..=8 => Ok(16),
        6 | 9 => Ok(32),
        18 | 19 => Ok(4),
        _ => Err(format!(
            "Unsupported 3DS BFLIM uncompressed format {format}."
        )),
    }
}

/// Decode uncompressed 3DS PICA 8x8-tiled BFLIM formats into cropped RGBA8 pixels.
pub fn decode_uncompressed(
    input: &[u8],
    width: u32,
    height: u32,
    storage_width: u32,
    storage_height: u32,
    format: u8,
) -> Result<Vec<u8>, String> {
    let width = width as usize;
    let height = height as usize;
    let storage_width = storage_width as usize;
    let storage_height = storage_height as usize;
    let bpp = bits_per_pixel(format)?;
    let pixel_count = width
        .checked_mul(height)
        .filter(|count| *count > 0 && *count <= 32 * 1024 * 1024)
        .ok_or_else(|| "3DS BFLIM dimensions exceed the decoder limit.".to_string())?;
    if storage_width < width
        || storage_height < height
        || storage_width % 8 != 0
        || storage_height % 8 != 0
    {
        return Err("3DS BFLIM storage dimensions must be padded to 8x8 tiles.".into());
    }
    let storage_pixels = storage_width
        .checked_mul(storage_height)
        .ok_or_else(|| "3DS BFLIM tiled dimensions overflow.".to_string())?;
    let expected_bytes = storage_pixels
        .checked_mul(bpp)
        .ok_or_else(|| "3DS BFLIM payload size overflows.".to_string())?
        .div_ceil(8);
    if input.len() < expected_bytes {
        return Err(format!(
            "3DS BFLIM payload must be at least {expected_bytes} bytes, received {}.",
            input.len()
        ));
    }

    let mut output = vec![0; pixel_count * 4];
    let mut pixel_index = 0usize;
    for tile_y in (0..storage_height).step_by(8) {
        for tile_x in (0..storage_width).step_by(8) {
            for swizzled in SWIZZLE_8X8 {
                let x = tile_x + (swizzled & 7);
                let y = tile_y + (swizzled >> 3);
                let input_offset = pixel_index * bpp / 8;
                let nibble_shift = (pixel_index & 1) * 4;
                pixel_index += 1;
                if x >= width || y >= height {
                    continue;
                }
                let byte = input[input_offset];
                let value = if bpp == 4 {
                    (byte >> nibble_shift) & 15
                } else {
                    0
                };
                let rgba = match format {
                    0 => [byte, byte, byte, 255],
                    1 => [255, 255, 255, byte],
                    2 => {
                        let luma = expand4(byte >> 4);
                        [luma, luma, luma, expand4(byte)]
                    }
                    3 => {
                        let luma = input[input_offset + 1];
                        [luma, luma, luma, byte]
                    }
                    4 => [input[input_offset + 1], byte, 0, 255],
                    5 => {
                        let word = u16::from_le_bytes([byte, input[input_offset + 1]]);
                        [expand5(word), expand6(word >> 5), expand5(word >> 11), 255]
                    }
                    6 => [
                        input[input_offset + 2],
                        input[input_offset + 1],
                        byte,
                        input[input_offset + 3],
                    ],
                    7 => {
                        let word = u16::from_le_bytes([byte, input[input_offset + 1]]);
                        [
                            expand5(word >> 1),
                            expand5(word >> 6),
                            expand5(word >> 11),
                            if word & 1 != 0 { 255 } else { 0 },
                        ]
                    }
                    8 => {
                        let word = u16::from_le_bytes([byte, input[input_offset + 1]]);
                        [
                            expand4((word >> 4) as u8),
                            expand4((word >> 8) as u8),
                            expand4((word >> 12) as u8),
                            expand4(word as u8),
                        ]
                    }
                    9 => [
                        byte,
                        input[input_offset + 1],
                        input[input_offset + 2],
                        input[input_offset + 3],
                    ],
                    18 => {
                        let luma = expand4(value);
                        [luma, luma, luma, 255]
                    }
                    19 => [255, 255, 255, expand4(value)],
                    _ => unreachable!("format was validated before pixel decoding"),
                };
                let target = (y * width + x) * 4;
                output[target..target + 4].copy_from_slice(&rgba);
            }
        }
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::decode_uncompressed;

    #[test]
    fn decodes_tiled_luma_alpha_and_rgb565_formats() {
        let la4 = decode_uncompressed(&[0xa3; 64], 8, 8, 8, 8, 2).unwrap();
        assert_eq!(&la4[..4], &[170, 170, 170, 51]);

        let mut rgb565 = [0; 256];
        for pixel in rgb565.chunks_exact_mut(2) {
            pixel[0] = 0x1f;
        }
        let rgb = decode_uncompressed(&rgb565, 8, 8, 8, 8, 5).unwrap();
        assert_eq!(&rgb[..4], &[255, 0, 0, 255]);
    }

    #[test]
    fn decodes_rgba_channels_and_crops_padded_tiles() {
        let mut rgba = [0; 256];
        rgba[..4].copy_from_slice(&[10, 20, 30, 40]);
        let decoded = decode_uncompressed(&rgba, 4, 4, 8, 8, 9).unwrap();
        assert_eq!(&decoded[..4], &[10, 20, 30, 40]);
        assert_eq!(decoded.len(), 4 * 4 * 4);
    }

    #[test]
    fn decodes_every_supported_uncompressed_pica_format() {
        let cases: &[(u8, usize, &[u8], [u8; 4])] = &[
            (0, 8, &[0x6a], [0x6a, 0x6a, 0x6a, 255]),
            (1, 8, &[0x6a], [255, 255, 255, 0x6a]),
            (2, 8, &[0xa3], [170, 170, 170, 51]),
            (3, 16, &[0x34, 0x89], [0x89, 0x89, 0x89, 0x34]),
            (4, 16, &[0x56, 0xab], [0xab, 0x56, 0, 255]),
            (5, 16, &[0x1f, 0], [255, 0, 0, 255]),
            (6, 32, &[30, 20, 10, 40], [10, 20, 30, 40]),
            (7, 16, &[0xff, 0xff], [255, 255, 255, 255]),
            (8, 16, &[0x21, 0x43], [34, 51, 68, 17]),
            (9, 32, &[1, 2, 3, 4], [1, 2, 3, 4]),
            (18, 4, &[0xa3], [51, 51, 51, 255]),
            (19, 4, &[0xa3], [255, 255, 255, 51]),
        ];
        for &(format, bits, first_pixel, expected) in cases {
            let mut payload = vec![0; 64 * bits / 8];
            payload[..first_pixel.len()].copy_from_slice(first_pixel);
            let decoded = decode_uncompressed(&payload, 8, 8, 8, 8, format).unwrap();
            assert_eq!(&decoded[..4], &expected, "format {format}");
        }
    }

    #[test]
    fn rejects_unsupported_formats_and_short_payloads() {
        assert!(decode_uncompressed(&[0; 8], 8, 8, 8, 8, 0).is_err());
        assert!(decode_uncompressed(&[0; 64], 8, 8, 8, 8, 10).is_err());
    }
}
