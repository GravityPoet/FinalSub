use async_trait::async_trait;
use serde::{Deserialize, Serialize};

use crate::core::subtitle::SubtitleTrack;

pub mod cloud;
pub mod custom;
pub mod parakeet;
mod parakeet_worker;
pub mod sensevoice;
pub mod sherpa_native;
pub mod speech_map;
pub(crate) mod vad;
pub mod whisper;

pub use parakeet_worker::maybe_run_parakeet_worker;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AsrCapabilities {
    pub supports_streaming: bool,
    pub supported_languages: Vec<String>,
    pub requires_model_download: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AsrModelRef {
    pub engine_id: String,
    pub model_id: String,
    pub model_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TranscribeJob {
    pub audio_path: String,
    pub output_path: String,
    pub language: Option<String>,
    pub model: AsrModelRef,
    #[serde(default)]
    pub max_subtitle_chars: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProgressUpdate {
    pub progress: f32,
    pub message: String,
}

pub type ProgressSink = tokio::sync::mpsc::Sender<ProgressUpdate>;

#[async_trait]
// async-trait 0.1.89 adds must_use to its boxed Future methods. Rust 1.99
// reports that generated attribute as redundant; callers still must use Future.
#[allow(clippy::double_must_use)]
pub trait AsrEngine: Send + Sync {
    fn id(&self) -> &'static str;
    fn capabilities(&self) -> AsrCapabilities;
    async fn prepare(&self, model: &AsrModelRef) -> crate::error::Result<()>;
    async fn transcribe(
        &self,
        job: TranscribeJob,
        progress: ProgressSink,
        cancel_rx: Option<tokio::sync::watch::Receiver<bool>>,
    ) -> crate::error::Result<SubtitleTrack>;
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AsrEngineStatus {
    pub id: String,
    pub ready: bool,
    pub status_label: String,
}
