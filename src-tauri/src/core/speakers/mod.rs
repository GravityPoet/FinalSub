//! 听原声，分清每句字幕是谁说的。
//!
//! 字幕已经把话一句句切好了，所以只做两件事：给每句话算一个声纹，再把像的归成一个人。
//! 声纹只留在内存里，不写到硬盘上。

mod grouping;
mod listening;
pub mod model;
mod pitch;

use crate::commands::resolve_sidecar;
use crate::core::asr::speech_map;
use crate::core::task_runner::sherpa_vad_model_path;
use crate::core::tts::{self, DubbingEngineSelection, DubbingSession};
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Manager};

/// 中途停下时返回这个，界面不当成出错
pub(crate) const CANCELLED: &str = "finalsub:speakers-cancelled";
/// 先听一遍哪里有人说话，约占总时间的这么多；以前听过就省掉
const FIRST_PASS: f32 = 0.3;

/// 听起来像男声还是女声。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VoiceGender {
    Female,
    Male,
}

impl VoiceGender {
    /// 和音色清单里的写法一致
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Female => "female",
            Self::Male => "male",
        }
    }
}

/// 听一句话得到的结果。
#[derive(Debug, Clone, Default)]
pub(crate) struct LineVoice {
    start_ms: u64,
    end_ms: u64,
    /// 听到了多久的人声
    speech_ms: u64,
    /// 声纹，长度为 1；话太短、听不出来就是空的
    print: Vec<f32>,
    /// 一小格一小格的音高，单位 Hz
    pitches: Vec<f32>,
}

/// 分好的结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Speakers {
    /// 每句话是第几个人说的，和字幕一一对应，从 0 起
    pub of_line: Vec<u32>,
    /// 每个人像男声还是女声，听不准就空着
    pub genders: Vec<Option<VoiceGender>>,
}

/// 听一遍原声，记下每句是谁说的，再给每个人配好声音。`people` 是有几个人，不知道就空着。
///
/// 丢掉这个 future 就等于停下，会话保持原样。
pub(crate) async fn distinguish(
    app: &AppHandle,
    session_id: &str,
    people: Option<usize>,
    engine: &DubbingEngineSelection,
    voice: &str,
    on_progress: impl FnMut(f32),
) -> Result<DubbingSession, String> {
    let state = app.state::<AppState>();
    let root = state.app_config_dir.as_path();
    let speakers = if people == Some(1) {
        // 当成一个人，就不用听了
        let session =
            tts::get_dubbing_session(root, session_id).map_err(|error| error.to_string())?;
        Speakers {
            of_line: vec![0; session.cues.len()],
            genders: vec![None],
        }
    } else {
        let voices = line_voices(app, root, session_id, on_progress).await?;
        tokio::task::spawn_blocking(move || tell_apart(&voices, people))
            .await
            .map_err(|error| error.to_string())?
    };
    let _session_io = state.dubbing_session_io.lock().await;
    tts::set_dubbing_speakers(root, session_id, &speakers, engine, voice)
        .map_err(|error| error.to_string())
}

/// 每句话的声音。同一份配音刚听过就直接拿来用，所以改人数马上有结果。
async fn line_voices(
    app: &AppHandle,
    root: &Path,
    session_id: &str,
    mut on_progress: impl FnMut(f32),
) -> Result<Arc<Vec<LineVoice>>, String> {
    let state = app.state::<AppState>();
    if let Some((heard, voices)) = state.line_voices.lock().await.as_ref() {
        if heard == session_id {
            return Ok(voices.clone());
        }
    }
    let session = tts::get_dubbing_session(root, session_id).map_err(|error| error.to_string())?;
    let media = session
        .video_path
        .map(PathBuf::from)
        .ok_or("这份配音没有视频，听不到原声")?;
    let lines: Vec<(u64, u64)> = session
        .cues
        .iter()
        .map(|cue| (cue.start_ms, cue.end_ms))
        .collect();
    let length_ms = lines.iter().map(|line| line.1).max().unwrap_or(0).max(1);
    let heard = |ms: u64| (ms as f32 / length_ms as f32).min(1.0);
    let ffmpeg = resolve_sidecar(app, "ffmpeg")?;

    let voice_model = model::ready(app, root)
        .await
        .map_err(|error| error.to_string())?
        .ok_or(CANCELLED)?;

    let (speech, before) = match speech_map::load(root, &media) {
        Some(speech) => (speech, 0.0),
        None => {
            let vad_model = sherpa_vad_model_path(app)?;
            let speech = speech_map::listen(&ffmpeg, &vad_model, &media, |ms| {
                on_progress(heard(ms) * FIRST_PASS)
            })
            .await?;
            // 存下来，检查漏句时也能用；存不了不影响这一次
            if let Some(record) = speech_map::record_path(root, &media) {
                let _ = speech_map::save(&record, &speech);
            }
            (speech, FIRST_PASS)
        }
    };
    let voices = listening::listen(&ffmpeg, &voice_model, &media, &lines, speech, |ms| {
        on_progress(before + heard(ms) * (1.0 - before))
    })
    .await?;
    let voices = Arc::new(voices);
    *state.line_voices.lock().await = Some((session_id.to_string(), voices.clone()));
    Ok(voices)
}

