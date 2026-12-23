//! 双语字幕配音时只念一种语言。字幕里的两种文字原样留着，这里只决定送去合成的是哪一半。

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::core::subtitle::split_bilingual_text;

/// 念哪一半，按在字幕里的上下位置区分。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SpokenHalf {
    Upper,
    Lower,
    Both,
}

/// 一份双语字幕：上下各是什么语言（分不清时为空），以及现在念哪一半。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BilingualDubbing {
    pub upper: String,
    pub lower: String,
    pub spoken: SpokenHalf,
}

/// 按文字认语言。汉字排在假名、谚文后面，因为日文韩文里也夹汉字；拉丁字母先当英文。
fn written_language(text: &str) -> &'static str {
    let has = |ranges: &[(u32, u32)]| {
        text.chars().any(|character| {
            ranges
                .iter()
                .any(|(first, last)| (*first..=*last).contains(&(character as u32)))
        })
    };
    if has(&[(0x3041, 0x30fa), (0xff66, 0xff9f)]) {
        "ja"
    } else if has(&[(0x1100, 0x11ff), (0xac00, 0xd7af)]) {
        "ko"
    } else if has(&[(0x3400, 0x4dbf), (0x4e00, 0x9fff), (0xf900, 0xfaff)]) {
        "zh"
    } else if has(&[(0x0400, 0x052f)]) {
        "ru"
    } else if has(&[(0x0600, 0x06ff)]) {
        "ar"
    } else if has(&[(0x0900, 0x097f)]) {
        "hi"
    } else if has(&[(0x0e00, 0x0e7f)]) {
        "th"
    } else if text
        .chars()
        .any(|character| character.is_ascii_alphabetic())
    {
        "en"
    } else {
        ""
    }
}

/// 某种语言写出来会被 `written_language` 认成什么。
fn written_as(language: &str) -> &'static str {
    match language.split(['-', '_']).next().unwrap_or_default() {
        "" | "auto" => "",
        "zh" | "yue" => "zh",
        "ja" => "ja",
        "ko" => "ko",
        "ru" | "uk" => "ru",
        "ar" => "ar",
        "hi" => "hi",
        "th" => "th",
        _ => "en",
    }
}

/// 把一句拆成上下两半。只有一行的不拆：中文里夹的英文词也是要念的。
fn split_halves(text: &str) -> Option<(String, String)> {
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    if lines.len() < 2 {
        return None;
    }
    if let Some(pair) = split_bilingual_text(text) {
        return Some(pair);
    }
    // 中日、中韩、英俄这些：找语言变过来的那一行；来回变就说明这样分不清。
    let known: Vec<(usize, &str)> = lines
        .iter()
        .enumerate()
        .map(|(row, line)| (row, written_language(line)))
        .filter(|(_, language)| !language.is_empty())
        .collect();
    let mut turns = known
        .windows(2)
        .filter(|pair| pair[0].1 != pair[1].1)
        .map(|pair| pair[1].0);
    let row = match (turns.next(), turns.next()) {
        (Some(row), None) => row,
        _ if lines.len().is_multiple_of(2) => lines.len() / 2,
        _ => return None,
    };
    Some((lines[..row].join("\n"), lines[row..].join("\n")))
}

