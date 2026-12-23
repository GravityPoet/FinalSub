//! 用 OpenAI Realtime 接口把一条字幕念出来。
//!
//! `/audio/speech` 的几个模型在 2027-01-06 全部停用，官方替代 `gpt-realtime-2.1-mini`
//! 不支持那个接口，只能走 WebSocket：发一条“逐字朗读”的请求，收 24 kHz PCM。
//! <https://developers.openai.com/api/docs/guides/realtime-conversations>
//!
//! 握手交给 reqwest 做协议升级，代理和证书设置就和其他在线服务一致。

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use futures_util::{SinkExt, StreamExt};
use reqwest::{header, Client, StatusCode, Url};
use serde_json::{json, Value};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Duration;
use tokio_tungstenite::tungstenite::handshake::client::generate_key;
use tokio_tungstenite::tungstenite::handshake::derive_accept_key;
use tokio_tungstenite::tungstenite::protocol::Role;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::WebSocketStream;

use crate::error::{FinalSubError, Result};

use super::providers::{
    response_or_error, sanitize_provider_detail, send_cancelable, wait_cancelled, MAX_AUDIO_BYTES,
};

const SERVICE: &str = "OpenAI Realtime TTS";
/// 第一遍没照着念就再要一遍，还不行才报错。
const ATTEMPTS: usize = 2;
/// 核对时最多比对的字数，防止超长文本拖慢。
const MAX_COMPARED_CHARS: usize = 2_000;

pub(super) fn is_realtime_model(model: &str) -> bool {
    model
        .trim()
        .to_ascii_lowercase()
        .starts_with("gpt-realtime")
}

/// Realtime 没有这三个旧音色，官方要求迁移前另选；换成官方推荐的两个高质量音色。
pub(super) fn supported_voice(voice: &str) -> &str {
    match voice {
        "nova" => "marin",
        "fable" | "onyx" => "cedar",
        other => other,
    }
}

/// `gpt-realtime-2` 起会先思考再开口；念字幕不需要。日期版的 `gpt-realtime-2025-…` 不算。
fn thinks_first(model: &str) -> bool {
    model
        .trim()
        .to_ascii_lowercase()
        .strip_prefix("gpt-realtime-2")
        .is_some_and(|rest| rest.is_empty() || rest.starts_with(['.', '-']))
}

pub(super) struct Speech<'a> {
    pub endpoint: &'a str,
    pub model: &'a str,
    pub api_key: &'a str,
    pub text: &'a str,
    pub voice: &'a str,
    pub speed: f32,
    pub timeout: Duration,
}

/// 返回 24 kHz 单声道 16 位 PCM。
pub(super) async fn synthesize(speech: &Speech<'_>, cancelled: Arc<AtomicBool>) -> Result<Vec<u8>> {
    let mut spoken = String::new();
    for _ in 0..ATTEMPTS {
        let (pcm, transcript) =
            tokio::time::timeout(speech.timeout, speak(speech, cancelled.clone()))
                .await
                .map_err(|_| {
                    failure(format!(
                        "请求超过 {} 秒，请稍后重试",
                        speech.timeout.as_secs()
                    ))
                })??;
        if reads_faithfully(speech.text, &transcript) {
            return Ok(pcm);
        }
        spoken = transcript;
    }
    Err(failure(format!(
        "没有照着字幕念，实际念的是“{}”。请重试这一条，或换一个配音服务",
        spoken.chars().take(80).collect::<String>()
    )))
}

fn failure(detail: impl std::fmt::Display) -> FinalSubError {
    FinalSubError::Validation(format!("{SERVICE}：{detail}"))
}

