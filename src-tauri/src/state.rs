use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use tokio::sync::{Mutex, RwLock};

use crate::core::models::AsrModelInfo;
use crate::core::speakers::LineVoice;
use crate::core::task_queue::Task;
use crate::core::tts::VoiceProfile;

/// 单个任务 runner 的控制句柄。
/// `stale` 在该 runner 被取消/暂停移除或被 retry/resume 的新 runner 取代时置位；
/// 旧 runner 在检查点看到取消信号后必须先查此标志，过时则静默退出，
/// 不得再写任务状态、断点或控制表，否则会把新一代任务标成已取消并删掉其控制通道。
pub struct TaskControl {
    pub cancel_tx: tokio::sync::watch::Sender<bool>,
    pub stale: Arc<AtomicBool>,
}

pub struct AppState {
    pub tasks: Arc<RwLock<std::collections::HashMap<String, Task>>>,
    pub task_controls: Arc<RwLock<std::collections::HashMap<String, TaskControl>>>,
    pub model_controls:
        Arc<RwLock<std::collections::HashMap<String, tokio::sync::watch::Sender<bool>>>>,
    pub tts_model_controls:
        Arc<RwLock<std::collections::HashMap<String, tokio::sync::watch::Sender<bool>>>>,
    pub burn_controls:
        Arc<RwLock<std::collections::HashMap<String, tokio::sync::oneshot::Sender<()>>>>,
    pub tts_controls: Arc<RwLock<std::collections::HashMap<String, Arc<AtomicBool>>>>,
    /// 校对页正在听的那个视频。丢掉它就停下
    pub(crate) speech_check: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    /// 配音工作台正在区分说话人的那一次。丢掉它就停下
    pub(crate) speaker_check: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    /// 上一次听出来的声纹和它属于哪份配音。只留在内存里，改人数时不用重听
    pub(crate) line_voices: Mutex<Option<(String, Arc<Vec<LineVoice>>)>>,
    /// 下载、核对声纹模型时占着，免得两处同时写一个文件
    pub(crate) speaker_model: Mutex<()>,
    /// 拨到 `true` 就停下正在进行的声纹模型下载
    pub(crate) speaker_model_stop: tokio::sync::watch::Sender<bool>,
    pub(crate) tts_worker: crate::core::tts::TtsWorkerManager,
    pub(crate) proofread_io: Arc<Mutex<()>>,
    pub(crate) dubbing_session_io: Arc<Mutex<()>>,
    pub voice_profiles: Arc<RwLock<std::collections::HashMap<String, VoiceProfile>>>,
    pub models: Vec<AsrModelInfo>,
    pub app_config_dir: PathBuf,
    /// “同时处理几个任务”的名额。改上限时增减同一份，正在跑的任务始终计在内。
    pub task_semaphore: Arc<tokio::sync::Semaphore>,
    task_limit: AtomicUsize,
    pub power_save: crate::core::power_save::PowerSaveManager,
    pub update_in_progress: AtomicBool,
}

