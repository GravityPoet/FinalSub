use serde::{Deserialize, Serialize};
use std::ffi::OsStr;
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::{Mutex, MutexGuard, OwnedSemaphorePermit, Semaphore};

use super::engine::{
    prepare_voxcpm_request, synthesize_local, LocalTtsSynthesisRequest, TtsEngineCache,
    TtsSynthesisResult,
};
use super::models::{resolve_ready_model_at_path, ReadyTtsModel};
use crate::error::{FinalSubError, Result};

const TTS_WORKER_ARG: &str = "--finalsub-tts-worker";
const PROTOCOL_VERSION: u32 = 1;
const MAX_PROTOCOL_LINE_BYTES: usize = 64 * 1024;
const RESPONSE_POLL_INTERVAL: Duration = Duration::from_millis(50);
const WORKER_START_TIMEOUT: Duration = Duration::from_secs(5);
const WORKER_STOP_TIMEOUT: Duration = Duration::from_secs(2);
const MAX_TTS_WORKERS: usize = 3;
const VOXCPM_WORKER: &str = include_str!("voxcpm_worker.py");
/// VoxCPM2 加载后约占 5 GB 内存：同时只开一个，这么久没有新句子就停掉
const VOXCPM_IDLE: Duration = Duration::from_secs(120);

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
enum TtsWorkerRequest {
    Ping {
        protocol_version: u32,
        request_id: String,
    },
    Synthesize {
        protocol_version: u32,
        request_id: String,
        model_id: String,
        model_path: String,
        synthesis: Box<LocalTtsSynthesisRequest>,
    },
    Dispose {
        protocol_version: u32,
        request_id: String,
    },
}

impl TtsWorkerRequest {
    fn request_id(&self) -> &str {
        match self {
            Self::Ping { request_id, .. }
            | Self::Synthesize { request_id, .. }
            | Self::Dispose { request_id, .. } => request_id,
        }
    }

