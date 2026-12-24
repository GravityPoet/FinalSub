//! 逐句听原声，算出每句话的声纹和音高。

use super::{normalize, pitch, LineVoice};
use crate::core::asr::speech_map::{self, SpeechSpan};
use crate::core::asr::vad::{pcm_samples, SAMPLE_RATE};
use sherpa_onnx::{SpeakerEmbeddingExtractor, SpeakerEmbeddingExtractorConfig};
use std::path::Path;
use tokio::sync::mpsc::Receiver;

const SAMPLES_PER_MS: usize = SAMPLE_RATE as usize / 1_000;
const BYTES_PER_MS: u64 = SAMPLES_PER_MS as u64 * 2;
/// 一句话听这么久就够认人了
const ENOUGH_MS: usize = 8_000;
/// 不到半秒的话听不出是谁
const SHORTEST_MS: u64 = 500;
/// 时间特别长的字幕（比如整段的说明文字）只听开头
const LONGEST_LINE_MS: u64 = 60_000;

/// 把 `media` 从头放一遍，听出 `lines`（每句字幕的起止时间）各是什么声音。
/// 只听 `speech` 里有人说话的时间，免得把音乐和停顿也算进声纹。
pub(super) async fn listen(
    ffmpeg: &Path,
    voice_model: &Path,
    media: &Path,
    lines: &[(u64, u64)],
    speech: Vec<SpeechSpan>,
    on_progress: impl FnMut(u64),
) -> Result<Vec<LineVoice>, String> {
    let model = voice_model.to_string_lossy().to_string();
    let lines = lines.to_vec();
    speech_map::play_to(ffmpeg, media, on_progress, move |source| {
        let ear = SpeakerEmbeddingExtractor::create(&SpeakerEmbeddingExtractorConfig {
            model: Some(model),
            num_threads: 2,
            ..Default::default()
        })
        .ok_or("加载声纹模型失败")?;
        let mut tape = Tape::new(source);
        let mut in_order: Vec<usize> = (0..lines.len()).collect();
        in_order.sort_by_key(|&line| lines[line].0);
        let mut heard = vec![LineVoice::default(); lines.len()];
        for line in in_order {
            let (start_ms, end_ms) = lines[line];
            let samples = tape.spoken(start_ms, end_ms, &speech);
            let speech_ms = (samples.len() / SAMPLES_PER_MS) as u64;
            heard[line] = LineVoice {
                start_ms,
                end_ms,
                speech_ms,
                print: if speech_ms >= SHORTEST_MS {
                    voiceprint(&ear, &samples)
                } else {
                    Vec::new()
                },
                pitches: pitch::measure(&samples),
            };
        }
        tape.play_out();
        if heard.iter().any(|line| line.speech_ms >= SHORTEST_MS)
            && heard.iter().all(|line| line.print.is_empty())
        {
            return Err("声纹模型没有给出结果".into());
        }
        Ok(heard)
    })
    .await
}

fn voiceprint(ear: &SpeakerEmbeddingExtractor, samples: &[f32]) -> Vec<f32> {
    let heard = ear.create_stream().and_then(|stream| {
        stream.accept_waveform(SAMPLE_RATE, samples);
        stream.input_finished();
        ear.is_ready(&stream).then(|| ear.compute(&stream))?
    });
    let mut print = heard.unwrap_or_default();
    if !normalize(&mut print) {
        print.clear();
    }
    print
}

/// 边放边留，只留着还用得到的那一截声音，多长的视频都只占一点内存。
struct Tape {
    source: Receiver<Vec<u8>>,
    /// 留着的声音从第几个字节开始
    from: u64,
    kept: Vec<u8>,
}

impl Tape {
    fn new(source: Receiver<Vec<u8>>) -> Self {
        Self {
            source,
            from: 0,
            kept: Vec::new(),
        }
    }

    /// 这段时间里有人说话的声音。倒不回去：开头不能比上一次要的早。
    fn spoken(&mut self, start_ms: u64, end_ms: u64, speech: &[SpeechSpan]) -> Vec<f32> {
        let end_ms = end_ms.min(start_ms.saturating_add(LONGEST_LINE_MS));
        let sound = self.between(start_ms, end_ms);
        let at = |ms: u64| ((ms - start_ms) * BYTES_PER_MS).min(sound.len() as u64) as usize;
        let first = speech.partition_point(|span| span.end_ms <= start_ms);
        let mut samples = Vec::new();
        for span in speech[first..]
            .iter()
            .take_while(|span| span.start_ms < end_ms)
        {
            let part = at(span.start_ms.max(start_ms))..at(span.end_ms.min(end_ms));
            samples.extend(pcm_samples(&sound[part]));
            if samples.len() >= ENOUGH_MS * SAMPLES_PER_MS {
                samples.truncate(ENOUGH_MS * SAMPLES_PER_MS);
                break;
            }
        }
        samples
    }