impl AppState {
    pub fn new(app_config_dir: PathBuf) -> Self {
        let mut loaded_tasks = match crate::core::task_queue::load_tasks(&app_config_dir) {
            Ok(tasks) => tasks,
            Err(error) => {
                // tasks.json 损坏时先把原文件改名备份再从空队列启动，
                // 否则下一次保存会用空表直接覆盖用户的全部任务历史且无法找回。
                let tasks_file = crate::core::task_queue::tasks_path(&app_config_dir);
                if tasks_file.exists() {
                    let backup = tasks_file.with_extension(format!(
                        "json.corrupt-{}",
                        chrono::Utc::now().format("%Y%m%d%H%M%S")
                    ));
                    let rename_result = std::fs::rename(&tasks_file, &backup);
                    eprintln!(
                        "[FinalSub] tasks.json 无法解析（{error}），已备份到 {}（rename: {:?}）",
                        backup.display(),
                        rename_result
                    );
                }
                Default::default()
            }
        };
        let mut dirty = false;
        for task in loaded_tasks.values_mut() {
            if task.status == crate::core::task_queue::TaskStatus::Pending
                || task.status == crate::core::task_queue::TaskStatus::Running
            {
                task.status = crate::core::task_queue::TaskStatus::Paused;
                task.status_message = "应用上次关闭时未完成，已暂停，可点击继续".into();
                if let Some(pipeline) = task.pipeline.as_mut() {
                    pipeline.prepare_current_stage_for_resume("应用关闭时中断，等待继续");
                }
                dirty = true;
            }
        }
        if dirty {
            let _ = crate::core::task_queue::save_tasks(&app_config_dir, &loaded_tasks);
        }
        let settings = crate::core::settings::load_settings(&app_config_dir)
            .unwrap_or_else(|_| crate::core::settings::system_default_settings());
        let initial_limit = settings.max_concurrent_tasks.max(1) as usize;
        let power_save =
            crate::core::power_save::PowerSaveManager::new(settings.prevent_sleep_during_tasks);
        crate::core::tts::cleanup_voice_profile_transients(&app_config_dir);
        let voice_profiles =
            crate::core::tts::load_voice_profiles(&app_config_dir).unwrap_or_default();

        Self {
            tasks: Arc::new(RwLock::new(loaded_tasks)),
            task_controls: Arc::new(RwLock::new(std::collections::HashMap::new())),
            model_controls: Arc::new(RwLock::new(std::collections::HashMap::new())),
            tts_model_controls: Arc::new(RwLock::new(std::collections::HashMap::new())),
            burn_controls: Arc::new(RwLock::new(std::collections::HashMap::new())),
            tts_controls: Arc::new(RwLock::new(std::collections::HashMap::new())),
            speech_check: Mutex::new(None),
            speaker_check: Mutex::new(None),
            line_voices: Mutex::new(None),
            speaker_model: Mutex::new(()),
            speaker_model_stop: tokio::sync::watch::Sender::new(false),
            tts_worker: crate::core::tts::TtsWorkerManager::default(),
            proofread_io: Arc::new(Mutex::new(())),
            dubbing_session_io: Arc::new(Mutex::new(())),
            voice_profiles: Arc::new(RwLock::new(voice_profiles)),
            models: crate::core::models::builtin_model_catalog(),
            app_config_dir,
            task_semaphore: Arc::new(tokio::sync::Semaphore::new(initial_limit)),
            task_limit: AtomicUsize::new(initial_limit),
            power_save,
            update_in_progress: AtomicBool::new(false),
        }
    }

    /// 改“同时处理几个任务”。调大时排队的任务马上能开始；
    /// 调小不打断正在跑的，等它们让出名额再收走。
    pub fn set_task_limit(&self, limit: u32) {
        let limit = limit.max(1) as usize;
        let previous = self.task_limit.swap(limit, Ordering::SeqCst);
        if limit > previous {
            self.task_semaphore.add_permits(limit - previous);
            return;
        }
        let surplus = previous - limit;
        let still_busy = surplus - self.task_semaphore.forget_permits(surplus);
        if still_busy > 0 {
            let slots = self.task_semaphore.clone();
            tauri::async_runtime::spawn(async move {
                if let Ok(permits) = slots.acquire_many_owned(still_busy as u32).await {
                    permits.forget();
                }
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn try_start(state: &AppState) -> Option<tokio::sync::OwnedSemaphorePermit> {
        state.task_semaphore.clone().try_acquire_owned().ok()
    }

    #[tokio::test]
    async fn changing_the_task_limit_keeps_counting_running_tasks() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().to_path_buf());
        state.set_task_limit(1);
        let first = try_start(&state).unwrap();

        // 任务跑着时再保存一次同样的设置，不能多放一个进来
        state.set_task_limit(1);
        assert!(try_start(&state).is_none());

        // 调大后马上多一个名额，而且只多一个
        state.set_task_limit(2);
        let second = try_start(&state).unwrap();
        assert!(try_start(&state).is_none());

        // 调小不打断正在跑的两个；它们都结束后只剩一个名额
        state.set_task_limit(1);
        drop(first);
        drop(second);
        tokio::time::timeout(Duration::from_secs(5), async {
            while state.task_semaphore.available_permits() != 1 {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap();
        let _only = try_start(&state).unwrap();
        assert!(try_start(&state).is_none());
    }
}
