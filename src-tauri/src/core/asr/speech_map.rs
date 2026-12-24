//! 一段音视频里哪些时间有人说话。
//!
//! 和识别引擎无关：用内置的 Silero 语音检测把原声单独听一遍，只留下时间，
//! 拿来对照字幕，找出“有人说话、却没有字幕”的地方。

use super::vad::{SpeechTimer, SAMPLE_RATE};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::sync::mpsc::Receiver;

pub use super::vad::SpeechSpan;

const RECORDS_DIR: &str = "speech-maps";
/// 一份记录只有几 KB，留最近用到的这些就够了
const RECORDS_KEPT: usize = 300;
/// FFmpeg 这么久都读不出一点声音，多半是网盘断了或文件坏了
const STALL_TIMEOUT: Duration = Duration::from_secs(60);
const ERROR_TEXT_LIMIT: usize = 4 * 1024;
/// 视频本来就没有声音，界面按这个写提示
const NO_AUDIO: &str = "finalsub:no-audio";

/// 这个文件的记录放在哪里。路径、大小、修改时间有一样变了，就当成新文件重新听。
pub fn record_path(root: &Path, media: &Path) -> Option<PathBuf> {
    let metadata = std::fs::metadata(media).ok()?;
    let modified = metadata
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?;
    let mut hash = Sha256::new();
    hash.update(media.as_os_str().as_encoded_bytes());
    hash.update(metadata.len().to_le_bytes());
    hash.update(modified.as_nanos().to_le_bytes());
    Some(
        root.join(RECORDS_DIR)
            .join(format!("{}.json", hex::encode(hash.finalize()))),
    )
}

/// 以前听过就直接拿结果；没听过返回 `None`，和“听过但没人说话”不是一回事。
pub fn load(root: &Path, media: &Path) -> Option<Vec<SpeechSpan>> {
    let content = std::fs::read(record_path(root, media)?).ok()?;
    serde_json::from_slice(&content).ok()
}

pub fn save(record: &Path, spans: &[SpeechSpan]) -> Result<(), String> {
    let dir = record.parent().ok_or("说话时间记录缺少目录")?;
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let content = serde_json::to_vec(spans).map_err(|error| error.to_string())?;
    let temporary = record.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    std::fs::write(&temporary, content)
        .and_then(|()| std::fs::rename(&temporary, record))
        .map_err(|error| {
            let _ = std::fs::remove_file(&temporary);
            error.to_string()
        })?;
    drop_oldest(dir, RECORDS_KEPT);
    Ok(())
}

fn drop_oldest(dir: &Path, keep: usize) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut records: Vec<_> = entries
        .flatten()
        .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "json"))
        .filter_map(|entry| Some((entry.metadata().ok()?.modified().ok()?, entry.path())))
        .collect();
    records.sort_by_key(|record| std::cmp::Reverse(record.0));
    for (_, path) in records.into_iter().skip(keep) {
        let _ = std::fs::remove_file(path);
    }
}

/// 把 `audio` 从头听到尾。每读一截就报一次“听到第几毫秒了”。
///
/// 丢掉这个 future 就等于停下：FFmpeg 会被结束，检测线程跟着退出。
pub async fn listen(
    ffmpeg: &Path,
    vad_model: &Path,
    audio: &Path,
    on_progress: impl FnMut(u64),
) -> Result<Vec<SpeechSpan>, String> {
    let vad_model = vad_model.to_path_buf();
    play_to(ffmpeg, audio, on_progress, move |mut sound| {
        let mut timer = SpeechTimer::new(&vad_model)?;
        while let Some(pcm) = sound.blocking_recv() {
            timer.push(&pcm);
        }
        Ok(timer.finish())
    })
    .await
}

