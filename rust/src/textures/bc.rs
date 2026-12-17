use super::bc1::encode_rgba8_opaque;

const MAX_PIXELS: usize = 16 * 1024 * 1024;

fn validate_rgba(width: u32, height: u32, rgba: &[u8]) -> Result<(usize, usize), String> {
    if width == 0 || height == 0 || width > 16_384 || height > 16_384 {
        return Err(
            "Block-compressed texture dimensions are zero or exceed the safe limit.".into(),
        );
    }
    let width = width as usize;
    let height = height as usize;
    let expected = width
        .checked_mul(height)
        .filter(|&count| count <= MAX_PIXELS)
        .and_then(|count| count.checked_mul(4))
        .ok_or("Texture exceeds the 16-million-pixel safety limit")?;
    if rgba.len() != expected {
        return Err(format!(
            "Expected {expected} RGBA bytes, received {}.",
            rgba.len()
        ));
    }
    Ok((width, height))
}

fn encode_channel(width: usize, height: usize, rgba: &[u8], channel: usize) -> Vec<u8> {
    let blocks_wide = width.div_ceil(4);
    let blocks_high = height.div_ceil(4);
    let mut output = vec![0; blocks_wide * blocks_high * 8];
    for block_y in 0..blocks_high {
        for block_x in 0..blocks_wide {
            let mut values = [0u8; 16];
            for y in 0..4 {
                for x in 0..4 {
                    let source_x = (block_x * 4 + x).min(width - 1);
                    let source_y = (block_y * 4 + y).min(height - 1);
                    values[y * 4 + x] = rgba[(source_y * width + source_x) * 4 + channel];
                }
            }
            let minimum = *values.iter().min().unwrap_or(&0);
            let maximum = *values.iter().max().unwrap_or(&0);
            // Keep the eight-interpolant mode for a consistent unsigned encoder.
            let endpoint_a = if maximum == minimum {
                maximum.max(1)
            } else {
                maximum
            };
            let endpoint_b = if maximum == minimum {
                endpoint_a.saturating_sub(1)
            } else {
                minimum
            };
            let mut palette = [0u8; 8];
            palette[0] = endpoint_a;
            palette[1] = endpoint_b;
            for index in 1..=6 {
                palette[index + 1] = (((7 - index) as u16 * u16::from(endpoint_a)
                    + index as u16 * u16::from(endpoint_b))
                    / 7) as u8;
            }
            let mut indices = 0u64;
            for (index, &value) in values.iter().enumerate() {
                let selected = (0..8)
                    .min_by_key(|&palette_index| {
                        let difference = i32::from(value) - i32::from(palette[palette_index]);
                        difference * difference
                    })
                    .unwrap_or(0);
                indices |= (selected as u64) << (index * 3);
            }
            let offset = (block_y * blocks_wide + block_x) * 8;
            output[offset] = endpoint_a;
            output[offset + 1] = endpoint_b;
            output[offset + 2..offset + 8].copy_from_slice(&indices.to_le_bytes()[..6]);
        }
    }
    output
}

fn encode_alpha4(width: usize, height: usize, rgba: &[u8]) -> Vec<u8> {
    let blocks_wide = width.div_ceil(4);
    let blocks_high = height.div_ceil(4);
    let mut output = vec![0; blocks_wide * blocks_high * 8];
    for block_y in 0..blocks_high {
        for block_x in 0..blocks_wide {
            let mut packed = 0u64;
            for y in 0..4 {
                for x in 0..4 {
                    let source_x = (block_x * 4 + x).min(width - 1);
                    let source_y = (block_y * 4 + y).min(height - 1);
                    let alpha = rgba[(source_y * width + source_x) * 4 + 3];
                    let nibble = (u64::from(alpha) * 15 + 127) / 255;
                    packed |= nibble << ((y * 4 + x) * 4);
                }
            }
            let offset = (block_y * blocks_wide + block_x) * 8;
            output[offset..offset + 8].copy_from_slice(&packed.to_le_bytes());
        }
    }
    output
}

pub fn encode_bc2(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let (width, height) = validate_rgba(width, height, rgba)?;
    let alpha = encode_alpha4(width, height, rgba);
    let color = encode_rgba8_opaque(width as u32, height as u32, rgba)?;
    let mut output = vec![0; alpha.len() + color.len()];
    let blocks = alpha.len() / 8;
    for index in 0..blocks {
        output[index * 16..index * 16 + 8].copy_from_slice(&alpha[index * 8..index * 8 + 8]);
        output[index * 16 + 8..index * 16 + 16].copy_from_slice(&color[index * 8..index * 8 + 8]);
    }
    Ok(output)
}

pub fn encode_bc3(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let (width, height) = validate_rgba(width, height, rgba)?;
    let alpha = encode_channel(width, height, rgba, 3);
    let color = encode_rgba8_opaque(width as u32, height as u32, rgba)?;
    let mut output = vec![0; alpha.len() + color.len()];
    let blocks = alpha.len() / 8;
    for index in 0..blocks {
        output[index * 16..index * 16 + 8].copy_from_slice(&alpha[index * 8..index * 8 + 8]);
        output[index * 16 + 8..index * 16 + 16].copy_from_slice(&color[index * 8..index * 8 + 8]);
    }
    Ok(output)
}

pub fn encode_bc4(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let (width, height) = validate_rgba(width, height, rgba)?;
    Ok(encode_channel(width, height, rgba, 0))
}

pub fn encode_bc5(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let (width, height) = validate_rgba(width, height, rgba)?;
    let red = encode_channel(width, height, rgba, 0);
    let green = encode_channel(width, height, rgba, 1);
    let blocks = red.len() / 8;
    let mut output = vec![0; blocks * 16];
    for index in 0..blocks {
        output[index * 16..index * 16 + 8].copy_from_slice(&red[index * 8..index * 8 + 8]);
        output[index * 16 + 8..index * 16 + 16].copy_from_slice(&green[index * 8..index * 8 + 8]);
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::{encode_bc2, encode_bc3, encode_bc4, encode_bc5};

    #[test]
    fn bc3_bc4_and_bc5_emit_expected_blocks_for_odd_dimensions() {
        let mut rgba = Vec::new();
        for pixel in 0..15u8 {
            rgba.extend_from_slice(&[pixel * 7, 180 - pixel * 3, 60, pixel * 17]);
        }
        assert_eq!(encode_bc2(5, 3, &rgba).unwrap().len(), 32);
        assert_eq!(encode_bc3(5, 3, &rgba).unwrap().len(), 32);
        assert_eq!(encode_bc4(5, 3, &rgba).unwrap().len(), 16);
        assert_eq!(encode_bc5(5, 3, &rgba).unwrap().len(), 32);
        assert!(encode_bc3(5, 3, &rgba[..20]).is_err());
    }

    #[test]
    fn bc2_and_bc3_color_blocks_stay_four_color_when_alpha_is_transparent() {
        let mut rgba = Vec::new();
        for pixel in 0..16 {
            let alpha = if pixel < 8 { 0 } else { 255 };
            rgba.extend_from_slice(&[20, 120, 240, alpha]);
        }
        let bc2 = encode_bc2(4, 4, &rgba).unwrap();
        let bc3 = encode_bc3(4, 4, &rgba).unwrap();
        for encoded in [bc2, bc3] {
            let endpoint_a = u16::from_le_bytes([encoded[8], encoded[9]]);
            let endpoint_b = u16::from_le_bytes([encoded[10], encoded[11]]);
            assert!(
                endpoint_a > endpoint_b,
                "BC2/BC3 color block must use four-color mode"
            );
        }
    }
}