    fn protocol_version(&self) -> u32 {
        match self {
            Self::Ping {
                protocol_version, ..
            }
            | Self::Synthesize {
                protocol_version, ..
            }
            | Self::Dispose {
                protocol_version, ..
            } => *protocol_version,
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct TtsWorkerResponse {
    protocol_version: u32,
    request_id: String,
    worker_pid: u32,
    ok: bool,
    result: Option<TtsSynthesisResult>,
    error: Option<String>,
}

impl TtsWorkerResponse {
    fn success(request_id: String, result: Option<TtsSynthesisResult>) -> Self {
        Self {
            protocol_version: PROTOCOL_VERSION,
            request_id,
            worker_pid: std::process::id(),
            ok: true,
            result,
            error: None,
        }
    }

    fn failure(request_id: String, error: impl Into<String>) -> Self {
        Self {
            protocol_version: PROTOCOL_VERSION,
            request_id,
            worker_pid: std::process::id(),
            ok: false,
            result: None,
            error: Some(error.into()),
        }
    }
}

fn validate_request_envelope(request: &TtsWorkerRequest) -> Result<()> {
    if request.protocol_version() != PROTOCOL_VERSION {
        return Err(FinalSubError::Validation(format!(
            "TTS worker 协议版本不匹配：期望 {PROTOCOL_VERSION}"
        )));
    }
    let request_id = request.request_id();
    if request_id.is_empty() || request_id.len() > 128 || request_id.chars().any(char::is_control) {
        return Err(FinalSubError::Validation("TTS worker 请求 ID 无效".into()));
    }
    Ok(())
}

fn write_worker_response(
    output: &mut impl Write,
    response: &TtsWorkerResponse,
) -> std::result::Result<(), ()> {
    let encoded = serde_json::to_vec(response).map_err(|_| ())?;
    if encoded.len() > MAX_PROTOCOL_LINE_BYTES {
        return Err(());
    }
    output.write_all(&encoded).map_err(|_| ())?;
    output.write_all(b"\n").map_err(|_| ())?;
    output.flush().map_err(|_| ())
}

#[derive(Debug, PartialEq, Eq)]
enum ProtocolLine {
    Eof,
    Data,
    TooLarge,
}

fn read_protocol_line(
    input: &mut impl BufRead,
    buffer: &mut Vec<u8>,
) -> std::io::Result<ProtocolLine> {
    buffer.clear();
    let mut too_large = false;
    let mut read_any = false;
    loop {
        let available = input.fill_buf()?;
        if available.is_empty() {
            return Ok(if !read_any {
                ProtocolLine::Eof
            } else if too_large {
                ProtocolLine::TooLarge
            } else {
                ProtocolLine::Data
            });
        }
        read_any = true;
        let newline = available.iter().position(|byte| *byte == b'\n');
        let payload_len = newline.unwrap_or(available.len());
        if !too_large {
            let remaining = MAX_PROTOCOL_LINE_BYTES.saturating_sub(buffer.len());
            let copied = payload_len.min(remaining);
            buffer.extend_from_slice(&available[..copied]);
            if copied < payload_len {
                too_large = true;
                buffer.clear();
            }
        }
        let consumed = newline.map_or(available.len(), |index| index + 1);
        input.consume(consumed);
        if newline.is_some() {
            return Ok(if too_large {
                ProtocolLine::TooLarge
            } else {
                ProtocolLine::Data
            });
        }
    }
}

fn run_worker_stdio() -> i32 {
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut input = stdin.lock();
    let mut output = stdout.lock();
    let cache: TtsEngineCache = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    let mut line = Vec::with_capacity(4 * 1024);

    loop {
        let status = match read_protocol_line(&mut input, &mut line) {
            Ok(status) => status,
            Err(_) => return 2,
        };
        match status {
            ProtocolLine::Eof => return 0,
            ProtocolLine::TooLarge => {
                if write_worker_response(
                    &mut output,
                    &TtsWorkerResponse::failure("invalid".into(), "TTS worker 请求过大"),
                )
                .is_err()
                {
                    return 3;
                }
                continue;
            }
            ProtocolLine::Data => {}
        }

        let parsed = serde_json::from_slice::<TtsWorkerRequest>(&line);
        let request = match parsed {
            Ok(request) => request,
            Err(_) => {
                if write_worker_response(
                    &mut output,
                    &TtsWorkerResponse::failure("invalid".into(), "TTS worker 请求格式无效"),
                )
                .is_err()
                {
                    return 3;
                }
                continue;
            }
        };
        let request_id = request.request_id().to_string();
        let response = match validate_request_envelope(&request) {
            Err(error) => TtsWorkerResponse::failure(request_id, error.to_string()),
            Ok(()) => match request {
                TtsWorkerRequest::Ping { request_id, .. } => {
                    TtsWorkerResponse::success(request_id, None)
                }
                TtsWorkerRequest::Synthesize {
                    request_id,
                    model_id,
                    model_path,
                    synthesis,
                    ..
                } => match resolve_ready_model_at_path(&model_id, &model_path).and_then(|model| {
                    synthesize_local(&cache, model, *synthesis, Arc::new(AtomicBool::new(false)))
                }) {
                    Ok(result) => TtsWorkerResponse::success(request_id, Some(result)),
                    Err(error) => TtsWorkerResponse::failure(request_id, error.to_string()),
                },
                TtsWorkerRequest::Dispose { request_id, .. } => {
                    let response = TtsWorkerResponse::success(request_id, None);
                    return if write_worker_response(&mut output, &response).is_ok() {
                        0
                    } else {
                        3
                    };
                }
            },
        };
        if write_worker_response(&mut output, &response).is_err() {
            return 3;
        }
    }
}

fn is_worker_invocation<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let mut args = args.into_iter();
    let _executable = args.next();
    args.next()
        .is_some_and(|arg| arg.as_ref() == OsStr::new(TTS_WORKER_ARG))
        && args.next().is_none()
}

pub fn maybe_run_tts_worker() -> Option<i32> {
    is_worker_invocation(std::env::args_os()).then(run_worker_stdio)
}

struct TtsWorkerProcess {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    response_buffer: Vec<u8>,
    response_too_large: bool,
}

/// 一组工作进程：用到才启动，都忙着时排队等。
struct WorkerPool {
    processes: Vec<Mutex<Option<TtsWorkerProcess>>>,
    capacity: Arc<Semaphore>,
    next_slot: AtomicUsize,
    /// 念过多少句，用来判断是不是一直闲着
    spoken: AtomicU64,
}

impl WorkerPool {
    fn new(size: usize) -> Arc<Self> {
        Arc::new(Self {
            processes: (0..size).map(|_| Mutex::new(None)).collect(),
            capacity: Arc::new(Semaphore::new(size)),
            next_slot: AtomicUsize::new(0),
            spoken: AtomicU64::new(0),
        })
    }

    async fn acquire_capacity(&self, cancelled: &AtomicBool) -> Result<OwnedSemaphorePermit> {
        loop {
            if cancelled.load(Ordering::Relaxed) {
                return Err(FinalSubError::Validation("配音已取消".into()));
            }
            if let Ok(result) = tokio::time::timeout(
                RESPONSE_POLL_INTERVAL,
                self.capacity.clone().acquire_owned(),
            )
            .await
            {
                return result
                    .map_err(|_| FinalSubError::EngineNotReady("本地 TTS worker 池已关闭".into()));
            }
        }
    }

    async fn lock_available_process(
        &self,
        cancelled: &AtomicBool,
    ) -> Result<MutexGuard<'_, Option<TtsWorkerProcess>>> {
        let size = self.processes.len();
        let start = self.next_slot.fetch_add(1, Ordering::Relaxed) % size;
        loop {
            if cancelled.load(Ordering::Relaxed) {
                return Err(FinalSubError::Validation("配音已取消".into()));
            }
            for offset in 0..size {
                let index = (start + offset) % size;
                if let Ok(guard) = self.processes[index].try_lock() {
                    if guard.is_some() {
                        return Ok(guard);
                    }
                }
            }
            for offset in 0..size {
                let index = (start + offset) % size;
                if let Ok(guard) = self.processes[index].try_lock() {
                    return Ok(guard);
                }
            }
            tokio::time::sleep(RESPONSE_POLL_INTERVAL).await;
        }
    }

    /// 停掉闲着的进程，只留前 `keep` 个备用。
    async fn stop_idle(&self, keep: usize) {
        for process in self.processes.iter().skip(keep) {
            if let Ok(mut process) = process.try_lock() {
                TtsWorkerManager::stop_process(&mut process).await;
            }
        }
        self.next_slot.store(0, Ordering::Relaxed);
    }

    /// 等手上的句子念完，再把进程全部停掉。
    async fn stop(&self) {
        let everyone = self.processes.len() as u32;
        let Ok(_capacity) = self.capacity.clone().acquire_many_owned(everyone).await else {
            return;
        };
        for process in &self.processes {
            TtsWorkerManager::stop_process(&mut *process.lock().await).await;
        }
        self.next_slot.store(0, Ordering::Relaxed);
    }
}

#[derive(Clone)]
pub(crate) struct TtsWorkerManager {
    /// FinalSub 自己运行的模型
    native: Arc<WorkerPool>,
    /// 借用户的 Python 运行的 VoxCPM2
    voxcpm: Arc<WorkerPool>,
    executable: Arc<PathBuf>,
}

impl Default for TtsWorkerManager {
    fn default() -> Self {
        let executable = std::env::current_exe().unwrap_or_else(|_| PathBuf::new());
        Self {
            native: WorkerPool::new(MAX_TTS_WORKERS),
            voxcpm: WorkerPool::new(1),
            executable: Arc::new(executable),
        }
    }
}

impl TtsWorkerManager {
    async fn send_request(
        process: &mut TtsWorkerProcess,
        request: &TtsWorkerRequest,
    ) -> Result<()> {
        let encoded = serde_json::to_vec(request)?;
        if encoded.len() > MAX_PROTOCOL_LINE_BYTES {
            return Err(FinalSubError::Validation("TTS worker 请求过大".into()));
        }
        process.stdin.write_all(&encoded).await?;
        process.stdin.write_all(b"\n").await?;
        process.stdin.flush().await?;
        Ok(())
    }

