use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};

use crate::error::{FinalSubError, Result};

const REGISTRY_VERSION: u32 = 1;
const MAX_SCAN_DEPTH: usize = 3;
/// mlx-audio 只在 Apple 芯片的 Mac 上能用
const VOXCPM_SUPPORTED: bool = cfg!(all(target_os = "macos", target_arch = "aarch64"));
/// 界面靠这个名字说明缺的是运行环境，不是模型文件
const VOXCPM_RUNTIME: &str = "mlx-audio";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TtsModelFamily {
    Kokoro,
    Vits,
    Zipvoice,
    /// 用户自己准备的 VoxCPM2（MLX 版）：FinalSub 只借来用，不下载也不删除
    Voxcpm,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TtsModelLocation {
    Managed,
    External,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TtsModelStatus {
    Ready,
    /// 都找到了，等用户同意运行他电脑上的 Python
    NeedsConsent,
    NotInstalled,
    Incomplete,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TtsVoice {
    pub id: String,
    pub sid: i32,
    pub label: String,
    pub label_en: String,
    pub language: String,
    pub gender: String,
}

#[derive(Debug, Clone)]
pub struct TtsModelSpec {
    pub id: &'static str,
    pub family: TtsModelFamily,
    pub name: &'static str,
    pub description: &'static str,
    pub languages: &'static [&'static str],
    pub size_mb: u64,
    pub archive_name: &'static str,
    pub archive_inner_dir: &'static str,
    pub download_url: &'static str,
    pub archive_size: u64,
    pub archive_sha256: &'static str,
    pub(crate) extra_files: &'static [TtsDownloadFileSpec],
    pub required_files: &'static [&'static str],
    pub sample_rate: u32,
    pub default_voice_id: &'static str,
    pub clone_only: bool,
    pub voices: Vec<TtsVoice>,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct TtsDownloadFileSpec {
    pub file_name: &'static str,
    pub download_url: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

const ZIPVOICE_EXTRA_FILES: &[TtsDownloadFileSpec] = &[TtsDownloadFileSpec {
    file_name: "vocos_24khz.onnx",
    download_url:
        "https://github.com/k2-fsa/sherpa-onnx/releases/download/vocoder-models/vocos_24khz.onnx",
    size: 54_157_409,
    sha256: "bcb3b970e384161c4d634f0bb9e999ff1c471b34c9bc0b1049a5014065ed3cc0",
}];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TtsModelInfo {
    pub id: String,
    pub family: TtsModelFamily,
    pub name: String,
    pub description: String,
    pub languages: Vec<String>,
    pub size_mb: u64,
    pub download_url: String,
    pub extra_download_urls: Vec<String>,
    pub sample_rate: u32,
    pub default_voice_id: String,
    pub clone_only: bool,
    pub voices: Vec<TtsVoice>,
    pub status: TtsModelStatus,
    pub path: Option<String>,
    pub location: Option<TtsModelLocation>,
    /// 用户亲手选的文件夹；自动找到的为假
    pub registered: bool,
    /// 运行它要用的 Python；只有 VoxCPM2 有，其他模型由 FinalSub 自己运行
    pub python: Option<String>,
    pub missing_files: Vec<String>,
}

#[derive(Debug, Clone)]
pub(crate) struct ReadyTtsModel {
    pub spec: TtsModelSpec,
    pub path: PathBuf,
    /// 用户同意过、用来运行 VoxCPM2 的 Python；其他模型用不到
    pub runtime: Option<PathBuf>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
struct TtsModelRegistry {
    version: u32,
    models_root: String,
    external_paths: HashMap<String, String>,
    /// 用户同意过用来运行 VoxCPM2 的 Python
    allowed_python: Option<String>,
}

impl Default for TtsModelRegistry {
    fn default() -> Self {
        Self {
            version: REGISTRY_VERSION,
            models_root: default_models_root().to_string_lossy().to_string(),
            external_paths: HashMap::new(),
            allowed_python: None,
        }
    }
}

fn default_models_root() -> PathBuf {
    let base = PathBuf::from(crate::core::settings::default_storage_root());
    base.join("tts-models")
}

pub fn resolved_models_root(
    app_config_dir: &Path,
) -> Result<crate::core::settings::ResolvedStoragePath> {
    let registry = load_registry(app_config_dir)?;
    let settings = crate::core::settings::load_settings(app_config_dir)?;
    Ok(crate::core::settings::resolve_model_storage_path(
        &registry.models_root,
        &default_models_root().to_string_lossy(),
        &settings.storage_root,
        "tts-models",
    ))
}

fn registry_path(app_config_dir: &Path) -> PathBuf {
    app_config_dir.join("tts").join("models.json")
}

fn load_registry(app_config_dir: &Path) -> Result<TtsModelRegistry> {
    let path = registry_path(app_config_dir);
    if !path.exists() {
        return Ok(TtsModelRegistry::default());
    }
    let content = std::fs::read_to_string(&path)?;
    let registry: TtsModelRegistry = serde_json::from_str(&content)?;
    if registry.version != REGISTRY_VERSION {
        return Err(FinalSubError::Validation(format!(
            "不支持的 TTS 模型注册表版本：{}",
            registry.version
        )));
    }
    validate_root(&registry.models_root)?;
    Ok(registry)
}

fn save_registry(app_config_dir: &Path, registry: &TtsModelRegistry) -> Result<()> {
    let path = registry_path(app_config_dir);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let content = serde_json::to_string_pretty(registry)?;
    let temporary = path.with_extension("json.tmp");
    std::fs::write(&temporary, content)?;
    std::fs::rename(&temporary, &path)?;
    Ok(())
}

fn validate_root(value: &str) -> Result<PathBuf> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.chars().any(|ch| ch == '\0') {
        return Err(FinalSubError::Validation(
            "TTS 模型目录不能为空或包含非法字符".into(),
        ));
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err(FinalSubError::Validation(
            "TTS 模型目录必须使用绝对路径".into(),
        ));
    }
    Ok(path)
}

fn kokoro_voices() -> Vec<TtsVoice> {
    let mut voices = vec![
        TtsVoice {
            id: "0".into(),
            sid: 0,
            label: "英文女声 Maple（美）".into(),
            label_en: "English Female Maple (US)".into(),
            language: "en".into(),
            gender: "female".into(),
        },
        TtsVoice {
            id: "1".into(),
            sid: 1,
            label: "英文女声 Sol（美）".into(),
            label_en: "English Female Sol (US)".into(),
            language: "en".into(),
            gender: "female".into(),
        },
        TtsVoice {
            id: "2".into(),
            sid: 2,
            label: "英文女声 Vale（英）".into(),
            label_en: "English Female Vale (UK)".into(),
            language: "en".into(),
            gender: "female".into(),
        },
    ];
    for sid in 3..=57 {
        voices.push(TtsVoice {
            id: sid.to_string(),
            sid,
            label: format!("中文女声 {:02}", sid - 2),
            label_en: format!("Chinese Female {:02}", sid - 2),
            language: "zh".into(),
            gender: "female".into(),
        });
    }
    for sid in 58..=102 {
        voices.push(TtsVoice {
            id: sid.to_string(),
            sid,
            label: format!("中文男声 {:02}", sid - 57),
            label_en: format!("Chinese Male {:02}", sid - 57),
            language: "zh".into(),
            gender: "male".into(),
        });
    }
    voices
}

fn aishell3_voices() -> Vec<TtsVoice> {
    (0..174)
        .map(|sid| TtsVoice {
            id: sid.to_string(),
            sid,
            label: format!("中文说话人 {:03}", sid + 1),
            label_en: format!("Chinese Speaker {:03}", sid + 1),
            language: "zh".into(),
            gender: "unknown".into(),
        })
        .collect()
}

pub(crate) fn catalog() -> Vec<TtsModelSpec> {
    vec![
        TtsModelSpec {
            id: "kokoro-multi-lang-v1_1",
            family: TtsModelFamily::Kokoro,
            name: "Kokoro 多语 v1.1",
            description: "中英双语、103 个内置音色，原生 sherpa-onnx 离线合成",
            languages: &["zh", "en"],
            size_mb: 217,
            archive_name: "kokoro-int8-multi-lang-v1_1.tar.bz2",
            archive_inner_dir: "kokoro-int8-multi-lang-v1_1",
            download_url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2",
            archive_size: 147_031_220,
            archive_sha256: "a1e94694776049035c4f2c6529f003aaece993c76aae9a78995831c3c4dcafc6",
            extra_files: &[],
            required_files: &[
                "model.int8.onnx",
                "voices.bin",
                "tokens.txt",
                "lexicon-us-en.txt",
                "lexicon-zh.txt",
                "espeak-ng-data/phontab",
            ],
            sample_rate: 24_000,
            default_voice_id: "10",
            clone_only: false,
            voices: kokoro_voices(),
        },
        TtsModelSpec {
            id: "vits-zh-aishell3",
            family: TtsModelFamily::Vits,
            name: "VITS 中文 AIShell3",
            description: "174 个中文说话人，原生 sherpa-onnx 离线合成",
            languages: &["zh"],
            size_mb: 227,
            archive_name: "vits-icefall-zh-aishell3.tar.bz2",
            archive_inner_dir: "vits-icefall-zh-aishell3",
            download_url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-icefall-zh-aishell3.tar.bz2",
            archive_size: 31_559_701,
            archive_sha256: "ab468db3a3308cdd861495e0db2f25d79418a0c00639f74944c7cdf5dd8c6ec1",
            extra_files: &[],
            required_files: &["model.onnx", "tokens.txt", "lexicon.txt"],
            sample_rate: 8_000,
            default_voice_id: "0",
            clone_only: false,
            voices: aishell3_voices(),
        },
        TtsModelSpec {
            // 不能叫 voxcpm2-8bit：受管目录里同名的文件夹可能正是用户自己的模型
            id: "voxcpm2-mlx",
            family: TtsModelFamily::Voxcpm,
            name: "VoxCPM2 声音克隆",
            description: "本地声音克隆，会说 30 种语言；使用本机已有的模型和 mlx-audio 环境",
            languages: &[
                "zh", "en", "ja", "ko", "ar", "da", "de", "el", "es", "fi", "fr", "he", "hi", "id",
                "it", "km", "lo", "ms", "my", "nl", "no", "pl", "pt", "ru", "sv", "sw", "th", "tl",
                "tr", "vi",
            ],
            size_mb: 3_077,
            archive_name: "",
            archive_inner_dir: "VoxCPM2-8bit",
            download_url: "https://huggingface.co/mlx-community/VoxCPM2-8bit",
            archive_size: 0,
            archive_sha256: "",
            extra_files: &[],
            required_files: &[
                "model.safetensors",
                "config.json",
                "tokenizer.json",
                "tokenizer_config.json",
            ],
            sample_rate: 48_000,
            default_voice_id: "",
            clone_only: true,
            voices: Vec::new(),
        },
        TtsModelSpec {
            id: "zipvoice-distill-zh-en",
            family: TtsModelFamily::Zipvoice,
            name: "ZipVoice 中英声音克隆",
            description: "本地零样本声音克隆，无内置音色；参考音频不会离开设备",
            languages: &["zh", "en"],
            size_mb: 217,
            archive_name: "sherpa-onnx-zipvoice-distill-int8-zh-en-emilia.tar.bz2",
            archive_inner_dir: "sherpa-onnx-zipvoice-distill-int8-zh-en-emilia",
            download_url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-zipvoice-distill-int8-zh-en-emilia.tar.bz2",
            archive_size: 109_162_785,
            archive_sha256: "77219c8b40f4ee8d73a7f902305ff6c1128ef9b54461c41b4ca6ed890b6c2803",
            extra_files: ZIPVOICE_EXTRA_FILES,
            required_files: &[
                "encoder.int8.onnx",
                "decoder.int8.onnx",
                "tokens.txt",
                "lexicon.txt",
                "espeak-ng-data/phontab",
                "vocos_24khz.onnx",
            ],
            sample_rate: 24_000,
            default_voice_id: "",
            clone_only: true,
            voices: Vec::new(),
        },
    ]
}

pub(crate) fn find_spec(model_id: &str) -> Result<TtsModelSpec> {
    catalog()
        .into_iter()
        .find(|spec| spec.id == model_id)
        .ok_or_else(|| FinalSubError::Validation(format!("未知 TTS 模型：{model_id}")))
}

pub(crate) fn missing_files(spec: &TtsModelSpec, path: &Path) -> Vec<String> {
    let mut missing: Vec<String> = spec
        .required_files
        .iter()
        .filter(|relative| {
            let candidate = path.join(relative);
            !candidate.is_file()
                || std::fs::metadata(candidate)
                    .map(|metadata| metadata.len() == 0)
                    .unwrap_or(true)
        })
        .map(|relative| (*relative).to_string())
        .collect();
    // 别的 MLX 语音模型文件名也一样，要看配置里写的到底是哪个模型
    if missing.is_empty() && spec.family == TtsModelFamily::Voxcpm && !is_voxcpm2(path) {
        missing.push("VoxCPM2 config.json".into());
    }
    missing
}

fn is_voxcpm2(path: &Path) -> bool {
    std::fs::read(path.join("config.json"))
        .ok()
        .and_then(|content| serde_json::from_slice::<serde_json::Value>(&content).ok())
        .is_some_and(|config| {
            ["model_type", "architecture"]
                .iter()
                .any(|key| config[*key].as_str() == Some("voxcpm2"))
        })
}

fn location_for(path: &Path, models_root: &Path) -> TtsModelLocation {
    let canonical_path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let canonical_root = models_root
        .canonicalize()
        .unwrap_or_else(|_| models_root.to_path_buf());
    if canonical_path.starts_with(canonical_root) {
        TtsModelLocation::Managed
    } else {
        TtsModelLocation::External
    }
}

fn candidate_names(spec: &TtsModelSpec) -> [&str; 3] {
    [spec.id, spec.archive_inner_dir, spec.archive_name]
}

fn common_search_roots(models_root: &Path) -> Vec<PathBuf> {
    let mut roots = vec![models_root.to_path_buf()];
    if let Some(parent) = models_root.parent() {
        roots.push(parent.to_path_buf());
    }
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        roots.push(home.join("Tools/Local-LLM"));
    }
    let mut seen = HashSet::new();
    roots
        .into_iter()
        .filter(|root| seen.insert(root.clone()))
        .collect()
}

struct BorrowedPython {
    path: PathBuf,
    allowed: bool,
}

/// 用哪个 Python 运行 VoxCPM2。用户同意过的还在就一直用它；没同意过，或者那个已经不在了，
/// 就给出找到的这个，等用户看过、同意了才运行。
fn borrowed_python(
    registry: &TtsModelRegistry,
    model_path: &Path,
    models_root: &Path,
) -> Option<BorrowedPython> {
    let allowed = registry
        .allowed_python
        .as_deref()
        .map(PathBuf::from)
        .filter(|python| python.ancestors().nth(2).is_some_and(speaks_voxcpm));
    if let Some(path) = allowed {
        return Some(BorrowedPython {
            path,
            allowed: true,
        });
    }
    voxcpm_runtime(model_path, models_root).map(|path| BorrowedPython {
        path,
        allowed: false,
    })
}

/// 找能运行 VoxCPM2 的 Python：只在模型所在的文件夹、常用的模型目录和它们的下一层里找。
fn voxcpm_runtime(model_path: &Path, models_root: &Path) -> Option<PathBuf> {
    if !VOXCPM_SUPPORTED {
        return None;
    }
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let mut places = common_search_roots(models_root);
    places.extend(
        model_path
            .ancestors()
            .skip(1)
            .take(2)
            .map(Path::to_path_buf),
    );
    // 个人文件夹和磁盘根部不翻：一碰“桌面”“文稿”或别的磁盘就会弹出系统授权
    places.retain(|place| {
        place.components().count() > 2 && !home.as_ref().is_some_and(|home| home.starts_with(place))
    });
    runtime_near(places, model_path)
}

/// 看谁带着装了 mlx-audio 的虚拟环境。只借用现成的，不联网安装；模型文件夹自己里面的不算，
/// 免得运行跟着模型一起下载来的程序。
fn runtime_near(places: Vec<PathBuf>, model_path: &Path) -> Option<PathBuf> {
    let mut inside = Vec::new();
    for place in &places {
        let Ok(entries) = std::fs::read_dir(place) else {
            continue;
        };
        let mut folders: Vec<PathBuf> = entries.flatten().map(|entry| entry.path()).collect();
        folders.sort();
        inside.extend(folders);
    }
    places
        .into_iter()
        .chain(inside)
        .filter(|place| place.canonicalize().ok().as_deref() != Some(model_path))
        .flat_map(|place| [".venv", "venv"].map(|name| place.join(name)))
        .find(|environment| speaks_voxcpm(environment))
        // 同意的是真正的位置，换掉路上的快捷方式就要重新问
        .and_then(|environment| environment.canonicalize().ok())
        .map(|environment| environment.join("bin/python"))
}

fn speaks_voxcpm(environment: &Path) -> bool {
    if !environment.join("bin/python").is_file() {
        return false;
    }
    let Ok(versions) = std::fs::read_dir(environment.join("lib")) else {
        return false;
    };
    versions.flatten().any(|version| {
        version
            .path()
            .join("site-packages/mlx_audio/tts/models/voxcpm2/voxcpm2.py")
            .is_file()
    })
}

fn should_skip_dir(path: &Path) -> bool {
    matches!(
        path.file_name().and_then(|name| name.to_str()),
        Some(".git" | "node_modules" | "target" | "build" | "huggingface" | "whisper.cpp")
    )
}

fn discover_model_path(spec: &TtsModelSpec, models_root: &Path) -> Option<PathBuf> {
    let names = candidate_names(spec);
    for root in common_search_roots(models_root) {
        for name in names.iter().take(2) {
            let candidate = root.join(name);
            if missing_files(spec, &candidate).is_empty() {
                return candidate.canonicalize().ok().or(Some(candidate));
            }
        }
    }

    let mut queue = VecDeque::new();
    let mut visited = HashSet::new();
    for root in common_search_roots(models_root) {
        if root.is_dir() {
            queue.push_back((root, 0_usize));
        }
    }
    while let Some((directory, depth)) = queue.pop_front() {
        let canonical = directory
            .canonicalize()
            .unwrap_or_else(|_| directory.clone());
        if !visited.insert(canonical) || should_skip_dir(&directory) {
            continue;
        }
        if missing_files(spec, &directory).is_empty() {
            return directory.canonicalize().ok().or(Some(directory));
        }
        if depth >= MAX_SCAN_DEPTH {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&directory) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() && !should_skip_dir(&path) {
                queue.push_back((path, depth + 1));
            }
        }
    }
    None
}

fn candidate_from_registry(registry: &TtsModelRegistry, spec: &TtsModelSpec) -> Option<PathBuf> {
    registry
        .external_paths
        .get(spec.id)
        .map(PathBuf::from)
        .filter(|path| path.is_dir())
}

fn model_info(spec: TtsModelSpec, registry: &TtsModelRegistry, models_root: &Path) -> TtsModelInfo {
    let registered = candidate_from_registry(registry, &spec);
    let discovered = registered
        .clone()
        .or_else(|| discover_model_path(&spec, models_root));
    let configured_candidate = models_root.join(spec.id);
    let inspected = discovered.clone().or_else(|| {
        configured_candidate
            .exists()
            .then_some(configured_candidate.clone())
    });
    let mut missing = inspected
        .as_deref()
        .map(|path| missing_files(&spec, path))
        .unwrap_or_else(|| {
            spec.required_files
                .iter()
                .map(|item| (*item).to_string())
                .collect()
        });
    let borrowed = discovered
        .as_deref()
        .filter(|_| spec.family == TtsModelFamily::Voxcpm && missing.is_empty());
    let python = borrowed.and_then(|path| borrowed_python(registry, path, models_root));
    if borrowed.is_some() && python.is_none() {
        missing.push(VOXCPM_RUNTIME.into());
    }
    let status = if python.as_ref().is_some_and(|python| !python.allowed) {
        TtsModelStatus::NeedsConsent
    } else if discovered.is_some() && missing.is_empty() {
        TtsModelStatus::Ready
    } else if inspected.is_some() {
        TtsModelStatus::Incomplete
    } else {
        TtsModelStatus::NotInstalled
    };
    // VoxCPM2 是用户自己的，就算正好放在受管目录里也不归 FinalSub 删
    let location = discovered.as_deref().map(|path| match spec.family {
        TtsModelFamily::Voxcpm => TtsModelLocation::External,
        _ => location_for(path, models_root),
    });

    TtsModelInfo {
        id: spec.id.into(),
        family: spec.family,
        name: spec.name.into(),
        description: spec.description.into(),
        languages: spec.languages.iter().map(|value| (*value).into()).collect(),
        size_mb: spec.size_mb,
        download_url: spec.download_url.into(),
        extra_download_urls: spec
            .extra_files
            .iter()
            .map(|file| file.download_url.into())
            .collect(),
        sample_rate: spec.sample_rate,
        default_voice_id: spec.default_voice_id.into(),
        clone_only: spec.clone_only,
        voices: spec.voices,
        status,
        path: discovered.map(|path| path.to_string_lossy().to_string()),
        location,
        registered: registered.is_some(),
        python: python.map(|python| python.path.to_string_lossy().to_string()),
        missing_files: missing,
    }
}

pub fn list_models(app_config_dir: &Path) -> Result<Vec<TtsModelInfo>> {
    let registry = load_registry(app_config_dir)?;
    let models_root = PathBuf::from(resolved_models_root(app_config_dir)?.path);
    Ok(catalog()
        .into_iter()
        .filter(|spec| VOXCPM_SUPPORTED || spec.family != TtsModelFamily::Voxcpm)
        .map(|spec| model_info(spec, &registry, &models_root))
        // VoxCPM2 不由这里下载，本机没有就不提它
        .filter(|model| model.path.is_some() || model.family != TtsModelFamily::Voxcpm)
        .collect())
}

pub fn register_external_model(
    app_config_dir: &Path,
    model_id: &str,
    source_path: &str,
) -> Result<TtsModelInfo> {
    let spec = find_spec(model_id)?;
    let source = validate_root(source_path)?;
    if !source.is_dir() {
        return Err(FinalSubError::Validation(format!(
            "TTS 模型目录不存在：{}",
            source.display()
        )));
    }
    let missing = missing_files(&spec, &source);
    if !missing.is_empty() {
        return Err(FinalSubError::Validation(format!(
            "目录不是完整的 {} 模型，缺少：{}",
            spec.name,
            missing.join("、")
        )));
    }
    let canonical = source.canonicalize()?;
    let mut registry = load_registry(app_config_dir)?;
    registry
        .external_paths
        .insert(spec.id.into(), canonical.to_string_lossy().to_string());
    save_registry(app_config_dir, &registry)?;
    let models_root = PathBuf::from(resolved_models_root(app_config_dir)?.path);
    Ok(model_info(spec, &registry, &models_root))
}

/// 用户看过是哪个 Python 之后同意用它来运行 VoxCPM2。
pub fn allow_python(app_config_dir: &Path, model_id: &str, python: &str) -> Result<TtsModelInfo> {
    let spec = find_spec(model_id)?;
    let mut registry = load_registry(app_config_dir)?;
    let models_root = PathBuf::from(resolved_models_root(app_config_dir)?.path);
    // 同意的必须是现在找到的这一个，不能借机指定别的程序
    let found = model_info(spec.clone(), &registry, &models_root).python;
    if found.as_deref() != Some(python) {
        return Err(FinalSubError::Validation(
            "找到的 Python 和刚才显示的不一样了，请重新扫描后再确认".into(),
        ));
    }
    registry.allowed_python = found;
    save_registry(app_config_dir, &registry)?;
    Ok(model_info(spec, &registry, &models_root))
}

/// 不再使用外部模型。VoxCPM2 连同运行 Python 的许可一起收回。
pub fn remove_external_registration(app_config_dir: &Path, model_id: &str) -> Result<()> {
    let spec = find_spec(model_id)?;
    let mut registry = load_registry(app_config_dir)?;
    registry.external_paths.remove(model_id);
    if spec.family == TtsModelFamily::Voxcpm {
        registry.allowed_python = None;
    }
    save_registry(app_config_dir, &registry)
}

pub fn set_models_root(app_config_dir: &Path, models_root: &str) -> Result<Vec<TtsModelInfo>> {
    let root = validate_root(models_root)?;
    std::fs::create_dir_all(&root)?;
    let canonical = root.canonicalize()?;
    let mut registry = load_registry(app_config_dir)?;
    registry.models_root = canonical.to_string_lossy().to_string();
    save_registry(app_config_dir, &registry)?;
    list_models(app_config_dir)
}

pub(crate) fn managed_models_root(app_config_dir: &Path) -> Result<PathBuf> {
    let resolved = resolved_models_root(app_config_dir)?;
    let root = validate_root(&resolved.path)?;
    std::fs::create_dir_all(&root)?;
    Ok(root.canonicalize()?)
}

pub(crate) fn finish_managed_install(app_config_dir: &Path, model_id: &str) -> Result<()> {
    find_spec(model_id)?;
    let mut registry = load_registry(app_config_dir)?;
    registry.external_paths.remove(model_id);
    save_registry(app_config_dir, &registry)
}

pub fn delete_managed_model(app_config_dir: &Path, model_id: &str) -> Result<()> {
    let spec = find_spec(model_id)?;
    if spec.family == TtsModelFamily::Voxcpm {
        return Err(FinalSubError::Validation(format!(
            "{} 是你自己准备的，FinalSub 不会删除它",
            spec.name
        )));
    }
    let root = managed_models_root(app_config_dir)?;
    let target = root.join(spec.id);
    if !target.exists() {
        return Err(FinalSubError::Validation(format!(
            "本机没有可删除的受管 TTS 模型：{}",
            spec.name
        )));
    }
    let canonical = target.canonicalize()?;
    if canonical.parent() != Some(root.as_path()) {
        return Err(FinalSubError::Validation(
            "拒绝删除受管目录之外的 TTS 模型".into(),
        ));
    }
    std::fs::remove_dir_all(canonical)?;
    Ok(())
}

pub(crate) fn resolve_ready_model(app_config_dir: &Path, model_id: &str) -> Result<ReadyTtsModel> {
    let registry = load_registry(app_config_dir)?;
    let spec = find_spec(model_id)?;
    let models_root = PathBuf::from(resolved_models_root(app_config_dir)?.path);
    let path = candidate_from_registry(&registry, &spec)
        .filter(|path| missing_files(&spec, path).is_empty())
        .or_else(|| discover_model_path(&spec, &models_root))
        .ok_or_else(|| {
            FinalSubError::Validation(format!(
                "本机未发现可用的 {}。可直接选择已有模型目录，无需重复下载。",
                spec.name
            ))
        })?;
    let missing = missing_files(&spec, &path);
    if !missing.is_empty() {
        return Err(FinalSubError::Validation(format!(
            "{} 模型不完整，缺少：{}",
            spec.name,
            missing.join("、")
        )));
    }
    let runtime = match spec.family {
        TtsModelFamily::Voxcpm => {
            let python = borrowed_python(&registry, &path, &models_root).ok_or_else(|| {
                FinalSubError::EngineNotReady(
                    "找到了 VoxCPM2 模型，但没找到能运行它的 mlx-audio 环境".into(),
                )
            })?;
            if !python.allowed {
                return Err(FinalSubError::EngineNotReady(
                    "VoxCPM2 要靠你电脑上的 Python 运行，请先在“模型管理”里允许使用".into(),
                ));
            }
            Some(python.path)
        }
        _ => None,
    };
    Ok(ReadyTtsModel {
        spec,
        path,
        runtime,
    })
}

pub(crate) fn resolve_ready_model_at_path(
    model_id: &str,
    model_path: &str,
) -> Result<ReadyTtsModel> {
    let spec = find_spec(model_id)?;
    let trimmed = model_path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(FinalSubError::Validation("TTS worker 模型路径无效".into()));
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() || !path.is_dir() {
        return Err(FinalSubError::Validation(
            "TTS worker 模型路径必须是存在的绝对目录".into(),
        ));
    }
    let missing = missing_files(&spec, &path);
    if !missing.is_empty() {
        return Err(FinalSubError::Validation(format!(
            "{} 模型不完整，缺少：{}",
            spec.name,
            missing.join("、")
        )));
    }
    Ok(ReadyTtsModel {
        spec,
        path: path.canonicalize()?,
        runtime: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn materialize(spec: &TtsModelSpec, root: &Path) {
        for relative in spec.required_files {
            put(&root.join(relative), "test");
        }
    }

    fn put(path: &Path, content: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, content).unwrap();
    }

    fn voxcpm(root: &Path) -> TtsModelSpec {
        let spec = find_spec("voxcpm2-mlx").unwrap();
        materialize(&spec, root);
        put(
            &root.join("config.json"),
            r#"{"architecture":"voxcpm2","model_type":"voxcpm2"}"#,
        );
        spec
    }

    fn python_with(root: &Path, module: &str) -> PathBuf {
        let python = root.join("bin/python");
        put(&python, "");
        put(
            &root
                .join("lib/python3.11/site-packages")
                .join(module)
                .join("__init__.py"),
            "",
        );
        put(
            &root
                .join("lib/python3.11/site-packages")
                .join(module)
                .join("voxcpm2.py"),
            "",
        );
        python
    }

    #[test]
    fn catalog_exposes_local_synthesis_and_clone_families() {
        let specs = catalog();
        assert_eq!(specs.len(), 4);
        assert!(specs
            .iter()
            .any(|spec| spec.family == TtsModelFamily::Kokoro));
        assert!(specs.iter().any(|spec| spec.family == TtsModelFamily::Vits));
        assert!(specs
            .iter()
            .any(|spec| spec.family == TtsModelFamily::Zipvoice));
        assert_eq!(specs[0].voices.len(), 103);
        assert_eq!(specs[1].voices.len(), 174);
        assert_eq!(specs[3].extra_files.len(), 1);
        // VoxCPM2 是用户自己的，不在应用里下载
        for spec in specs {
            let ours = spec.family != TtsModelFamily::Voxcpm;
            assert_eq!(spec.archive_size > 0, ours);
            assert_eq!(spec.archive_sha256.len() == 64, ours);
        }
    }

    #[test]
    fn voxcpm_is_told_apart_by_its_config_and_never_deleted() {
        let config = TempDir::new().unwrap();
        let root = TempDir::new().unwrap();
        set_models_root(config.path(), root.path().to_str().unwrap()).unwrap();
        // 别的语音模型文件名一模一样，不能当成它
        let other = root.path().join("another-model");
        let spec = voxcpm(&other);
        put(&other.join("config.json"), r#"{"model_type":"qwen3_tts"}"#);
        assert_eq!(missing_files(&spec, &other), ["VoxCPM2 config.json"]);
        let mine = root.path().join("VoxCPM2-8bit");
        voxcpm(&mine);
        assert!(missing_files(&spec, &mine).is_empty());
        assert_eq!(
            discover_model_path(&spec, root.path()).unwrap(),
            mine.canonicalize().unwrap()
        );

        // 就算放在受管目录里、文件夹正好和 id 同名，也不归 FinalSub 删
        let same_name = root.path().join(spec.id);
        voxcpm(&same_name);
        let error = delete_managed_model(config.path(), spec.id).unwrap_err();
        assert!(error.to_string().contains("不会删除"));
        assert!(same_name.join("model.safetensors").is_file());
        for name in catalog().iter().map(|spec| spec.archive_inner_dir) {
            assert!(!name.eq_ignore_ascii_case(spec.id));
        }
        let registered =
            register_external_model(config.path(), spec.id, mine.to_str().unwrap()).unwrap();
        assert!(registered.registered);
        assert_eq!(registered.location, Some(TtsModelLocation::External));
    }

    #[test]
    fn voxcpm_borrows_a_python_that_has_mlx_audio() {
        let root = TempDir::new().unwrap();
        let place = root.path().canonicalize().unwrap();
        let model = place.join("models/VoxCPM2-8bit");
        voxcpm(&model);
        let near = || runtime_near(vec![place.clone(), place.join("models")], &model);
        const MODULE: &str = "mlx_audio/tts/models/voxcpm2";
        python_with(&place.join("a-chat/.venv"), "transformers");
        // 跟着模型一起下载来的程序不能运行
        python_with(&model.join(".venv"), MODULE);
        assert_eq!(near(), None);
        let voice = python_with(&place.join("voice/.venv"), MODULE);
        assert_eq!(near(), Some(voice));
        let beside = python_with(&place.join("models/venv"), MODULE);
        assert_eq!(near(), Some(beside));
    }

    #[test]
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    fn voxcpm_runs_only_the_python_the_user_allowed() {
        const ID: &str = "voxcpm2-mlx";
        const MODULE: &str = "mlx_audio/tts/models/voxcpm2";
        let config = TempDir::new().unwrap();
        let root = TempDir::new().unwrap();
        let place = root.path().canonicalize().unwrap();
        set_models_root(config.path(), place.to_str().unwrap()).unwrap();
        voxcpm(&place.join("VoxCPM2-8bit"));
        let first = python_with(&place.join("venv"), MODULE);
        let allow = |python: &Path| allow_python(config.path(), ID, python.to_str().unwrap());
        let runs = || {
            resolve_ready_model(config.path(), ID)
                .ok()
                .map(|model| model.runtime.unwrap())
        };
        let shown = || {
            let models = list_models(config.path()).unwrap();
            let model = models.into_iter().find(|model| model.id == ID).unwrap();
            (model.status, PathBuf::from(model.python.unwrap()))
        };

        // 找到了也不运行，只告诉用户是哪一个；同意别的程序不算数
        assert_eq!(shown(), (TtsModelStatus::NeedsConsent, first.clone()));
        assert_eq!(runs(), None);
        assert!(allow(Path::new("/usr/bin/python3")).is_err());
        assert_eq!(runs(), None);
        assert_eq!(allow(&first).unwrap().status, TtsModelStatus::Ready);
        assert_eq!(runs(), Some(first.clone()));

        // 后来又冒出一个排在更前面的，还是用同意过的那个
        let second = python_with(&place.join(".venv"), MODULE);
        assert_eq!(shown(), (TtsModelStatus::Ready, first.clone()));
        assert_eq!(runs(), Some(first.clone()));

        // 同意过的不在了，换一个要重新问
        std::fs::rename(place.join("venv"), place.join("moved")).unwrap();
        assert_eq!(shown(), (TtsModelStatus::NeedsConsent, second.clone()));
        assert_eq!(runs(), None);
        assert!(allow(&first).is_err());
        allow(&second).unwrap();
        assert_eq!(runs(), Some(second.clone()));

        // “不再使用”就是收回
        remove_external_registration(config.path(), ID).unwrap();
        assert_eq!(shown(), (TtsModelStatus::NeedsConsent, second));
        assert_eq!(runs(), None);
    }

    #[test]
    fn external_registration_reuses_model_without_copying_it() {
        let config = TempDir::new().unwrap();
        let external = TempDir::new().unwrap();
        let spec = find_spec("kokoro-multi-lang-v1_1").unwrap();
        materialize(&spec, external.path());

        let info =
            register_external_model(config.path(), spec.id, external.path().to_str().unwrap())
                .unwrap();

        assert_eq!(info.status, TtsModelStatus::Ready);
        assert_eq!(info.location, Some(TtsModelLocation::External));
        assert_eq!(
            info.path.as_deref(),
            external.path().canonicalize().unwrap().to_str()
        );
        assert!(!config.path().join("tts").join(spec.id).exists());
    }

    #[test]
    fn registration_rejects_incomplete_model_directory() {
        let config = TempDir::new().unwrap();
        let external = TempDir::new().unwrap();
        std::fs::write(external.path().join("model.int8.onnx"), b"test").unwrap();
        let error = register_external_model(
            config.path(),
            "kokoro-multi-lang-v1_1",
            external.path().to_str().unwrap(),
        )
        .unwrap_err();
        assert!(error.to_string().contains("缺少"));
    }

    #[test]
    fn worker_model_resolution_revalidates_the_exact_directory() {
        let model_root = TempDir::new().unwrap();
        let spec = find_spec("vits-zh-aishell3").unwrap();
        materialize(&spec, model_root.path());

        let ready = resolve_ready_model_at_path(spec.id, model_root.path().to_str().unwrap())
            .expect("complete absolute model path");
        assert_eq!(ready.spec.id, spec.id);
        assert_eq!(ready.path, model_root.path().canonicalize().unwrap());
        assert!(resolve_ready_model_at_path(spec.id, "relative/model").is_err());
    }

    #[test]
    fn empty_required_model_files_are_not_ready() {
        let root = TempDir::new().unwrap();
        let spec = find_spec("vits-zh-aishell3").unwrap();
        for relative in spec.required_files {
            let path = root.path().join(relative);
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).unwrap();
            }
            std::fs::File::create(path).unwrap();
        }
        assert!(!missing_files(&spec, root.path()).is_empty());
    }

    #[test]
    fn discovery_finds_archive_named_directory_under_local_llm_root() {
        let root = TempDir::new().unwrap();
        let spec = find_spec("vits-zh-aishell3").unwrap();
        let model = root.path().join(spec.archive_inner_dir);
        materialize(&spec, &model);
        assert_eq!(
            discover_model_path(&spec, root.path()).unwrap(),
            model.canonicalize().unwrap()
        );
    }

    #[test]
    fn managed_delete_never_touches_external_registration() {
        let config = TempDir::new().unwrap();
        let managed_root = TempDir::new().unwrap();
        set_models_root(config.path(), managed_root.path().to_str().unwrap()).unwrap();
        let external = TempDir::new().unwrap();
        let spec = find_spec("vits-zh-aishell3").unwrap();
        materialize(&spec, external.path());
        register_external_model(config.path(), spec.id, external.path().to_str().unwrap()).unwrap();

        let error = delete_managed_model(config.path(), spec.id).unwrap_err();
        assert!(error.to_string().contains("没有可删除"));
        assert!(external.path().join("model.onnx").is_file());
    }

    #[test]
    fn managed_root_follows_unified_storage_until_explicitly_overridden() {
        let config = TempDir::new().unwrap();
        let unified = TempDir::new().unwrap();
        let settings = crate::core::settings::Settings {
            storage_root: unified.path().to_string_lossy().into_owned(),
            ..crate::core::settings::Settings::default()
        };
        crate::core::settings::save_settings(config.path(), &settings).unwrap();

        let followed = resolved_models_root(config.path()).unwrap();
        assert_eq!(
            followed.source,
            crate::core::settings::StoragePathSource::UnifiedRoot
        );
        assert_eq!(
            PathBuf::from(followed.path),
            unified.path().join("tts-models")
        );

        let override_root = TempDir::new().unwrap();
        set_models_root(config.path(), override_root.path().to_str().unwrap()).unwrap();
        let pinned = resolved_models_root(config.path()).unwrap();
        assert_eq!(
            pinned.source,
            crate::core::settings::StoragePathSource::Override
        );
        assert_eq!(
            PathBuf::from(pinned.path),
            override_root.path().canonicalize().unwrap()
        );
    }
}