fn same_words(left: &str, right: &str) -> bool {
    let words = |text: &str| -> String {
        text.chars()
            .filter(|character| character.is_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect()
    };
    words(left) == words(right)
}

/// 文件名里写明的译文语言，例如 `片名.finalsub.es.bilingual.srt` 里的 `es`。
fn language_in_name(stem: &str) -> Option<&str> {
    let mut parts = stem.rsplit('.');
    let bilingual = parts.next()?.starts_with("bilingual");
    let language = parts.next()?;
    (bilingual && parts.next() == Some("finalsub")).then_some(language)
}

/// 看整份字幕是不是两种语言写成的；是的话先选好念译文。
/// `target` 是设置里的目标语言，文件名里写了的优先。
pub fn detect<'a>(
    texts: impl Iterator<Item = &'a str>,
    subtitle: &Path,
    target: &str,
) -> Option<BilingualDubbing> {
    let stem = subtitle
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or_default();
    let named = stem.to_ascii_lowercase().contains("bilingual") || stem.contains("双语");
    let mut total = 0_usize;
    let mut pairs: Vec<(&'static str, &'static str)> = Vec::new();
    for text in texts {
        total += 1;
        let Some((upper, lower)) = split_halves(text) else {
            continue;
        };
        let pair = (written_language(&upper), written_language(&lower));
        // 没有文件名作证时，只有上下确实是两种文字才算，普通的两行字幕不能误认。
        if named || (pair.0 != pair.1 && !pair.0.is_empty() && !pair.1.is_empty()) {
            pairs.push(pair);
        }
    }
    if pairs.is_empty() || !(named || pairs.len() * 2 >= total) {
        return None;
    }

    let common = |pick: fn(&(&'static str, &'static str)) -> &'static str| {
        let count = |language: &str| pairs.iter().filter(|pair| pick(pair) == language).count();
        pairs
            .iter()
            .map(pick)
            .filter(|language| !language.is_empty())
            .max_by_key(|language| count(language))
            .unwrap_or_default()
    };
    let (upper, lower) = (common(|pair| pair.0), common(|pair| pair.1));
    if upper == lower {
        // 英文配西班牙文这类光看字母分不清，界面改说“上面一行、下面一行”；译文默认写在下面。
        return Some(BilingualDubbing {
            upper: String::new(),
            lower: String::new(),
            spoken: SpokenHalf::Lower,
        });
    }

    let half = |language: &str| {
        if language.is_empty() {
            None
        } else if upper == language {
            Some(SpokenHalf::Upper)
        } else if lower == language {
            Some(SpokenHalf::Lower)
        } else {
            None
        }
    };
    let from_name = language_in_name(stem);
    let spoken = from_name
        .and_then(|language| half(written_as(language)))
        .or_else(|| half(written_as(target)))
        .or_else(|| half("zh"))
        .unwrap_or(if lower == "en" {
            SpokenHalf::Upper
        } else {
            SpokenHalf::Lower
        });
    let mut found = BilingualDubbing {
        upper: upper.into(),
        lower: lower.into(),
        spoken,
    };
    if let Some(language) = from_name.filter(|language| half(written_as(language)) == Some(spoken))
    {
        // 文件名说了是西班牙文，就不再按字母当成英文。
        match spoken {
            SpokenHalf::Upper => found.upper = language.into(),
            _ => found.lower = language.into(),
        }
    }
    Some(found)
}

