const SAMPLES_PER_FRAME: usize = 14;
const BYTES_PER_FRAME: usize = 8;
const COEFFICIENTS: usize = 8;

#[derive(Clone, Debug)]
struct FrameStats {
    r00: f64,
    r11: f64,
    r12: f64,
    r22: f64,
    b1: f64,
    b2: f64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EncodedDspAdpcm {
    pub data: Vec<u8>,
    pub coefficients: [i16; COEFFICIENTS * 2],
    pub predictor_scale: u8,
    pub yn1: i16,
    pub yn2: i16,
    pub loop_predictor_scale: u8,
    pub loop_yn1: i16,
    pub loop_yn2: i16,
}

fn solve_two(r11: f64, r12: f64, r22: f64, b1: f64, b2: f64) -> [f64; 2] {
    let determinant = r11 * r22 - r12 * r12;
    if determinant.abs() < 1e-9 * (r11 * r22).max(1.0) {
        return if r11 > 1e-9 {
            [b1 / r11, 0.0]
        } else {
            [0.0, 0.0]
        };
    }
    [
        (b1 * r22 - b2 * r12) / determinant,
        (b2 * r11 - b1 * r12) / determinant,
    ]
}

fn clamp_pair(pair: [f64; 2]) -> [f64; 2] {
    [pair[0].clamp(-15.99, 15.99), pair[1].clamp(-15.99, 15.99)]
}

fn pair_residual(frame: &FrameStats, pair: [f64; 2]) -> f64 {
    frame.r00 - 2.0 * (pair[0] * frame.b1 + pair[1] * frame.b2)
        + pair[0] * pair[0] * frame.r11
        + 2.0 * pair[0] * pair[1] * frame.r12
        + pair[1] * pair[1] * frame.r22
}

fn quantize_coefficient(value: f64) -> i16 {
    (value * 2048.0)
        .round()
        .clamp(i16::MIN as f64, i16::MAX as f64) as i16
}

/// Estimate eight Q11 DSP predictor pairs with frame autocorrelation and
/// deterministic Lloyd clustering, matching the browser encoder's algorithm.
pub fn compute_coefficients(samples: &[i16]) -> [i16; COEFFICIENTS * 2] {
    let mut frames = Vec::new();
    for start in (0..samples.len()).step_by(SAMPLES_PER_FRAME) {
        let mut stats = FrameStats {
            r00: 0.0,
            r11: 0.0,
            r12: 0.0,
            r22: 0.0,
            b1: 0.0,
            b2: 0.0,
        };
        let end = (start + SAMPLES_PER_FRAME).min(samples.len());
        for index in start..end {
            let x = samples[index] as f64;
            let h1 = if index > 0 {
                samples[index - 1] as f64
            } else {
                0.0
            };
            let h2 = if index > 1 {
                samples[index - 2] as f64
            } else {
                0.0
            };
            stats.r00 += x * x;
            stats.r11 += h1 * h1;
            stats.r12 += h1 * h2;
            stats.r22 += h2 * h2;
            stats.b1 += x * h1;
            stats.b2 += x * h2;
        }
        if stats.r00 > 0.0 {
            frames.push(stats);
        }
    }

    let mut centers = if frames.is_empty() {
        vec![[0.0, 0.0]; COEFFICIENTS]
    } else {
        let mut per_frame: Vec<([f64; 2], usize)> = frames
            .iter()
            .enumerate()
            .map(|(index, frame)| {
                (
                    clamp_pair(solve_two(
                        frame.r11, frame.r12, frame.r22, frame.b1, frame.b2,
                    )),
                    index,
                )
            })
            .collect();
        per_frame.sort_by(|a, b| {
            (a.0[0] * 4.0 + a.0[1])
                .total_cmp(&(b.0[0] * 4.0 + b.0[1]))
                .then(a.1.cmp(&b.1))
        });
        let mut result: Vec<[f64; 2]> = (0..COEFFICIENTS)
            .map(|cluster| {
                let sample = (((cluster as f64 + 0.5) * per_frame.len() as f64)
                    / COEFFICIENTS as f64)
                    .floor() as usize;
                per_frame[sample.min(per_frame.len() - 1)].0
            })
            .collect();
        let totals = frames.iter().fold([0.0; 5], |mut acc, frame| {
            acc[0] += frame.r11;
            acc[1] += frame.r12;
            acc[2] += frame.r22;
            acc[3] += frame.b1;
            acc[4] += frame.b2;
            acc
        });
        result[0] = clamp_pair(solve_two(
            totals[0], totals[1], totals[2], totals[3], totals[4],
        ));

        for _ in 0..12 {
            let mut sums = [[0.0; 6]; COEFFICIENTS];
            for frame in &frames {
                let mut best = 0;
                let mut best_error = f64::INFINITY;
                for (index, center) in result.iter().copied().enumerate() {
                    let error = pair_residual(frame, center);
                    if error < best_error {
                        best_error = error;
                        best = index;
                    }
                }
                let sum = &mut sums[best];
                sum[0] += frame.r11;
                sum[1] += frame.r12;
                sum[2] += frame.r22;
                sum[3] += frame.b1;
                sum[4] += frame.b2;
                sum[5] += 1.0;
            }
            for (index, sum) in sums.iter().enumerate() {
                if sum[5] > 0.0 {
                    result[index] = clamp_pair(solve_two(sum[0], sum[1], sum[2], sum[3], sum[4]));
                }
            }
        }
        result
    };

    let mut coefficients = [0_i16; COEFFICIENTS * 2];
    for (index, center) in centers.drain(..).enumerate() {
        coefficients[index * 2] = quantize_coefficient(center[0]);
        coefficients[index * 2 + 1] = quantize_coefficient(center[1]);
    }
    coefficients
}

fn clamp16(value: i64) -> i16 {
    value.clamp(i16::MIN as i64, i16::MAX as i64) as i16
}

/// Decode a DSP-ADPCM stream using its Q11 coefficient table and initial state.
pub fn decode_dsp_adpcm(
    bytes: &[u8],
    sample_count: usize,
    coefficients: &[i16; COEFFICIENTS * 2],
    mut yn1: i16,
    mut yn2: i16,
) -> Result<Vec<i16>, String> {
    let available_samples = (bytes.len() / BYTES_PER_FRAME) * SAMPLES_PER_FRAME;
    if sample_count > available_samples {
        return Err("DSP-ADPCM data ends before the declared sample count.".into());
    }
    let mut output = Vec::with_capacity(sample_count);
    let frame_count = sample_count.div_ceil(SAMPLES_PER_FRAME);
    for frame in 0..frame_count {
        let offset = frame * BYTES_PER_FRAME;
        if offset + BYTES_PER_FRAME > bytes.len() {
            return Err("DSP-ADPCM data ends before the declared sample count.".into());
        }
        let header = bytes[offset];
        let predictor = ((header >> 4) & 7) as usize;
        let scale = 1_i64 << (header & 0x0f);
        let c1 = coefficients[predictor * 2] as i64;
        let c2 = coefficients[predictor * 2 + 1] as i64;
        let count = (sample_count - output.len()).min(SAMPLES_PER_FRAME);
        for index in 0..count {
            let packed = bytes[offset + 1 + index / 2];
            let mut nibble = if index % 2 == 0 {
                packed >> 4
            } else {
                packed & 0x0f
            } as i8;
            if nibble >= 8 {
                nibble -= 16;
            }
            let residual =
                ((nibble as i64 * scale) << 11) + c1 * yn1 as i64 + c2 * yn2 as i64 + 1024;
            let sample = clamp16(residual >> 11);
            yn2 = yn1;
            yn1 = sample;
            output.push(sample);
        }
    }
    Ok(output)
}

fn encode_frame(
    samples: &[i16],
    coefficients: &[i16; COEFFICIENTS * 2],
    hist1: i16,
    hist2: i16,
) -> (u8, [i8; SAMPLES_PER_FRAME], i16, i16) {
    let mut best: Option<(i64, usize, u8, [i8; SAMPLES_PER_FRAME], i16, i16)> = None;
    for predictor in 0..COEFFICIENTS {
        let c1 = coefficients[predictor * 2] as f64;
        let c2 = coefficients[predictor * 2 + 1] as f64;
        let mut h1 = hist1 as f64;
        let mut h2 = hist2 as f64;
        let peak = samples.iter().fold(0.0_f64, |peak, sample| {
            let distance = *sample as f64 - (c1 * h1 + c2 * h2) / 2048.0;
            h2 = h1;
            h1 = *sample as f64;
            peak.max(distance.abs())
        });
        let mut first_scale = 0_u8;
        while first_scale < 12 && peak > 7.0 * (1_u32 << first_scale) as f64 {
            first_scale += 1;
        }
        let start_scale = first_scale.saturating_sub(1);
        let end_scale = (first_scale + 1).min(12);
        for scale in start_scale..=end_scale {
            let factor = 1_i64 << scale;
            let mut h1 = hist1 as i64;
            let mut h2 = hist2 as i64;
            let mut error = 0_i64;
            let mut nibbles = [0_i8; SAMPLES_PER_FRAME];
            for (index, sample) in samples.iter().copied().enumerate() {
                let x = sample as i64;
                let predicted = c1 as i64 * h1 + c2 as i64 * h2;
                let mut nibble =
                    ((x * 2048 - predicted - 1024) as f64 / (2048 * factor) as f64).round() as i64;
                nibble = nibble.clamp(-8, 7);
                let decode =
                    |value: i64| clamp16(((value * factor * 2048 + 1024 + predicted) >> 11) as i64);
                let mut decoded = decode(nibble);
                for candidate in [nibble - 1, nibble + 1] {
                    if !(-8..=7).contains(&candidate) {
                        continue;
                    }
                    let alternative = decode(candidate);
                    if (alternative as i32 - sample as i32).abs()
                        < (decoded as i32 - sample as i32).abs()
                    {
                        nibble = candidate;
                        decoded = alternative;
                    }
                }
                nibbles[index] = nibble as i8;
                let difference = decoded as i64 - x;
                error += difference * difference;
                h2 = h1;
                h1 = decoded as i64;
            }
            let result = (error, predictor, scale, nibbles, h1 as i16, h2 as i16);
            if best.as_ref().is_none_or(|current| result.0 < current.0) {
                best = Some(result);
            }
        }
    }
    let (_, predictor, scale, nibbles, h1, h2) =
        best.unwrap_or((0, 0, 0, [0; SAMPLES_PER_FRAME], hist1, hist2));
    (((predictor as u8) << 4) | scale, nibbles, h1, h2)
}

/// Encode one channel of PCM16 into Nintendo 4-bit DSP-ADPCM.
pub fn encode_dsp_adpcm(samples: &[i16], loop_start: usize) -> EncodedDspAdpcm {
    let coefficients = compute_coefficients(samples);
    let mut data = vec![0_u8; samples.len().div_ceil(SAMPLES_PER_FRAME) * BYTES_PER_FRAME];
    let mut hist1 = 0_i16;
    let mut hist2 = 0_i16;
    let mut loop_state = (0_u8, 0_i16, 0_i16);

    for (frame, start) in (0..samples.len()).step_by(SAMPLES_PER_FRAME).enumerate() {
        let end = (start + SAMPLES_PER_FRAME).min(samples.len());
        let before = (hist1, hist2);
        let (header, nibbles, next1, next2) =
            encode_frame(&samples[start..end], &coefficients, hist1, hist2);
        let offset = frame * BYTES_PER_FRAME;
        data[offset] = header;
        for index in (0..SAMPLES_PER_FRAME).step_by(2) {
            data[offset + 1 + index / 2] =
                ((nibbles[index] as u8 & 0x0f) << 4) | (nibbles[index + 1] as u8 & 0x0f);
        }
        hist1 = next1;
        hist2 = next2;
        if loop_start >= start && loop_start < end {
            loop_state = (header, before.0, before.1);
            if loop_start != start {
                if let Ok(decoded) = decode_dsp_adpcm(
                    &data[..offset + BYTES_PER_FRAME],
                    loop_start,
                    &coefficients,
                    0,
                    0,
                ) {
                    loop_state.1 = decoded.get(loop_start - 1).copied().unwrap_or(0);
                    loop_state.2 = decoded
                        .get(loop_start.wrapping_sub(2))
                        .copied()
                        .unwrap_or(0);
                }
            }
        }
    }

    EncodedDspAdpcm {
        predictor_scale: data.first().copied().unwrap_or(0),
        data,
        coefficients,
        yn1: 0,
        yn2: 0,
        loop_predictor_scale: loop_state.0,
        loop_yn1: loop_state.1,
        loop_yn2: loop_state.2,
    }
}

#[cfg(test)]
mod tests {
    use super::{decode_dsp_adpcm, encode_dsp_adpcm};

