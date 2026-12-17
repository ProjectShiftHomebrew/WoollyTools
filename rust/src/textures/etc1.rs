const MODIFIERS: [[i16; 4]; 8] = [
    [2, 8, -2, -8],
    [5, 17, -5, -17],
    [9, 29, -9, -29],
    [13, 42, -13, -42],
    [18, 60, -18, -60],
    [24, 80, -24, -80],
    [33, 106, -33, -106],
    [47, 183, -47, -183],
];

fn sign3(value: u32) -> i32 {
    if value & 4 != 0 {
        value as i32 - 8
    } else {
        value as i32
    }
}

fn expand5(value: i32) -> i32 {
    (value << 3) | (value >> 2)
}

fn expand4(value: i32) -> i32 {
    (value << 4) | value
}

fn pixel(selectors: u32, high: u32, x: usize, y: usize, table: usize) -> [u8; 3] {
    let index = x * 4 + y;
    let lsb = if index < 8 {
        (selectors >> (index + 24)) & 1
    } else {
        (selectors >> (index + 8)) & 1
    };
    let msb = if index < 8 {
        (selectors >> (index + 8)) & 2
    } else {
        (selectors >> (index - 8)) & 2
    };
    let modifier = i32::from(MODIFIERS[table][(lsb + msb) as usize]);
    let differential = high & 0x0200_0000 != 0;
    let (r1, g1, b1, r2, g2, b2) = if differential {
        let b1 = (high & 0xf8) as i32;
        let g1 = ((high & 0x00f8_00) >> 8) as i32;
        let r1 = ((high & 0xf8_00_00) >> 16) as i32;
        let b2 = expand5((b1 >> 3) + sign3(high & 7));
        let g2 = expand5((g1 >> 3) + sign3((high >> 8) & 7));
        let r2 = expand5((r1 >> 3) + sign3((high >> 16) & 7));
        (r1 | (r1 >> 5), g1 | (g1 >> 5), b1 | (b1 >> 5), r2, g2, b2)
    } else {
        let b1 = (high & 0xf0) as i32;
        let g1 = ((high & 0x00f0_00) >> 8) as i32;
        let r1 = ((high & 0xf0_00_00) >> 16) as i32;
        let b2 = ((high & 0x0f) << 4) as i32;
        let g2 = ((high & 0x000f_00) >> 4) as i32;
        let r2 = ((high & 0x0f_00_00) >> 12) as i32;
        (
            r1 | (r1 >> 4),
            g1 | (g1 >> 4),
            b1 | (b1 >> 4),
            r2 | (r2 >> 4),
            g2 | (g2 >> 4),
            b2 | (b2 >> 4),
        )
    };
    let flip = high & 0x0100_0000 != 0;
    let first_half = if flip { y < 2 } else { x < 2 };
    let (r, g, b) = if first_half {
        (r1, g1, b1)
    } else {
        (r2, g2, b2)
    };
    [
        (r + modifier).clamp(0, 255) as u8,
        (g + modifier).clamp(0, 255) as u8,
        (b + modifier).clamp(0, 255) as u8,
    ]
}

/// Decode one 4x4 ETC1 block, optionally paired with its ETC1A4 alpha block.
pub fn decode_block(color: &[u8], alpha: &[u8]) -> Result<Vec<u8>, String> {
    if color.len() != 8 {
        return Err(format!(
            "ETC1 color block must be 8 bytes, received {}.",
            color.len()
        ));
    }
    if !alpha.is_empty() && alpha.len() != 8 {
        return Err(format!(
            "ETC1A4 alpha block must be 8 bytes, received {}.",
            alpha.len()
        ));
    }
    let selectors = u32::from_be_bytes(color[..4].try_into().expect("validated ETC1 block"));
    let high = u32::from_be_bytes(color[4..8].try_into().expect("validated ETC1 block"));
    if high & 0x0200_0000 != 0 {
        for (shift, label) in [(16, "red"), (8, "green"), (0, "blue")] {
            let base = ((high >> (shift + 3)) & 31) as i32;
            let delta = sign3((high >> shift) & 7);
            if !(0..=31).contains(&(base + delta)) {
                return Err(format!(
                    "ETC1 differential {label} endpoint is out of range."
                ));
            }
        }
    }

    let table1 = ((high >> 29) & 7) as usize;
    let table2 = ((high >> 26) & 7) as usize;
    let flip = high & 0x0100_0000 != 0;
    let mut output = vec![0; 4 * 4 * 4];
    for y in 0..4 {
        for x in 0..4 {
            let table = if (flip && y < 2) || (!flip && x < 2) {
                table1
            } else {
                table2
            };
            let [r, g, b] = pixel(selectors, high, x, y, table);
            let alpha_value = if alpha.is_empty() {
                255
            } else {
                let alpha_index = x * 4 + y;
                let nibble = (alpha[alpha_index / 2] >> ((alpha_index & 1) * 4)) & 15;
                expand4(i32::from(nibble)) as u8
            };
            let offset = (y * 4 + x) * 4;
            output[offset..offset + 4].copy_from_slice(&[r, g, b, alpha_value]);
        }
    }
    Ok(output)
}

