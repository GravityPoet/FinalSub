import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { CircleAlert, Download, FolderOpen, Link2, Play, Plus, RefreshCw, Trash2, Undo2, X } from "lucide-react";
import { setRecipeLight, surgeLight } from "../components/LightField";
import { Monitor } from "../components/Monitor";
import { PageToolbar } from "../components/PageToolbar";
import { Track, type TrackGate } from "../components/Track";
import { Button } from "../components/ui/Button";
import { Field } from "../components/ui/Field";
import { Input, Select } from "../components/ui/Input";
import { Modal } from "../components/ui/Modal";
import { Notice } from "../components/ui/Notice";
import { Progress } from "../components/ui/Progress";
import { Segmented } from "../components/ui/Segmented";
import { Switch } from "../components/ui/Switch";
import { MOD_KEY } from "../components/WorkspaceOverlays";
import { pairMediaWithSubtitles } from "../lib/filePairing";
import { useI18n, type TranslationKey } from "../lib/i18n";
import {
  SOURCE_LANGUAGE_OPTIONS,
  TARGET_LANGUAGE_OPTIONS,
  engineLabel,
  sourceLanguagesForEngine,
  releaseSummary,
} from "../lib/languages";
import { STAGE_ICONS, type StageTone } from "../lib/stages";
import { modelDisplayName, voiceDisplayName } from "../lib/modelNames";
import { sampleSubtitleLines } from "../lib/subtitleSamples";
import {
  builtInStyle,
  BUILT_IN_SUBTITLE_STYLE_PRESETS,
  DEFAULT_SUBTITLE_STYLE,
  fitBuiltInStyle,
  modernStyle,
  subtitleStylesEqual,
} from "../lib/subtitleStyles";
import {
  checkForUpdate,
  createTasks,
  deleteTaskRecipe,
  discoverMixedBatchInputs,
  downloadAndInstallUpdate,
  extractEmbeddedSubtitle,
  getFfmpegVersion,
  getParakeetRuntime,
  getSettings,
  getVideoMetadata,
  listAsrModels,
  listEmbeddedSubtitles,
  listSubtitleStylePresets,
  listTaskRecipes,
  listTtsModels,
  listTtsProviders,
  listVoiceProfiles,
  listen,
  listenDragDrop,
  openDialog,
  openUrl,
  prepareParakeetRuntime,
  saveDialog,
  saveTaskRecipe,
  type AppUpdateEvent,
  type AsrModelInfo,
  type EmbeddedSubtitleStream,
  type ParakeetRuntimeInfo,
  type Settings,
  type SubtitleStyle,
  type SubtitleStylePreset,
  type TaskRecipe,
  type TaskRecipePipelineSnapshot,
  type TaskRecipeSnapshot,
  type TranslationContentMode,
  type TtsModelInfo,
  type TtsProviderProfile,
  type UpdateInfo,
  type VideoMetadata,
  type VoiceProfile,
} from "../lib/tauri";
import { checkTranslationService, providerDisplayName, type TranslationServiceStatus } from "../lib/translationProviders";
import { SpeakerSwitch } from "./dubbing/SpeakerSwitch";
import { LanguageNotice, VoiceOptions } from "./dubbing/VoiceSettings";
import { NO_VOICE, canSpeakTogether, cloneGap, cloneModelFor, fluency, resolveVoice, voiceFor } from "./dubbing/voice";
import { RecipeMenu, type BuiltInRecipe } from "./home/RecipeMenu";

/** 右侧检查器显示哪条轨道的设置 */
type Panel = "source" | "subtitle" | "translation" | "dub" | "compose";

const PANELS: Record<Panel, { label: TranslationKey; stage: StageTone; icon: keyof typeof STAGE_ICONS }> = {
  source: { label: "home.trackSource", stage: "source", icon: "source" },
  subtitle: { label: "home.trackSubtitle", stage: "subtitle", icon: "transcribe" },
  translation: { label: "home.trackTranslation", stage: "subtitle", icon: "translate" },
  dub: { label: "home.trackDub", stage: "dub", icon: "dub" },
  compose: { label: "home.trackCompose", stage: "compose", icon: "compose" },
};

const AUTO_VOICE = { id: "", language: "" };

const mediaExtensions = [
  "mp4", "mkv", "mov", "avi", "webm", "m4v", "mpeg", "mpg", "ts", "m2ts",
  "mp3", "wav", "m4a", "flac", "aac", "ogg", "opus", "wma",
];

const videoExtensions = [
  "mp4", "mkv", "mov", "avi", "webm", "m4v", "mpeg", "mpg", "ts", "m2ts",
];

const subtitleExtensions = ["srt", "vtt", "ass", "lrc"];

type SourceInputKind = "media" | "subtitle";

type SourceSelectionSnapshot = {
  selectedPaths: string[];
  selectedInputKind: SourceInputKind | null;
  pairedSubtitlePaths: string[];
  manualSubtitlePairs: Record<string, string>;
  taskType: string;
};

const translationContentDefaultStorageKey = "finalsub.translation-content-default";

function isTranslationContentMode(value: string): value is TranslationContentMode {
  return value === "target-only" || value === "source-and-target" || value === "target-and-source";
}

function readTranslationContentDefault(): TranslationContentMode {
  if (typeof window === "undefined") return "source-and-target";
  try {
    const saved = window.localStorage.getItem(translationContentDefaultStorageKey);
    return saved && isTranslationContentMode(saved) ? saved : "source-and-target";
  } catch {
    return "source-and-target";
  }
}

function rememberTranslationContentDefault(mode: TranslationContentMode): void {
  try {
    window.localStorage.setItem(translationContentDefaultStorageKey, mode);
  } catch {
    // A restricted WebView storage should not block subtitle creation.
  }
}

function defaultOutputFormatForTranslation(
  mode: TranslationContentMode,
  configuredFormat: string,
): string {
  // B 站字幕入口只接受 SRT。双语内容已经由字幕序列化器写成真实换行，
  // 因此不再把双语任务自动切到 ASS；仅把历史遗留的 ASS 默认值迁回 SRT。
  return mode !== "target-only" && configuredFormat === "ass" ? "srt" : configuredFormat;
}

function cloneSourceSelection(snapshot: SourceSelectionSnapshot): SourceSelectionSnapshot {
  return {
    selectedPaths: [...snapshot.selectedPaths],
    selectedInputKind: snapshot.selectedInputKind,
    pairedSubtitlePaths: [...snapshot.pairedSubtitlePaths],
    manualSubtitlePairs: { ...snapshot.manualSubtitlePairs },
    taskType: snapshot.taskType,
  };
}

const sourceLanguageOptions = SOURCE_LANGUAGE_OPTIONS;

const taskTypes = [
  { value: "generate-and-translate", labelKey: "home.genTransLabel" },
  { value: "generate-only", labelKey: "home.genOnlyLabel" },
  { value: "translate-only", labelKey: "home.transOnlyLabel" },
] as const;

const outputFormats = [
  { value: "srt", label: "SRT" },
  { value: "vtt", label: "VTT" },
  { value: "ass", label: "ASS" },
  { value: "lrc", label: "LRC" },
  { value: "txt", label: "TXT" },
];

const targetLanguageOptions = TARGET_LANGUAGE_OPTIONS;

