const MAX_PIXELS: usize = 16 * 1024 * 1024;

fn pack_565(color: [u8; 4]) -> u16 {
    ((u16::from(color[0]) >> 3) << 11)
        | ((u16::from(color[1]) >> 2) << 5)
        | (u16::from(color[2]) >> 3)
}

fn unpack_565(value: u16) -> [u8; 4] {
    let red = ((value >> 11) & 31) as u8;
    let green = ((value >> 5) & 63) as u8;
    let blue = (value & 31) as u8;
    [
        (red << 3) | (red >> 2),
        (green << 2) | (green >> 4),
        (blue << 3) | (blue >> 2),
        255,
    ]
}

fn palette(endpoint_a: u16, endpoint_b: u16) -> [[u8; 4]; 4] {
    let a = unpack_565(endpoint_a);
    let b = unpack_565(endpoint_b);
    let mut colors = [[0; 4]; 4];
    colors[0] = a;
    colors[1] = b;
    if endpoint_a <= endpoint_b {
        for channel in 0..3 {
            colors[2][channel] = ((u16::from(a[channel]) + u16::from(b[channel])) / 2) as u8;
        }
        colors[2][3] = 255;
        colors[3] = [0, 0, 0, 0];
    } else {
        for channel in 0..3 {
            colors[2][channel] = ((u16::from(a[channel]) * 2 + u16::from(b[channel])) / 3) as u8;
            colors[3][channel] = ((u16::from(a[channel]) + u16::from(b[channel]) * 2) / 3) as u8;
        }
        colors[2][3] = 255;
        colors[3][3] = 255;
    }
    colors
}

fn color_error(pixel: [u8; 4], color: [u8; 4]) -> u32 {
    (0..3)
        .map(|channel| {
            let difference = i32::from(pixel[channel]) - i32::from(color[channel]);
            (difference * difference) as u32
        })
        .sum()
}

fn read_block(
    pixels: &[u8],
    width: usize,
    height: usize,
    block_x: usize,
    block_y: usize,
) -> [[u8; 4]; 16] {
    let mut block = [[0, 0, 0, 255]; 16];
    for y in 0..4 {
        for x in 0..4 {
            let source_x = (block_x * 4 + x).min(width - 1);
            let source_y = (block_y * 4 + y).min(height - 1);
            let source = (source_y * width + source_x) * 4;
            block[y * 4 + x].copy_from_slice(&pixels[source..source + 4]);
        }
    }
    block
}

fn encode_block(block: &[[u8; 4]; 16], output: &mut [u8], allow_transparency: bool) {
    let transparent = allow_transparency && block.iter().any(|color| color[3] < 128);
    let first_opaque = block
        .iter()
        .copied()
        .find(|color| !transparent || color[3] >= 128)
        .unwrap_or(block[0]);
    let mut minimum = first_opaque;
    let mut maximum = first_opaque;
    let luminance = |color: [u8; 4]| {
        u32::from(color[0]) * 299 + u32::from(color[1]) * 587 + u32::from(color[2]) * 114
    };
    for &color in block.iter().filter(|color| !transparent || color[3] >= 128) {
        if luminance(color) < luminance(minimum) {
            minimum = color;
        }
        if luminance(color) > luminance(maximum) {
            maximum = color;
        }
    }

    let (mut endpoint_a, mut endpoint_b) = if transparent {
        (pack_565(minimum), pack_565(maximum))
    } else {
        (pack_565(maximum), pack_565(minimum))
    };
    if transparent && endpoint_a > endpoint_b {
        std::mem::swap(&mut endpoint_a, &mut endpoint_b);
    } else if !transparent && endpoint_a <= endpoint_b {
        if endpoint_b < u16::MAX {
            endpoint_a = endpoint_b + 1;
        } else {
            endpoint_b = endpoint_a.saturating_sub(1);
        }
    }
    let colors = palette(endpoint_a, endpoint_b);
    let mut indices = 0u32;
    for (index, &pixel) in block.iter().enumerate() {
        let color_count = if transparent { 3 } else { 4 };
        let selected = if transparent && pixel[3] < 128 {
            3
        } else {
            (0..color_count)
                .min_by_key(|&color_index| color_error(pixel, colors[color_index]))
                .unwrap_or(0)
        };
        indices |= (selected as u32) << (index * 2);
    }
    output[..2].copy_from_slice(&endpoint_a.to_le_bytes());
    output[2..4].copy_from_slice(&endpoint_b.to_le_bytes());
    output[4..8].copy_from_slice(&indices.to_le_bytes());
}

fn decode_block(input: &[u8], output: &mut [[u8; 4]; 16]) {
    let endpoint_a = u16::from_le_bytes([input[0], input[1]]);
    let endpoint_b = u16::from_le_bytes([input[2], input[3]]);
    let colors = palette(endpoint_a, endpoint_b);
    let indices = u32::from_le_bytes(input[4..8].try_into().expect("8-byte BC1 block"));
    for (index, pixel) in output.iter_mut().enumerate() {
        *pixel = colors[((indices >> (index * 2)) & 3) as usize];
    }
}

