//! 一个人一个声音：记住每句是谁说的，每个人用哪个声音。

use super::dubbing::{
    load_session_raw, refresh_source_state, save_session, validate_cue_voice, DubbingCue,
    DubbingEngineSelection, DubbingSession,
};
use super::models::{find_spec, TtsVoice};
use crate::core::speakers::{Speakers, VoiceGender};
use crate::error::{FinalSubError, Result};
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::collections::{BTreeMap, HashSet};
use std::path::Path;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct DubbingSpeaker {
    /// 听起来像男声还是女声；听不准就空着
    #[serde(default)]
    pub gender: Option<VoiceGender>,
    /// 每个声音来源各记一个，换来换去都不用重配。空字符串表示跟着整体声音走
    #[serde(default)]
    pub voices: BTreeMap<String, String>,
}

impl DubbingEngineSelection {
    /// 和界面上“声音来源”的写法一致
    fn key(&self) -> String {
        match self {
            Self::Local { model_id } => format!("local:{model_id}"),
            Self::Cloud { provider_id } => format!("cloud:{provider_id}"),
        }
    }
}

impl DubbingSession {
    /// 这一句该用谁的声音：单独指定的最优先，其次是说话人的，都没有就用整体声音。
    pub fn voice_for(
        &self,
        cue: &DubbingCue,
        engine: &DubbingEngineSelection,
        overall: &str,
    ) -> String {
        let speaker = cue
            .speaker
            .and_then(|speaker| self.speakers.get(speaker as usize))
            .and_then(|speaker| speaker.voices.get(&engine.key()));
        [cue.voice_id.as_ref(), speaker]
            .into_iter()
            .flatten()
            .find(|voice| !voice.trim().is_empty())
            .map_or_else(|| overall.to_string(), Clone::clone)
    }
}

fn fits(gender: Option<VoiceGender>, voice: &TtsVoice) -> bool {
    gender.is_none_or(|gender| voice.gender == gender.as_str() || voice.gender == "unknown")
}

/// 给这个声音来源里还没有声音的人各配一个，返回有没有改动。
///
/// 整体声音留给说得最多、男女又对得上的人；其他人从同一种语言的音色里挑，
/// 尽量男声配男声、女声配女声，不重样。在线服务有哪些音色这里不知道，由用户自己填。
fn fill_voices(
    session: &mut DubbingSession,
    engine: &DubbingEngineSelection,
    overall: &str,
) -> bool {
    let DubbingEngineSelection::Local { model_id } = engine else {
        return false;
    };
    let Ok(spec) = find_spec(model_id) else {
        return false;
    };
    let Some(lead) = spec.voices.iter().find(|voice| voice.id == overall) else {
        return false;
    };
    let key = engine.key();
    let mut spoken = vec![0_u64; session.speakers.len()];
    for cue in &session.cues {
        if let Some(total) = cue.speaker.and_then(|at| spoken.get_mut(at as usize)) {
            *total += cue.end_ms.saturating_sub(cue.start_ms);
        }
    }
    // 说得多的先挑
    let mut waiting: Vec<usize> = (0..session.speakers.len())
        .filter(|&at| !session.speakers[at].voices.contains_key(&key))
        .collect();
    waiting.sort_by_key(|&at| Reverse(spoken[at]));
    if session.speakers.len() < 2 || waiting.is_empty() {
        return false;
    }

    let given: Vec<String> = session
        .speakers
        .iter()
        .filter_map(|speaker| speaker.voices.get(&key).cloned())
        .collect();
    let mut chosen: Vec<(usize, String)> = Vec::new();
    if !given.iter().any(String::is_empty) {
        let suited = waiting
            .iter()
            .position(|&at| fits(session.speakers[at].gender, lead));
        if let Some(position) = suited {
            chosen.push((waiting.remove(position), String::new()));
        }
    }
    let mut used: HashSet<&str> = given.iter().map(String::as_str).collect();
    let others: Vec<&TtsVoice> = spec
        .voices
        .iter()
        .filter(|voice| voice.language == lead.language && voice.id != lead.id)
        .collect();
    for gender in [Some(VoiceGender::Female), Some(VoiceGender::Male), None] {
        let suited: Vec<&TtsVoice> = others
            .iter()
            .copied()
            .filter(|voice| fits(gender, voice))
            .collect();
        let choices = if suited.is_empty() { &others } else { &suited };
        let people: Vec<usize> = waiting
            .iter()
            .copied()
            .filter(|&at| session.speakers[at].gender == gender)
            .collect();
        for (turn, &at) in people.iter().enumerate() {
            // 隔开着挑：编号挨着的声音往往也像
            let from = turn * choices.len() / people.len();
            let voice = choices
                .iter()
                .cycle()
                .skip(from)
                .take(choices.len())
                .find(|voice| !used.contains(voice.id.as_str()))
                .or(choices.get(from));
            if let Some(voice) = voice {
                used.insert(&voice.id);
            }
            chosen.push((at, voice.map(|voice| voice.id.clone()).unwrap_or_default()));
        }
    }
    for (at, voice) in chosen {
        session.speakers[at].voices.insert(key.clone(), voice);
    }
    true
}