fn tell_apart(lines: &[LineVoice], people: Option<usize>) -> Speakers {
    let of_line = grouping::group(lines, people);
    let count = of_line.iter().max().map_or(0, |last| *last as usize + 1);
    let mut pitches = vec![Vec::new(); count];
    for (line, speaker) in lines.iter().zip(&of_line) {
        pitches[*speaker as usize].extend_from_slice(&line.pitches);
    }
    Speakers {
        of_line,
        genders: pitches.into_iter().map(pitch::gender).collect(),
    }
}

/// 内积。分成八路累加，编译器才能用上向量指令。
fn dot(a: &[f32], b: &[f32]) -> f32 {
    let mut lanes = [0.0_f32; 8];
    let (left, right) = (a.chunks_exact(8), b.chunks_exact(8));
    let rest: f32 = left
        .remainder()
        .iter()
        .zip(right.remainder())
        .map(|(x, y)| x * y)
        .sum();
    for (x, y) in left.zip(right) {
        for lane in 0..8 {
            lanes[lane] += x[lane] * y[lane];
        }
    }
    lanes.iter().sum::<f32>() + rest
}

/// 缩放到长度为 1；全是 0 或者算坏了的返回 `false`。
fn normalize(vector: &mut [f32]) -> bool {
    let length = dot(vector, vector).sqrt();
    if !length.is_finite() || length <= f32::EPSILON {
        return false;
    }
    for value in vector {
        *value /= length;
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dot_covers_every_element() {
        for length in [0, 1, 7, 8, 9, 23] {
            let values: Vec<f32> = (1..=length).map(|value| value as f32).collect();
            let expected: f32 = values.iter().map(|value| value * value).sum();
            assert_eq!(dot(&values, &values), expected);
        }
        let mut flat = [0.0; 3];
        assert!(!normalize(&mut flat));
        assert!(!normalize(&mut [f32::NAN, 1.0]));
        let mut vector = [3.0, 4.0];
        assert!(normalize(&mut vector));
        assert_eq!(vector, [0.6, 0.8]);
    }

    #[test]
    fn each_person_gets_a_gender_from_all_their_lines() {
        let line = |print: [f32; 2], hz: f32, frames: usize| LineVoice {
            speech_ms: 5_000,
            print: print.to_vec(),
            pitches: vec![hz; frames],
            ..LineVoice::default()
        };
        // 每句量到的不多，几句加起来才够判断
        let lines = [
            line([1.0, 0.0], 210.0, 6),
            line([0.0, 1.0], 110.0, 6),
            line([1.0, 0.0], 205.0, 6),
            line([0.0, 1.0], 115.0, 6),
        ];
        assert_eq!(
            tell_apart(&lines, Some(2)),
            Speakers {
                of_line: vec![0, 1, 0, 1],
                genders: vec![Some(VoiceGender::Female), Some(VoiceGender::Male)],
            }
        );
        assert_eq!(tell_apart(&lines, Some(1)).genders.len(), 1);
        assert_eq!(tell_apart(&[], None).genders.len(), 0);
    }

    /// 用真人录音量一量分得准不准，换声纹模型或改判断标准时跑一遍：
    /// `FINALSUB_SPEAKERS_E2E=/path/to/folder cargo test --lib real_meetings -- --nocapture`
    ///
    /// 文件夹里放 `model.onnx`，以及每场会议的录音 `名字.wav` 和人工标注 `名字.rttm`。
    /// 现在的标准是用 AMI 会议 ES2004a、IS1009a、TS3003a、EN2002a 定的，录音在
    /// <https://groups.inf.ed.ac.uk/ami/corpus/>，标注在
    /// <https://github.com/BUTSpeechFIT/AMI-diarization-setup>。
    #[tokio::test]
    async fn real_meetings_are_told_apart() {
        let Some(folder) = std::env::var_os("FINALSUB_SPEAKERS_E2E").map(PathBuf::from) else {
            return;
        };
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let ffmpeg = root.join("binaries/ffmpeg-aarch64-apple-darwin");
        let vad = root.join("resources/vad/silero_vad.onnx");
        for entry in std::fs::read_dir(&folder).unwrap() {
            let notes = entry.unwrap().path();
            if notes.extension().is_none_or(|kind| kind != "rttm") {
                continue;
            }
            let text = std::fs::read_to_string(&notes).unwrap();
            let turns: Vec<(u64, u64, &str)> = text
                .lines()
                .map(|line| {
                    let fields: Vec<&str> = line.split_whitespace().collect();
                    let ms = |at: usize| (fields[at].parse::<f64>().unwrap() * 1_000.0) as u64;
                    (ms(3), ms(3) + ms(4), fields[7])
                })
                .collect();
            let media = notes.with_extension("wav");
            let speech = speech_map::listen(&ffmpeg, &vad, &media, |_| {})
                .await
                .unwrap();
            // 像字幕那样在停顿处断句，一句最长 6 秒
            let lines: Vec<(u64, u64)> = speech
                .iter()
                .flat_map(|span| {
                    let cut = |start| (start, span.end_ms.min(start + 6_000));
                    (span.start_ms..span.end_ms).step_by(6_000).map(cut)
                })
                .collect();
            let model = folder.join("model.onnx");
            let voices = listening::listen(&ffmpeg, &model, &media, &lines, speech, |_| {})
                .await
                .unwrap();
            let found = tell_apart(&voices, None);

            // 每个真人分到每个编号的时间；几个人同时说、分不出主次的句子不算
            let mut shared = std::collections::BTreeMap::new();
            for (&(start, end), speaker) in lines.iter().zip(&found.of_line) {
                let mut talked = std::collections::BTreeMap::new();
                for &(from, to, who) in &turns {
                    *talked.entry(who).or_insert(0) += to.min(end).saturating_sub(from.max(start));
                }
                let (who, most) = talked.iter().max_by_key(|(_, ms)| **ms).unwrap();
                if *most * 100 >= talked.values().sum::<u64>().max(1) * 65 {
                    *shared.entry((*who, *speaker)).or_insert(0) += end - start;
                }
            }
            let mut pairs: Vec<((&str, u32), u64)> = shared.into_iter().collect();
            let total: u64 = pairs.iter().map(|(_, ms)| ms).sum();
            pairs.sort_by_key(|(_, ms)| std::cmp::Reverse(*ms));
            let (mut right, mut matched) = (0, Vec::<(&str, u32)>::new());
            for ((who, speaker), ms) in pairs {
                if matched
                    .iter()
                    .all(|pair| pair.0 != who && pair.1 != speaker)
                {
                    matched.push((who, speaker));
                    right += ms;
                }
            }
            println!(
                "{}：分成 {} 个人，{:.1}% 的时间没认错人 {matched:?}",
                notes.file_stem().unwrap().to_string_lossy(),
                found.genders.len(),
                right as f64 / total as f64 * 100.0,
            );
            assert!(right * 10 >= total * 9);
            // AMI 的说话人编号，第一个字母就是男女
            for (who, speaker) in matched {
                let gender = match who.as_bytes()[0] {
                    b'F' => VoiceGender::Female,
                    _ => VoiceGender::Male,
                };
                assert_eq!(found.genders[speaker as usize], Some(gender), "{who}");
            }
        }
    }
}