function fileNameFromPath(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function fileExtensionFromPath(path: string): string {
  const fileName = fileNameFromPath(path);
  const dotIndex = fileName.lastIndexOf(".");
  return dotIndex >= 0 ? fileName.slice(dotIndex + 1).toLowerCase() : "";
}

function isSubtitleInputPath(path: string): boolean {
  return subtitleExtensions.includes(fileExtensionFromPath(path));
}

function sourceInputKindForPath(path: string): SourceInputKind {
  return isSubtitleInputPath(path) ? "subtitle" : "media";
}

function sourceInputKindForTaskType(taskType: string): SourceInputKind {
  return taskType === "translate-only" ? "subtitle" : "media";
}

export default function HomePage() {
  const navigate = useNavigate();
  // 首页会一直挂在后台：粘贴、拖放、快捷键只在它就是当前页时才归它管。
  const active = useLocation().pathname === "/";
  const [ffmpegVersion, setFfmpegVersion] = useState<string>("detecting");
  const [parakeetRuntime, setParakeetRuntime] = useState<ParakeetRuntimeInfo | null>(null);
  const [models, setModels] = useState<AsrModelInfo[]>([]);
  const [ttsModels, setTtsModels] = useState<TtsModelInfo[]>([]);
  const [ttsProviders, setTtsProviders] = useState<TtsProviderProfile[]>([]);
  const [voiceProfiles, setVoiceProfiles] = useState<VoiceProfile[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [pairedSubtitlePaths, setPairedSubtitlePaths] = useState<string[]>([]);
  const [manualSubtitlePairs, setManualSubtitlePairs] = useState<Record<string, string>>({});
  // The imported source is an asset, while taskType is only a processing
  // recipe. Keep the asset kind separately so changing the recipe cannot
  // accidentally replace/clear the uploaded path.
  const [selectedInputKind, setSelectedInputKind] = useState<SourceInputKind | null>(null);
  const selectionRequestRef = useRef(0);
  const selectionStateRef = useRef<SourceSelectionSnapshot>({
    selectedPaths: [],
    selectedInputKind: null,
    pairedSubtitlePaths: [],
    manualSubtitlePairs: {},
    taskType: "generate-and-translate",
  });
  const [selectionUndo, setSelectionUndo] = useState<SourceSelectionSnapshot | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string>("");
  const [bootstrapState, setBootstrapState] = useState<"loading" | "ready" | "error">("loading");
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] = useState<AppUpdateEvent | null>(null);
  const [updateError, setUpdateError] = useState("");
  const [mediaMetadata, setMediaMetadata] = useState<VideoMetadata | null>(null);
  const [mediaMetadataError, setMediaMetadataError] = useState("");
  const [embeddedSubtitles, setEmbeddedSubtitles] = useState<EmbeddedSubtitleStream[]>([]);
  const [embeddedSubtitleLoading, setEmbeddedSubtitleLoading] = useState(false);
  const [embeddedSubtitleError, setEmbeddedSubtitleError] = useState("");

  const [taskType, setTaskType] = useState("generate-and-translate");
  const [engineId, setEngineId] = useState("whisper-cpp");
  const [modelId, setModelId] = useState("whisper-large-v3-turbo");
  const [sourceLanguage, setSourceLanguage] = useState("auto");
  const [targetLanguage, setTargetLanguage] = useState("zh");
  const [translationContentMode, setTranslationContentMode] =
    useState<TranslationContentMode>(readTranslationContentDefault);
  const [outputFormat, setOutputFormat] = useState(() => (
    defaultOutputFormatForTranslation(readTranslationContentDefault(), "srt")
  ));
  const [selectedOutputFormats, setSelectedOutputFormats] = useState<string[]>(() => [
    defaultOutputFormatForTranslation(readTranslationContentDefault(), "srt"),
  ]);
  const [outputName, setOutputName] = useState("");
  const [maxSubtitleChars, setMaxSubtitleChars] = useState(0);
  const [customSubtitleChars, setCustomSubtitleChars] = useState(40);
  const [customSubtitleDraft, setCustomSubtitleDraft] = useState("40");
  const [stripChinesePunctuation, setStripChinesePunctuation] = useState(false);
  const [reviewRequired, setReviewRequired] = useState(false);
  const [enableDubbing, setEnableDubbing] = useState(false);
  const [enableCompose, setEnableCompose] = useState(false);
  const [dubbingReview, setDubbingReview] = useState(false);
  // voice 是“我的音色”里的一个，这时下面的 id 是音色的 id
  const [dubbingEngine, setDubbingEngine] = useState<TaskRecipePipelineSnapshot["dubbing_engine"]>("local");
  const [dubbingTargetId, setDubbingTargetId] = useState("");
  // 挑好的音色，以及当时是为哪种语言挑的；空着就是自动
  const [pickedVoice, setPickedVoice] = useState(AUTO_VOICE);
  const [dubbingSpeed, setDubbingSpeed] = useState(1);
  const [dubbingConcurrency, setDubbingConcurrency] = useState(1);
  const [dubbingBySpeaker, setDubbingBySpeaker] = useState(false);
  // 有几个人说话；0 是自动判断
  const [dubbingPeople, setDubbingPeople] = useState(0);
  const [composeSoftSubtitle, setComposeSoftSubtitle] = useState(false);
  const [composeAudioMode, setComposeAudioMode] = useState<"replace" | "mix" | "add-track">("replace");
  const [composeEncoderMode, setComposeEncoderMode] = useState<"auto" | "cpu" | "hardware">("auto");
  const [pickedComposeStyle, setComposeStyle] = useState<SubtitleStyle>({ ...DEFAULT_SUBTITLE_STYLE });
  const [subtitleStylePresets, setSubtitleStylePresets] = useState<SubtitleStylePreset[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [recipes, setRecipes] = useState<TaskRecipe[]>([]);
  const [recipeNotice, setRecipeNotice] = useState("");
  const [recipeBusy, setRecipeBusy] = useState(false);
  const [recipeName, setRecipeName] = useState("");
  const [recipeDialog, setRecipeDialog] = useState<{
    mode: "create" | "rename" | "delete";
    recipe?: TaskRecipe;
  } | null>(null);
  const [recipeError, setRecipeError] = useState("");
  const [translationService, setTranslationService] = useState<TranslationServiceStatus | null>(null);
  const [panel, setPanel] = useState<Panel>("translation");
  const inspectorRef = useRef<HTMLElement>(null);

  const { t, locale } = useI18n();
  const selectedPath = selectedPaths[0] ?? "";

  useEffect(() => {
    selectionStateRef.current = {
      selectedPaths,
      selectedInputKind,
      pairedSubtitlePaths,
      manualSubtitlePairs,
      taskType,
    };
  }, [manualSubtitlePairs, pairedSubtitlePaths, selectedInputKind, selectedPaths, taskType]);

  const rememberTranslationContentMode = useCallback((mode: TranslationContentMode) => {
    setTranslationContentMode(mode);
    rememberTranslationContentDefault(mode);
    if (mode !== "target-only") {
      setOutputFormat("srt");
      setSelectedOutputFormats((current) => current.includes("srt") ? current : ["srt", ...current]);
    }
  }, []);

  const handleOutputFormatsChange = useCallback((format: string, checked: boolean) => {
    setSelectedOutputFormats((current) => {
      const next = checked
        ? [...new Set([...current, format])]
        : current.filter((item) => item !== format);
      if (next.length === 0) return current;
      const primary = next.includes(outputFormat) ? outputFormat : next[0];
      setOutputFormat(primary);
      return next;
    });
  }, [outputFormat]);

  const restorePreviousSource = useCallback(() => {
    if (!selectionUndo) return;
    const snapshot = cloneSourceSelection(selectionUndo);
    selectionRequestRef.current += 1;
    setSelectedPaths(snapshot.selectedPaths);
    setSelectedInputKind(snapshot.selectedInputKind);
    setPairedSubtitlePaths(snapshot.pairedSubtitlePaths);
    setManualSubtitlePairs(snapshot.manualSubtitlePairs);
    setTaskType(snapshot.taskType);
    selectionStateRef.current = snapshot;
    setSelectionUndo(null);
  }, [selectionUndo]);

  useEffect(() => {
    if (!active) return;
    const handleUndoShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.key.toLowerCase() !== "z") return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable='true']")) return;
      if (!selectionUndo) return;
      event.preventDefault();
      restorePreviousSource();
    };
    window.addEventListener("keydown", handleUndoShortcut);
    return () => window.removeEventListener("keydown", handleUndoShortcut);
  }, [active, restorePreviousSource, selectionUndo]);

  const commitSelectedPaths = useCallback((paths: string[], subtitles: string[] = []) => {
    if (paths.length === 0) return;
    const previousSelection = cloneSourceSelection(selectionStateRef.current);
    const nextKind = sourceInputKindForPath(paths[0]);
    const nextTaskType = nextKind === "subtitle"
      ? "translate-only"
      : (previousSelection.taskType === "translate-only" ? "generate-and-translate" : previousSelection.taskType);
    const nextPairedSubtitlePaths = nextKind === "media" ? [...subtitles] : [];
    // 第一次导入没有“上一个”可退，不必给撤销。
    setSelectionUndo(previousSelection.selectedPaths.length > 0 ? previousSelection : null);
    setSelectedPaths(paths);
    setSelectedInputKind(nextKind);
    setTaskType(nextTaskType);
    if (nextKind === "subtitle") {
      setEnableCompose(false);
    }
    setPairedSubtitlePaths(nextPairedSubtitlePaths);
    setManualSubtitlePairs({});
    selectionStateRef.current = {
      selectedPaths: [...paths],
      selectedInputKind: nextKind,
      pairedSubtitlePaths: nextPairedSubtitlePaths,
      manualSubtitlePairs: {},
      taskType: nextTaskType,
    };
  }, []);

  const clearSelectedPaths = useCallback(() => {
    const previousSelection = cloneSourceSelection(selectionStateRef.current);
    selectionRequestRef.current += 1;
    // “只翻译字幕”是跟着字幕文件来的，文件拿掉就回到默认流程。
    const nextTaskType = previousSelection.taskType === "translate-only" ? "generate-and-translate" : previousSelection.taskType;
    setSelectionUndo(previousSelection);
    setSelectedPaths([]);
    setSelectedInputKind(null);
    setPairedSubtitlePaths([]);
    setManualSubtitlePairs({});
    setTaskType(nextTaskType);
    selectionStateRef.current = {
      selectedPaths: [],
      selectedInputKind: null,
      pairedSubtitlePaths: [],
      manualSubtitlePairs: {},
      taskType: nextTaskType,
    };
  }, []);

  const removeSelectedPath = (path: string) => {
    if (selectedPaths.length === 1) {
      clearSelectedPaths();
      return;
    }
    setSelectionUndo(cloneSourceSelection(selectionStateRef.current));
    setSelectedPaths((current) => current.filter((item) => item !== path));
    setManualSubtitlePairs((current) => Object.fromEntries(Object.entries(current).filter(([media]) => media !== path)));
  };

  const discoverAndCommit = useCallback(async (paths: string[], kind: SourceInputKind) => {
    const requestId = ++selectionRequestRef.current;
    const discovered = await discoverMixedBatchInputs(paths, true);
    // A stale drag/paste/dialog response must never overwrite a newer source.
    if (requestId !== selectionRequestRef.current) return;
    if (kind === "media" && discovered.media.length > 0) {
      commitSelectedPaths(discovered.media, discovered.subtitles);
      return;
    }
    if (
      kind === "media"
      && discovered.subtitles.length > 0
      && selectedInputKind === "media"
      && selectedPaths.length > 0
    ) {
      setPairedSubtitlePaths((current) => [...new Set([...current, ...discovered.subtitles])]);
      return;
    }
    const fallback = kind === "subtitle"
      ? (discovered.subtitles.length > 0 ? discovered.subtitles : discovered.media)
      : (discovered.media.length > 0 ? discovered.media : discovered.subtitles);
    commitSelectedPaths(fallback);
  }, [commitSelectedPaths, selectedInputKind, selectedPaths.length]);

  const handleTaskTypeChange = useCallback((nextTaskType: string) => {
    // Deliberately do not touch selectedPaths here. The same uploaded asset
    // can be inspected against another workflow and remains available when
    // the user switches back.
    setTaskType(nextTaskType);
    setSelectionUndo(null);
    if (nextTaskType === "translate-only") {
      setEnableCompose(false);
    }
    setError("");
  }, []);

  const checkFfmpeg = useCallback(
    () => getFfmpegVersion().then(setFfmpegVersion).catch(() => setFfmpegVersion("unavailable")),
    [],
  );

  /** 还没挑过时先选好一个能直接用的声音 */
  const preselectVoice = (models: TtsModelInfo[], providers: TtsProviderProfile[], profiles: VoiceProfile[]) => {
    const local = models.find((model) => model.status === "ready" && !model.clone_only);
    const cloud = providers.find((provider) => provider.text_upload_consent);
    const own = cloneModelFor(models) && profiles.find((profile) => profile.engine === "zipvoice");
    if (local) {
      setDubbingEngine("local");
      setDubbingTargetId(local.id);
      setPickedVoice(AUTO_VOICE);
    } else if (cloud) {
      setDubbingEngine("cloud");
      setDubbingTargetId(cloud.id);
      setPickedVoice({ id: cloud.voice, language: "" });
    } else if (own) {
      setDubbingEngine("voice");
      setDubbingTargetId(own.id);
      setPickedVoice(AUTO_VOICE);
    }
  };

  const loadWorkspace = useCallback(async () => {
    setBootstrapState("loading");
    const settingsPromise = getSettings();
    void settingsPromise
      .then((settings) => {
        if (!settings.check_update_on_startup) return;
        return checkForUpdate().then((update) => {
          if (update) setUpdateInfo(update);
        });
      })
      .catch((updateError) => {
        console.error("Failed to check for updates:", updateError);
      });
    try {
      const [loadedModels, loadedTtsModels, loadedTtsProviders, loadedVoices, settings, loadedRecipes, loadedStylePresets] = await Promise.all([
        listAsrModels(),
        listTtsModels(),
        listTtsProviders(),
        listVoiceProfiles().catch((reason) => {
          console.error("Failed to load voices:", reason);
          return [];
        }),
        settingsPromise,
        listTaskRecipes().catch((reason) => {
          console.error("Failed to load task recipes:", reason);
          return [];
        }),
        listSubtitleStylePresets().catch((presetError) => {
          console.error("Failed to load subtitle style presets:", presetError);
          return [];
        }),
      ]);
      if (loadedModels.length === 0) {
        throw new Error("No ASR engines are available");
      }

      const configuredEngineExists = loadedModels.some((model) => model.engine_id === settings.asr_engine);
      const whisperExists = loadedModels.some((model) => model.engine_id === "whisper-cpp");
      const firstDownloaded = loadedModels.find((model) => model.status === "downloaded");
      const nextEngineId = configuredEngineExists
        ? settings.asr_engine
        : (firstDownloaded?.engine_id ?? (whisperExists ? "whisper-cpp" : loadedModels[0].engine_id));
      const preferredModelId = nextEngineId === "whisper-cpp"
        ? "whisper-large-v3-turbo"
        : nextEngineId === "parakeet-v3"
          ? "parakeet-tdt-0.6b-v3"
          : nextEngineId === "parakeet-mlx"
            ? "parakeet-tdt-0.6b-v2"
            : "";
      const nextModel = loadedModels.find(
        (model) => model.engine_id === nextEngineId && model.id === preferredModelId && model.status === "downloaded",
      ) ?? loadedModels.find(
        (model) => model.engine_id === nextEngineId && model.status === "downloaded",
      ) ?? loadedModels.find(
        (model) => model.engine_id === nextEngineId && model.id === preferredModelId,
      ) ?? loadedModels.find((model) => model.engine_id === nextEngineId);

      setModels(loadedModels);
      setTtsModels(loadedTtsModels);
      setTtsProviders(loadedTtsProviders);
      setVoiceProfiles(loadedVoices);
      setRecipes(loadedRecipes);
      setSubtitleStylePresets(loadedStylePresets);
      setEngineId(nextEngineId);
      setModelId(nextModel?.id ?? "");
      setTargetLanguage(
        targetLanguageOptions.some(({ value }) => value === settings.target_language)
          ? settings.target_language
          : "zh",
      );
      setSourceLanguage(
        sourceLanguageOptions.some(({ value }) => value === settings.source_language)
          ? settings.source_language
          : "auto",
      );
      setOutputFormat(
        outputFormats.some(({ value }) => value === settings.subtitle_output_format)
          ? defaultOutputFormatForTranslation(
            readTranslationContentDefault(),
            settings.subtitle_output_format,
          )
          : "srt",
      );
      const configuredOutputFormat = outputFormats.some(({ value }) => value === settings.subtitle_output_format)
        ? defaultOutputFormatForTranslation(readTranslationContentDefault(), settings.subtitle_output_format)
        : "srt";
      setSelectedOutputFormats([configuredOutputFormat]);
      preselectVoice(loadedTtsModels, loadedTtsProviders, loadedVoices);
      setBootstrapState("ready");
    } catch (workspaceError) {
      console.error("Failed to initialize workspace:", workspaceError);
      setBootstrapState("error");
    }
  }, []);

  useEffect(() => {
    void checkFfmpeg();
    void loadWorkspace();
  }, [checkFfmpeg, loadWorkspace]);

  // 去模型页下载、去翻译页填密钥再回来，这里要看到最新状态；已经选好的参数不动。
  const refreshResources = async () => {
    const [nextModels, nextTtsModels, nextTtsProviders, nextVoices, nextPresets] = await Promise.all([
      listAsrModels(),
      listTtsModels(),
      listTtsProviders(),
      listVoiceProfiles(),
      listSubtitleStylePresets(),
    ]);
    const usable = (list: AsrModelInfo[]) => list.filter((model) => model.status === "downloaded");
    if (usable(models).length === 0) {
      const ready = usable(nextModels).find((model) => model.engine_id === engineId) ?? usable(nextModels)[0];
      if (ready) {
        setEngineId(ready.engine_id);
        setModelId(ready.id);
      }
    }
    if (!dubbingTargetId) preselectVoice(nextTtsModels, nextTtsProviders, nextVoices);
    setModels(nextModels);
    setTtsModels(nextTtsModels);
    setTtsProviders(nextTtsProviders);
    setVoiceProfiles(nextVoices);
    setSubtitleStylePresets(nextPresets);
  };
  const refreshRef = useRef(refreshResources);
  refreshRef.current = refreshResources;
  const enteredRef = useRef(false);
  useEffect(() => {
    if (!active) return;
    checkTranslationService()
      .then(setTranslationService)
      .catch((serviceError) => console.error("Failed to check translation service:", serviceError));
    if (enteredRef.current) {
      refreshRef.current().catch((refreshError) => console.error("Failed to refresh resources:", refreshError));
    }
    enteredRef.current = true;
  }, [active]);

  const chooseEngine = (engine: string) => {
    const candidates = models.filter((model) => model.engine_id === engine);
    const model = candidates.find(({ status }) => status === "downloaded") ?? candidates[0];
    if (!model) return;
    setEngineId(engine);
    setModelId(model.id);
  };

  // 首页一直挂在后台：在设置里改了默认值，这里马上跟着变，不用重开应用
  const applyDefaults = ({ asr_engine, target_language, subtitle_output_format }: Partial<Settings>) => {
    if (asr_engine) chooseEngine(asr_engine);
    if (target_language) setTargetLanguage(target_language);
    if (subtitle_output_format) {
      const format = defaultOutputFormatForTranslation(translationContentMode, subtitle_output_format);
      setOutputFormat(format);
      setSelectedOutputFormats([format]);
    }
  };
  const applyDefaultsRef = useRef(applyDefaults);
  applyDefaultsRef.current = applyDefaults;
  useEffect(() => {
    const apply = (event: Event) => applyDefaultsRef.current((event as CustomEvent<Partial<Settings> | null>).detail ?? {});
    window.addEventListener("settings-changed", apply);
    return () => window.removeEventListener("settings-changed", apply);
  }, []);

  useEffect(() => {
    if (!recipeNotice) return;
    const timer = window.setTimeout(() => setRecipeNotice(""), 5000);
    return () => window.clearTimeout(timer);
  }, [recipeNotice]);

  useEffect(() => {
    if (selectedPath) {
      if (taskType !== "translate-only") {
        setMediaMetadataError("");
        getVideoMetadata(selectedPath)
          .then((meta) => {
            setMediaMetadata(meta);
            setMediaMetadataError("");
          })
          .catch((err) => {
            console.error("加载媒体元数据失败:", err);
            setMediaMetadata(null);
            setMediaMetadataError(String(err));
          });
      } else {
        setMediaMetadata(null);
        setMediaMetadataError("");
      }
    } else {
      setMediaMetadata(null);
      setMediaMetadataError("");
    }
  }, [selectedPath, taskType]);

  useEffect(() => {
    if (!selectedPath || selectedInputKind !== "media" || taskType === "translate-only") {
      setEmbeddedSubtitles([]);
      setEmbeddedSubtitleError("");
      return;
    }
    let active = true;
    setEmbeddedSubtitleLoading(true);
    setEmbeddedSubtitleError("");
    listEmbeddedSubtitles(selectedPath)
      .then((streams) => {
        if (active) setEmbeddedSubtitles(streams);
      })
      .catch((error) => {
        if (active) setEmbeddedSubtitleError(String(error));
      })
      .finally(() => {
        if (active) setEmbeddedSubtitleLoading(false);
      });
    return () => { active = false; };
  }, [selectedInputKind, selectedPath, taskType]);

  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void listenDragDrop((event) => {
      if (disposed) return;
      if (event.type === "enter" || event.type === "over") {
        setDragActive(true);
      } else if (event.type === "leave") {
        setDragActive(false);
      } else if (event.type === "drop") {
        setDragActive(false);
        void discoverAndCommit(event.paths, sourceInputKindForTaskType(taskType))
          .catch((dropError) => setError(String(dropError)));
      }
    }).then((unlisten) => {
      if (disposed) {
        unlisten();
      } else {
        stop = unlisten;
      }
    });

    const onPaste = (event: ClipboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.matches("input, textarea, [contenteditable='true']")) return;
      const paths = event.clipboardData?.getData("text/plain")
        .split(/\r?\n/)
        .map((value) => value.trim())
        .filter((value) => value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value));
      if (!paths?.length) return;
      event.preventDefault();
      void discoverAndCommit(paths, sourceInputKindForTaskType(taskType))
        .catch((pasteError) => setError(String(pasteError)));
    };
    window.addEventListener("paste", onPaste);
    return () => {
      disposed = true;
      stop?.();
      setDragActive(false);
      window.removeEventListener("paste", onPaste);
    };
  }, [active, discoverAndCommit, taskType]);

  const engineModels = models.filter((m) => m.engine_id === engineId);
  const engines = [...new Set(models.map((m) => m.engine_id))];
  const readyTtsModels = ttsModels.filter((model) => model.status === "ready" && !model.clone_only);
  const selectedTtsModel = ttsModels.find((model) => model.id === dubbingTargetId);
  const selectedTtsProvider = ttsProviders.find((provider) => provider.id === dubbingTargetId);
  // 用“我的音色”时，由它决定用哪个模型或服务、照哪段录音念
  const ownVoice = dubbingEngine === "voice"
    ? resolveVoice({ ...NO_VOICE, source: `voice:${dubbingTargetId}` }, { models: ttsModels, providers: ttsProviders, profiles: voiceProfiles })
    : null;
  const localTts = ownVoice ? ownVoice.model ?? undefined : dubbingEngine === "local" ? selectedTtsModel : undefined;
  // 没有译文就念原文。专门为这种语言挑的音色原样用，其余的要会说才用
  const spokenLanguage = taskType === "generate-only" ? sourceLanguage : targetLanguage;
  const dubbingVoice = ownVoice
    ? ownVoice.voice
    : localTts && !(pickedVoice.id && pickedVoice.language === spokenLanguage)
      ? voiceFor(localTts, spokenLanguage, pickedVoice.id)
      : pickedVoice.id;
  // 要有原声可听、有别的声音可挑，才能按人配音
  const canDubBySpeaker = taskType !== "translate-only" && (localTts?.voices.length ?? 0) > 1;
  const bySpeaker = canDubBySpeaker && dubbingBySpeaker;
  const knownPeople = (bySpeaker && dubbingPeople) || undefined;
  const bilingualTranslation = translationContentMode !== "target-only";
  const composeBilingual = taskType !== "generate-only" && bilingualTranslation;
  const composeStyle = fitBuiltInStyle(modernStyle(pickedComposeStyle, composeBilingual), composeBilingual);
  const matchingBuiltInStyle = BUILT_IN_SUBTITLE_STYLE_PRESETS.find((preset) =>
    subtitleStylesEqual({ ...builtInStyle(preset, composeBilingual), alignment: composeStyle.alignment }, composeStyle));
  const matchingUserStyle = subtitleStylePresets.find((preset) => subtitleStylesEqual(modernStyle(preset.style, composeBilingual), composeStyle));
  const composeStylePresetValue = matchingBuiltInStyle?.id ?? matchingUserStyle?.id ?? "snapshot";
  const bilingualOrder = translationContentMode === "target-and-source" ? "target-first" : "source-first";
  const composeVerticalPosition = composeStyle.alignment >= 7
    ? "top"
    : composeStyle.alignment >= 4
      ? "center"
      : "bottom";

  const handleComposeStyleChange = (presetId: string) => {
    const builtIn = BUILT_IN_SUBTITLE_STYLE_PRESETS.find((preset) => preset.id === presetId);
    const personal = subtitleStylePresets.find((preset) => preset.id === presetId);
    const style = builtIn?.style ?? personal?.style;
    if (style) setComposeStyle({ ...style });
  };

  const handleComposeVerticalPositionChange = (position: "top" | "center" | "bottom") => {
    const horizontalColumn = composeStyle.alignment % 3 === 0
      ? 3
      : composeStyle.alignment % 3 === 1
        ? 1
        : 2;
    const rowStart = position === "top" ? 7 : position === "center" ? 4 : 1;
    setComposeStyle({ ...composeStyle, alignment: rowStart + horizontalColumn - 1 });
  };
  const dubbingReady = !enableDubbing || (
    ownVoice
      ? !ownVoice.problem && (ownVoice.provider?.text_upload_consent ?? true)
      : dubbingEngine === "local"
        ? Boolean(selectedTtsModel?.status === "ready" && !selectedTtsModel.clone_only)
        : Boolean(selectedTtsProvider?.text_upload_consent)
  );
  const subtitlePairing = pairMediaWithSubtitles(
    selectedInputKind === "media" ? selectedPaths : [],
    pairedSubtitlePaths,
    manualSubtitlePairs,
  );
  const pairedSubtitleCount = subtitlePairing.pairedByMedia.size;
  const asrFallbackCount = subtitlePairing.unpairedMedia.length;
  const allSelectedMediaPaired = selectedInputKind === "media"
    && selectedPaths.length > 0
    && asrFallbackCount === 0;
  const visiblePairingMedia = selectedPaths.slice(0, 100);
  const visiblePairingSubtitles = pairedSubtitlePaths.slice(0, 200);
  const selectedSourcesAreVideo = selectedPaths.every((path) => videoExtensions.includes(fileExtensionFromPath(path)));
  const composeSourceReady = !enableCompose
    || !selectedPath
    || (selectedSourcesAreVideo && (selectedPaths.length > 1 || Boolean(mediaMetadata?.width)));
  const timedSubtitleReady = (!enableDubbing && !enableCompose) || outputFormat !== "txt";
  const downstreamInputReady = (
    !enableCompose || taskType !== "translate-only"
  ) && composeSourceReady;
  const pipelineReady = dubbingReady && downstreamInputReady && timedSubtitleReady;

  const taskNeedsAsr = taskType !== "translate-only"
    && (!allSelectedMediaPaired || selectedPaths.length === 0);
  const availableSourceLanguages = taskNeedsAsr
    ? sourceLanguagesForEngine(engineId)
    : sourceLanguageOptions;
  const sourceLanguageSupported = availableSourceLanguages.some(
    ({ value }) => value === sourceLanguage,
  );
  const activeModel = models.find((m) => m.id === modelId && m.engine_id === engineId);
  const inputTypeMismatch = selectedPaths.length > 0
    && selectedInputKind !== null
    && selectedInputKind !== sourceInputKindForTaskType(taskType);
  const inputTypeMismatchHint = inputTypeMismatch
    ? (taskType === "translate-only" ? t("home.inputMismatchSubtitle") : t("home.inputMismatchMedia"))
    : "";
  const runtimeReady = engineId !== 'parakeet-mlx' || Boolean(parakeetRuntime?.ready);
  const modelReady = !taskNeedsAsr || (runtimeReady && Boolean(
    activeModel && (engineId === "custom-command" || activeModel.status === "downloaded")
  ));
  const runtimeNeedsSetup = Boolean(
    taskNeedsAsr
      && engineId === "parakeet-mlx"
      && activeModel?.status === "downloaded"
      && parakeetRuntime
      && !parakeetRuntime.ready,
  );
  const runtimeOnlyBlock = runtimeNeedsSetup
    && bootstrapState === "ready"
    && sourceLanguageSupported
    && pipelineReady
    && !inputTypeMismatch;
  const canStartTask = bootstrapState === "ready"
    && (!taskNeedsAsr || sourceLanguageSupported)
    && modelReady
    && pipelineReady
    && !inputTypeMismatch;

  useEffect(() => {
    if (!sourceLanguageSupported) {
      setSourceLanguage("auto");
    }
  }, [sourceLanguageSupported]);

  useEffect(() => {
    if (engineId !== 'parakeet-mlx' || !taskNeedsAsr) return;
    let active = true;
    let unlistenFn: (() => void) | undefined;
    const refresh = () => { void getParakeetRuntime().then((runtime) => { if (active) setParakeetRuntime(runtime); }).catch(() => { if (active) setParakeetRuntime({ kind: 'mlx', ready: false, preparing: false }); }); };
    refresh();
    void listen('parakeet-runtime-updated', refresh).then((unlisten) => {
      if (active) {
        unlistenFn = unlisten;
      } else {
        unlisten();
      }
    });
    return () => { active = false; unlistenFn?.(); };
  }, [engineId, taskNeedsAsr]);

  const pipelinePrerequisiteHint = !composeSourceReady
    // 元数据探测失败时给出真实原因，而不是误导性的“需要有画面的源”。
    ? (mediaMetadataError
      ? t("home.metadataError", { error: mediaMetadataError })
      : t("home.pipelineNeedsVideo"))
    : (!downstreamInputReady
      ? t("home.pipelineNeedsMedia")
      : (!timedSubtitleReady ? t("home.pipelineNeedsTimedSubtitle") : ""));

  const handleSelectMedia = async () => {
    setError("");
    try {
      const selectionKind = sourceInputKindForTaskType(taskType);
      const selected = await openDialog({
        multiple: true,
        filters: [
          { name: t("home.mediaFile"), extensions: mediaExtensions },
          { name: t("home.subFile"), extensions: subtitleExtensions },
        ],
      });
      const paths = typeof selected === "string" ? [selected] : selected;
      if (paths?.length) {
        await discoverAndCommit(paths, selectionKind);
      }
    } catch (dialogError) {
      console.error("Failed to open file picker:", dialogError);
      setError(t("home.selectFileFailed"));
    }
  };

  const handleAppendSources = async () => {
    setError("");
    try {
      const selected = await openDialog({
        multiple: true,
        filters: [selectedInputKind === "subtitle"
          ? { name: t("home.subFile"), extensions: subtitleExtensions }
          : { name: t("home.mediaFile"), extensions: mediaExtensions }],
      });
      const paths = typeof selected === "string" ? [selected] : selected;
      if (!paths?.length) return;
      const discovered = await discoverMixedBatchInputs(paths, true);
      const additions = selectedInputKind === "subtitle" ? discovered.subtitles : discovered.media;
      setSelectionUndo(cloneSourceSelection(selectionStateRef.current));
      setSelectedPaths((current) => [...new Set([...current, ...additions])]);
      if (selectedInputKind === "media" && discovered.subtitles.length > 0) {
        setPairedSubtitlePaths((current) => [...new Set([...current, ...discovered.subtitles])]);
      }
    } catch (dialogError) {
      console.error("Failed to add source files:", dialogError);
      setError(t("home.selectFileFailed"));
    }
  };

  const handleSelectFolder = async () => {
    setError("");
    try {
      const selectionKind = sourceInputKindForTaskType(taskType);
      const selected = await openDialog({ directory: true, multiple: true });
      const paths = typeof selected === "string" ? [selected] : selected;
      if (paths?.length) {
        await discoverAndCommit(paths, selectionKind);
      }
    } catch (dialogError) {
      console.error("Failed to scan selected folder:", dialogError);
      setError(t("home.selectFileFailed"));
    }
  };

  const handleSelectPairedSubtitles = async () => {
    setError("");
    try {
      const selected = await openDialog({
        multiple: true,
        filters: [{ name: t("home.subFile"), extensions: subtitleExtensions }],
      });
      const paths = (typeof selected === "string" ? [selected] : selected)
        ?.filter(isSubtitleInputPath);
      if (paths?.length) {
        setPairedSubtitlePaths((current) => [...new Set([...current, ...paths])]);
      }
    } catch (dialogError) {
      console.error("Failed to select paired subtitles:", dialogError);
      setError(t("home.selectFileFailed"));
    }
  };

  const handlePairChoice = (mediaPath: string, choice: string) => {
    setManualSubtitlePairs((current) => {
      const next = { ...current };
      if (choice === "__auto__") {
        delete next[mediaPath];
        return next;
      }
      const subtitlePath = choice === "__asr__" ? "" : choice;
      for (const [otherMediaPath, assignedSubtitlePath] of Object.entries(next)) {
        if (otherMediaPath !== mediaPath && assignedSubtitlePath === subtitlePath && subtitlePath) {
          delete next[otherMediaPath];
        }
      }
      next[mediaPath] = subtitlePath;
      return next;
    });
  };

  const removePairedSubtitle = (subtitlePath: string) => {
    setPairedSubtitlePaths((current) => current.filter((path) => path !== subtitlePath));
    setManualSubtitlePairs((current) => Object.fromEntries(
      Object.entries(current).filter(([, assignedPath]) => assignedPath !== subtitlePath),
    ));
  };

  const clearSubtitlePairing = () => {
    setPairedSubtitlePaths([]);
    setManualSubtitlePairs({});
  };

  const handleExtractEmbeddedSubtitle = async (stream: EmbeddedSubtitleStream) => {
    if (!selectedPath) return;
    setError("");
    try {
      const stem = fileNameFromPath(selectedPath).replace(/\.[^.]+$/, "");
      const language = stream.language?.replace(/[^A-Za-z0-9-]/g, "") || `track-${stream.sub_index + 1}`;
      const outputPath = await saveDialog({
        defaultPath: `${stem}.${language}.srt`,
        filters: [{ name: t("home.subFile"), extensions: ["srt"] }],
      });
      if (!outputPath || Array.isArray(outputPath)) return;
      const extractedPath = await extractEmbeddedSubtitle(selectedPath, stream.sub_index, outputPath);
      setPairedSubtitlePaths((current) => [...new Set([...current, extractedPath])]);
      setManualSubtitlePairs((current) => ({ ...current, [selectedPath]: extractedPath }));
      setEmbeddedSubtitleError("");
    } catch (extractionError) {
      setEmbeddedSubtitleError(String(extractionError));
    }
  };

  const ensureParakeetRuntime = useCallback(async (): Promise<boolean> => {
    if (!runtimeNeedsSetup) return true;
    if (parakeetRuntime?.preparing) return false;
    setParakeetRuntime({ kind: "mlx", ready: false, preparing: true });
    try {
      const runtime = await prepareParakeetRuntime();
      setParakeetRuntime(runtime);
      if (!runtime.ready) {
        setError(t("models.runtimeNeedsSetup"));
      }
      return runtime.ready;
    } catch (reason) {
      setParakeetRuntime({ kind: "mlx", ready: false, preparing: false });
      setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    }
  }, [parakeetRuntime?.preparing, runtimeNeedsSetup, t]);

  const useSrtAsPrimary = () => {
    setOutputFormat("srt");
    setSelectedOutputFormats((current) => [...new Set(["srt", ...current])]);
  };

  const submitTasks = async () => {
    const voiceEngine = ownVoice?.engine;
    const requests = selectedPaths.map((mediaPath, index) => {
      const resolvedOutputName = outputName.trim()
        ? outputName.trim().split("{index}").join(String(index + 1).padStart(2, "0"))
        : undefined;
      const pipelineEnabled = reviewRequired || enableDubbing || enableCompose || dubbingReview;
      return {
        task_type: taskType,
        media_path: mediaPath,
        provided_subtitle_path: taskType === "translate-only"
          ? undefined
          : subtitlePairing.pairedByMedia.get(mediaPath),
        engine_id: engineId,
        model_id: modelId,
        source_language: sourceLanguage,
        target_language: taskType === "generate-only" ? undefined : targetLanguage,
        translation_content_mode:
          taskType === "generate-only" ? undefined : translationContentMode,
        output_format: outputFormat,
        output_formats: [...new Set([outputFormat, ...selectedOutputFormats])],
        output_name: resolvedOutputName,
        strip_chinese_punctuation: stripChinesePunctuation,
        review_required: pipelineEnabled ? false : reviewRequired,
        max_subtitle_chars: maxSubtitleChars,
        pipeline: pipelineEnabled ? {
          enable_dubbing: enableDubbing,
          enable_compose: enableCompose,
          subtitle_review: reviewRequired,
          dubbing_review: enableDubbing && dubbingReview,
          dubbing: enableDubbing ? {
            engine: voiceEngine?.kind ?? (dubbingEngine === "cloud" ? "cloud" : "local"),
            model_or_provider_id: voiceEngine ? (voiceEngine.kind === "local" ? voiceEngine.model_id : voiceEngine.provider_id) : dubbingTargetId,
            voice: dubbingVoice,
            reference_audio_path: ownVoice?.referenceAudio || undefined,
            reference_text: ownVoice?.referenceText || undefined,
            global_speed: dubbingSpeed,
            local_concurrency: localTts && !canSpeakTogether(localTts) ? 1 : dubbingConcurrency,
            by_speaker: bySpeaker,
            people: knownPeople,
          } : undefined,
          compose: enableCompose ? {
            soft_subtitle: composeSoftSubtitle,
            audio_mode: enableDubbing ? composeAudioMode : "keep" as const,
            encoder_mode: composeEncoderMode,
            style: composeSoftSubtitle ? undefined : composeStyle,
          } : undefined,
        } : undefined,
      };
    });
    await createTasks(requests);
    surgeLight();
    navigate("/tasks");
  };

  const handleUpdate = async () => {
    if (!updateInfo) return;
    setUpdateError("");
    if (!updateInfo.install_supported) {
      try {
        await openUrl(updateInfo.url);
      } catch (openError) {
        setUpdateError(openError instanceof Error ? openError.message : String(openError));
      }
      return;
    }

    setUpdateProgress({ phase: "downloading", downloaded_bytes: 0, total_bytes: null });
    try {
      await downloadAndInstallUpdate(updateInfo.latest_version, setUpdateProgress);
    } catch (installError) {
      setUpdateProgress(null);
      setUpdateError(installError instanceof Error ? installError.message : String(installError));
    }
  };

  const recipeLocalTts = readyTtsModels[0]
    ?? ttsModels.find((model) => !model.clone_only);
  const recipeCloudTts = ttsProviders.find((provider) => provider.text_upload_consent)
    ?? ttsProviders[0];
  const recipeDubbingEngine: "local" | "cloud" = recipeLocalTts ? "local" : "cloud";
  const recipeDubbingTarget = recipeLocalTts?.id ?? recipeCloudTts?.id ?? "tts-not-configured";
  const recipeDubbingVoice = recipeLocalTts ? "" : recipeCloudTts?.voice ?? "";

  const builtInRecipes: BuiltInRecipe[] = [
    {
      id: "video-dub-final",
      name: t("home.recipeDubVideoName"),
      description: t("home.recipeDubVideoDesc"),
      snapshot: {
        task_type: "generate-and-translate",
        engine_id: "whisper-cpp",
        model_id: "whisper-large-v3-turbo",
        source_language: "auto",
        target_language: "zh",
        translation_content_mode: "target-only",
        output_format: "srt",
        output_formats: ["srt"],
        output_name: "",
        strip_chinese_punctuation: false,
        review_required: true,
        max_subtitle_chars: 0,
        pipeline: {
          enable_dubbing: true,
          enable_compose: true,
          subtitle_review: true,
          dubbing_review: false,
          dubbing_engine: recipeDubbingEngine,
          dubbing_model_or_provider_id: recipeDubbingTarget,
          dubbing_voice: recipeDubbingVoice,
          dubbing_speed: 1,
          local_concurrency: 1,
          compose_soft_subtitle: false,
          compose_audio_mode: "replace",
          compose_encoder_mode: "auto",
          compose_style: { ...DEFAULT_SUBTITLE_STYLE },
        },
      },
    },
    {
      id: "offline-fast",
      name: t("home.recipeOfflineName"),
      description: t("home.recipeOfflineDesc"),
      snapshot: {
        task_type: "generate-only",
        engine_id: "whisper-cpp",
        model_id: "whisper-large-v3-turbo",
        source_language: "auto",
        target_language: "zh",
        translation_content_mode: "target-only",
        output_format: "srt",
        output_formats: ["srt"],
        output_name: "",
        strip_chinese_punctuation: false,
        review_required: false,
        max_subtitle_chars: 0,
      },
    },
    {
      id: "bilingual-review",
      name: t("home.recipeBilingualName"),
      description: t("home.recipeBilingualDesc"),
      snapshot: {
        task_type: "generate-and-translate",
        engine_id: "whisper-cpp",
        model_id: "whisper-large-v3-turbo",
        source_language: "auto",
        target_language: "zh",
        translation_content_mode: "source-and-target",
        output_format: "srt",
        output_formats: ["srt"],
        output_name: "",
        strip_chinese_punctuation: false,
        review_required: true,
        max_subtitle_chars: 0,
      },
    },
    {
      id: "translate-review",
      name: t("home.recipeTranslateName"),
      description: t("home.recipeTranslateDesc"),
      snapshot: {
        task_type: "translate-only",
        engine_id: "subtitle-translation",
        model_id: "srt-input",
        source_language: "auto",
        target_language: "zh",
        translation_content_mode: "target-only",
        output_format: "srt",
        output_formats: ["srt"],
        output_name: "",
        strip_chinese_punctuation: false,
        review_required: true,
        max_subtitle_chars: 0,
      },
    },
  ];

  const currentRecipeSnapshot = (): TaskRecipeSnapshot => ({
    task_type: taskType,
    engine_id: engineId,
    model_id: modelId,
    source_language: sourceLanguage,
    target_language: targetLanguage,
    translation_content_mode: translationContentMode,
    output_format: outputFormat,
    output_formats: selectedOutputFormats,
    output_name: outputName,
    strip_chinese_punctuation: stripChinesePunctuation,
    review_required: reviewRequired,
    max_subtitle_chars: maxSubtitleChars,
    pipeline: (reviewRequired || enableDubbing || enableCompose || dubbingReview) ? {
      enable_dubbing: enableDubbing,
      enable_compose: enableCompose,
      subtitle_review: reviewRequired,
      dubbing_review: enableDubbing && dubbingReview,
      dubbing_engine: dubbingEngine,
      dubbing_model_or_provider_id: dubbingTargetId,
      dubbing_voice: ownVoice ? "" : dubbingVoice,
      dubbing_speed: dubbingSpeed,
      local_concurrency: dubbingConcurrency,
      dubbing_by_speaker: bySpeaker,
      dubbing_people: knownPeople,
      compose_soft_subtitle: composeSoftSubtitle,
      compose_audio_mode: enableDubbing ? composeAudioMode : "keep",
      compose_encoder_mode: composeEncoderMode,
      compose_style: enableCompose && !composeSoftSubtitle ? composeStyle : undefined,
    } : undefined,
  });

  const applyRecipe = (snapshot: TaskRecipeSnapshot, name: string) => {
    const nextTaskType = ["generate-only", "generate-and-translate", "translate-only"].includes(
      snapshot.task_type,
    ) ? snapshot.task_type : "generate-and-translate";
    // A recipe changes processing parameters, not the imported source. Keep
    // the current selection and let the input guard explain any type mismatch.
    handleTaskTypeChange(nextTaskType);

    let usedFallback = false;
    if (nextTaskType !== "translate-only") {
      const isUsable = (model: AsrModelInfo) =>
        model.engine_id === "custom-command" || model.status === "downloaded";
      const exactModel = models.find(
        (model) => model.engine_id === snapshot.engine_id
          && model.id === snapshot.model_id
          && isUsable(model),
      );
      const fallbackModel = exactModel
        ?? models.find((model) => model.engine_id === snapshot.engine_id && isUsable(model))
        ?? models.find(isUsable)
        ?? models.find(
          (model) => model.engine_id === snapshot.engine_id && model.id === snapshot.model_id,
        )
        ?? models[0];
      if (fallbackModel) {
        setEngineId(fallbackModel.engine_id);
        setModelId(fallbackModel.id);
        usedFallback = !exactModel;
        const supportedLanguages = sourceLanguagesForEngine(fallbackModel.engine_id);
        setSourceLanguage(
          supportedLanguages.some(({ value }) => value === snapshot.source_language)
            ? snapshot.source_language
            : "auto",
        );
      }
    } else {
      setSourceLanguage(
        sourceLanguageOptions.some(({ value }) => value === snapshot.source_language)
          ? snapshot.source_language
          : "auto",
      );
    }

    setTargetLanguage(
      targetLanguageOptions.some(({ value }) => value === snapshot.target_language)
        ? snapshot.target_language
        : "zh",
    );
    setTranslationContentMode(snapshot.translation_content_mode);
    const normalizedRecipeFormat = outputFormats.some(({ value }) => value === snapshot.output_format)
      ? defaultOutputFormatForTranslation(snapshot.translation_content_mode, snapshot.output_format)
      : "srt";
    setOutputFormat(normalizedRecipeFormat);
    setSelectedOutputFormats(
      snapshot.output_formats?.length
        ? [...new Set([normalizedRecipeFormat, ...snapshot.output_formats])]
        : [normalizedRecipeFormat],
    );
    setOutputName(snapshot.output_name);
    setStripChinesePunctuation(snapshot.strip_chinese_punctuation);
    const recipePipeline = snapshot.pipeline;
    const recipeAllowsCompose = nextTaskType !== "translate-only";
    setEnableDubbing(Boolean(recipePipeline?.enable_dubbing));
    setEnableCompose(recipeAllowsCompose && Boolean(recipePipeline?.enable_compose));
    setDubbingReview(Boolean(recipePipeline?.enable_dubbing && recipePipeline.dubbing_review));
    setReviewRequired(recipePipeline?.subtitle_review ?? snapshot.review_required);
    if (recipePipeline) {
      const exactLocal = ttsModels.find(
        (model) => model.id === recipePipeline.dubbing_model_or_provider_id
          && model.status === "ready"
          && !model.clone_only,
      );
      const exactCloud = ttsProviders.find(
        (provider) => provider.id === recipePipeline.dubbing_model_or_provider_id
          && provider.text_upload_consent,
      );
      const exactOwn = recipePipeline.dubbing_engine === "voice"
        && voiceProfiles.find((profile) => profile.id === recipePipeline.dubbing_model_or_provider_id);
      const fallbackLocal = readyTtsModels[0];
      const fallbackCloud = ttsProviders.find((provider) => provider.text_upload_consent);
      if (recipePipeline.enable_dubbing) {
        const language = nextTaskType === "generate-only" ? snapshot.source_language : snapshot.target_language;
        if (exactOwn) {
          setDubbingEngine("voice");
          setDubbingTargetId(exactOwn.id);
          setPickedVoice(AUTO_VOICE);
        } else if (recipePipeline.dubbing_engine !== "cloud" && (exactLocal || fallbackLocal)) {
          const selected = exactLocal ?? fallbackLocal!;
          setDubbingEngine("local");
          setDubbingTargetId(selected.id);
          setPickedVoice(exactLocal ? { id: recipePipeline.dubbing_voice, language } : AUTO_VOICE);
          usedFallback ||= !exactLocal;
        } else if (exactCloud || fallbackCloud) {
          const selected = exactCloud ?? fallbackCloud!;
          setDubbingEngine("cloud");
          setDubbingTargetId(selected.id);
          setPickedVoice({ id: exactCloud ? recipePipeline.dubbing_voice : selected.voice, language });
          usedFallback ||= !exactCloud || recipePipeline.dubbing_engine !== "cloud";
        } else {
          setDubbingEngine(recipePipeline.dubbing_engine);
          setDubbingTargetId(recipePipeline.dubbing_model_or_provider_id);
          setPickedVoice({ id: recipePipeline.dubbing_voice, language });
        }
      }
      setDubbingSpeed(recipePipeline.dubbing_speed);
      setDubbingConcurrency(recipePipeline.local_concurrency ?? 1);
      setDubbingBySpeaker(recipePipeline.dubbing_by_speaker ?? false);
      setDubbingPeople(recipePipeline.dubbing_people ?? 0);
      setComposeSoftSubtitle(recipePipeline.compose_soft_subtitle);
      if (recipePipeline.compose_audio_mode !== "keep") {
        setComposeAudioMode(recipePipeline.compose_audio_mode);
      }
      setComposeEncoderMode(recipePipeline.compose_encoder_mode);
      setComposeStyle(recipePipeline.compose_style ?? { ...DEFAULT_SUBTITLE_STYLE });
    }
    const recipeSubtitleChars = snapshot.max_subtitle_chars ?? 0;
    setMaxSubtitleChars(recipeSubtitleChars);
    if (recipeSubtitleChars > 0) {
      setCustomSubtitleChars(recipeSubtitleChars);
      setCustomSubtitleDraft(String(recipeSubtitleChars));
    }
    setError("");
    setRecipeNotice(
      usedFallback
        ? t("home.recipeModelFallback", { name })
        : t("home.recipeApplied", { name }),
    );
  };

  const openRecipeDialog = (
    mode: "create" | "rename" | "delete",
    recipe?: TaskRecipe,
  ) => {
    setRecipeName(recipe?.name ?? "");
    setRecipeDialog({ mode, recipe });
    setRecipeError("");
  };

  const handleRecipeDialogConfirm = async () => {
    if (!recipeDialog) return;
    setRecipeBusy(true);
    setRecipeError("");
    try {
      if (recipeDialog.mode === "delete" && recipeDialog.recipe) {
        await deleteTaskRecipe(recipeDialog.recipe.id);
        setRecipes((current) => current.filter((recipe) => recipe.id !== recipeDialog.recipe?.id));
        setRecipeNotice(t("home.recipeDeleted"));
      } else {
        const saved = await saveTaskRecipe({
          id: recipeDialog.recipe?.id,
          name: recipeName,
          snapshot: recipeDialog.recipe?.snapshot ?? currentRecipeSnapshot(),
        });
        setRecipes((current) => [
          saved,
          ...current.filter((recipe) => recipe.id !== saved.id),
        ]);
        setRecipeNotice(
          recipeDialog.mode === "rename"
            ? t("home.recipeRenamed")
            : t("home.recipeSaved"),
        );
      }
      setRecipeDialog(null);
    } catch (reason) {
      setRecipeError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setRecipeBusy(false);
    }
  };

  const translating = taskType !== "generate-only";
  useEffect(() => {
    setRecipeLight({
      source: selectedPath ? 0.9 : 0.4,
      subtitle: 1,
      translate: translating ? 1 : 0.06,
      dub: enableDubbing ? 1 : 0.06,
      compose: enableCompose ? 1 : 0.06,
    });
  }, [enableCompose, enableDubbing, selectedPath, translating]);
  const subtitleInput = taskType === "translate-only";
  const sourceHasPicture = !selectedPath || (selectedInputKind === "media" && selectedSourcesAreVideo);
  const monitorKind = (selectedInputKind ?? sourceInputKindForTaskType(taskType)) === "subtitle"
    ? "subtitle" as const
    : (selectedPath && !videoExtensions.includes(fileExtensionFromPath(selectedPath)) ? "audio" as const : "video" as const);
  const languageLabel = (value: string) => {
    const option = sourceLanguageOptions.find((item) => item.value === value);
    return option ? t(option.labelKey) : value;
  };

  /** 配音卡在哪：怎么说、去哪里解决 */
  const dubbingGap = (): { short: TranslationKey; detail: TranslationKey; label: TranslationKey; to: string } => {
    // 一个声音都没得选时，看用户自己的克隆模型走到哪一步：先允许使用，再建一个音色
    const clone = cloneGap(ttsModels);
    const problem = ownVoice?.problem ?? (dubbingTargetId || clone === "voices.cloneModelMissing" ? null : clone ?? "home.needsOwnVoice");
    switch (problem) {
      case "voices.cloneWaiting":
        return { short: "models.sideWaiting", detail: problem, label: "voices.goAllow", to: "/models?show=tts" };
      case "home.needsOwnVoice":
        return { short: "home.blockNoVoice", detail: problem, label: "voices.newVoice", to: "/voices?show=new" };
      case null:
      case "dubbing.cloneEngineUnavailable":
        return { short: "home.blockTts", detail: problem ?? "home.pipelineNeedsTts", label: "home.downloadModel", to: "/models?show=tts" };
      // 其余是音色自己的问题：找不到、没训练好
      default:
        return { short: "home.blockVoice", detail: problem, label: "dubbing.goFix", to: "/voices" };
    }
  };
  const dubbingBlock = dubbingReady ? null : dubbingGap();
  /** 挡住开工的那一件事：在哪条轨道、怎么说、怎么修。一次只说一件。 */
  const modelChecking = taskNeedsAsr && engineId === "parakeet-mlx" && activeModel?.status === "downloaded" && !parakeetRuntime;
  const blocker: { panel: Panel; short: string; detail: string; fix?: { label: string; run: () => void } } | null =
    bootstrapState !== "ready"
      ? null
      : inputTypeMismatch
        ? {
            panel: "source",
            short: t("home.blockType"),
            detail: inputTypeMismatchHint,
            fix: {
              label: t(selectedInputKind === "media" ? "home.switchToMediaWorkflow" : "home.switchToSubtitleWorkflow"),
              run: () => handleTaskTypeChange(selectedInputKind === "media" ? "generate-and-translate" : "translate-only"),
            },
          }
        : !modelReady && !modelChecking
          ? {
              panel: "subtitle",
              short: runtimeNeedsSetup
                ? t(parakeetRuntime?.preparing ? "home.blockPreparing" : "home.blockRuntime")
                : t(engineId === "cloud-asr" ? "home.blockCloudAsr" : "home.blockModel"),
              detail: runtimeNeedsSetup
                ? t(parakeetRuntime?.preparing ? "models.runtimePreparing" : "models.runtimeNeedsSetup")
                : t(engineId === "cloud-asr" ? "home.prereqCloudAsr" : "home.prereqModel"),
              fix: runtimeNeedsSetup
                ? (parakeetRuntime?.preparing ? undefined : { label: t("home.prepareRuntime"), run: () => void ensureParakeetRuntime() })
                : engineId === "cloud-asr"
                  ? { label: t("home.setUpCloudAsr"), run: () => navigate("/models?show=cloud-asr") }
                  : { label: t("home.downloadModel"), run: () => navigate("/models") },
            }
          : !composeSourceReady || !downstreamInputReady
            ? {
                panel: "compose",
                short: t("home.blockVideo"),
                detail: pipelinePrerequisiteHint,
                fix: { label: t("home.turnOffCompose"), run: () => setEnableCompose(false) },
              }
            : dubbingBlock
              ? {
                  panel: "dub",
                  short: t(dubbingBlock.short),
                  detail: t(dubbingBlock.detail),
                  fix: { label: t(dubbingBlock.label), run: () => navigate(dubbingBlock.to) },
                }
              : !timedSubtitleReady
                ? {
                    panel: "subtitle",
                    short: t("home.blockTimed"),
                    detail: pipelinePrerequisiteHint,
                    fix: { label: t("home.useSrt"), run: useSrtAsPrimary },
                  }
                : null;
  const translationBroken = translating && translationService?.ready === false;
  const serviceName = translationService?.provider ? providerDisplayName(translationService.provider, locale) : "";
  const blockedOn = (target: Panel) => (blocker?.panel === target ? blocker.short : undefined);

  const selectPanel = (next: Panel) => {
    setPanel(next);
    // 窄窗口里检查器排在轨道下面，点了要能看到
    if (window.matchMedia("(max-width: 1023px)").matches) {
      requestAnimationFrame(() => inspectorRef.current?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "start",
      }));
    }
  };

  const handleCreate = async () => {
    if (creating || bootstrapState !== "ready") return;
    if (!selectedPath) {
      void handleSelectMedia();
      return;
    }
    if (blocker && !runtimeOnlyBlock) {
      selectPanel(blocker.panel);
      requestAnimationFrame(() => document.getElementById("task-prerequisite-hint")?.focus());
      return;
    }
    if (modelChecking) {
      setError(t("models.runtimeChecking"));
      return;
    }
    setCreating(true);
    setError("");
    try {
      if (!canStartTask && !(await ensureParakeetRuntime())) {
        selectPanel("subtitle");
        return;
      }
      await submitTasks();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const createRef = useRef(handleCreate);
  createRef.current = handleCreate;
  useEffect(() => {
    if (!active) return;
    const startOnShortcut = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      void createRef.current();
    };
    window.addEventListener("keydown", startOnShortcut);
    return () => window.removeEventListener("keydown", startOnShortcut);
  }, [active]);

  const formatSummary = [outputFormat, ...selectedOutputFormats.filter((format) => format !== outputFormat)]
    .map((format) => format.toUpperCase())
    .join(" + ");
  const modelLabel = activeModel ? modelDisplayName(activeModel, locale) : engineLabel(engineId, t);
  const subtitleSummary = subtitleInput
    ? `${t("home.useImportedSubtitle")} · ${formatSummary}`
    : allSelectedMediaPaired
      ? `${t("home.usePairedSubtitle")} · ${formatSummary}`
      : [
          modelLabel,
          languageLabel(sourceLanguage),
          ...(pairedSubtitleCount > 0 ? [t("home.partlyPaired", { count: pairedSubtitleCount })] : []),
          formatSummary,
        ].join(" · ");
  const contentLabel = t(
    translationContentMode === "target-only"
      ? "home.subtitleContentTargetOnly"
      : translationContentMode === "target-and-source"
        ? "home.bilingualTargetFirst"
        : "home.bilingualSourceFirst",
  );
  const localVoice = localTts?.voices.find((voice) => voice.id === dubbingVoice);
  const voiceLabel = ownVoice ? "" : localVoice ? voiceDisplayName(localVoice, locale) : dubbingVoice;
  const dubSummary = [
    (ownVoice ? ownVoice.profile?.name : dubbingEngine === "local" ? selectedTtsModel && modelDisplayName(selectedTtsModel, locale) : selectedTtsProvider?.name) ?? t("home.dubbingNoEngine"),
    voiceLabel,
    bySpeaker && (knownPeople ? t("home.dubbingBySpeakerCount", { count: knownPeople }) : t("home.dubbingBySpeakerShort")),
    `${dubbingSpeed}×`,
  ].filter(Boolean).join(" · ");
  const styleLabel = matchingBuiltInStyle ? t(matchingBuiltInStyle.nameKey) : matchingUserStyle?.name ?? t("home.composeEmbeddedStyle");
  const composeSummary = [
    composeSoftSubtitle ? t("home.softTrack") : `${t("home.burnIn")} · ${styleLabel}`,
    ...(enableDubbing ? [t(({ replace: "home.composeReplaceAudio", mix: "home.composeMixAudio", "add-track": "home.composeAddTrack" } as const)[composeAudioMode])] : []),
  ].join(" · ");

  const proofreadGate: TrackGate = {
    label: t("home.gateProofread"),
    hint: t("home.gateProofreadHint"),
    active: reviewRequired,
    onToggle: () => setReviewRequired((value) => !value),
  };
  const toggleDubbing = (on: boolean) => {
    setEnableDubbing(on);
    if (!on) setDubbingReview(false);
    setError("");
  };

  const metadataParts = mediaMetadata && selectedPaths.length === 1
    ? [
        mediaMetadata.duration_string.replace(/\.\d+$/, ""),
        mediaMetadata.width > 0 ? `${mediaMetadata.width}×${mediaMetadata.height}` : "",
        mediaMetadata.fps > 0 ? `${Number(mediaMetadata.fps.toFixed(2))} fps` : "",
        mediaMetadata.codec !== "unknown" ? mediaMetadata.codec.toUpperCase() : "",
        mediaMetadata.audio_codec ? mediaMetadata.audio_codec.toUpperCase() : "",
      ].filter(Boolean)
    : [];

  const panelInfo = PANELS[panel];
  const PanelIcon = STAGE_ICONS[panelInfo.icon];

  const engineNotice = engineId === "parakeet-mlx"
    ? t("home.parakeetNotice")
    : ["paraformer", "qwen3-asr", "firered-asr"].includes(engineId)
      ? t("home.sherpaNativeNotice")
      : engineId === "cloud-asr"
        ? t("home.cloudAsrNotice")
        : "";

  const inspectors: Record<Panel, ReactNode> = {
    source: !selectedPath ? (
      <section className="inspector-section">
        <Field label={t("home.sourceKind")}>
          <Segmented
            label={t("home.sourceKind")}
            value={subtitleInput ? "subtitle" : "media"}
            onChange={(kind) => handleTaskTypeChange(kind === "subtitle" ? "translate-only" : "generate-and-translate")}
            options={[
              { value: "media", label: t("home.mediaFile") },
              { value: "subtitle", label: t("home.subFile") },
            ]}
            className="w-full"
          />
        </Field>
        <p className="field-hint">{t("home.sourcePanelEmpty")}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={handleSelectMedia}>{t("home.selectFile")}</Button>
          <Button type="button" size="sm" onClick={handleSelectFolder}>{t("home.selectFolder")}</Button>
        </div>
      </section>
    ) : (
      <>
        <section className="inspector-section">
          <div className="flex items-center justify-between gap-2">
            <h3 className="section-title">{t("home.sectionFiles")}{selectedPaths.length > 1 && ` · ${selectedPaths.length}`}</h3>
            <button type="button" className="text-link text-[13px]" onClick={() => void handleAppendSources()}>{t("home.addMoreFiles")}</button>
          </div>
          <ul className="-mx-2 max-h-64 overflow-y-auto">
            {selectedPaths.slice(0, 100).map((path) => (
              <li key={path} className="group/file flex min-h-8 items-center gap-2 rounded-md px-2 text-[13px] hover:bg-surface-raised">
                <span className="min-w-0 flex-1 truncate" title={path}>{fileNameFromPath(path)}</span>
                <button
                  type="button"
                  onClick={() => removeSelectedPath(path)}
                  aria-label={t("home.removeFile", { file: fileNameFromPath(path) })}
                  title={t("home.removeFile", { file: fileNameFromPath(path) })}
                  className="grid h-6 w-6 flex-none place-items-center rounded text-text-tertiary hover:text-text-primary"
                >
                  <X size={14} />
                </button>
              </li>
            ))}
          </ul>
          {selectedPaths.length > 100 && <p className="field-hint">{t("home.moreFiles", { count: selectedPaths.length - 100 })}</p>}
          {taskNeedsAsr && mediaMetadata?.audio_sample_rate && mediaMetadata.audio_sample_rate !== 16000 && (
            <p className="field-hint">{t("home.resampleHint", { rate: mediaMetadata.audio_sample_rate })}</p>
          )}
        </section>

        {selectedInputKind === "media" && (embeddedSubtitleLoading || embeddedSubtitles.length > 0 || embeddedSubtitleError) && (
          <section className="inspector-section" aria-labelledby="embedded-subtitle-title">
            <div>
              <h3 id="embedded-subtitle-title" className="section-title">{t("home.embeddedSubtitleTitle")}</h3>
              <p className="field-hint mt-0.5">{embeddedSubtitleLoading ? t("home.embeddedSubtitleDetecting") : t("home.embeddedSubtitleHint")}</p>
            </div>
            {embeddedSubtitleError && <Notice tone="danger">{embeddedSubtitleError}</Notice>}
            {embeddedSubtitles.map((stream) => (
              <div key={stream.sub_index} className="flex items-center justify-between gap-2 text-[13px]">
                <span className="min-w-0 truncate">{stream.language || t("home.embeddedSubtitleUnknownLanguage")} · {stream.codec}</span>
                <Button type="button" size="sm" onClick={() => void handleExtractEmbeddedSubtitle(stream)}>{t("home.embeddedSubtitleExtract")}</Button>
              </div>
            ))}
          </section>
        )}

        {selectedInputKind === "media" && (
          <section className="inspector-section" aria-labelledby="subtitle-pairing-title" data-testid="subtitle-pairing">
            <div>
              <h3 id="subtitle-pairing-title" className="section-title">{t("home.pairingTitle")}</h3>
              <p className="field-hint mt-0.5">
                {pairedSubtitlePaths.length > 0
                  ? t("home.pairingSummary", { paired: pairedSubtitleCount, asr: asrFallbackCount })
                  : t("home.pairingHint")}
              </p>
            </div>
            {pairedSubtitlePaths.length > 0 && visiblePairingMedia.map((mediaPath) => {
              const hasManualChoice = Object.prototype.hasOwnProperty.call(manualSubtitlePairs, mediaPath);
              const manualPath = manualSubtitlePairs[mediaPath];
              const effectiveSubtitle = subtitlePairing.pairedByMedia.get(mediaPath);
              const subtitleOptions = manualPath && !visiblePairingSubtitles.includes(manualPath)
                ? [manualPath, ...visiblePairingSubtitles]
                : visiblePairingSubtitles;
              return (
                <Field
                  key={mediaPath}
                  label={<span className="block max-w-[17rem] truncate" title={mediaPath}>{fileNameFromPath(mediaPath)}</span>}
                  hint={effectiveSubtitle ? fileNameFromPath(effectiveSubtitle) : t("home.pairWillUseAsr")}
                >
                  <Select
                    value={hasManualChoice ? (manualPath || "__asr__") : "__auto__"}
                    onChange={(event) => handlePairChoice(mediaPath, event.target.value)}
                    aria-label={t("home.pairSelectFor", { file: fileNameFromPath(mediaPath) })}
                  >
                    <option value="__auto__">{t("home.pairAuto")}</option>
                    <option value="__asr__">{t("home.pairUseAsr")}</option>
                    {subtitleOptions.map((subtitlePath) => (
                      <option key={subtitlePath} value={subtitlePath}>{fileNameFromPath(subtitlePath)}</option>
                    ))}
                  </Select>
                </Field>
              );
            })}
            {pairedSubtitlePaths.length > 0 && (selectedPaths.length > visiblePairingMedia.length || pairedSubtitlePaths.length > visiblePairingSubtitles.length) && (
              <p className="field-hint">
                {t("home.pairingMore", {
                  media: Math.max(0, selectedPaths.length - visiblePairingMedia.length),
                  subtitles: Math.max(0, pairedSubtitlePaths.length - visiblePairingSubtitles.length),
                })}
              </p>
            )}
            {subtitlePairing.unpairedSubtitles.length > 0 && (
              <div>
                <p className="field-label">{t("home.pairUnused", { count: subtitlePairing.unpairedSubtitles.length })}</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {subtitlePairing.unpairedSubtitles.slice(0, 12).map((subtitlePath) => (
                    <button
                      key={subtitlePath}
                      type="button"
                      onClick={() => removePairedSubtitle(subtitlePath)}
                      title={`${t("home.removePairedSubtitle")}: ${subtitlePath}`}
                      className="tag max-w-full hover:text-danger"
                    >
                      <span className="truncate">{fileNameFromPath(subtitlePath)}</span>
                      <X size={12} className="flex-none" />
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={handleSelectPairedSubtitles}>
                <Link2 size={14} />
                {t(pairedSubtitlePaths.length > 0 ? "home.addPairedSubtitles" : "home.pairSubtitles")}
              </Button>
              {pairedSubtitlePaths.length > 0 && (
                <Button type="button" size="sm" variant="ghost" onClick={clearSubtitlePairing}>{t("home.clearPairing")}</Button>
              )}
            </div>
          </section>
        )}
      </>
    ),

    subtitle: (
      <>
        <section id="task-recognition-core" className="inspector-section">
          <h3 className="section-title">{t("home.sectionRecognition")}</h3>
          {taskNeedsAsr ? (
            <>
              <Field label={t("home.asrEngine")} htmlFor="task-asr-engine">
                <Select
                  id="task-asr-engine"
                  value={engineId}
                  onChange={(event) => chooseEngine(event.target.value)}
                >
                  {engines.map((engine) => <option key={engine} value={engine}>{engineLabel(engine, t)}</option>)}
                </Select>
              </Field>
              <Field
                label={t("home.asrModel")}
                htmlFor="task-asr-model"
                action={<button type="button" className="text-link text-xs" onClick={() => navigate(engineId === "cloud-asr" ? "/models?show=cloud-asr" : "/models")}>{t("home.openModelManage")}</button>}
              >
                <Select id="task-asr-model" value={modelId} onChange={(event) => setModelId(event.target.value)}>
                  {engineModels.map((model) => (
                    <option key={model.id} value={model.id}>
                      {modelDisplayName(model, locale)}{model.status === "downloaded" || engineId === "custom-command" ? "" : ` · ${t("home.modelNotDownloaded")}`}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          ) : (
            <p className="field-hint">{allSelectedMediaPaired ? t("home.corePairedNotRequired") : t("home.transOnlyInfo")}</p>
          )}
          <Field label={t("home.sourceLang")} htmlFor="task-source-language">
            <Select id="task-source-language" value={sourceLanguage} onChange={(event) => setSourceLanguage(event.target.value)}>
              {availableSourceLanguages.map(({ value, labelKey }) => <option key={value} value={value}>{t(labelKey)}</option>)}
            </Select>
          </Field>
          {taskNeedsAsr && engineNotice && <p className="field-hint">{engineNotice}</p>}
        </section>

        <section className="inspector-section">
          <Field label={t("home.subtitleBreakLabel")} hint={t("home.subtitleBreakHint")}>
            <Segmented
              label={t("home.subtitleBreakLabel")}
              value={maxSubtitleChars === 0 ? "smart" : maxSubtitleChars === -1 ? "unlimited" : "custom"}
              onChange={(mode) => setMaxSubtitleChars(mode === "smart" ? 0 : mode === "unlimited" ? -1 : customSubtitleChars)}
              options={[
                { value: "smart", label: t("home.subtitleBreakSmart"), testId: "subtitle-break-smart" },
                { value: "unlimited", label: t("home.subtitleBreakUnlimited"), testId: "subtitle-break-unlimited" },
                { value: "custom", label: t("home.subtitleBreakCustom"), testId: "subtitle-break-custom" },
              ]}
              className="w-full"
            />
          </Field>
          {maxSubtitleChars > 0 && (
            <div className="flex items-center gap-2">
              <label htmlFor="task-max-subtitle-chars" className="field-label">{t("home.subtitleBreakCustomValue")}</label>
              <Input
                id="task-max-subtitle-chars"
                type="number"
                min={8}
                max={120}
                value={customSubtitleDraft}
                onChange={(event) => {
                  const rawValue = event.target.value;
                  if (!/^\d{0,3}$/.test(rawValue)) return;
                  setCustomSubtitleDraft(rawValue);
                  const parsed = Number(rawValue);
                  if (Number.isInteger(parsed) && parsed >= 8 && parsed <= 120) {
                    setCustomSubtitleChars(parsed);
                    setMaxSubtitleChars(parsed);
                  }
                }}
                onBlur={() => {
                  const parsed = Number(customSubtitleDraft);
                  const nextValue = Number.isFinite(parsed)
                    ? Math.min(120, Math.max(8, Math.trunc(parsed)))
                    : customSubtitleChars;
                  setCustomSubtitleDraft(String(nextValue));
                  setCustomSubtitleChars(nextValue);
                  setMaxSubtitleChars(nextValue);
                }}
                className="w-[4.5rem] text-right"
                data-testid="subtitle-break-custom-value"
              />
              <span className="field-hint min-w-0">{t("home.subtitleBreakUnit")}</span>
            </div>
          )}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13px] font-medium">{t("home.stripChinesePunctuation")}</p>
              <p className="field-hint mt-0.5">{t("home.stripChinesePunctuationHint")}</p>
            </div>
            <Switch checked={stripChinesePunctuation} onChange={setStripChinesePunctuation} label={t("home.stripChinesePunctuation")} />
          </div>
        </section>

        <section id="task-output-options" className="inspector-section">
          <h3 className="section-title">{t("home.sectionExport")}</h3>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("home.outputFormats")}>
            {outputFormats.map((format) => {
              const checked = selectedOutputFormats.includes(format.value);
              return (
                <button
                  key={format.value}
                  type="button"
                  aria-pressed={checked}
                  onClick={() => handleOutputFormatsChange(format.value, !checked)}
                  className="chip"
                >
                  {format.label}
                </button>
              );
            })}
          </div>
          {selectedOutputFormats.length > 1 && (
            <Field label={t("home.primaryFormat")} htmlFor="task-output-format" hint={t("home.primaryFormatHint")}>
              <Select id="task-output-format" value={outputFormat} onChange={(event) => setOutputFormat(event.target.value)}>
                {outputFormats.filter((format) => selectedOutputFormats.includes(format.value)).map((format) => <option key={format.value} value={format.value}>{format.label}</option>)}
              </Select>
            </Field>
          )}
          <Field label={t("home.outputName")} htmlFor="task-output-name" hint={t("home.outputNameHint")}>
            <Input
              id="task-output-name"
              value={outputName}
              maxLength={180}
              onChange={(event) => setOutputName(event.target.value)}
              placeholder={t("home.outputNamePlaceholder")}
            />
          </Field>
        </section>
      </>
    ),

    translation: !translating ? (
      <section className="inspector-section">
        <p className="field-hint">{t("home.translationOffHint")}</p>
        <Button type="button" size="sm" className="self-start" onClick={() => handleTaskTypeChange("generate-and-translate")}>{t("home.turnOnTranslation")}</Button>
      </section>
    ) : (
      <>
        <section id="task-translation-options" className="inspector-section" data-testid="translation-setup">
          <Field label={t("home.translationSimpleHint")} htmlFor="task-target-language">
            <Select id="task-target-language" data-testid="task-target-language" value={targetLanguage} onChange={(event) => setTargetLanguage(event.target.value)}>
              {targetLanguageOptions.map(({ value, labelKey }) => <option key={value} value={value}>{t(labelKey)}</option>)}
            </Select>
          </Field>
          <Field label={t("home.subtitleModeSummary")}>
            <Segmented
              testId="translation-content-options"
              label={t("home.subtitleModeSummary")}
              value={bilingualTranslation ? "bilingual" : "target-only"}
              onChange={(mode) => rememberTranslationContentMode(mode === "bilingual" ? "source-and-target" : "target-only")}
              options={[
                { value: "target-only", label: t("home.subtitleContentTargetOnly"), testId: "translation-content-target-only" },
                { value: "bilingual", label: t("home.subtitleContentBilingual"), testId: "translation-content-bilingual" },
              ]}
              className="w-full"
            />
          </Field>
          {bilingualTranslation && (
            <Field label={t("home.subtitleOrder")}>
              <Segmented
                testId="translation-order-options"
                label={t("home.subtitleOrder")}
                value={bilingualOrder}
                onChange={(order) => rememberTranslationContentMode(order === "target-first" ? "target-and-source" : "source-and-target")}
                options={[
                  { value: "source-first", label: t("home.orderSourceFirst"), testId: "translation-content-source-and-target" },
                  { value: "target-first", label: t("home.orderTargetFirst"), testId: "translation-content-target-and-source" },
                ]}
                className="w-full"
              />
            </Field>
          )}
        </section>
        <section className="inspector-section">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="section-title">{t("home.translationService")}</h3>
              <p className="field-hint mt-0.5 truncate">
                {translationService ? serviceName || t("home.serviceNone") : t("home.detecting")}
              </p>
            </div>
            <Button type="button" size="sm" onClick={() => navigate("/translation")}>{t(translationService && !serviceName ? "home.chooseService" : "home.changeService")}</Button>
          </div>
        </section>
      </>
    ),

    dub: !enableDubbing ? (
      <section className="inspector-section">
        <p className="field-hint">{t("home.dubOffHint")}</p>
        <Button type="button" size="sm" className="self-start" onClick={() => toggleDubbing(true)}>{t("home.turnOnDub")}</Button>
      </section>
    ) : (
      <section className="inspector-section">
        <Field label={t("dubbing.source")} htmlFor="pipeline-tts-target">
          <Select
            id="pipeline-tts-target"
            value={dubbingTargetId ? `${dubbingEngine}:${dubbingTargetId}` : ""}
            onChange={(event) => {
              const separator = event.target.value.indexOf(":");
              const kind = event.target.value.slice(0, separator) as typeof dubbingEngine;
              const id = event.target.value.slice(separator + 1);
              setDubbingEngine(kind);
              setDubbingTargetId(id);
              const provider = kind === "cloud" ? ttsProviders.find((item) => item.id === id) : undefined;
              setPickedVoice(provider ? { id: provider.voice, language: "" } : AUTO_VOICE);
            }}
          >
            {!dubbingTargetId && <option value="">{t("home.dubbingNoEngine")}</option>}
            {voiceProfiles.length > 0 && (
              <optgroup label={t("nav.voices")}>
                {voiceProfiles.map((profile) => {
                  const service = ttsProviders.find((provider) => provider.id === profile.provider_id);
                  return (
                    <option key={profile.id} value={`voice:${profile.id}`}>
                      {[profile.name, service?.name, service && !service.text_upload_consent && t("home.dubbingNeedsConsent")].filter(Boolean).join(" · ")}
                    </option>
                  );
                })}
              </optgroup>
            )}
            <optgroup label={t("home.dubbingLocalModels")}>
              {readyTtsModels.map((model) => <option key={model.id} value={`local:${model.id}`}>{modelDisplayName(model, locale)}</option>)}
            </optgroup>
            <optgroup label={t("home.dubbingCloudServices")}>
              {ttsProviders.map((provider) => <option key={provider.id} value={`cloud:${provider.id}`}>{provider.name}{provider.text_upload_consent ? "" : ` · ${t("home.dubbingNeedsConsent")}`}</option>)}
            </optgroup>
          </Select>
        </Field>
        <div className={ownVoice || !dubbingTargetId ? undefined : "grid grid-cols-[minmax(0,1fr)_6rem] gap-2.5"}>
          {!ownVoice && dubbingTargetId && (
            <Field label={t("home.dubbingVoice")} htmlFor="pipeline-tts-voice">
              {dubbingEngine === "local" && selectedTtsModel?.voices.length ? (
                <Select id="pipeline-tts-voice" value={dubbingVoice} onChange={(event) => setPickedVoice({ id: event.target.value, language: spokenLanguage })}>
                  <VoiceOptions voices={selectedTtsModel.voices} />
                </Select>
              ) : (
                <Input id="pipeline-tts-voice" value={dubbingVoice} onChange={(event) => setPickedVoice({ id: event.target.value, language: spokenLanguage })} placeholder={t("home.dubbingVoicePlaceholder")} />
              )}
            </Field>
          )}
          <Field label={t("home.dubbingSpeed")} htmlFor="pipeline-tts-speed">
            <Select id="pipeline-tts-speed" value={String(dubbingSpeed)} onChange={(event) => setDubbingSpeed(Number(event.target.value))}>
              {[...new Set([0.85, 1, 1.15, 1.3, dubbingSpeed])].sort((a, b) => a - b).map((speed) => <option key={speed} value={String(speed)}>{speed.toFixed(2)}×</option>)}
            </Select>
          </Field>
        </div>
        {localTts && <LanguageNotice model={localTts} voice={dubbingVoice} language={spokenLanguage} />}
        {canDubBySpeaker && <SpeakerSwitch checked={dubbingBySpeaker} onChange={setDubbingBySpeaker} people={dubbingPeople} onPeople={setDubbingPeople} active={active} />}
        {localTts && canSpeakTogether(localTts) && (
          <Field label={t("dubbing.localConcurrency")} hint={t("dubbing.localConcurrencyHint")}>
            <Segmented
              label={t("dubbing.localConcurrency")}
              value={String(dubbingConcurrency)}
              onChange={(count) => setDubbingConcurrency(Number(count))}
              options={["1", "2", "3"].map((count) => ({ value: count, label: t("dubbing.lines", { count }) }))}
              className="w-full"
            />
          </Field>
        )}
      </section>
    ),

    compose: !enableCompose ? (
      <section className="inspector-section">
        <p className="field-hint">{subtitleInput || !sourceHasPicture ? t("home.composeNoPicture") : t("home.composeOffHint")}</p>
        {!subtitleInput && sourceHasPicture && (
          <Button type="button" size="sm" className="self-start" onClick={() => setEnableCompose(true)}>{t("home.turnOnCompose")}</Button>
        )}
      </section>
    ) : (
      <>
        <section className="inspector-section">
          <Field label={t("home.composeSubtitleMode")}>
            <Segmented
              label={t("home.composeSubtitleMode")}
              value={composeSoftSubtitle ? "soft" : "hard"}
              onChange={(mode) => setComposeSoftSubtitle(mode === "soft")}
              options={[{ value: "hard", label: t("home.burnIn") }, { value: "soft", label: t("home.softTrack") }]}
              className="w-full"
            />
          </Field>
          {composeSoftSubtitle ? (
            <p className="field-hint">{t("home.composeSoftStyleHint")}</p>
          ) : (
            <>
              <Field
                label={t("home.composeStyle")}
                htmlFor="pipeline-subtitle-style"
                action={<button type="button" className="text-link text-xs" onClick={() => navigate("/subtitle-merge")}>{t("home.manageComposeStyles")}</button>}
                hint={matchingBuiltInStyle && t(matchingBuiltInStyle.hintKey)}
              >
                <Select id="pipeline-subtitle-style" data-testid="pipeline-subtitle-style" value={composeStylePresetValue} onChange={(event) => handleComposeStyleChange(event.target.value)}>
                  {!matchingBuiltInStyle && !matchingUserStyle && <option value="snapshot">{t("home.composeEmbeddedStyle")}</option>}
                  <optgroup label={t("home.composeBuiltInStyles")}>
                    {BUILT_IN_SUBTITLE_STYLE_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{t(preset.nameKey)}</option>)}
                  </optgroup>
                  {subtitleStylePresets.length > 0 && (
                    <optgroup label={t("home.composePersonalStyles")}>
                      {subtitleStylePresets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
                    </optgroup>
                  )}
                </Select>
              </Field>
              <Field label={t("home.composePosition")}>
                <Segmented
                  label={t("home.composePosition")}
                  value={composeVerticalPosition}
                  onChange={handleComposeVerticalPositionChange}
                  options={[
                    { value: "top", label: t("home.composePositionTop"), testId: "compose-position-top" },
                    { value: "center", label: t("home.composePositionCenter"), testId: "compose-position-center" },
                    { value: "bottom", label: t("home.composePositionBottom"), testId: "compose-position-bottom" },
                  ]}
                  className="w-full"
                />
              </Field>
            </>
          )}
        </section>
        <section className="inspector-section">
          {enableDubbing ? (
            <Field label={t("home.composeAudioMode")} htmlFor="pipeline-audio-mode">
              <Select id="pipeline-audio-mode" value={composeAudioMode} onChange={(event) => setComposeAudioMode(event.target.value as "replace" | "mix" | "add-track")}>
                <option value="replace">{t("home.composeReplaceAudio")}</option>
                <option value="mix">{t("home.composeMixAudio")}</option>
                <option value="add-track">{t("home.composeAddTrack")}</option>
              </Select>
            </Field>
          ) : (
            <p className="field-hint">{t("home.composeKeepAudio")}</p>
          )}
          <Field label={t("home.composeEncoder")} htmlFor="pipeline-encoder-mode">
            <Select id="pipeline-encoder-mode" value={composeEncoderMode} onChange={(event) => setComposeEncoderMode(event.target.value as "auto" | "cpu" | "hardware")} disabled={composeSoftSubtitle}>
              <option value="auto">{t("home.composeEncoderAuto")}</option>
              <option value="cpu">CPU</option>
              <option value="hardware">{t("home.composeEncoderHardware")}</option>
            </Select>
          </Field>
        </section>
      </>
    ),
  };

  return (
    <div className="workbench">
      <PageToolbar route="/">
        {blocker && selectedPath && (
          <button type="button" className="toolbar-icon-btn px-2 text-warning hover:text-warning max-sm:hidden" onClick={() => selectPanel(blocker.panel)} title={blocker.detail}>
            <CircleAlert size={15} />
            <span className="max-lg:sr-only">{blocker.short}</span>
          </button>
        )}
        <RecipeMenu
          builtIn={builtInRecipes}
          recipes={recipes}
          onApply={applyRecipe}
          onCreate={() => openRecipeDialog("create")}
          onRename={(recipe) => openRecipeDialog("rename", recipe)}
          onDelete={(recipe) => openRecipeDialog("delete", recipe)}
        />
        <Button
          type="button"
          onClick={() => void handleCreate()}
          disabled={creating || !selectedPath || bootstrapState !== "ready"}
          title={blocker?.detail || `${t("home.createTask")} (${MOD_KEY}↩)`}
          variant="primary"
          size="sm"
          data-ready={Boolean(selectedPath) && !blocker}
        >
          <Play size={12} className="fill-current" />
          {creating
            ? t("home.creating")
            : selectedPaths.length > 1
              ? t("home.batchCreateTask", { count: selectedPaths.length })
              : t("home.createTask")}
        </Button>
      </PageToolbar>

      <div className="workbench-main home-main">
        {updateInfo && (
          <Notice
            action={(
              <Button onClick={() => void handleUpdate()} size="sm" disabled={Boolean(updateProgress)}>
                <Download size={14} />
                {updateProgress
                  ? t(`home.updatePhase.${updateProgress.phase}`)
                  : (updateInfo.install_supported ? t("home.installUpdate") : t("home.goDownload"))}
              </Button>
            )}
          >
            <span className="font-semibold text-text-primary">{t("home.newVersionAvailable")}{updateInfo.latest_version}</span>
            {updateInfo.body && <span className="ml-2">{releaseSummary(updateInfo.body, locale, 80)}</span>}
            {updateProgress?.phase === "downloading" && updateProgress.total_bytes && (
              <Progress className="mt-2" label={t("home.updateDownloadProgress")} value={(updateProgress.downloaded_bytes / updateProgress.total_bytes) * 100} />
            )}
            {updateError && <p className="mt-1 text-danger" role="alert">{updateError}</p>}
          </Notice>
        )}
        {(bootstrapState === "error" || ffmpegVersion === "unavailable") && (
          <Notice
            tone="danger"
            action={<Button type="button" size="sm" onClick={() => { void checkFfmpeg(); void loadWorkspace(); }}><RefreshCw size={14} />{t("home.retrySetup")}</Button>}
          >
            {bootstrapState === "error" ? t("home.workspaceNeedsAttention") : t("home.ffmpegMissing")}
          </Notice>
        )}
        {error && (
          <Notice tone="danger" action={<button type="button" className="toolbar-icon-btn -my-1.5" aria-label={t("common.close")} onClick={() => setError("")}><X size={15} /></button>}>
            {error}
          </Notice>
        )}
        {recipeNotice && <Notice tone="success">{recipeNotice}</Notice>}

        <div id="task-source-input" tabIndex={-1} className="sheet home-stage" data-glass="sheet" data-testid="source-asset">
          <Monitor
            path={selectedPath}
            name={selectedPaths.length > 1 ? t("home.batchSelected", { count: selectedPaths.length }) : fileNameFromPath(selectedPath)}
            kind={monitorKind}
            metadata={mediaMetadata}
            active={active}
            dragActive={dragActive}
            style={enableCompose && !composeSoftSubtitle ? composeStyle : undefined}
            lines={sampleSubtitleLines({ sourceLanguage, targetLanguage, translate: translating, mode: translationContentMode })}
          >
            <div
              className="flex h-full cursor-pointer flex-col items-center justify-center px-6 pb-[12%] text-center"
              onClick={(event) => {
                if (!(event.target as HTMLElement).closest("button")) void handleSelectMedia();
              }}
            >
              <p className="text-[17px] font-semibold">{t("home.dropTitle")}</p>
              <p className="mt-1 text-[13px] text-text-secondary">{t("home.dropHint")}</p>
              <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                <Button type="button" variant="primary" onClick={handleSelectMedia}>
                  <FolderOpen size={15} />
                  {t("home.selectFile")}
                </Button>
                <Button type="button" onClick={handleSelectFolder}>{t("home.selectFolder")}</Button>
              </div>
            </div>
          </Monitor>
        </div>

        <section className="sheet flex-none" data-glass="sheet">
        {(selectedPath || selectionUndo) && (
          <div className="flex min-h-11 flex-none items-center gap-3 border-b border-border-subtle pl-3.5 pr-2">
            {selectedPath ? (
              <>
                <p className="min-w-0 truncate text-sm font-semibold" title={selectedPath}>
                  {selectedPaths.length > 1 ? t("home.batchSelected", { count: selectedPaths.length }) : fileNameFromPath(selectedPath)}
                </p>
                <p className="min-w-0 flex-1 truncate text-[13px] tabular-nums text-text-tertiary">
                  {mediaMetadataError ? <span className="text-danger" title={mediaMetadataError}>{t("home.metadataError", { error: mediaMetadataError })}</span> : metadataParts.join("　")}
                </p>
              </>
            ) : <p className="min-w-0 flex-1 text-[13px] text-text-tertiary">{t("home.sourceRemoved")}</p>}
            <div className="flex flex-none items-center gap-1">
              {selectionUndo && (
                <Button type="button" onClick={restorePreviousSource} variant="ghost" size="sm" title={t("home.undoSourceHint")}>
                  <Undo2 size={14} />
                  {t("home.undoSource")}
                </Button>
              )}
              {selectedPath && (
                <>
                  <Button type="button" onClick={handleSelectMedia} variant="ghost" size="sm">{t("home.replaceSource")}</Button>
                  <Button type="button" onClick={clearSelectedPaths} variant="ghost" size="sm" className="px-2" aria-label={t("home.clearCurrentSource")} title={t("home.clearCurrentSourceHint")}>
                    <Trash2 size={15} />
                  </Button>
                </>
              )}
            </div>
          </div>
        )}

        <div className="tracks">
          <Track
            stage="source"
            icon={STAGE_ICONS.source}
            label={t("home.trackSource")}
            selected={panel === "source"}
            onSelect={() => selectPanel("source")}
            onActivate={() => void handleSelectMedia()}
            on={Boolean(selectedPath)}
            summary={selectedPaths.length > 1 ? t("home.batchSelected", { count: selectedPaths.length }) : fileNameFromPath(selectedPath)}
            offLabel={subtitleInput ? t("home.selectSubtitleFile") : t("home.importTitle")}
            blocked={blockedOn("source")}
            extra={embeddedSubtitles.length > 0 && pairedSubtitleCount === 0 ? (
              <button type="button" className="lane-chip" onClick={() => selectPanel("source")}>
                <Plus size={13} />
                {t("home.embeddedFound", { count: embeddedSubtitles.length })}
              </button>
            ) : pairedSubtitleCount > 0 ? (
              <button type="button" className="lane-chip" onClick={() => selectPanel("source")}>
                <Link2 size={13} />
                {t("home.pairedCount", { count: pairedSubtitleCount })}
              </button>
            ) : undefined}
          />
          <Track
            stage="subtitle"
            icon={STAGE_ICONS.transcribe}
            label={t("home.trackSubtitle")}
            selected={panel === "subtitle"}
            onSelect={() => selectPanel("subtitle")}
            on
            summary={subtitleSummary}
            offLabel=""
            blocked={blockedOn("subtitle")}
            gate={translating ? undefined : proofreadGate}
          />
          <Track
            stage="subtitle"
            icon={STAGE_ICONS.translate}
            label={t("home.trackTranslation")}
            selected={panel === "translation"}
            onSelect={() => selectPanel("translation")}
            toggle={{
              on: translating,
              onChange: (on) => handleTaskTypeChange(on ? "generate-and-translate" : "generate-only"),
              disabled: subtitleInput,
              hint: subtitleInput ? t("home.translationLocked") : undefined,
              testId: "track-toggle-translation",
            }}
            on={translating}
            summary={`${languageLabel(targetLanguage)} · ${contentLabel}`}
            offLabel={t("home.translationOff")}
            blocked={blockedOn("translation") ?? (translationBroken ? t(serviceName ? "home.blockTranslation" : "home.blockNoService") : undefined)}
            gate={translating ? proofreadGate : undefined}
          />
          <div id="task-delivery-options" data-testid="delivery-targets" className="contents">
            <Track
              stage="dub"
              icon={STAGE_ICONS.dub}
              label={t("home.trackDub")}
              selected={panel === "dub"}
              onSelect={() => selectPanel("dub")}
              toggle={{ on: enableDubbing, onChange: toggleDubbing, testId: "track-toggle-dub" }}
              on={enableDubbing}
              summary={dubSummary}
              offLabel={t("home.dubOff")}
              blocked={blockedOn("dub") ?? (localTts && fluency(localTts, dubbingVoice, spokenLanguage) === "cannot"
                ? t("home.blockDubLanguage", { language: languageLabel(spokenLanguage) })
                : undefined)}
              gate={enableDubbing ? {
                label: t("home.gateDub"),
                hint: t("home.gateDubHint"),
                active: dubbingReview,
                onToggle: () => setDubbingReview((value) => !value),
              } : undefined}
            />
            <Track
              stage="compose"
              icon={STAGE_ICONS.compose}
              label={t("home.trackCompose")}
              selected={panel === "compose"}
              onSelect={() => selectPanel("compose")}
              toggle={{
                on: enableCompose,
                onChange: (on) => { setEnableCompose(on); setError(""); },
                disabled: !enableCompose && (subtitleInput || !sourceHasPicture),
                hint: subtitleInput || !sourceHasPicture ? t("home.composeNoPicture") : undefined,
                testId: "track-toggle-compose",
              }}
              on={enableCompose}
              summary={composeSummary}
              offLabel={subtitleInput || !sourceHasPicture ? t("home.composeNoPicture") : t(enableDubbing ? "home.composeOffWithDub" : "home.composeOff")}
              blocked={blockedOn("compose")}
            />
          </div>
        </div>
        </section>
        <Select id="task-goal" data-testid="task-goal" aria-label={t("home.goalLabel")} hidden tabIndex={-1} value={taskType} onChange={(event) => handleTaskTypeChange(event.target.value)}>
          {taskTypes.map((item) => <option key={item.value} value={item.value}>{t(item.labelKey)}</option>)}
        </Select>
      </div>

      <aside ref={inspectorRef} className="sheet inspector" data-glass="sheet" data-stage={panelInfo.stage} aria-label={t(panelInfo.label)}>
        <div className="inspector-head">
          <PanelIcon size={17} strokeWidth={1.9} className="stage-ink flex-none" aria-hidden="true" />
          <h2 className="text-[14px] font-semibold">{t(panelInfo.label)}</h2>
        </div>
        <div className="inspector-body" key={panel}>
          {blocker?.panel === panel && (
            <div id="task-prerequisite-hint" tabIndex={-1} className="px-4 pt-4 outline-none">
              <Notice tone="warning">
                <p>{blocker.detail}</p>
                {blocker.fix && <button type="button" className="text-link mt-1" onClick={blocker.fix.run}>{blocker.fix.label}</button>}
              </Notice>
            </div>
          )}
          {panel === "translation" && translationBroken && (
            <div className="px-4 pt-4">
              <Notice tone="warning">
                <p>{serviceName ? t("home.translationServiceMissing", { name: serviceName }) : t("home.translationServiceNone")}</p>
                <button type="button" className="text-link mt-1" onClick={() => navigate("/translation")}>{t(serviceName ? "home.configureTranslation" : "home.chooseService")}</button>
              </Notice>
            </div>
          )}
          {inspectors[panel]}
        </div>
      </aside>

      <Modal
        open={Boolean(recipeDialog)}
        onClose={() => setRecipeDialog(null)}
        disableClose={recipeBusy}
        titleId="recipe-dialog-title"
        size="md"
        closeLabel={t("common.close")}
        title={t(recipeDialog?.mode === "rename" ? "home.recipeRenameTitle" : recipeDialog?.mode === "delete" ? "home.recipeDeleteTitle" : "home.recipeSaveTitle")}
        footer={(
          <>
            <Button type="button" disabled={recipeBusy} onClick={() => setRecipeDialog(null)}>{t("common.cancel")}</Button>
            <Button
              type="button"
              variant={recipeDialog?.mode === "delete" ? "danger" : "primary"}
              disabled={recipeBusy || (recipeDialog?.mode !== "delete" && !recipeName.trim())}
              onClick={() => void handleRecipeDialogConfirm()}
            >
              {recipeBusy ? t("home.recipeSaving") : recipeDialog?.mode === "delete" ? t("common.delete") : t("common.save")}
            </Button>
          </>
        )}
      >
        {recipeError && <Notice tone="danger" className="mb-3">{recipeError}</Notice>}
        {recipeDialog?.mode === "delete" ? (
          <p className="text-sm text-text-secondary">{t("home.recipeDeleteDesc", { name: recipeDialog.recipe?.name ?? "" })}</p>
        ) : (
          <Field label={t("home.recipeName")} htmlFor="recipe-name">
            <Input
              id="recipe-name"
              value={recipeName}
              maxLength={80}
              autoFocus
              onChange={(event) => setRecipeName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && recipeName.trim() && !recipeBusy) void handleRecipeDialogConfirm();
              }}
              placeholder={t("home.recipeNamePlaceholder")}
            />
          </Field>
        )}
      </Modal>
    </div>
  );
}