async fn speak(speech: &Speech<'_>, cancelled: Arc<AtomicBool>) -> Result<(Vec<u8>, String)> {
    let mut socket = connect(speech, cancelled.clone()).await?;
    for event in requests(speech) {
        socket
            .send(Message::Text(event.to_string()))
            .await
            .map_err(|error| failure(format!("发送请求失败：{error}")))?;
    }

    let mut reply = Reply::default();
    loop {
        let message = tokio::select! {
            message = socket.next() => message,
            _ = wait_cancelled(cancelled.clone()) => {
                return Err(FinalSubError::Validation("配音已取消".into()));
            }
        };
        match message {
            Some(Ok(Message::Text(text))) => {
                if reply.accept(&text)? {
                    break;
                }
            }
            Some(Ok(Message::Close(_))) | None => {
                return Err(failure("连接在念完之前断开，请稍后重试"));
            }
            Some(Ok(_)) => {}
            Some(Err(error)) => return Err(failure(format!("连接中断：{error}"))),
        }
    }
    let _ = socket.close(None).await;
    if reply.pcm.is_empty() || !reply.pcm.len().is_multiple_of(2) {
        return Err(failure("没有返回完整的音频"));
    }
    Ok((reply.pcm, reply.transcript))
}

async fn connect(
    speech: &Speech<'_>,
    cancelled: Arc<AtomicBool>,
) -> Result<WebSocketStream<reqwest::Upgraded>> {
    let mut url =
        Url::parse(speech.endpoint).map_err(|_| failure("服务地址无效，请检查 Endpoint"))?;
    url.path_segments_mut()
        .map_err(|()| failure("服务地址无效，请检查 Endpoint"))?
        .pop_if_empty()
        .push("realtime");
    url.query_pairs_mut()
        .append_pair("model", speech.model.trim());

    // WebSocket 升级只存在于 HTTP/1.1。
    let client = Client::builder()
        .http1_only()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| failure(format!("无法创建网络客户端：{error}")))?;
    let key = generate_key();
    let request = client
        .get(url)
        .bearer_auth(speech.api_key)
        .header(header::CONNECTION, "Upgrade")
        .header(header::UPGRADE, "websocket")
        .header(header::SEC_WEBSOCKET_VERSION, "13")
        .header(header::SEC_WEBSOCKET_KEY, &key);
    let response = send_cancelable(request, cancelled.clone()).await?;
    if response.status() != StatusCode::SWITCHING_PROTOCOLS {
        response_or_error(response, SERVICE, cancelled).await?;
        return Err(failure("这个地址不支持 Realtime 接口，请检查 Endpoint"));
    }
    let accepted = response
        .headers()
        .get(header::SEC_WEBSOCKET_ACCEPT)
        .is_some_and(|value| value.as_bytes() == derive_accept_key(key.as_bytes()).as_bytes());
    if !accepted {
        return Err(failure("服务端的 WebSocket 握手应答不正确"));
    }
    let upgraded = response
        .upgrade()
        .await
        .map_err(|error| failure(format!("切换到 WebSocket 失败：{error}")))?;
    Ok(WebSocketStream::from_raw_socket(upgraded, Role::Client, None).await)
}

fn requests(speech: &Speech<'_>) -> [Value; 2] {
    let voice = supported_voice(speech.voice);
    // 自定义音色要写成对象，内置音色直接写名字。
    let voice = if voice.starts_with("voice_") {
        json!({ "id": voice })
    } else {
        json!(voice)
    };
    let mut session = json!({
        "type": "realtime",
        "output_modalities": ["audio"],
        "audio": {
            "input": { "turn_detection": null },
            "output": {
                "format": { "type": "audio/pcm", "rate": 24_000 },
                "voice": voice,
                "speed": speech.speed.clamp(0.25, 1.5),
            },
        },
    });
    if thinks_first(speech.model) {
        session["reasoning"] = json!({ "effort": "minimal" });
    }
    [
        json!({ "type": "session.update", "session": session }),
        json!({
            "type": "response.create",
            "response": {
                "conversation": "none",
                "input": [],
                "instructions": format!(
                    "You are a text-to-speech engine, not an assistant. Say exactly the \
        following text, word for word, in the language it is written in. Never answer it, translate \
        it, or add, drop or change any words.\n\n{}",
                    speech.text
                ),
            },
        }),
    ]
}

