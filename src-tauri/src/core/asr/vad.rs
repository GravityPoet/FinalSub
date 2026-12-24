use serde::{Deserialize, Serialize};
use std::path::Path;

pub(crate) const SAMPLE_RATE: i32 = 16_000;
const VAD_WINDOW_SIZE: usize = 512;

#[derive(Clone, Debug)]
pub(crate) struct SpeechSlice {
    pub start_sample: usize,
    pub samples: Vec<f32>,
}

fn push_bounded_segment(
    output: &mut Vec<SpeechSlice>,
    start_sample: usize,
    samples: &[f32],
    max_segment_samples: usize,
) {
    for (index, chunk) in samples.chunks(max_segment_samples).enumerate() {
        output.push(SpeechSlice {
            start_sample: start_sample + index * max_segment_samples,
            samples: chunk.to_vec(),
        });
    }
}

fn drain_vad(
    vad: &sherpa_onnx::VoiceActivityDetector,
    output: &mut Vec<SpeechSlice>,
    max_segment_samples: usize,
) {
    while let Some(segment) = vad.front() {
        let start_sample = segment.start().max(0) as usize;
        let samples = segment.samples().to_vec();
        drop(segment);
        vad.pop();
        push_bounded_segment(output, start_sample, &samples, max_segment_samples);
    }
}

fn create_vad(
    vad_model_path: &Path,
    max_segment_seconds: usize,
) -> std::result::Result<sherpa_onnx::VoiceActivityDetector, String> {
    let config = sherpa_onnx::VadModelConfig {
        silero_vad: sherpa_onnx::SileroVadModelConfig {
            model: Some(vad_model_path.to_string_lossy().to_string()),
            threshold: 0.5,
            min_silence_duration: 0.5,
            min_speech_duration: 0.25,
            window_size: VAD_WINDOW_SIZE as i32,
            max_speech_duration: max_segment_seconds as f32,
        },
        sample_rate: SAMPLE_RATE,
        num_threads: 1,
        provider: Some("cpu".into()),
        debug: false,
        ..Default::default()
    };
    sherpa_onnx::VoiceActivityDetector::create(&config, max_segment_seconds.max(60) as f32)
        .ok_or_else(|| "创建 Silero VAD 失败".to_string())
}

pub(crate) fn detect_speech(
    samples: &[f32],
    vad_model_path: &Path,
    max_segment_seconds: usize,
) -> std::result::Result<Vec<SpeechSlice>, String> {
    if max_segment_seconds == 0 {
        return Err("Silero VAD 最大语音片段时长必须大于 0".into());
    }
    let max_segment_samples = SAMPLE_RATE as usize * max_segment_seconds;
    let vad = create_vad(vad_model_path, max_segment_seconds)?;
    let mut segments = Vec::new();
    for chunk in samples.chunks(VAD_WINDOW_SIZE) {
        vad.accept_waveform(chunk);
        drain_vad(&vad, &mut segments, max_segment_samples);
    }
    vad.flush();
    drain_vad(&vad, &mut segments, max_segment_samples);
    Ok(segments)
}

/// 有人说话的一段时间。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SpeechSpan {
    pub start_ms: u64,
    pub end_ms: u64,
}

/// 边读边听，只记下说话的时间、不留音频，多长的文件都只占一点内存。
pub(crate) struct SpeechTimer {
    vad: sherpa_onnx::VoiceActivityDetector,
    /// 不够一个检测窗口的零头，等下一截音频来了再凑
    pending: Vec<u8>,
    spans: Vec<SpeechSpan>,
}

impl SpeechTimer {
    pub(crate) fn new(vad_model_path: &Path) -> std::result::Result<Self, String> {
        Ok(Self {
            vad: create_vad(vad_model_path, 30)?,
            pending: Vec::new(),
            spans: Vec::new(),
        })
    }

    /// `pcm` 是 16 kHz 单声道 s16le，可以在任意字节处截断。
    pub(crate) fn push(&mut self, pcm: &[u8]) {
        self.pending.extend_from_slice(pcm);
        let ready = self.pending.len() - self.pending.len() % (VAD_WINDOW_SIZE * 2);
        let samples = pcm_samples(&self.pending[..ready]);
        self.pending.drain(..ready);
        self.listen(&samples);
    }

    pub(crate) fn finish(mut self) -> Vec<SpeechSpan> {
        let rest = pcm_samples(&self.pending);
        self.listen(&rest);
        self.vad.flush();
        self.collect();
        self.spans
    }

    fn listen(&mut self, samples: &[f32]) {
        for window in samples.chunks(VAD_WINDOW_SIZE) {
            self.vad.accept_waveform(window);
            self.collect();
        }
    }

    fn collect(&mut self) {
        while let Some(segment) = self.vad.front() {
            let start = segment.start().max(0) as u64;
            let end = start + segment.n().max(0) as u64;
            drop(segment);
            self.vad.pop();
            self.spans.push(SpeechSpan {
                start_ms: start * 1_000 / SAMPLE_RATE as u64,
                end_ms: end * 1_000 / SAMPLE_RATE as u64,
            });
        }
    }
}

pub(crate) fn pcm_samples(pcm: &[u8]) -> Vec<f32> {
    let (samples, _) = pcm.as_chunks();
    samples
        .iter()
        .map(|sample| i16::from_le_bytes(*sample) as f32 / 32_768.0)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hard_split_preserves_offsets_and_maximum_size() {
        let samples = vec![0.25; SAMPLE_RATE as usize * 3 + 7];
        let mut slices = Vec::new();
        push_bounded_segment(&mut slices, 123, &samples, SAMPLE_RATE as usize);
        assert_eq!(slices.len(), 4);
        assert_eq!(slices[0].start_sample, 123);
        assert_eq!(slices[1].start_sample, 123 + SAMPLE_RATE as usize);
        assert_eq!(slices.last().unwrap().samples.len(), 7);
    }
}
