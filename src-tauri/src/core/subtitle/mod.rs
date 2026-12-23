use serde::{Deserialize, Serialize};
use unicode_segmentation::UnicodeSegmentation;
pub mod quality;
pub mod review;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Cue {
    pub index: u32,
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubtitleTrack {
    pub cues: Vec<Cue>,
}

pub const MIN_CUSTOM_SUBTITLE_WIDTH: i32 = 8;
pub const MAX_CUSTOM_SUBTITLE_WIDTH: i32 = 120;
pub const MAX_SUBTITLE_FILE_BYTES: u64 = 20 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubtitleLengthMode {
    Smart,
    Unlimited,
    Custom(usize),
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct SubtitleResplitStats {
    pub original_cues: usize,
    pub final_cues: usize,
    pub split_cues: usize,
}

pub fn parse_subtitle_length_mode(raw: i32) -> crate::error::Result<SubtitleLengthMode> {
    match raw {
        0 => Ok(SubtitleLengthMode::Smart),
        -1 => Ok(SubtitleLengthMode::Unlimited),
        MIN_CUSTOM_SUBTITLE_WIDTH..=MAX_CUSTOM_SUBTITLE_WIDTH => {
            Ok(SubtitleLengthMode::Custom(raw as usize))
        }
        _ => Err(crate::error::FinalSubError::Validation(
            "字幕最大显示宽度必须是智能(0)、不限(-1)或 8-120".into(),
        )),
    }
}

/// 引擎在 token/词级时间戳上聚合时使用的宽度判定。智能模式直接采用调用方
/// 的原始判断；自定义模式统一采用可见宽度；不限模式只依赖标点、停顿或时长。
pub fn should_break_for_width(text: &str, raw: i32, smart_break: bool) -> bool {
    match parse_subtitle_length_mode(raw).unwrap_or(SubtitleLengthMode::Smart) {
        SubtitleLengthMode::Smart => smart_break,
        SubtitleLengthMode::Unlimited => false,
        SubtitleLengthMode::Custom(limit) => subtitle_visual_width(text) >= limit,
    }
}

/// 追加下一个带时间戳的 token/词之前使用。只有自定义档会提前切分，保证宽度
/// 上限落在真实 token/词边界；智能档继续沿用各引擎原有的追加后判断。
pub fn exceeds_custom_subtitle_width(candidate: &str, raw: i32) -> bool {
    matches!(
        parse_subtitle_length_mode(raw).unwrap_or(SubtitleLengthMode::Smart),
        SubtitleLengthMode::Custom(limit) if subtitle_visual_width(candidate) > limit
    )
}

fn is_wide_codepoint(code: u32) -> bool {
    (0x1100..=0x115f).contains(&code)
        || (0x2e80..=0xa4cf).contains(&code)
        || (0xac00..=0xd7a3).contains(&code)
        || (0xf900..=0xfaff).contains(&code)
        || (0xfe30..=0xfe6f).contains(&code)
        || (0xff00..=0xffe6).contains(&code)
        || (0x1f000..=0x1faff).contains(&code)
}

fn grapheme_width(grapheme: &str) -> usize {
    if grapheme.chars().all(|character| character.is_whitespace()) {
        return 1;
    }
    if grapheme
        .chars()
        .any(|character| is_wide_codepoint(character as u32))
    {
        2
    } else {
        1
    }
}

/// 以用户可见宽度计算字幕长度：CJK、全角字符和 emoji 记 2，其余 grapheme 记 1。
pub fn subtitle_visual_width(text: &str) -> usize {
    UnicodeSegmentation::graphemes(text, true)
        .map(grapheme_width)
        .sum()
}

fn is_preferred_break(grapheme: &str) -> bool {
    grapheme.chars().all(char::is_whitespace)
        || grapheme.chars().last().is_some_and(|character| {
            matches!(
                character,
                '。' | '．'
                    | '.'
                    | '！'
                    | '!'
                    | '？'
                    | '?'
                    | '…'
                    | '，'
                    | ','
                    | '；'
                    | ';'
                    | '、'
                    | '：'
                    | ':'
                    | '—'
                    | '-'
            )
        })
}

/// 将一条没有词级时间戳的字幕按可读宽度拆分。优先在空白/标点后断开，
/// 只有单个词本身超限时才按 grapheme 兜底，不会切坏 emoji 组合。
pub fn split_subtitle_text(text: &str, max_width: usize) -> Vec<String> {
    if max_width == 0 || subtitle_visual_width(text) <= max_width {
        return vec![text.trim().to_string()];
    }
    let graphemes: Vec<&str> = UnicodeSegmentation::graphemes(text, true).collect();
    let mut chunks = Vec::new();
    let mut start = 0usize;

    while start < graphemes.len() {
        while start < graphemes.len() && graphemes[start].chars().all(char::is_whitespace) {
            start += 1;
        }
        if start >= graphemes.len() {
            break;
        }
        let mut width = 0usize;
        let mut end = start;
        let mut preferred_cut = None;
        while end < graphemes.len() {
            let next_width = grapheme_width(graphemes[end]);
            if end > start && width + next_width > max_width {
                break;
            }
            width += next_width;
            end += 1;
            if is_preferred_break(graphemes[end - 1]) {
                preferred_cut = Some(end);
            }
            if width >= max_width {
                break;
            }
        }
        if end == start {
            end = start + 1;
        }
        let cut = if end < graphemes.len() {
            preferred_cut
                .filter(|candidate| *candidate > start)
                .unwrap_or(end)
        } else {
            end
        };
        let chunk = graphemes[start..cut].concat().trim().to_string();
        if !chunk.is_empty() {
            chunks.push(chunk);
        }
        start = cut;
    }

    if chunks.is_empty() {
        vec![text.trim().to_string()]
    } else {
        chunks
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SubtitleScriptKind {
    Cjk,
    Latin,
    Other,
}

fn is_cjk_codepoint(codepoint: u32) -> bool {
    (0x2e80..=0x2fff).contains(&codepoint)
        || (0x3040..=0x30ff).contains(&codepoint)
        || (0x3400..=0x4dbf).contains(&codepoint)
        || (0x4e00..=0x9fff).contains(&codepoint)
        || (0xac00..=0xd7af).contains(&codepoint)
        || (0xf900..=0xfaff).contains(&codepoint)
}

fn subtitle_script_kind(line: &str) -> SubtitleScriptKind {
    let cjk = line
        .chars()
        .filter(|character| is_cjk_codepoint(*character as u32))
        .count();
    let latin = line
        .chars()
        .filter(|character| character.is_ascii_alphabetic())
        .count();
    if cjk == 0 && latin == 0 {
        SubtitleScriptKind::Other
    } else if cjk > 0 {
        // A translated CJK line often keeps Latin product names, acronyms, or
        // model identifiers (for example “Vera Rubin / GPU”). Presence of CJK
        // is therefore a stronger signal than a raw character-count majority.
        SubtitleScriptKind::Cjk
    } else {
        SubtitleScriptKind::Latin
    }
}

fn split_mixed_language_line(line: &str) -> Option<(String, String)> {
    let chars: Vec<char> = line.chars().collect();
    let first_cjk = chars
        .iter()
        .position(|character| is_cjk_codepoint(*character as u32));
    let first_latin = chars
        .iter()
        .position(|character| character.is_ascii_alphabetic());
    match (first_latin, first_cjk) {
        (Some(latin), Some(cjk)) if latin < cjk => {
            let source = chars[..cjk].iter().collect::<String>().trim().to_string();
            let target = chars[cjk..].iter().collect::<String>().trim().to_string();
            if !source.is_empty()
                && !target.is_empty()
                && subtitle_script_kind(&source) == SubtitleScriptKind::Latin
                && subtitle_script_kind(&target) == SubtitleScriptKind::Cjk
            {
                Some((source, target))
            } else {
                None
            }
        }
        (Some(latin), Some(cjk)) if cjk < latin => {
            let target = chars[..latin].iter().collect::<String>().trim().to_string();
            let source = chars[latin..].iter().collect::<String>().trim().to_string();
            if !source.is_empty()
                && !target.is_empty()
                && subtitle_script_kind(&target) == SubtitleScriptKind::Cjk
                && subtitle_script_kind(&source) == SubtitleScriptKind::Latin
            {
                Some((target, source))
            } else {
                None
            }
        }
        _ => None,
    }
}

/// 将一条英文/中文双语 cue 拆成两个语言块，保留原文件中的先后顺序。
/// 返回值不是“固定英文在前”，调用方可据此保持用户选择的 source/target 顺序。
pub fn split_bilingual_text(text: &str) -> Option<(String, String)> {
    let lines: Vec<String> = text
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(ToOwned::to_owned)
        .collect();

    if lines.len() == 1 {
        return split_mixed_language_line(&lines[0]);
    }
    if lines.len() < 2 {
        return None;
    }

    let kinds: Vec<SubtitleScriptKind> = lines
        .iter()
        .map(|line| subtitle_script_kind(line))
        .collect();
    if !kinds.contains(&SubtitleScriptKind::Cjk) || !kinds.contains(&SubtitleScriptKind::Latin) {
        return None;
    }
    let first_kind = kinds
        .iter()
        .copied()
        .find(|kind| matches!(kind, SubtitleScriptKind::Cjk | SubtitleScriptKind::Latin))?;
    let second_kind = match first_kind {
        SubtitleScriptKind::Cjk => SubtitleScriptKind::Latin,
        SubtitleScriptKind::Latin => SubtitleScriptKind::Cjk,
        SubtitleScriptKind::Other => return None,
    };

    let mut first = Vec::new();
    let mut second = Vec::new();
    let mut current = first_kind;
    for (line, kind) in lines.into_iter().zip(kinds) {
        match kind {
            kind if kind == first_kind => {
                first.push(line);
                current = first_kind;
            }
            kind if kind == second_kind => {
                second.push(line);
                current = second_kind;
            }
            SubtitleScriptKind::Other => {
                if current == first_kind {
                    first.push(line);
                } else {
                    second.push(line);
                }
            }
            _ => {}
        }
    }
    if first.is_empty() || second.is_empty() {
        return None;
    }
    Some((first.join("\n"), second.join("\n")))
}

pub fn is_bilingual_text(text: &str) -> bool {
    split_bilingual_text(text).is_some()
}

/// 判断轨道是否应按双语字幕渲染。文件名标记可兼容没有明显拉丁/中日韩字符的旧文件。
pub fn looks_like_bilingual_track(track: &SubtitleTrack, filename_marked: bool) -> bool {
    let pairs = track
        .cues
        .iter()
        .filter(|cue| split_bilingual_text(&cue.text).is_some())
        .count();
    pairs > 0 && (filename_marked || pairs * 2 >= track.cues.len())
}

/// 对段级字幕执行任务级自定义断句。时间按显示宽度比例插值，并保证每条 cue
/// 有正时长、时间轴单调且最后一条精确落在原 cue 的结束时间。
pub fn resplit_track_for_width(
    track: &mut SubtitleTrack,
    raw_width: i32,
) -> crate::error::Result<SubtitleResplitStats> {
    let mode = parse_subtitle_length_mode(raw_width)?;
    let original_cues = track.cues.len();
    let SubtitleLengthMode::Custom(max_width) = mode else {
        return Ok(SubtitleResplitStats {
            original_cues,
            final_cues: original_cues,
            split_cues: 0,
        });
    };

    let mut output = Vec::with_capacity(original_cues);
    let mut split_cues = 0usize;
    for cue in &track.cues {
        let chunks = split_subtitle_text(&cue.text, max_width);
        if chunks.len() <= 1 || cue.end_ms <= cue.start_ms {
            output.push(cue.clone());
            continue;
        }
        let duration = cue.end_ms - cue.start_ms;
        if duration < chunks.len() as u64 {
            // 极短的外部字幕无法为每段分配正时长，保留原 cue 比产生非法时间轴更安全。
            output.push(cue.clone());
            continue;
        }
        split_cues += 1;
        let weights: Vec<u64> = chunks
            .iter()
            .map(|chunk| subtitle_visual_width(chunk).max(1) as u64)
            .collect();
        let total_weight = weights.iter().sum::<u64>().max(1);
        let chunk_count = weights.len();
        let mut cursor = cue.start_ms;
        let mut accumulated = 0u64;
        for (index, (chunk, weight)) in chunks.into_iter().zip(weights).enumerate() {
            accumulated += weight;
            let remaining = (chunk_count.saturating_sub(index + 1)) as u64;
            let end = if index + 1 == chunk_count {
                cue.end_ms
            } else {
                let weighted_offset =
                    (duration as u128 * accumulated as u128 / total_weight as u128) as u64;
                let proposed = cue.start_ms.saturating_add(weighted_offset);
                proposed
                    .min(cue.end_ms.saturating_sub(remaining))
                    .max(cursor + 1)
            };
            output.push(Cue {
                index: 0,
                start_ms: cursor,
                end_ms: end,
                text: chunk,
            });
            cursor = end;
        }
    }
    for (index, cue) in output.iter_mut().enumerate() {
        cue.index = (index + 1) as u32;
    }
    let final_cues = output.len();
    track.cues = output;
    Ok(SubtitleResplitStats {
        original_cues,
        final_cues,
        split_cues,
    })
}

impl SubtitleTrack {
    pub fn new() -> Self {
        Self { cues: Vec::new() }
    }

    pub fn from_srt(srt: &str) -> crate::error::Result<Self> {
        let cues = parse_srt(srt)?;
        Ok(Self { cues })
    }

    pub fn from_vtt(vtt: &str) -> crate::error::Result<Self> {
        Ok(Self {
            cues: parse_vtt(vtt)?,
        })
    }

    pub fn from_ass(ass: &str) -> crate::error::Result<Self> {
        Ok(Self {
            cues: parse_ass(ass)?,
        })
    }

    pub fn from_lrc(lrc: &str) -> crate::error::Result<Self> {
        Ok(Self {
            cues: parse_lrc(lrc)?,
        })
    }

    /// 按显式格式或文件扩展名解析字幕文本。
    pub fn from_format(content: &str, format: &str) -> crate::error::Result<Self> {
        match format.trim().to_lowercase().as_str() {
            "srt" => Self::from_srt(content),
            "vtt" | "webvtt" => Self::from_vtt(content),
            "ass" | "ssa" => Self::from_ass(content),
            "lrc" => Self::from_lrc(content),
            other => Err(crate::error::FinalSubError::Validation(format!(
                "不支持解析的字幕格式：{other}"
            ))),
        }
    }

    pub fn to_srt(&self) -> String {
        serialize_srt(&self.cues)
    }

    pub fn len(&self) -> usize {
        self.cues.len()
    }

    pub fn is_empty(&self) -> bool {
        self.cues.is_empty()
    }

    pub fn to_format(&self, format: &str) -> crate::error::Result<String> {
        match format.to_lowercase().as_str() {
            "srt" => Ok(self.to_srt()),
            "vtt" => Ok(serialize_vtt(&self.cues)),
            "txt" => Ok(serialize_txt(&self.cues)),
            "lrc" => Ok(serialize_lrc(&self.cues)),
            "ass" => Ok(serialize_ass(&self.cues)),
            _ => Err(crate::error::FinalSubError::Validation(format!(
                "不支持的字幕格式：{}",
                format
            ))),
        }
    }
}

impl Default for SubtitleTrack {
    fn default() -> Self {
        Self::new()
    }
}

pub fn format_srt_time(ms: u64) -> String {
    let h = ms / 3_600_000;
    let m = (ms % 3_600_000) / 60_000;
    let s = (ms % 60_000) / 1_000;
    let millis = ms % 1_000;
    format!("{h:02}:{m:02}:{s:02},{millis:03}")
}

pub fn parse_srt_time(raw: &str) -> crate::error::Result<u64> {
    let raw = raw.trim().replace(',', ".");
    let parts: Vec<&str> = raw.split(':').collect();
    let (h, m, s_str) = match parts.len() {
        3 => (
            parse_time_component("hours", parts[0])?,
            parse_time_component("minutes", parts[1])?,
            parts[2],
        ),
        2 => (0, parse_time_component("minutes", parts[0])?, parts[1]),
        1 => (0, 0, parts[0]),
        _ => {
            return Err(crate::error::FinalSubError::Parse(format!(
                "bad time: {raw}"
            )))
        }
    };
    let sec: f64 = s_str
        .parse()
        .map_err(|_| crate::error::FinalSubError::Parse(format!("bad seconds: {s_str}")))?;
    if !sec.is_finite() || sec < 0.0 {
        return Err(crate::error::FinalSubError::Parse(format!(
            "bad seconds: {s_str}"
        )));
    }
    if parts.len() > 1 && sec >= 60.0 {
        return Err(crate::error::FinalSubError::Parse(format!(
            "seconds out of range: {s_str}"
        )));
    }
    if parts.len() > 1 && m >= 60 {
        return Err(crate::error::FinalSubError::Parse(format!(
            "minutes out of range: {m}"
        )));
    }
    let total_ms = h * 3_600_000 + m * 60_000 + (sec * 1000.0).round() as u64;
    Ok(total_ms)
}

fn parse_time_component(name: &str, raw: &str) -> crate::error::Result<u64> {
    raw.parse::<u64>()
        .map_err(|_| crate::error::FinalSubError::Parse(format!("bad {name}: {raw}")))
}

/// 时间行返回起止时间，普通文字返回 `None`；看着像时间但写坏了的返回错误，
/// 免得悄悄丢掉那一条。
fn parse_srt_timing(line: &str) -> Option<crate::error::Result<(u64, u64)>> {
    let (start, rest) = line.split_once("-->")?;
    // 结束时间后面可能带位置参数，只取第一段。
    let end = rest.split_whitespace().next().unwrap_or_default();
    let looks_like_time = |raw: &str| {
        raw.split_whitespace().next().is_some_and(|token| {
            token.contains(':') && token.starts_with(|character: char| character.is_ascii_digit())
        })
    };
    if !looks_like_time(start) && !looks_like_time(end) {
        return None;
    }
    Some(parse_srt_time(start).and_then(|start| Ok((start, parse_srt_time(end)?))))
}

/// 时间行上方的序号在第几行、是多少。和时间行之间隔着空行的数字，只有正好接上
/// 前一条才算序号，否则是前一条字幕的文字。
fn srt_number_above(lines: &[&str], timing_row: usize, expected: u32) -> Option<(usize, u32)> {
    let row = lines[..timing_row]
        .iter()
        .rposition(|line| !line.trim().is_empty())?;
    let number = lines[row].trim().parse().ok()?;
    (row + 1 == timing_row || number == expected).then_some((row, number))
}

/// 逐行找时间行，两条时间行之间就是一条字幕的文字。所以缺序号、缺空行、文字里夹着
/// 空行、时间后面带坐标的文件都能读；没有文字的条目跳过，结束时间不对的补成 2 秒。
/// 校对页的 `srtCues` 用同样的规则，两边要一起改。
pub fn parse_srt(srt: &str) -> crate::error::Result<Vec<Cue>> {
    let parse_error = |message: String| crate::error::FinalSubError::Parse(message);
    let normalized = srt.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = normalized.trim_start_matches('\u{feff}').lines().collect();
    let mut timings = Vec::new();
    for (row, line) in lines.iter().enumerate() {
        if let Some(timing) = parse_srt_timing(line) {
            let (start_ms, end_ms) = timing.map_err(|_| {
                parse_error(format!("第 {} 行的时间写错了：{}", row + 1, line.trim()))
            })?;
            timings.push((row, start_ms, end_ms));
        }
    }
    if timings.is_empty() {
        return Err(parse_error(if normalized.trim().is_empty() {
            "字幕文件是空的".into()
        } else {
            "没有找到字幕的时间行，这可能不是 SRT 字幕".into()
        }));
    }

    let mut cues = Vec::new();
    let mut expected = 1;
    for (position, &(row, start_ms, end_ms)) in timings.iter().enumerate() {
        let number = srt_number_above(&lines, row, expected).map_or(expected, |(_, number)| number);
        expected = number.saturating_add(1);
        let next = timings.get(position + 1);
        let text_end = next.map_or(lines.len(), |&(next_row, ..)| {
            srt_number_above(&lines, next_row, expected).map_or(next_row, |(row, _)| row)
        });
        let text = lines[row + 1..text_end]
            .iter()
            .filter(|line| !line.trim().is_empty())
            .copied()
            .collect::<Vec<_>>()
            .join("\n")
            .trim()
            .to_string();
        if text.is_empty() {
            continue;
        }
        let end_ms = if end_ms > start_ms {
            end_ms
        } else {
            // 补出来的结束时间不压到下一条。
            let next_start = next.map(|next| next.1).filter(|&next| next > start_ms);
            ensure_end_after_start(start_ms, end_ms).min(next_start.unwrap_or(u64::MAX))
        };
        cues.push(Cue {
            index: (cues.len() + 1) as u32,
            start_ms,
            end_ms,
            text,
        });
    }
    if cues.is_empty() {
        return Err(parse_error("字幕文件里没有文字".into()));
    }
    Ok(cues)
}

pub fn serialize_srt(cues: &[Cue]) -> String {
    let mut out = String::new();
    for (i, cue) in cues.iter().enumerate() {
        let idx = i + 1;
        out.push_str(&format!(
            "{idx}\n{} --> {}\n{}\n\n",
            format_srt_time(cue.start_ms),
            format_srt_time(cue.end_ms),
            cue.text
        ));
    }
    out
}

pub fn format_vtt_time(ms: u64) -> String {
    let h = ms / 3_600_000;
    let m = (ms % 3_600_000) / 60_000;
    let s = (ms % 60_000) / 1_000;
    let millis = ms % 1_000;
    format!("{h:02}:{m:02}:{s:02}.{millis:03}")
}

pub fn serialize_vtt(cues: &[Cue]) -> String {
    let mut out = String::from("WEBVTT\n\n");
    for (i, cue) in cues.iter().enumerate() {
        let idx = i + 1;
        out.push_str(&format!(
            "{idx}\n{} --> {}\n{}\n\n",
            format_vtt_time(cue.start_ms),
            format_vtt_time(cue.end_ms),
            cue.text
        ));
    }
    out
}

pub fn serialize_txt(cues: &[Cue]) -> String {
    cues.iter()
        .map(|c| c.text.as_str())
        .collect::<Vec<&str>>()
        .join("\n")
}

pub fn serialize_lrc(cues: &[Cue]) -> String {
    let mut out = String::new();
    for cue in cues {
        let min = cue.start_ms / 60_000;
        let sec = (cue.start_ms % 60_000) / 1000;
        let centis = (cue.start_ms % 1000) / 10;
        out.push_str(&format!("[{min:02}:{sec:02}.{centis:02}]{}\n", cue.text));
    }
    out
}

pub fn format_ass_time(ms: u64) -> String {
    let h = ms / 3_600_000;
    let m = (ms % 3_600_000) / 60_000;
    let s = (ms % 60_000) / 1_000;
    let centis = (ms % 1_000) / 10;
    format!("{h}:{m:02}:{s:02}.{centis:02}")
}

pub fn serialize_ass(cues: &[Cue]) -> String {
    let mut out = String::from(
        "[Script Info]\n\
         ScriptType: v4.00+\n\
         PlayResX: 384\n\
         PlayResY: 288\n\n\
         [V4+ Styles]\n\
         Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n\
         Style: Default,Arial,16,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1\n\n\
         [Events]\n\
         Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    );
    for cue in cues {
        out.push_str(&format!(
            "Dialogue: 0,{},{},Default,,0,0,0,,{}\n",
            format_ass_time(cue.start_ms),
            format_ass_time(cue.end_ms),
            cue.text.replace('\n', "\\N")
        ));
    }
    out
}

/// end 必须晚于 start；外部格式可能给出非法或缺失的 end，统一兜底为 start + 2s。
fn ensure_end_after_start(start_ms: u64, end_ms: u64) -> u64 {
    if end_ms > start_ms {
        end_ms
    } else {
        start_ms + 2000
    }
}

pub fn parse_vtt(vtt: &str) -> crate::error::Result<Vec<Cue>> {
    let normalized = vtt.replace("\r\n", "\n").replace('\r', "\n");
    let mut cues = Vec::new();
    for block in normalized.split("\n\n") {
        let block = block.trim();
        if block.is_empty() || block.starts_with("WEBVTT") {
            continue;
        }
        // NOTE / STYLE / REGION 等元数据块跳过。
        let first = block.lines().next().unwrap_or("");
        if first.starts_with("NOTE") || first.starts_with("STYLE") || first.starts_with("REGION") {
            continue;
        }
        let Some(timing_line) = block.lines().find(|l| l.contains("-->")) else {
            continue;
        };
        let arrow = "-->";
        let arrow_pos = timing_line.find(arrow).unwrap();
        let start_str = timing_line[..arrow_pos].trim();
        // 右侧可能带 cue settings（align/position 等），取第一段。
        let end_str = timing_line[arrow_pos + arrow.len()..]
            .split_whitespace()
            .next()
            .unwrap_or("");
        let start_ms = parse_srt_time(start_str)?;
        let end_ms = ensure_end_after_start(start_ms, parse_srt_time(end_str)?);
        let text = block
            .lines()
            .skip_while(|l| !l.contains("-->"))
            .skip(1)
            .collect::<Vec<&str>>()
            .join("\n")
            .trim()
            .to_string();
        if text.is_empty() {
            continue;
        }
        cues.push(Cue {
            index: (cues.len() + 1) as u32,
            start_ms,
            end_ms,
            text,
        });
    }
    if cues.is_empty() {
        return Err(crate::error::FinalSubError::Parse(
            "no valid VTT cues found".into(),
        ));
    }
    Ok(cues)
}

pub fn parse_ass(ass: &str) -> crate::error::Result<Vec<Cue>> {
    let normalized = ass.replace("\r\n", "\n").replace('\r', "\n");
    let mut cues = Vec::new();
    for line in normalized.lines() {
        let line = line.trim();
        if !line.starts_with("Dialogue:") {
            continue;
        }
        let payload = line.trim_start_matches("Dialogue:").trim_start();
        // 字段：Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text
        // Text 自身可含逗号，故仅按前 9 个逗号切分。
        let parts: Vec<&str> = payload.splitn(10, ',').collect();
        if parts.len() < 10 {
            continue;
        }
        let start_ms = parse_srt_time(parts[1].trim())?;
        let end_ms = ensure_end_after_start(start_ms, parse_srt_time(parts[2].trim())?);
        let text = strip_ass_text(parts[9]);
        if text.is_empty() {
            continue;
        }
        cues.push(Cue {
            index: (cues.len() + 1) as u32,
            start_ms,
            end_ms,
            text,
        });
    }
    if cues.is_empty() {
        return Err(crate::error::FinalSubError::Parse(
            "no valid ASS dialogue lines found".into(),
        ));
    }
    Ok(cues)
}

/// 去除 ASS 行内覆盖标签 `{...}`，并把换行符 `\N` / `\n` 还原为真实换行。
fn strip_ass_text(raw: &str) -> String {
    let mut out = String::new();
    let mut in_brace = false;
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '{' => in_brace = true,
            '}' => in_brace = false,
            '\\' if !in_brace => {
                if let Some(&next) = chars.peek() {
                    if next == 'N' || next == 'n' {
                        chars.next();
                        out.push('\n');
                        continue;
                    }
                }
                out.push('\\');
            }
            _ if !in_brace => out.push(c),
            _ => {}
        }
    }
    out.trim().to_string()
}

pub fn parse_lrc(lrc: &str) -> crate::error::Result<Vec<Cue>> {
    let normalized = lrc.replace("\r\n", "\n").replace('\r', "\n");
    let mut raw: Vec<(u64, String)> = Vec::new();
    for line in normalized.lines() {
        let line = line.trim();
        // 一行可带多个时间标签：[00:01.00][00:05.00]文本
        let mut rest = line;
        let mut stamps = Vec::new();
        while rest.starts_with('[') {
            let Some(close) = rest.find(']') else { break };
            let tag = &rest[1..close];
            // 仅接受形如 mm:ss(.cc) 的时间标签，跳过 [ti:]/[ar:] 等元数据。
            if let Some(colon) = tag.find(':') {
                if tag[..colon].chars().all(|c| c.is_ascii_digit()) && colon > 0 {
                    if let Ok(ms) = parse_srt_time(tag) {
                        stamps.push(ms);
                    }
                }
            }
            rest = rest[close + 1..].trim_start();
        }
        let text = rest.trim().to_string();
        if stamps.is_empty() || text.is_empty() {
            continue;
        }
        for ms in stamps {
            raw.push((ms, text.clone()));
        }
    }
    raw.sort_by_key(|(ms, _)| *ms);
    let mut cues = Vec::new();
    for i in 0..raw.len() {
        let start_ms = raw[i].0;
        let end_ms = raw
            .get(i + 1)
            .map(|(next, _)| *next)
            .filter(|next| *next > start_ms)
            .unwrap_or(start_ms + 4000);
        cues.push(Cue {
            index: (i + 1) as u32,
            start_ms,
            end_ms,
            text: raw[i].1.clone(),
        });
    }
    if cues.is_empty() {
        return Err(crate::error::FinalSubError::Parse(
            "no valid LRC lines found".into(),
        ));
    }
    Ok(cues)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_srt() {
        let input = "1\n00:00:01,000 --> 00:00:03,500\nHello world\n\n2\n00:00:04,000 --> 00:00:06,000\nSecond line\n\n";
        let track = SubtitleTrack::from_srt(input).unwrap();
        assert_eq!(track.len(), 2);
        assert_eq!(track.cues[0].text, "Hello world");
        assert_eq!(track.cues[0].start_ms, 1000);
        assert_eq!(track.cues[0].end_ms, 3500);
        assert_eq!(track.cues[1].text, "Second line");

        let output = track.to_srt();
        assert!(output.contains("00:00:01,000 --> 00:00:03,500"));
        assert!(output.contains("Hello world"));
    }

    #[test]
    fn parse_srt_time_variants() {
        assert_eq!(parse_srt_time("00:00:01,000").unwrap(), 1000);
        assert_eq!(parse_srt_time("00:01:30.500").unwrap(), 90_500);
        assert_eq!(parse_srt_time("1:30:00").unwrap(), 5_400_000);
        assert_eq!(parse_srt_time("90").unwrap(), 90_000);
        assert_eq!(parse_srt_time("01:30.500").unwrap(), 90_500);
    }

    #[test]
    fn parse_srt_time_rejects_invalid_components() {
        assert!(parse_srt_time("xx:01:02,000")
            .unwrap_err()
            .to_string()
            .contains("bad hours"));
        assert!(parse_srt_time("00:yy:02,000")
            .unwrap_err()
            .to_string()
            .contains("bad minutes"));
        assert!(parse_srt_time("00:60:02,000")
            .unwrap_err()
            .to_string()
            .contains("minutes out of range"));
        assert!(parse_srt_time("00:01:60,000")
            .unwrap_err()
            .to_string()
            .contains("seconds out of range"));
        assert!(parse_srt_time("-1")
            .unwrap_err()
            .to_string()
            .contains("bad seconds"));
        assert!(parse_srt_time("NaN")
            .unwrap_err()
            .to_string()
            .contains("bad seconds"));
    }

    #[test]
    fn format_srt_time_values() {
        assert_eq!(format_srt_time(0), "00:00:00,000");
        assert_eq!(format_srt_time(1000), "00:00:01,000");
        assert_eq!(format_srt_time(90_500), "00:01:30,500");
    }

    #[test]
    fn empty_srt() {
        let err = SubtitleTrack::from_srt("").unwrap_err();
        assert!(err.to_string().contains("字幕文件是空的"));
    }

    #[test]
    fn multiline_cue() {
        let input = "1\n00:00:00,000 --> 00:00:02,000\nLine one\nLine two\n\n";
        let track = SubtitleTrack::from_srt(input).unwrap();
        assert_eq!(track.cues[0].text, "Line one\nLine two");
    }

    #[test]
    fn crlf_srt_blocks() {
        let input = "1\r\n00:00:01,000 --> 00:00:02,000\r\nHello\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nWorld\r\n\r\n";
        let track = SubtitleTrack::from_srt(input).unwrap();
        assert_eq!(track.len(), 2);
        assert_eq!(track.cues[0].text, "Hello");
        assert_eq!(track.cues[1].text, "World");
    }

    #[test]
    fn malformed_srt_fails() {
        for (input, expected) in [
            ("not an srt block\nwithout timing\n\n", "没有找到字幕的时间行"),
            ("1\n00:00:01,000 --> 00:00:02,000\n \n", "没有文字"),
            // 时间写坏时报出行号，不悄悄丢掉这一条。
            (
                "1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n00:00:xx,000 --> 00:00:04,000\nBye\n",
                "第 6 行的时间写错了",
            ),
        ] {
            let err = SubtitleTrack::from_srt(input).unwrap_err().to_string();
            assert!(err.contains(expected), "{err}");
        }
    }

    #[test]
    fn one_odd_cue_does_not_fail_the_whole_srt() {
        let read = |srt: &str| -> Vec<(u32, u64, u64, String)> {
            SubtitleTrack::from_srt(srt)
                .unwrap()
                .cues
                .into_iter()
                .map(|cue| (cue.index, cue.start_ms, cue.end_ms, cue.text))
                .collect()
        };
        let cue = |index, start, end, text: &str| (index, start, end, text.to_string());
        let hello = "1\n00:00:01,000 --> 00:00:02,000\nHello\n\n";
        let bye = "3\n00:00:04,000 --> 00:00:05,000\nBye\n\n";
        let first = cue(1, 1_000, 2_000, "Hello");
        let last = |index| cue(index, 4_000, 5_000, "Bye");

        // 起止相同：补 2 秒，但不压到下一条；后面没有字幕时补满 2 秒。
        assert_eq!(
            read(&format!(
                "{hello}2\n00:00:03,000 --> 00:00:03,000\nWorld\n\n{bye}"
            )),
            [first.clone(), cue(2, 3_000, 4_000, "World"), last(3)]
        );
        assert_eq!(
            read("1\n00:00:03,000 --> 00:00:02,000\nWorld"),
            [cue(1, 3_000, 5_000, "World")]
        );
        // 没有文字、只有空格：跳过。
        for empty in ["", " \n", "\n"] {
            assert_eq!(
                read(&format!(
                    "{hello}2\n00:00:03,000 --> 00:00:04,000\n{empty}\n{bye}"
                )),
                [first.clone(), last(2)]
            );
        }
        // 文字里夹空行、时间后面带坐标、缺序号、条目之间缺空行、每行之间都多一个空行。
        for (srt, expected) in [
            (
                format!("1\n00:00:01,000 --> 00:00:02,000\nHello\n\nagain\n\n{bye}"),
                vec![cue(1, 1_000, 2_000, "Hello\nagain"), last(2)],
            ),
            (
                format!("1\n00:00:01,000 --> 00:00:02,000 X1:100 X2:200 Y1:300\nHello\n\n{bye}"),
                vec![first.clone(), last(2)],
            ),
            (
                "\u{feff}00:00:01,000 --> 00:00:02,000\nHello\n\n00:00:04,000 --> 00:00:05,000\nBye"
                    .into(),
                vec![first.clone(), last(2)],
            ),
            (
                "1\n00:00:01,000 --> 00:00:02,000\nHello\n2\n00:00:04,000 --> 00:00:05,000\nBye"
                    .into(),
                vec![first.clone(), last(2)],
            ),
            (
                "1\r\r\n00:00:01,000 --> 00:00:02,000\r\r\nHello\r\r\n\r\r\n2\r\r\n00:00:04,000 --> 00:00:05,000\r\r\nBye\r\r\n"
                    .into(),
                vec![first.clone(), last(2)],
            ),
        ] {
            assert_eq!(read(&srt), expected, "{srt:?}");
        }
        // 文字本身是数字或带箭头，都不能当成序号和时间。
        assert_eq!(
            read("1\n00:00:01,000 --> 00:00:02,000\n2 steps: A --> B\n2024\n\n00:00:04,000 --> 00:00:05,000\n42"),
            [cue(1, 1_000, 2_000, "2 steps: A --> B\n2024"), cue(2, 4_000, 5_000, "42")]
        );
    }

    #[test]
    fn to_format_conversions() {
        let input = "1\n00:00:01,000 --> 00:00:03,500\nHello world\n\n";
        let track = SubtitleTrack::from_srt(input).unwrap();

        let vtt = track.to_format("vtt").unwrap();
        assert!(vtt.contains("WEBVTT"));
        assert!(vtt.contains("00:00:01.000 --> 00:00:03.500"));

        let txt = track.to_format("txt").unwrap();
        assert_eq!(txt, "Hello world");

        let lrc = track.to_format("lrc").unwrap();
        assert!(lrc.contains("[00:01.00]Hello world"));

        let ass = track.to_format("ass").unwrap();
        assert!(ass.contains("[Events]"));
        assert!(ass.contains("Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,Hello world"));
    }

    #[test]
    fn bilingual_srt_keeps_physical_break_and_ass_uses_forced_break() {
        let input = "1\n00:00:01,000 --> 00:00:03,500\nHello world\n你好世界\n\n";
        let track = SubtitleTrack::from_srt(input).unwrap();

        let srt = track.to_format("srt").unwrap();
        assert!(srt.contains("Hello world\n你好世界"));

        let ass = track.to_format("ass").unwrap();
        assert!(ass.contains("Hello world\\N你好世界"));
    }

    #[test]
    fn parse_vtt_basic() {
        let vtt = "WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.500 align:start\nHello world\n\n00:00:04.000 --> 00:00:06.000\nSecond line";
        let track = SubtitleTrack::from_vtt(vtt).unwrap();
        assert_eq!(track.len(), 2);
        assert_eq!(track.cues[0].start_ms, 1000);
        assert_eq!(track.cues[0].end_ms, 3500);
        assert_eq!(track.cues[0].text, "Hello world");
        assert_eq!(track.cues[1].text, "Second line");
    }

    #[test]
    fn parse_vtt_skips_note_blocks() {
        let vtt = "WEBVTT\n\nNOTE this is a comment\n\n00:00:01.000 --> 00:00:02.000\nText";
        let track = SubtitleTrack::from_vtt(vtt).unwrap();
        assert_eq!(track.len(), 1);
        assert_eq!(track.cues[0].text, "Text");
    }

    #[test]
    fn parse_ass_dialogue() {
        let ass = "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,{\\b1}Hello,\\Nworld";
        let track = SubtitleTrack::from_ass(ass).unwrap();
        assert_eq!(track.len(), 1);
        assert_eq!(track.cues[0].start_ms, 1000);
        assert_eq!(track.cues[0].end_ms, 3500);
        // 覆盖标签 {\b1} 去除，\N 转换行，文本内逗号保留。
        assert_eq!(track.cues[0].text, "Hello,\nworld");
    }

    #[test]
    fn parse_lrc_lines() {
        let lrc = "[ti:Song]\n[00:01.00]First line\n[00:05.00]Second line";
        let track = SubtitleTrack::from_lrc(lrc).unwrap();
        assert_eq!(track.len(), 2);
        assert_eq!(track.cues[0].start_ms, 1000);
        assert_eq!(track.cues[0].end_ms, 5000);
        assert_eq!(track.cues[1].start_ms, 5000);
        assert_eq!(track.cues[1].text, "Second line");
    }

    #[test]
    fn from_format_dispatches() {
        let vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi";
        assert_eq!(SubtitleTrack::from_format(vtt, "vtt").unwrap().len(), 1);
        let err = SubtitleTrack::from_format("x", "docx").unwrap_err();
        assert!(err.to_string().contains("不支持解析的字幕格式"));
    }

    #[test]
    fn subtitle_length_mode_accepts_only_supported_values() {
        assert_eq!(
            parse_subtitle_length_mode(0).unwrap(),
            SubtitleLengthMode::Smart
        );
        assert_eq!(
            parse_subtitle_length_mode(-1).unwrap(),
            SubtitleLengthMode::Unlimited
        );
        assert_eq!(
            parse_subtitle_length_mode(8).unwrap(),
            SubtitleLengthMode::Custom(8)
        );
        assert_eq!(
            parse_subtitle_length_mode(120).unwrap(),
            SubtitleLengthMode::Custom(120)
        );
        assert!(parse_subtitle_length_mode(7).is_err());
        assert!(parse_subtitle_length_mode(121).is_err());
    }

    #[test]
    fn visual_width_is_cjk_aware_and_grapheme_safe() {
        assert_eq!(subtitle_visual_width("你A"), 3);
        let family = "👨‍👩‍👧‍👦";
        assert_eq!(
            split_subtitle_text(&format!("{family}{family}"), 2).len(),
            2
        );
    }

    #[test]
    fn bilingual_text_detection_preserves_language_order() {
        assert_eq!(
            split_bilingual_text("Hello world\n你好世界"),
            Some(("Hello world".into(), "你好世界".into()))
        );
        assert_eq!(
            split_bilingual_text("你好世界\nHello world"),
            Some(("你好世界".into(), "Hello world".into()))
        );
        assert_eq!(
            split_bilingual_text("Hello world.你好世界"),
            Some(("Hello world.".into(), "你好世界".into()))
        );
        assert_eq!(
            split_bilingual_text("A GPU company\nVera Rubin 和 Grace Blackwell GPU 芯片"),
            Some((
                "A GPU company".into(),
                "Vera Rubin 和 Grace Blackwell GPU 芯片".into()
            ))
        );
        assert!(split_bilingual_text("one ordinary subtitle\nsecond line").is_none());
    }

    #[test]
    fn bilingual_track_detection_uses_ratio_or_filename_marker() {
        let track = SubtitleTrack {
            cues: vec![
                Cue {
                    index: 1,
                    start_ms: 0,
                    end_ms: 1_000,
                    text: "Hello\n你好".into(),
                },
                Cue {
                    index: 2,
                    start_ms: 1_000,
                    end_ms: 2_000,
                    text: "Only English".into(),
                },
            ],
        };
        assert!(looks_like_bilingual_track(&track, false));
        assert!(looks_like_bilingual_track(&track, true));
    }

    #[test]
    fn custom_resplit_prefers_words_and_preserves_timeline() {
        let mut track = SubtitleTrack {
            cues: vec![Cue {
                index: 7,
                start_ms: 1_000,
                end_ms: 5_000,
                text: "one two three four".into(),
            }],
        };
        let stats = resplit_track_for_width(&mut track, 8).unwrap();
        assert_eq!(stats.split_cues, 1);
        assert!(track.cues.len() >= 2);
        assert_eq!(track.cues.first().unwrap().start_ms, 1_000);
        assert_eq!(track.cues.last().unwrap().end_ms, 5_000);
        assert!(track.cues.windows(2).all(|pair| {
            pair[0].end_ms == pair[1].start_ms && pair[0].end_ms > pair[0].start_ms
        }));
        assert_eq!(
            track
                .cues
                .iter()
                .map(|cue| cue.text.as_str())
                .collect::<Vec<_>>()
                .join(" "),
            "one two three four"
        );
    }

    #[test]
    fn custom_resplit_handles_extreme_timestamps_without_overflow() {
        let mut track = SubtitleTrack {
            cues: vec![Cue {
                index: 1,
                start_ms: 0,
                end_ms: u64::MAX,
                text: "one two three four five six".into(),
            }],
        };
        resplit_track_for_width(&mut track, 8).unwrap();
        assert!(track.cues.len() > 1);
        assert_eq!(track.cues.first().unwrap().start_ms, 0);
        assert_eq!(track.cues.last().unwrap().end_ms, u64::MAX);
        assert!(track
            .cues
            .windows(2)
            .all(|pair| pair[0].end_ms == pair[1].start_ms));
    }
}
