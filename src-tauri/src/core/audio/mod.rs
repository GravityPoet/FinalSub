use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::Duration;

use tokio::process::Command;
use unicode_segmentation::UnicodeSegmentation;

use crate::core::style_presets::{LatinPosition, SubtitleStyle, STYLE_CANVAS_HEIGHT};
use crate::core::subtitle::{
    format_ass_time, looks_like_bilingual_track, split_bilingual_text, subtitle_visual_width, Cue,
    SubtitleTrack, MAX_SUBTITLE_FILE_BYTES,
};

/// 视频重编码方式。`Auto` 只在真实探测通过时使用硬件编码，否则回退到
/// 既有的 libx264；`Hardware` 与 Auto 共享同一套安全回退逻辑。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum VideoEncoderMode {
    Auto,
    #[default]
    Cpu,
    Hardware,
}

impl VideoEncoderMode {
    pub fn parse(value: Option<&str>) -> Result<Self, String> {
        match value.unwrap_or("cpu").trim().to_ascii_lowercase().as_str() {
            "auto" => Ok(Self::Auto),
            "cpu" | "software" | "libx264" => Ok(Self::Cpu),
            "hardware" | "hw" => Ok(Self::Hardware),
            _ => Err("Video encoder mode only supports auto, cpu, or hardware".into()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum HardwareRateMode {
    Cq,
    Bitrate,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HardwareEncoderInfo {
    pub available: bool,
    pub encoder_id: Option<String>,
    pub encoder_label: Option<String>,
    pub rate_mode: Option<HardwareRateMode>,
    pub platform_supported: bool,
}

impl HardwareEncoderInfo {
    fn unavailable(platform_supported: bool) -> Self {
        Self {
            available: false,
            encoder_id: None,
            encoder_label: None,
            rate_mode: None,
            platform_supported,
        }
    }
}

/// 已解析的视频编码参数。只有硬件探测成功时 `hardware` 才为 true；调用方
/// 可以据此在真正执行失败后安全重跑 CPU 编码。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VideoEncoding {
    pub args: Vec<String>,
    pub needs_nv12: bool,
    pub hardware: bool,
    pub encoder_id: String,
}

static HARDWARE_ENCODER_CACHE: tokio::sync::OnceCell<HardwareEncoderInfo> =
    tokio::sync::OnceCell::const_new();

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioExtractPlan {
    pub ffmpeg_bin: String,
    pub args: Vec<String>,
    pub input: String,
    pub output: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BurnInPlan {
    pub ffmpeg_bin: String,
    pub args: Vec<String>,
    pub video_input: String,
    pub subtitle_input: String,
    pub output: String,
}

/// 烧字幕时的全部选择：字幕长什么样，加上画质。
#[derive(Debug, Clone, Default)]
pub struct BurnInStyleOptions {
    pub look: SubtitleStyle,
    pub crf: Option<u8>,
    pub preset: Option<String>,
    /// 画布的宽高比，取自 `PreparedSubtitle::aspect`；0 按 16:9 算
    pub aspect: f32,
}

/// libass 的整块底框：用 BackColour 画底，Shadow 当四周留白，文字描边照常。
/// 样式 3 的底框取自描边，描边为 0 时什么都画不出来。
const BOX_BORDER_STYLE: u8 = 4;
/// 有底框时每行两头各垫一个不换行空格，字才不贴着左右框边。
const BOX_SIDE_SPACE: &str = "\u{a0}";
/// 柔和的影子先加厚再糊开。细笔画直接糊会散成一片淡灰，亮画面上等于没有。
const SOFT_SHADOW_SPREAD: f32 = 0.4;
/// FFmpeg 把单语字幕转成 384x288 画布的 ASS；双语由我们自己写，画布和样式用同一个高。
const SINGLE_PLAY_RES_Y: f32 = 288.0;
const SINGLE_CANVAS_ASPECT: f32 = 384.0 / 288.0;
const BILINGUAL_PLAY_RES_Y: u32 = STYLE_CANVAS_HEIGHT;
/// 左右各留 5% 的安全边，字不贴着画面边缘。
const SAFE_SIDE: f32 = 0.05;
const DEFAULT_ASPECT: f32 = 16.0 / 9.0;
// Netflix timed-text guidance: at most 42 Latin characters or 16 full-width
// characters per line, and two lines for the complete event.
const BILINGUAL_LATIN_MAX_LINE_CHARS: usize = 42;
const BILINGUAL_CJK_MAX_LINE_CHARS: usize = 16;
const NETFLIX_MAX_EVENT_LINES: usize = 2;
const BILINGUAL_MAX_LINES_PER_LANGUAGE: usize = 1;
const BILINGUAL_MIN_EVENT_MS: u64 = 833;
const BILINGUAL_MAX_EVENT_MS: u64 = 7_000;

/// A subtitle path plus an optional generated ASS sidecar. The sidecar is
/// removed automatically after the FFmpeg operation that owns this value.
pub struct PreparedSubtitle {
    path: PathBuf,
    cleanup_path: Option<PathBuf>,
    aspect: f32,
}

impl PreparedSubtitle {
    /// 原样使用这个文件。字幕单独存进视频时用它：字体、位置和换行都由播放器决定。
    pub fn untouched(path: &Path) -> Self {
        Self {
            path: path.to_path_buf(),
            cleanup_path: None,
            aspect: 0.0,
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// 画布该用的宽高比，交给 `BurnInStyleOptions`。
    pub fn aspect(&self) -> f32 {
        self.aspect
    }
}

impl Drop for PreparedSubtitle {
    fn drop(&mut self) {
        if let Some(path) = self.cleanup_path.take() {
            let _ = std::fs::remove_file(path);
        }
    }
}

fn ass_safe_text(text: &str) -> String {
    // ASS uses braces/backslashes for override tags. Replacing these literal
    // characters prevents subtitle text from injecting a tag.
    text.replace('\\', "／")
        .replace('{', "｛")
        .replace('}', "｝")
        .replace('\r', "")
}

fn contains_cjk(text: &str) -> bool {
    text.chars().any(|character| {
        let codepoint = character as u32;
        (0x2e80..=0x2fff).contains(&codepoint)
            || (0x3040..=0x30ff).contains(&codepoint)
            || (0x3400..=0x4dbf).contains(&codepoint)
            || (0x4e00..=0x9fff).contains(&codepoint)
            || (0xac00..=0xd7af).contains(&codepoint)
            || (0xf900..=0xfaff).contains(&codepoint)
    })
}

/// 成片渲染器（FFmpeg + libass）里，一个汉字和小写字母 n 各占字号的几成，逐个字体实测，略取大一点。
/// 西文字体没有汉字，会借苹方来画。名单外的按最宽的宋体、黑体算：宁可早一点换行，也不让字跑出画面。
fn glyph_widths(font_name: &str) -> (f32, f32) {
    match font_name {
        _ if !cfg!(target_os = "macos") => (1.0, 0.61),
        "PingFang SC" | "PingFang TC" | "PingFang HK" => (0.72, 0.4),
        "Arial"
        | "Arial Black"
        | "Helvetica"
        | "Helvetica Neue"
        | "Avenir Next"
        | "Futura"
        | "Impact"
        | "Apple SD Gothic Neo" => (0.72, 0.5),
        "Hannotate SC" | "HanziPen SC" => (0.65, 0.33),
        "Weibei SC" => (0.76, 0.42),
        "Hiragino Sans" => (0.8, 0.51),
        "Hiragino Sans GB" | "Hiragino Mincho ProN" | "Lantinghei SC" => (0.87, 0.54),
        _ => (1.0, 0.61),
    }
}
/// 加粗后西文最多宽这么多倍，汉字不变宽。
const BOLD_LETTER_WIDTH: f32 = 1.1;
/// 空格、i、l 和标点这类窄字，是小写 n 的几成。
const NARROW_LETTER: f32 = 0.65;

/// 一行能放多少字。`width`、字宽和字距用同一把尺子量，跟着画布走。
#[derive(Debug, Clone, Copy)]
struct LineRoom {
    width: f32,
    full_width: f32,
    letter_width: f32,
    letter_spacing: f32,
    /// 双语还要守字数上限：拉丁 42 个字符，中日韩 16 个整字
    readable: bool,
}

impl LineRoom {
    fn new(look: &SubtitleStyle, font_size: f32, canvas_width: f32, readable: bool) -> Self {
        let (full, letter) = glyph_widths(look.font_name.trim());
        let bold = if look.bold { BOLD_LETTER_WIDTH } else { 1.0 };
        let letter_width = letter * font_size * bold;
        let side_spaces = if look.opaque_background {
            2.0 * (NARROW_LETTER * letter_width + look.letter_spacing)
        } else {
            0.0
        };
        Self {
            width: canvas_width * (1.0 - 2.0 * SAFE_SIDE) - side_spaces,
            full_width: full * font_size,
            letter_width,
            letter_spacing: look.letter_spacing,
            readable,
        }
    }

    /// 一个字占一行的几成，按宽度和按字数各算一份。中日韩的行里，字母和数字按半个字算。
    fn share(&self, grapheme: &str, cjk_line: bool) -> (f32, f32) {
        let full = subtitle_visual_width(grapheme) > 1;
        let width = if full {
            self.full_width
        } else {
            // 倍数取苹方、Arial、Helvetica、冬青黑、宋体等字体实测的上沿
            self.letter_width
                * match grapheme.chars().next() {
                    Some(
                        ' ' | 'f' | 'i' | 'j' | 'l' | 'r' | 't' | 'I' | '.' | ',' | ':' | ';' | '!'
                        | '|' | '(' | ')' | '[' | ']' | '-' | '"' | '\'' | '’',
                    ) => NARROW_LETTER,
                    Some('m' | 'w' | 'M' | 'W' | '@' | '%' | '&') => 1.6,
                    Some(character) if character.is_uppercase() => 1.25,
                    _ => 1.0,
                }
        };
        let count = match (self.readable, cjk_line, full) {
            (false, _, _) => 0.0,
            (true, false, _) => 1.0 / BILINGUAL_LATIN_MAX_LINE_CHARS as f32,
            (true, true, true) => 1.0 / BILINGUAL_CJK_MAX_LINE_CHARS as f32,
            (true, true, false) => 0.5 / BILINGUAL_CJK_MAX_LINE_CHARS as f32,
        };
        ((width + self.letter_spacing) / self.width, count)
    }
}

fn ends_clause(grapheme: &str) -> bool {
    grapheme.chars().last().is_some_and(|character| {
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
        )
    })
}

/// 在第 `cut` 个字前换行有多勉强，越小越自然；`None` 表示会切断单词、数字，或让标点落到行首。
fn break_penalty(graphemes: &[&str], cut: usize) -> Option<f32> {
    let is_space = |grapheme: &str| grapheme.chars().all(char::is_whitespace);
    let (before, after) = (graphemes[cut - 1], graphemes[cut]);
    if is_space(before) || is_space(after) {
        let last = graphemes[..cut].iter().rfind(|text| !is_space(text))?;
        return Some(if ends_clause(last) { 0.0 } else { 0.1 });
    }
    const NEVER_FIRST: &str =
        "，。！？；：、）》」』】〉”’…—～,.!?;:)]}%ーぁぃぅぇぉっゃゅょァィゥェォッャュョ々";
    const NEVER_LAST: &str = "（《「『【〈“‘([{$¥￥";
    if NEVER_FIRST.contains(after) || NEVER_LAST.contains(before) {
        return None;
    }
    if ends_clause(before) && (before == "—" || subtitle_visual_width(before) > 1) {
        return Some(0.0);
    }
    // 数字和后面的单位留在一起：“12亿”“2026年”
    let number_and_unit = before.chars().all(|character| character.is_ascii_digit());
    let between_full = subtitle_visual_width(before) > 1 || subtitle_visual_width(after) > 1;
    (between_full && !number_and_unit).then_some(0.2)
}

/// 把一行字幕拆成每行都放得下的几行，尽量一样长，末尾不会单独剩一两个字。
/// 先挑句读，再挑空格，再挑汉字之间；单词和数字只有整个放不下时才切开。
fn split_to_fit(text: &str, room: &LineRoom) -> Vec<String> {
    const FULL_LINE: f32 = 1.001;
    let cjk_line = contains_cjk(text);
    let graphemes: Vec<&str> = UnicodeSegmentation::graphemes(text.trim(), true).collect();
    let mut sums = vec![(0.0f32, 0.0f32)];
    for grapheme in &graphemes {
        let (width, count) = room.share(grapheme, cjk_line);
        let (widths, counts) = sums[sums.len() - 1];
        sums.push((widths + width, counts + count));
    }
    // 这一段占一行的几成：宽度和字数哪个先满就看哪个
    let filled =
        |from: usize, to: usize| (sums[to].0 - sums[from].0).max(sums[to].1 - sums[from].1);
    let mut lines = Vec::new();
    let mut start = 0usize;
    while start < graphemes.len() {
        let rest = filled(start, graphemes.len());
        let mut cut = graphemes.len();
        if rest > FULL_LINE {
            let lines_left = rest.ceil();
            let (even, earliest) = (rest / lines_left, rest - (lines_left - 1.0));
            let mut best = f32::MAX;
            cut = start + 1;
            for next in start + 1..graphemes.len() {
                let used = filled(start, next);
                if used > FULL_LINE {
                    break;
                }
                let score = match break_penalty(&graphemes, next) {
                    // 断得太早，剩下的就得多占一行
                    Some(penalty) if used < earliest => 2.0 + penalty - used,
                    Some(penalty) => penalty + (used - even).abs(),
                    None => 4.0 - used,
                };
                if score <= best {
                    (best, cut) = (score, next);
                }
            }
        }
        lines.push(graphemes[start..cut].concat().trim().to_string());
        start = cut;
        while start < graphemes.len() && graphemes[start].chars().all(char::is_whitespace) {
            start += 1;
        }
    }
    lines
}

fn wrapped_ass_lines(text: &str, room: &LineRoom) -> Vec<String> {
    // Some subtitle exporters use the ASS line-break token inside an SRT/VTT
    // cue. Treat it as a real line break before applying the line limits;
    // literal braces/backslashes are escaped later when serialized.
    let lines: Vec<String> = text
        .replace("\\N", "\n")
        .replace('\r', "")
        .lines()
        .flat_map(|line| split_to_fit(line, room))
        .collect();
    if lines.is_empty() {
        vec![String::new()]
    } else {
        lines
    }
}

fn wrapped_ass_blocks(text: &str, max_lines: usize, room: &LineRoom) -> Vec<Vec<String>> {
    wrapped_ass_lines(text, room)
        .chunks(max_lines.max(1))
        .map(|lines| lines.to_vec())
        .collect()
}

fn render_block_width(lines: &[String]) -> u64 {
    lines
        .iter()
        .map(|line| subtitle_visual_width(line) as u64)
        .max()
        .unwrap_or(1)
        .max(1)
}

fn render_block_for_segment(
    blocks: &[Vec<String>],
    segment_index: usize,
    segment_count: usize,
) -> Vec<String> {
    if blocks.is_empty() {
        return Vec::new();
    }
    if blocks.len() == 1 {
        return blocks[0].clone();
    }
    // Advance at the start of a segment and hold the final block when the two
    // languages need different numbers of segments. This avoids showing the
    // first translated line twice before ever revealing the next one.
    let count = segment_count.max(1);
    let block_index = (((segment_index + 1) * blocks.len()).div_ceil(count))
        .saturating_sub(1)
        .min(blocks.len().saturating_sub(1));
    blocks[block_index].clone()
}

fn split_bilingual_text_for_render(text: &str, force_bilingual: bool) -> Option<(String, String)> {
    if let Some(pair) = split_bilingual_text(text) {
        return Some(pair);
    }
    if !force_bilingual {
        return None;
    }

    // A few ASR/export paths produce a bilingual cue whose two lines contain
    // only punctuation, numbers, or a short token (for example "." / "。").
    // Once the surrounding track is known to be bilingual, preserve those two
    // physical lines as separate lanes instead of collapsing them into one ASS
    // event. Do not guess for arbitrary multiline single-language subtitles.
    let lines: Vec<String> = text
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(ToOwned::to_owned)
        .collect();
    if lines.len() != 2 {
        return None;
    }
    let first_cjk = contains_cjk(&lines[0]);
    let second_cjk = contains_cjk(&lines[1]);
    let first_latin = lines[0]
        .chars()
        .any(|character| character.is_ascii_alphabetic());
    let second_latin = lines[1]
        .chars()
        .any(|character| character.is_ascii_alphabetic());
    let both_same_known_script = (first_cjk && second_cjk) || (first_latin && second_latin);
    if !both_same_known_script {
        Some((lines[0].clone(), lines[1].clone()))
    } else {
        None
    }
}

fn ascii_word_at_start(text: &str) -> Option<&str> {
    text.trim_start()
        .split(|character: char| !character.is_ascii_alphabetic())
        .next()
        .filter(|word| !word.is_empty())
}

fn ascii_word_at_end(text: &str) -> Option<&str> {
    text.trim_end()
        .rsplit(|character: char| !character.is_ascii_alphabetic())
        .next()
        .filter(|word| !word.is_empty())
}

fn is_common_short_english_word(word: &str) -> bool {
    matches!(
        word.to_ascii_lowercase().as_str(),
        "a" | "an"
            | "as"
            | "at"
            | "be"
            | "by"
            | "do"
            | "go"
            | "he"
            | "if"
            | "in"
            | "is"
            | "it"
            | "me"
            | "my"
            | "no"
            | "of"
            | "on"
            | "or"
            | "so"
            | "to"
            | "up"
            | "us"
            | "we"
            | "am"
    )
}

/// Detect the small class of ASR boundaries that cut one English word across
/// two cues. Common short words are excluded so normal phrase boundaries are
/// left intact.
fn looks_like_split_english_word(previous: &str, next: &str) -> bool {
    let Some(previous_word) = ascii_word_at_end(previous) else {
        return false;
    };
    let Some(next_word) = ascii_word_at_start(next) else {
        return false;
    };
    let Some(first) = next_word.chars().next() else {
        return false;
    };
    let previous_trimmed = previous.trim_end();
    let fragment_starts_after_apostrophe = previous_trimmed
        .strip_suffix(previous_word)
        .and_then(|prefix| prefix.chars().last())
        .is_some_and(|character| matches!(character, '\'' | '’'));
    previous_word.len() <= 2
        && previous_word
            .chars()
            .any(|character| character.is_ascii_lowercase())
        && previous_trimmed.ends_with(previous_word)
        && !fragment_starts_after_apostrophe
        && first.is_ascii_lowercase()
        && !is_common_short_english_word(previous_word)
}

fn join_render_language_parts(left: &str, right: &str, force_no_space: bool) -> String {
    let left = left.trim_end();
    let right = right.trim_start();
    if left.is_empty() {
        return right.to_string();
    }
    if right.is_empty() {
        return left.to_string();
    }
    let left_ascii = left
        .chars()
        .last()
        .is_some_and(|character| character.is_ascii_alphanumeric());
    let right_ascii = right
        .chars()
        .next()
        .is_some_and(|character| character.is_ascii_alphanumeric());
    let likely_fragment_boundary = ascii_word_at_end(left)
        .zip(ascii_word_at_start(right))
        .is_some_and(|(left_word, right_word)| {
            left_word.len() <= 2
                && right_word
                    .chars()
                    .next()
                    .is_some_and(|character| character.is_ascii_lowercase())
        });
    if left_ascii && right_ascii && !(force_no_space || likely_fragment_boundary) {
        format!("{left} {right}")
    } else {
        format!("{left}{right}")
    }
}

fn merge_render_bilingual_text(left: &(String, String), right: &(String, String)) -> String {
    format!(
        "{}\n{}",
        join_render_language_parts(&left.0, &right.0, true),
        join_render_language_parts(&left.1, &right.1, false)
    )
}

/// Repair only word-split boundaries for rendering. The user's exported SRT
/// and its original cue timing remain untouched; the generated ASS sidecar is
/// allowed to show the complete word before applying Netflix line limits.
fn coalesce_split_word_cues(track: &SubtitleTrack) -> SubtitleTrack {
    let mut cues: Vec<Cue> = Vec::with_capacity(track.cues.len());
    for cue in &track.cues {
        let should_merge = cues.last().is_some_and(|previous| {
            previous.end_ms <= cue.start_ms
                && cue.start_ms - previous.end_ms <= 120
                && split_bilingual_text_for_render(&previous.text, true)
                    .zip(split_bilingual_text_for_render(&cue.text, true))
                    .is_some_and(|(left, right)| looks_like_split_english_word(&left.0, &right.0))
        });
        if should_merge {
            if let Some(previous) = cues.last_mut() {
                let left = split_bilingual_text_for_render(&previous.text, true);
                let right = split_bilingual_text_for_render(&cue.text, true);
                if let (Some(left), Some(right)) = (left, right) {
                    previous.text = merge_render_bilingual_text(&left, &right);
                    previous.end_ms = previous.end_ms.max(cue.end_ms);
                    continue;
                }
            }
        }
        cues.push(cue.clone());
    }
    SubtitleTrack { cues }
}

/// 双语的一段字幕，`first` 画在上面。
#[derive(Debug, Clone)]
struct BilingualRenderSegment {
    start_ms: u64,
    end_ms: u64,
    first_lines: Vec<String>,
    second_lines: Vec<String>,
    first_is_latin: bool,
}

/// Split an overlong cue into Netflix-sized events without changing the
/// source SRT on disk. A bilingual event uses one line per language, keeping
/// the Netflix two-line maximum for the complete event. If one language needs
/// fewer segments, its nearest block remains visible while the other advances.
fn bilingual_render_segments(
    cue: &Cue,
    force_bilingual: bool,
    layout: &BilingualLayout,
) -> Vec<BilingualRenderSegment> {
    let duration = cue.end_ms.saturating_sub(cue.start_ms).max(1);
    let (first_blocks, second_blocks, first_is_latin) =
        match split_bilingual_text_for_render(&cue.text, force_bilingual) {
            Some((first, second)) => {
                let latin_leads = !contains_cjk(&first);
                let (first, second, first_is_latin) = match layout.latin_position {
                    LatinPosition::Above if !latin_leads => (second, first, true),
                    LatinPosition::Below if latin_leads => (second, first, false),
                    _ => (first, second, latin_leads),
                };
                let blocks = |text: &str, latin: bool| {
                    let room = &layout.lane(latin).room;
                    wrapped_ass_blocks(text, BILINGUAL_MAX_LINES_PER_LANGUAGE, room)
                };
                (
                    blocks(&first, first_is_latin),
                    blocks(&second, !first_is_latin),
                    first_is_latin,
                )
            }
            None => {
                let latin = !contains_cjk(&cue.text);
                let room = &layout.lane(latin).room;
                (
                    wrapped_ass_blocks(&cue.text, NETFLIX_MAX_EVENT_LINES, room),
                    Vec::new(),
                    latin,
                )
            }
        };
    let duration_segment_count = duration
        .saturating_add(BILINGUAL_MAX_EVENT_MS.saturating_sub(1))
        .checked_div(BILINGUAL_MAX_EVENT_MS)
        .unwrap_or(1) as usize;
    let desired_count = first_blocks
        .len()
        .max(second_blocks.len())
        .max(duration_segment_count)
        .max(1);
    // A one-millisecond cue cannot hold an arbitrary number of events. This
    // only affects malformed/very short external files; normal media cues are
    // long enough to retain every wrapped block.
    let segment_count = desired_count.min(duration as usize).max(1);
    let mut selected = Vec::with_capacity(segment_count);
    for index in 0..segment_count {
        let first_lines = render_block_for_segment(&first_blocks, index, segment_count);
        let second_lines = render_block_for_segment(&second_blocks, index, segment_count);
        let weight = render_block_width(&first_lines).max(render_block_width(&second_lines));
        selected.push((first_lines, second_lines, weight));
    }

    let total_weight = selected
        .iter()
        .map(|(_, _, weight)| *weight)
        .sum::<u64>()
        .max(1);
    let min_event = if duration >= BILINGUAL_MIN_EVENT_MS.saturating_mul(segment_count as u64) {
        BILINGUAL_MIN_EVENT_MS
    } else {
        1
    };
    let mut cursor = cue.start_ms;
    let mut accumulated_weight = 0u64;
    selected
        .into_iter()
        .enumerate()
        .map(|(index, (first_lines, second_lines, weight))| {
            accumulated_weight = accumulated_weight.saturating_add(weight);
            let is_last = index + 1 == segment_count;
            let end_ms = if is_last {
                cue.end_ms
            } else {
                let weighted_offset = (duration as u128)
                    .saturating_mul(accumulated_weight as u128)
                    .checked_div(total_weight as u128)
                    .unwrap_or(0) as u64;
                let remaining = (segment_count - index - 1) as u64;
                let latest_end = cue
                    .end_ms
                    .saturating_sub(min_event.saturating_mul(remaining));
                let earliest_end = cursor.saturating_add(min_event).min(cue.end_ms);
                let max_end = cursor
                    .saturating_add(BILINGUAL_MAX_EVENT_MS)
                    .min(cue.end_ms);
                let upper_bound = latest_end.min(max_end).max(earliest_end).min(cue.end_ms);
                cue.start_ms
                    .saturating_add(weighted_offset)
                    .max(earliest_end)
                    .min(upper_bound)
            };
            let segment = BilingualRenderSegment {
                start_ms: cursor,
                end_ms,
                first_lines,
                second_lines,
                first_is_latin,
            };
            cursor = end_ms;
            segment
        })
        .collect()
}

/// 双语里一种语言的字号，和这个字号下一行放得下多少字。
#[derive(Debug, Clone, Copy)]
struct BilingualLane {
    font_size: f32,
    room: LineRoom,
}

/// 双语字幕的版面。画布高固定 720，宽跟着画面真实的宽高比走：
/// 竖屏要是也按 1280 宽来排，字按高度放大之后，长一点的英文就出画了。
struct BilingualLayout {
    canvas_width: f32,
    latin_position: LatinPosition,
    cjk: BilingualLane,
    latin: BilingualLane,
}

impl BilingualLayout {
    fn new(look: &SubtitleStyle, aspect: f32) -> Self {
        let canvas_width = (BILINGUAL_PLAY_RES_Y as f32 * usable_aspect(aspect)).round();
        let lane = |font_size: f32| BilingualLane {
            font_size,
            room: LineRoom::new(look, font_size, canvas_width, true),
        };
        Self {
            canvas_width,
            latin_position: look.latin_position,
            cjk: lane(look.font_size as f32),
            latin: lane(look.font_size as f32 * look.latin_scale as f32 / 100.0),
        }
    }

    fn lane(&self, latin: bool) -> &BilingualLane {
        if latin {
            &self.latin
        } else {
            &self.cjk
        }
    }
}

fn box_side_space(look: &SubtitleStyle) -> &'static str {
    if look.opaque_background {
        BOX_SIDE_SPACE
    } else {
        ""
    }
}

fn usable_aspect(aspect: f32) -> f32 {
    if aspect.is_finite() && aspect > 0.0 {
        aspect.clamp(0.25, 4.0)
    } else {
        DEFAULT_ASPECT
    }
}

/// 把双语字幕写成 ASS：每段一个事件，两种语言在同一块里上下排，底框、对齐和避让都按整块算。
///
/// 这里只管版面和外文那一行的大小、颜色；字体、描边、阴影、底框、位置由 `subtitles_filter`
/// 统一给，单语双语同一套。`aspect` 是正立画面的宽高比。
///
/// `LayoutRes` 要写上：不写的话柔化按视频像素算，同一个样式在 4K 里发硬、在低清里发糊。
pub fn serialize_bilingual_ass(track: &SubtitleTrack, look: &SubtitleStyle, aspect: f32) -> String {
    let layout = BilingualLayout::new(look, aspect);
    let side = (layout.canvas_width * SAFE_SIDE).round();
    let mut out = format!(
        "[Script Info]\nScriptType: v4.00+\nPlayResX: {width}\nPlayResY: {BILINGUAL_PLAY_RES_Y}\nLayoutResX: {width}\nLayoutResY: {BILINGUAL_PLAY_RES_Y}\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,PingFang SC,24,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,{side},{side},30,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n",
        width = layout.canvas_width
    );
    let latin_color = match look.latin_color.trim() {
        "" => String::new(),
        // 透明度跟着正文走，这里只换颜色
        color => format!("\\c&H{}&", &color[color.len() - 6..]),
    };
    let side_space = box_side_space(look);
    let paint = |lines: &[String], latin: bool| {
        let text: Vec<String> = lines
            .iter()
            .map(|line| format!("{side_space}{}{side_space}", ass_safe_text(line)))
            .collect();
        let text = text.join("\\N");
        if latin {
            format!("{{\\fs{}{latin_color}}}{text}", layout.latin.font_size)
        } else {
            format!("{{\\r}}{text}")
        }
    };
    // 两种语言之间垫一行没有字的窄行，行高就是多空出来的距离
    let between = if look.line_gap >= 1.0 {
        format!("\\N{{\\r\\fs{}}}\\h\\N", look.line_gap)
    } else {
        "\\N".into()
    };

    let track_is_bilingual = looks_like_bilingual_track(track, false);
    for cue in &coalesce_split_word_cues(track).cues {
        for segment in bilingual_render_segments(cue, track_is_bilingual, &layout) {
            let mut text = paint(&segment.first_lines, segment.first_is_latin);
            if !segment.second_lines.is_empty() {
                text.push_str(&between);
                text.push_str(&paint(&segment.second_lines, !segment.first_is_latin));
            }
            out.push_str(&format!(
                "Dialogue: 0,{},{},Default,,0,0,0,,{text}\n",
                format_ass_time(segment.start_ms),
                format_ass_time(segment.end_ms),
            ));
        }
    }
    out
}

fn subtitle_format_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("srt")
        .to_ascii_lowercase()
        .as_str()
    {
        "vtt" => "vtt",
        "ass" | "ssa" => "ass",
        "lrc" => "lrc",
        _ => "srt",
    }
}

/// 读入要渲染的字幕，并判断是否按双语排版；认不出时间轴时返回 `None`。
async fn read_render_track(subtitle_path: &Path) -> Result<Option<(SubtitleTrack, bool)>, String> {
    let metadata = tokio::fs::metadata(subtitle_path)
        .await
        .map_err(|error| format!("无法读取字幕文件信息：{error}"))?;
    if metadata.len() > MAX_SUBTITLE_FILE_BYTES {
        return Err(format!(
            "字幕文件超过 {} MB，无法准备渲染",
            MAX_SUBTITLE_FILE_BYTES / (1024 * 1024)
        ));
    }
    let content = tokio::fs::read_to_string(subtitle_path)
        .await
        .map_err(|error| format!("无法读取字幕文件：{error}"))?;
    let Ok(track) = SubtitleTrack::from_format(&content, subtitle_format_for_path(subtitle_path))
    else {
        return Ok(None);
    };
    let filename_marked = subtitle_path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .map(|stem| {
            let lower = stem.to_ascii_lowercase();
            lower.contains("bilingual") || stem.contains("双语")
        })
        .unwrap_or(false);
    let bilingual = looks_like_bilingual_track(&track, filename_marked);
    Ok(Some((track, bilingual)))
}

/// 成片会画出来的一句字幕：`lines` 的每一项是一种语言，双语时有两项。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RenderedCue {
    pub start_ms: u64,
    pub end_ms: u64,
    pub lines: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RenderedSubtitle {
    pub bilingual: bool,
    pub cues: Vec<RenderedCue>,
}

/// FFmpeg 只在空格处自动换行，没有空格的中日文一长就冲出画面两边，所以单语字幕先替它断好行。
/// 有底框时西文也由这里断，每行两头才垫得上空格。带标签的行原样保留；返回有没有改动。
fn wrap_single_track(track: &mut SubtitleTrack, look: &SubtitleStyle, aspect: f32) -> bool {
    let canvas_height = match look.canvas_height {
        0 => SINGLE_PLAY_RES_Y,
        height => height as f32,
    };
    let canvas_width = canvas_height * usable_aspect(aspect);
    let room = LineRoom::new(look, look.font_size as f32, canvas_width, false);
    let mut changed = false;
    for cue in &mut track.cues {
        let lines: Vec<String> = cue
            .text
            .lines()
            .flat_map(|line| {
                let ours = contains_cjk(line) || look.opaque_background;
                if ours && !line.contains(['<', '{']) {
                    split_to_fit(line, &room)
                } else {
                    vec![line.to_string()]
                }
            })
            .collect();
        if lines.len() > cue.text.lines().count() {
            cue.text = lines.join("\n");
            changed = true;
        }
    }
    changed
}

/// 给合成页的画面预览用：断行、分段和双语判断都走成片渲染的同一套规则。
pub async fn rendered_subtitle(
    subtitle_path: &Path,
    look: &SubtitleStyle,
    aspect: f32,
) -> Result<RenderedSubtitle, String> {
    let (mut track, bilingual) = read_render_track(subtitle_path)
        .await?
        .ok_or("字幕文件里没有能识别的时间轴")?;
    // ASS 自带排版，成片直接交给 FFmpeg，不走双语重排，也不替它断行。
    let styled = subtitle_format_for_path(subtitle_path) == "ass";
    let bilingual = bilingual && !styled;
    if !bilingual && !styled {
        wrap_single_track(&mut track, look, aspect);
    }
    let cues = if bilingual {
        let layout = BilingualLayout::new(look, aspect);
        let track_is_bilingual = looks_like_bilingual_track(&track, false);
        coalesce_split_word_cues(&track)
            .cues
            .iter()
            .flat_map(|cue| bilingual_render_segments(cue, track_is_bilingual, &layout))
            .map(|segment| RenderedCue {
                start_ms: segment.start_ms,
                end_ms: segment.end_ms,
                lines: [segment.first_lines, segment.second_lines]
                    .into_iter()
                    .filter(|lines| !lines.is_empty())
                    .map(|lines| lines.join("\n"))
                    .collect(),
            })
            .collect()
    } else {
        track
            .cues
            .into_iter()
            .map(|cue| RenderedCue {
                start_ms: cue.start_ms,
                end_ms: cue.end_ms,
                lines: vec![cue.text],
            })
            .collect()
    };
    Ok(RenderedSubtitle { bilingual, cues })
}

/// Prepare a subtitle path for deterministic rendering. ASS files and
/// single-language files whose lines already fit are returned untouched.
/// Bilingual files receive a temporary ASS sidecar, and single-language files
/// with overlong CJK lines a re-wrapped copy; both are deleted when the
/// returned guard is dropped.
pub async fn prepare_subtitle_for_render(
    ffmpeg_bin: &Path,
    video_path: &Path,
    subtitle_path: &Path,
    temp_dir: &Path,
    look: &SubtitleStyle,
) -> Result<PreparedSubtitle, String> {
    let format = subtitle_format_for_path(subtitle_path);
    if format == "ass" {
        return Ok(PreparedSubtitle::untouched(subtitle_path));
    }

    // Keep the existing FFmpeg error/reporting path for malformed external
    // subtitle files instead of changing import semantics.
    let Some((mut track, bilingual)) = read_render_track(subtitle_path).await? else {
        return Ok(PreparedSubtitle::untouched(subtitle_path));
    };
    let aspect = probe_frame_aspect(ffmpeg_bin, video_path).await;
    // 字幕里写死的坐标是按 FFmpeg 那张 4:3 的画布写的，有坐标就不能换画布
    let placed = track
        .cues
        .iter()
        .any(|cue| cue.text.contains("\\pos(") || cue.text.contains("\\move("));
    let canvas_aspect = if placed { SINGLE_CANVAS_ASPECT } else { aspect };
    let (extension, content) = if bilingual {
        ("ass", serialize_bilingual_ass(&track, look, aspect))
    } else if wrap_single_track(&mut track, look, aspect) || look.opaque_background {
        let side_space = box_side_space(look);
        for cue in &mut track.cues {
            let lines: Vec<String> = cue
                .text
                .lines()
                .map(|line| format!("{side_space}{line}{side_space}"))
                .collect();
            cue.text = lines.join("\n");
        }
        // 沿用原来的格式，文字里的标签才还是原来的意思；歌词格式一行一句，改写成 SRT。
        let extension = if format == "vtt" { "vtt" } else { "srt" };
        let content = track
            .to_format(extension)
            .map_err(|error| error.to_string())?;
        (extension, content)
    } else {
        let mut prepared = PreparedSubtitle::untouched(subtitle_path);
        prepared.aspect = canvas_aspect;
        return Ok(prepared);
    };

    tokio::fs::create_dir_all(temp_dir)
        .await
        .map_err(|error| format!("无法创建字幕渲染临时目录：{error}"))?;
    let id = uuid::Uuid::new_v4().to_string();
    let sidecar_path = temp_dir.join(format!("finalsub-render-{id}.{extension}"));
    let partial_path = temp_dir.join(format!("finalsub-render-{id}.{extension}.part"));
    if let Err(error) = tokio::fs::write(&partial_path, content).await {
        let _ = tokio::fs::remove_file(&partial_path).await;
        return Err(format!("无法写入字幕渲染文件：{error}"));
    }
    if let Err(error) = tokio::fs::rename(&partial_path, &sidecar_path).await {
        let _ = tokio::fs::remove_file(&partial_path).await;
        return Err(format!("无法提交字幕渲染文件：{error}"));
    }
    Ok(PreparedSubtitle {
        path: sidecar_path.clone(),
        cleanup_path: Some(sidecar_path),
        aspect: canvas_aspect,
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum ComposeAudioMode {
    #[default]
    Keep,
    Replace,
    Mix,
    AddTrack,
}

impl ComposeAudioMode {
    pub fn parse(value: Option<&str>) -> Result<Self, String> {
        match value.unwrap_or("keep").trim() {
            "keep" => Ok(Self::Keep),
            "replace" => Ok(Self::Replace),
            "mix" => Ok(Self::Mix),
            "add-track" | "addTrack" => Ok(Self::AddTrack),
            _ => Err("Audio mode only supports keep, replace, mix, or add-track".into()),
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct ComposeOptions {
    pub soft_subtitle: bool,
    pub audio_mode: ComposeAudioMode,
    /// 已解析的视频编码参数；`None` 保持历史 CPU 编码行为。
    pub video_encoding: Option<VideoEncoding>,
    pub audio_path: Option<String>,
    pub subtitle_language: Option<String>,
    pub subtitle_title: Option<String>,
    pub audio_language: Option<String>,
    pub audio_title: Option<String>,
    pub original_audio_tracks: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FfmpegProgress {
    pub phase: String,
    pub percent: Option<f32>,
    pub message: String,
}

fn hardware_encoder_candidates() -> &'static [&'static str] {
    if cfg!(target_os = "macos") {
        &["h264_videotoolbox"]
    } else if cfg!(target_os = "windows") {
        &["h264_nvenc", "h264_qsv"]
    } else {
        &[]
    }
}

fn hardware_encoder_label(encoder_id: &str) -> &'static str {
    match encoder_id {
        "h264_videotoolbox" => "VideoToolbox",
        "h264_nvenc" => "NVIDIA NVENC",
        "h264_qsv" => "Intel QSV",
        _ => "Hardware encoder",
    }
}

fn hardware_cq_args(encoder_id: &str, quality: u8) -> Option<Vec<String>> {
    let quality = quality.to_string();
    match encoder_id {
        "h264_videotoolbox" => Some(vec![
            "-c:v".into(),
            encoder_id.into(),
            "-q:v".into(),
            quality,
            "-realtime".into(),
            "0".into(),
        ]),
        "h264_nvenc" => Some(vec![
            "-c:v".into(),
            encoder_id.into(),
            "-rc".into(),
            "vbr".into(),
            "-cq".into(),
            quality,
            "-b:v".into(),
            "0".into(),
            "-preset".into(),
            "p5".into(),
        ]),
        "h264_qsv" => Some(vec![
            "-c:v".into(),
            encoder_id.into(),
            "-global_quality".into(),
            quality,
        ]),
        _ => None,
    }
}

fn videotoolbox_bitrate_args(target: u64, maxrate: u64, bufsize: u64) -> Vec<String> {
    vec![
        "-c:v".into(),
        "h264_videotoolbox".into(),
        "-b:v".into(),
        target.to_string(),
        "-maxrate".into(),
        maxrate.to_string(),
        "-bufsize".into(),
        bufsize.to_string(),
        "-realtime".into(),
        "0".into(),
    ]
}

async fn probe_encoder(ffmpeg_bin: &Path, args: &[String]) -> bool {
    let mut command_args = vec![
        "-hide_banner".into(),
        "-f".into(),
        "lavfi".into(),
        "-i".into(),
        "color=black:s=640x360:d=0.1".into(),
        "-vf".into(),
        "format=nv12".into(),
    ];
    command_args.extend(args.iter().cloned());
    command_args.extend(["-f".into(), "null".into(), "-".into()]);

    let mut command = Command::new(ffmpeg_bin);
    command.args(command_args).kill_on_drop(true);
    let result = tokio::time::timeout(Duration::from_secs(15), command.output()).await;
    matches!(result, Ok(Ok(output)) if output.status.success())
}

async fn detect_hardware_encoder(ffmpeg_bin: &Path) -> HardwareEncoderInfo {
    let candidates = hardware_encoder_candidates();
    if candidates.is_empty() {
        return HardwareEncoderInfo::unavailable(false);
    }

    for encoder_id in candidates {
        // 取中高质量档做真实试编码；只检查参数/驱动能否跑通，正式质量由
        // resolve_video_encoding 根据用户的 CRF 映射。
        let cq = if *encoder_id == "h264_videotoolbox" {
            58
        } else {
            21
        };
        if let Some(args) = hardware_cq_args(encoder_id, cq) {
            if probe_encoder(ffmpeg_bin, &args).await {
                return HardwareEncoderInfo {
                    available: true,
                    encoder_id: Some((*encoder_id).to_string()),
                    encoder_label: Some(hardware_encoder_label(encoder_id).to_string()),
                    rate_mode: Some(HardwareRateMode::Cq),
                    platform_supported: true,
                };
            }
        }

        // Intel Mac 的部分 VideoToolbox 驱动不接受 -q:v；码率模式仍可用。
        if *encoder_id == "h264_videotoolbox"
            && probe_encoder(
                ffmpeg_bin,
                &videotoolbox_bitrate_args(2_000_000, 3_000_000, 4_000_000),
            )
            .await
        {
            return HardwareEncoderInfo {
                available: true,
                encoder_id: Some((*encoder_id).to_string()),
                encoder_label: Some(hardware_encoder_label(encoder_id).to_string()),
                rate_mode: Some(HardwareRateMode::Bitrate),
                platform_supported: true,
            };
        }
    }

    HardwareEncoderInfo::unavailable(true)
}

/// 获取本次应用会话的硬件编码能力。探测只执行一次，避免每次合成或打开
/// 设置页都启动 FFmpeg；不把结果持久化，防止用户更换驱动后使用过期能力。
pub async fn get_hardware_encoder_info(ffmpeg_bin: &Path) -> HardwareEncoderInfo {
    let ffmpeg_bin = ffmpeg_bin.to_path_buf();
    HARDWARE_ENCODER_CACHE
        .get_or_init(|| async move { detect_hardware_encoder(&ffmpeg_bin).await })
        .await
        .clone()
}

fn cpu_video_encoding(style: &BurnInStyleOptions) -> VideoEncoding {
    VideoEncoding {
        args: vec![
            "-c:v".into(),
            "libx264".into(),
            "-crf".into(),
            style.crf.unwrap_or(20).to_string(),
            "-preset".into(),
            style.preset.as_deref().unwrap_or("medium").into(),
        ],
        needs_nv12: false,
        hardware: false,
        encoder_id: "libx264".into(),
    }
}

pub fn cpu_video_encoding_for_style(style: &BurnInStyleOptions) -> VideoEncoding {
    cpu_video_encoding(style)
}

fn parse_video_probe(stderr: &str) -> (u32, u32, f64) {
    let mut width = 0;
    let mut height = 0;
    // 文件里附带的封面图也算一条视频轨，跳过
    for line in stderr
        .lines()
        .filter(|line| line.contains("Video:") && !line.contains("(attached pic)"))
    {
        for token in line.split(',') {
            let token = token.trim();
            let Some((left, right)) = token.split_once('x') else {
                continue;
            };
            let right = right.split_whitespace().next().unwrap_or_default();
            if let (Ok(candidate_width), Ok(candidate_height)) =
                (left.parse::<u32>(), right.parse::<u32>())
            {
                if candidate_width > 0 && candidate_height > 0 {
                    width = candidate_width;
                    height = candidate_height;
                    break;
                }
            }
        }
        if width > 0 && height > 0 {
            break;
        }
    }
    let duration = parse_duration_ms(stderr)
        .map(|value| value as f64 / 1000.0)
        .unwrap_or(0.0);
    (width, height, duration)
}

/// 画面立起来之后的宽和高。手机竖拍的视频存的是横的，靠旋转标记转正，FFmpeg 合成前也会先转。
pub fn upright_dimensions(stderr: &str, width: u32, height: u32) -> (u32, u32) {
    let turned = stderr
        .lines()
        .find_map(|line| line.split_once("displaymatrix: rotation of "))
        .and_then(|(_, rest)| rest.split_whitespace().next()?.parse::<f32>().ok())
        .is_some_and(|degrees| (degrees.abs().rem_euclid(180.0) - 90.0).abs() < 45.0);
    if turned {
        (height, width)
    } else {
        (width, height)
    }
}

async fn probe_video(ffmpeg_bin: &Path, video_path: &Path) -> String {
    let mut command = Command::new(ffmpeg_bin);
    command
        .args(["-hide_banner", "-i"])
        .arg(video_path)
        .kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(10), command.output()).await;
    match output {
        Ok(Ok(output)) => String::from_utf8_lossy(&output.stderr).into_owned(),
        _ => String::new(),
    }
}

/// 画面的宽高比；读不出来时按 16:9 算。
async fn probe_frame_aspect(ffmpeg_bin: &Path, video_path: &Path) -> f32 {
    let stderr = probe_video(ffmpeg_bin, video_path).await;
    let (width, height, _) = parse_video_probe(&stderr);
    if width == 0 || height == 0 {
        return DEFAULT_ASPECT;
    }
    let (width, height) = upright_dimensions(&stderr, width, height);
    width as f32 / height as f32
}

fn clamp_bitrate(value: f64, height: u32) -> u64 {
    let (min, max) = if height >= 1_800 {
        (4_000_000.0, 50_000_000.0)
    } else if height >= 900 {
        (1_500_000.0, 16_000_000.0)
    } else if height > 0 {
        (500_000.0, 8_000_000.0)
    } else {
        (800_000.0, 16_000_000.0)
    };
    value.round().clamp(min, max) as u64
}

fn videotoolbox_quality(crf: u8) -> u8 {
    // VideoToolbox 的 q:v 量纲与 CRF 相反：数值越大画质越好。把现有
    // 0–51 CRF 控件映射到稳定的 35–75 区间，保留用户对质量的直觉。
    (75_i32 - i32::from(crf)).clamp(35, 75) as u8
}

fn videotoolbox_bitrate_factor(crf: u8) -> f64 {
    if crf <= 18 {
        1.0
    } else if crf <= 23 {
        1.0 - (f64::from(crf - 18) * 0.07)
    } else {
        (0.65 - f64::from(crf - 23) * 0.012).clamp(0.35, 0.65)
    }
}

/// 按用户选项解析本次合成的视频编码器。硬件能力不可用时返回 CPU
/// 方案，不让“启用硬件”把任务变成不可用状态。
pub async fn resolve_video_encoding(
    ffmpeg_bin: &Path,
    mode: VideoEncoderMode,
    style: &BurnInStyleOptions,
    video_path: &Path,
) -> VideoEncoding {
    let cpu = || cpu_video_encoding(style);
    if mode == VideoEncoderMode::Cpu {
        return cpu();
    }

    let info = get_hardware_encoder_info(ffmpeg_bin).await;
    let Some(encoder_id) = info.encoder_id.as_deref() else {
        return cpu();
    };
    let crf = style.crf.unwrap_or(20);

    if info.rate_mode == Some(HardwareRateMode::Bitrate) {
        let (_, height, duration) = parse_video_probe(&probe_video(ffmpeg_bin, video_path).await);
        let size = std::fs::metadata(video_path)
            .map(|metadata| metadata.len())
            .unwrap_or(0);
        if size == 0 || duration <= 0.0 {
            return cpu();
        }
        let source_bitrate = size as f64 * 8.0 / duration;
        let target = clamp_bitrate(
            source_bitrate * 0.85 * videotoolbox_bitrate_factor(crf),
            height,
        );
        return VideoEncoding {
            args: videotoolbox_bitrate_args(target, target * 3 / 2, target * 2),
            needs_nv12: true,
            hardware: true,
            encoder_id: encoder_id.to_string(),
        };
    }

    let quality = if encoder_id == "h264_videotoolbox" {
        videotoolbox_quality(crf)
    } else {
        crf.clamp(1, 51)
    };
    let Some(args) = hardware_cq_args(encoder_id, quality) else {
        return cpu();
    };
    VideoEncoding {
        args,
        needs_nv12: true,
        hardware: true,
        encoder_id: encoder_id.to_string(),
    }
}

pub fn audio_extract_plan(
    ffmpeg_bin: &str,
    video_path: &str,
    output_path: &str,
) -> AudioExtractPlan {
    AudioExtractPlan {
        ffmpeg_bin: ffmpeg_bin.to_string(),
        args: vec![
            "-i".into(),
            video_path.to_string(),
            "-vn".into(),
            "-acodec".into(),
            "pcm_s16le".into(),
            "-ar".into(),
            "16000".into(),
            "-ac".into(),
            "1".into(),
            "-y".into(),
            output_path.to_string(),
        ],
        input: video_path.to_string(),
        output: output_path.to_string(),
    }
}

pub fn subtitle_burn_in_plan(
    ffmpeg_bin: &str,
    video_path: &str,
    subtitle_path: &str,
    output_path: &str,
    style: BurnInStyleOptions,
) -> BurnInPlan {
    let subtitles_filter = subtitles_filter(subtitle_path, &style.look, style.aspect);
    let crf = style.crf.unwrap_or(20).to_string();
    let preset = style.preset.as_deref().unwrap_or("medium");

    BurnInPlan {
        ffmpeg_bin: ffmpeg_bin.to_string(),
        args: vec![
            "-i".into(),
            video_path.to_string(),
            "-vf".into(),
            subtitles_filter,
            "-c:v".into(),
            "libx264".into(),
            "-crf".into(),
            crf,
            "-preset".into(),
            preset.into(),
            "-c:a".into(),
            "copy".into(),
            "-y".into(),
            output_path.to_string(),
        ],
        video_input: video_path.to_string(),
        subtitle_input: subtitle_path.to_string(),
        output: output_path.to_string(),
    }
}

pub fn extract_audio_args(video_path: &str, output_path: &str) -> Vec<String> {
    vec![
        "-i".into(),
        video_path.into(),
        "-vn".into(),
        "-acodec".into(),
        "pcm_s16le".into(),
        "-ar".into(),
        "16000".into(),
        "-ac".into(),
        "1".into(),
        "-y".into(),
        output_path.into(),
    ]
}

pub fn burn_in_args(
    video_path: &str,
    subtitle_path: &str,
    output_path: &str,
    style: &BurnInStyleOptions,
) -> Vec<String> {
    burn_in_args_with_encoding(video_path, subtitle_path, output_path, style, None)
}

/// 只做开头 `seconds` 秒，用来试看效果。
pub fn burn_in_preview_args(
    video_path: &str,
    subtitle_path: &str,
    output_path: &str,
    style: &BurnInStyleOptions,
    seconds: u32,
) -> Vec<String> {
    let mut args = burn_in_args(video_path, subtitle_path, output_path, style);
    let output_at = args.len() - 1;
    args.splice(
        output_at..output_at,
        ["-t".to_string(), seconds.to_string()],
    );
    args
}

pub fn burn_in_args_with_encoding(
    video_path: &str,
    subtitle_path: &str,
    output_path: &str,
    style: &BurnInStyleOptions,
    encoding: Option<&VideoEncoding>,
) -> Vec<String> {
    let subtitles_filter = subtitles_filter(subtitle_path, &style.look, style.aspect);
    let subtitles_filter = encoded_subtitle_filter(subtitles_filter, encoding);
    let mut args = vec![
        "-i".into(),
        video_path.into(),
        "-vf".into(),
        subtitles_filter,
    ];
    push_h264_args(&mut args, style, encoding);
    args.extend([
        "-c:a".into(),
        "copy".into(),
        "-y".into(),
        output_path.into(),
    ]);
    args
}

pub fn compose_requires_mkv(soft_subtitle: bool, audio_mode: ComposeAudioMode) -> bool {
    soft_subtitle || audio_mode == ComposeAudioMode::AddTrack
}

pub fn compose_args(
    video_path: &str,
    subtitle_path: &str,
    output_path: &str,
    style: &BurnInStyleOptions,
    options: &ComposeOptions,
) -> Result<Vec<String>, String> {
    if options.audio_mode == ComposeAudioMode::Keep && !options.soft_subtitle {
        return Ok(burn_in_args_with_encoding(
            video_path,
            subtitle_path,
            output_path,
            style,
            options.video_encoding.as_ref(),
        ));
    }

    let output_extension = std::path::Path::new(output_path)
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if compose_requires_mkv(options.soft_subtitle, options.audio_mode) && output_extension != "mkv"
    {
        return Err("Soft subtitles and dual audio tracks require an MKV output".into());
    }

    let audio_path = match options.audio_mode {
        ComposeAudioMode::Keep => None,
        ComposeAudioMode::Replace | ComposeAudioMode::Mix | ComposeAudioMode::AddTrack => Some(
            options
                .audio_path
                .as_deref()
                .filter(|path| !path.trim().is_empty())
                .ok_or_else(|| "The selected audio mode requires an audio file".to_string())?,
        ),
    };
    if options.audio_mode == ComposeAudioMode::Mix && options.original_audio_tracks == 0 {
        return Err("The source video has no audio track to mix".into());
    }

    let mut args = vec!["-i".into(), video_path.into()];
    if let Some(path) = audio_path {
        args.extend(["-i".into(), path.into()]);
    }
    if options.soft_subtitle {
        args.extend(["-i".into(), subtitle_path.into()]);
    }

    if options.soft_subtitle {
        let subtitle_input = if audio_path.is_some() { 2 } else { 1 };
        match options.audio_mode {
            ComposeAudioMode::Keep => {
                args.extend([
                    "-map".into(),
                    "0:v:0".into(),
                    "-map".into(),
                    "0:a?".into(),
                    "-map".into(),
                    format!("{subtitle_input}:0"),
                    "-c:v".into(),
                    "copy".into(),
                    "-c:a".into(),
                    "copy".into(),
                ]);
            }
            ComposeAudioMode::Replace => {
                args.extend([
                    "-map".into(),
                    "0:v:0".into(),
                    "-map".into(),
                    "1:a:0".into(),
                    "-map".into(),
                    format!("{subtitle_input}:0"),
                    "-c:v".into(),
                    "copy".into(),
                ]);
                push_aac_args(&mut args, None);
                push_audio_metadata(&mut args, 0, options, true);
            }
            ComposeAudioMode::Mix => {
                args.extend([
                    "-filter_complex".into(),
                    duck_mix_filter(None),
                    "-map".into(),
                    "0:v:0".into(),
                    "-map".into(),
                    "[mixed]".into(),
                    "-map".into(),
                    format!("{subtitle_input}:0"),
                    "-c:v".into(),
                    "copy".into(),
                ]);
                push_aac_args(&mut args, None);
                push_audio_metadata(&mut args, 0, options, true);
            }
            ComposeAudioMode::AddTrack => {
                let audio_index = options.original_audio_tracks;
                args.extend([
                    "-map".into(),
                    "0:v:0".into(),
                    "-map".into(),
                    "0:a?".into(),
                    "-map".into(),
                    "1:a:0".into(),
                    "-map".into(),
                    format!("{subtitle_input}:0"),
                    "-c:v".into(),
                    "copy".into(),
                    "-c:a".into(),
                    "copy".into(),
                ]);
                push_aac_args(&mut args, Some(audio_index));
                push_audio_metadata(&mut args, audio_index, options, false);
            }
        }

        let subtitle_codec = match std::path::Path::new(subtitle_path)
            .extension()
            .and_then(|extension| extension.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref()
        {
            Some("ass" | "ssa") => "ass",
            _ => "srt",
        };
        args.extend(["-c:s".into(), subtitle_codec.into()]);
        push_subtitle_metadata(&mut args, options);
    } else {
        let subtitle_filter = encoded_subtitle_filter(
            subtitles_filter(subtitle_path, &style.look, style.aspect),
            options.video_encoding.as_ref(),
        );
        match options.audio_mode {
            ComposeAudioMode::Keep => unreachable!("handled above"),
            ComposeAudioMode::Replace => {
                args.extend([
                    "-vf".into(),
                    subtitle_filter,
                    "-map".into(),
                    "0:v:0".into(),
                    "-map".into(),
                    "1:a:0".into(),
                ]);
                push_h264_args(&mut args, style, options.video_encoding.as_ref());
                push_aac_args(&mut args, None);
                push_audio_metadata(&mut args, 0, options, true);
            }
            ComposeAudioMode::Mix => {
                args.extend([
                    "-filter_complex".into(),
                    duck_mix_filter(Some(&subtitle_filter)),
                    "-map".into(),
                    "[video]".into(),
                    "-map".into(),
                    "[mixed]".into(),
                ]);
                push_h264_args(&mut args, style, options.video_encoding.as_ref());
                push_aac_args(&mut args, None);
                push_audio_metadata(&mut args, 0, options, true);
            }
            ComposeAudioMode::AddTrack => {
                let audio_index = options.original_audio_tracks;
                args.extend([
                    "-vf".into(),
                    subtitle_filter,
                    "-map".into(),
                    "0:v:0".into(),
                    "-map".into(),
                    "0:a?".into(),
                    "-map".into(),
                    "1:a:0".into(),
                ]);
                push_h264_args(&mut args, style, options.video_encoding.as_ref());
                args.extend(["-c:a".into(), "copy".into()]);
                push_aac_args(&mut args, Some(audio_index));
                push_audio_metadata(&mut args, audio_index, options, false);
            }
        }
    }

    args.extend(["-map_metadata".into(), "0".into()]);
    if !compose_requires_mkv(options.soft_subtitle, options.audio_mode)
        && matches!(output_extension.as_str(), "mp4" | "mov" | "m4v")
    {
        args.extend(["-movflags".into(), "+faststart".into()]);
    }
    args.extend(["-y".into(), output_path.into()]);
    Ok(args)
}

fn push_h264_args(
    args: &mut Vec<String>,
    style: &BurnInStyleOptions,
    encoding: Option<&VideoEncoding>,
) {
    if let Some(encoding) = encoding {
        args.extend(encoding.args.iter().cloned());
    } else {
        args.extend([
            "-c:v".into(),
            "libx264".into(),
            "-crf".into(),
            style.crf.unwrap_or(20).to_string(),
            "-preset".into(),
            style.preset.as_deref().unwrap_or("medium").into(),
        ]);
    }
}

fn encoded_subtitle_filter(filter: String, encoding: Option<&VideoEncoding>) -> String {
    // H.264 只收偶数边长；网页录屏常有奇数边，最多裁掉一列、一行像素，偶数的原样通过。
    let filter = format!("{filter},crop=trunc(iw/2)*2:trunc(ih/2)*2");
    if encoding.is_some_and(|encoding| encoding.needs_nv12) {
        format!("{filter},format=nv12")
    } else {
        filter
    }
}

fn push_aac_args(args: &mut Vec<String>, stream_index: Option<usize>) {
    let suffix = stream_index
        .map(|index| format!(":{index}"))
        .unwrap_or_default();
    args.extend([
        format!("-c:a{suffix}"),
        "aac".into(),
        format!("-b:a{suffix}"),
        "192k".into(),
    ]);
}

fn duck_mix_filter(subtitle_filter: Option<&str>) -> String {
    let mut filters = Vec::new();
    if let Some(filter) = subtitle_filter {
        filters.push(format!("[0:v:0]{filter}[video]"));
    }
    filters.extend([
        "[1:a:0]asplit=2[sidechain][dub]".into(),
        "[0:a:0][sidechain]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=300[background]".into(),
        "[background][dub]amix=inputs=2:duration=first:normalize=0[mixed]".into(),
    ]);
    filters.join(";")
}

fn push_subtitle_metadata(args: &mut Vec<String>, options: &ComposeOptions) {
    if let Some(language) = options.subtitle_language.as_deref() {
        args.extend(["-metadata:s:s:0".into(), format!("language={language}")]);
    }
    if let Some(title) = options.subtitle_title.as_deref() {
        args.extend(["-metadata:s:s:0".into(), format!("title={title}")]);
    }
    args.extend(["-disposition:s:0".into(), "default".into()]);
}

fn push_audio_metadata(
    args: &mut Vec<String>,
    index: usize,
    options: &ComposeOptions,
    default: bool,
) {
    let stream = format!("-metadata:s:a:{index}");
    if let Some(language) = options.audio_language.as_deref() {
        args.extend([stream.clone(), format!("language={language}")]);
    }
    if let Some(title) = options.audio_title.as_deref() {
        args.extend([stream, format!("title={title}")]);
    }
    args.extend([
        format!("-disposition:a:{index}"),
        if default { "default" } else { "0" }.into(),
    ]);
}

/// 这个字幕文件画在多高的画布上。没写画布的 ASS，libass 也按 288 算。
fn file_canvas_height(subtitle_path: &str) -> f32 {
    if subtitle_format_for_path(Path::new(subtitle_path)) != "ass" {
        return SINGLE_PLAY_RES_Y;
    }
    let content = std::fs::read(subtitle_path).unwrap_or_default();
    String::from_utf8_lossy(&content)
        .lines()
        .take_while(|line| !line.trim_start().starts_with("[Events]"))
        .find_map(|line| line.trim().strip_prefix("PlayResY:")?.trim().parse().ok())
        .filter(|height| *height > 0.0)
        .unwrap_or(SINGLE_PLAY_RES_Y)
}

/// 这几种字体的粗体在字体文件里没标粗细，按家族加粗时 libass 会挑常规体再人工描粗，
/// 所以直接点名粗体那一款；本来就只有粗体的，不再加一层。
fn bold_face(family: &str) -> Option<String> {
    match family {
        "Yuanti SC" | "Yuanti TC" | "Kaiti SC" | "Kaiti TC" | "Hannotate SC" | "Hannotate TC"
        | "HanziPen SC" | "HanziPen TC" => Some(format!("{family} Bold")),
        "Lantinghei SC" | "Lantinghei TC" => Some(format!("{family} Demibold")),
        "Heiti SC" | "Heiti TC" | "Weibei SC" | "Weibei TC" | "Impact" => Some(family.into()),
        _ => None,
    }
}

fn subtitles_filter(subtitle_path: &str, look: &SubtitleStyle, aspect: f32) -> String {
    let path = escape_ass_path(subtitle_path);
    // 样式按 720 高的画面写，换算到文件自己的画布上；旧样式本来就按文件的画布写
    let scale = match look.canvas_height {
        0 => 1.0,
        height => file_canvas_height(subtitle_path) / height as f32,
    };
    let scaled = |value: f32| (value * scale * 100.0).round() / 100.0;
    let family = look.font_name.trim();
    let named = bold_face(family).filter(|_| look.bold);
    let mut shared = format!(
        "FontName={},FontSize={},Bold={},Spacing={},Alignment={},MarginV={}",
        named.as_deref().unwrap_or(family),
        scaled(look.font_size as f32),
        u8::from(look.bold && named.is_none()),
        scaled(look.letter_spacing),
        ffmpeg_force_style_alignment(look.alignment),
        (look.margin_v as f32 * scale).round(),
    );
    // ASS 自己带着画布和左右边距。别的格式 FFmpeg 一律转成 4:3 的画布，横向的描边、影子、
    // 留白和字距都会跟着变形（竖屏最明显），所以换成画面真实的宽高比
    if subtitle_format_for_path(Path::new(subtitle_path)) != "ass" {
        let width = (SINGLE_PLAY_RES_Y * usable_aspect(aspect)).round();
        let side = (width * SAFE_SIDE).round();
        shared.push_str(&format!(
            ",PlayResX={width},LayoutResX={width},LayoutResY={SINGLE_PLAY_RES_Y},MarginL={side},MarginR={side}"
        ));
    }
    let soft_shadow = look.shadow_blur > 0.0 && !look.opaque_background;
    let (border_style, back_color, shadow) = if look.opaque_background {
        (
            BOX_BORDER_STYLE,
            &look.background_color,
            scaled(look.background_padding),
        )
    } else {
        (
            1,
            &look.shadow_color,
            if soft_shadow {
                0.0
            } else {
                scaled(look.shadow)
            },
        )
    };
    let text = format!(
        "subtitles={path}:force_style='{shared},PrimaryColour={},OutlineColour={},Outline={},BackColour={back_color},Shadow={shadow},BorderStyle={border_style}'",
        look.font_color,
        look.outline_color,
        scaled(look.outline_width),
    );
    if !soft_shadow {
        return text;
    }
    // libass 柔化时连字和描边一起糊，所以影子单独画一遍垫在底下，清楚的字再盖上去。
    // 字要留一丝不透明、影子要有一点点偏移，libass 才肯画影子。
    format!(
        "subtitles={path}:force_style='{shared},PrimaryColour=&HFEFFFFFF,OutlineColour=&HFF000000,Outline={},BackColour={},Shadow={},BorderStyle=1,Blur={}',{text}",
        scaled(look.outline_width + look.shadow_blur * SOFT_SHADOW_SPREAD),
        look.shadow_color,
        scaled(look.shadow).max(0.01),
        scaled(look.shadow_blur),
    )
}

fn ffmpeg_force_style_alignment(numpad_alignment: u8) -> u8 {
    match numpad_alignment {
        1..=3 => numpad_alignment,
        4 => 9,
        5 => 10,
        6 => 11,
        7 => 5,
        8 => 6,
        9 => 7,
        _ => 2,
    }
}

fn escape_ass_path(path: &str) -> String {
    path.replace('\\', "\\\\")
        .replace(':', "\\:")
        .replace('\'', "\\'")
        .replace(',', "\\,")
        .replace(';', "\\;")
        .replace('[', "\\[")
        .replace(']', "\\]")
}

pub fn parse_duration_ms(stderr: &str) -> Option<u64> {
    for line in stderr.lines() {
        if line.contains("Duration:") {
            let part = line.split("Duration:").nth(1)?;
            let time_str = part.split(',').next()?.trim();
            return parse_ffmpeg_time(time_str);
        }
    }
    None
}

pub fn parse_current_time_ms(line: &str) -> Option<u64> {
    if let Some(time_part) = line.split("time=").nth(1) {
        let time_str = time_part.split_whitespace().next()?;
        return parse_ffmpeg_time(time_str);
    }
    None
}

pub fn parse_progress_time_ms(line: &str) -> Option<u64> {
    if let Some(raw) = line.strip_prefix("out_time_us=") {
        return raw.trim().parse::<u64>().ok().map(|us| us / 1000);
    }
    if let Some(raw) = line.strip_prefix("out_time_ms=") {
        return raw.trim().parse::<u64>().ok().map(|us| us / 1000);
    }
    if let Some(raw) = line.strip_prefix("out_time=") {
        return parse_ffmpeg_time(raw.trim());
    }
    parse_current_time_ms(line)
}

fn parse_ffmpeg_time(time: &str) -> Option<u64> {
    let parts: Vec<&str> = time.split(':').collect();
    if parts.len() != 3 {
        return None;
    }
    let hours: f64 = parts[0].parse().ok()?;
    let minutes: f64 = parts[1].parse().ok()?;
    let seconds: f64 = parts[2].parse().ok()?;
    Some(((hours * 3600.0 + minutes * 60.0 + seconds) * 1000.0) as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audio_extract_basic() {
        let plan = audio_extract_plan("ffmpeg", "/tmp/in.mp4", "/tmp/out.wav");
        assert_eq!(plan.ffmpeg_bin, "ffmpeg");
        assert_eq!(plan.input, "/tmp/in.mp4");
        assert_eq!(plan.output, "/tmp/out.wav");
        assert!(plan.args.contains(&"-vn".to_string()));
        assert!(plan.args.contains(&"16000".to_string()));
        assert!(plan.args.contains(&"pcm_s16le".to_string()));
    }

    #[test]
    fn burn_in_default_style() {
        let plan = subtitle_burn_in_plan(
            "ffmpeg",
            "/tmp/video.mp4",
            "/tmp/subs.ass",
            "/tmp/out.mp4",
            BurnInStyleOptions::default(),
        );
        assert!(plan
            .args
            .windows(2)
            .any(|w| w[0] == "-vf" && w[1].contains("subtitles=")));
        assert!(plan
            .args
            .windows(2)
            .any(|w| w[0] == "-c:a" && w[1] == "copy"));
    }

    #[test]
    fn burn_in_custom_style() {
        let plan = subtitle_burn_in_plan(
            "ffmpeg",
            "/tmp/video.mp4",
            "/tmp/subs.ass",
            "/tmp/out.mp4",
            BurnInStyleOptions {
                look: SubtitleStyle {
                    font_size: 48,
                    font_color: "&H0000FFFF".into(),
                    outline_color: "&H00FF0000".into(),
                    margin_v: 50,
                    ..Default::default()
                },
                ..Default::default()
            },
        );
        let vf = plan
            .args
            .iter()
            .find(|a| a.contains("FontSize=48"))
            .unwrap();
        assert!(vf.contains("PrimaryColour=&H0000FFFF"));
        assert!(vf.contains("OutlineColour=&H00FF0000"));
        assert!(vf.contains("MarginV=50"));
    }

    #[test]
    fn boxed_subtitles_draw_a_real_background_even_without_outline() {
        let boxed = subtitles_filter(
            "/tmp/demo.srt",
            &SubtitleStyle {
                opaque_background: true,
                background_color: "&H66000000".into(),
                background_padding: 7.5,
                outline_width: 0.0,
                shadow: 1.5,
                shadow_blur: 6.0,
                ..Default::default()
            },
            0.0,
        );
        assert!(boxed.contains("BackColour=&H66000000,Shadow=7.5,BorderStyle=4"));
        // 有底框就不再画影子
        assert_eq!(boxed.matches("subtitles=").count(), 1);
        let plain = subtitles_filter(
            "/tmp/demo.srt",
            &SubtitleStyle {
                shadow: 1.5,
                shadow_color: "&H400000FF".into(),
                ..Default::default()
            },
            0.0,
        );
        assert!(plain.contains("BackColour=&H400000FF,Shadow=1.5,BorderStyle=1"));
    }

    /// 同一个字号在单语、双语和自带画布的 ASS 里都占画面的同一个比例。
    #[test]
    fn a_style_looks_the_same_whatever_canvas_the_file_uses() {
        let fixture = tempfile::tempdir().unwrap();
        let ass = |name: &str, header: &str| {
            let path = fixture.path().join(name);
            std::fs::write(&path, format!("[Script Info]\n{header}[Events]\n")).unwrap();
            path.to_string_lossy().into_owned()
        };
        let look = SubtitleStyle {
            canvas_height: STYLE_CANVAS_HEIGHT,
            font_size: 55,
            outline_width: 2.0,
            shadow: 0.5,
            shadow_blur: 3.0,
            letter_spacing: 1.5,
            margin_v: 44,
            ..Default::default()
        };
        for (path, size, margin, outline, blur) in [
            ("/tmp/demo.srt".to_string(), "22", "18", "0.8", "1.2"),
            (ass("none.ass", ""), "22", "18", "0.8", "1.2"),
            (ass("ours.ass", "PlayResY: 720\n"), "55", "44", "2", "3"),
            (ass("big.ass", "PlayResY: 1080\n"), "82.5", "66", "3", "4.5"),
        ] {
            let filter = subtitles_filter(&path, &look, 0.0);
            for part in [
                format!("FontSize={size},"),
                format!("MarginV={margin},"),
                format!("Outline={outline},"),
                format!("Blur={blur}'"),
            ] {
                assert!(filter.contains(&part), "{path} 少了 {part}：{filter}");
            }
        }
        // 单语的画布也跟着画面的宽高比走，横竖两个方向才不变形
        for (aspect, canvas) in [
            (
                WIDE,
                "PlayResX=512,LayoutResX=512,LayoutResY=288,MarginL=26,MarginR=26,",
            ),
            (
                9.0 / 16.0,
                "PlayResX=162,LayoutResX=162,LayoutResY=288,MarginL=8,MarginR=8,",
            ),
        ] {
            let filter = subtitles_filter("/tmp/demo.srt", &look, aspect);
            assert!(filter.contains(canvas), "{filter}");
        }
        // 旧样式没写画布，照旧原样交给 FFmpeg
        let old = subtitles_filter("/tmp/demo.srt", &SubtitleStyle::default(), 0.0);
        assert!(old.contains("FontSize=24,") && old.contains("MarginV=30,"));

        // 换行也按比例算：旧的 24 号和现在的 60 号一样大，断在同一处
        let wrapped = |look: &SubtitleStyle| {
            let mut track = SubtitleTrack::from_srt(
                "1\n00:00:00,000 --> 00:00:03,000\n当美国企业客户需要更多内存芯片时英伟达宣布提高价格并推出新的产品线。\n\n",
            )
            .unwrap();
            assert!(wrap_single_track(&mut track, look, WIDE));
            track.cues[0].text.clone()
        };
        assert_eq!(
            wrapped(&SubtitleStyle::default()),
            wrapped(&SubtitleStyle {
                canvas_height: STYLE_CANVAS_HEIGHT,
                font_size: 60,
                ..Default::default()
            })
        );
    }

    /// 加粗用字体自带的粗体；没标粗细的那几款点名来用，不让渲染器再描粗一遍。
    #[test]
    fn bold_uses_the_real_bold_face() {
        let font = |font_name: &str, bold: bool| {
            let look = SubtitleStyle {
                font_name: font_name.into(),
                bold,
                ..Default::default()
            };
            let filter = subtitles_filter("/tmp/demo.srt", &look, 0.0);
            let from = filter.find("FontName=").unwrap();
            let to = filter.find(",Spacing=").unwrap();
            filter[from..to].to_string()
        };
        assert_eq!(
            font("Yuanti SC", true),
            "FontName=Yuanti SC Bold,FontSize=24,Bold=0"
        );
        assert_eq!(
            font("Lantinghei SC", true),
            "FontName=Lantinghei SC Demibold,FontSize=24,Bold=0"
        );
        assert_eq!(
            font("Weibei SC", true),
            "FontName=Weibei SC,FontSize=24,Bold=0"
        );
        assert_eq!(
            font("Yuanti SC", false),
            "FontName=Yuanti SC,FontSize=24,Bold=0"
        );
        assert_eq!(
            font("PingFang SC", true),
            "FontName=PingFang SC,FontSize=24,Bold=1"
        );
    }

    /// 柔和的影子垫在下面单独画，上面那一遍的字要保持清楚。
    #[test]
    fn soft_shadow_is_drawn_under_a_sharp_pass() {
        let filter = subtitles_filter(
            "/tmp/demo.srt",
            &SubtitleStyle {
                bold: true,
                letter_spacing: 1.5,
                outline_width: 1.0,
                shadow_blur: 5.0,
                shadow_color: "&H50000000".into(),
                ..Default::default()
            },
            0.0,
        );
        let (under, over) = filter.split_once("',subtitles=").unwrap();
        assert!(under.contains("PrimaryColour=&HFEFFFFFF,OutlineColour=&HFF000000,Outline=3,"));
        assert!(under.ends_with("BackColour=&H50000000,Shadow=0.01,BorderStyle=1,Blur=5"));
        assert!(over.contains("PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=1,"));
        assert!(over.contains("Shadow=0,") && !over.contains("Blur"));
        for pass in [under, over] {
            assert!(pass.contains("Bold=1,Spacing=1.5,Alignment=2,MarginV=30,PlayResX=512,"));
        }
        // 双语的 ASS 画布更宽，边距写在它自己里面
        assert!(
            !subtitles_filter("/tmp/demo.ass", &SubtitleStyle::default(), 0.0).contains("MarginL")
        );
    }

    const WIDE: f32 = 16.0 / 9.0;
    const TALL: f32 = 9.0 / 16.0;

    fn default_layout() -> BilingualLayout {
        BilingualLayout::new(&SubtitleStyle::default(), WIDE)
    }

    #[test]
    fn bilingual_ass_keeps_both_languages_in_one_block() {
        let track = SubtitleTrack::from_srt(
            "1\n00:00:00,000 --> 00:00:03,000\nAI is useful.\nAI 很实用。\n\n",
        )
        .unwrap();
        let event = |look: SubtitleStyle| {
            let ass = serialize_bilingual_ass(&track, &look, WIDE);
            assert!(ass.contains("PlayResX: 1280\nPlayResY: 720\n"));
            let events: Vec<String> = ass
                .lines()
                .filter_map(|line| {
                    line.strip_prefix("Dialogue: 0,0:00:00.00,0:00:03.00,Default,,0,0,0,,")
                })
                .map(ToOwned::to_owned)
                .collect();
            assert_eq!(events.len(), 1);
            events[0].clone()
        };
        assert_eq!(
            event(SubtitleStyle::default()),
            r"{\fs24}AI is useful.\N{\r}AI 很实用。"
        );
        // 外文小一号、换颜色、挪到下面，中间多空一点
        assert_eq!(
            event(SubtitleStyle {
                font_size: 40,
                latin_scale: 65,
                latin_color: "&H004DD3FF".into(),
                latin_position: LatinPosition::Below,
                line_gap: 6.0,
                ..Default::default()
            }),
            r"{\r}AI 很实用。\N{\r\fs6}\h\N{\fs26\c&H4DD3FF&}AI is useful."
        );
        // 有底框时每行两头垫一个空格，字不贴着框边
        assert_eq!(
            event(SubtitleStyle {
                opaque_background: true,
                ..Default::default()
            }),
            "{\\fs24}\u{a0}AI is useful.\u{a0}\\N{\\r}\u{a0}AI 很实用。\u{a0}"
        );
    }

    /// 不管文件里谁先谁后，选了“外文在上”就都在上。
    #[test]
    fn latin_line_goes_where_the_style_says() {
        for text in ["AI is useful.\nAI 很实用。", "AI 很实用。\nAI is useful."] {
            let cue = Cue {
                index: 1,
                start_ms: 0,
                end_ms: 3_000,
                text: text.into(),
            };
            for (position, latin_on_top) in [
                (LatinPosition::AsWritten, text.starts_with("AI is")),
                (LatinPosition::Above, true),
                (LatinPosition::Below, false),
            ] {
                let look = SubtitleStyle {
                    latin_position: position,
                    ..Default::default()
                };
                let layout = BilingualLayout::new(&look, WIDE);
                let segment = bilingual_render_segments(&cue, true, &layout).remove(0);
                assert_eq!(segment.first_is_latin, latin_on_top);
                assert_eq!(contains_cjk(&segment.first_lines[0]), !latin_on_top);
                assert_eq!(contains_cjk(&segment.second_lines[0]), latin_on_top);
            }
        }
    }

    /// 滑块能拉到多大，成片里的字就要多大，不能中途悄悄停住。
    #[test]
    fn bilingual_font_size_follows_the_slider_all_the_way() {
        for size in [10, 32, 33, 54, 69, 72, 120] {
            let look = SubtitleStyle {
                font_size: size,
                latin_scale: 50,
                ..Default::default()
            };
            let layout = BilingualLayout::new(&look, WIDE);
            assert_eq!(layout.cjk.font_size, size as f32);
            assert_eq!(layout.latin.font_size, size as f32 / 2.0);
            assert!(
                subtitles_filter("/tmp/a.ass", &look, 0.0).contains(&format!("FontSize={size},"))
            );
        }
    }

    /// 竖屏的画布要跟着变窄，否则字按高度放大后，长一点的英文会冲出左右两边。
    #[test]
    fn bilingual_lines_stay_inside_the_frame_at_any_size_and_shape() {
        let text = "THE UNITED STATES says NVIDIA raised GPU prices by 12.5% to $3,450 for enterprise customers\n当美国企业客户需要更多内存芯片时英伟达宣布提高价格并推出新的 GPU 产品线";
        let track = SubtitleTrack {
            cues: vec![Cue {
                index: 1,
                start_ms: 0,
                end_ms: 20_000,
                text: text.into(),
            }],
        };
        for font_name in ["PingFang SC", "Arial", "Songti SC", "Some Unknown Font"] {
            for (aspect, canvas) in [(WIDE, 1280), (TALL, 405), (1.0, 720), (0.0, 1280)] {
                for font_size in [24, 32, 40, 54, 72] {
                    let look = SubtitleStyle {
                        font_name: font_name.into(),
                        font_size,
                        bold: true,
                        letter_spacing: 2.0,
                        latin_scale: 80,
                        ..Default::default()
                    };
                    let ass = serialize_bilingual_ass(&track, &look, aspect);
                    assert!(ass.contains(&format!("PlayResX: {canvas}\n")));
                    let layout = BilingualLayout::new(&look, aspect);
                    let segments = bilingual_render_segments(&track.cues[0], true, &layout);
                    for (lines, kept) in [
                        (
                            segments
                                .iter()
                                .map(|segment| &segment.first_lines)
                                .collect::<Vec<_>>(),
                            ["12.5%", "$3,450", "enterprise"],
                        ),
                        (
                            segments
                                .iter()
                                .map(|segment| &segment.second_lines)
                                .collect(),
                            ["GPU", "英伟达", "产品线"],
                        ),
                    ] {
                        let shown: String =
                            lines.into_iter().flatten().map(String::as_str).collect();
                        for text in kept {
                            assert!(shown.contains(text), "{font_name} {font_size}: 少了 {text}");
                        }
                    }
                    for (line, latin) in segments.iter().flat_map(|segment| {
                        let latin = segment.first_is_latin;
                        let first = segment.first_lines.iter().map(move |line| (line, latin));
                        first.chain(segment.second_lines.iter().map(move |line| (line, !latin)))
                    }) {
                        let width: f32 = UnicodeSegmentation::graphemes(line.as_str(), true)
                            .map(|grapheme| layout.lane(latin).room.share(grapheme, false).0)
                            .sum();
                        assert!(width <= 1.01, "{font_name} {font_size} {aspect}: {line}");
                    }
                }
            }
        }
    }

    #[test]
    fn lines_break_at_natural_places_and_never_leave_a_stub() {
        let room = default_layout().cjk.room;
        let split = |text: &str| split_to_fit(text, &room);
        // 中文行里的英文按半个字算，不再只剩半句
        assert_eq!(
            split("Dan Ives 在 York for Lives 上说"),
            ["Dan Ives 在 York for Lives 上说"]
        );
        assert_eq!(
            split("当美国企业客户需要更多芯片时，英伟达宣布提高价格"),
            ["当美国企业客户需要更多芯片时，", "英伟达宣布提高价格"]
        );
        // 17 个字拆成差不多长的两行，不会一行 16 个、一行 1 个
        assert_eq!(
            split("一二三四五六七八九十甲乙丙丁戊己庚")
                .iter()
                .map(|line| line.chars().count())
                .collect::<Vec<_>>(),
            [9, 8]
        );
        assert_eq!(
            split("They sold 1,250,000 units for $3,450.75 each, and nobody expected that."),
            [
                "They sold 1,250,000 units for $3,450.75",
                "each, and nobody expected that."
            ]
        );
        for line in split("二〇二六年公司的营业收入达到了12亿美元，比上一年增长了百分之十五。")
        {
            assert!(!line.ends_with("12"), "数字和单位被拆开：{line}");
            assert!(!line.starts_with('，') && !line.starts_with('。'));
        }
        assert!(split_to_fit("", &room).is_empty());
    }

    #[test]
    fn single_language_cjk_lines_wrap_before_ffmpeg_cuts_them_off() {
        let long = "当美国企业客户需要更多内存芯片时英伟达宣布提高价格并推出新的产品线。";
        let english = "Nvidia announced higher prices for its GPU products when enterprise customers asked for more memory.";
        let make = || SubtitleTrack {
            cues: [
                long,
                english,
                "<i>当美国企业客户需要更多内存芯片时英伟达宣布提高价格并推出新品</i>",
            ]
            .iter()
            .enumerate()
            .map(|(index, text)| Cue {
                index: index as u32 + 1,
                start_ms: index as u64 * 1_000,
                end_ms: index as u64 * 1_000 + 900,
                text: (*text).into(),
            })
            .collect(),
        };
        for (aspect, size) in [(WIDE, 24), (WIDE, 48), (TALL, 24)] {
            let mut track = make();
            let look = SubtitleStyle {
                font_size: size,
                ..Default::default()
            };
            assert!(wrap_single_track(&mut track, &look, aspect));
            assert!(track.cues[0].text.contains('\n'));
            assert_eq!(track.cues[0].text.replace('\n', ""), long);
            // 英文有空格，FFmpeg 自己会换行；带标签的行不动
            assert_eq!(track.cues[1].text, english);
            assert!(!track.cues[2].text.contains('\n'));
        }
        let mut short =
            SubtitleTrack::from_srt("1\n00:00:00,000 --> 00:00:01,000\n你好\n\n").unwrap();
        assert!(!wrap_single_track(
            &mut short,
            &SubtitleStyle::default(),
            WIDE
        ));
    }

    #[test]
    fn portrait_phone_videos_are_measured_upright() {
        let stored = |side: &str| {
            format!("  Stream #0:0[0x1](und): Video: h264 (High), yuv420p(progressive), 1920x1080 [SAR 1:1 DAR 16:9], 25 fps\n      Side data:\n        {side}\n")
        };
        let upright = |stderr: &str| {
            let (width, height, _) = parse_video_probe(stderr);
            upright_dimensions(stderr, width, height)
        };
        assert_eq!(
            upright(&stored("displaymatrix: rotation of -90.00 degrees")),
            (1080, 1920)
        );
        assert_eq!(
            upright(&stored("displaymatrix: rotation of 90.00 degrees")),
            (1080, 1920)
        );
        assert_eq!(
            upright(&stored("displaymatrix: rotation of 180.00 degrees")),
            (1920, 1080)
        );
        assert_eq!(
            upright(&stored("cpb: bitrate max/min/avg: 0/0/0")),
            (1920, 1080)
        );
        // 封面图排在前面也不算画面
        let covered = format!(
            "  Stream #0:0: Video: mjpeg (Baseline), yuvj420p(pc), 600x600, 90k tbr (attached pic)\n{}",
            stored("")
        );
        assert_eq!(upright(&covered), (1920, 1080));
    }

    #[test]
    fn preview_clip_stops_after_the_requested_seconds() {
        let args = burn_in_preview_args(
            "/v.mp4",
            "/s.srt",
            "/out.mp4",
            &BurnInStyleOptions::default(),
            10,
        );
        assert_eq!(args[args.len() - 3..], ["-t", "10", "/out.mp4"]);
    }

    #[test]
    fn bilingual_ass_segments_long_cues_to_two_lines_per_lane() {
        let track = SubtitleTrack::from_srt(
            "1\n00:00:00,000 --> 00:00:05,000\nThis is a deliberately long English sentence that should be segmented into multiple Netflix-sized subtitle events for readability.\n这是一条故意较长的中文句子，用于验证字幕会按照 Netflix 标准分成多个易读的事件。\n\n",
        )
        .unwrap();
        let segments = bilingual_render_segments(&track.cues[0], true, &default_layout());
        assert!(segments.len() > 1);
        assert_eq!(segments.first().unwrap().start_ms, 0);
        assert_eq!(segments.last().unwrap().end_ms, 5_000);
        for segment in &segments {
            assert!(segment.first_lines.len() <= BILINGUAL_MAX_LINES_PER_LANGUAGE);
            assert!(segment.second_lines.len() <= BILINGUAL_MAX_LINES_PER_LANGUAGE);
            assert!(
                segment.first_lines.len() + segment.second_lines.len() <= NETFLIX_MAX_EVENT_LINES
            );
        }
        let ass = serialize_bilingual_ass(&track, &SubtitleStyle::default(), WIDE);
        for event in ass.lines().filter(|line| line.starts_with("Dialogue: ")) {
            assert!(
                event.matches("\\N").count() <= 1,
                "event has more than two lines: {event}"
            );
        }
    }

    #[test]
    fn bilingual_ass_applies_language_specific_netflix_line_limits() {
        let track = SubtitleTrack::from_srt(
            "1\n00:00:00,000 --> 00:00:20,000\nThis is a long English sentence with more than forty-two characters so it must be split cleanly.\n当美国企业客户需要更多内存芯片时英伟达宣布提高价格并推出新的 GPU 产品。\n\n",
        )
        .unwrap();
        let segments = bilingual_render_segments(&track.cues[0], true, &default_layout());
        assert!(segments.len() >= 3);
        assert!(segments.iter().all(|segment| {
            segment.end_ms > segment.start_ms
                && segment.end_ms - segment.start_ms <= BILINGUAL_MAX_EVENT_MS
                && segment.end_ms - segment.start_ms >= BILINGUAL_MIN_EVENT_MS
        }));
        for segment in &segments {
            assert!(
                segment.first_lines.len() + segment.second_lines.len() <= NETFLIX_MAX_EVENT_LINES
            );
            for line in &segment.first_lines {
                assert!(
                    UnicodeSegmentation::graphemes(line.as_str(), true).count()
                        <= BILINGUAL_LATIN_MAX_LINE_CHARS,
                    "Latin line exceeds 42 characters: {line}"
                );
            }
            for line in &segment.second_lines {
                assert!(
                    subtitle_visual_width(line) <= BILINGUAL_CJK_MAX_LINE_CHARS * 2,
                    "CJK line exceeds 16 full-width characters: {line}"
                );
            }
        }
    }

    #[test]
    fn bilingual_ass_uses_two_total_lines() {
        let track = SubtitleTrack::from_srt(
            "1\n00:00:00,000 --> 00:00:05,000\nThis English sentence is long enough to require another timed event under the Netflix limit.\n这条中文句子也足够长，需要拆分到下一个时间段显示。\n\n",
        )
        .unwrap();
        let segments = bilingual_render_segments(&track.cues[0], true, &default_layout());
        assert!(segments.len() > 1);
        assert!(segments.iter().all(|segment| {
            segment.first_lines.len() <= 1
                && segment.second_lines.len() <= 1
                && segment.first_lines.len() + segment.second_lines.len() <= 2
        }));
    }

    #[test]
    fn bilingual_render_repairs_word_split_only_at_adjacent_cues() {
        let track = SubtitleTrack {
            cues: vec![
                Cue {
                    index: 1,
                    start_ms: 0,
                    end_ms: 1_000,
                    text: "raising pr\n提高 pr".into(),
                },
                Cue {
                    index: 2,
                    start_ms: 1_000,
                    end_ms: 2_000,
                    text: "ices now\nices 价格".into(),
                },
            ],
        };
        let ass = serialize_bilingual_ass(&track, &SubtitleStyle::default(), WIDE);
        assert!(ass.contains("raising prices now"));
        assert!(!ass.contains("raising pr\\N"));
    }

    #[test]
    fn bilingual_render_does_not_merge_complete_short_words_or_abbreviations() {
        let track = SubtitleTrack {
            cues: vec![
                Cue {
                    index: 1,
                    start_ms: 0,
                    end_ms: 1_000,
                    text: "When the U.S.\n当美国".into(),
                },
                Cue {
                    index: 2,
                    start_ms: 1_000,
                    end_ms: 2_000,
                    text: "is ready\n已做好准备".into(),
                },
                Cue {
                    index: 3,
                    start_ms: 2_000,
                    end_ms: 3_000,
                    text: "about the\n关于这个".into(),
                },
                Cue {
                    index: 4,
                    start_ms: 3_000,
                    end_ms: 4_000,
                    text: "product\n产品".into(),
                },
                Cue {
                    index: 5,
                    start_ms: 4_000,
                    end_ms: 5_000,
                    text: "it's\n它正在".into(),
                },
                Cue {
                    index: 6,
                    start_ms: 5_000,
                    end_ms: 6_000,
                    text: "going well\n进展顺利".into(),
                },
            ],
        };
        let ass = serialize_bilingual_ass(&track, &SubtitleStyle::default(), WIDE);
        assert_eq!(ass.matches("Dialogue: ").count(), 6);
        assert!(!ass.contains("U.S.is ready"));
        assert!(!ass.contains("theproduct"));
        assert!(!ass.contains("it'sgoing"));
    }

    #[test]
    fn bilingual_ass_neutralizes_override_characters() {
        let track = SubtitleTrack::from_srt(
            "1\n00:00:00,000 --> 00:00:01,000\nHello {\\fs200}\\N world\n你好\n\n",
        )
        .unwrap();
        let ass = serialize_bilingual_ass(&track, &SubtitleStyle::default(), WIDE);
        assert!(!ass.contains("{\\fs200}"));
        assert!(ass.contains("｛／fs200｝"));
    }

    #[tokio::test]
    async fn preview_lines_follow_the_same_rules_as_the_rendered_video() {
        let fixture = tempfile::tempdir().unwrap();
        let write = |name: &str, text: &str| {
            let path = fixture.path().join(name);
            std::fs::write(&path, text).unwrap();
            path
        };
        let long = "This sentence is deliberately long enough that the renderer has to split it into two events";
        let bilingual = write(
            "talk.srt",
            &format!("1\n00:00:01,000 --> 00:00:03,000\nHello\n你好\n\n2\n00:00:04,000 --> 00:00:10,000\n{long}\n这一句长到必须拆开\n\n"),
        );
        let preview = rendered_subtitle(&bilingual, &SubtitleStyle::default(), WIDE)
            .await
            .unwrap();
        assert!(preview.bilingual);
        assert_eq!(preview.cues[0].lines, ["Hello", "你好"]);
        assert!(preview.cues.len() > 2, "长句应当和成片一样拆成多段");
        let track = SubtitleTrack::from_srt(&std::fs::read_to_string(&bilingual).unwrap()).unwrap();
        let ass = serialize_bilingual_ass(&track, &SubtitleStyle::default(), WIDE);
        for line in preview.cues.iter().flat_map(|cue| &cue.lines) {
            assert!(ass.contains(line.as_str()), "成片里没有这一行：{line}");
        }

        let single = write(
            "single.srt",
            "1\n00:00:01,000 --> 00:00:03,000\n第一行\n第二行\n\n",
        );
        let preview = rendered_subtitle(&single, &SubtitleStyle::default(), WIDE)
            .await
            .unwrap();
        assert!(!preview.bilingual);
        assert_eq!(preview.cues[0].lines, ["第一行\n第二行"]);
    }

    /// 底框贴着字最难看：成片每行两头都要垫空格，长英文也不能漏；预览拿到的是不带空格的同几行。
    #[tokio::test]
    async fn boxed_single_subtitles_pad_every_line() {
        let fixture = tempfile::tempdir().unwrap();
        let subtitle = fixture.path().join("single.srt");
        std::fs::write(
            &subtitle,
            "1\n00:00:00,000 --> 00:00:03,000\nNvidia announced higher prices for its GPU products when enterprise customers asked for more memory.\n\n2\n00:00:03,000 --> 00:00:04,000\n你好\n\n",
        )
        .unwrap();
        let look = SubtitleStyle {
            opaque_background: true,
            ..Default::default()
        };
        let prepared = prepare_subtitle_for_render(
            Path::new("/no/ffmpeg"),
            Path::new("/no/video.mp4"),
            &subtitle,
            fixture.path(),
            &look,
        )
        .await
        .unwrap();
        let written = std::fs::read_to_string(prepared.path()).unwrap();
        let padded: Vec<&str> = written
            .lines()
            .filter_map(|line| line.strip_prefix('\u{a0}')?.strip_suffix('\u{a0}'))
            .collect();
        assert!(padded.len() > 2, "长英文要由我们断行：{written}");
        assert!(written.contains("\u{a0}你好\u{a0}"));
        let preview = rendered_subtitle(&subtitle, &look, DEFAULT_ASPECT)
            .await
            .unwrap();
        let shown: Vec<&str> = preview
            .cues
            .iter()
            .flat_map(|cue| cue.lines[0].lines())
            .collect();
        assert_eq!(shown, padded);
    }

    #[tokio::test]
    async fn prepare_bilingual_subtitle_creates_and_cleans_unique_ass_sidecar() {
        let fixture = tempfile::tempdir().unwrap();
        let subtitle = fixture.path().join("captions.finalsub.zh.bilingual.srt");
        std::fs::write(
            &subtitle,
            "1\n00:00:00,000 --> 00:00:01,000\nHello\n你好\n\n",
        )
        .unwrap();
        let prepared = prepare_subtitle_for_render(
            Path::new("/no/ffmpeg"),
            Path::new("/no/video.mp4"),
            &subtitle,
            fixture.path(),
            &SubtitleStyle::default(),
        )
        .await
        .unwrap();
        let generated = prepared.path().to_path_buf();
        assert_eq!(
            generated.extension().and_then(|value| value.to_str()),
            Some("ass")
        );
        assert!(generated.is_file());
        assert_ne!(generated, subtitle);
        drop(prepared);
        assert!(!generated.exists());
    }

    #[test]
    fn numpad_alignment_maps_to_ffmpeg_ssa_force_style_values() {
        assert_eq!(ffmpeg_force_style_alignment(1), 1);
        assert_eq!(ffmpeg_force_style_alignment(2), 2);
        assert_eq!(ffmpeg_force_style_alignment(3), 3);
        assert_eq!(ffmpeg_force_style_alignment(4), 9);
        assert_eq!(ffmpeg_force_style_alignment(5), 10);
        assert_eq!(ffmpeg_force_style_alignment(6), 11);
        assert_eq!(ffmpeg_force_style_alignment(7), 5);
        assert_eq!(ffmpeg_force_style_alignment(8), 6);
        assert_eq!(ffmpeg_force_style_alignment(9), 7);
        assert_eq!(ffmpeg_force_style_alignment(0), 2);
    }

    #[test]
    fn path_escaping() {
        assert_eq!(escape_ass_path("/tmp/my:file.ass"), "/tmp/my\\:file.ass");
        assert_eq!(
            escape_ass_path("C:\\Users\\test.ass"),
            "C\\:\\\\Users\\\\test.ass"
        );
    }

    #[test]
    fn parse_duration_standard() {
        let stderr = "  Duration: 01:23:45.67, start: 0.000000, bitrate: 1234 kb/s";
        assert_eq!(parse_duration_ms(stderr), Some(5025670));
    }

    #[test]
    fn parse_duration_short() {
        let stderr = "  Duration: 00:00:30.50, start: 0.000000";
        assert_eq!(parse_duration_ms(stderr), Some(30500));
    }

    #[test]
    fn parse_current_time() {
        assert_eq!(
            parse_current_time_ms("frame= 100 fps=30 time=00:01:05.20 bitrate=1000kbits/s"),
            Some(65200)
        );
    }

    #[test]
    fn parse_ffmpeg_progress_time() {
        assert_eq!(
            parse_progress_time_ms("out_time_us=219939438"),
            Some(219939)
        );
        assert_eq!(
            parse_progress_time_ms("out_time_ms=219939438"),
            Some(219939)
        );
        assert_eq!(
            parse_progress_time_ms("out_time=00:03:39.939438"),
            Some(219939)
        );
    }

    #[test]
    fn parse_current_time_none() {
        assert_eq!(parse_current_time_ms("some random line"), None);
    }

    #[test]
    fn extract_audio_args_structure() {
        let args = extract_audio_args("/tmp/in.mp4", "/tmp/out.wav");
        assert_eq!(args[0], "-i");
        assert_eq!(args[1], "/tmp/in.mp4");
        assert!(args.contains(&"pcm_s16le".to_string()));
        assert!(args.contains(&"16000".to_string()));
    }

    #[test]
    fn burn_in_args_structure() {
        let args = burn_in_args(
            "/tmp/v.mp4",
            "/tmp/s.ass",
            "/tmp/o.mp4",
            &BurnInStyleOptions::default(),
        );
        assert!(args
            .windows(2)
            .any(|w| w[0] == "-vf" && w[1].contains("subtitles=")));
    }

    #[test]
    fn video_encoder_mode_accepts_only_supported_values() {
        assert_eq!(
            VideoEncoderMode::parse(Some("auto")).unwrap(),
            VideoEncoderMode::Auto
        );
        assert_eq!(
            VideoEncoderMode::parse(Some("hardware")).unwrap(),
            VideoEncoderMode::Hardware
        );
        assert_eq!(
            VideoEncoderMode::parse(Some("cpu")).unwrap(),
            VideoEncoderMode::Cpu
        );
        assert_eq!(
            VideoEncoderMode::parse(None).unwrap(),
            VideoEncoderMode::Cpu
        );
        assert!(VideoEncoderMode::parse(Some("shell-command")).is_err());
    }

    #[test]
    fn hardware_burn_adds_nv12_and_uses_resolved_encoder_args() {
        let encoding = VideoEncoding {
            args: hardware_cq_args("h264_videotoolbox", 55).unwrap(),
            needs_nv12: true,
            hardware: true,
            encoder_id: "h264_videotoolbox".into(),
        };
        let args = burn_in_args_with_encoding(
            "/tmp/v.mp4",
            "/tmp/s.ass",
            "/tmp/o.mp4",
            &BurnInStyleOptions::default(),
            Some(&encoding),
        );
        assert!(args.windows(2).any(|pair| {
            pair[0] == "-vf" && pair[1].contains("subtitles=") && pair[1].ends_with("format=nv12")
        }));
        assert!(args
            .windows(2)
            .any(|pair| pair == ["-c:v", "h264_videotoolbox"]));
        assert!(args.windows(2).any(|pair| pair == ["-q:v", "55"]));
        assert!(!args.iter().any(|arg| arg == "libx264"));
    }

    #[test]
    fn every_burned_video_gets_even_sides() {
        for audio_mode in [
            ComposeAudioMode::Keep,
            ComposeAudioMode::Replace,
            ComposeAudioMode::Mix,
            ComposeAudioMode::AddTrack,
        ] {
            let args = compose_args(
                "/tmp/v.webm",
                "/tmp/s.srt",
                "/tmp/o.mkv",
                &BurnInStyleOptions::default(),
                &ComposeOptions {
                    audio_mode,
                    audio_path: Some("/tmp/dub.wav".into()),
                    original_audio_tracks: 1,
                    ..ComposeOptions::default()
                },
            )
            .unwrap();
            assert!(
                args.iter().any(|arg| arg.contains("subtitles=")
                    && arg.contains(",crop=trunc(iw/2)*2:trunc(ih/2)*2")),
                "{audio_mode:?}: {args:?}"
            );
        }
    }

    #[test]
    fn hardware_compose_mix_keeps_video_filter_inside_complex_graph() {
        let encoding = VideoEncoding {
            args: hardware_cq_args("h264_videotoolbox", 55).unwrap(),
            needs_nv12: true,
            hardware: true,
            encoder_id: "h264_videotoolbox".into(),
        };
        let args = compose_args(
            "/tmp/v.mp4",
            "/tmp/s.ass",
            "/tmp/o.mp4",
            &BurnInStyleOptions::default(),
            &ComposeOptions {
                audio_mode: ComposeAudioMode::Mix,
                video_encoding: Some(encoding),
                audio_path: Some("/tmp/dub.wav".into()),
                original_audio_tracks: 1,
                ..ComposeOptions::default()
            },
        )
        .unwrap();
        let graph = args
            .windows(2)
            .find(|pair| pair[0] == "-filter_complex")
            .map(|pair| pair[1].as_str())
            .unwrap();
        assert!(graph.contains("subtitles="));
        assert!(graph.contains("format=nv12[video]"));
        assert!(args
            .windows(2)
            .any(|pair| pair == ["-c:v", "h264_videotoolbox"]));
    }

    #[test]
    fn video_probe_parses_resolution_and_duration() {
        let stderr = "Duration: 00:01:02.50, start: 0.000000\n  Stream #0:0: Video: h264, yuv420p, 1920x1080, 30 fps";
        assert_eq!(parse_video_probe(stderr), (1920, 1080, 62.5));
    }

    #[test]
    fn compose_hard_keep_is_exactly_the_legacy_burn_command() {
        let style = BurnInStyleOptions::default();
        let legacy = burn_in_args("/tmp/v.mp4", "/tmp/s.ass", "/tmp/o.mp4", &style);
        let composed = compose_args(
            "/tmp/v.mp4",
            "/tmp/s.ass",
            "/tmp/o.mp4",
            &style,
            &ComposeOptions::default(),
        )
        .unwrap();
        assert_eq!(composed, legacy);
    }

    #[test]
    fn compose_soft_mkv_copies_video_audio_and_sets_subtitle_metadata() {
        let args = compose_args(
            "/tmp/v.mp4",
            "/tmp/s.ass",
            "/tmp/o.mkv",
            &BurnInStyleOptions::default(),
            &ComposeOptions {
                soft_subtitle: true,
                subtitle_language: Some("zho".into()),
                subtitle_title: Some("简体中文".into()),
                ..ComposeOptions::default()
            },
        )
        .unwrap();
        assert!(args.windows(2).any(|pair| pair == ["-c:v", "copy"]));
        assert!(args.windows(2).any(|pair| pair == ["-c:a", "copy"]));
        assert!(args.windows(2).any(|pair| pair == ["-c:s", "ass"]));
        assert!(args
            .windows(2)
            .any(|pair| pair == ["-metadata:s:s:0", "language=zho"]));
        assert!(args
            .windows(2)
            .any(|pair| pair == ["-metadata:s:s:0", "title=简体中文"]));
    }

    #[test]
    fn compose_soft_requires_mkv() {
        let error = compose_args(
            "/tmp/v.mp4",
            "/tmp/s.srt",
            "/tmp/o.mp4",
            &BurnInStyleOptions::default(),
            &ComposeOptions {
                soft_subtitle: true,
                ..ComposeOptions::default()
            },
        )
        .unwrap_err();
        assert!(error.contains("MKV"));
    }

    #[test]
    fn compose_hard_mix_builds_one_complex_filter_graph() {
        let args = compose_args(
            "/tmp/v.mp4",
            "/tmp/dub.wav",
            "/tmp/o.mp4",
            &BurnInStyleOptions::default(),
            &ComposeOptions {
                audio_mode: ComposeAudioMode::Mix,
                audio_path: Some("/tmp/dub.wav".into()),
                original_audio_tracks: 1,
                ..ComposeOptions::default()
            },
        )
        .unwrap();
        let graph = args
            .windows(2)
            .find(|pair| pair[0] == "-filter_complex")
            .map(|pair| pair[1].as_str())
            .unwrap();
        assert!(graph.contains("subtitles="));
        assert!(graph.contains("sidechaincompress"));
        assert!(graph.contains("[mixed]"));
        assert!(!args.iter().any(|arg| arg == "-vf"));
    }

    #[test]
    fn compose_dual_track_only_encodes_the_appended_audio_stream() {
        let args = compose_args(
            "/tmp/v.mp4",
            "/tmp/s.srt",
            "/tmp/o.mkv",
            &BurnInStyleOptions::default(),
            &ComposeOptions {
                audio_mode: ComposeAudioMode::AddTrack,
                audio_path: Some("/tmp/dub.wav".into()),
                audio_language: Some("zho".into()),
                audio_title: Some("中文配音".into()),
                original_audio_tracks: 2,
                ..ComposeOptions::default()
            },
        )
        .unwrap();
        assert!(args.windows(2).any(|pair| pair == ["-c:a", "copy"]));
        assert!(args.windows(2).any(|pair| pair == ["-c:a:2", "aac"]));
        assert!(args
            .windows(2)
            .any(|pair| pair == ["-metadata:s:a:2", "language=zho"]));
        assert!(args
            .windows(2)
            .any(|pair| pair == ["-metadata:s:a:2", "title=中文配音"]));
    }

    #[test]
    fn compose_mix_rejects_a_video_without_original_audio() {
        let error = compose_args(
            "/tmp/v.mp4",
            "/tmp/s.srt",
            "/tmp/o.mp4",
            &BurnInStyleOptions::default(),
            &ComposeOptions {
                audio_mode: ComposeAudioMode::Mix,
                audio_path: Some("/tmp/dub.wav".into()),
                ..ComposeOptions::default()
            },
        )
        .unwrap_err();
        assert!(error.contains("no audio track"));
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn detects_bundled_videotoolbox_when_enabled() {
        if std::env::var("FINALSUB_HW_ENCODER_E2E").as_deref() != Ok("1") {
            return;
        }
        let architecture = if cfg!(target_arch = "aarch64") {
            "aarch64"
        } else {
            "x86_64"
        };
        let ffmpeg = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(format!("ffmpeg-{architecture}-apple-darwin"));
        let info = detect_hardware_encoder(&ffmpeg).await;
        assert!(info.available, "bundled FFmpeg should pass a real VT probe");
        assert_eq!(info.encoder_id.as_deref(), Some("h264_videotoolbox"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn compose_real_media_fixture_when_enabled() {
        if std::env::var("FINALSUB_COMPOSE_MEDIA_E2E").as_deref() != Ok("1") {
            return;
        }

        let architecture = if cfg!(target_arch = "aarch64") {
            "aarch64"
        } else {
            "x86_64"
        };
        let ffmpeg = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(format!("ffmpeg-{architecture}-apple-darwin"));
        assert!(
            ffmpeg.is_file(),
            "missing FFmpeg sidecar: {}",
            ffmpeg.display()
        );

        let fixture = tempfile::tempdir().unwrap();
        let video = fixture.path().join("source.mp4");
        let dub = fixture.path().join("dub.wav");
        let subtitle = fixture.path().join("captions.srt");
        let soft_output = fixture.path().join("soft-dual.mkv");
        let mixed_output = fixture.path().join("hard-mixed.mp4");
        let hardware_output = fixture.path().join("hard-videotoolbox.mp4");

        let run = |arguments: &[String]| {
            let output = std::process::Command::new(&ffmpeg)
                .args(arguments)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "FFmpeg failed:\n{}",
                String::from_utf8_lossy(&output.stderr)
            );
        };

        run(&[
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "color=c=blue:s=320x180:r=24:d=2".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "sine=frequency=440:duration=2".into(),
            "-shortest".into(),
            "-c:v".into(),
            "libx264".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            "-c:a".into(),
            "aac".into(),
            "-y".into(),
            video.to_string_lossy().into_owned(),
        ]);
        run(&[
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "sine=frequency=880:duration=2".into(),
            "-c:a".into(),
            "pcm_s16le".into(),
            "-y".into(),
            dub.to_string_lossy().into_owned(),
        ]);
        std::fs::write(
            &subtitle,
            "1\n00:00:00,000 --> 00:00:01,800\nFinalSub compose fixture\n",
        )
        .unwrap();

        let style = BurnInStyleOptions {
            preset: Some("ultrafast".into()),
            ..BurnInStyleOptions::default()
        };
        let soft_args = compose_args(
            &video.to_string_lossy(),
            &subtitle.to_string_lossy(),
            &soft_output.to_string_lossy(),
            &style,
            &ComposeOptions {
                soft_subtitle: true,
                audio_mode: ComposeAudioMode::AddTrack,
                video_encoding: None,
                audio_path: Some(dub.to_string_lossy().into_owned()),
                subtitle_language: Some("zho".into()),
                subtitle_title: Some("FinalSub Subtitles".into()),
                audio_language: Some("zho".into()),
                audio_title: Some("FinalSub Dub".into()),
                original_audio_tracks: 1,
            },
        )
        .unwrap();
        run(&soft_args);

        let probe = std::process::Command::new(&ffmpeg)
            .arg("-i")
            .arg(&soft_output)
            .output()
            .unwrap();
        let probe = String::from_utf8_lossy(&probe.stderr);
        assert_eq!(probe.matches("Audio:").count(), 2, "{probe}");
        assert_eq!(probe.matches("Subtitle:").count(), 1, "{probe}");
        assert!(probe.contains("FinalSub Dub"), "{probe}");
        assert!(probe.contains("FinalSub Subtitles"), "{probe}");
        assert!(probe.contains("(zho)"), "{probe}");

        let mixed_args = compose_args(
            &video.to_string_lossy(),
            &subtitle.to_string_lossy(),
            &mixed_output.to_string_lossy(),
            &style,
            &ComposeOptions {
                audio_mode: ComposeAudioMode::Mix,
                audio_path: Some(dub.to_string_lossy().into_owned()),
                audio_language: Some("zho".into()),
                audio_title: Some("FinalSub Mixed Dub".into()),
                original_audio_tracks: 1,
                ..ComposeOptions::default()
            },
        )
        .unwrap();
        run(&mixed_args);
        assert!(mixed_output.is_file());

        // 网页录屏常见的奇数边：软件编码原来会直接报错。
        let odd_video = fixture.path().join("odd.mkv");
        let odd_output = fixture.path().join("odd.mp4");
        run(&[
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            // 不先转成 yuv444p，生成器会自己凑成偶数边。
            "color=c=blue:s=321x181:r=24:d=1,format=yuv444p".into(),
            "-c:v".into(),
            "ffv1".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            "-y".into(),
            odd_video.to_string_lossy().into_owned(),
        ]);
        run(&burn_in_args(
            &odd_video.to_string_lossy(),
            &subtitle.to_string_lossy(),
            &odd_output.to_string_lossy(),
            &style,
        ));
        let sides = |path: &std::path::Path| {
            let probe = std::process::Command::new(&ffmpeg)
                .arg("-i")
                .arg(path)
                .output()
                .unwrap();
            let (width, height, _) = parse_video_probe(&String::from_utf8_lossy(&probe.stderr));
            (width, height)
        };
        assert_eq!(sides(&odd_video), (321, 181));
        assert_eq!(sides(&odd_output), (320, 180));

        if std::env::var("FINALSUB_HW_ENCODER_E2E").as_deref() == Ok("1") {
            let encoding = VideoEncoding {
                args: hardware_cq_args("h264_videotoolbox", 55).unwrap(),
                needs_nv12: true,
                hardware: true,
                encoder_id: "h264_videotoolbox".into(),
            };
            let hardware_args = burn_in_args_with_encoding(
                &video.to_string_lossy(),
                &subtitle.to_string_lossy(),
                &hardware_output.to_string_lossy(),
                &style,
                Some(&encoding),
            );
            run(&hardware_args);
            assert!(hardware_output.is_file());
            let probe = std::process::Command::new(&ffmpeg)
                .arg("-i")
                .arg(&hardware_output)
                .output()
                .unwrap();
            assert!(
                String::from_utf8_lossy(&probe.stderr).contains("Video: h264"),
                "hardware output must contain an H.264 video stream"
            );
        }
    }

    #[test]
    fn escape_ass_path_escapes_ffmpeg_filtergraph_metacharacters() {
        let raw = r"/media/clips/[1080p], clip; 'quote': sub\dir.srt";
        let escaped = escape_ass_path(raw);
        assert_eq!(
            escaped,
            r"/media/clips/\[1080p\]\, clip\; \'quote\'\: sub\\dir.srt"
        );
    }
}