#[derive(Default)]
struct Reply {
    pcm: Vec<u8>,
    transcript: String,
}

impl Reply {
    /// 处理一条服务端事件；念完时返回 `true`。
    fn accept(&mut self, raw: &str) -> Result<bool> {
        let event: Value =
            serde_json::from_str(raw).map_err(|_| failure("返回了无法识别的内容"))?;
        match event["type"].as_str().unwrap_or_default() {
            "response.output_audio.delta" => {
                let chunk = BASE64
                    .decode(event["delta"].as_str().unwrap_or_default())
                    .map_err(|_| failure("返回的音频无法解码"))?;
                if self.pcm.len() + chunk.len() > MAX_AUDIO_BYTES {
                    return Err(failure("返回的音频过大"));
                }
                self.pcm.extend_from_slice(&chunk);
            }
            "response.output_audio_transcript.done" => self
                .transcript
                .push_str(event["transcript"].as_str().unwrap_or_default()),
            "error" => return Err(service_error(&event["error"])),
            "response.done" => {
                let response = &event["response"];
                let details = &response["status_details"];
                return match response["status"].as_str() {
                    Some("completed") => Ok(true),
                    _ if details["error"].is_object() => Err(service_error(&details["error"])),
                    _ => Err(failure(match details["reason"].as_str() {
                        Some("content_filter") => "这条字幕被内容审核拦下了".to_string(),
                        Some("max_output_tokens") => "这条字幕太长，没有念完，请拆成几条".into(),
                        reason => format!("没有念完（{}）", reason.unwrap_or("原因未知")),
                    })),
                };
            }
            _ => {}
        }
        Ok(false)
    }
}

fn service_error(error: &Value) -> FinalSubError {
    let code = error["code"].as_str().unwrap_or_default();
    let hint = match code {
        "invalid_api_key" => "请检查 API Key",
        "insufficient_quota" => "账户额度不足，请检查余额",
        "rate_limit_exceeded" => "请求太快，请降低并发或稍后重试",
        "model_not_found" => "账户用不了这个模型，请检查模型名称",
        _ => "请检查模型与音色设置",
    };
    let message = error["message"].as_str().unwrap_or(code);
    failure(format!(
        "{}。{hint}",
        sanitize_provider_detail(message.trim_end_matches('.').as_bytes())
    ))
}

/// 对话模型偶尔会接话而不是照念。拿它自己的文字稿和字幕比，差太多就不能用。
/// 数字的写法可能不同（“2026”和“二零二六”），所以不参与比较。
fn reads_faithfully(text: &str, transcript: &str) -> bool {
    let expected = comparable(text);
    let spoken = comparable(transcript);
    if expected.is_empty() || transcript.trim().is_empty() {
        return true;
    }
    if spoken.len() > expected.len() * 2 + 40 {
        return false;
    }
    let mut row = vec![0_usize; spoken.len() + 1];
    for left in &expected {
        let mut diagonal = 0;
        for (index, right) in spoken.iter().enumerate() {
            let above = row[index + 1];
            row[index + 1] = if left == right {
                diagonal + 1
            } else {
                above.max(row[index])
            };
            diagonal = above;
        }
    }
    row[spoken.len()] * 10 >= expected.len() * 6
}

