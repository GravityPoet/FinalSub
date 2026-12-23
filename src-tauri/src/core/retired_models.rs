//! 官方已经停用的模型名。旧名字到期后只会报错，所以从停用当天起换成官方给出的替代；
//! 到期前保持用户自己的选择。只认官方服务，别家的兼容服务可能还在提供同名模型。
//!
//! 名单与日期核对于 2026-12-23：
//! - <https://developers.openai.com/api/docs/deprecations>
//! - <https://ai.google.dev/gemini-api/docs/deprecations>
//! - <https://api-docs.deepseek.com/zh-cn/updates/>

use chrono::NaiveDate;
use serde::Serialize;
use std::sync::Mutex;

/// 旧名字、停用日期、官方替代。
type Retired = (&'static [&'static str], (i32, u32, u32), &'static str);

const OPENAI: &[Retired] = &[
    // 配音
    (
        &[
            "tts-1",
            "tts-1-hd",
            "gpt-4o-mini-tts",
            "gpt-4o-mini-tts-2025-03-20",
            "gpt-4o-mini-tts-2025-12-15",
        ],
        (2027, 1, 6),
        "gpt-realtime-2.1-mini",
    ),
    // 转写
    (
        &["gpt-4o-mini-transcribe-2025-03-20"],
        (2027, 1, 20),
        "gpt-transcribe",
    ),
    (
        &[
            "whisper-1",
            "gpt-4o-transcribe",
            "gpt-4o-transcribe-diarize",
            "gpt-4o-mini-transcribe",
            "gpt-4o-mini-transcribe-2025-12-15",
        ],
        (2027, 2, 26),
        "gpt-transcribe",
    ),
    // 翻译
    (
        &["gpt-5-chat-latest", "gpt-5.1-chat-latest"],
        (2026, 7, 23),
        "gpt-5.6-sol",
    ),
    (
        &["gpt-5.2-chat-latest", "gpt-5.3-chat-latest"],
        (2026, 8, 10),
        "gpt-5.6-sol",
    ),
    (&["gpt-3.5-turbo-1106"], (2026, 9, 28), "gpt-5.6-terra"),
    (
        &[
            "gpt-3.5-turbo",
            "gpt-3.5-turbo-0125",
            "o4-mini",
            "o4-mini-2025-04-16",
        ],
        (2026, 10, 23),
        "gpt-5.6-terra",
    ),
    (
        &["gpt-4.1-nano", "gpt-4.1-nano-2025-04-14"],
        (2026, 10, 23),
        "gpt-5.6-luna",
    ),
    (
        &[
            "gpt-4",
            "gpt-4-0613",
            "gpt-4-1106-preview",
            "gpt-4-turbo",
            "gpt-4-turbo-2024-04-09",
            "gpt-4o-2024-05-13",
            "o1",
            "o1-2024-12-17",
            "o3-mini",
            "o3-mini-2025-01-31",
        ],
        (2026, 10, 23),
        "gpt-5.6-sol",
    ),
    (
        &["gpt-5", "gpt-5-2025-08-07", "o3", "o3-2025-04-16"],
        (2026, 12, 11),
        "gpt-6.2-sol",
    ),
    (
        &["gpt-5-mini", "gpt-5-mini-2025-08-07"],
        (2026, 12, 11),
        "gpt-6.1-terra",
    ),
    (
        &["gpt-5-nano", "gpt-5-nano-2025-08-07"],
        (2026, 12, 11),
        "gpt-6-luna",
    ),
    (
        &[
            "gpt-4o",
            "gpt-4o-2024-08-06",
            "gpt-4o-2024-11-20",
            "gpt-4o-mini",
            "gpt-4o-mini-2024-07-18",
            "gpt-4.1",
            "gpt-4.1-2025-04-14",
            "gpt-4.1-mini",
            "gpt-4.1-mini-2025-04-14",
        ],
        (2027, 1, 14),
        "gpt-6-luna",
    ),
    (
        &["gpt-5.4-nano", "gpt-5.4-nano-2026-03-17"],
        (2027, 4, 1),
        "gpt-6-luna",
    ),
    (
        &["gpt-5.1", "gpt-5.1-2025-11-13"],
        (2027, 4, 1),
        "gpt-6.2-sol",
    ),
];

