import { getParakeetRuntime, listen, prepareParakeetRuntime, type ParakeetRuntimeInfo } from "../lib/tauri";
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Cloud,
  Cpu,
  Download,
  FileText,
  FileVideo,
  FolderOpen,
  FolderTree,
  Film,
  Languages,
  Link2,
  Mic,
  Pencil,
  Play,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
  Volume2,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import {
  createTasks,
  createPreviewTask,
  discoverMixedBatchInputs,
  downloadAndInstallUpdate,
  getFfmpegVersion,
  listAsrModels,
  listTtsModels,
  listTtsProviders,
  listEmbeddedSubtitles,
  extractEmbeddedSubtitle,
  listenDragDrop,
  getSettings,
  checkForUpdate,
  getVideoMetadata,
  deleteTaskRecipe,
  listTaskRecipes,
  listSubtitleStylePresets,
  openDialog,
  saveDialog,
  openUrl,
  saveTaskRecipe,
  type AppUpdateEvent,
  type AsrModelInfo,
  type TranslationContentMode,
  type TaskRecipe,
  type TaskRecipeSnapshot,
  type SubtitleStyle,
  type SubtitleStylePreset,
  type TtsModelInfo,
  type TtsProviderProfile,
  type UpdateInfo,
  type VideoMetadata,
  type EmbeddedSubtitleStream,
} from "../lib/tauri";
import { pairMediaWithSubtitles } from "../lib/filePairing";
import {
  BUILT_IN_SUBTITLE_STYLE_PRESETS,
  DEFAULT_SUBTITLE_STYLE,
  subtitleStylesEqual,
} from "../lib/subtitleStyles";

import {
  ASR_ENGINE_LABELS,
  SOURCE_LANGUAGE_OPTIONS,
  TARGET_LANGUAGE_OPTIONS,
  sourceLanguagesForEngine,
  stripMarkdownSummary,
} from "../lib/languages";
import { Button } from "../components/ui/Button";
import { Input, Select } from "../components/ui/Input";
import { Card } from "../components/ui/Card";
import { Badge } from "../components/ui/Badge";
import { Modal } from "../components/ui/Modal";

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

type SourceUndoAction = "import" | "replace" | "clear";

type SourceUndoState = {
  snapshot: SourceSelectionSnapshot;
  action: SourceUndoAction;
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
  { value: "generate-and-translate", labelKey: "home.genTransLabel", descKey: "home.genTransDesc", icon: Mic },
  { value: "generate-only", labelKey: "home.genOnlyLabel", descKey: "home.genOnlyDesc", icon: FileText },
  { value: "translate-only", labelKey: "home.transOnlyLabel", descKey: "home.transOnlyDesc", icon: Languages },
] as const;

const outputFormats = [
  { value: "srt", label: "SRT" },
  { value: "vtt", label: "VTT" },
  { value: "ass", label: "ASS" },
  { value: "lrc", label: "LRC" },
  { value: "txt", label: "TXT" },
];