fn dimensions(
    width: u32,
    height: u32,
    input_len: usize,
) -> Result<(usize, usize, usize, usize), String> {
    if width == 0 || height == 0 || width > 16_384 || height > 16_384 {
        return Err("BC1 dimensions are zero or exceed the safe limit.".into());
    }
    let width = width as usize;
    let height = height as usize;
    let pixels = width
        .checked_mul(height)
        .filter(|&size| size <= MAX_PIXELS)
        .ok_or("BC1 texture exceeds the 16-million-pixel safety limit")?;
    let expected = pixels.checked_mul(4).ok_or("RGBA byte count overflow")?;
    if input_len != expected {
        return Err(format!(
            "Expected {expected} RGBA bytes, received {input_len}."
        ));
    }
    let blocks_wide = width.div_ceil(4);
    let blocks_high = height.div_ceil(4);
    Ok((width, height, blocks_wide, blocks_high))
}

fn encode_rgba8_internal(
    width: u32,
    height: u32,
    rgba: &[u8],
    allow_transparency: bool,
) -> Result<Vec<u8>, String> {
    let (width, height, blocks_wide, blocks_high) = dimensions(width, height, rgba.len())?;
    let block_count = blocks_wide
        .checked_mul(blocks_high)
        .ok_or("BC1 block count overflow")?;
    let mut output = vec![0; block_count * 8];
    for block_y in 0..blocks_high {
        for block_x in 0..blocks_wide {
            let block = read_block(rgba, width, height, block_x, block_y);
            let offset = (block_y * blocks_wide + block_x) * 8;
            encode_block(&block, &mut output[offset..offset + 8], allow_transparency);
        }
    }
    Ok(output)
}

pub fn encode_rgba8(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    encode_rgba8_internal(width, height, rgba, true)
}

pub fn encode_rgba8_opaque(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    encode_rgba8_internal(width, height, rgba, false)
}

pub fn decode_rgba8(width: u32, height: u32, blocks: &[u8]) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 || width > 16_384 || height > 16_384 {
        return Err("BC1 dimensions are zero or exceed the safe limit.".into());
    }
    let width = width as usize;
    let height = height as usize;
    let pixel_count = width
        .checked_mul(height)
        .filter(|&size| size <= MAX_PIXELS)
        .ok_or("BC1 texture exceeds the 16-million-pixel safety limit")?;
    let blocks_wide = width.div_ceil(4);
    let blocks_high = height.div_ceil(4);
    let expected = blocks_wide
        .checked_mul(blocks_high)
        .and_then(|count| count.checked_mul(8))
        .ok_or("BC1 block byte count overflow")?;
    if blocks.len() != expected {
        return Err(format!(
            "Expected {expected} BC1 bytes, received {}.",
            blocks.len()
        ));
    }
    let mut output = vec![0; pixel_count * 4];
    let mut block = [[0; 4]; 16];
    for block_y in 0..blocks_high {
        for block_x in 0..blocks_wide {
            let offset = (block_y * blocks_wide + block_x) * 8;
            decode_block(&blocks[offset..offset + 8], &mut block);
            for local_y in 0..4 {
                for local_x in 0..4 {
                    let x = block_x * 4 + local_x;
                    let y = block_y * 4 + local_y;
                    if x < width && y < height {
                        let destination = (y * width + x) * 4;
                        output[destination..destination + 4]
                            .copy_from_slice(&block[local_y * 4 + local_x]);
                    }
                }
            }
        }
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::{decode_rgba8, encode_rgba8};

    #[test]
    fn bc1_round_trips_a_solid_non_square_rgba_texture() {
        let mut rgba = Vec::new();
        for y in 0..3 {
            for x in 0..5 {
                rgba.extend_from_slice(&[220, 70 + y * 10, 35 + x * 5, 255]);
            }
        }
        let blocks = encode_rgba8(5, 3, &rgba).unwrap();
        assert_eq!(blocks.len(), 16);
        let decoded = decode_rgba8(5, 3, &blocks).unwrap();
        let mean_error = rgba
            .chunks_exact(4)
            .zip(decoded.chunks_exact(4))
            .map(|(source, output)| {
                (0..3)
                    .map(|channel| {
                        (i32::from(source[channel]) - i32::from(output[channel])).pow(2) as u64
                    })
                    .sum::<u64>()
            })
            .sum::<u64>() as f64
            / (15 * 3) as f64;
        assert!(mean_error < 120.0, "mean RGB error was {mean_error}");
        assert!(decoded.chunks_exact(4).all(|pixel| pixel[3] == 255));
    }

    #[test]
    fn bc1_refuses_invalid_pixel_and_block_lengths() {
        assert!(encode_rgba8(2, 2, &[0; 15]).is_err());
        assert!(decode_rgba8(4, 4, &[0; 7]).is_err());
        assert!(encode_rgba8(u32::MAX, 1, &[0; 4]).is_err());
    }

    #[test]
    fn bc1_preserves_binary_alpha_without_using_transparent_rgb_as_an_endpoint() {
        let mut rgba = Vec::new();
        for pixel in 0..16 {
            if pixel < 8 {
                rgba.extend_from_slice(&[255, 0, 0, 0]);
            } else {
                rgba.extend_from_slice(&[20, 120, 240, 255]);
            }
        }
        let blocks = encode_rgba8(4, 4, &rgba).unwrap();
        let decoded = decode_rgba8(4, 4, &blocks).unwrap();
        assert!(decoded.chunks_exact(4).take(8).all(|pixel| pixel[3] == 0));
        assert!(decoded.chunks_exact(4).skip(8).all(|pixel| pixel[3] == 255));
        assert!(decoded.chunks_exact(4).skip(8).all(|pixel| {
            (i16::from(pixel[0]) - 20).abs() <= 8
                && (i16::from(pixel[1]) - 120).abs() <= 8
                && (i16::from(pixel[2]) - 240).abs() <= 8
        }));
    }
}