const GEMINI: &[Retired] = &[
    (
        &[
            "gemini-2.5-pro-preview-03-25",
            "gemini-2.5-pro-preview-05-06",
            "gemini-2.5-pro-preview-06-05",
        ],
        (2025, 12, 2),
        "gemini-3.8-flash",
    ),
    (
        &["gemini-2.5-flash-preview-05-20"],
        (2025, 11, 18),
        "gemini-3.6-flash",
    ),
    (
        &["gemini-2.5-flash-preview-09-2025"],
        (2026, 2, 17),
        "gemini-3.5-flash-lite",
    ),
    (
        &["gemini-3-pro-preview"],
        (2026, 3, 9),
        "gemini-3.1-pro-preview",
    ),
    (
        &["gemini-2.5-flash-lite-preview-09-2025"],
        (2026, 3, 31),
        "gemini-3.1-flash-lite",
    ),
    (
        &["gemini-3.1-flash-lite-preview"],
        (2026, 5, 25),
        "gemini-3.1-flash-lite",
    ),
    (
        &["gemini-2.0-flash", "gemini-2.0-flash-001"],
        (2026, 6, 1),
        "gemini-3.6-flash",
    ),
    (
        &["gemini-2.0-flash-lite", "gemini-2.0-flash-lite-001"],
        (2026, 6, 1),
        "gemini-3.1-flash-lite",
    ),
    // 这两个旧名字还能用，但官方已转到新模型并按新模型计费，不如直接写明。
    (
        &["gemini-2.5-flash"],
        (2026, 12, 1),
        "gemini-3.5-flash-lite",
    ),
    (&["gemini-2.5-pro"], (2026, 12, 1), "gemini-3.8-flash"),
    (
        &["gemini-3.1-flash-lite"],
        (2027, 5, 7),
        "gemini-3.5-flash-lite",
    ),
];

const DEEPSEEK: &[Retired] = &[(
    &["deepseek-chat", "deepseek-reasoner"],
    (2026, 7, 24),
    "deepseek-flash",
)];

/// 换掉的是哪类服务，界面据此带用户去对应的设置页。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Service {
    Translation,
    Asr,
    Tts,
}

/// 换掉的一个名字，用来告诉用户发生了什么。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Replacement {
    pub service: Service,
    pub from: String,
    pub to: String,
}

fn table(endpoint: &str) -> &'static [Retired] {
    let host = reqwest::Url::parse(endpoint.trim())
        .ok()
        .and_then(|url| url.host_str().map(str::to_ascii_lowercase));
    match host.as_deref() {
        Some("api.openai.com") => OPENAI,
        Some("generativelanguage.googleapis.com") => GEMINI,
        Some("api.deepseek.com") => DEEPSEEK,
        _ => &[],
    }
}

/// `model` 在 `today` 已经停用时，返回官方替代；还能用或不认识的返回 `None`。
pub fn replacement(endpoint: &str, model: &str, today: NaiveDate) -> Option<&'static str> {
    let table = table(endpoint);
    let mut name = model
        .trim()
        .trim_start_matches("models/")
        .to_ascii_lowercase();
    let mut found = None;
    // 替代本身以后也会停用，顺着往下找；名单里没有环，见测试。
    while let Some((_, _, next)) = table.iter().find(|(names, (year, month, day), _)| {
        names.contains(&name.as_str())
            && NaiveDate::from_ymd_opt(*year, *month, *day).is_some_and(|end| today >= end)
    }) {
        found = Some(*next);
        name = (*next).to_string();
    }
    found
}

