const MAX_OUTPUT_BYTES: usize = 128 * 1024 * 1024;

fn round_up(value: usize, multiple: usize) -> Result<usize, String> {
    if multiple == 0 {
        return Err("Tegra surface alignment cannot be zero.".into());
    }
    value
        .checked_add(multiple - 1)
        .map(|rounded| rounded / multiple * multiple)
        .ok_or_else(|| "Tegra surface dimensions overflow.".to_string())
}

/// Convert one Tegra X1 BNTX mip from linear or block-linear GOB layout.
pub fn deswizzle_mip(
    input: &[u8],
    width: u32,
    height: u32,
    bytes_per_block: u32,
    tile_mode: u32,
    block_height_log2: u32,
    is_orin: bool,
) -> Result<Vec<u8>, String> {
    let width = width as usize;
    let height = height as usize;
    let bytes_per_block = bytes_per_block as usize;
    if width == 0 || height == 0 || bytes_per_block == 0 || block_height_log2 > 5 {
        return Err("Tegra mip dimensions, block size, or block height are invalid.".into());
    }
    if tile_mode > 1 {
        return Err(format!(
            "Tegra tile mode {tile_mode} is not supported by this decoder."
        ));
    }
    let output_size = width
        .checked_mul(height)
        .and_then(|pixels| pixels.checked_mul(bytes_per_block))
        .filter(|size| *size <= MAX_OUTPUT_BYTES)
        .ok_or_else(|| "Tegra mip exceeds the browser output limit.".to_string())?;
    let block_height = 1usize << block_height_log2;
    let pitch = round_up(
        width
            .checked_mul(bytes_per_block)
            .ok_or_else(|| "Tegra mip pitch overflows.".to_string())?,
        if tile_mode == 1 { 32 } else { 64 },
    )?;
    let surface_height = if tile_mode == 1 {
        height
    } else {
        round_up(height, block_height * 8)?
    };
    let surface_size = pitch
        .checked_mul(surface_height)
        .ok_or_else(|| "Tegra mip surface size overflows.".to_string())?;
    if surface_size > input.len() {
        return Err("Tegra mip surface exceeds the stored image data.".into());
    }
    let width_in_gobs = width
        .checked_mul(bytes_per_block)
        .map(|row_bytes| row_bytes.div_ceil(64))
        .ok_or_else(|| "Tegra GOB row count overflows.".to_string())?;
    let mut output = vec![0; output_size];
    for y in 0..height {
        for x in 0..width {
            let source = if tile_mode == 1 {
                y * pitch + x * bytes_per_block
            } else {
                let x_bytes = x * bytes_per_block;
                let gob = (y / (8 * block_height)) * 512 * block_height * width_in_gobs
                    + (x_bytes / 64) * 512 * block_height
                    + ((y % (8 * block_height)) / 8) * 512;
                let gob_offset = (x_bytes % 64) / 32 * 256
                    + if is_orin {
                        (y % 8) / 4 * 128 + (x_bytes % 32) / 16 * 64
                    } else {
                        (y % 8) / 2 * 64 + (x_bytes % 32) / 16 * 32
                    }
                    + if is_orin { y % 4 * 16 } else { y % 2 * 16 }
                    + x_bytes % 16;
                gob + gob_offset
            };
            if source + bytes_per_block > surface_size || source + bytes_per_block > input.len() {
                continue;
            }
            let destination = (y * width + x) * bytes_per_block;
            output[destination..destination + bytes_per_block]
                .copy_from_slice(&input[source..source + bytes_per_block]);
        }
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::deswizzle_mip;

    #[test]
    fn copies_linear_mips_using_aligned_row_pitch() {
        let mut input = vec![0; 64];
        input[..8].copy_from_slice(&[1, 2, 3, 4, 5, 6, 7, 8]);
        input[32..40].copy_from_slice(&[9, 10, 11, 12, 13, 14, 15, 16]);
        let output = deswizzle_mip(&input, 2, 2, 4, 1, 0, false).unwrap();
        assert_eq!(
            output,
            [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
        );
    }

    #[test]
    fn reads_gob_addresses_for_block_linear_mips() {
        let mut input = vec![0; 512];
        for y in 0..4 {
            for x in 0..4 {
                let source = (y / 2) * 64 + (y % 2) * 16 + x * 4;
                input[source..source + 4].fill((y * 4 + x + 1) as u8);
            }
        }
        let output = deswizzle_mip(&input, 4, 4, 4, 0, 0, false).unwrap();
        for pixel in 0..16 {
            assert_eq!(&output[pixel * 4..pixel * 4 + 4], &[pixel as u8 + 1; 4]);
        }
    }

    #[test]
    fn rejects_unsafe_dimensions_and_short_gob_surfaces() {
        assert!(deswizzle_mip(&[0; 8], 8, 8, 4, 0, 0, false).is_err());
        assert!(deswizzle_mip(&[], 1, 1, 0, 1, 0, false).is_err());
        assert!(deswizzle_mip(&[], 1, 1, 4, 1, 6, false).is_err());
        assert!(deswizzle_mip(&[0; 512], 4, 4, 4, 2, 0, false)
            .unwrap_err()
            .contains("tile mode 2"));
    }

    #[test]
    fn decodes_orin_gob_byte_order_separately_from_tegra_x1() {
        let mut input = vec![0; 512];
        for y in 0..4 {
            for x in 0..4 {
                let x_bytes = x * 4;
                let source = (y / 4) * 512
                    + (x_bytes / 64) * 512
                    + (y % 4) * 16
                    + (x_bytes % 16);
                input[source..source + 4].fill((y * 4 + x + 1) as u8);
            }
        }
        let output = deswizzle_mip(&input, 4, 4, 4, 0, 0, true).unwrap();
        for pixel in 0..16 {
            assert_eq!(&output[pixel * 4..pixel * 4 + 4], &[pixel as u8 + 1; 4]);
        }
    }
}