/// Decode the tiled ETC1/ETC1A4 payload used by 3DS BFLIM images.
pub fn decode_texture(
    input: &[u8],
    width: u32,
    height: u32,
    storage_width: u32,
    storage_height: u32,
    has_alpha: bool,
) -> Result<Vec<u8>, String> {
    let width = width as usize;
    let height = height as usize;
    let storage_width = storage_width as usize;
    let storage_height = storage_height as usize;
    let pixel_count = width
        .checked_mul(height)
        .filter(|count| *count <= 32 * 1024 * 1024)
        .ok_or_else(|| "ETC1 image dimensions exceed the decoder limit.".to_string())?;
    if width == 0
        || height == 0
        || storage_width < width
        || storage_height < height
        || storage_width % 8 != 0
        || storage_height % 8 != 0
    {
        return Err("ETC1 storage dimensions must be nonzero and padded to 8x8 tiles.".into());
    }
    let tile_count = (storage_width / 8)
        .checked_mul(storage_height / 8)
        .ok_or_else(|| "ETC1 tiled dimensions overflow.".to_string())?;
    let block_count = tile_count
        .checked_mul(4)
        .ok_or_else(|| "ETC1 block count overflows.".to_string())?;
    let block_size = if has_alpha { 16 } else { 8 };
    let expected_size = block_count
        .checked_mul(block_size)
        .ok_or_else(|| "ETC1 payload size overflows.".to_string())?;
    if input.len() != expected_size {
        return Err(format!(
            "ETC1 tiled payload must be {expected_size} bytes, received {}.",
            input.len()
        ));
    }

    let mut output = vec![0; pixel_count * 4];
    let mut offset = 0;
    for tile_y in (0..storage_height).step_by(8) {
        for tile_x in (0..storage_width).step_by(8) {
            for block_y in (0..8).step_by(4) {
                for block_x in (0..8).step_by(4) {
                    let alpha = if has_alpha {
                        let bytes = &input[offset..offset + 8];
                        offset += 8;
                        bytes
                    } else {
                        &[]
                    };
                    let rgba = decode_block(&input[offset..offset + 8], alpha)?;
                    offset += 8;
                    for y in 0..4 {
                        for x in 0..4 {
                            let out_x = tile_x + block_x + x;
                            let out_y = tile_y + block_y + y;
                            if out_x >= width || out_y >= height {
                                continue;
                            }
                            let source = (y * 4 + x) * 4;
                            let target = (out_y * width + out_x) * 4;
                            output[target..target + 4].copy_from_slice(&rgba[source..source + 4]);
                        }
                    }
                }
            }
        }
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::{decode_block, decode_texture};

    #[test]
    fn decodes_etc1_and_etc1a4_zero_blocks() {
        let etc1 = decode_block(&[0; 8], &[]).unwrap();
        assert_eq!(&etc1[..4], &[2, 2, 2, 255]);
        let etc1a4 = decode_block(&[0; 8], &[0; 8]).unwrap();
        assert_eq!(&etc1a4[..4], &[2, 2, 2, 0]);
        assert_eq!(etc1a4.len(), 64);
    }

    #[test]
    fn decodes_red_and_blue_etc1_endpoints_in_rgba_order() {
        let mut color = [0; 8];
        color[4..].copy_from_slice(&0x00f0_000fu32.to_be_bytes());
        let decoded = decode_block(&color, &[]).unwrap();
        assert_eq!(&decoded[..4], &[255, 2, 2, 255]);
        assert_eq!(&decoded[8..12], &[2, 2, 255, 255]);
    }

    #[test]
    fn rejects_malformed_block_sizes_and_differential_endpoints() {
        assert!(decode_block(&[0; 7], &[]).is_err());
        assert!(decode_block(&[0; 8], &[0; 7]).is_err());
        let mut invalid = [0; 8];
        invalid[4] = 0x02;
        invalid[7] = 0x04;
        assert!(decode_block(&invalid, &[]).is_err());
    }

    #[test]
    fn decodes_tiled_etc1_and_etc1a4_textures() {
        let etc1 = decode_texture(&[0; 32], 8, 8, 8, 8, false).unwrap();
        assert_eq!(&etc1[..4], &[2, 2, 2, 255]);
        assert_eq!(etc1.len(), 8 * 8 * 4);
        let etc1a4 = decode_texture(&[0; 64], 4, 4, 8, 8, true).unwrap();
        assert_eq!(&etc1a4[..4], &[2, 2, 2, 0]);
        assert_eq!(etc1a4.len(), 4 * 4 * 4);
    }

    #[test]
    fn rejects_etc1_textures_with_wrong_tiling_or_payload_size() {
        assert!(decode_texture(&[0; 32], 8, 8, 4, 8, false).is_err());
        assert!(decode_texture(&[0; 31], 8, 8, 8, 8, false).is_err());
    }
}
