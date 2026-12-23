use crate::core::asr::speech_map::SpeechSpan;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QualityCue {
    pub start_ms: u64,
    pub end_ms: u64,
    pub source: String,
    #[serde(default)]
    pub target: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QualityIssue {
    pub cue_index: usize,
    pub start_ms: u64,
    pub end_ms: u64,
    pub code: String,
    pub value: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct QualityReport {
    pub cue_count: usize,
    pub affected_cues: usize,
    pub issues: Vec<QualityIssue>,
    /// 原声已经听过，“有没有漏掉的话”是查过的结论
    #[serde(default)]
    pub speech_checked: bool,
}

/// 有人说话、却没有字幕。`cue_index` 是它前面那条字幕，`start_ms`/`end_ms` 是空缺的这段时间。
pub const MISSED_SPEECH: &str = "missed-speech";

pub fn validate_cues(cues: &[QualityCue]) -> Result<(), String> {
    if cues.len() > 100_000
        || cues
            .iter()
            .map(|cue| cue.source.len() + cue.target.as_ref().map_or(0, String::len))
            .sum::<usize>()
            > 20 * 1024 * 1024
    {
        return Err("字幕巡检最多支持 100000 行或 20 MB 文本".into());
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UntranslatedEvidence {
    None,
    Weak,
    Strong,
}

fn language_base(language: &str) -> String {
    language
        .trim()
        .split(['-', '_'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn script(ch: char) -> u8 {
    match ch as u32 {
        0x3400..=0x9fff | 0x20000..=0x3134f => 1,
        0x3040..=0x30ff => 2,
        0xac00..=0xd7af | 0x1100..=0x11ff => 3,
        0x0400..=0x052f => 4,
        0x0600..=0x06ff | 0x0750..=0x077f => 5,
        _ if ch.is_alphabetic() => 6,
        _ => 0,
    }
}

fn target_scripts(language: &str) -> &'static [u8] {
    match language {
        "zh" | "yue" => &[1],
        "ja" => &[1, 2],
        "ko" => &[3],
        "ru" | "uk" | "bg" | "sr" => &[4],
        "ar" | "fa" | "ur" => &[5],
        "en" | "fr" | "de" | "es" | "pt" | "it" | "nl" | "sv" => &[6],
        _ => &[],
    }
}

pub fn untranslated_evidence(
    source: &str,
    target: &str,
    from: &str,
    to: &str,
) -> UntranslatedEvidence {
    let from = language_base(from);
    let to = language_base(to);
    let expected = target_scripts(&to);
    if expected.is_empty() || (!from.is_empty() && from != "auto" && from == to) {
        return UntranslatedEvidence::None;
    }
    let normalized = |text: &str| {
        text.chars()
            .filter(|ch| ch.is_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect::<String>()
    };
    let source_key = normalized(source);
    if source_key.is_empty() || source_key != normalized(target) {
        return UntranslatedEvidence::None;
    }
    let words = source.split_whitespace().collect::<Vec<_>>();
    if source.chars().all(|ch| !ch.is_alphabetic())
        || words
            .iter()
            .all(|word| word.contains("://") || word.contains('@') || word.starts_with("www."))
        || source.chars().any(|ch| expected.contains(&script(ch)))
    {
        // Same-script translations, names, numbers and URLs may legitimately be unchanged.
        return UntranslatedEvidence::None;
    }
    let letters = source.chars().filter(|ch| ch.is_alphabetic()).count();
    let latin = source.chars().any(|ch| script(ch) == 6);
    let has_function_word = words.iter().any(|word| {
        matches!(
            word.trim_matches(|ch: char| !ch.is_alphabetic())
                .to_ascii_lowercase()
                .as_str(),
            "a" | "an"
                | "the"
                | "is"
                | "are"
                | "was"
                | "were"
                | "i"
                | "we"
                | "you"
                | "they"
                | "it"
                | "this"
                | "that"
                | "to"
                | "and"
                | "of"
                | "for"
                | "in"
                | "on"
                | "with"
        )
    });
    if letters >= 10 && ((!latin) || (words.len() >= 3 && has_function_word)) {
        UntranslatedEvidence::Strong
    } else {
        UntranslatedEvidence::Weak
    }
}

/// 字幕的起止和人声总有零点几秒的出入
const CUE_EDGE_MS: u64 = 150;
/// 挨着字幕多出来的一截，这么长才算漏了；再短多半只是字幕收得早
const LEFTOVER_MS: u64 = 1_500;
/// 整段都没有字幕的，加起来说了这么久才算；再短多半是咳嗽、应声
const UNCOVERED_MS: u64 = 1_000;
/// 中间停顿不超过这么久，算同一处
const SAME_PLACE_MS: u64 = 2_000;

/// 找出有人说话、却没有字幕的地方。空白字幕也算有字幕，它自己会报“没有文字”。
fn missed_speech(cues: &[QualityCue], speech: &[SpeechSpan]) -> Vec<QualityIssue> {
    struct Place {
        /// 前面有几段字幕。相同就说明两处之间没有隔着字幕
        slot: usize,
        start: u64,
        end: u64,
        spoken: u64,
    }
    // 重叠或首尾相接的并成一段。说得很长的话会被检测器切成几截，也要先接回去
    fn joined(mut spans: Vec<(u64, u64)>) -> Vec<(u64, u64)> {
        spans.sort_unstable();
        let mut result: Vec<(u64, u64)> = Vec::new();
        for (start, end) in spans {
            match result.last_mut() {
                Some(last) if start <= last.1 => last.1 = last.1.max(end),
                _ => result.push((start, end)),
            }
        }
        result
    }

    let covered = joined(
        cues.iter()
            .map(|cue| {
                let end = cue.end_ms.max(cue.start_ms);
                (cue.start_ms.saturating_sub(CUE_EDGE_MS), end + CUE_EDGE_MS)
            })
            .collect(),
    );
    let spoken = joined(
        speech
            .iter()
            .filter(|span| span.end_ms > span.start_ms)
            .map(|span| (span.start_ms, span.end_ms))
            .collect(),
    );

    let mut places: Vec<Place> = Vec::new();
    for (start, end) in spoken {
        let mut slot = covered.partition_point(|cue| cue.1 <= start);
        let mut from = start;
        loop {
            let next = covered.get(slot);
            let to = next.map_or(end, |cue| cue.0.min(end));
            let length = to.saturating_sub(from);
            let uncovered = from == start && to == end;
            if length >= LEFTOVER_MS || (uncovered && length > 0) {
                match places.last_mut() {
                    Some(last) if last.slot == slot && from - last.end <= SAME_PLACE_MS => {
                        last.end = to;
                        last.spoken += length;
                    }
                    _ => places.push(Place {
                        slot,
                        start: from,
                        end: to,
                        spoken: length,
                    }),
                }
            }
            match next {
                Some(cue) if cue.1 < end => {
                    from = cue.1;
                    slot += 1;
                }
                _ => break,
            }
        }
    }

    let mut order: Vec<(u64, usize)> = cues
        .iter()
        .enumerate()
        .map(|(index, cue)| (cue.start_ms, index))
        .collect();
    order.sort_unstable();
    places
        .into_iter()
        .filter(|place| place.spoken >= UNCOVERED_MS)
        .map(|place| {
            let before = order.partition_point(|&(start, _)| start <= place.start);
            QualityIssue {
                cue_index: before.checked_sub(1).map_or(0, |at| order[at].1),
                start_ms: place.start,
                end_ms: place.end,
                code: MISSED_SPEECH.into(),
                value: ((place.end - place.start) as f64 / 100.0).round() / 10.0,
            }
        })
        .collect()
}

/// `speech` 是原声里有人说话的时间；还没听过就传 `None`，不查漏句。
pub fn inspect(
    cues: &[QualityCue],
    from: &str,
    to: &str,
    speech: Option<&[SpeechSpan]>,
) -> QualityReport {
    let mut issues = Vec::new();
    let mut previous_end = 0;
    let mut previous_text = String::new();
    for (index, cue) in cues.iter().enumerate() {
        let mut add = |code: &str, value: f64| {
            issues.push(QualityIssue {
                cue_index: index,
                start_ms: cue.start_ms,
                end_ms: cue.end_ms,
                code: code.into(),
                value,
            })
        };
        let duration = cue.end_ms.saturating_sub(cue.start_ms);
        let texts = std::iter::once(cue.source.as_str()).chain(cue.target.as_deref());
        let mut max_cps: f64 = 0.0;
        let mut overlong = 0;
        for text in texts {
            for line in text.lines() {
                let visible = line.chars().filter(|ch| !ch.is_whitespace()).count();
                let cjk = line.chars().any(|ch| matches!(script(ch), 1..=3));
                let limit = if cjk { 23 } else { 42 };
                if visible > limit {
                    overlong = overlong.max(visible);
                }
                // Measure each language separately, never sum bilingual lines.
                let cps = visible as f64 / (duration as f64 / 1000.0).max(0.001);
                let threshold = if cjk { 12.0 } else { 22.0 };
                if visible > 4 && cps > threshold + 2.0 {
                    max_cps = max_cps.max(cps);
                }
            }
        }
        if duration == 0 {
            add("invalid-time", 0.0);
        } else if duration < 700 {
            add("short-duration", duration as f64);
        }
        if cue.start_ms < previous_end {
            add("overlap", (previous_end - cue.start_ms) as f64);
        }
        if max_cps > 0.0 {
            add("fast-reading", (max_cps * 10.0).round() / 10.0);
        }
        if overlong > 0 {
            add("long-line", overlong as f64);
        }
        if cue.source.trim().is_empty() {
            add("empty", 0.0);
        }
        if cue
            .source
            .chars()
            .chain(cue.target.as_deref().unwrap_or("").chars())
            .any(|ch| ch == '\u{fffd}' || (ch.is_control() && !ch.is_whitespace()))
        {
            add("invalid-text", 0.0);
        }
        if let Some(target) = cue.target.as_deref() {
            if target.trim().is_empty()
                || target.contains("[翻译失败：")
                || untranslated_evidence(&cue.source, target, from, to)
                    == UntranslatedEvidence::Strong
            {
                add("untranslated", 0.0);
            }
        }
        if !previous_text.is_empty()
            && previous_text == cue.source.trim()
            && cue.start_ms.saturating_sub(previous_end) < 1000
        {
            add("repeated", 0.0);
        }
        previous_end = previous_end.max(cue.end_ms);
        previous_text = cue.source.trim().into();
    }
    let affected_cues = issues
        .iter()
        .map(|issue| issue.cue_index)
        .collect::<std::collections::HashSet<_>>()
        .len();
    if let Some(speech) = speech {
        issues.extend(missed_speech(cues, speech));
        issues.sort_by_key(|issue| issue.start_ms);
    }
    QualityReport {
        cue_count: cues.len(),
        affected_cues,
        issues,
        speech_checked: speech.is_some(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_same_script_codes_and_unknown_targets_are_not_hard_failures() {
        for (source, from, to) in [
            ("OpenAI", "en", "zh"),
            ("San Francisco", "en", "zh"),
            ("中华人民共和国", "zh", "ja"),
            ("Bonjour", "fr", "en"),
            ("123.45%", "auto", "zh"),
            ("https://example.com", "en", "zh"),
            ("hello world", "en", "unknown"),
            ("This is unchanged", "en-US", "en-GB"),
        ] {
            assert_ne!(
                untranslated_evidence(source, source, from, to),
                UntranslatedEvidence::Strong,
                "{source}"
            );
        }
        assert_eq!(
            untranslated_evidence(
                "This is a copied sentence.",
                "This is a copied sentence.",
                "auto",
                "zh-CN"
            ),
            UntranslatedEvidence::Strong
        );
        assert_eq!(
            untranslated_evidence("This is a copied sentence.", "这是译文。", "en", "zh"),
            UntranslatedEvidence::None
        );
    }
    #[test]
    fn quality_checks_preserve_bilingual_reading_speed_and_detect_timing() {
        let good = QualityCue {
            start_ms: 1000,
            end_ms: 4000,
            source: "This is a readable sentence.".into(),
            target: Some("这是一句易读的字幕。".into()),
        };
        assert!(inspect(std::slice::from_ref(&good), "en", "zh", None)
            .issues
            .is_empty());
        let broken = QualityCue {
            start_ms: 3500,
            end_ms: 3900,
            source: "This is a very long subtitle line that cannot be read in time.".into(),
            target: Some(String::new()),
        };
        let report = inspect(&[good, broken], "en", "zh", None);
        for code in [
            "overlap",
            "short-duration",
            "long-line",
            "fast-reading",
            "untranslated",
        ] {
            assert!(report.issues.iter().any(|i| i.code == code), "{code}");
        }
        assert_eq!(report.affected_cues, 1);
        assert!(!report.speech_checked);
    }

    fn cue(start_ms: u64, end_ms: u64) -> QualityCue {
        QualityCue {
            start_ms,
            end_ms,
            source: "字幕".into(),
            target: None,
        }
    }
    /// 有人说话却没字幕的几处：（前一条字幕，开始，结束）
    fn missed(cues: &[QualityCue], speech: &[(u64, u64)]) -> Vec<(usize, u64, u64)> {
        let speech: Vec<_> = speech
            .iter()
            .map(|&(start_ms, end_ms)| SpeechSpan { start_ms, end_ms })
            .collect();
        inspect(cues, "zh", "", Some(&speech))
            .issues
            .into_iter()
            .filter(|issue| issue.code == MISSED_SPEECH)
            .map(|issue| (issue.cue_index, issue.start_ms, issue.end_ms))
            .collect()
    }

    #[test]
    fn speech_without_a_cue_is_reported_where_it_happens() {
        let cues = [cue(5_000, 8_000), cue(20_000, 23_000)];
        let speech = [
            (1_000, 3_000),   // 第一条字幕之前
            (5_000, 8_000),   // 有字幕
            (12_000, 15_000), // 两条之间
            (20_000, 23_000),
            (30_000, 34_000), // 最后一条之后
        ];
        assert_eq!(
            missed(&cues, &speech),
            [(0, 1_000, 3_000), (0, 12_000, 15_000), (1, 30_000, 34_000)]
        );

        let speech: Vec<_> = speech
            .iter()
            .map(|&(start_ms, end_ms)| SpeechSpan { start_ms, end_ms })
            .collect();
        let report = inspect(&cues, "zh", "", Some(&speech));
        assert!(report.speech_checked);
        // 漏的话不算在“有几行字幕要检查”里
        assert_eq!(report.affected_cues, 0);
        assert_eq!(report.issues[1].value, 3.0);
        assert!(inspect(&cues, "zh", "", Some(&[])).speech_checked);
    }

    #[test]
    fn loose_cue_timing_and_short_noises_are_not_missed_speech() {
        // 字幕比人声早收 1.4 秒、晚起 1 秒：时间松，不是漏字
        assert!(missed(&[cue(2_000, 6_600)], &[(1_000, 8_000)]).is_empty());
        // 同一口气里后半句真没了
        assert_eq!(
            missed(&[cue(1_000, 4_000)], &[(1_000, 8_000)]),
            [(0, 4_150, 8_000)]
        );
        // 前后都有字幕，中间一大截没有
        assert_eq!(
            missed(&[cue(1_000, 4_000), cue(9_000, 12_000)], &[(1_000, 12_000)]),
            [(0, 4_150, 8_850)]
        );
        // 一声咳嗽
        assert!(missed(&[cue(1_000, 4_000)], &[(9_000, 9_700)]).is_empty());
    }

    #[test]
    fn neighbouring_pieces_become_one_place_but_never_across_a_cue() {
        // 几声短的凑起来说了 1.2 秒；停顿太久的另算一处
        assert_eq!(
            missed(
                &[cue(0, 1_000)],
                &[(5_000, 5_600), (7_000, 7_600), (20_000, 22_000)]
            ),
            [(0, 5_000, 7_600), (0, 20_000, 22_000)]
        );
        // 中间隔着一条字幕，各算各的
        assert_eq!(
            missed(&[cue(6_300, 6_600)], &[(4_000, 6_000), (7_000, 9_000)]),
            [(0, 4_000, 6_000), (0, 7_000, 9_000)]
        );
        // 说得很长的一段被切成首尾相接的两截，仍是一处；空白字幕也算占住了位置
        let mut blank = cue(40_000, 45_000);
        blank.source.clear();
        assert_eq!(
            missed(&[blank], &[(0, 30_000), (30_000, 33_000), (40_000, 45_000)]),
            [(0, 0, 33_000)]
        );
    }

    #[test]
    fn unsorted_overlapping_and_empty_input_do_not_break_the_check() {
        let cues = [cue(10_000, 12_000), cue(1_000, 11_000), cue(5_000, 4_000)];
        assert_eq!(
            missed(&cues, &[(20_000, 22_000), (0, 12_000)]),
            [(0, 20_000, 22_000)]
        );
        assert_eq!(missed(&[], &[(1_000, 3_000)]), [(0, 1_000, 3_000)]);
        assert!(missed(&cues, &[(5_000, 5_000), (9_000, 8_000)]).is_empty());
    }
}