const targetLanguageOptions = TARGET_LANGUAGE_OPTIONS;
const engineLabels = ASR_ENGINE_LABELS;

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
  const [ffmpegVersion, setFfmpegVersion] = useState<string>("detecting");
  const [parakeetRuntime, setParakeetRuntime] = useState<ParakeetRuntimeInfo | null>(null);
  const [models, setModels] = useState<AsrModelInfo[]>([]);
  const [ttsModels, setTtsModels] = useState<TtsModelInfo[]>([]);
  const [ttsProviders, setTtsProviders] = useState<TtsProviderProfile[]>([]);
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
  const [selectionUndo, setSelectionUndo] = useState<SourceUndoState | null>(null);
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
  const [dubbingEngine, setDubbingEngine] = useState<"local" | "cloud">("local");
  const [dubbingTargetId, setDubbingTargetId] = useState("");
  const [dubbingVoice, setDubbingVoice] = useState("");
  const [dubbingSpeed, setDubbingSpeed] = useState(1);
  const [dubbingConcurrency, setDubbingConcurrency] = useState(1);
  const [composeSoftSubtitle, setComposeSoftSubtitle] = useState(false);
  const [composeAudioMode, setComposeAudioMode] = useState<"replace" | "mix" | "add-track">("replace");
  const [composeEncoderMode, setComposeEncoderMode] = useState<"auto" | "cpu" | "hardware">("auto");
  const [composeStyle, setComposeStyle] = useState<SubtitleStyle>({ ...DEFAULT_SUBTITLE_STYLE });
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
  const [openPopover, setOpenPopover] = useState<"translation" | "recipes" | null>(null);
  const [showMoreSettings, setShowMoreSettings] = useState(false);
  const dockRef = useRef<HTMLDivElement>(null);

  const { t } = useI18n();
  const selectedPath = selectedPaths[0] ?? "";

  useEffect(() => {
    if (!openPopover) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (dockRef.current && !dockRef.current.contains(event.target as Node)) {
        setOpenPopover(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenPopover(null);
    };
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [openPopover]);

  useEffect(() => {
    if (taskType === "generate-only" && openPopover === "translation") {
      setOpenPopover(null);
    }
  }, [openPopover, taskType]);

  const handleStagePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty("--mx", `${event.clientX - rect.left}px`);
    event.currentTarget.style.setProperty("--my", `${event.clientY - rect.top}px`);
  };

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
    const snapshot = cloneSourceSelection(selectionUndo.snapshot);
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
  }, [restorePreviousSource, selectionUndo]);

  const commitSelectedPaths = useCallback((paths: string[], subtitles: string[] = []) => {
    if (paths.length === 0) return;
    const previousSelection = cloneSourceSelection(selectionStateRef.current);
    const nextKind = sourceInputKindForPath(paths[0]);
    const nextTaskType = nextKind === "subtitle"
      ? "translate-only"
      : (previousSelection.taskType === "translate-only" ? "generate-and-translate" : previousSelection.taskType);
    const nextPairedSubtitlePaths = nextKind === "media" ? [...subtitles] : [];
    setSelectionUndo({
      snapshot: previousSelection,
      action: previousSelection.selectedPaths.length > 0 ? "replace" : "import",
    });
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
    setSelectionUndo({ snapshot: previousSelection, action: "clear" });
    setSelectedPaths([]);
    setSelectedInputKind(null);
    setPairedSubtitlePaths([]);
    setManualSubtitlePairs({});
    selectionStateRef.current = {
      ...previousSelection,
      selectedPaths: [],
      selectedInputKind: null,
      pairedSubtitlePaths: [],
      manualSubtitlePairs: {},
    };
  }, []);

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
      const [loadedModels, loadedTtsModels, loadedTtsProviders, settings, loadedRecipes, loadedStylePresets] = await Promise.all([
        listAsrModels(),
        listTtsModels(),
        listTtsProviders(),
        settingsPromise,
        listTaskRecipes().catch((recipeError) => {
          console.error("Failed to load task recipes:", recipeError);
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
      const readyLocalTts = loadedTtsModels.find(
        (model) => model.status === "ready" && !model.clone_only,
      );
      const readyCloudTts = loadedTtsProviders.find((provider) => provider.text_upload_consent);
      if (readyLocalTts) {
        setDubbingEngine("local");
        setDubbingTargetId(readyLocalTts.id);
        setDubbingVoice(readyLocalTts.default_voice_id);
      } else if (readyCloudTts) {
        setDubbingEngine("cloud");
        setDubbingTargetId(readyCloudTts.id);
        setDubbingVoice(readyCloudTts.voice);
      }
      setBootstrapState("ready");
    } catch (workspaceError) {
      console.error("Failed to initialize workspace:", workspaceError);
      setBootstrapState("error");
    }
  }, []);

  useEffect(() => {
    getFfmpegVersion().then(setFfmpegVersion).catch(() => setFfmpegVersion("unavailable"));
    void loadWorkspace();
  }, [loadWorkspace]);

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
      window.removeEventListener("paste", onPaste);
    };
  }, [discoverAndCommit, taskType]);

  const engineModels = models.filter((m) => m.engine_id === engineId);
  const engines = [...new Set(models.map((m) => m.engine_id))];
  const readyTtsModels = ttsModels.filter((model) => model.status === "ready" && !model.clone_only);
  const selectedTtsModel = ttsModels.find((model) => model.id === dubbingTargetId);
  const selectedTtsProvider = ttsProviders.find((provider) => provider.id === dubbingTargetId);
  const matchingBuiltInStyle = BUILT_IN_SUBTITLE_STYLE_PRESETS.find((preset) => subtitleStylesEqual(preset.style, composeStyle));
  const matchingUserStyle = subtitleStylePresets.find((preset) => subtitleStylesEqual(preset.style, composeStyle));
  const composeStylePresetValue = matchingBuiltInStyle?.id ?? matchingUserStyle?.id ?? "snapshot";
  const bilingualTranslation = translationContentMode !== "target-only";
  const bilingualOrder = translationContentMode === "target-and-source" ? "target-first" : "source-first";
  const composeVerticalPosition = composeStyle.alignment >= 7
    ? "top"
    : composeStyle.alignment >= 4
      ? "center"
      : "bottom";
  const composeVerticalPositionLabel = composeVerticalPosition === "top"
    ? "home.composePositionTop"
    : composeVerticalPosition === "center"
      ? "home.composePositionCenter"
      : "home.composePositionBottom";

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
    dubbingEngine === "local"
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

  const deliveryTargets = [
    t("home.targetSubtitle"),
    ...(enableDubbing ? [t("home.targetDubbing")] : []),
    ...(enableCompose ? [t("home.targetVideo")] : []),
  ].join(" · ");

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
  const selectedFileKind = (selectedInputKind ?? sourceInputKindForTaskType(taskType)) === "subtitle"
    ? t("home.subFile")
    : t("home.mediaFile");
  const displayedInputKind = selectedInputKind ?? sourceInputKindForTaskType(taskType);
    
  const missingFileHint = !selectedPath
    ? (taskType === "translate-only" ? t("home.prereqSub") : t("home.prereqMedia"))
    : "";
  const modelPrerequisiteHint = selectedPath && !modelReady ? t(engineId === 'parakeet-mlx' && activeModel?.status === 'downloaded' ? (parakeetRuntime?.preparing ? 'models.runtimePreparing' : parakeetRuntime ? 'models.runtimeNeedsSetup' : 'models.runtimeChecking') : 'home.prereqModel') : '';
  const pipelinePrerequisiteHint = !composeSourceReady
    // 元数据探测失败时给出真实原因，而不是误导性的“需要有画面的源”。
    ? (mediaMetadataError
      ? t("home.metadataError", { error: mediaMetadataError })
      : t("home.pipelineNeedsVideo"))
    : (!downstreamInputReady
      ? t("home.pipelineNeedsMedia")
      : (enableDubbing && !dubbingReady
        ? t("home.pipelineNeedsTts")
        : (!timedSubtitleReady ? t("home.pipelineNeedsTimedSubtitle") : "")));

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

  const revealTaskIssue = (targetId: string) => {
    requestAnimationFrame(() => {
      const target = document.getElementById(targetId);
      if (!target) return;
      if (target instanceof HTMLDetailsElement) target.open = true;
      let ancestor = target.parentElement;
      while (ancestor) {
        if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
        ancestor = ancestor.parentElement;
      }
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
      target.focus({ preventScroll: true });
    });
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

  const handleCreate = async () => {
    if (!selectedPath) {
      setError(missingFileHint || (taskType === "translate-only" ? t("home.prereqSub") : t("home.prereqMedia")));
      revealTaskIssue("task-source-input");
      return;
    }
    if (inputTypeMismatch) {
      setError(inputTypeMismatchHint);
      revealTaskIssue("task-source-input");
      return;
    }
    if (!canStartTask && !runtimeOnlyBlock) {
      setError(modelPrerequisiteHint || pipelinePrerequisiteHint || t("home.prereqModel"));
      revealTaskIssue(modelPrerequisiteHint ? "task-recognition-core" : "task-delivery-options");
      return;
    }
    setCreating(true);
    setError("");
    try {
      if (!canStartTask && !(await ensureParakeetRuntime())) {
        revealTaskIssue("task-recognition-core");
        return;
      }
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
              engine: dubbingEngine,
              model_or_provider_id: dubbingTargetId,
              voice: dubbingVoice,
              global_speed: dubbingSpeed,
              local_concurrency: dubbingConcurrency,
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
      navigate("/tasks");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const handlePreview = async () => {
    if (taskType === "translate-only") {
      setError(t("home.previewOnlyMedia"));
      return;
    }
    if (inputTypeMismatch) {
      setError(inputTypeMismatchHint);
      return;
    }
    if (!selectedPath) {
      setError(t("home.selectMediaPrereq"));
      return;
    }
    if (selectedPaths.length !== 1) {
      setError(t("home.previewSingleOnly"));
      return;
    }
    setCreating(true);
    setError("");
    try {
      await createPreviewTask(selectedPath);
      navigate("/tasks");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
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
  const recipeDubbingVoice = recipeLocalTts?.default_voice_id ?? recipeCloudTts?.voice ?? "";

  const builtInRecipes: Array<{
    id: string;
    name: string;
    description: string;
    snapshot: TaskRecipeSnapshot;
  }> = [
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
      dubbing_voice: dubbingVoice,
      dubbing_speed: dubbingSpeed,
      local_concurrency: dubbingConcurrency,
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
      const fallbackLocal = readyTtsModels[0];
      const fallbackCloud = ttsProviders.find((provider) => provider.text_upload_consent);
      if (recipePipeline.enable_dubbing) {
        if (recipePipeline.dubbing_engine === "local" && (exactLocal || fallbackLocal)) {
          const selected = exactLocal ?? fallbackLocal!;
          setDubbingEngine("local");
          setDubbingTargetId(selected.id);
          setDubbingVoice(exactLocal ? recipePipeline.dubbing_voice : selected.default_voice_id);
          usedFallback ||= !exactLocal;
        } else if (exactCloud || fallbackCloud) {
          const selected = exactCloud ?? fallbackCloud!;
          setDubbingEngine("cloud");
          setDubbingTargetId(selected.id);
          setDubbingVoice(exactCloud ? recipePipeline.dubbing_voice : selected.voice);
          usedFallback ||= !exactCloud || recipePipeline.dubbing_engine !== "cloud";
        } else {
          setDubbingEngine(recipePipeline.dubbing_engine);
          setDubbingTargetId(recipePipeline.dubbing_model_or_provider_id);
          setDubbingVoice(recipePipeline.dubbing_voice);
        }
      }
      setDubbingSpeed(recipePipeline.dubbing_speed);
      setDubbingConcurrency(recipePipeline.local_concurrency ?? 1);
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
    setRecipeNotice("");
  };

  const handleRecipeDialogConfirm = async () => {
    if (!recipeDialog) return;
    setRecipeBusy(true);
    setRecipeNotice("");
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
    } catch (recipeError) {
      setRecipeNotice(recipeError instanceof Error ? recipeError.message : String(recipeError));
    } finally {
      setRecipeBusy(false);
    }
  };

  const targetLanguageLabel = sourceLanguageOptions.find((item) => item.value === targetLanguage);
  const taskReady = Boolean(selectedPath && canStartTask);
  const readinessHint = !selectedPath
    ? missingFileHint
    : (inputTypeMismatchHint || modelPrerequisiteHint || pipelinePrerequisiteHint || t("home.readyToStart"));
  const workspaceStatus = bootstrapState === "error" || ffmpegVersion === "unavailable"
    ? "error"
    : (bootstrapState === "loading" || ffmpegVersion === "detecting" ? "loading" : "ready");
  const recognitionSummary = !taskNeedsAsr
    ? (allSelectedMediaPaired ? t("home.corePairedNotRequired") : t("home.coreNotRequired"))
    : (modelReady
      ? (engineId === "cloud-asr" ? t("home.recognitionSummaryCloudReady") : t("home.recognitionSummaryReady"))
      : t("home.recognitionSummaryNeedsSetup"));

  return (
    <div className="page-shell new-task-page mx-auto flex min-h-[calc(100dvh-5.75rem)] max-w-[49rem] flex-col justify-center gap-5 pt-1">
      {updateInfo && (
        <div className="liquid-control rounded-[18px] px-4 py-3">
          <div className="relative z-10 flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
            <div className="flex min-w-0 items-center gap-2.5">
              <AlertCircle className="shrink-0 text-info" size={16} />
              <div className="min-w-0 text-xs text-text-secondary">
                <span className="font-semibold text-text-primary">{t("home.newVersionAvailable")}{updateInfo.latest_version}</span>
                {updateInfo.body && (
                  <span className="ml-1.5 opacity-85">
                    {stripMarkdownSummary(updateInfo.body, 100)}
                  </span>
                )}
              </div>
            </div>
            <Button
              onClick={() => void handleUpdate()}
              variant="primary"
              size="sm"
              disabled={Boolean(updateProgress)}
            >
              <Download size={14} />
              {updateProgress
                ? t(`home.updatePhase.${updateProgress.phase}`)
                : (updateInfo.install_supported ? t("home.installUpdate") : t("home.goDownload"))}
            </Button>
          </div>
          {updateProgress?.phase === "downloading" && updateProgress.total_bytes && (
            <div
              className="relative z-10 mt-2.5 h-1 overflow-hidden rounded-full bg-surface-overlay"
              role="progressbar"
              aria-label={t("home.updateDownloadProgress")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.min(100, Math.round((updateProgress.downloaded_bytes / updateProgress.total_bytes) * 100))}
            >
              <span
                className="block h-full rounded-full bg-text-primary transition-[width] duration-150"
                style={{ width: `${Math.min(100, (updateProgress.downloaded_bytes / updateProgress.total_bytes) * 100)}%` }}
              />
            </div>
          )}
          {updateError && (
            <p className="relative z-10 mt-2 text-xs font-medium text-danger" role="alert">
              {updateError}
            </p>
          )}
        </div>
      )}

      {/* 1. Floating Centered Mode Segmented Pill */}
      <div className="flex justify-center">
        <div
          className="apple-segmented max-w-full"
          role="radiogroup"
          aria-label={t("home.goalTitle")}
        >
          {taskTypes.map(({ value, labelKey, icon: Icon }, index) => {
            const selected = taskType === value;
            return (
              <button
                key={value}
                id={selected ? "task-goal-trigger" : undefined}
                type="button"
                value={value}
                role="radio"
                aria-checked={selected}
                tabIndex={selected ? 0 : -1}
                onKeyDown={(event) => {
                  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
                  event.preventDefault();
                  const delta = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
                  const next = (index + delta + taskTypes.length) % taskTypes.length;
                  handleTaskTypeChange(taskTypes[next].value);
                  event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[role=radio]")[next]?.focus();
                }}
                onClick={() => handleTaskTypeChange(value)}
                className="apple-segment-btn whitespace-nowrap px-4 py-1.5 text-[13px]"
              >
                <Icon size={14} strokeWidth={1.9} />
                <span>{t(labelKey)}</span>
              </button>
            );
          })}
        </div>
        <Select id="task-goal" data-testid="task-goal" aria-label={t("home.goalLabel")} hidden tabIndex={-1} value={taskType} onChange={(event) => handleTaskTypeChange(event.target.value)}>
          {taskTypes.map((item) => <option key={item.value} value={item.value}>{t(item.labelKey)}</option>)}
        </Select>
      </div>

      {/* 2. Sculptural Spatial Media Stage (Pointer-Reactive Optical Glass) */}
      <div
        id="task-source-input"
        tabIndex={-1}
        onPointerMove={handleStagePointerMove}
        onClick={(event) => {
          const target = event.target as HTMLElement;
          if (target.closest("button, input, select, a")) return;
          void handleSelectMedia();
        }}
        className={`studio-home-stage cursor-pointer focus-visible:ring-2 focus-visible:ring-brand/45 ${
          selectedPath
            ? "p-6 sm:p-7"
            : "flex min-h-[21rem] flex-col items-center justify-center px-6 py-12 text-center"
        } ${dragActive ? "studio-home-stage-drag" : ""}`}
        data-testid="source-asset"
      >
        {!selectedPath ? (
          <div className="relative z-10 mx-auto flex max-w-md flex-col items-center">
            <span className="aperture-emblem mb-5">
              {displayedInputKind === "subtitle"
                ? <FileText size={28} strokeWidth={1.55} />
                : <FileVideo size={28} strokeWidth={1.55} />}
            </span>
            <h1 className="font-display text-[1.45rem] font-semibold tracking-[-0.03em] text-text-primary">
              {displayedInputKind === "subtitle" ? t("home.selectSubtitleFile") : t("home.selectMediaFile")}
            </h1>
            <p className="mt-2 max-w-sm text-[13px] leading-relaxed text-text-tertiary">
              {t("home.importHint")}
            </p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <Button type="button" onClick={handleSelectMedia} variant="primary" size="md">
                <FolderOpen size={15} />
                {t("home.selectFile")}
              </Button>
              <Button type="button" onClick={handleSelectFolder} variant="secondary" size="md">
                <FolderTree size={15} />
                {t("home.importMore")}
              </Button>
            </div>
            {dragActive && (
              <p className="mt-5 text-xs font-semibold text-brand">{t("home.dropNow")}</p>
            )}
          </div>
        ) : (
          <div className="relative z-10">
            <div className="flex flex-wrap items-center gap-4">
              <span className="file-icon">
                {displayedInputKind === "subtitle"
                  ? <FileText size={20} strokeWidth={1.7} />
                  : <FileVideo size={20} strokeWidth={1.7} />}
              </span>
              <div className="min-w-[12rem] flex-[1_1_14rem]">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate font-display text-base font-semibold tracking-[-0.02em] text-text-primary">
                    {selectedPaths.length > 1
                      ? t("home.batchSelected", { count: selectedPaths.length })
                      : fileNameFromPath(selectedPath)}
                  </p>
                  <span className="rounded-full border border-border-subtle px-2 py-0.5 text-[11px] font-medium text-text-tertiary">
                    {selectedFileKind}
                  </span>
                </div>
                <p className="mt-0.5 truncate font-mono text-xs text-text-tertiary" title={selectedPath}>
                  {selectedPath}
                </p>
              </div>
              <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                {selectedInputKind === "media" && (
                  <Button type="button" onClick={handleSelectPairedSubtitles} variant="secondary" size="sm">
                    <Link2 size={13} />
                    {t("home.pairSubtitles")}
                  </Button>
                )}
                <Button type="button" onClick={handleSelectMedia} variant="secondary" size="sm">
                  <FolderOpen size={13} />
                  {t("home.selectFile")}
                </Button>
                <Button type="button" onClick={handleSelectFolder} variant="ghost" size="sm">
                  <FolderTree size={13} />
                  {t("home.importMore")}
                </Button>
                <Button
                  type="button"
                  onClick={clearSelectedPaths}
                  variant="ghost"
                  size="sm"
                  className="px-2 text-text-tertiary hover:bg-danger/10 hover:text-danger"
                  aria-label={t("home.clearCurrentSource")}
                  title={t("home.clearCurrentSourceHint")}
                >
                  <X size={15} />
                </Button>
              </div>
            </div>

            {mediaMetadata && selectedPaths.length === 1 && (
              <div className="mt-4 flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-border-subtle pt-3.5 font-mono text-[11px] text-text-tertiary">
                <span>{mediaMetadata.duration_string}</span>
                {mediaMetadata.width > 0 && (
                  <>
                    <span className="opacity-40">·</span>
                    <span>{mediaMetadata.width}×{mediaMetadata.height}</span>
                  </>
                )}
                {mediaMetadata.fps > 0 && (
                  <>
                    <span className="opacity-40">·</span>
                    <span>{mediaMetadata.fps.toFixed(2)} fps</span>
                  </>
                )}
                {mediaMetadata.codec !== "unknown" && (
                  <>
                    <span className="opacity-40">·</span>
                    <span className="uppercase">{mediaMetadata.codec}</span>
                  </>
                )}
                {mediaMetadata.audio_codec && (
                  <>
                    <span className="opacity-40">·</span>
                    <span className="uppercase">{mediaMetadata.audio_codec}</span>
                  </>
                )}
                {mediaMetadata.audio_sample_rate && (
                  <>
                    <span className="opacity-40">·</span>
                    <span className={mediaMetadata.audio_sample_rate !== 16000 ? "font-semibold text-warning" : ""}>
                      {mediaMetadata.audio_sample_rate} Hz
                    </span>
                  </>
                )}
                {mediaMetadata.audio_channels && (
                  <>
                    <span className="opacity-40">·</span>
                    <span>{mediaMetadata.audio_channels} ch</span>
                  </>
                )}
              </div>
            )}

            {selectedPaths.length > 1 && (
              <div className="mt-4 border-t border-border-subtle pt-3.5">
                <div className="flex flex-wrap gap-1.5">
                  {selectedPaths.slice(0, 6).map((path) => (
                    <span
                      key={path}
                      title={path}
                      className="max-w-full truncate rounded-full border border-border-subtle bg-surface-overlay/65 px-2.5 py-0.5 font-mono text-[11px] text-text-secondary"
                    >
                      {fileNameFromPath(path)}
                    </span>
                  ))}
                  {selectedPaths.length > 6 && (
                    <span className="rounded-full bg-surface-overlay px-2.5 py-0.5 text-[11px] font-semibold text-text-primary">
                      +{selectedPaths.length - 6}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={clearSelectedPaths}
                  className="mt-2.5 text-xs font-medium text-text-tertiary underline-offset-4 hover:text-text-primary hover:underline"
                >
                  {t("home.clearSelection")}
                </button>
              </div>
            )}
          </div>
        )}

        {selectionUndo && (
          <div className="relative z-10 mt-4 flex w-full flex-wrap items-center justify-between gap-2 rounded-[14px] border border-border-subtle bg-surface-raised/80 px-3.5 py-2 text-xs text-text-secondary" role="status">
            <span>
              {t(
                selectionUndo.action === "replace"
                  ? "home.sourceReplaced"
                  : selectionUndo.action === "clear"
                    ? "home.sourceRemoved"
                    : "home.sourceImported",
              )}
            </span>
            <Button
              type="button"
              onClick={restorePreviousSource}
              variant="ghost"
              size="sm"
              className="-my-1 text-text-primary"
              title={t("home.undoSourceHint")}
            >
              <Undo2 size={13} />
              {t("home.undoSource")}
            </Button>
          </div>
        )}

        {inputTypeMismatchHint && (
          <div className="relative z-10 mt-4 flex w-full items-start gap-2 rounded-[14px] border border-warning/25 bg-warning/10 px-3.5 py-3 text-left text-xs leading-5 text-warning" role="status">
            <AlertCircle className="mt-0.5 shrink-0" size={14} />
            <div className="min-w-0 flex-1">
              <p>{inputTypeMismatchHint}</p>
              <button
                type="button"
                onClick={() => handleTaskTypeChange(selectedInputKind === "media" ? "generate-and-translate" : "translate-only")}
                className="mt-1 inline-flex items-center gap-1 font-semibold text-warning underline decoration-warning/45 underline-offset-2 transition hover:text-warning/80"
              >
                {selectedInputKind === "media" ? t("home.switchToMediaWorkflow") : t("home.switchToSubtitleWorkflow")}
                <ChevronRight size={13} />
              </button>
            </div>
          </div>
        )}

        {selectedInputKind === "media" && selectedPath && pairedSubtitlePaths.length > 0 && (
          <section
            className="relative z-10 mt-4 w-full rounded-[16px] border border-border-subtle bg-surface-raised/75 p-4 text-left"
            aria-labelledby="subtitle-pairing-title"
            data-testid="subtitle-pairing"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 id="subtitle-pairing-title" className="flex items-center gap-2 text-xs font-semibold text-text-primary">
                  <Link2 size={13} />
                  {t("home.pairingTitle")}
                </h4>
                <p className="mt-0.5 text-[11px] leading-5 text-text-tertiary">{t("home.pairingHint")}</p>
              </div>
              <Badge variant={asrFallbackCount === 0 ? "success" : "default"}>
                {t("home.pairingSummary", { paired: pairedSubtitleCount, asr: asrFallbackCount })}
              </Badge>
            </div>

            <div className="mt-3 max-h-60 space-y-2 overflow-y-auto pr-1">
              {visiblePairingMedia.map((mediaPath) => {
                const hasManualChoice = Object.prototype.hasOwnProperty.call(manualSubtitlePairs, mediaPath);
                const manualPath = manualSubtitlePairs[mediaPath];
                const choice = hasManualChoice ? (manualPath || "__asr__") : "__auto__";
                const effectiveSubtitle = subtitlePairing.pairedByMedia.get(mediaPath);
                const subtitleOptions = manualPath && !visiblePairingSubtitles.includes(manualPath)
                  ? [manualPath, ...visiblePairingSubtitles]
                  : visiblePairingSubtitles;
                return (
                  <div key={mediaPath} className="grid items-center gap-2 rounded-[11px] border border-border-subtle bg-surface-card px-3 py-2 sm:grid-cols-[minmax(0,0.8fr)_minmax(12rem,1fr)]">
                    <div className="min-w-0">
                      <p className="truncate font-mono text-[11px] font-semibold text-text-secondary" title={mediaPath}>
                        {fileNameFromPath(mediaPath)}
                      </p>
                      <p className={`mt-0.5 truncate text-[10px] ${effectiveSubtitle ? "text-success" : "text-text-tertiary"}`} title={effectiveSubtitle}>
                        {effectiveSubtitle ? fileNameFromPath(effectiveSubtitle) : t("home.pairWillUseAsr")}
                      </p>
                    </div>
                    <Select
                      value={choice}
                      onChange={(event) => handlePairChoice(mediaPath, event.target.value)}
                      aria-label={t("home.pairSelectFor", { file: fileNameFromPath(mediaPath) })}
                      className="h-8 text-xs"
                    >
                      <option value="__auto__">{t("home.pairAuto")}</option>
                      <option value="__asr__">{t("home.pairUseAsr")}</option>
                      {subtitleOptions.map((subtitlePath) => (
                        <option key={subtitlePath} value={subtitlePath}>{fileNameFromPath(subtitlePath)}</option>
                      ))}
                    </Select>
                  </div>
                );
              })}
            </div>

            {(selectedPaths.length > visiblePairingMedia.length || pairedSubtitlePaths.length > visiblePairingSubtitles.length) && (
              <p className="mt-2 text-[11px] leading-5 text-text-tertiary">
                {t("home.pairingMore", {
                  media: Math.max(0, selectedPaths.length - visiblePairingMedia.length),
                  subtitles: Math.max(0, pairedSubtitlePaths.length - visiblePairingSubtitles.length),
                })}
              </p>
            )}

            {subtitlePairing.unpairedSubtitles.length > 0 && (
              <div className="mt-3 border-t border-border-subtle pt-2.5">
                <p className="text-[11px] font-medium text-text-tertiary">
                  {t("home.pairUnused", { count: subtitlePairing.unpairedSubtitles.length })}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {subtitlePairing.unpairedSubtitles.slice(0, 12).map((subtitlePath) => (
                    <button
                      key={subtitlePath}
                      type="button"
                      onClick={() => removePairedSubtitle(subtitlePath)}
                      title={`${t("home.removePairedSubtitle")}: ${subtitlePath}`}
                      className="inline-flex max-w-full items-center gap-1 rounded-full border border-border-subtle bg-surface-overlay px-2.5 py-0.5 font-mono text-[10px] text-text-secondary transition hover:border-danger/30 hover:text-danger"
                    >
                      <span className="truncate">{fileNameFromPath(subtitlePath)}</span>
                      <Trash2 size={10} className="shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-3 flex flex-wrap gap-3 border-t border-border-subtle pt-2.5 text-xs font-medium">
              <button type="button" onClick={handleSelectPairedSubtitles} className="text-text-primary underline-offset-4 hover:underline">
                {t("home.addPairedSubtitles")}
              </button>
              <button type="button" onClick={clearSubtitlePairing} className="text-text-tertiary hover:text-danger">
                {t("home.clearPairing")}
              </button>
            </div>
          </section>
        )}

        {selectedInputKind === "media" && selectedPath && (embeddedSubtitleLoading || embeddedSubtitles.length > 0 || embeddedSubtitleError) && (
          <section className="relative z-10 mt-4 w-full rounded-[16px] border border-border-subtle bg-surface-raised/75 p-4 text-left" aria-labelledby="embedded-subtitle-title">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h4 id="embedded-subtitle-title" className="text-xs font-semibold text-text-primary">{t("home.embeddedSubtitleTitle")}</h4>
                <p className="mt-0.5 text-[11px] text-text-tertiary">{t("home.embeddedSubtitleHint")}</p>
              </div>
              {embeddedSubtitleLoading && <span className="text-xs text-text-tertiary">{t("home.embeddedSubtitleDetecting")}</span>}
            </div>
            {embeddedSubtitleError && <p className="mt-2 break-words text-xs text-danger">{embeddedSubtitleError}</p>}
            {embeddedSubtitles.length > 0 && (
              <div className="mt-3 space-y-2">
                {embeddedSubtitles.map((stream) => (
                  <div key={stream.sub_index} className="flex flex-wrap items-center justify-between gap-2 rounded-[11px] border border-border-subtle bg-surface-card px-3 py-2">
                    <span className="text-xs font-medium text-text-secondary">
                      {stream.language || t("home.embeddedSubtitleUnknownLanguage")} · {stream.codec}
                    </span>
                    <Button type="button" size="sm" variant="secondary" onClick={() => void handleExtractEmbeddedSubtitle(stream)}>
                      {t("home.embeddedSubtitleExtract")}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {error && (
          <div className="relative z-10 mt-4 flex w-full items-start gap-2 rounded-[14px] border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-left text-xs text-danger" role="alert">
            <AlertCircle className="mt-0.5 shrink-0" size={15} />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* 3. Unified Floating Cut-Glass Studio Command Dock + Sibling Frosted Popovers */}
      <div ref={dockRef} className="relative z-30">
        {/* Sibling Popovers (kept outside .studio-command-dock so backdrop-filter never nests) */}
        {openPopover === "translation" && taskType !== "generate-only" && (
          <section
            id="task-translation-options"
            tabIndex={-1}
            aria-label={t("home.translationSetupTitle")}
            data-testid="translation-setup"
            className="activity-popover absolute bottom-full left-0 z-40 mb-3 w-[21rem] max-w-[calc(100vw-2.5rem)] space-y-4 p-4 focus:outline-none"
          >
            <div>
              <label htmlFor="task-target-language" className="mb-1.5 block text-xs font-medium text-text-secondary">
                {t("home.translationSimpleHint")}
              </label>
              <Select
                id="task-target-language"
                data-testid="task-target-language"
                value={targetLanguage}
                onChange={(event) => setTargetLanguage(event.target.value)}
              >
                {targetLanguageOptions.map(({ value, labelKey }) => (
                  <option key={value} value={value}>{t(labelKey)} ({value})</option>
                ))}
              </Select>
            </div>

            <fieldset data-testid="translation-content-options">
              <legend className="mb-1.5 block text-xs font-medium text-text-secondary">
                {t("home.subtitleModeSummary")}
              </legend>
              <div className="apple-segmented grid w-full grid-cols-2">
                <label className="apple-segment-btn cursor-pointer" aria-checked={!bilingualTranslation}>
                  <input
                    type="radio"
                    name="translation-content-kind"
                    value="target-only"
                    checked={!bilingualTranslation}
                    onChange={() => rememberTranslationContentMode("target-only")}
                    data-testid="translation-content-target-only"
                    className="sr-only"
                  />
                  <span className="truncate">{t("home.subtitleContentTargetOnly")}</span>
                </label>
                <label className="apple-segment-btn cursor-pointer" aria-checked={bilingualTranslation}>
                  <input
                    type="radio"
                    name="translation-content-kind"
                    value="bilingual"
                    checked={bilingualTranslation}
                    onChange={() => rememberTranslationContentMode("source-and-target")}
                    data-testid="translation-content-bilingual"
                    className="sr-only"
                  />
                  <span className="truncate">{t("home.subtitleContentBilingual")}</span>
                </label>
              </div>
            </fieldset>

            {bilingualTranslation && (
              <fieldset data-testid="translation-order-options">
                <legend className="mb-1.5 block text-xs font-medium text-text-secondary">
                  {t("home.subtitleOrder")}
                </legend>
                <div className="apple-segmented grid w-full grid-cols-2">
                  <label className="apple-segment-btn cursor-pointer" aria-checked={bilingualOrder === "source-first"}>
                    <input
                      type="radio"
                      name="translation-content-order"
                      value="source-first"
                      checked={bilingualOrder === "source-first"}
                      onChange={() => rememberTranslationContentMode("source-and-target")}
                      data-testid="translation-content-source-and-target"
                      className="sr-only"
                    />
                    <span className="truncate">{t("home.subtitleContentSourceFirst")}</span>
                  </label>
                  <label className="apple-segment-btn cursor-pointer" aria-checked={bilingualOrder === "target-first"}>
                    <input
                      type="radio"
                      name="translation-content-order"
                      value="target-first"
                      checked={bilingualOrder === "target-first"}
                      onChange={() => rememberTranslationContentMode("target-and-source")}
                      data-testid="translation-content-target-and-source"
                      className="sr-only"
                    />
                    <span className="truncate">{t("home.subtitleContentTargetFirst")}</span>
                  </label>
                </div>
              </fieldset>
            )}
          </section>
        )}

        {openPopover === "recipes" && (
          <section
            aria-label={t("home.recipeTitle")}
            className="activity-popover absolute bottom-full left-1/2 z-40 mb-3 w-[22rem] max-w-[calc(100vw-2.5rem)] -translate-x-1/2 p-3"
          >
            <div className="max-h-72 space-y-1 overflow-y-auto">
              {builtInRecipes.map((recipe) => (
                <button
                  key={recipe.id}
                  type="button"
                  onClick={() => {
                    applyRecipe(recipe.snapshot, recipe.name);
                    setOpenPopover(null);
                  }}
                  className="flex w-full items-start justify-between gap-2.5 rounded-[11px] px-3 py-2 text-left transition hover:bg-surface-overlay/75"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-text-primary">
                      {recipe.name}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-text-tertiary">
                      {recipe.description}
                    </span>
                  </span>
                  {recipe.snapshot.review_required && (
                    <ShieldCheck size={13} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
                  )}
                </button>
              ))}

              {recipes.length > 0 && (
                <div className="my-1.5 border-t border-border-subtle pt-1.5">
                  {recipes.map((recipe) => (
                    <div
                      key={recipe.id}
                      className="flex items-center justify-between gap-2 rounded-[11px] px-3 py-2 transition hover:bg-surface-overlay/75"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          applyRecipe(recipe.snapshot, recipe.name);
                          setOpenPopover(null);
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-xs font-semibold text-text-primary" title={recipe.name}>
                          {recipe.name}
                        </p>
                        <p className="mt-0.5 truncate text-[10px] text-text-tertiary">
                          {t(`tasks.type.${recipe.snapshot.task_type}` as any)} · {recipe.snapshot.output_format.toUpperCase()}
                        </p>
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setOpenPopover(null);
                            openRecipeDialog("rename", recipe);
                          }}
                          title={t("home.renameRecipe")}
                          aria-label={t("home.renameRecipe")}
                          className="rounded-lg p-1.5 text-text-tertiary transition hover:bg-surface-overlay hover:text-text-primary"
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenPopover(null);
                            openRecipeDialog("delete", recipe);
                          }}
                          title={t("home.deleteRecipe")}
                          aria-label={t("home.deleteRecipe")}
                          className="rounded-lg p-1.5 text-text-tertiary transition hover:bg-danger/10 hover:text-danger"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-2 border-t border-border-subtle pt-2">
              <button
                type="button"
                onClick={() => {
                  setOpenPopover(null);
                  openRecipeDialog("create");
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-[10px] py-1.5 text-xs font-medium text-text-secondary transition hover:bg-surface-overlay/80 hover:text-text-primary"
              >
                <Save size={12} />
                <span>{t("home.saveCurrentRecipe")}</span>
              </button>
            </div>
          </section>
        )}

        <div className="studio-command-dock">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Translation & Bilingual Popover Trigger */}
            {taskType !== "generate-only" && (
              <button
                type="button"
                aria-expanded={openPopover === "translation"}
                aria-controls="task-translation-options"
                onClick={() => setOpenPopover((current) => (current === "translation" ? null : "translation"))}
                className={`dock-pill ${openPopover === "translation" ? "dock-pill-active" : ""}`}
                data-testid="translation-dock-trigger"
              >
                <Languages size={14} strokeWidth={1.85} />
                <span>
                  {targetLanguageLabel ? t(targetLanguageLabel.labelKey) : targetLanguage}
                  {" · "}
                  {bilingualTranslation ? t("home.subtitleContentBilingual") : t("home.subtitleContentTargetOnly")}
                </span>
                <ChevronDown
                  size={12}
                  className={`opacity-60 transition-transform duration-150 ${openPopover === "translation" ? "rotate-180" : ""}`}
                />
              </button>
            )}

            {/* Optional Deliverable Toggles */}
            <div
              id="task-delivery-options"
              data-testid="delivery-targets"
              title={deliveryTargets}
              className="inline-flex items-center gap-1.5"
            >
              <button
                type="button"
                aria-pressed={enableDubbing}
                onClick={() => {
                  const next = !enableDubbing;
                  setEnableDubbing(next);
                  if (!next) setDubbingReview(false);
                  setError("");
                }}
                className={`dock-pill ${enableDubbing ? "dock-pill-active" : ""}`}
              >
                <Volume2 size={14} strokeWidth={1.85} />
                <span>{t("home.targetDubbing")}</span>
              </button>

              {taskType !== "translate-only" && (
                <button
                  type="button"
                  aria-pressed={enableCompose}
                  onClick={() => {
                    setEnableCompose((prev) => !prev);
                    setError("");
                  }}
                  className={`dock-pill ${enableCompose ? "dock-pill-active" : ""}`}
                >
                  <Film size={14} strokeWidth={1.85} />
                  <span>{t("home.targetVideo")}</span>
                </button>
              )}
            </div>

            {/* Quick Recipes Popover Trigger */}
            <button
              type="button"
              aria-expanded={openPopover === "recipes"}
              onClick={() => setOpenPopover((current) => (current === "recipes" ? null : "recipes"))}
              className={`dock-pill ${openPopover === "recipes" ? "dock-pill-active" : ""}`}
              data-testid="recipes-dock-trigger"
            >
              <Bookmark size={13.5} strokeWidth={1.85} />
              <span>{t("home.recipeTitle")}</span>
              <ChevronDown
                size={12}
                className={`opacity-60 transition-transform duration-150 ${openPopover === "recipes" ? "rotate-180" : ""}`}
              />
            </button>

            {/* Advanced Tuning Drawer Toggle */}
            <button
              type="button"
              aria-expanded={showMoreSettings}
              aria-controls="task-output-options"
              onClick={() => setShowMoreSettings((prev) => !prev)}
              className={`dock-pill ${showMoreSettings ? "dock-pill-active" : ""}`}
              data-testid="more-settings-trigger"
            >
              <SlidersHorizontal size={13.5} strokeWidth={1.85} />
              <span>{t("home.moreSettings")}</span>
              {taskNeedsAsr && !modelReady && bootstrapState === "ready" && (
                <span className="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Right Primary Launch Cluster */}
          <div className="ml-auto flex items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                taskReady
                  ? "bg-success"
                  : workspaceStatus === "error"
                    ? "bg-danger"
                    : selectedPath
                      ? "bg-warning"
                      : "bg-text-tertiary/35"
              }`}
              title={readinessHint}
              aria-label={readinessHint}
            />
            {taskType !== "translate-only" && selectedPath && (
              <Button type="button" onClick={handlePreview} disabled={creating} variant="ghost" size="sm">
                {t("home.previewSecondary")}
              </Button>
            )}
            <Button
              type="button"
              onClick={handleCreate}
              disabled={creating}
              aria-describedby={modelPrerequisiteHint ? "task-prerequisite-hint" : undefined}
              title={modelPrerequisiteHint || pipelinePrerequisiteHint || readinessHint}
              variant={selectedPath ? "primary" : "secondary"}
              size="sm"
              className="h-9 px-4"
            >
              <Play size={13} className="fill-current" />
              {creating
                ? t("home.creating")
                : (selectedPaths.length > 1
                  ? t("home.batchCreateTask", { count: selectedPaths.length })
                  : t("home.createTask"))}
            </Button>
          </div>
        </div>
      </div>

      {/* Transient Recipe Status Notice */}
      {recipeNotice && (
        <div className="flex items-center justify-between gap-3 rounded-[14px] border border-border-subtle bg-surface-card/85 px-4 py-2 text-xs text-text-secondary" role="status">
          <span>{recipeNotice}</span>
          <button
            type="button"
            onClick={() => setRecipeNotice("")}
            aria-label={t("common.cancel")}
            className="text-text-tertiary transition hover:text-text-primary"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Quiet Workspace Recovery Strip (only when workspace bootstrap fails) */}
      {bootstrapState === "error" && (
        <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-text-tertiary">
          <span>{t("home.workspaceNeedsAttention")}</span>
          <button type="button" onClick={() => void loadWorkspace()} className="font-medium text-text-primary underline-offset-4 hover:underline">
            {t("home.retrySetup")}
          </button>
          <span className="opacity-35">·</span>
          <button type="button" onClick={() => navigate("/models")} className="font-medium text-text-primary underline-offset-4 hover:underline">
            {t("home.openModelManage")}
          </button>
        </div>
      )}

      {/* Actionable Prerequisite Alerts (only when blocking a selected file) */}
      {(modelPrerequisiteHint || pipelinePrerequisiteHint || (taskNeedsAsr && mediaMetadata?.audio_sample_rate && mediaMetadata.audio_sample_rate !== 16000)) && (
        <div className="space-y-2">
          {modelPrerequisiteHint && (
            <div id="task-prerequisite-hint" className="flex flex-wrap items-center gap-2 rounded-[14px] border border-warning/25 bg-warning/10 px-4 py-2.5 text-xs text-warning">
              <AlertCircle size={14} className="shrink-0" />
              <span>{modelPrerequisiteHint}</span>
              <button type="button" onClick={() => navigate("/models")} className="font-semibold underline underline-offset-2 hover:text-warning/80">
                {t("home.openModelManage")}
              </button>
            </div>
          )}
          {pipelinePrerequisiteHint && (
            <div className="flex flex-wrap items-center gap-2 rounded-[14px] border border-warning/25 bg-warning/10 px-4 py-2.5 text-xs text-warning" role="status">
              <AlertCircle size={14} className="shrink-0" />
              <span>{pipelinePrerequisiteHint}</span>
              {enableDubbing && !dubbingReady && (
                <button type="button" onClick={() => navigate("/models")} className="font-semibold underline underline-offset-2 hover:text-warning/80">
                  {t("home.openModelManage")}
                </button>
              )}
            </div>
          )}
          {taskNeedsAsr && mediaMetadata?.audio_sample_rate && mediaMetadata.audio_sample_rate !== 16000 && (
            <div className="flex items-start gap-2 rounded-[14px] border border-warning/25 bg-warning/10 px-4 py-2.5 text-xs text-warning">
              <AlertCircle className="mt-0.5 shrink-0" size={14} />
              <span>{t("home.resampleHint", { rate: mediaMetadata.audio_sample_rate })}</span>
            </div>
          )}
        </div>
      )}

      {/* Progressive Disclosure: Dubbing / Compose Configuration (only when toggled on) */}
      {(enableDubbing || enableCompose) && (
        <div className={`grid gap-4 animate-fade-in ${enableDubbing && enableCompose ? "lg:grid-cols-2" : ""}`}>
          {enableDubbing && (
            <Card className="p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[13px] font-semibold text-text-primary">{t("home.dubbingConfig")}</p>
                <Badge variant={dubbingReady ? "success" : "warning"}>{dubbingReady ? t("home.coreReady") : t("home.coreNeedsSetup")}</Badge>
              </div>
              <div className="mt-3.5 space-y-3">
                <div>
                  <label htmlFor="pipeline-tts-target" className="mb-1.5 block text-xs font-medium text-text-secondary">{t("home.dubbingEngine")}</label>
                  <Select
                    id="pipeline-tts-target"
                    value={dubbingTargetId ? `${dubbingEngine}:${dubbingTargetId}` : ""}
                    onChange={(event) => {
                      const separator = event.target.value.indexOf(":");
                      const kind = event.target.value.slice(0, separator) as "local" | "cloud";
                      const id = event.target.value.slice(separator + 1);
                      setDubbingEngine(kind);
                      setDubbingTargetId(id);
                      if (kind === "local") {
                        const model = ttsModels.find((item) => item.id === id);
                        setDubbingVoice(model?.default_voice_id ?? "");
                      } else {
                        const provider = ttsProviders.find((item) => item.id === id);
                        setDubbingVoice(provider?.voice ?? "");
                      }
                    }}
                  >
                    {!dubbingTargetId && <option value="">{t("home.dubbingNoEngine")}</option>}
                    <optgroup label={t("home.dubbingLocalModels")}>
                      {readyTtsModels.map((model) => <option key={model.id} value={`local:${model.id}`}>{model.name}</option>)}
                    </optgroup>
                    <optgroup label={t("home.dubbingCloudServices")}>
                      {ttsProviders.map((provider) => <option key={provider.id} value={`cloud:${provider.id}`}>{provider.name}{provider.text_upload_consent ? "" : ` · ${t("home.dubbingNeedsConsent")}`}</option>)}
                    </optgroup>
                  </Select>
                </div>
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_6.5rem]">
                  <div>
                    <label htmlFor="pipeline-tts-voice" className="mb-1.5 block text-xs font-medium text-text-secondary">{t("home.dubbingVoice")}</label>
                    {dubbingEngine === "local" && selectedTtsModel?.voices.length ? (
                      <Select id="pipeline-tts-voice" value={dubbingVoice} onChange={(event) => setDubbingVoice(event.target.value)}>
                        {selectedTtsModel.voices.map((voice) => <option key={voice.id} value={voice.id}>{voice.label}</option>)}
                      </Select>
                    ) : (
                      <Input id="pipeline-tts-voice" value={dubbingVoice} onChange={(event) => setDubbingVoice(event.target.value)} placeholder={t("home.dubbingVoicePlaceholder")} />
                    )}
                  </div>
                  <div>
                    <label htmlFor="pipeline-tts-speed" className="mb-1.5 block text-xs font-medium text-text-secondary">{t("home.dubbingSpeed")}</label>
                    <Select id="pipeline-tts-speed" value={String(dubbingSpeed)} onChange={(event) => setDubbingSpeed(Number(event.target.value))}>
                      <option value="0.85">0.85×</option><option value="1">1.00×</option><option value="1.15">1.15×</option><option value="1.3">1.30×</option>
                    </Select>
                  </div>
                </div>
                {dubbingEngine === "local" && (
                  <div className="space-y-1.5">
                    <div className="flex items-end justify-between gap-2">
                      <label className="text-xs font-medium text-text-secondary">{t("dubbing.localConcurrency")}</label>
                      <span className="text-[11px] text-text-tertiary">{t("dubbing.localConcurrencySummary", { count: dubbingConcurrency })}</span>
                    </div>
                    <div className="apple-segmented grid w-full grid-cols-3" role="group" aria-label={t("dubbing.localConcurrency")}>
                      {[1, 2, 3].map((count) => (
                        <button
                          key={count}
                          type="button"
                          aria-pressed={dubbingConcurrency === count}
                          onClick={() => setDubbingConcurrency(count)}
                          className="apple-segment-btn min-h-8 px-1.5 text-[11px]"
                        >
                          {t(`dubbing.localConcurrency${count}` as "dubbing.localConcurrency1")}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {!dubbingReady && (
                  <button type="button" onClick={() => navigate("/models")} className="text-xs font-medium text-text-primary underline-offset-4 hover:underline">
                    {t("home.openModelManage")} <ChevronRight size={12} className="inline" />
                  </button>
                )}
              </div>
            </Card>
          )}

          {enableCompose && (
            <Card className="p-5">
              <p className="text-[13px] font-semibold text-text-primary">{t("home.composeConfig")}</p>
              <div className="mt-3.5 space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div><label htmlFor="pipeline-subtitle-mode" className="mb-1.5 block text-xs font-medium text-text-secondary">{t("home.composeSubtitleMode")}</label><Select id="pipeline-subtitle-mode" value={composeSoftSubtitle ? "soft" : "hard"} onChange={(event) => setComposeSoftSubtitle(event.target.value === "soft")}><option value="hard">{t("home.composeHardSubtitle")}</option><option value="soft">{t("home.composeSoftSubtitle")}</option></Select></div>
                  <div><label htmlFor="pipeline-encoder-mode" className="mb-1.5 block text-xs font-medium text-text-secondary">{t("home.composeEncoder")}</label><Select id="pipeline-encoder-mode" value={composeEncoderMode} onChange={(event) => setComposeEncoderMode(event.target.value as "auto" | "cpu" | "hardware")} disabled={composeSoftSubtitle}><option value="auto">{t("home.composeEncoderAuto")}</option><option value="cpu">CPU</option><option value="hardware">{t("home.composeEncoderHardware")}</option></Select></div>
                </div>
                {!composeSoftSubtitle ? (
                  <div>
                    <div className="flex items-end justify-between gap-2">
                      <label htmlFor="pipeline-subtitle-style" className="mb-1.5 block text-xs font-medium text-text-secondary">{t("home.composeStyle")}</label>
                      <button type="button" onClick={() => navigate("/subtitle-merge")} className="mb-1.5 text-[11px] font-medium text-text-tertiary transition hover:text-text-primary">{t("home.manageComposeStyles")}</button>
                    </div>
                    <Select
                      id="pipeline-subtitle-style"
                      data-testid="pipeline-subtitle-style"
                      value={composeStylePresetValue}
                      onChange={(event) => handleComposeStyleChange(event.target.value)}
                    >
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
                    <div className="mt-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-text-secondary">{t("home.composePosition")}</span>
                        <span className="text-[11px] text-text-tertiary">{t(composeVerticalPositionLabel)}</span>
                      </div>
                      <div className="apple-segmented grid w-full grid-cols-3" role="radiogroup" aria-label={t("home.composePosition")}>
                        {([
                          ["top", "home.composePositionTop"],
                          ["center", "home.composePositionCenter"],
                          ["bottom", "home.composePositionBottom"],
                        ] as const).map(([position, labelKey]) => (
                          <button
                            key={position}
                            type="button"
                            role="radio"
                            aria-checked={composeVerticalPosition === position}
                            data-testid={`compose-position-${position}`}
                            onClick={() => handleComposeVerticalPositionChange(position)}
                            className="apple-segment-btn min-h-8 px-2 text-xs"
                          >
                            {t(labelKey)}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="rounded-[10px] bg-surface-overlay/70 px-3 py-2 text-xs leading-5 text-text-tertiary">{t("home.composeSoftStyleHint")}</p>
                )}
                {enableDubbing ? (
                  <div><label htmlFor="pipeline-audio-mode" className="mb-1.5 block text-xs font-medium text-text-secondary">{t("home.composeAudioMode")}</label><Select id="pipeline-audio-mode" value={composeAudioMode} onChange={(event) => setComposeAudioMode(event.target.value as "replace" | "mix" | "add-track")}><option value="replace">{t("home.composeReplaceAudio")}</option><option value="mix">{t("home.composeMixAudio")}</option><option value="add-track">{t("home.composeAddTrack")}</option></Select></div>
                ) : (
                  <p className="rounded-[10px] bg-surface-overlay/70 px-3 py-2 text-xs leading-5 text-text-tertiary">{t("home.composeKeepAudio")}</p>
                )}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Progressive Disclosure: Advanced Tuning Drawer (only when toggled on) */}
      {showMoreSettings && (
        <Card id="task-output-options" className="animate-fade-in space-y-5 p-5 sm:p-6">
          {/* Recognition Core */}
          {taskNeedsAsr ? (
            <div id="task-recognition-core" tabIndex={-1} className="space-y-3 focus:outline-none">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-xs font-semibold text-text-secondary">
                  <Cpu size={14} />
                  {t("home.coreStep")} · {recognitionSummary}
                </span>
                <div className="flex items-center gap-2">
                  <Badge variant={engineId === "cloud-asr" ? "info" : "success"}>
                    {engineId === "cloud-asr" ? t("home.coreCloud") : t("home.coreLocal")}
                  </Badge>
                  {activeModel && (!modelReady || activeModel.status !== "downloaded") && engineId !== "custom-command" && (
                    <button type="button" onClick={() => navigate("/models")} className="text-xs font-medium text-text-primary underline-offset-4 hover:underline">
                      {t("home.openModelManage")} →
                    </button>
                  )}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="task-asr-engine" className="mb-1.5 block text-xs font-medium text-text-secondary">{t("home.asrEngine")}</label>
                  <Select
                    id="task-asr-engine"
                    value={engineId}
                    onChange={(event) => {
                      setEngineId(event.target.value);
                      const first = models.find((model) => model.engine_id === event.target.value);
                      if (first) setModelId(first.id);
                    }}
                  >
                    {engines.map((engine) => <option key={engine} value={engine}>{engineLabels[engine] ?? engine}</option>)}
                  </Select>
                </div>
                <div>
                  <label htmlFor="task-asr-model" className="mb-1.5 block text-xs font-medium text-text-secondary">{t("home.asrModel")}</label>
                  <Select id="task-asr-model" value={modelId} onChange={(event) => setModelId(event.target.value)}>
                    {engineModels.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}
                  </Select>
                </div>
                <div>
                  <label htmlFor="task-source-language" className="mb-1.5 block text-xs font-medium text-text-secondary">{t("home.sourceLang")}</label>
                  <Select id="task-source-language" value={sourceLanguage} onChange={(event) => setSourceLanguage(event.target.value)}>
                    {availableSourceLanguages.map(({ value, labelKey }) => (
                      <option key={value} value={value}>{t(labelKey)} ({value})</option>
                    ))}
                  </Select>
                </div>
              </div>
              {engineId === "parakeet-mlx" && (
                <div className="flex items-start gap-2 rounded-[11px] border border-border-subtle bg-surface-raised/70 px-3 py-2 text-xs leading-5 text-text-secondary">
                  <Cpu size={14} className="mt-0.5 shrink-0 text-text-tertiary" />
                  <span>{t("home.parakeetNotice")}</span>
                </div>
              )}
              {["paraformer", "qwen3-asr", "firered-asr"].includes(engineId) && (
                <div className="flex items-start gap-2 rounded-[11px] border border-border-subtle bg-surface-raised/70 px-3 py-2 text-xs leading-5 text-text-secondary">
                  <Cpu size={14} className="mt-0.5 shrink-0 text-text-tertiary" />
                  <span>{t("home.sherpaNativeNotice")}</span>
                </div>
              )}
              {engineId === "cloud-asr" && (
                <div className="flex items-start gap-2 rounded-[11px] border border-border-subtle bg-surface-raised/70 px-3 py-2 text-xs leading-5 text-text-secondary">
                  <Cloud size={14} className="mt-0.5 shrink-0 text-text-tertiary" />
                  <span>{t("home.cloudAsrNotice")}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="task-source-language" className="mb-1.5 block text-xs font-medium text-text-secondary">{t("home.sourceLang")}</label>
                <Select id="task-source-language" value={sourceLanguage} onChange={(event) => setSourceLanguage(event.target.value)}>
                  {availableSourceLanguages.map(({ value, labelKey }) => (
                    <option key={value} value={value}>{t(labelKey)} ({value})</option>
                  ))}
                </Select>
              </div>
              <div className="flex items-center rounded-[11px] border border-border-subtle bg-surface-raised/60 px-3 py-2 text-xs text-text-tertiary">
                {allSelectedMediaPaired ? t("home.corePairedNotRequired") : t("home.transOnlyInfo")}
              </div>
            </div>
          )}

          {/* Subtitle Line Break */}
          <fieldset className="border-t border-border-subtle pt-4">
            <legend className="sr-only">{t("home.subtitleBreakLabel")}</legend>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-text-primary">{t("home.subtitleBreakLabel")}</p>
                <p className="mt-0.5 text-xs text-text-tertiary">{t("home.subtitleBreakHint")}</p>
              </div>
              <div className="apple-segmented grid shrink-0 grid-cols-3" role="radiogroup" aria-label={t("home.subtitleBreakLabel")}>
                {([
                  [0, "home.subtitleBreakSmart"],
                  [-1, "home.subtitleBreakUnlimited"],
                  [40, "home.subtitleBreakCustom"],
                ] as const).map(([value, labelKey]) => {
                  const isActive = value === 0
                    ? maxSubtitleChars === 0
                    : value === -1
                      ? maxSubtitleChars === -1
                      : maxSubtitleChars > 0;
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={isActive}
                      tabIndex={isActive ? 0 : -1}
                      onKeyDown={(event) => {
                        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
                        event.preventDefault();
                        const modes = [0, -1, 40] as const;
                        const currentMode = maxSubtitleChars === 0 ? 0 : maxSubtitleChars === -1 ? -1 : 40;
                        const direction = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
                        const nextIndex = (modes.indexOf(currentMode) + direction + modes.length) % modes.length;
                        const nextMode = modes[nextIndex];
                        setMaxSubtitleChars(nextMode === 40 ? customSubtitleChars : nextMode);
                        const radios = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[role='radio']");
                        requestAnimationFrame(() => radios?.[nextIndex]?.focus());
                      }}
                      onClick={() => setMaxSubtitleChars(value === 40 ? customSubtitleChars : value)}
                      className="apple-segment-btn px-2.5 py-1.5 text-xs"
                      data-testid={`subtitle-break-${value === 0 ? "smart" : value === -1 ? "unlimited" : "custom"}`}
                    >
                      {t(labelKey as "home.subtitleBreakSmart" | "home.subtitleBreakUnlimited" | "home.subtitleBreakCustom")}
                    </button>
                  );
                })}
              </div>
            </div>
            {maxSubtitleChars > 0 && (
              <div className="mt-3 flex items-center gap-2 pt-1">
                <label htmlFor="task-max-subtitle-chars" className="text-xs font-medium text-text-secondary">{t("home.subtitleBreakCustomValue")}</label>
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
                  className="h-8 w-20 text-right"
                  data-testid="subtitle-break-custom-value"
                />
                <span className="text-xs text-text-tertiary">{t("home.subtitleBreakUnit")}</span>
              </div>
            )}
          </fieldset>

          {/* Formats & Output Name */}
          <div className="grid gap-4 border-t border-border-subtle pt-4 sm:grid-cols-2">
            <div>
              <label htmlFor="task-output-format" className="mb-1.5 block text-xs font-medium text-text-secondary">{t("home.outputFormat")}</label>
              <Select id="task-output-format" value={outputFormat} onChange={(event) => setOutputFormat(event.target.value)}>
                {outputFormats.filter((format) => selectedOutputFormats.includes(format.value)).map((format) => <option key={format.value} value={format.value}>{format.label}</option>)}
              </Select>
              <div className="mt-2 flex flex-wrap gap-1.5" aria-label={t("home.outputFormats")}>
                {outputFormats.map((format) => (
                  <label key={format.value} className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border-subtle bg-surface-raised px-2.5 py-0.5 text-xs text-text-secondary">
                    <input
                      type="checkbox"
                      checked={selectedOutputFormats.includes(format.value)}
                      onChange={(event) => handleOutputFormatsChange(format.value, event.target.checked)}
                      className="h-3.5 w-3.5 accent-brand"
                    />
                    {format.label}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <label htmlFor="task-output-name" className="mb-1.5 block text-xs font-medium text-text-secondary">{t("home.outputName")}</label>
              <Input
                id="task-output-name"
                value={outputName}
                maxLength={180}
                onChange={(event) => setOutputName(event.target.value)}
                placeholder={t("home.outputNamePlaceholder")}
              />
              <p className="mt-1.5 text-[11px] text-text-tertiary">{t("home.outputNameHint")}</p>
            </div>
          </div>

          {/* Punctuation & Review Gates */}
          <div className="grid gap-2.5 border-t border-border-subtle pt-4 sm:grid-cols-2">
            <label className="flex cursor-pointer items-start gap-2.5 rounded-[12px] border border-border-subtle bg-surface-raised/60 px-3 py-2.5 text-xs text-text-secondary">
              <input
                type="checkbox"
                checked={stripChinesePunctuation}
                onChange={(event) => setStripChinesePunctuation(event.target.checked)}
                className="mt-0.5 h-4 w-4 accent-brand"
              />
              <span>
                <span className="block font-medium text-text-primary">{t("home.stripChinesePunctuation")}</span>
                <span className="mt-0.5 block leading-4 text-text-tertiary">{t("home.stripChinesePunctuationHint")}</span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-[12px] border border-border-subtle bg-surface-raised/60 px-3 py-2.5 text-xs text-text-secondary">
              <input type="checkbox" checked={reviewRequired} onChange={(event) => setReviewRequired(event.target.checked)} className="mt-0.5 h-4 w-4 accent-brand" />
              <ShieldCheck size={14} className="mt-0.5 shrink-0 text-warning" />
              <span>
                <span className="block font-medium text-text-primary">{t("home.subtitleReviewGate")}</span>
                <span className="mt-0.5 block leading-4 text-text-tertiary">{t("home.subtitleReviewGateHint")}</span>
              </span>
            </label>
            {enableDubbing && (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-[12px] border border-border-subtle bg-surface-raised/60 px-3 py-2.5 text-xs text-text-secondary sm:col-span-2">
                <input type="checkbox" checked={dubbingReview} onChange={(event) => setDubbingReview(event.target.checked)} className="mt-0.5 h-4 w-4 accent-brand" />
                <Volume2 size={14} className="mt-0.5 shrink-0 text-text-secondary" />
                <span>
                  <span className="block font-medium text-text-primary">{t("home.dubbingReviewGate")}</span>
                  <span className="mt-0.5 block leading-4 text-text-tertiary">{t("home.dubbingReviewGateHint")}</span>
                </span>
              </label>
            )}
          </div>
        </Card>
      )}

      <Modal
        open={Boolean(recipeDialog)}
        onClose={() => { if (!recipeBusy) setRecipeDialog(null); }}
        titleId="recipe-dialog-title"
        maxWidthClass="max-w-md"
        closeOnBackdrop={!recipeBusy}
        closeOnEscape={!recipeBusy}
      >
        {recipeDialog && (
          <div className="p-6">
            <h3 id="recipe-dialog-title" className="font-display text-h2 font-bold text-text-primary">
              {recipeDialog.mode === "create"
                ? t("home.recipeSaveTitle")
                : recipeDialog.mode === "rename"
                  ? t("home.recipeRenameTitle")
                  : t("home.recipeDeleteTitle")}
            </h3>
            {recipeDialog.mode === "delete" ? (
              <p className="mt-3 text-sm leading-6 text-text-secondary">
                {t("home.recipeDeleteDesc", { name: recipeDialog.recipe?.name ?? "" })}
              </p>
            ) : (
              <div className="mt-5">
                <label htmlFor="recipe-name" className="mb-2 block text-sm font-medium text-text-secondary">
                  {t("home.recipeName")}
                </label>
                <Input
                  id="recipe-name"
                  value={recipeName}
                  maxLength={80}
                  autoFocus
                  onChange={(event) => setRecipeName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && recipeName.trim() && !recipeBusy) {
                      void handleRecipeDialogConfirm();
                    }
                  }}
                  placeholder={t("home.recipeNamePlaceholder")}
                />
              </div>
            )}
            <div className="mt-6 flex justify-end gap-2.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={recipeBusy}
                onClick={() => setRecipeDialog(null)}
              >
                {t("common.cancel")}
              </Button>
              <Button
                type="button"
                variant={recipeDialog.mode === "delete" ? "danger" : "primary"}
                size="sm"
                disabled={recipeBusy || (recipeDialog.mode !== "delete" && !recipeName.trim())}
                onClick={() => void handleRecipeDialogConfirm()}
              >
                {recipeBusy
                  ? t("home.recipeSaving")
                  : recipeDialog.mode === "delete"
                    ? t("common.delete")
                    : t("common.save")}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
