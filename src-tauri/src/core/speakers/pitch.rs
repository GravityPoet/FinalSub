//! 量说话的音高，用来猜是男声还是女声。

use super::{dot, VoiceGender};
use crate::core::asr::vad::SAMPLE_RATE;

/// 人说话的音高大致在 70–400 Hz 之间
const LOWEST_HZ: usize = 70;
const HIGHEST_HZ: usize = 400;
const WINDOW: usize = SAMPLE_RATE as usize / 40;
const HOP: usize = SAMPLE_RATE as usize / 20;
/// 一句话量这么多格就够了
const MAX_FRAMES: usize = 60;
/// 周期性不到这个程度的是清音、杂音，不算
const VOICED: f32 = 0.8;
/// 至少量到这么多格（约半秒）才敢说像男声还是女声
const ENOUGH_FRAMES: usize = 10;
/// 四场真人会议里，男声最高 142 Hz，女声最低 152 Hz
const MALE_BELOW_HZ: f32 = 150.0;

/// 一小格一小格地量音高；不是元音的格子跳过。
pub(super) fn measure(samples: &[f32]) -> Vec<f32> {
    let shortest = SAMPLE_RATE as usize / HIGHEST_HZ;
    let longest = SAMPLE_RATE as usize / LOWEST_HZ;
    let span = WINDOW + longest;
    if samples.len() < span {
        return Vec::new();
    }
    let loudness = dot(samples, samples) / samples.len() as f32;
    // 话长就把格子摊开，别只量开头
    let hop = HOP.max((samples.len() - span) / MAX_FRAMES);
    samples
        .windows(span)
        .step_by(hop)
        .take(MAX_FRAMES)
        .filter_map(|frame| {
            let head = &frame[..WINDOW];
            let energy = dot(head, head);
            // 太轻的是背景声
            if energy / (WINDOW as f32) < loudness * 0.2 {
                return None;
            }
            let mut shifted = dot(&frame[shortest..][..WINDOW], &frame[shortest..][..WINDOW]);
            let mut likeness = Vec::with_capacity(longest - shortest + 1);
            for lag in shortest..=longest {
                likeness.push(2.0 * dot(head, &frame[lag..][..WINDOW]) / (energy + shifted));
                if lag < longest {
                    shifted += frame[lag + WINDOW].powi(2) - frame[lag].powi(2);
                }
            }
            let strongest = likeness.iter().copied().fold(0.0, f32::max);
            if strongest < VOICED {
                return None;
            }
            // 两倍、三倍周期也一样像；取第一个够高的峰，才是真正的音高
            let peak = (0..likeness.len()).find(|&at| {
                likeness[at] >= strongest * 0.9
                    && (at == 0 || likeness[at] >= likeness[at - 1])
                    && likeness
                        .get(at + 1)
                        .is_none_or(|next| likeness[at] >= *next)
            })?;
            Some(SAMPLE_RATE as f32 / (shortest + peak) as f32)
        })
        .collect()
}

pub(super) fn gender(mut pitches: Vec<f32>) -> Option<VoiceGender> {
    if pitches.len() < ENOUGH_FRAMES {
        return None;
    }
    let middle = pitches.len() / 2;
    let median = *pitches.select_nth_unstable_by(middle, f32::total_cmp).1;
    Some(if median < MALE_BELOW_HZ {
        VoiceGender::Male
    } else {
        VoiceGender::Female
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 有泛音的声音，比纯音更像人声，也更容易认错成高八度或低八度
    fn hum(hz: f32, seconds: f32) -> Vec<f32> {
        (0..(SAMPLE_RATE as f32 * seconds) as usize)
            .map(|at| {
                let turn = at as f32 / SAMPLE_RATE as f32 * hz * std::f32::consts::TAU;
                0.2 * turn.sin() + 0.3 * (turn * 2.0).sin() + 0.15 * (turn * 3.0 + 0.7).sin()
            })
            .collect()
    }

    #[test]
    fn hears_the_pitch_not_its_octaves() {
        for hz in [85.0, 120.0, 210.0, 330.0] {
            let pitches = measure(&hum(hz, 1.0));
            assert!(pitches.len() >= 15, "{hz}: {}", pitches.len());
            for pitch in pitches {
                assert!((pitch - hz).abs() < hz * 0.03, "{hz} 听成了 {pitch}");
            }
        }
    }

    #[test]
    fn low_voices_are_male_and_high_ones_female() {
        assert_eq!(gender(measure(&hum(115.0, 2.0))), Some(VoiceGender::Male));
        assert_eq!(gender(measure(&hum(215.0, 2.0))), Some(VoiceGender::Female));
        // 没听到几下的不乱猜
        assert_eq!(gender(vec![110.0; ENOUGH_FRAMES - 1]), None);
    }

    #[test]
    fn noise_and_silence_have_no_pitch() {
        let mut seed = 7_u32;
        let hiss: Vec<f32> = (0..SAMPLE_RATE)
            .map(|_| {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                (seed >> 16) as f32 / 65_536.0 - 0.5
            })
            .collect();
        assert!(measure(&hiss).is_empty());
        assert!(measure(&vec![0.0; SAMPLE_RATE as usize]).is_empty());
        assert!(measure(&[0.1; 100]).is_empty());
    }

    #[test]
    fn a_long_line_is_sampled_all_the_way_through() {
        let mut line = hum(110.0, 5.0);
        line.extend(hum(220.0, 5.0));
        let pitches = measure(&line);
        assert!(pitches.len() <= MAX_FRAMES);
        let low = pitches.iter().filter(|pitch| **pitch < 150.0).count();
        assert!(low > 20 && pitches.len() - low > 20);
    }
}