/// 把 `audio` 解成 16 kHz 单声道 s16le，一截截交给另一个线程上的 `hear`，直到放完。
///
/// `hear` 要一直收到没有为止；丢掉这个 future，它就收不到新的声音了。
pub(crate) async fn play_to<T: Send + 'static>(
    ffmpeg: &Path,
    audio: &Path,
    mut on_progress: impl FnMut(u64),
    hear: impl FnOnce(Receiver<Vec<u8>>) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let mut child = tokio::process::Command::new(ffmpeg)
        .args(["-nostdin", "-v", "error", "-i"])
        .arg(audio)
        .args(["-vn", "-ac", "1", "-ar"])
        .arg(SAMPLE_RATE.to_string())
        .args(["-f", "s16le", "pipe:1"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| format!("运行 FFmpeg 失败：{error}"))?;
    let mut stdout = child.stdout.take().ok_or("无法读取 FFmpeg 输出")?;
    let mut stderr = child.stderr.take().ok_or("无法读取 FFmpeg 输出")?;
    // 一直读到底，只留开头一点：不读的话，报错多的文件会把 FFmpeg 卡住
    let error_text = tokio::spawn(async move {
        let mut kept = Vec::new();
        let mut buffer = [0_u8; 4096];
        while let Ok(read @ 1..) = stderr.read(&mut buffer).await {
            let room = ERROR_TEXT_LIMIT.saturating_sub(kept.len());
            kept.extend_from_slice(&buffer[..read.min(room)]);
        }
        String::from_utf8_lossy(&kept).trim().to_string()
    });

    let (sender, receiver) = tokio::sync::mpsc::channel(8);
    let hearing = tokio::task::spawn_blocking(move || hear(receiver));

    let bytes_per_ms = SAMPLE_RATE as u64 * 2 / 1_000;
    let mut heard = 0_u64;
    let mut buffer = vec![0_u8; 64 * 1024];
    loop {
        let read = tokio::time::timeout(STALL_TIMEOUT, stdout.read(&mut buffer))
            .await
            .map_err(|_| "读取声音超时".to_string())?
            .map_err(|error| format!("读取声音失败：{error}"))?;
        // 发不出去说明听的那边已经出错退出，原因在下面取
        if read == 0 || sender.send(buffer[..read].to_vec()).await.is_err() {
            break;
        }
        heard += read as u64;
        on_progress(heard / bytes_per_ms);
    }
    drop(sender);
    let heard_out = hearing.await.map_err(|error| error.to_string())??;
    let status = child.wait().await.map_err(|error| error.to_string())?;
    if !status.success() {
        let reason = error_text.await.unwrap_or_default();
        if reason.contains("does not contain any stream") {
            return Err(NO_AUDIO.into());
        }
        return Err(format!("读取声音失败：{reason}"));
    }
    Ok(heard_out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn span(start_ms: u64, end_ms: u64) -> SpeechSpan {
        SpeechSpan { start_ms, end_ms }
    }

    #[test]
    fn a_record_belongs_to_one_version_of_one_file() {
        let dir = tempfile::tempdir().unwrap();
        let media = dir.path().join("a.mp4");
        let other = dir.path().join("b.mp4");
        std::fs::write(&media, b"first").unwrap();
        std::fs::write(&other, b"first").unwrap();
        assert_eq!(load(dir.path(), &media), None);

        save(&record_path(dir.path(), &media).unwrap(), &[span(10, 20)]).unwrap();
        assert_eq!(load(dir.path(), &media), Some(vec![span(10, 20)]));
        assert_eq!(load(dir.path(), &other), None);

        // 听过、没人说话，和没听过是两回事
        save(&record_path(dir.path(), &other).unwrap(), &[]).unwrap();
        assert_eq!(load(dir.path(), &other), Some(vec![]));

        // 同一路径换了内容，旧记录不能再用
        std::fs::write(&media, b"second version").unwrap();
        assert_eq!(load(dir.path(), &media), None);
        assert_eq!(
            record_path(dir.path(), &dir.path().join("missing.mp4")),
            None
        );
    }

    #[test]
    fn only_the_latest_records_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        for index in 0..5_u64 {
            let path = dir.path().join(format!("{index}.json"));
            std::fs::write(&path, b"[]").unwrap();
            let time = std::time::UNIX_EPOCH + Duration::from_secs(1_000 + index);
            std::fs::File::options()
                .write(true)
                .open(&path)
                .unwrap()
                .set_modified(time)
                .unwrap();
        }
        drop_oldest(dir.path(), 2);
        let mut left: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().into_string().unwrap())
            .collect();
        left.sort();
        assert_eq!(left, ["3.json", "4.json"]);
    }

    fn bundled_tools() -> (PathBuf, PathBuf) {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        (
            root.join("binaries/ffmpeg-aarch64-apple-darwin"),
            root.join("resources/vad/silero_vad.onnx"),
        )
    }

    /// 真跑内置 FFmpeg 和 Silero，听一个真实文件并打印结果：
    /// `FINALSUB_SPEECH_E2E=/path/to/media cargo test --lib speech_map -- --nocapture`
    #[tokio::test]
    async fn listens_to_a_real_file() {
        let Some(media) = std::env::var_os("FINALSUB_SPEECH_E2E").map(PathBuf::from) else {
            return;
        };
        let (ffmpeg, vad) = bundled_tools();
        let started = std::time::Instant::now();
        let mut heard = 0;
        let spans = listen(&ffmpeg, &vad, &media, |ms| heard = ms)
            .await
            .unwrap();
        println!(
            "听了 {:.1} 秒，用时 {:.2} 秒，{} 段说话",
            heard as f64 / 1000.0,
            started.elapsed().as_secs_f64(),
            spans.len()
        );
        for span in spans.iter().take(40) {
            println!("{:>8} → {:>8}", span.start_ms, span.end_ms);
        }
    }
    /// 同上，专看读不出声音时的几种结果和中途停下
    #[tokio::test]
    async fn explains_files_without_sound_and_stops_when_dropped() {
        let Some(media) = std::env::var_os("FINALSUB_SPEECH_E2E").map(PathBuf::from) else {
            return;
        };
        let (ffmpeg, vad) = bundled_tools();
        let dir = tempfile::tempdir().unwrap();
        let mute = dir.path().join("mute.mp4");
        let made = std::process::Command::new(&ffmpeg)
            .args(["-v", "error", "-f", "lavfi", "-i"])
            .args(["color=c=gray:s=320x180:r=10:d=1", "-c:v", "libx264"])
            .arg(&mute)
            .status()
            .unwrap();
        assert!(made.success());
        assert_eq!(
            listen(&ffmpeg, &vad, &mute, |_| {}).await,
            Err(NO_AUDIO.into())
        );

        let broken = dir.path().join("broken.mp4");
        std::fs::write(&broken, b"not a video").unwrap();
        let error = listen(&ffmpeg, &vad, &broken, |_| {}).await.unwrap_err();
        assert!(error.starts_with("读取声音失败："), "{error}");
        let error = listen(&ffmpeg, &dir.path().join("no-model.onnx"), &media, |_| {})
            .await
            .unwrap_err();
        assert!(error.contains("Silero"), "{error}");

        // 听到一半不要了：马上就能停，不用等它听完
        let (started, mut heard) = tokio::sync::mpsc::unbounded_channel();
        let listening = listen(&ffmpeg, &vad, &media, move |ms| {
            let _ = started.send(ms);
        });
        tokio::select! {
            _ = listening => {}
            _ = heard.recv() => {}
        }
        assert!(heard.recv().await.is_none());
    }
}
