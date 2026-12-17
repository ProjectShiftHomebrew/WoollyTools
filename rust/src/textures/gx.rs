const MAX_PIXELS: usize = 32 * 1024 * 1024;

#[derive(Clone, Copy)]
struct Layout {
    tile_width: usize,
    tile_height: usize,
    bytes_per_tile: usize,
}

fn layout(format: u8) -> Result<Layout, String> {
    let (tile_width, tile_height, bytes_per_tile) = match format {
        0 | 8 => (8, 8, 32),          // I4 / C4
        1 | 2 | 9 => (8, 4, 32),      // I8 / IA4 / C8
        3 | 4 | 5 | 10 => (4, 4, 32), // IA8 / RGB565 / RGB5A3 / C14X2
        6 => (4, 4, 64),              // RGBA8
        14 => (8, 8, 32),             // CMPR
        _ => {
            return Err(format!(
                "Unsupported GameCube/Wii GX texture format {format}; keep the texture raw."
            ))
        }
    };
    Ok(Layout {
        tile_width,
        tile_height,
        bytes_per_tile,
    })
}

fn expand4(value: u8) -> u8 {
    value * 17
}

fn expand5(value: u16) -> u8 {
    let value = value & 31;
    ((value << 3) | (value >> 2)) as u8
}

fn expand6(value: u16) -> u8 {
    let value = value & 63;
    ((value << 2) | (value >> 4)) as u8
}

fn decode_rgb565(value: u16) -> [u8; 3] {
    [expand5(value >> 11), expand6(value >> 5), expand5(value)]
}

fn write_pixel(output: &mut [u8], width: usize, height: usize, x: usize, y: usize, rgba: [u8; 4]) {
    if x >= width || y >= height {
        return;
    }
    let offset = (y * width + x) * 4;
    output[offset..offset + 4].copy_from_slice(&rgba);
}

fn decode_cmpr_block(
    input: &[u8],
    output: &mut [u8],
    width: usize,
    height: usize,
    x0: usize,
    y0: usize,
) {
    let color0 = u16::from_be_bytes([input[0], input[1]]);
    let color1 = u16::from_be_bytes([input[2], input[3]]);
    let first = decode_rgb565(color0);
    let second = decode_rgb565(color1);
    let mut palette = [[0u8; 4]; 4];
    palette[0] = [first[0], first[1], first[2], 255];
    palette[1] = [second[0], second[1], second[2], 255];

    if color0 > color1 {
        for channel in 0..3 {
            palette[2][channel] = ((2 * first[channel] as u16 + second[channel] as u16) / 3) as u8;
            palette[3][channel] = ((first[channel] as u16 + 2 * second[channel] as u16) / 3) as u8;
        }
        palette[2][3] = 255;
        palette[3][3] = 255;
    } else {
        for channel in 0..3 {
            palette[2][channel] = ((first[channel] as u16 + second[channel] as u16) / 2) as u8;
        }
        palette[2][3] = 255;
        palette[3] = [0, 0, 0, 0];
    }

    for y in 0..4 {
        let selectors = input[4 + y];
        for x in 0..4 {
            let selector = ((selectors >> (6 - x * 2)) & 3) as usize;
            write_pixel(output, width, height, x0 + x, y0 + y, palette[selector]);
        }
    }
}