impl BilingualDubbing {
    /// 这一句送去合成的文字。拆不准的整句照念，宁可多念也不漏掉半句话。
    pub fn spoken_text(&self, text: &str) -> String {
        if self.spoken == SpokenHalf::Both {
            return text.to_string();
        }
        let Some((first, second)) = split_halves(text) else {
            return text.to_string();
        };
        let fits = |half: &str, language: &str| {
            let (found, expected) = (written_language(half), written_as(language));
            found.is_empty()
                || expected.is_empty()
                || found == expected
                // 一句日文可能全是汉字。
                || (found == "zh" && expected == "ja")
        };
        let (upper, lower) = if fits(&first, &self.upper) && fits(&second, &self.lower) {
            (first, second)
        } else if fits(&second, &self.upper) && fits(&first, &self.lower) {
            (second, first)
        } else if same_words(&first, &second) {
            // 人名、产品名没翻，上下两行一样，念一遍就够。
            (first, second)
        } else {
            // 这一句只有一种语言，只是写成了两行。
            return text.to_string();
        };
        if self.spoken == SpokenHalf::Upper {
            upper
        } else {
            lower
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(name: &str, target: &str, texts: &[&str]) -> Option<BilingualDubbing> {
        detect(texts.iter().copied(), Path::new(name), target)
    }

    #[test]
    fn the_translation_is_read_whichever_line_it_is_on() {
        let below = found(
            "/x/talk.srt",
            "zh",
            &["Hello there\n大家好", "Thank you\n谢谢"],
        )
        .unwrap();
        assert_eq!(
            (below.upper.as_str(), below.lower.as_str(), below.spoken),
            ("en", "zh", SpokenHalf::Lower)
        );
        assert_eq!(below.spoken_text("Hello there\n大家好"), "大家好");

        let above = found(
            "/x/talk.srt",
            "zh",
            &["大家好\nHello there", "谢谢\nThank you"],
        )
        .unwrap();
        assert_eq!(above.spoken, SpokenHalf::Upper);
        assert_eq!(above.spoken_text("大家好\nHello there"), "大家好");
        // 个别句子上下颠倒也认得。
        assert_eq!(above.spoken_text("Bye\n再见"), "再见");

        // 从中文翻成英文时，要念的是英文。
        let english = found("/x/talk.srt", "en", &["大家好\nHello there"]).unwrap();
        assert_eq!(english.spoken_text("大家好\nHello there"), "Hello there");
    }

    #[test]
    fn the_name_of_the_file_beats_the_current_setting() {
        let texts = ["大家好\nHola a todos", "谢谢\nGracias"];
        let spanish = found("/x/talk.finalsub.es.bilingual.srt", "zh", &texts).unwrap();
        assert_eq!(spanish.lower, "es");
        assert_eq!(spanish.spoken_text(texts[0]), "Hola a todos");
        // 同名文件多出来的编号不影响。
        assert_eq!(language_in_name("talk.finalsub.es.bilingual-2"), Some("es"));
        assert_eq!(language_in_name("talk.finalsub.es"), None);
        assert_eq!(language_in_name("bilingual talk"), None);
    }

    #[test]
    fn chinese_with_japanese_or_korean_is_bilingual_too() {
        let texts = ["今日はいい天気ですね\n今天天气真好", "了解\n明白"];
        let japanese = found("/x/anime.srt", "zh", &texts).unwrap();
        assert_eq!(
            (japanese.upper.as_str(), japanese.lower.as_str()),
            ("ja", "zh")
        );
        assert_eq!(japanese.spoken_text(texts[0]), "今天天气真好");
        assert_eq!(japanese.spoken_text(texts[1]), "明白");

        let korean = found("/x/drama.srt", "en", &["안녕하세요\n你好"]).unwrap();
        assert_eq!(korean.spoken_text("안녕하세요\n你好"), "你好");
    }

    #[test]
    fn subtitles_in_one_language_are_left_alone() {
        for texts in [
            &["Hello there my\nold friend", "Bye"][..],
            &["打开 Settings 再点 Save", "好了"][..],
            &["这一句太长了\n所以分成两行", "好了"][..],
            // 只有零星一两句带另一种文字。
            &["你好", "谢谢", "再见", "Keynote\n主题演讲"][..],
        ] {
            assert_eq!(found("/x/talk.srt", "zh", texts), None, "{texts:?}");
        }
    }

    #[test]
    fn nothing_is_dropped_when_a_line_cannot_be_told_apart() {
        let track = found(
            "/x/talk.srt",
            "zh",
            &["Hello there\n大家好", "Thank you\n谢谢"],
        )
        .unwrap();
        for whole in [
            "Hello there my\nold friend",
            "这一句没有原文\n只是写成了两行",
            "打开 Settings 再点 Save",
            "谢谢",
        ] {
            assert_eq!(track.spoken_text(whole), whole);
        }
        // 没翻的名字只念一遍，数字和标点跟着各自那一半。
        assert_eq!(track.spoken_text("NVIDIA.\nNVIDIA。"), "NVIDIA。");
        assert_eq!(track.spoken_text("2026\n2026 年"), "2026 年");
        assert_eq!(
            track.spoken_text("A long sentence\nin two rows\n一句长话\n也分两行"),
            "一句长话\n也分两行"
        );
    }

    #[test]
    fn two_languages_in_the_same_letters_are_split_by_row() {
        let texts = ["Good morning\nBuenos días", "Thanks\nGracias"];
        assert_eq!(found("/x/talk.srt", "es", &texts), None);
        let track = found("/x/talk.finalsub.es.bilingual.srt", "es", &texts).unwrap();
        assert_eq!((track.upper.as_str(), track.lower.as_str()), ("", ""));
        assert_eq!(track.spoken_text(texts[0]), "Buenos días");
        let upper = BilingualDubbing {
            spoken: SpokenHalf::Upper,
            ..track.clone()
        };
        assert_eq!(upper.spoken_text(texts[0]), "Good morning");
        let both = BilingualDubbing {
            spoken: SpokenHalf::Both,
            ..track
        };
        assert_eq!(both.spoken_text(texts[0]), texts[0]);
    }
}