    fn sine(count: usize, sample_rate: f64, hz: f64) -> Vec<i16> {
        (0..count)
            .map(|index| {
                (12000.0 * (2.0 * std::f64::consts::PI * hz * index as f64 / sample_rate).sin())
                    .round() as i16
            })
            .collect()
    }

    fn snr_db(source: &[i16], decoded: &[i16]) -> f64 {
        let (signal, noise) =
            source
                .iter()
                .zip(decoded)
                .fold((0.0, 0.0), |(signal, noise), (a, b)| {
                    (
                        signal + (*a as f64).powi(2),
                        noise + (*a as f64 - *b as f64).powi(2),
                    )
                });
        10.0 * (signal / noise.max(1e-12)).log10()
    }

    #[test]
    fn encodes_and_decodes_a_non_silent_high_quality_signal() {
        let input = sine(48_000, 48_000.0, 440.0);
        let encoded = encode_dsp_adpcm(&input, 14_336);
        let decoded =
            decode_dsp_adpcm(&encoded.data, input.len(), &encoded.coefficients, 0, 0).unwrap();
        assert_eq!(encoded.data.len(), input.len().div_ceil(14) * 8);
        assert!(
            snr_db(&input, &decoded) > 25.0,
            "SNR was {} dB",
            snr_db(&input, &decoded)
        );
        assert_eq!(encoded.loop_yn1, decoded[14_335]);
        assert_eq!(encoded.loop_yn2, decoded[14_334]);
    }

    #[test]
    fn empty_and_silent_input_have_deterministic_headers() {
        let empty = encode_dsp_adpcm(&[], 0);
        assert!(empty.data.is_empty());
        assert_eq!(empty.coefficients, [0; 16]);
        let silent = encode_dsp_adpcm(&[0; 29], 14);
        assert_eq!(silent.data.len(), 24);
        assert!(silent.data.iter().all(|byte| *byte == 0));
    }
}