fn save_changed(app_config_dir: &Path, session: &mut DubbingSession) -> Result<()> {
    refresh_source_state(session);
    session.updated_at = chrono::Utc::now().to_rfc3339();
    save_session(app_config_dir, session)
}

/// 记下每句是谁说的，并给每个人配好声音。重新分的时候，还是同一个人的留着原来的声音。
pub fn set_dubbing_speakers(
    app_config_dir: &Path,
    session_id: &str,
    found: &Speakers,
    engine: &DubbingEngineSelection,
    overall: &str,
) -> Result<DubbingSession> {
    let mut session = load_session_raw(app_config_dir, session_id)?;
    if found.of_line.len() != session.cues.len() {
        return Err(FinalSubError::Validation(
            "字幕已经变了，请重新区分说话人".into(),
        ));
    }
    let mut before = std::mem::take(&mut session.speakers);
    session.speakers = found
        .genders
        .iter()
        .enumerate()
        .map(|(speaker, gender)| {
            // 这个人的话里，原来属于谁的最多
            let mut shared = vec![0_usize; before.len()];
            let mut lines = 0;
            for (cue, now) in session.cues.iter().zip(&found.of_line) {
                if *now as usize == speaker {
                    lines += 1;
                    if let Some(count) = cue.speaker.and_then(|at| shared.get_mut(at as usize)) {
                        *count += 1;
                    }
                }
            }
            let voices = (0..shared.len())
                .max_by_key(|&at| shared[at])
                // 只有一个人时，直接用整体声音
                .filter(|&at| shared[at] * 2 > lines && found.genders.len() > 1)
                .map(|at| std::mem::take(&mut before[at].voices))
                .unwrap_or_default();
            DubbingSpeaker {
                gender: *gender,
                voices,
            }
        })
        .collect();
    for (cue, speaker) in session.cues.iter_mut().zip(&found.of_line) {
        cue.speaker = Some(*speaker);
    }
    fill_voices(&mut session, engine, overall);
    save_changed(app_config_dir, &mut session)?;
    Ok(session)
}

/// 换了配音模型，给每个人在新模型里也配上声音；以前配过的不动。
pub fn cast_dubbing_speakers(
    app_config_dir: &Path,
    session_id: &str,
    engine: &DubbingEngineSelection,
    overall: &str,
) -> Result<DubbingSession> {
    let mut session = load_session_raw(app_config_dir, session_id)?;
    if fill_voices(&mut session, engine, overall) {
        save_changed(app_config_dir, &mut session)?;
    } else {
        refresh_source_state(&mut session);
    }
    Ok(session)
}

