//! 听声纹要用的模型：只有一个文件，第一次用时下载。

use crate::core::models::download::sha256_file;
use crate::core::tts::download::{download_artifact, emit_progress, http_client, DownloadArtifact};
use crate::core::tts::{managed_models_root, resolved_models_root};
use crate::error::{FinalSubError, Result};
use crate::state::AppState;
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

pub const MODEL_ID: &str = "speaker-voiceprint";
const FILE_NAME: &str = "3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx";
/// 上游 2026-11-19 重新导出过一次，修好了句子长短不同时声纹会飘的毛病，更早的文件不能用。
/// 见 https://github.com/k2-fsa/sherpa-onnx/pull/4237
const FILE_SIZE: u64 = 28_281_165;
const FILE_SHA256: &str = "53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b";
/// 目录名里的 recongition 是上游原来的拼写
const FILE_URL: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx";

#[derive(Debug, Clone, Serialize)]
pub struct SpeakerModelInfo {
    pub id: &'static str,
    pub size_bytes: u64,
    pub installed: bool,
    pub download_url: &'static str,
}

fn model_dir(app_config_dir: &Path) -> Result<PathBuf> {
    Ok(PathBuf::from(resolved_models_root(app_config_dir)?.path).join(MODEL_ID))
}

pub fn info(app_config_dir: &Path) -> Result<SpeakerModelInfo> {
    let file = model_dir(app_config_dir)?.join(FILE_NAME);
    Ok(SpeakerModelInfo {
        id: MODEL_ID,
        size_bytes: FILE_SIZE,
        installed: std::fs::metadata(file).is_ok_and(|metadata| metadata.len() == FILE_SIZE),
        download_url: FILE_URL,
    })
}

/// 拿到能用的模型文件：没有就下载，坏了就重新下载。下载被叫停时返回 `None`。
///
/// 每次用之前都核对一遍内容：文件不对会让 sherpa-onnx 直接结束整个应用。
pub(crate) async fn ready(app: &AppHandle, app_config_dir: &Path) -> Result<Option<PathBuf>> {
    let state = app.state::<AppState>();
    // 两处同时要用时，后来的等前一个下载完
    let _one_at_a_time = state.speaker_model.lock().await;
    let mut unfinished = Unfinished(Some(app));
    let result = fetch(app, app_config_dir).await;
    unfinished.0 = None;
    match &result {
        Ok(Some(_)) => emit_progress(
            app,
            MODEL_ID,
            FILE_SIZE,
            FILE_SIZE,
            "done",
            "ready",
            None,
            Some(0),
            None,
        ),
        // 叫停时下载那边已经说过了
        Ok(None) => {}
        Err(error) => emit_progress(
            app,
            MODEL_ID,
            0,
            FILE_SIZE,
            "error",
            "error",
            None,
            None,
            Some(error.to_string()),
        ),
    }
    result
}

/// 下载到一半整个被丢掉时，也告诉界面已经停了。
struct Unfinished<'a>(Option<&'a AppHandle>);

impl Drop for Unfinished<'_> {
    fn drop(&mut self) {
        if let Some(app) = self.0 {
            emit_progress(
                app,
                MODEL_ID,
                0,
                FILE_SIZE,
                "cancelled",
                "paused",
                None,
                None,
                None,
            );
        }
    }
}

async fn fetch(app: &AppHandle, app_config_dir: &Path) -> Result<Option<PathBuf>> {
    let dir = model_dir(app_config_dir)?;
    let file = dir.join(FILE_NAME);
    if file.is_file() {
        if sha256_file(file.clone()).await? == FILE_SHA256 {
            return Ok(Some(file));
        }
        tokio::fs::remove_file(&file).await?;
    }
    let artifact = DownloadArtifact {
        file_name: FILE_NAME.into(),
        download_url: FILE_URL.into(),
        size: FILE_SIZE,
        sha256: FILE_SHA256.into(),
    };
    let client = http_client(app_config_dir)?;
    let root = managed_models_root(app_config_dir)?;
    let stop = &app.state::<AppState>().speaker_model_stop;
    stop.send_replace(false);
    let part = download_artifact(
        app,
        &client,
        MODEL_ID,
        &root,
        MODEL_ID,
        &artifact,
        0,
        FILE_SIZE,
        &mut stop.subscribe(),
    )
    .await?;
    let Some(part) = part else {
        return Ok(None);
    };
    tokio::fs::create_dir_all(&dir).await?;
    tokio::fs::rename(part, &file).await?;
    Ok(Some(file))
}

pub(crate) async fn delete(state: &AppState) -> Result<()> {
    let _one_at_a_time = state
        .speaker_model
        .try_lock()
        .map_err(|_| FinalSubError::Validation("声纹模型正在下载，请先暂停再删除".into()))?;
    let dir = model_dir(&state.app_config_dir)?;
    if dir.is_dir() {
        tokio::fs::remove_dir_all(dir).await?;
    }
    Ok(())
}