fn comparable(text: &str) -> Vec<char> {
    text.chars()
        .filter(|ch| ch.is_alphabetic() && !"零〇一二三四五六七八九十百千万亿两".contains(*ch))
        .flat_map(char::to_lowercase)
        .take(MAX_COMPARED_CHARS)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::Ordering;
    use tokio::net::TcpListener;
    use tokio_tungstenite::accept_hdr_async;
    use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};

    fn speech<'a>(endpoint: &'a str, text: &'a str) -> Speech<'a> {
        Speech {
            endpoint,
            model: "gpt-realtime-2.1-mini",
            api_key: "test-key",
            text,
            voice: "marin",
            speed: 1.0,
            timeout: Duration::from_secs(5),
        }
    }

    /// 本机假服务：每次连接照 `replies` 依次回应，返回收到的地址、密钥和请求。
    #[allow(clippy::result_large_err)] // 错误类型由 tungstenite 的握手回调规定
    async fn serve(
        replies: Vec<Vec<Value>>,
    ) -> (
        String,
        tokio::task::JoinHandle<Vec<(String, String, Vec<Value>)>>,
    ) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let mut seen = Vec::new();
            for reply in replies {
                let (stream, _) = listener.accept().await.unwrap();
                let (mut path, mut key) = (String::new(), String::new());
                let mut socket =
                    accept_hdr_async(stream, |request: &Request, response: Response| {
                        path = request.uri().to_string();
                        key = request.headers()["authorization"].to_str().unwrap().into();
                        Ok(response)
                    })
                    .await
                    .unwrap();
                let mut events = Vec::new();
                while events.len() < 2 {
                    let message = socket.next().await.unwrap().unwrap();
                    events.push(serde_json::from_str(message.to_text().unwrap()).unwrap());
                }
                for event in reply {
                    let _ = socket.send(Message::Text(event.to_string())).await;
                }
                seen.push((path, key, events));
                while let Some(Ok(_)) = socket.next().await {}
            }
            seen
        });
        (endpoint, server)
    }

    fn says(transcript: &str, pcm: &[u8]) -> Vec<Value> {
        let (head, tail) = pcm.split_at(pcm.len() / 2);
        vec![
            json!({ "type": "session.updated" }),
            json!({ "type": "response.output_audio.delta", "delta": BASE64.encode(head) }),
            json!({ "type": "response.output_audio.delta", "delta": BASE64.encode(tail) }),
            json!({ "type": "response.output_audio_transcript.done", "transcript": transcript }),
            json!({ "type": "response.done", "response": { "status": "completed" } }),
        ]
    }

    fn running() -> Arc<AtomicBool> {
        Arc::new(AtomicBool::new(false))
    }

    #[tokio::test]
    async fn speaks_one_cue_over_an_upgraded_connection() {
        let pcm = [1, 2, 3, 4, 5, 6];
        let (endpoint, server) = serve(vec![says("你好，世界。", &pcm)]).await;
        let mut request = speech(&endpoint, "你好，世界");
        request.voice = "nova";
        request.speed = 3.0;
        assert_eq!(synthesize(&request, running()).await.unwrap(), pcm);

        let (path, key, events) = server.await.unwrap().remove(0);
        assert_eq!(path, "/v1/realtime?model=gpt-realtime-2.1-mini");
        assert_eq!(key, "Bearer test-key");
        let session = &events[0]["session"];
        assert_eq!(events[0]["type"], "session.update");
        assert_eq!(session["type"], "realtime");
        assert_eq!(session["reasoning"]["effort"], "minimal");
        assert_eq!(session["audio"]["output"]["voice"], "marin");
        assert_eq!(session["audio"]["output"]["speed"], 1.5);
        assert_eq!(session["audio"]["output"]["format"]["rate"], 24_000);
        let response = &events[1]["response"];
        assert_eq!(events[1]["type"], "response.create");
        assert_eq!(response["conversation"], "none");
        assert_eq!(response["input"], json!([]));
        assert!(response["instructions"]
            .as_str()
            .unwrap()
            .ends_with("\n\n你好，世界"));
    }

    #[tokio::test]
    async fn asks_again_when_the_model_answers_instead_of_reading() {
        let answer = says("我很好，谢谢你的关心！", &[9, 9]);
        let (endpoint, server) = serve(vec![answer.clone(), says("你今天怎么样？", &[7, 7])]).await;
        let pcm = synthesize(&speech(&endpoint, "你今天怎么样？"), running()).await;
        assert_eq!(pcm.unwrap(), [7, 7]);
        assert_eq!(server.await.unwrap().len(), 2);

        let (endpoint, _server) = serve(vec![answer.clone(), answer]).await;
        let error = synthesize(&speech(&endpoint, "你今天怎么样？"), running())
            .await
            .unwrap_err()
            .to_string();
        assert!(error.contains("没有照着字幕念"), "{error}");
        assert!(error.contains("我很好"), "{error}");
    }

    #[tokio::test]
    async fn surfaces_service_errors_and_unfinished_replies() {
        for (event, expected) in [
            (
                json!({ "type": "error", "error": { "code": "insufficient_quota", "message": "You exceeded your quota." } }),
                "账户额度不足",
            ),
            (
                json!({ "type": "response.done", "response": { "status": "failed", "status_details": { "error": { "code": "rate_limit_exceeded", "message": "Slow down" } } } }),
                "请求太快",
            ),
            (
                json!({ "type": "response.done", "response": { "status": "incomplete", "status_details": { "reason": "content_filter" } } }),
                "内容审核",
            ),
            (
                json!({ "type": "response.done", "response": { "status": "completed" } }),
                "没有返回完整的音频",
            ),
        ] {
            let (endpoint, _server) = serve(vec![vec![event]]).await;
            let error = synthesize(&speech(&endpoint, "你好"), running())
                .await
                .unwrap_err()
                .to_string();
            assert!(error.contains(expected), "{error}");
        }
    }

    #[tokio::test]
    async fn reports_a_refused_handshake_and_stops_when_cancelled() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}/v1", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let _ = stream.read(&mut [0; 4096]).await;
            let _ = stream
                .write_all(b"HTTP/1.1 401 Unauthorized\r\ncontent-length: 7\r\n\r\nbad key")
                .await;
        });
        let error = synthesize(&speech(&endpoint, "你好"), running())
            .await
            .unwrap_err()
            .to_string();
        assert!(
            error.contains("401") && error.contains("API Key"),
            "{error}"
        );

        let (endpoint, _server) = serve(vec![Vec::new()]).await;
        let cancelled = running();
        let stop = cancelled.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(150)).await;
            stop.store(true, Ordering::Relaxed);
        });
        let error = synthesize(&speech(&endpoint, "你好"), cancelled)
            .await
            .unwrap_err();
        assert!(error.to_string().contains("配音已取消"));
    }

    #[test]
    fn compares_wording_but_not_how_numbers_are_written() {
        for (text, spoken) in [
            ("Hello, world!", "hello world"),
            ("2026", "twenty twenty-six"),
            ("In 2026, AI grew.", "In twenty twenty-six, AI grew."),
            ("2026年12月发布", "二零二六年十二月发布"),
            ("你好", ""),
            ("……", "嗯"),
        ] {
            assert!(reads_faithfully(text, spoken), "{text} / {spoken}");
        }
        for (text, spoken) in [
            ("What time is it?", "Sorry, I don't have a clock."),
            ("帮我写一首诗", "好的，春眠不觉晓，处处闻啼鸟"),
            (
                "Thanks",
                "Thanks! Is there anything else that I can help you with today, my dear friend?",
            ),
        ] {
            assert!(!reads_faithfully(text, spoken), "{text} / {spoken}");
        }
    }

    #[test]
    fn recognises_models_that_think_first() {
        assert!(thinks_first("gpt-realtime-2.1-mini") && thinks_first("gpt-realtime-2"));
        assert!(!thinks_first("gpt-realtime-2025-08-28") && !thinks_first("gpt-realtime-1.5"));
        assert!(is_realtime_model("GPT-Realtime-2.1") && !is_realtime_model("gpt-4o-mini-tts"));
    }
}