    /// 放到 `end_ms` 为止，返回从 `start_ms` 起的声音；放完了就有多少给多少。
    fn between(&mut self, start_ms: u64, end_ms: u64) -> &[u8] {
        let start = start_ms.saturating_mul(BYTES_PER_MS);
        let end = end_ms.saturating_mul(BYTES_PER_MS);
        loop {
            let passed = start.saturating_sub(self.from).min(self.kept.len() as u64);
            self.kept.drain(..passed as usize);
            self.from += passed;
            if self.from + self.kept.len() as u64 >= end {
                break;
            }
            match self.source.blocking_recv() {
                Some(pcm) => self.kept.extend_from_slice(&pcm),
                None => break,
            }
        }
        if self.from < start {
            return &[];
        }
        &self.kept[..end.saturating_sub(self.from).min(self.kept.len() as u64) as usize]
    }

    /// 后面没有字幕了也要放完，不然 FFmpeg 会一直等着。
    fn play_out(mut self) {
        while self.source.blocking_recv().is_some() {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 第 n 毫秒的声音响度就是 n（取余），方便核对取出来的是哪一段
    fn tape(total_ms: u64, chunk: usize) -> Tape {
        let pcm: Vec<u8> = (0..total_ms)
            .flat_map(|ms| [((ms % 1_000) as i16).to_le_bytes(); SAMPLES_PER_MS])
            .flatten()
            .collect();
        let (sender, receiver) = tokio::sync::mpsc::channel(4);
        std::thread::spawn(move || {
            for part in pcm.chunks(chunk) {
                if sender.blocking_send(part.to_vec()).is_err() {
                    return;
                }
            }
        });
        Tape::new(receiver)
    }

    fn span(start_ms: u64, end_ms: u64) -> SpeechSpan {
        SpeechSpan { start_ms, end_ms }
    }

    /// 取出来的声音原来在第几毫秒，连续的并成一段
    fn times(samples: &[f32]) -> Vec<(u64, u64)> {
        let mut parts: Vec<(u64, u64)> = Vec::new();
        for ms in samples
            .chunks(SAMPLES_PER_MS)
            .map(|chunk| (chunk[0] * 32_768.0).round() as u64)
        {
            match parts.last_mut() {
                Some(last) if last.1 == ms => last.1 += 1,
                _ => parts.push((ms, ms + 1)),
            }
        }
        parts
    }

    #[test]
    fn takes_only_the_spoken_parts_of_each_line() {
        // 数据块在奇数字节处断开，也不能错位
        let mut tape = tape(900, 1_001);
        let speech = [span(100, 200), span(250, 300), span(400, 800)];
        assert_eq!(
            times(&tape.spoken(150, 280, &speech)),
            [(150, 200), (250, 280)]
        );
        // 时间重叠的字幕，前一句用过的声音后一句还能用
        assert_eq!(
            times(&tape.spoken(160, 450, &speech)),
            [(160, 200), (250, 300), (400, 450)]
        );
        assert!(tape.spoken(300, 400, &speech).is_empty());
        // 字幕比视频长、或者整句都在视频之后
        assert_eq!(times(&tape.spoken(700, 5_000, &speech)), [(700, 800)]);
        assert!(tape.spoken(2_000, 3_000, &[span(0, 9_000)]).is_empty());
        tape.play_out();
    }

    #[test]
    fn a_very_long_line_is_not_kept_in_memory() {
        let mut tape = tape(90_000, 64 * 1024);
        let samples = tape.spoken(0, 80_000, &[span(0, 90_000)]);
        assert_eq!(samples.len(), ENOUGH_MS * SAMPLES_PER_MS);
        assert!(tape.kept.len() as u64 <= LONGEST_LINE_MS * BYTES_PER_MS + 64 * 1024);
        assert_eq!(
            times(&tape.spoken(85_100, 85_200, &[span(0, 90_000)])),
            [(100, 200)]
        );
    }
}