/// Decode a tiled, classic GameCube/Wii GX texture into cropped top-to-bottom RGBA8.
///
/// `format` uses GX texture format ids: I4=0, I8=1, IA4=2, IA8=3,
/// RGB565=4, RGB5A3=5, RGBA8=6, C4=8, C8=9, C14X2=10, CMPR=14.
/// Indexed formats are intentionally rejected because their palettes are external.
pub fn decode_texture(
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
    if matches!(format, 8 | 9 | 10) {
        return Err(format!(
            "GameCube/Wii GX indexed format {format} requires an external palette; keep the texture raw."
        ));
    }
    let layout = layout(format)?;
    let pixel_count = width
        .checked_mul(height)
        .filter(|count| *count > 0 && *count <= MAX_PIXELS)
        .ok_or_else(|| {
            "GameCube/Wii GX texture dimensions exceed the decoder limit.".to_string()
        })?;

    if storage_width < width
        || storage_height < height
        || storage_width % layout.tile_width != 0
        || storage_height % layout.tile_height != 0
    {
        return Err(format!(
            "GameCube/Wii GX storage dimensions must be padded to {}x{} tiles.",
            layout.tile_width, layout.tile_height
        ));
    }

    let tile_count = (storage_width / layout.tile_width)
        .checked_mul(storage_height / layout.tile_height)
        .ok_or_else(|| "GameCube/Wii GX tiled dimensions overflow.".to_string())?;
    let expected_bytes = tile_count
        .checked_mul(layout.bytes_per_tile)
        .ok_or_else(|| "GameCube/Wii GX payload size overflows.".to_string())?;
    if input.len() < expected_bytes {
        return Err(format!(
            "GameCube/Wii GX payload must be at least {expected_bytes} bytes, received {}.",
            input.len()
        ));
    }

    let mut output = vec![0; pixel_count * 4];
    let mut tile_offset = 0usize;
    for tile_y in (0..storage_height).step_by(layout.tile_height) {
        for tile_x in (0..storage_width).step_by(layout.tile_width) {
            match format {
                0 => {
                    for pixel in 0..64 {
                        let byte = input[tile_offset + pixel / 2];
                        let intensity = expand4(if pixel & 1 == 0 { byte >> 4 } else { byte & 15 });
                        write_pixel(
                            &mut output,
                            width,
                            height,
                            tile_x + pixel % 8,
                            tile_y + pixel / 8,
                            [intensity, intensity, intensity, 255],
                        );
                    }
                }
                1 => {
                    for pixel in 0..32 {
                        let intensity = input[tile_offset + pixel];
                        write_pixel(
                            &mut output,
                            width,
                            height,
                            tile_x + pixel % 8,
                            tile_y + pixel / 8,
                            [intensity, intensity, intensity, 255],
                        );
                    }
                }
                2 => {
                    for pixel in 0..32 {
                        let value = input[tile_offset + pixel];
                        let alpha = expand4(value >> 4);
                        let intensity = expand4(value & 15);
                        write_pixel(
                            &mut output,
                            width,
                            height,
                            tile_x + pixel % 8,
                            tile_y + pixel / 8,
                            [intensity, intensity, intensity, alpha],
                        );
                    }
                }
                3 | 4 | 5 => {
                    for pixel in 0..16 {
                        let offset = tile_offset + pixel * 2;
                        let first = input[offset];
                        let second = input[offset + 1];
                        let rgba = match format {
                            3 => [second, second, second, first],
                            4 => {
                                let rgb = decode_rgb565(u16::from_be_bytes([first, second]));
                                [rgb[0], rgb[1], rgb[2], 255]
                            }
                            5 => {
                                let value = u16::from_be_bytes([first, second]);
                                if value & 0x8000 != 0 {
                                    [
                                        expand5(value >> 10),
                                        expand5(value >> 5),
                                        expand5(value),
                                        255,
                                    ]
                                } else {
                                    [
                                        expand4(((value >> 8) & 15) as u8),
                                        expand4(((value >> 4) & 15) as u8),
                                        expand4((value & 15) as u8),
                                        (((value >> 12) & 7) * 255 / 7) as u8,
                                    ]
                                }
                            }
                            _ => unreachable!(),
                        };
                        write_pixel(
                            &mut output,
                            width,
                            height,
                            tile_x + pixel % 4,
                            tile_y + pixel / 4,
                            rgba,
                        );
                    }
                }
                6 => {
                    for pixel in 0..16 {
                        let ar_offset = tile_offset + pixel * 2;
                        let gb_offset = tile_offset + 32 + pixel * 2;
                        write_pixel(
                            &mut output,
                            width,
                            height,
                            tile_x + pixel % 4,
                            tile_y + pixel / 4,
                            [
                                input[gb_offset],
                                input[gb_offset + 1],
                                input[ar_offset + 1],
                                input[ar_offset],
                            ],
                        );
                    }
                }
                14 => {
                    for block_y in 0..2 {
                        for block_x in 0..2 {
                            let block = tile_offset + (block_y * 2 + block_x) * 8;
                            decode_cmpr_block(
                                &input[block..block + 8],
                                &mut output,
                                width,
                                height,
                                tile_x + block_x * 4,
                                tile_y + block_y * 4,
                            );
                        }
                    }
                }
                _ => unreachable!("format was validated before decoding"),
            }
            tile_offset += layout.bytes_per_tile;
        }
    }

    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::decode_texture;

    #[test]
    fn decodes_i4_nibbles_and_crops_padded_dimensions() {
        let mut payload = [0; 32];
        payload[0] = 0xf1;
        let decoded = decode_texture(&payload, 1, 1, 8, 8, 0).unwrap();
        assert_eq!(decoded, [255, 255, 255, 255]);
        assert_eq!(decode_texture(&payload, 1, 1, 8, 8, 0).unwrap().len(), 4);
    }

    #[test]
    fn preserves_row_and_tile_order_for_i8() {
        let mut payload = [0; 128];
        payload[0] = 0x11;
        payload[8] = 0x22;
        payload[32] = 0x33;
        let decoded = decode_texture(&payload, 9, 5, 16, 8, 1).unwrap();
        assert_eq!(&decoded[..4], &[0x11, 0x11, 0x11, 255]);
        assert_eq!(&decoded[(9 * 4)..(9 * 4 + 4)], &[0x22, 0x22, 0x22, 255]);
        assert_eq!(&decoded[(8 * 4)..(8 * 4 + 4)], &[0x33, 0x33, 0x33, 255]);
        assert_eq!(decoded.len(), 9 * 5 * 4);
    }

    #[test]
    fn decodes_ia4_ia8_rgb565_rgb5a3_and_rgba8_channels() {
        let mut ia4 = [0; 32];
        ia4[0] = 0xf3;
        assert_eq!(
            &decode_texture(&ia4, 1, 1, 8, 4, 2).unwrap()[..4],
            &[51, 51, 51, 255]
        );

        let mut ia8 = [0; 32];
        ia8[..2].copy_from_slice(&[0x40, 0x7a]);
        assert_eq!(
            &decode_texture(&ia8, 1, 1, 4, 4, 3).unwrap()[..4],
            &[0x7a, 0x7a, 0x7a, 0x40]
        );

        let mut rgb565 = [0; 32];
        rgb565[..2].copy_from_slice(&[0xf8, 0x00]);
        assert_eq!(
            &decode_texture(&rgb565, 1, 1, 4, 4, 4).unwrap()[..4],
            &[255, 0, 0, 255]
        );

        let mut rgb5a3 = [0; 32];
        rgb5a3[..2].copy_from_slice(&[0xff, 0xff]);
        assert_eq!(
            &decode_texture(&rgb5a3, 1, 1, 4, 4, 5).unwrap()[..4],
            &[255, 255, 255, 255]
        );

        let mut rgba8 = [0; 64];
        rgba8[..2].copy_from_slice(&[40, 10]);
        rgba8[32..34].copy_from_slice(&[20, 30]);
        assert_eq!(
            &decode_texture(&rgba8, 1, 1, 4, 4, 6).unwrap()[..4],
            &[20, 30, 10, 40]
        );
    }

    #[test]
    fn decodes_cmpr_four_color_and_transparent_blocks() {
        let mut payload = [0; 32];
        // Big-endian RGB565 endpoints; selector 0 picks endpoint 0.
        payload[..8].copy_from_slice(&[0xf8, 0x00, 0x00, 0x1f, 0, 0, 0, 0]);
        let decoded = decode_texture(&payload, 1, 1, 8, 8, 14).unwrap();
        assert_eq!(&decoded[..4], &[255, 0, 0, 255]);

        // Endpoint 0 <= endpoint 1 enables the transparent selector 3.
        payload[..8].copy_from_slice(&[0x00, 0x1f, 0xf8, 0x00, 0xff, 0, 0, 0]);
        let transparent = decode_texture(&payload, 1, 1, 8, 8, 14).unwrap();
        assert_eq!(&transparent[..4], &[0, 0, 0, 0]);
    }

    #[test]
    fn rejects_short_payloads_bad_storage_and_formats_without_palettes() {
        assert!(decode_texture(&[0; 31], 8, 8, 8, 8, 0).is_err());
        assert!(decode_texture(&[0; 32], 8, 8, 4, 8, 0).is_err());
        assert!(decode_texture(&[0; 32], 8, 8, 8, 8, 7)
            .unwrap_err()
            .contains("keep the texture raw"));
        assert!(decode_texture(&[0; 32], 8, 8, 8, 8, 8)
            .unwrap_err()
            .contains("external palette"));
    }
}