/// 给一个人换声音；`voice` 是空的就跟着整体声音走。已经生成的声音留着，由用户决定要不要重做。
pub fn set_dubbing_speaker_voice(
    app_config_dir: &Path,
    session_id: &str,
    speaker: u32,
    engine: &DubbingEngineSelection,
    voice: &str,
) -> Result<DubbingSession> {
    let voice = validate_cue_voice(voice)?.unwrap_or_default();
    let mut session = load_session_raw(app_config_dir, session_id)?;
    session
        .speakers
        .get_mut(speaker as usize)
        .ok_or_else(|| FinalSubError::Validation("没有这个说话人".into()))?
        .voices
        .insert(engine.key(), voice);
    save_changed(app_config_dir, &mut session)?;
    Ok(session)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::tts::create_dubbing_session;
    use tempfile::TempDir;

    fn local(model_id: &str) -> DubbingEngineSelection {
        DubbingEngineSelection::Local {
            model_id: model_id.into(),
        }
    }

    fn kokoro() -> DubbingEngineSelection {
        local("kokoro-multi-lang-v1_1")
    }

    /// 每句说一秒
    fn session(config: &TempDir, lines: usize) -> String {
        let subtitle = config.path().join("talk.srt");
        let text: String = (0..lines)
            .map(|line| {
                let start = line * 2;
                format!(
                    "{}\n00:00:{start:02},000 --> 00:00:{:02},000\n第 {line} 句\n\n",
                    line + 1,
                    start + 1
                )
            })
            .collect();
        std::fs::write(&subtitle, text).unwrap();
        create_dubbing_session(config.path(), subtitle.to_str().unwrap(), None)
            .unwrap()
            .id
    }

    fn found(of_line: &[u32], genders: &[Option<VoiceGender>]) -> Speakers {
        Speakers {
            of_line: of_line.to_vec(),
            genders: genders.to_vec(),
        }
    }

    fn gender_of(voice: &str) -> String {
        find_spec("kokoro-multi-lang-v1_1")
            .unwrap()
            .voices
            .into_iter()
            .find(|candidate| candidate.id == voice)
            .unwrap()
            .gender
    }

    const FEMALE: Option<VoiceGender> = Some(VoiceGender::Female);
    const MALE: Option<VoiceGender> = Some(VoiceGender::Male);

    #[test]
    fn everyone_gets_a_different_voice_that_suits_them() {
        let config = TempDir::new().unwrap();
        let id = session(&config, 8);
        let people = found(
            &[0, 1, 1, 2, 1, 0, 3, 4],
            &[MALE, FEMALE, FEMALE, None, MALE],
        );
        // 10 号是中文女声：留给说得最多的那位女士
        let told = set_dubbing_speakers(config.path(), &id, &people, &kokoro(), "10").unwrap();
        let voices: Vec<String> = told
            .cues
            .iter()
            .map(|cue| told.voice_for(cue, &kokoro(), "10"))
            .collect();
        assert_eq!([&voices[1], &voices[2], &voices[4]], ["10", "10", "10"]);
        assert_eq!(voices[0], voices[5]);
        assert_eq!(gender_of(&voices[0]), "male");
        assert_eq!(gender_of(&voices[3]), "female");
        assert_eq!(gender_of(&voices[7]), "male");
        let different: HashSet<&String> = voices.iter().collect();
        assert_eq!(different.len(), 5);
        // 换了整体声音，只有跟着它走的人换
        assert_eq!(told.voice_for(&told.cues[1], &kokoro(), "11"), "11");
        assert_eq!(told.voice_for(&told.cues[0], &kokoro(), "11"), voices[0]);
        // 单独指定过的句子听它自己的
        let mut own = told.cues[0].clone();
        own.voice_id = Some("99".into());
        assert_eq!(told.voice_for(&own, &kokoro(), "10"), "99");
    }

    #[test]
    fn the_overall_voice_is_not_forced_on_someone_it_does_not_suit() {
        let config = TempDir::new().unwrap();
        let id = session(&config, 2);
        let people = found(&[0, 1], &[MALE, MALE]);
        let told = set_dubbing_speakers(config.path(), &id, &people, &kokoro(), "10").unwrap();
        for cue in &told.cues {
            assert_eq!(gender_of(&told.voice_for(cue, &kokoro(), "10")), "male");
        }
    }

    #[test]
    fn one_person_simply_uses_the_overall_voice() {
        let config = TempDir::new().unwrap();
        let id = session(&config, 3);
        let several = found(&[0, 0, 1], &[MALE, FEMALE]);
        let told = set_dubbing_speakers(config.path(), &id, &several, &kokoro(), "10").unwrap();
        assert_ne!(told.voice_for(&told.cues[0], &kokoro(), "10"), "10");
        // 改口说只有一个人，原来配的声音就不算了
        let alone = found(&[0, 0, 0], &[None]);
        let told = set_dubbing_speakers(config.path(), &id, &alone, &kokoro(), "10").unwrap();
        assert_eq!(told.speakers.len(), 1);
        assert_eq!(told.voice_for(&told.cues[0], &kokoro(), "10"), "10");
    }

    #[test]
    fn a_crowd_larger_than_the_voice_list_shares_voices() {
        let config = TempDir::new().unwrap();
        let id = session(&config, 6);
        let people = found(&[0, 1, 2, 3, 4, 5], &[FEMALE; 6]);
        // 英文只有三个女声
        let told = set_dubbing_speakers(config.path(), &id, &people, &kokoro(), "0").unwrap();
        let used: HashSet<String> = told
            .cues
            .iter()
            .map(|cue| told.voice_for(cue, &kokoro(), "0"))
            .collect();
        assert_eq!(used, ["0", "1", "2"].map(String::from).into());
    }

    #[test]
    fn telling_people_apart_again_keeps_the_voices_they_had() {
        let config = TempDir::new().unwrap();
        let id = session(&config, 7);
        let first = found(&[0, 1, 1, 0, 1, 1, 0], &[FEMALE, MALE]);
        set_dubbing_speakers(config.path(), &id, &first, &kokoro(), "10").unwrap();
        set_dubbing_speaker_voice(config.path(), &id, 1, &kokoro(), "77").unwrap();

        // 这回听出第三个人，而且编号换了：原来的 1 号现在是 0 号
        let second = found(&[1, 0, 0, 1, 0, 2, 1], &[MALE, FEMALE, MALE]);
        let told = set_dubbing_speakers(config.path(), &id, &second, &kokoro(), "10").unwrap();
        let voice = |line: usize| told.voice_for(&told.cues[line], &kokoro(), "10");
        assert_eq!(voice(1), "77");
        assert_eq!(voice(0), "10");
        assert!(!["77", "10"].contains(&voice(5).as_str()));
        assert_eq!(gender_of(&voice(5)), "male");
    }

    #[test]
    fn every_model_remembers_its_own_voices() {
        let config = TempDir::new().unwrap();
        let id = session(&config, 3);
        let people = found(&[0, 1, 2], &[MALE, FEMALE, FEMALE]);
        let before = set_dubbing_speakers(config.path(), &id, &people, &kokoro(), "10").unwrap();

        // 这个模型没说哪些是男声，那就随便挑，只要不重样
        let aishell = local("vits-zh-aishell3");
        let after = cast_dubbing_speakers(config.path(), &id, &aishell, "0").unwrap();
        let used: HashSet<String> = after
            .cues
            .iter()
            .map(|cue| after.voice_for(cue, &aishell, "0"))
            .collect();
        assert_eq!(used.len(), 3);
        for (cue, old) in after.cues.iter().zip(&before.cues) {
            assert_eq!(
                after.voice_for(cue, &kokoro(), "10"),
                before.voice_for(old, &kokoro(), "10")
            );
        }

        // 在线服务、模仿录音的模型和不认识的音色都没法代选，先跟着整体声音
        let cloud = DubbingEngineSelection::Cloud {
            provider_id: "00000000-0000-4000-8000-000000000000".into(),
        };
        for (engine, overall) in [
            (cloud.clone(), "alloy"),
            (local("zipvoice-distill-zh-en"), ""),
            (local("没有这个模型"), "3"),
        ] {
            let same = cast_dubbing_speakers(config.path(), &id, &engine, overall).unwrap();
            assert_eq!(same.speakers, after.speakers);
            assert_eq!(same.voice_for(&same.cues[1], &engine, overall), overall);
        }
        let named = set_dubbing_speaker_voice(config.path(), &id, 1, &cloud, " echo ").unwrap();
        assert_eq!(named.voice_for(&named.cues[1], &cloud, "alloy"), "echo");
        let back = set_dubbing_speaker_voice(config.path(), &id, 1, &cloud, "").unwrap();
        assert_eq!(back.voice_for(&back.cues[1], &cloud, "alloy"), "alloy");
    }

    #[test]
    fn bad_requests_are_refused() {
        let config = TempDir::new().unwrap();
        let id = session(&config, 3);
        let people = found(&[0, 1, 0], &[None, None]);
        assert!(
            set_dubbing_speakers(config.path(), &id, &found(&[0], &[None]), &kokoro(), "10")
                .is_err()
        );
        set_dubbing_speakers(config.path(), &id, &people, &kokoro(), "10").unwrap();
        assert!(set_dubbing_speaker_voice(config.path(), &id, 2, &kokoro(), "5").is_err());
        assert!(set_dubbing_speaker_voice(config.path(), &id, 1, &kokoro(), "a\nb").is_err());
    }
}