    async fn read_response(process: &mut TtsWorkerProcess) -> Result<TtsWorkerResponse> {
        loop {
            let available = process.stdout.fill_buf().await?;
            if available.is_empty() {
                return Err(FinalSubError::EngineNotReady(
                    "本地 TTS worker 已退出".into(),
                ));
            }
            let newline = available.iter().position(|byte| *byte == b'\n');
            let payload_len = newline.unwrap_or(available.len());
            if !process.response_too_large {
                let remaining =
                    MAX_PROTOCOL_LINE_BYTES.saturating_sub(process.response_buffer.len());
                let copied = payload_len.min(remaining);
                process
                    .response_buffer
                    .extend_from_slice(&available[..copied]);
                if copied < payload_len {
                    process.response_too_large = true;
                    process.response_buffer.clear();
                }
            }
            let consumed = newline.map_or(available.len(), |index| index + 1);
            process.stdout.consume(consumed);
            if newline.is_some() {
                if process.response_too_large {
                    process.response_too_large = false;
                    process.response_buffer.clear();
                    return Err(FinalSubError::EngineNotReady(
                        "本地 TTS worker 返回了过大响应".into(),
                    ));
                }
                let line = std::mem::take(&mut process.response_buffer);
                return Ok(serde_json::from_slice(&line)?);
            }
        }
    }