/// `model` 已停用就换成替代，返回换了什么。
pub fn replace(
    service: Service,
    endpoint: &str,
    model: &mut String,
    today: NaiveDate,
) -> Option<Replacement> {
    let next = replacement(endpoint, model, today)?;
    Some(Replacement {
        service,
        from: std::mem::replace(model, next.to_string()),
        to: next.to_string(),
    })
}

static PENDING: Mutex<Vec<Replacement>> = Mutex::new(Vec::new());

/// 留给界面提示用户的话，由 [`take_announcements`] 取走。
pub fn announce(replacements: Vec<Replacement>) {
    if let Ok(mut pending) = PENDING.lock() {
        for item in replacements {
            if !pending.contains(&item) {
                pending.push(item);
            }
        }
    }
}

pub fn take_announcements() -> Vec<Replacement> {
    PENDING
        .lock()
        .map(|mut pending| std::mem::take(&mut *pending))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    const OPENAI_URL: &str = "https://api.openai.com/v1";

    fn day(year: i32, month: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(year, month, day).unwrap()
    }

    #[test]
    fn replaces_only_from_the_shutdown_day_on() {
        let next = |today| replacement("https://api.openai.com/v1/", " GPT-4o-mini-tts ", today);
        assert_eq!(next(day(2027, 1, 5)), None);
        assert_eq!(next(day(2027, 1, 6)), Some("gpt-realtime-2.1-mini"));
        assert_eq!(
            replacement(OPENAI_URL, "gpt-5-mini", day(2026, 12, 23)),
            Some("gpt-6.1-terra")
        );
    }

    #[test]
    fn leaves_other_hosts_and_unknown_names_alone() {
        let today = day(2030, 1, 1);
        for (endpoint, model) in [
            ("http://localhost:8000/v1", "whisper-1"),
            ("https://api.groq.com/openai/v1", "gpt-4o-mini"),
            ("https://api.openai.com.example.com/v1", "gpt-4o-mini"),
            ("", "gpt-4o-mini"),
            (OPENAI_URL, "gpt-6-luna"),
            (OPENAI_URL, "my-finetune"),
        ] {
            assert_eq!(
                replacement(endpoint, model, today),
                None,
                "{endpoint} {model}"
            );
        }
    }

    #[test]
    fn follows_a_replacement_that_was_retired_later() {
        let gemini = "https://generativelanguage.googleapis.com/v1beta";
        let lite = "models/gemini-2.0-flash-lite";
        assert_eq!(
            replacement(gemini, lite, day(2026, 12, 23)),
            Some("gemini-3.1-flash-lite")
        );
        assert_eq!(
            replacement(gemini, lite, day(2027, 5, 7)),
            Some("gemini-3.5-flash-lite")
        );
    }

    #[test]
    fn table_has_valid_dates_unique_names_and_no_cycles() {
        for table in [OPENAI, GEMINI, DEEPSEEK] {
            let mut seen = std::collections::HashSet::new();
            for (names, (year, month, date), _) in table {
                assert!(NaiveDate::from_ymd_opt(*year, *month, *date).is_some());
                for name in *names {
                    assert!(seen.insert(*name), "{name} 出现了两次");
                    let mut current = *name;
                    let mut steps = 0;
                    while let Some((_, _, next)) =
                        table.iter().find(|(names, _, _)| names.contains(&current))
                    {
                        current = next;
                        steps += 1;
                        assert!(steps < 5, "{name} 的替代绕成了环");
                    }
                }
            }
        }
    }

    #[test]
    fn replace_reports_what_changed_once() {
        let mut model = "deepseek-chat".to_string();
        let mut run = || {
            let today = day(2026, 12, 23);
            replace(
                Service::Translation,
                "https://api.deepseek.com",
                &mut model,
                today,
            )
        };
        assert_eq!(
            run(),
            Some(Replacement {
                service: Service::Translation,
                from: "deepseek-chat".into(),
                to: "deepseek-flash".into()
            })
        );
        assert_eq!(run(), None);
        assert_eq!(model, "deepseek-flash");
    }
}