    async fn terminate(process: &mut Option<TtsWorkerProcess>) {
        if let Some(mut worker) = process.take() {
            let _ = worker.child.kill().await;
            let _ = tokio::time::timeout(WORKER_STOP_TIMEOUT, worker.child.wait()).await;
        }
    }

    /// 这个模型由谁来念：VoxCPM2 用用户的 Python，其他模型用 FinalSub 自己。
    fn worker_command(&self, model: &ReadyTtsModel) -> Result<Command> {
        if let Some(python) = &model.runtime {
            let mut command = Command::new(python);
            // -I 不受用户的环境变量和当前目录影响，-B 不往用户的环境里写缓存
            command
                .args(["-I", "-B", "-u", "-c", VOXCPM_WORKER])
                .env("HF_HUB_OFFLINE", "1")
                .env("TRANSFORMERS_OFFLINE", "1")
                .env("TOKENIZERS_PARALLELISM", "false");
            return Ok(command);
        }
        if self.executable.as_os_str().is_empty() || !self.executable.is_absolute() {
            return Err(FinalSubError::EngineNotReady(
                "无法定位 FinalSub 可执行文件，不能启动本地 TTS worker".into(),
            ));
        }
        let mut command = Command::new(self.executable.as_ref());
        command.arg(TTS_WORKER_ARG);
        Ok(command)
    }

    async fn spawn_worker(mut command: Command) -> Result<TtsWorkerProcess> {
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|error| {
                FinalSubError::EngineNotReady(format!("无法启动本地 TTS worker：{error}"))
            })?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| FinalSubError::EngineNotReady("无法连接 TTS worker 输入".into()))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| FinalSubError::EngineNotReady("无法连接 TTS worker 输出".into()))?;
        let mut process = TtsWorkerProcess {
            child,
            stdin,
            stdout: BufReader::new(stdout),
            response_buffer: Vec::with_capacity(1024),
            response_too_large: false,
        };
        let request_id = uuid::Uuid::new_v4().to_string();
        let ping = TtsWorkerRequest::Ping {
            protocol_version: PROTOCOL_VERSION,
            request_id: request_id.clone(),
        };
        Self::send_request(&mut process, &ping).await?;
        let response =
            tokio::time::timeout(WORKER_START_TIMEOUT, Self::read_response(&mut process))
                .await
                .map_err(|_| FinalSubError::EngineNotReady("本地 TTS worker 启动超时".into()))??;
        if response.protocol_version != PROTOCOL_VERSION
            || response.request_id != request_id
            || !response.ok
            || response.worker_pid == std::process::id()
        {
            let _ = process.child.kill().await;
            return Err(FinalSubError::EngineNotReady(
                "本地 TTS worker 启动握手失败".into(),
            ));
        }
        Ok(process)
    }

    async fn ensure_worker(
        &self,
        process: &mut Option<TtsWorkerProcess>,
        model: &ReadyTtsModel,
    ) -> Result<()> {
        let must_restart = match process.as_mut() {
            Some(worker) => match worker.child.try_wait() {
                Ok(None) => false,
                Ok(Some(_)) | Err(_) => true,
            },
            None => true,
        };
        if must_restart {
            Self::terminate(process).await;
            *process = Some(Self::spawn_worker(self.worker_command(model)?).await?);
        }
        Ok(())
    }

    fn cleanup_temporary_output(request: &LocalTtsSynthesisRequest) {
        let output = Path::new(request.output_path.trim());
        if output.is_absolute()
            && output.extension().and_then(|value| value.to_str()) == Some("wav")
        {
            let _ = std::fs::remove_file(output.with_extension("wav.generating"));
        }
    }

    pub(crate) async fn synthesize(
        &self,
        model: ReadyTtsModel,
        request: LocalTtsSynthesisRequest,
        cancelled: Arc<AtomicBool>,
    ) -> Result<TtsSynthesisResult> {
        if model.runtime.is_none() {
            return self.speak(&self.native, model, request, cancelled).await;
        }
        let request = prepare_voxcpm_request(request)?;
        let result = self.speak(&self.voxcpm, model, request, cancelled).await;
        self.stop_voxcpm_when_idle(VOXCPM_IDLE);
        result
    }

    fn stop_voxcpm_when_idle(&self, idle: Duration) {
        let pool = self.voxcpm.clone();
        let spoken = pool.spoken.fetch_add(1, Ordering::Relaxed) + 1;
        tokio::spawn(async move {
            tokio::time::sleep(idle).await;
            if pool.spoken.load(Ordering::Relaxed) == spoken {
                pool.stop_idle(0).await;
            }
        });
    }

    async fn speak(
        &self,
        pool: &WorkerPool,
        model: ReadyTtsModel,
        request: LocalTtsSynthesisRequest,
        cancelled: Arc<AtomicBool>,
    ) -> Result<TtsSynthesisResult> {
        let _capacity = pool.acquire_capacity(&cancelled).await?;
        let mut process = pool.lock_available_process(&cancelled).await?;
        self.ensure_worker(&mut process, &model).await?;
        let request_id = uuid::Uuid::new_v4().to_string();
        let worker_request = TtsWorkerRequest::Synthesize {
            protocol_version: PROTOCOL_VERSION,
            request_id: request_id.clone(),
            model_id: model.spec.id.to_string(),
            model_path: model.path.to_string_lossy().to_string(),
            synthesis: Box::new(request.clone()),
        };
        if let Some(worker) = process.as_mut() {
            if let Err(error) = Self::send_request(worker, &worker_request).await {
                Self::terminate(&mut process).await;
                Self::cleanup_temporary_output(&request);
                return Err(FinalSubError::EngineNotReady(format!(
                    "本地 TTS worker 通信失败：{error}"
                )));
            }
        }

        loop {
            if cancelled.load(Ordering::Relaxed) {
                Self::terminate(&mut process).await;
                Self::cleanup_temporary_output(&request);
                return Err(FinalSubError::Validation("配音已取消".into()));
            }
            let response = match process.as_mut() {
                Some(worker) => {
                    match tokio::time::timeout(RESPONSE_POLL_INTERVAL, Self::read_response(worker))
                        .await
                    {
                        Ok(response) => response,
                        Err(_) => continue,
                    }
                }
                None => Err(FinalSubError::EngineNotReady(
                    "本地 TTS worker 不可用".into(),
                )),
            };
            let response = match response {
                Ok(response) => response,
                Err(error) => {
                    Self::terminate(&mut process).await;
                    Self::cleanup_temporary_output(&request);
                    return Err(FinalSubError::EngineNotReady(format!(
                        "本地 TTS worker 异常退出；可直接重试：{error}"
                    )));
                }
            };
            if response.protocol_version != PROTOCOL_VERSION
                || response.request_id != request_id
                || response.worker_pid == std::process::id()
            {
                Self::terminate(&mut process).await;
                Self::cleanup_temporary_output(&request);
                return Err(FinalSubError::EngineNotReady(
                    "本地 TTS worker 返回了无效响应；可直接重试".into(),
                ));
            }
            if response.ok {
                return response.result.ok_or_else(|| {
                    FinalSubError::EngineNotReady("本地 TTS worker 未返回音频结果".into())
                });
            }
            return Err(FinalSubError::Worker(
                response.error.unwrap_or_else(|| "本地 TTS 合成失败".into()),
            ));
        }
    }

    async fn stop_process(process: &mut Option<TtsWorkerProcess>) {
        if let Some(worker) = process.as_mut() {
            let request_id = uuid::Uuid::new_v4().to_string();
            let dispose = TtsWorkerRequest::Dispose {
                protocol_version: PROTOCOL_VERSION,
                request_id: request_id.clone(),
            };
            let graceful = Self::send_request(worker, &dispose).await.is_ok()
                && matches!(
                    tokio::time::timeout(WORKER_STOP_TIMEOUT, Self::read_response(worker)).await,
                    Ok(Ok(response))
                        if response.ok
                            && response.request_id == request_id
                            && response.protocol_version == PROTOCOL_VERSION
                );
            if graceful {
                let _ = tokio::time::timeout(WORKER_STOP_TIMEOUT, worker.child.wait()).await;
                *process = None;
                return;
            }
        }
        Self::terminate(process).await;
    }

    /// 一批念完了：自己的模型留一个备用，VoxCPM2 太占内存，直接停掉。
    pub(crate) async fn trim_idle_workers(&self) {
        self.native.stop_idle(1).await;
        self.voxcpm.stop_idle(0).await;
    }

    pub(crate) async fn stop(&self) {
        self.native.stop().await;
        self.voxcpm.stop().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worker_mode_requires_the_exact_private_argument() {
        assert!(is_worker_invocation(["finalsub", TTS_WORKER_ARG]));
        assert!(!is_worker_invocation(["finalsub"]));
        assert!(!is_worker_invocation([
            "finalsub",
            "--finalsub-tts-worker-extra"
        ]));
        assert!(!is_worker_invocation([
            "finalsub",
            TTS_WORKER_ARG,
            "unexpected"
        ]));
    }

    #[test]
    fn protocol_rejects_wrong_version_and_control_ids() {
        let wrong_version = TtsWorkerRequest::Ping {
            protocol_version: PROTOCOL_VERSION + 1,
            request_id: "ping".into(),
        };
        assert!(validate_request_envelope(&wrong_version).is_err());
        let control_id = TtsWorkerRequest::Ping {
            protocol_version: PROTOCOL_VERSION,
            request_id: "bad\nrequest".into(),
        };
        assert!(validate_request_envelope(&control_id).is_err());
    }

    #[test]
    fn protocol_reader_bounds_and_drains_an_oversized_line() {
        let mut input = vec![b'x'; MAX_PROTOCOL_LINE_BYTES + 1];
        input.extend_from_slice(b"\n{}\n");
        let mut cursor = std::io::Cursor::new(input);
        let mut buffer = Vec::new();

        assert_eq!(
            read_protocol_line(&mut cursor, &mut buffer).unwrap(),
            ProtocolLine::TooLarge
        );
        assert!(buffer.is_empty());
        assert_eq!(
            read_protocol_line(&mut cursor, &mut buffer).unwrap(),
            ProtocolLine::Data
        );
        assert_eq!(buffer, b"{}");
    }

    #[test]
    fn manager_reserves_three_lazy_worker_slots() {
        let manager = TtsWorkerManager::default();
        assert_eq!(manager.native.processes.len(), MAX_TTS_WORKERS);
        assert_eq!(manager.native.capacity.available_permits(), MAX_TTS_WORKERS);
        assert_eq!(manager.voxcpm.processes.len(), 1);
    }

    fn voxcpm_request(folder: &Path) -> LocalTtsSynthesisRequest {
        let reference = folder.join("reference.wav");
        assert!(sherpa_onnx::write(
            &reference.to_string_lossy(),
            &[0.1; 16_000],
            16_000
        ));
        LocalTtsSynthesisRequest {
            model_id: "voxcpm2-mlx".into(),
            text: "你好".into(),
            voice_id: None,
            speed: None,
            output_path: folder.join("line.wav").to_string_lossy().into(),
            reference_audio_path: Some(reference.to_string_lossy().into()),
            reference_text: None,
            num_steps: None,
        }
    }

    /// 用一段 shell 冒充 Python，念完把自己的进程号当时长报回来，好看出换没换进程。
    #[cfg(unix)]
    #[tokio::test]
    async fn voxcpm_reuses_one_worker_and_frees_it_when_idle() {
        use std::os::unix::fs::PermissionsExt;
        let folder = tempfile::TempDir::new().unwrap();
        let python = folder.path().join("python");
        std::fs::write(
            &python,
            r#"#!/bin/sh
while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed 's/.*"request_id":"\([^"]*\)".*/\1/')
  result='{"output_path":"line.wav","sample_rate":48000,"duration_ms":'$$'}'
  printf '{"protocol_version":1,"request_id":"%s","worker_pid":%s,"ok":true,"result":%s,"error":null}\n' "$id" $$ "$result"
  case "$line" in *'"type":"dispose"'*) exit 0 ;; esac
done
"#,
        )
        .unwrap();
        std::fs::set_permissions(&python, std::fs::Permissions::from_mode(0o755)).unwrap();
        let model = ReadyTtsModel {
            spec: super::super::models::find_spec("voxcpm2-mlx").unwrap(),
            path: folder.path().into(),
            runtime: Some(python),
        };
        let manager = TtsWorkerManager::default();
        let speak = || async {
            manager
                .synthesize(
                    model.clone(),
                    voxcpm_request(folder.path()),
                    Arc::new(AtomicBool::new(false)),
                )
                .await
                .unwrap()
                .duration_ms
        };

        let first = speak().await;
        assert_eq!(speak().await, first);
        assert!(manager.native.processes[0].lock().await.is_none());

        // 排好计时以后又念了一句，到点就不该停
        manager.stop_voxcpm_when_idle(Duration::from_millis(40));
        manager.voxcpm.spoken.fetch_add(1, Ordering::Relaxed);
        tokio::time::sleep(Duration::from_millis(120)).await;
        assert_eq!(speak().await, first);

        manager.stop_voxcpm_when_idle(Duration::from_millis(1));
        while manager.voxcpm.processes[0].lock().await.is_some() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        let second = speak().await;
        assert_ne!(second, first);
        manager.trim_idle_workers().await;
        assert!(manager.voxcpm.processes[0].lock().await.is_none());
    }

    #[test]
    fn voxcpm_requests_are_checked_before_python_sees_them() {
        let folder = tempfile::TempDir::new().unwrap();
        let good = voxcpm_request(folder.path());
        let sent = prepare_voxcpm_request(LocalTtsSynthesisRequest {
            text: " 你好\n".into(),
            reference_text: Some("录音里的话".into()),
            ..good.clone()
        })
        .unwrap();
        assert_eq!((sent.text.as_str(), sent.reference_text), ("你好", None));
        for bad in [
            LocalTtsSynthesisRequest {
                text: "长".repeat(501),
                ..good.clone()
            },
            LocalTtsSynthesisRequest {
                reference_audio_path: None,
                ..good.clone()
            },
            LocalTtsSynthesisRequest {
                reference_audio_path: Some("reference.wav".into()),
                ..good.clone()
            },
            LocalTtsSynthesisRequest {
                output_path: "line.wav".into(),
                ..good
            },
        ] {
            assert!(prepare_voxcpm_request(bad).is_err());
        }
    }

    #[tokio::test]
    #[ignore = "requires VoxCPM2, its mlx-audio environment, and FINALSUB_VOXCPM_REFERENCE pointing to a short WAV"]
    async fn voxcpm_speaks_with_the_model_on_this_mac() {
        use super::super::models::{allow_python, list_models, resolve_ready_model};
        let folder = tempfile::TempDir::new().unwrap();
        let found = list_models(folder.path())
            .unwrap()
            .into_iter()
            .find(|model| model.id == "voxcpm2-mlx")
            .unwrap();
        allow_python(folder.path(), &found.id, &found.python.unwrap()).unwrap();
        let model = resolve_ready_model(folder.path(), &found.id).unwrap();
        let request = LocalTtsSynthesisRequest {
            text: "我们需要看到通胀继续降温。".into(),
            reference_audio_path: std::env::var("FINALSUB_VOXCPM_REFERENCE").ok(),
            ..voxcpm_request(folder.path())
        };
        let manager = TtsWorkerManager::default();
        let result = manager
            .synthesize(model, request, Arc::new(AtomicBool::new(false)))
            .await
            .unwrap();
        manager.stop().await;
        assert_eq!(result.sample_rate, 48_000);
        assert!((1_000..8_000).contains(&result.duration_ms), "{result:?}");
        assert!(folder.path().join("line.wav").is_file());
    }
}
