import { Channel, convertFileSrc, invoke as tauriInvoke } from "@tauri-apps/api/core";
import {
  listen as tauriListen,
  type EventCallback,
  type EventName,
  type Options as EventOptions,
  type UnlistenFn,
} from "@tauri-apps/api/event";
import {
  open as tauriOpenDialog,
  save as tauriSaveDialog,
  type OpenDialogOptions,
  type OpenDialogReturn,
  type SaveDialogOptions,
} from "@tauri-apps/plugin-dialog";
import {
  openPath as tauriOpenPath,
  openUrl as tauriOpenUrl,
  revealItemInDir as tauriRevealItemInDir,
} from "@tauri-apps/plugin-opener";
import {
  exists as tauriExists,
  readDir as tauriReadDir,
  readTextFile as tauriReadTextFile,
  writeTextFile as tauriWriteTextFile,
  type DirEntry,
} from "@tauri-apps/plugin-fs";
import { getCurrentWebview, type DragDropEvent } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";

export const TASK_UPDATED_EVENT = "task-updated";
export const TASK_DELETED_EVENT = "task-deleted";
const MOCK_PREPARED_VOICE_ID = "00000000-0000-4000-8000-000000000599";

type InvokeArgs = Record<string, unknown> | undefined;

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** 窗口启动时是藏着的，页面画好首屏后调用它；没成功的话后端过几秒会兜底显示。 */
export function revealWindow(): void {
  if (!isTauriRuntime()) return;
  const appWindow = getCurrentWindow();
  void appWindow.show().then(() => appWindow.setFocus()).catch(() => undefined);
}

async function invoke<T>(command: string, args?: InvokeArgs): Promise<T> {
  if (isTauriRuntime()) {
    return tauriInvoke<T>(command, args);
  }

  if (import.meta.env.DEV) {
    return mockInvoke<T>(command, args);
  }

  throw new Error(`Tauri runtime is unavailable for command: ${command}`);
}

async function mockInvoke<T>(command: string, args?: InvokeArgs): Promise<T> {
  return mockInvokeResult(command, args) as T;
}

export async function listen<T>(
  event: EventName,
  handler: EventCallback<T>,
  options?: EventOptions,
): Promise<UnlistenFn> {
  if (isTauriRuntime()) {
    return tauriListen<T>(event, handler, options);
  }

  if (import.meta.env.DEV) {
    void handler;
    void options;
    return () => undefined;
  }

  throw new Error(`Tauri event runtime is unavailable for event: ${event}`);
}

export async function listenDragDrop(
  handler: (event: DragDropEvent) => void,
): Promise<UnlistenFn> {
  if (isTauriRuntime()) {
    return getCurrentWebview().onDragDropEvent((event) => handler(event.payload));
  }
  return () => undefined;
}

export async function openDialog<T extends OpenDialogOptions>(
  options?: T,
): Promise<OpenDialogReturn<T>> {
  if (isTauriRuntime()) {
    return tauriOpenDialog(options);
  }

  if (import.meta.env.DEV) {
    const path = mockOpenDialogPath(options);
    return (options?.multiple ? [path] : path) as OpenDialogReturn<T>;
  }

  throw new Error("Tauri dialog runtime is unavailable for open dialog");
}

export async function saveDialog(options?: SaveDialogOptions): Promise<string | null> {
  if (isTauriRuntime()) {
    return tauriSaveDialog(options);
  }

  if (import.meta.env.DEV) {
    return options?.defaultPath ?? "<HOME>/Downloads/finalsub-output.srt";
  }

  throw new Error("Tauri dialog runtime is unavailable for save dialog");
}

export type WorkspaceKey = "proofread" | "compose";
export async function recoverSettings(): Promise<{ settings: Settings; backup_path: string | null }> {
  if (!isTauriRuntime() && import.meta.env.DEV) return { settings: currentMockSettings(), backup_path: null };
  return invoke("recover_settings");
}
export async function loadWorkspaceDraft(key: WorkspaceKey): Promise<string | null> {
  if (!isTauriRuntime() && import.meta.env.DEV) return localStorage.getItem(`finalsub:workspace:${key}`);
  return invoke("load_workspace_draft", { key });
}
export async function saveWorkspaceDraft(key: WorkspaceKey, data: string): Promise<void> {
  if (!isTauriRuntime() && import.meta.env.DEV) { localStorage.setItem(`finalsub:workspace:${key}`, data); return; }
  return invoke("save_workspace_draft", { key, data });
}
export async function saveProofreadFiles(edits: Array<{ path: string; content: string; expected_content: string }>): Promise<string[]> {
  if (!isTauriRuntime() && import.meta.env.DEV) return [];
  return invoke("save_proofread_files", { edits });
}

export async function readTextFilePath(path: string): Promise<string> {
  if (isTauriRuntime()) {
    return tauriReadTextFile(path);
  }
  if (import.meta.env.DEV) {
    return mockReadTextFile(path);
  }
  throw new Error(`Browser mock cannot read local file: ${path}`);
}

export async function writeTextFilePath(path: string, contents: string): Promise<void> {
  if (isTauriRuntime()) {
    return tauriWriteTextFile(path, contents);
  }
  if (import.meta.env.DEV) {
    console.info(`[dev browser mock] writeTextFilePath(${path}, ${contents.length} bytes)`);
    return;
  }
  throw new Error(`Tauri file runtime is unavailable for path: ${path}`);
}

export async function readDirPath(path: string): Promise<DirEntry[]> {
  if (isTauriRuntime()) {
    return tauriReadDir(path);
  }
  if (import.meta.env.DEV) {
    return mockReadDir(path);
  }
  throw new Error(`Tauri file runtime is unavailable for directory: ${path}`);
}

export async function existsPath(path: string): Promise<boolean> {
  if (isTauriRuntime()) {
    return tauriExists(path);
  }
  if (import.meta.env.DEV) {
    return mockPathExists(path);
  }
  throw new Error(`Tauri file runtime is unavailable for path: ${path}`);
}

const MOCK_SUBTITLE_CONTENT = [
  "1",
  "00:00:00,000 --> 00:00:02,000",
  "FinalSub browser fixture",
  "本地优先字幕工作流",
  "",
  "2",
  "00:00:02,000 --> 00:00:04,000",
  "Translation and proofreading are ready.",
  "翻译与校对已准备就绪。",
  "",
].join("\n");

function normalizedMockPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "");
}

function mockReadDir(path: string): DirEntry[] {
  const directory = normalizedMockPath(path);
  const file = (name: string): DirEntry => ({
    name,
    isDirectory: false,
    isFile: true,
    isSymlink: false,
  });

  if (directory.endsWith("/Movies")) return [file("demo.mp4")];
  if (directory.endsWith("/Subtitles")) {
    return [file("demo.srt"), file("demo.en.srt"), file("demo.zh.srt")];
  }
  if (directory.endsWith("/FinalSub")) {
    return [file("demo.mp4"), file("demo.srt")];
  }
  return [];
}

function mockReadTextFile(path: string): string {
  const extension = normalizedMockPath(path).split(".").pop()?.toLowerCase();
  if (["srt", "vtt", "ass", "ssa", "lrc"].includes(extension ?? "")) {
    return MOCK_SUBTITLE_CONTENT;
  }
  return "";
}

function mockPathExists(path: string): boolean {
  const normalized = normalizedMockPath(path);
  if (mockReadDir(normalized).length > 0) return true;
  return /\.(srt|vtt|ass|ssa|lrc|mp4|mov|mkv|wav|mp3)$/i.test(normalized);
}

export async function openPath(path: string, openWith?: string): Promise<void> {
  if (isTauriRuntime()) {
    return tauriOpenPath(path, openWith);
  }

  if (import.meta.env.DEV) {
    console.info(`[dev browser mock] openPath(${path})`);
    return;
  }

  throw new Error(`Tauri opener runtime is unavailable for path: ${path}`);
}

export async function openUrl(url: string): Promise<void> {
  if (isTauriRuntime()) {
    return tauriOpenUrl(url);
  }
  if (import.meta.env.DEV) {
    console.info(`[dev browser mock] openUrl(${url})`);
    return;
  }
  throw new Error(`Tauri opener runtime is unavailable for URL: ${url}`);
}

export function fileAssetUrl(path: string): string {
  return isTauriRuntime() ? convertFileSrc(path) : "";
}

export async function revealItemInDir(path: string | string[]): Promise<void> {
  if (isTauriRuntime()) {
    return tauriRevealItemInDir(path);
  }

  if (import.meta.env.DEV) {
    console.info(`[dev browser mock] revealItemInDir(${Array.isArray(path) ? path.join(", ") : path})`);
    return;
  }

  throw new Error("Tauri opener runtime is unavailable for revealItemInDir");
}

function mockOpenDialogPath(options?: OpenDialogOptions): string {
  if (options?.directory) {
    return "<HOME>/FinalSub";
  }

  const extensions = options?.filters?.flatMap((filter) => filter.extensions) ?? [];
  if (extensions.some((ext) => ["mp4", "mov", "mkv", "webm", "avi", "flv", "wmv"].includes(ext))) {
    return "<HOME>/Movies/demo.mp4";
  }
  if (extensions.some((ext) => ["srt", "vtt", "ass", "ssa", "lrc"].includes(ext))) {
    return "<HOME>/Subtitles/demo.srt";
  }
  if (extensions.some((ext) => ["wav", "mp3", "m4a", "aac", "flac", "ogg", "opus"].includes(ext))) {
    return "<HOME>/Audio/demo-dub.wav";
  }
  if (extensions.includes("bin")) {
    return "<HOME>/Models/ggml-small.bin";
  }
  if (extensions.includes("onnx")) {
    return "<HOME>/Models/sensevoice.onnx";
  }
  if (extensions.includes("txt")) {
    return "<HOME>/Models/tokens.txt";
  }
  if (extensions.includes("json")) {
    return "<HOME>/Downloads/finalsub-config.json";
  }

  return "<HOME>/Downloads/finalsub-demo.file";
}

export interface ParakeetRuntimeInfo { kind: "mlx" | "native"; ready: boolean; preparing: boolean }
export async function getParakeetRuntime(): Promise<ParakeetRuntimeInfo> {
  if (!isTauriRuntime() && import.meta.env.DEV) return { kind: "mlx", ready: true, preparing: false };
  return invoke("get_parakeet_runtime");
}
export async function prepareParakeetRuntime(): Promise<ParakeetRuntimeInfo> {
  if (!isTauriRuntime() && import.meta.env.DEV) return { kind: "mlx", ready: true, preparing: false };
  return invoke("prepare_parakeet_runtime");
}
export async function cancelParakeetRuntime(): Promise<void> { return invoke("cancel_parakeet_runtime"); }

export interface AppInfo {
  version: string;
  name: string;
}

export interface AsrModelInfo {
  id: string;
  engine_id: string;
  name: string;
  description: string;
  languages: string[];
  best_for: string;
  size_mb: number | null;
  download_url: string | null;
  status: "available" | "downloading" | "downloaded" | "not-ready" | { error: string };
}

export type TtsModelFamily = "kokoro" | "vits" | "zipvoice" | "voxcpm";
export type TtsModelStatus = "ready" | "needs-consent" | "not-installed" | "incomplete";
export type TtsModelLocation = "managed" | "external";

export interface TtsVoice {
  id: string;
  sid: number;
  label: string;
  label_en: string;
  language: string;
  gender: string;
}

export interface TtsModelInfo {
  id: string;
  family: TtsModelFamily;
  name: string;
  description: string;
  languages: string[];
  size_mb: number;
  download_url: string;
  extra_download_urls: string[];
  sample_rate: number;
  default_voice_id: string;
  clone_only: boolean;
  voices: TtsVoice[];
  status: TtsModelStatus;
  path: string | null;
  location: TtsModelLocation | null;
  /** 用户亲手选的文件夹；自动找到的为 false */
  registered: boolean;
  /** 运行它要用的、用户自己电脑上的 Python；只有 VoxCPM2 有 */
  python: string | null;
  missing_files: string[];
}

export type VoiceProfileLanguage = "zh" | "en";
export type VoiceCloneEngine = "zipvoice" | "elevenlabs" | "volcengine";
export type CloudVoiceStatus = "training" | "ready" | "failed";
export type VoiceQualityVerdict = "good" | "fair" | "poor";
export type VoiceQualityIssueCode =
  | "no-speech"
  | "too-short"
  | "short-for-engine"
  | "low-snr"
  | "clipping"
  | "low-volume"
  | "low-speech-ratio"
  | "long-silence";
export type VoiceQualityIssueSeverity = "error" | "warning" | "info";

export interface VoiceQualityIssue {
  code: VoiceQualityIssueCode;
  severity: VoiceQualityIssueSeverity;
  value: number | null;
}

export interface VoiceQualityReport {
  duration_ms: number;
  speech_ms: number;
  speech_ratio: number;
  longest_silence_ms: number;
  rms_db: number;
  peak_db: number;
  clipping_ratio: number;
  snr_db: number;
  verdict: VoiceQualityVerdict;
  issues: VoiceQualityIssue[];
}

export interface VoiceProfile {
  id: string;
  name: string;
  engine: VoiceCloneEngine;
  language: VoiceProfileLanguage;
  reference_audio_path: string;
  reference_text: string;
  source_name: string | null;
  quality: VoiceQualityReport;
  provider_id: string | null;
  cloud_voice_id: string | null;
  cloud_status: CloudVoiceStatus | null;
  volc_training_times_left: number | null;
  created_at: number;
}

export interface VoiceSourceInfo {
  path: string;
  file_name: string;
  duration_ms: number;
  default_selection_ms: number;
}

export interface VoiceSubtitleCue {
  start_ms: number;
  end_ms: number;
  text: string;
}

export interface PrepareVoiceSampleRequest {
  source_path: string;
  start_ms: number;
  duration_ms: number;
  engine: VoiceCloneEngine;
  local_denoise?: boolean;
}

export interface PreparedVoiceSample {
  token: string;
  audio_path: string;
  source_name: string;
  start_ms: number;
  duration_ms: number;
  quality: VoiceQualityReport;
  can_create: boolean;
  engine: VoiceCloneEngine;
}

export interface CreateVoiceProfileRequest {
  token: string;
  name: string;
  language: VoiceProfileLanguage;
  reference_text: string;
  consent: boolean;
}

export interface CreateCloudVoiceProfileRequest {
  token: string;
  name: string;
  language: VoiceProfileLanguage;
  provider_id: string;
  consent: boolean;
  upload_consent: boolean;
  voice_id: string;
  remove_background_noise: boolean;
  enable_mss: boolean;
}

export interface LinkCloudVoiceProfileRequest {
  name: string;
  language: VoiceProfileLanguage;
  provider_id: string;
  voice_id: string;
  consent: boolean;
}

export interface RetrainCloudVoiceProfileRequest {
  id: string;
  remove_background_noise: boolean;
  enable_mss: boolean;
}

export interface CloudVoiceSummary {
  provider_id: string;
  voice_id: string;
  name: string;
  engine: "elevenlabs";
}

export interface LocalTtsSynthesisRequest {
  model_id: string;
  text: string;
  voice_id?: string;
  speed?: number;
  output_path: string;
  reference_audio_path?: string;
  reference_text?: string;
  num_steps?: number;
}

export interface TtsSynthesisResult {
  output_path: string;
  sample_rate: number;
  duration_ms: number;
}

export type TtsProviderProtocol = "openai-compatible" | "azure-speech" | "elevenlabs" | "edge-tts" | "volcengine";

export interface TtsProviderProfile {
  id: string;
  name: string;
  protocol: TtsProviderProtocol;
  endpoint: string;
  model: string;
  voice: string;
  region: string;
  resource_id: string;
  text_upload_consent: boolean;
  timeout_seconds: number;
  request_concurrency: number;
}

export interface SaveTtsProviderRequest extends Omit<TtsProviderProfile, "id"> {
  id?: string;
}

export interface CloudTtsSynthesisRequest {
  provider_id: string;
  text: string;
  voice?: string;
  speed?: number;
  output_path: string;
}

export type DubbingCueStatus = "pending" | "synthesizing" | "ready" | "overlong" | "accepted" | "failed";
export type DubbingAlignmentAction =
  | "natural"
  | "precontrolled"
  | "resynthesized"
  | "postprocessed"
  | "manual-accepted"
  | "manual-review";
export type DubbingEngineSelection =
  | { kind: "local"; model_id: string }
  | { kind: "cloud"; provider_id: string };

export interface DubbingRunConfig {
  engine: DubbingEngineSelection;
  voice: string;
  global_speed: number;
  local_concurrency: number;
  reference_audio_path: string | null;
  reference_text: string | null;
  num_steps: number | null;
}

export interface DubbingCue {
  index: number;
  start_ms: number;
  end_ms: number;
  text: string;
  status: DubbingCueStatus;
  overlap: boolean;
  voice_id: string | null;
  synthesized_ms: number | null;
  applied_speed: number | null;
  slot_ms: number;
  ratio: number | null;
  estimated_ms: number | null;
  planned_speed: number | null;
  alignment_action: DubbingAlignmentAction | null;
  resynthesized: boolean;
  wav_path: string | null;
  /** wav_path 是用哪个声音念的 */
  audio_voice: string | null;
  /** 是第几个人说的，从 0 起；没区分过是空的 */
  speaker: number | null;
  error: string | null;
}

/** 原声里的一个人。声音按来源分开记（local:模型 / cloud:服务），空字符串表示跟着整体声音走 */
export interface DubbingSpeaker {
  gender: "female" | "male" | null;
  voices: Record<string, string>;
}

export interface DubbingRateCalibration {
  total_estimated_ms: number;
  total_measured_equivalent_ms: number;
}

export interface UpdateDubbingCueRequest {
  session_id: string;
  cue_index: number;
  text?: string;
  voice_id?: string;
  speaker?: number;
}

/** 双语字幕念哪一半：上面一行、下面一行，或都念 */
export type SpokenHalf = "upper" | "lower" | "both";

export interface DubbingSession {
  version: number;
  id: string;
  subtitle_path: string;
  subtitle_hash: string;
  video_path: string | null;
  cues: DubbingCue[];
  last_config: DubbingRunConfig | null;
  output_path: string | null;
  created_at: string;
  updated_at: string;
  source_changed: boolean;
  subtitle_dirty: boolean;
  calibrations: Record<string, DubbingRateCalibration>;
  /** 只有双语字幕才有：上下各是什么语言（分不清时为空），现在念哪一半 */
  bilingual: { upper: string; lower: string; spoken: SpokenHalf } | null;
  /** 原声里有哪些人；空的是还没区分过 */
  speakers: DubbingSpeaker[];
}

export interface DubbingSubtitleWriteResult {
  session: DubbingSession;
  backup_path: string;
}

export interface DubbingSynthesizeCueRequest {
  session_id: string;
  cue_index: number;
  engine: DubbingEngineSelection;
  /** 这一句用的声音 */
  voice: string;
  overall_voice: string;
  global_speed: number;
  local_concurrency?: number;
  reference_audio_path?: string;
  reference_text?: string;
  num_steps?: number;
}

export type TranslationContentMode =
  | "target-only"
  | "source-and-target"
  | "target-and-source";

export type PipelineStageKind =
  | "transcribe"
  | "translate"
  | "subtitle-review"
  | "dub"
  | "dubbing-review"
  | "compose"
  | "done";

export type PipelineStageStatus =
  | "pending"
  | "running"
  | "review"
  | "done"
  | "skipped"
  | "error";

export interface PipelineStage {
  kind: PipelineStageKind;
  status: PipelineStageStatus;
  progress: number;
  message: string;
  started_at: string | null;
  completed_at: string | null;
  error: string | null;
}

export interface PipelineDubbingConfig {
  engine: "local" | "cloud";
  model_or_provider_id: string;
  voice: string;
  global_speed: number;
  local_concurrency: number;
  reference_audio_path?: string;
  reference_text?: string;
  num_steps?: number;
  /** 不同的人用不同的声音 */
  by_speaker?: boolean;
  /** 有几个人说话；不填就自动判断 */
  people?: number;
}

/** 双语字幕里外文（拉丁字母）那一行放哪：照字幕文件的先后、上面、下面 */
export type LatinPosition = "as-written" | "above" | "below";

export interface SubtitleStyle {
  /** 长度按多高的画面写，现在都是 720；0 是旧样式：单语按 288，双语按 720 */
  canvas_height: number;
  font_name: string;
  font_size: number;
  bold: boolean;
  letter_spacing: number;
  font_color: string;
  outline_color: string;
  outline_width: number;
  /** 阴影离文字多远 */
  shadow: number;
  /** 阴影有多柔和，0 是硬边 */
  shadow_blur: number;
  shadow_color: string;
  background_color: string;
  opaque_background: boolean;
  background_padding: number;
  alignment: number;
  margin_v: number;
  latin_position: LatinPosition;
  /** 外文那一行的大小，占 font_size 的百分之几 */
  latin_scale: number;
  /** 留空就和正文同色 */
  latin_color: string;
  /** 两种语言之间多空出来的距离 */
  line_gap: number;
}

export interface SubtitleStylePreset {
  id: string;
  name: string;
  style: SubtitleStyle;
  created_at: string;
  updated_at: string;
}

export interface SaveSubtitleStylePresetRequest {
  id?: string;
  name: string;
  style: SubtitleStyle;
}

export interface PipelineComposeConfig {
  soft_subtitle: boolean;
  audio_mode: "keep" | "replace" | "mix" | "add-track";
  encoder_mode: "auto" | "cpu" | "hardware";
  style?: SubtitleStyle;
}

export interface PipelineConfig {
  enable_dubbing: boolean;
  enable_compose: boolean;
  subtitle_review: boolean;
  dubbing_review: boolean;
  dubbing?: PipelineDubbingConfig;
  compose?: PipelineComposeConfig;
  stages?: PipelineStage[];
  current_stage?: PipelineStageKind | null;
  subtitle_output_path?: string | null;
  dubbing_session_id?: string | null;
  dubbed_audio_path?: string | null;
  final_video_path?: string | null;
}

export interface Task {
  id: string;
  task_type: string;
  status: string;
  media_path: string;
  provided_subtitle_path: string | null;
  media_name: string;
  engine_id: string;
  model_id: string;
  source_language: string | null;
  target_language: string | null;
  translation_content_mode: TranslationContentMode;
  output_format: string;
  output_formats?: string[];
  output_name: string | null;
  strip_chinese_punctuation: boolean;
  review_required: boolean;
  max_subtitle_chars: number;
  reviewed_at: string | null;
  pipeline: PipelineConfig | null;
  progress: number;
  status_message: string;
  output_path: string | null;
  output_paths?: string[];
  quality_report?: QualityReport | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface QualityCue { start_ms: number; end_ms: number; source: string; target?: string | null; }
export interface QualityIssue { cue_index: number; start_ms: number; end_ms: number; code: string; value: number; }
/** speech_checked：原声已经听过，“有没有漏掉的话”是查过的结论 */
export interface QualityReport { cue_count: number; affected_cues: number; issues: QualityIssue[]; speech_checked?: boolean; }
/** 有人说话、却没有字幕。cue_index 是它前面那条字幕，start_ms/end_ms 是空缺的这段时间 */
export const MISSED_SPEECH = "missed-speech";
export interface TaskReviewSource { source_path: string; target_path: string | null; source_content: string; target_content: string | null; version: string; media_path: string | null; source_language: string; target_language: string; }
export function inspectSubtitleQuality(cues: QualityCue[], sourceLanguage: string, targetLanguage: string, mediaPath?: string): Promise<QualityReport> {
  return invoke("inspect_subtitle_quality", { cues, sourceLanguage, targetLanguage, mediaPath: mediaPath || null });
}
export const SPEECH_CHECK_PROGRESS_EVENT = "speech-check-progress";
export interface SpeechCheckProgress { media_path: string; heard_seconds: number; }
/** 把视频的原声听一遍，之后检查字幕时就能查出漏掉的话 */
export function checkMissedSpeech(mediaPath: string): Promise<void> {
  return invoke("check_missed_speech", { mediaPath });
}
export function cancelMissedSpeechCheck(): Promise<void> {
  return invoke("cancel_missed_speech_check");
}
export function getTaskReviewSource(taskId: string): Promise<TaskReviewSource> {
  return invoke("get_task_review_source", { taskId });
}
export function publishTaskReview(taskId: string, cues: QualityCue[], expectedVersion: string): Promise<string> {
  return invoke("publish_task_review", { taskId, cues, expectedVersion });
}
export function repairSubtitleTranslation(text: string, sourceLanguage: string, targetLanguage: string): Promise<string> {
  return invoke("repair_subtitle_translation", { text, sourceLanguage, targetLanguage });
}

export interface TaskDeletedPayload {
  task_id: string;
}

export type LogLevel = "info" | "warn" | "error";

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
  task_id?: string | null;
  project_id?: string | null;
}

export interface LogQuery {
  date?: string;
  limit?: number;
  levels?: LogLevel[];
  project_id?: string;
  task_id?: string;
}

export interface AudioExtractPlan {
  ffmpeg_bin: string;
  args: string[];
  input: string;
  output: string;
}

export async function getAppInfo(): Promise<AppInfo> {
  return invoke("get_app_info");
}

export async function listAsrModels(): Promise<AsrModelInfo[]> {
  return invoke("list_asr_models");
}

export async function scanModels(): Promise<AsrModelInfo[]> {
  return invoke("scan_models");
}

export async function listTtsModels(): Promise<TtsModelInfo[]> {
  return invoke("list_tts_models");
}

export async function listVoiceProfiles(): Promise<VoiceProfile[]> {
  return invoke("list_voice_profiles");
}

export async function inspectVoiceSource(sourcePath: string): Promise<VoiceSourceInfo> {
  return invoke("inspect_voice_source", { sourcePath });
}

export async function listVoiceSubtitleCues(sourcePath: string): Promise<VoiceSubtitleCue[]> {
  return invoke("list_voice_subtitle_cues", { sourcePath });
}

/** 声音的起伏，每秒 20 个 0–255 的点；很长的素材只有前半小时 */
export async function voiceWaveform(sourcePath: string): Promise<number[]> {
  return invoke("voice_waveform", { sourcePath });
}

export async function saveVoiceRecording(dataBase64: string, mimeType: string): Promise<string> {
  return invoke("save_voice_recording", { dataBase64, mimeType });
}

export async function discardVoiceRecording(path: string): Promise<void> {
  return invoke("discard_voice_recording", { path });
}

export async function prepareVoiceSample(
  request: PrepareVoiceSampleRequest,
): Promise<PreparedVoiceSample> {
  return invoke("prepare_voice_sample", { request });
}

export async function discardPreparedVoiceSample(token: string): Promise<void> {
  return invoke("discard_prepared_voice_sample", { token });
}

export async function createVoiceProfile(
  request: CreateVoiceProfileRequest,
): Promise<VoiceProfile> {
  return invoke("create_voice_profile", { request });
}

export async function createCloudVoiceProfile(
  request: CreateCloudVoiceProfileRequest,
): Promise<VoiceProfile> {
  return invoke("create_cloud_voice_profile", { request });
}

export async function listCloudVoices(providerId: string): Promise<CloudVoiceSummary[]> {
  return invoke("list_cloud_voices", { providerId });
}

export async function linkCloudVoiceProfile(
  request: LinkCloudVoiceProfileRequest,
): Promise<VoiceProfile> {
  return invoke("link_cloud_voice_profile", { request });
}

export async function deleteCloudVoiceRemote(id: string): Promise<void> {
  return invoke("delete_cloud_voice_remote", { id });
}

export async function refreshCloudVoiceStatus(id: string): Promise<VoiceProfile> {
  return invoke("refresh_cloud_voice_status", { id });
}

export async function retrainCloudVoiceProfile(
  request: RetrainCloudVoiceProfileRequest,
): Promise<VoiceProfile> {
  return invoke("retrain_cloud_voice_profile", { request });
}

export async function renameVoiceProfile(id: string, name: string): Promise<VoiceProfile> {
  return invoke("rename_voice_profile", { id, name });
}

export async function removeVoiceProfile(id: string): Promise<void> {
  return invoke("remove_voice_profile", { id });
}

export async function exportVoiceProfile(id: string, outputPath: string): Promise<string> {
  return invoke("export_voice_profile", { id, outputPath });
}

/** 用这个音色念一句话，返回念好的音频 */
export async function previewVoiceProfile(id: string, text: string): Promise<TtsSynthesisResult> {
  return invoke("preview_voice_profile", { id, text });
}

export async function importVoiceProfile(inputPath: string): Promise<VoiceProfile> {
  return invoke("import_voice_profile", { inputPath });
}

export async function downloadTtsModel(modelId: string): Promise<void> {
  return invoke("download_tts_model", { modelId });
}

export async function cancelTtsModelDownload(modelId: string): Promise<boolean> {
  return invoke("cancel_tts_model_download", { modelId });
}

export async function deleteTtsModel(modelId: string): Promise<void> {
  return invoke("delete_tts_model", { modelId });
}

export async function registerTtsModelPath(
  modelId: string,
  sourcePath: string,
): Promise<TtsModelInfo> {
  return invoke("register_tts_model_path", { modelId, sourcePath });
}

export async function allowTtsPython(modelId: string, python: string): Promise<TtsModelInfo> {
  return invoke("allow_tts_python", { modelId, python });
}

export async function forgetTtsModelPath(modelId: string): Promise<void> {
  return invoke("forget_tts_model_path", { modelId });
}

export async function setTtsModelsRoot(modelsRoot: string): Promise<TtsModelInfo[]> {
  return invoke("set_tts_models_root", { modelsRoot });
}

export async function synthesizeLocalTts(
  generationId: string,
  request: LocalTtsSynthesisRequest,
): Promise<TtsSynthesisResult> {
  return invoke("synthesize_local_tts", { generationId, request });
}

export async function cancelLocalTts(generationId: string): Promise<boolean> {
  return invoke("cancel_local_tts", { generationId });
}

export async function releaseLocalTtsBatchWorkers(): Promise<void> {
  return invoke("release_local_tts_batch_workers");
}

export async function listTtsProviders(): Promise<TtsProviderProfile[]> {
  return invoke("list_tts_providers");
}

export async function saveTtsProvider(
  request: SaveTtsProviderRequest,
): Promise<TtsProviderProfile> {
  return invoke("save_tts_provider", { request });
}

export async function deleteTtsProvider(providerId: string): Promise<void> {
  return invoke("delete_tts_provider", { providerId });
}

export async function synthesizeCloudTts(
  generationId: string,
  request: CloudTtsSynthesisRequest,
): Promise<TtsSynthesisResult> {
  return invoke("synthesize_cloud_tts", { generationId, request });
}

export async function testTtsProvider(providerId: string): Promise<TtsSynthesisResult> {
  return invoke("test_tts_provider", { providerId });
}

export async function createDubbingSession(
  subtitlePath: string,
  videoPath?: string,
): Promise<DubbingSession> {
  return invoke("create_dubbing_session", { subtitlePath, videoPath });
}

export interface DubbingSessionSummary {
  id: string;
  subtitle_path: string;
  video_path: string | null;
  total_cues: number;
  ready_cues: number;
  overlong_cues: number;
  failed_cues: number;
  output_path: string | null;
  created_at: string;
  updated_at: string;
  disk_bytes: number;
}

export async function getDubbingSession(sessionId: string): Promise<DubbingSession> {
  return invoke("get_dubbing_session", { sessionId });
}

export async function listDubbingSessions(): Promise<DubbingSessionSummary[]> {
  return invoke("list_dubbing_sessions");
}

export async function deleteDubbingSession(sessionId: string): Promise<void> {
  return invoke("delete_dubbing_session", { sessionId });
}

export async function updateDubbingCue(
  request: UpdateDubbingCueRequest,
): Promise<DubbingSession> {
  return invoke("update_dubbing_cue", { request });
}

export async function setDubbingSpokenHalf(sessionId: string, spoken: SpokenHalf): Promise<DubbingSession> {
  return invoke("set_dubbing_spoken_half", { sessionId, spoken });
}

export const DUBBING_SPEAKERS_PROGRESS_EVENT = "dubbing-speakers-progress";
export interface DubbingSpeakersProgress { session_id: string; progress: number; }
/** 听一遍原声，分清每句是谁说的，并给每个人配好声音。people 是有几个人，不知道就不填 */
export async function distinguishDubbingSpeakers(
  sessionId: string,
  engine: DubbingEngineSelection,
  voice: string,
  people?: number,
): Promise<DubbingSession> {
  return invoke("distinguish_dubbing_speakers", { sessionId, engine, voice, people: people ?? null });
}

export async function cancelDistinguishDubbingSpeakers(): Promise<void> {
  return invoke("cancel_distinguish_dubbing_speakers");
}

/** 换了配音模型，给每个人在新模型里也配上声音 */
export async function castDubbingSpeakers(sessionId: string, engine: DubbingEngineSelection, voice: string): Promise<DubbingSession> {
  return invoke("cast_dubbing_speakers", { sessionId, engine, voice });
}

/** 给一个人换声音；voice 是空的就跟着整体声音走 */
export async function setDubbingSpeakerVoice(
  sessionId: string,
  speaker: number,
  engine: DubbingEngineSelection,
  voice: string,
): Promise<DubbingSession> {
  return invoke("set_dubbing_speaker_voice", { sessionId, speaker, engine, voice });
}

/** 区分说话人用的声纹模型，第一次用时下载；进度走 model-download-updated 事件 */
export const SPEAKER_MODEL_ID = "speaker-voiceprint";
export interface SpeakerModelInfo { id: string; size_bytes: number; installed: boolean; download_url: string; }
export async function speakerModelInfo(): Promise<SpeakerModelInfo> {
  return invoke("speaker_model_info");
}
export async function downloadSpeakerModel(): Promise<void> {
  return invoke("download_speaker_model");
}
export async function cancelSpeakerModelDownload(): Promise<void> {
  return invoke("cancel_speaker_model_download");
}
export async function deleteSpeakerModel(): Promise<void> {
  return invoke("delete_speaker_model");
}

export async function exportDubbingSubtitle(
  sessionId: string,
  outputPath: string,
): Promise<string> {
  return invoke("export_dubbing_subtitle", { sessionId, outputPath });
}

export async function writeBackDubbingSubtitle(
  sessionId: string,
): Promise<DubbingSubtitleWriteResult> {
  return invoke("write_back_dubbing_subtitle", { sessionId });
}

export async function synthesizeDubbingCue(
  generationId: string,
  request: DubbingSynthesizeCueRequest,
): Promise<DubbingSession> {
  return invoke("synthesize_dubbing_cue", { generationId, request });
}

export async function acceptDubbingOverflow(
  generationId: string,
  sessionId: string,
  cueIndex: number,
): Promise<DubbingSession> {
  return invoke("accept_dubbing_overflow", { generationId, sessionId, cueIndex });
}

export async function exportDubbingAudio(
  generationId: string,
  sessionId: string,
  outputPath: string,
): Promise<DubbingSession> {
  return invoke("export_dubbing_audio", { generationId, sessionId, outputPath });
}

export async function discoverBatchInputs(
  paths: string[],
  taskType: string,
  recursive = true,
): Promise<string[]> {
  return invoke("discover_batch_inputs", { paths, taskType, recursive });
}

export interface MixedBatchInputs {
  media: string[];
  subtitles: string[];
}

export async function discoverMixedBatchInputs(
  paths: string[],
  recursive = true,
): Promise<MixedBatchInputs> {
  return invoke("discover_mixed_batch_inputs", { paths, recursive });
}

export async function deleteModel(modelId: string): Promise<void> {
  return invoke("delete_model", { modelId });
}

export async function importLocalModel(
  modelId: string,
  sourcePath: string,
  expectedSha256?: string,
): Promise<void> {
  return invoke("import_local_model", { modelId, sourcePath, expectedSha256 });
}

export async function importSensevoiceModel(
  modelOnnxPath: string,
  tokensPath: string,
): Promise<void> {
  return invoke("import_sensevoice_model", { modelOnnxPath, tokensPath });
}

export interface EmbeddedSubtitleStream {
  sub_index: number;
  codec: string;
  language: string | null;
}

export async function listEmbeddedSubtitles(
  videoPath: string,
): Promise<EmbeddedSubtitleStream[]> {
  return invoke("list_embedded_subtitles", { videoPath });
}

export async function extractEmbeddedSubtitle(
  videoPath: string,
  subIndex: number,
  outputPath: string,
): Promise<string> {
  return invoke("extract_embedded_subtitle", { videoPath, subIndex, outputPath });
}

export async function getModelStatus(modelId: string): Promise<AsrModelInfo | null> {
  return invoke("get_model_status", { modelId });
}

export interface CreateTaskRequest {
  task_type: string;
  media_path: string;
  provided_subtitle_path?: string;
  engine_id: string;
  model_id: string;
  source_language?: string;
  target_language?: string;
  translation_content_mode?: TranslationContentMode;
  output_format?: string;
  output_formats?: string[];
  output_name?: string;
  strip_chinese_punctuation?: boolean;
  review_required?: boolean;
  max_subtitle_chars?: number;
  pipeline?: PipelineConfig;
}

export interface TaskRecipeSnapshot {
  task_type: string;
  engine_id: string;
  model_id: string;
  source_language: string;
  target_language: string;
  translation_content_mode: TranslationContentMode;
  output_format: string;
  output_formats?: string[];
  output_name: string;
  strip_chinese_punctuation: boolean;
  review_required: boolean;
  max_subtitle_chars: number;
  pipeline?: TaskRecipePipelineSnapshot;
}

export interface TaskRecipePipelineSnapshot {
  enable_dubbing: boolean;
  enable_compose: boolean;
  subtitle_review: boolean;
  dubbing_review: boolean;
  /** voice 是“我的音色”里的一个，下面的 id 就是它的 id */
  dubbing_engine: "local" | "cloud" | "voice";
  dubbing_model_or_provider_id: string;
  dubbing_voice: string;
  dubbing_speed: number;
  local_concurrency: number;
  dubbing_by_speaker?: boolean;
  dubbing_people?: number | null;
  compose_soft_subtitle: boolean;
  compose_audio_mode: "keep" | "replace" | "mix" | "add-track";
  compose_encoder_mode: "auto" | "cpu" | "hardware";
  compose_style?: SubtitleStyle;
}

export interface TaskRecipe {
  id: string;
  name: string;
  snapshot: TaskRecipeSnapshot;
  created_at: string;
  updated_at: string;
}

export interface SaveTaskRecipeRequest {
  id?: string;
  name: string;
  snapshot: TaskRecipeSnapshot;
}

export async function createTask(req: CreateTaskRequest): Promise<Task> {
  return invoke("create_task", { req });
}

export async function createTasks(requests: CreateTaskRequest[]): Promise<Task[]> {
  return invoke("create_tasks", { requests });
}

export async function listTasks(): Promise<Task[]> {
  return invoke("list_tasks");
}

export async function listTaskRecipes(): Promise<TaskRecipe[]> {
  return invoke("list_task_recipes");
}

export async function saveTaskRecipe(request: SaveTaskRecipeRequest): Promise<TaskRecipe> {
  return invoke("save_task_recipe", { request });
}

export async function deleteTaskRecipe(recipeId: string): Promise<string> {
  return invoke("delete_task_recipe", { recipeId });
}

export async function listSubtitleStylePresets(): Promise<SubtitleStylePreset[]> {
  return invoke("list_subtitle_style_presets");
}

export async function saveSubtitleStylePreset(
  request: SaveSubtitleStylePresetRequest,
): Promise<SubtitleStylePreset> {
  return invoke("save_subtitle_style_preset", { request });
}

export async function deleteSubtitleStylePreset(presetId: string): Promise<string> {
  return invoke("delete_subtitle_style_preset", { presetId });
}

export async function reorderSubtitleStylePresets(
  orderedIds: string[],
): Promise<SubtitleStylePreset[]> {
  return invoke("reorder_subtitle_style_presets", { orderedIds });
}

export async function approveTask(taskId: string): Promise<Task> {
  return invoke("approve_task", { taskId });
}

export async function approveTasks(taskIds: string[]): Promise<Task[]> {
  return invoke("approve_tasks", { taskIds });
}

export async function deleteTask(taskId: string): Promise<string> {
  return invoke("delete_task", { taskId });
}

export async function deleteTasks(taskIds: string[]): Promise<string[]> {
  return invoke("delete_tasks", { taskIds });
}

export async function cancelTask(taskId: string): Promise<Task> {
  return invoke("cancel_task", { taskId });
}

export async function pauseTask(taskId: string): Promise<Task> {
  return invoke("pause_task", { taskId });
}

export async function resumeTask(taskId: string): Promise<Task> {
  return invoke("resume_task", { taskId });
}

export async function retryTask(taskId: string): Promise<Task> {
  return invoke("retry_task", { taskId });
}

export async function getTaskLogs(taskId: string): Promise<string> {
  return invoke("get_task_logs", { taskId });
}

export async function getLogs(query: LogQuery = {}): Promise<LogEntry[]> {
  return invoke("get_logs", { query });
}

export async function getLogDates(): Promise<string[]> {
  return invoke("get_log_dates");
}

export async function clearLogs(projectId?: string): Promise<void> {
  return invoke("clear_logs", { projectId: projectId ?? null });
}

export async function addLog(
  level: LogLevel,
  message: string,
  taskId?: string,
  projectId?: string,
): Promise<LogEntry> {
  return invoke("add_log", {
    level,
    message,
    taskId: taskId ?? null,
    projectId: projectId ?? null,
  });
}

export async function normalizeSrt(srtContent: string): Promise<string> {
  return invoke("normalize_srt", { srtContent });
}

export async function extractAudioPlan(
  videoPath: string,
  outputPath: string
): Promise<AudioExtractPlan> {
  return invoke("extract_audio_plan", { videoPath, outputPath });
}

export async function extractAudio(videoPath: string, outputPath: string): Promise<string> {
  return invoke("extract_audio", { videoPath, outputPath });
}

export interface BurnSubtitleRequest extends SubtitleStyle {
  video_path: string;
  subtitle_path: string;
  output_path: string;
  crf?: number;
  preset?: string;
  encoder_mode?: "auto" | "cpu" | "hardware";
  soft_subtitle?: boolean;
  audio_path?: string;
  audio_mode?: "keep" | "replace" | "mix" | "add-track";
  subtitle_language?: string;
  subtitle_title?: string;
  audio_language?: string;
  audio_title?: string;
}

export type VideoEncoderMode = "auto" | "cpu" | "hardware";

export interface VideoEncoderInfo {
  available: boolean;
  encoder_id?: string;
  encoder_label?: string;
  rate_mode?: "cq" | "bitrate";
  platform_supported: boolean;
}

export async function getVideoEncoderInfo(): Promise<VideoEncoderInfo> {
  return invoke("get_video_encoder_info");
}

export async function burnSubtitle(req: BurnSubtitleRequest): Promise<string> {
  return invoke("burn_subtitle", { req });
}

export async function cancelBurnSubtitle(burnId: string): Promise<void> {
  return invoke("cancel_burn_subtitle", { burnId });
}

/** 成片会画出来的字幕：断行和双语判断与渲染一致，每一项是一种语言。 */
export interface RenderedSubtitle {
  bilingual: boolean;
  cues: Array<{ start_ms: number; end_ms: number; lines: string[] }>;
}

/** 样式和画面宽高比决定一行放得下多少字、两种语言谁在上；不给 `aspect` 按 16:9 算。 */
export async function getRenderedSubtitle(subtitlePath: string, style: SubtitleStyle, aspect?: number): Promise<RenderedSubtitle> {
  return invoke("get_rendered_subtitle", { subtitlePath, style, aspect });
}

/** 目标已存在时返回带编号的新名字，成片从不覆盖已有文件。 */
export async function freeOutputPath(path: string): Promise<string> {
  return invoke("free_output_path", { path });
}

export interface VideoMetadata {
  duration_seconds: number;
  duration_string: string;
  width: number;
  height: number;
  fps: number;
  codec: string;
  audio_codec?: string;
  audio_sample_rate?: number;
  audio_channels?: number;
  audio_tracks: number;
}

export async function getVideoMetadata(videoPath: string): Promise<VideoMetadata> {
  return invoke("get_video_metadata", { videoPath });
}

export async function convertSubtitleOpencc(srtContent: string, config: string): Promise<string> {
  return invoke("convert_subtitle_opencc", { srtContent, config });
}

export async function convertStringsOpencc(texts: string[], config: string): Promise<string[]> {
  return invoke("convert_strings_opencc", { texts, config });
}

export async function generateSubtitlePreview(req: BurnSubtitleRequest): Promise<string> {
  return invoke("generate_subtitle_preview", { req });
}

export async function getFfmpegVersion(): Promise<string> {
  return invoke("get_ffmpeg_version");
}

export interface TranscribeRequest {
  audio_path: string;
  output_path: string;
  model_id: string;
  language?: string;
}

export async function transcribeAudio(req: TranscribeRequest): Promise<string> {
  return invoke("transcribe_audio", { req });
}

export interface TranscribeParakeetRequest {
  audio_path: string;
  output_path: string;
  language?: string;
}

export async function transcribeParakeet(req: TranscribeParakeetRequest): Promise<string> {
  return invoke("transcribe_parakeet", { req });
}

export interface TranslationProvider {
  id: string;
  name: string;
  provider_type: string;
  is_ai: boolean;
  implemented: boolean;
  requires_api_key: boolean;
  requires_endpoint: boolean;
  requires_model: boolean;
  secret_fields: string[];
  default_endpoint: string;
}

export interface TranslateRequest {
  text: string;
  source_language: string;
  target_language: string;
  provider: string;
  api_key?: string;
  api_url?: string;
  model_name?: string;
  secret_fields?: Record<string, string>;
  system_prompt?: string;
  user_prompt?: string;
  proxy_url?: string;
  custom_headers?: Record<string, string>;
  custom_body?: Record<string, unknown>;
  structured_output?: TranslationStructuredOutputMode;
  response_json_schema?: Record<string, unknown>;
  glossary_prompt?: string;
  enable_thinking?: boolean;
}

export interface TranslateResponse {
  translated_text: string;
  provider: string;
  success: boolean;
  error?: string;
  thinking_enabled?: boolean;
}

export async function listTranslationProviders(): Promise<TranslationProvider[]> {
  return invoke("list_translation_providers");
}

export async function listTranslationModels(
  providerId: string,
  endpoint: string,
  customHeaders?: Record<string, string>,
  apiKey?: string,
  secretFieldsOverride?: Record<string, string>,
): Promise<string[]> {
  return invoke("list_translation_models", {
    providerId,
    endpoint,
    customHeaders,
    apiKey: apiKey?.trim() || undefined,
    secretFieldsOverride,
  });
}

export interface OptimizeSubtitlePromptRequest {
  provider: string;
  prompt: string;
  system_prompt?: string;
  expect_json?: boolean;
}

export async function optimizeSubtitlePrompt(
  req: OptimizeSubtitlePromptRequest,
): Promise<TranslateResponse> {
  return invoke("optimize_subtitle_prompt", { req });
}

export async function testTranslation(req: TranslateRequest): Promise<TranslateResponse> {
  return invoke("test_translation", { req });
}

export async function testTranslationProxy(proxyUrl: string, targetUrl: string): Promise<string> {
  return invoke("test_translation_proxy", { proxyUrl, targetUrl });
}

export type CloudAsrProtocol = "openai-compatible" | "elevenlabs" | "deepgram" | "gladia" | "volcengine" | "tencent" | "aliyun" | "xfyun";

export interface CloudAsrProfile {
  id: string;
  name: string;
  protocol: CloudAsrProtocol;
  endpoint: string;
  model: string;
  upload_consent: boolean;
  timeout_seconds: number;
  retry_times: number;
  request_concurrency: number;
  request_interval_ms: number;
}

export interface CloudAsrConnectionTestResult {
  provider: string;
  model: string;
  elapsed_ms: number;
  detected_speech: boolean;
}

export async function testCloudAsrConnection(
  profileId: string,
): Promise<CloudAsrConnectionTestResult> {
  return invoke("test_cloud_asr_connection", { profileId });
}

export type TranslationStructuredOutputMode = "disabled" | "json_object" | "json_schema";

export interface TranslationGlossaryEntry {
  id: string;
  source: string;
  target: string;
  note: string;
}

export interface TranslationGlossary {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  order: number;
  entries: TranslationGlossaryEntry[];
}

export interface Settings {
  language: string;
  language_auto: boolean;
  asr_engine: string;
  cloud_asr_protocol: CloudAsrProtocol;
  cloud_asr_endpoint: string;
  cloud_asr_model: string;
  cloud_asr_upload_consent: boolean;
  cloud_asr_timeout_seconds: number;
  cloud_asr_retry_times: number;
  cloud_asr_request_concurrency: number;
  cloud_asr_request_interval_ms: number;
  cloud_asr_active_profile_id: string;
  cloud_asr_profiles: CloudAsrProfile[];
  storage_root: string;
  models_path: string;
  parakeet_models_path: string;
  max_concurrent_tasks: number;
  prevent_sleep_during_tasks: boolean;
  subtitle_output_format: string;
  source_language: string;
  target_language: string;
  translate_provider: string;
  translate_fallback_providers?: string[];
  translate_endpoints: Record<string, string>;
  translate_models: Record<string, string>;
  translate_retry_times: number;
  translate_system_prompts: Record<string, string>;
  translate_user_prompts: Record<string, string>;
  translate_custom_headers: Record<string, Record<string, string>>;
  translate_custom_body: Record<string, Record<string, unknown>>;
  translate_structured_output: Record<string, TranslationStructuredOutputMode>;
  translate_echo_anchoring: Record<string, boolean>;
  translate_enable_thinking: Record<string, boolean>;
  translation_glossaries: TranslationGlossary[];
  translate_batch_size: number;
  translate_concurrency: number;
  translate_request_interval_ms: number;
  proxy_enabled: boolean;
  proxy_url: string;
  use_vad: boolean;
  vad_threshold: number;
  vad_min_speech_duration_ms: number;
  vad_min_silence_duration_ms: number;
  vad_max_speech_duration_s: number;
  vad_speech_pad_ms: number;
  vad_samples_overlap: number;
  check_update_on_startup: boolean;
  use_custom_temp_dir: boolean;
  custom_temp_dir: string;
  whisper_command: string;
  max_context: number;
  enable_telemetry: boolean;
}

export type StoragePathSource = "unified-root" | "override" | "system-default";

export interface ResolvedStoragePath {
  path: string;
  source: StoragePathSource;
}

export interface StorageLayout {
  storage_root: string;
  /** 出厂默认位置；把单独指定过的目录改回它，就重新跟随统一位置 */
  default_models_path: string;
  default_parakeet_models_path: string;
  whisper_models: ResolvedStoragePath;
  parakeet_models: ResolvedStoragePath;
  tts_models: ResolvedStoragePath;
  temp_files: ResolvedStoragePath;
}

export interface PowerSaveStatus {
  enabled: boolean;
  active: boolean;
  active_count: number;
  last_error: string | null;
}

export async function getSettings(): Promise<Settings> {
  return invoke("get_settings");
}

/** 官方停用了用户在用的模型，后端已换成官方推荐的替代 */
export interface ModelReplacement {
  service: "translation" | "asr" | "tts";
  from: string;
  to: string;
}

export async function takeModelReplacements(): Promise<ModelReplacement[]> {
  return invoke("take_model_replacements");
}

export interface StorageUsageReport {
  temp_audio_bytes: number;
  temp_audio_files: number;
  backup_bytes: number;
  backup_dirs: number;
  dubbing_sessions_bytes: number;
  dubbing_sessions_count: number;
  total_reclaimable_bytes: number;
}

export interface CleanupResult {
  freed_bytes: number;
  removed_files: number;
}

export async function getStorageLayout(): Promise<StorageLayout> {
  return invoke("get_storage_layout");
}

export async function inspectStorageUsage(): Promise<StorageUsageReport> {
  return invoke("inspect_storage_usage");
}

export async function cleanupTempFiles(): Promise<CleanupResult> {
  return invoke("cleanup_temp_files");
}

export async function getPowerSaveStatus(): Promise<PowerSaveStatus> {
  return invoke("get_power_save_status");
}

export async function saveSettingsCmd(newSettings: Settings): Promise<Settings> {
  return invoke("save_settings_cmd", { newSettings });
}

export async function resetSettings(): Promise<Settings> {
  return invoke("reset_settings");
}

export async function exportConfig(): Promise<string> {
  return invoke("export_config");
}

export async function importConfig(json: string): Promise<Settings> {
  return invoke("import_config", { json });
}

export async function exportConfigToPath(outputPath: string): Promise<string> {
  return invoke("export_config_to_path", { outputPath });
}

export async function importConfigFromPath(inputPath: string): Promise<Settings> {
  return invoke("import_config_from_path", { inputPath });
}

export async function exportEncryptedConfigToPath(
  outputPath: string,
  passphrase: string,
): Promise<string> {
  return invoke("export_encrypted_config_to_path", { outputPath, passphrase });
}

export async function importEncryptedConfigFromPath(
  inputPath: string,
  passphrase: string,
): Promise<Settings> {
  return invoke("import_encrypted_config_from_path", { inputPath, passphrase });
}

export async function setProviderSecret(providerId: string, endpoint: string, field: string, value: string): Promise<void> {
  return invoke("set_provider_secret", { providerId, endpoint, field, value });
}

export async function hasProviderSecret(providerId: string, endpoint: string, field: string): Promise<boolean> {
  return invoke("has_provider_secret", { providerId, endpoint, field });
}

export async function deleteProviderSecret(providerId: string, endpoint: string, field: string): Promise<void> {
  return invoke("delete_provider_secret", { providerId, endpoint, field });
}

export async function loadProofreadTasks(): Promise<string> {
  return invoke("load_proofread_tasks");
}

export async function saveProofreadTasks(data: string): Promise<void> {
  return invoke("save_proofread_tasks", { data });
}

// 受控运行时 scope 授权：导入视频时把视频所在目录加入 plugin-fs 允许范围，
// 以便扫描同目录字幕。文件读写一律改用 @tauri-apps/plugin-fs（dialog 选中即授权）。
export async function authorizeSubtitleDirectory(dirPath: string): Promise<void> {
  return invoke("authorize_subtitle_directory", { dirPath });
}

export interface ModelDownloadProgress {
  model_id: string;
  bytes_downloaded: number;
  total_bytes: number;
  progress: number;
  status: "downloading" | "done" | "cancelled" | "error";
  phase?: "downloading" | "resuming" | "verifying" | "installing" | "paused" | "ready" | "error";
  bytes_per_second?: number | null;
  eta_seconds?: number | null;
  error: string | null;
}

export async function downloadModel(modelId: string): Promise<void> {
  return invoke("download_model", { modelId });
}

export async function cancelModelDownload(modelId: string): Promise<void> {
  return invoke("cancel_model_download", { modelId });
}

export interface UpdateInfo {
  latest_version: string;
  url: string;
  body: string | null;
  install_supported: boolean;
}

export async function checkForUpdate(): Promise<UpdateInfo | null> {
  return invoke("check_for_update");
}

export type AppUpdatePhase = "downloading" | "verifying" | "installing" | "restarting";

export interface AppUpdateEvent {
  phase: AppUpdatePhase;
  downloaded_bytes: number;
  total_bytes: number | null;
}

export async function downloadAndInstallUpdate(
  expectedVersion: string,
  onProgress: (event: AppUpdateEvent) => void,
): Promise<void> {
  if (!isTauriRuntime()) {
    if (import.meta.env.DEV) {
      onProgress({ phase: "downloading", downloaded_bytes: 50, total_bytes: 100 });
      onProgress({ phase: "verifying", downloaded_bytes: 0, total_bytes: null });
      onProgress({ phase: "installing", downloaded_bytes: 0, total_bytes: null });
      return;
    }
    throw new Error("Tauri update runtime is unavailable");
  }

  const onProgressChannel = new Channel<AppUpdateEvent>(onProgress);
  return invoke("download_and_install_update", {
    expectedVersion,
    onProgress: onProgressChannel,
  });
}

function createMockSettings(): Settings {
  return {
    language: "zh",
    language_auto: true,
    asr_engine: "parakeet-mlx",
    cloud_asr_protocol: "openai-compatible",
    cloud_asr_endpoint: "https://api.openai.com/v1",
    cloud_asr_model: "gpt-transcribe",
    cloud_asr_upload_consent: false,
    cloud_asr_timeout_seconds: 120,
    cloud_asr_retry_times: 1,
    cloud_asr_request_concurrency: 1,
    cloud_asr_request_interval_ms: 0,
    cloud_asr_active_profile_id: "",
    cloud_asr_profiles: [],
    storage_root: "~/Tools/Local-LLM",
    models_path: "~/Tools/Local-LLM/whisper-models",
    parakeet_models_path: "~/Tools/Local-LLM/parakeet-models",
    max_concurrent_tasks: 2,
    prevent_sleep_during_tasks: true,
    subtitle_output_format: "srt",
    source_language: "auto",
    target_language: "zh",
    translate_provider: "ollama",
    translate_fallback_providers: [],
    translate_endpoints: {
      ollama: "http://localhost:11434",
      deeplx: "https://api.deeplx.org",
      "custom-openai": "https://api.openai.com/v1",
    },
    translate_models: {
      ollama: "qwen2.5:7b",
      "custom-openai": "gpt-6-luna",
    },
    translate_retry_times: 2,
    translate_system_prompts: {},
    translate_user_prompts: {},
    translate_custom_headers: {},
    translate_custom_body: {},
    translate_structured_output: {},
    translate_echo_anchoring: {},
    translate_enable_thinking: {},
    translation_glossaries: [],
    translate_batch_size: 24,
    translate_concurrency: 1,
    translate_request_interval_ms: 0,
    proxy_enabled: false,
    proxy_url: "",
    use_vad: false,
    vad_threshold: 0.5,
    vad_min_speech_duration_ms: 250,
    vad_min_silence_duration_ms: 100,
    vad_max_speech_duration_s: 0,
    vad_speech_pad_ms: 30,
    vad_samples_overlap: 0.1,
    check_update_on_startup: true,
    use_custom_temp_dir: false,
    custom_temp_dir: "",
    whisper_command: "",
    max_context: -1,
    enable_telemetry: false,
  };
}

let mockSettingsState: Settings | null = null;
const mockProviderSecrets = new Set<string>();
let mockTaskRecipes: TaskRecipe[] = [];
let mockSubtitleStylePresets: SubtitleStylePreset[] = [];
let mockSubtitleStylePresetSequence = 500;
let mockTtsModelsState: TtsModelInfo[] | null = null;
let mockTtsProvidersState: TtsProviderProfile[] = [
  {
    id: "00000000-0000-4000-8000-000000000301",
    name: "OpenAI TTS 1",
    protocol: "openai-compatible",
    endpoint: "https://api.openai.com/v1",
    model: "gpt-realtime-2.1-mini",
    voice: "marin",
    region: "",
    resource_id: "",
    text_upload_consent: false,
    timeout_seconds: 60,
    request_concurrency: 1,
  },
  {
    id: "00000000-0000-4000-8000-000000000302",
    name: "ElevenLabs Voice",
    protocol: "elevenlabs",
    endpoint: "https://api.elevenlabs.io/v1",
    model: "eleven_multilingual_v2",
    voice: "21m00Tcm4TlvDq8ikWAM",
    region: "",
    resource_id: "",
    text_upload_consent: true,
    timeout_seconds: 120,
    request_concurrency: 1,
  },
  {
    id: "00000000-0000-4000-8000-000000000304",
    name: "Edge TTS 免费试用",
    protocol: "edge-tts",
    endpoint: "",
    model: "",
    voice: "zh-CN-XiaoxiaoNeural",
    region: "zh-CN",
    resource_id: "",
    text_upload_consent: false,
    timeout_seconds: 60,
    request_concurrency: 1,
  },
  {
    id: "00000000-0000-4000-8000-000000000303",
    name: "豆包语音 2.0",
    protocol: "volcengine",
    endpoint: "",
    model: "",
    voice: "zh_female_shuangkuaisisi_uranus_bigtts",
    region: "",
    resource_id: "seed-tts-2.0",
    text_upload_consent: false,
    timeout_seconds: 60,
    request_concurrency: 2,
  },
];
const mockVoiceQuality: VoiceQualityReport = {
  duration_ms: 8000,
  speech_ms: 7160,
  speech_ratio: 0.895,
  longest_silence_ms: 420,
  rms_db: -20.4,
  peak_db: -3.2,
  clipping_ratio: 0,
  snr_db: 27.5,
  verdict: "good",
  issues: [],
};
let mockVoiceProfilesState: VoiceProfile[] = [
  {
    id: "00000000-0000-4000-8000-000000000501",
    name: "中文旁白",
    engine: "zipvoice",
    language: "zh",
    reference_audio_path: "<HOME>/FinalSub/voices/narrator/ref.wav",
    reference_text: "欢迎使用 FinalSub，这是我的本地旁白音色。",
    source_name: "narrator.wav",
    quality: mockVoiceQuality,
    provider_id: null,
    cloud_voice_id: null,
    cloud_status: null,
    volc_training_times_left: null,
    created_at: Date.now() - 86_400_000,
  },
  {
    id: "00000000-0000-4000-8000-000000000502",
    name: "Cloud Narrator",
    engine: "elevenlabs",
    language: "en",
    reference_audio_path: "<HOME>/FinalSub/voices/cloud-narrator/ref.wav",
    reference_text: "",
    source_name: null,
    quality: { ...mockVoiceQuality, duration_ms: 0, speech_ms: 0 },
    provider_id: "00000000-0000-4000-8000-000000000302",
    cloud_voice_id: "mock-cloud-voice-1",
    cloud_status: "ready",
    volc_training_times_left: null,
    created_at: Date.now() - 43_200_000,
  },
];
/** 一句一停的假波形，只给浏览器预览用 */
function mockWaveform(seconds: number): number[] {
  return Array.from({ length: Math.round(seconds * 20) }, (_, index) => {
    const phrase = index % 47;
    if (index < 9 || phrase > 38) return 4;
    const swell = Math.sin((phrase / 38) * Math.PI);
    const syllable = 0.45 + 0.55 * Math.abs(Math.sin(index * 0.9) * Math.cos(index * 0.37));
    return Math.round(255 * swell ** 0.4 * syllable);
  });
}
let mockDubbingSessionState: DubbingSession | null = null;
let mockSpeakerModelInstalled = false;

/** 演示里的几位说话人按顺序轮流开口，各配一个声音，头一位跟着整体声音走。 */
function mockTellSpeakers(session: DubbingSession, engine: DubbingEngineSelection, people: number): DubbingSession {
  const key = engine.kind === "local" ? `local:${engine.model_id}` : `cloud:${engine.provider_id}`;
  const voices = ["", "70", "24", "88", "41", "95"];
  return {
    ...session,
    updated_at: new Date().toISOString(),
    speakers: Array.from({ length: people }, (_, at) => ({
      gender: at % 2 === 0 ? "female" as const : "male" as const,
      voices: people > 1 && engine.kind === "local" ? { [key]: voices[at % voices.length] } : {},
    })),
    cues: session.cues.map((cue) => ({ ...cue, speaker: cue.index % people })),
  };
}
let mockLogsState: LogEntry[] = [
  {
    timestamp: new Date(Date.now() - 12_000).toISOString(),
    level: "info",
    message: "任务已进入队列，等待并发通道…",
    task_id: "00000000-0000-4000-8000-000000000001",
    project_id: "00000000-0000-4000-8000-000000000001",
  },
  {
    timestamp: new Date(Date.now() - 4_000).toISOString(),
    level: "warn",
    message: "示例日志：硬件编码不可用时将自动回退 CPU。",
    task_id: "00000000-0000-4000-8000-000000000001",
    project_id: "00000000-0000-4000-8000-000000000001",
  },
];

function mockLogDate(timestamp: string): string {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function createMockDubbingSession(subtitlePath = "<HOME>/Subtitles/demo.srt"): DubbingSession {
  const now = new Date().toISOString();
  const bilingual = subtitlePath.includes("bilingual");
  const english = [
    "Welcome to the FinalSub dubbing workbench.",
    "This line is longer on purpose, to show what happens when it overruns its slot.",
    "Local models never upload your text.",
    "Online services only receive text after you allow them.",
    "Overlapping subtitles keep their own timing.",
    "Finally, export a WAV or an MP3.",
  ];
  const texts = [
    "欢迎来到 FinalSub 配音工作台。",
    "这一行故意更长，用来展示超过时间槽位后的人工确认流程。",
    "本地模型不会上传文本。",
    "在线服务只有授权后才会发送文本。",
    "重叠字幕会保留原时间轴并分轨混合。",
    "最后导出 WAV 或 MP3。",
  ];
  return {
    version: 1,
    id: "00000000-0000-4000-8000-000000000401",
    subtitle_path: subtitlePath,
    subtitle_hash: "dev-browser-mock",
    video_path: "<HOME>/Movies/demo.mp4",
    cues: texts.map((text, index) => ({
      index,
      start_ms: 1000 + index * 2600,
      end_ms: 3100 + index * 2600,
      text: bilingual ? `${english[index]}\n${text}` : text,
      status: "pending",
      overlap: index === 3,
      voice_id: null,
      synthesized_ms: null,
      applied_speed: null,
      slot_ms: 2600,
      ratio: null,
      estimated_ms: null,
      planned_speed: null,
      alignment_action: null,
      resynthesized: false,
      wav_path: null,
      audio_voice: null,
      speaker: null,
      error: null,
    })),
    last_config: null,
    output_path: null,
    created_at: now,
    updated_at: now,
    source_changed: false,
    subtitle_dirty: false,
    calibrations: {},
    bilingual: bilingual ? { upper: "en", lower: "zh", spoken: "lower" } : null,
    speakers: [],
  };
}

function mockSecretIdentity(args?: InvokeArgs): string {
  const providerId = String(args?.providerId ?? "").trim();
  const endpoint = String(args?.endpoint ?? "").trim().replace(/\/+$/, "");
  const field = String(args?.field ?? "").trim();
  return `${providerId}\u0000${field}\u0000${endpoint}`;
}

function currentMockSettings(): Settings {
  mockSettingsState ??= createMockSettings();
  return mockSettingsState;
}

function mockAbsoluteStoragePath(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith("~/") ? `<HOME>/${trimmed.slice(2)}` : trimmed;
}

function mockResolvedStoragePath(
  configured: string,
  factoryDefault: string,
  storageRoot: string,
  subdirectory: string,
): ResolvedStoragePath {
  const configuredPath = mockAbsoluteStoragePath(configured);
  const factoryPath = mockAbsoluteStoragePath(factoryDefault);
  if (configuredPath && configuredPath !== factoryPath) {
    return { path: configuredPath, source: "override" };
  }
  if (storageRoot) {
    return { path: `${storageRoot}/${subdirectory}`, source: "unified-root" };
  }
  return { path: configuredPath || factoryPath, source: "system-default" };
}

const mockModelReplacements: ModelReplacement[] =
  typeof window !== "undefined" && new URLSearchParams(window.location.search).get("qa") === "retired-models"
    ? [
        { service: "translation", from: "gpt-5-mini", to: "gpt-6.1-terra" },
        { service: "tts", from: "tts-1", to: "gpt-realtime-2.1-mini" },
      ]
    : [];

let mockStorageUsage: StorageUsageReport = {
  temp_audio_bytes: 384_000_000,
  temp_audio_files: 3,
  backup_bytes: 1_240_000,
  backup_dirs: 9,
  dubbing_sessions_bytes: 126_000_000,
  dubbing_sessions_count: 2,
  total_reclaimable_bytes: 384_600_000,
};

function mockStorageLayout(): StorageLayout {
  const settings = currentMockSettings();
  const storageRoot = mockAbsoluteStoragePath(settings.storage_root);
  const temp = settings.use_custom_temp_dir && settings.custom_temp_dir.trim()
    ? { path: mockAbsoluteStoragePath(settings.custom_temp_dir), source: "override" as const }
    : storageRoot
      ? { path: `${storageRoot}/temp`, source: "unified-root" as const }
      : { path: "/tmp/FinalSub", source: "system-default" as const };
  return {
    storage_root: settings.storage_root,
    default_models_path: "~/Tools/Local-LLM/whisper-models",
    default_parakeet_models_path: "~/Tools/Local-LLM/parakeet-models",
    whisper_models: mockResolvedStoragePath(
      settings.models_path,
      "~/Tools/Local-LLM/whisper-models",
      storageRoot,
      "whisper-models",
    ),
    parakeet_models: mockResolvedStoragePath(
      settings.parakeet_models_path,
      "~/Tools/Local-LLM/parakeet-models",
      storageRoot,
      "parakeet-models",
    ),
    tts_models: storageRoot
      ? { path: `${storageRoot}/tts-models`, source: "unified-root" }
      : { path: "<HOME>/Tools/Local-LLM/tts-models", source: "system-default" },
    temp_files: temp,
  };
}

function createMockTtsModels(): TtsModelInfo[] {
  return [
    {
      id: "kokoro-multi-lang-v1_1",
      family: "kokoro",
      name: "Kokoro 多语 v1.1",
      description: "中英双语、103 个内置音色，原生 sherpa-onnx 离线合成",
      languages: ["zh", "en"],
      size_mb: 217,
      download_url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2",
      extra_download_urls: [],
      sample_rate: 24000,
      default_voice_id: "10",
      clone_only: false,
      voices: [
        { id: "10", sid: 10, label: "中文女声 08", label_en: "Chinese Female 08", language: "zh", gender: "female" },
      ],
      status: "ready",
      path: "<HOME>/Local-LLM/tts/kokoro-multi-lang-v1_1",
      location: "external",
      registered: true,
      python: null,
      missing_files: [],
    },
    {
      id: "vits-zh-aishell3",
      family: "vits",
      name: "VITS 中文 AIShell3",
      description: "174 个中文说话人，原生 sherpa-onnx 离线合成",
      languages: ["zh"],
      size_mb: 227,
      download_url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-icefall-zh-aishell3.tar.bz2",
      extra_download_urls: [],
      sample_rate: 8000,
      default_voice_id: "0",
      clone_only: false,
      voices: [],
      status: "not-installed",
      path: null,
      location: null,
      registered: false,
      python: null,
      missing_files: ["model.onnx", "tokens.txt", "lexicon.txt"],
    },
    {
      id: "zipvoice-distill-zh-en",
      family: "zipvoice",
      name: "ZipVoice 中英声音克隆",
      description: "本地零样本声音克隆，无内置音色；参考音频不会离开设备",
      languages: ["zh", "en"],
      size_mb: 217,
      download_url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-zipvoice-distill-int8-zh-en-emilia.tar.bz2",
      extra_download_urls: ["https://github.com/k2-fsa/sherpa-onnx/releases/download/vocoder-models/vocos_24khz.onnx"],
      sample_rate: 24000,
      default_voice_id: "",
      clone_only: true,
      voices: [],
      status: "not-installed",
      path: null,
      location: null,
      registered: false,
      python: null,
      missing_files: ["encoder.int8.onnx", "decoder.int8.onnx", "vocos_24khz.onnx"],
    },
  ];
}

function currentMockTtsModels(): TtsModelInfo[] {
  mockTtsModelsState ??= createMockTtsModels();
  return mockTtsModelsState;
}

function createMockModels(): AsrModelInfo[] {
  const settings = currentMockSettings();
  const cloudSecretProvider = settings.cloud_asr_protocol === "elevenlabs"
    ? "cloud-asr-elevenlabs"
    : settings.cloud_asr_protocol === "deepgram"
      ? "cloud-asr-deepgram"
      : settings.cloud_asr_protocol === "gladia"
        ? "cloud-asr-gladia"
        : settings.cloud_asr_protocol === "volcengine"
          ? "cloud-asr-volcengine"
          : settings.cloud_asr_protocol === "tencent"
            ? "cloud-asr-tencent"
            : settings.cloud_asr_protocol === "aliyun"
              ? "cloud-asr-aliyun"
              : settings.cloud_asr_protocol === "xfyun"
                ? "cloud-asr-xfyun"
      : "cloud-asr-openai-compatible";
  const cloudSecretFields = ["tencent", "aliyun", "xfyun"].includes(settings.cloud_asr_protocol)
    ? ["accountId", "apiKey", "apiSecret"]
    : ["apiKey"];
  const cloudSecret = cloudSecretFields.every((field) => mockProviderSecrets.has(
    mockSecretIdentity({
      providerId: cloudSecretProvider,
      endpoint: settings.cloud_asr_endpoint,
      field,
    }),
  ));
  return [
    {
      id: "large-v3-turbo",
      engine_id: "whisper-cpp",
      name: "Whisper Large V3 Turbo",
      description: "速度和精度平衡较好的通用多语言模型",
      languages: ["en", "zh", "ja", "ko", "auto"],
      best_for: "general-multilingual",
      size_mb: 1500,
      download_url:
        "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin",
      status: "available",
    },
    {
      id: "small",
      engine_id: "whisper-cpp",
      name: "Whisper Small",
      description: "速度较快，占用较低，精度低于大模型",
      languages: ["en", "auto"],
      best_for: "fast-low-memory",
      size_mb: 500,
      download_url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin",
      status: "downloaded",
    },
    {
      id: "parakeet-tdt-0.6b-v2",
      engine_id: "parakeet-mlx",
      name: "Parakeet TDT 0.6B V2（MLX 优先）",
      description: "Apple Silicon 优先复用现有 MLX 缓存；其他平台或无 MLX 缓存时使用 Native ONNX 兜底",
      languages: ["en"],
      best_for: "english-fast",
      size_mb: 460,
      download_url:
        "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2",
      status: "available",
    },
    {
      id: "sensevoice-small",
      engine_id: "sensevoice",
      name: "SenseVoice Small",
      description: "中英日韩粤多语言识别，原生 sherpa-onnx int8 运行时",
      languages: ["zh", "yue", "en", "ja", "ko"],
      best_for: "chinese-cantonese",
      size_mb: 158,
      download_url:
        "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2",
      status: "available",
    },
    {
      id: "paraformer-zh-int8",
      engine_id: "paraformer",
      name: "Paraformer Zh Int8",
      description: "中文与川渝方言识别优化，Silero VAD 长音频分段",
      languages: ["zh", "四川话", "重庆话"],
      best_for: "chinese-dialects-fast",
      size_mb: 218,
      download_url:
        "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-paraformer-zh-int8-2025-10-07.tar.bz2",
      status: "available",
    },
    {
      id: "qwen3-asr-0.6b-int8",
      engine_id: "qwen3-asr",
      name: "Qwen3-ASR 0.6B Int8",
      description: "30 种语言、多种中文方言与歌声识别，原生 sherpa-onnx 运行",
      languages: ["zh", "en", "yue", "ja", "ko", "30 languages"],
      best_for: "multilingual-dialects-music",
      size_mb: 838,
      download_url:
        "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25.tar.bz2",
      status: "available",
    },
    {
      id: "firered-asr2-ctc-int8",
      engine_id: "firered-asr",
      name: "FireRedASR2 CTC Int8",
      description: "中英与 20 余种中文方言/口音优化，支持 VAD 长音频",
      languages: ["zh", "en", "yue", "20+ dialects"],
      best_for: "chinese-english-dialects",
      size_mb: 496,
      download_url:
        "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-fire-red-asr2-ctc-zh_en-int8-2026-02-25.tar.bz2",
      status: "available",
    },
    {
      id: "openai-compatible",
      engine_id: "cloud-asr",
      name: `Cloud ASR · ${settings.cloud_asr_protocol} · ${settings.cloud_asr_model}`,
      description: "Managed cloud speech-to-text with explicit media upload consent",
      languages: ["auto", "multilingual"],
      best_for: "managed-cloud-accuracy",
      size_mb: null,
      download_url: null,
      status: settings.cloud_asr_upload_consent && cloudSecret ? "downloaded" : "not-ready",
    },
  ];
}

function createMockProviders(): TranslationProvider[] {
  return [
    {
      id: "auto-free",
      name: "免费翻译 · 自动兜底",
      provider_type: "api",
      is_ai: false,
      implemented: true,
      requires_api_key: false,
      requires_endpoint: false,
      requires_model: false,
      secret_fields: [],
      default_endpoint: "",
    },
    {
      id: "ollama",
      name: "Ollama",
      provider_type: "ai",
      is_ai: true,
      implemented: true,
      requires_api_key: false,
      requires_endpoint: true,
      requires_model: true,
      secret_fields: [],
      default_endpoint: "http://localhost:11434",
    },
    {
      id: "deepseek",
      name: "DeepSeek",
      provider_type: "ai",
      is_ai: true,
      implemented: true,
      requires_api_key: true,
      requires_endpoint: true,
      requires_model: true,
      secret_fields: ["apiKey"],
      default_endpoint: "https://api.deepseek.com/v1",
    },
    {
      id: "deeplx",
      name: "DeepLX",
      provider_type: "api",
      is_ai: false,
      implemented: true,
      requires_api_key: false,
      requires_endpoint: true,
      requires_model: false,
      secret_fields: [],
      default_endpoint: "https://api.deeplx.org",
    },
    {
      id: "custom-openai",
      name: "Custom OpenAI",
      provider_type: "ai",
      is_ai: true,
      implemented: true,
      requires_api_key: true,
      requires_endpoint: true,
      requires_model: true,
      secret_fields: ["apiKey"],
      default_endpoint: "https://api.openai.com/v1",
    },
  ];
}

function createMockTask(): Task {
  const now = new Date().toISOString();
  return {
    id: "00000000-0000-4000-8000-000000000001",
    task_type: "generate-and-translate",
    status: "done",
    media_path: "<HOME>/Movies/demo.mp4",
    provided_subtitle_path: null,
    media_name: "demo.mp4",
    engine_id: "parakeet-mlx",
    model_id: "parakeet-tdt-0.6b-v2",
    source_language: "auto",
    target_language: "zh",
    translation_content_mode: "target-only",
    output_format: "srt",
    output_formats: ["srt"],
    output_name: null,
    strip_chinese_punctuation: false,
    review_required: false,
    max_subtitle_chars: 0,
    reviewed_at: null,
    pipeline: null,
    progress: 1,
    status_message: "已完成",
    output_path: "<HOME>/Movies/demo.finalsub.zh.srt",
    output_paths: ["<HOME>/Movies/demo.finalsub.zh.srt"],
    error: null,
    created_at: now,
    updated_at: now,
  };
}

function createMockPipelineAfterApproval(): PipelineConfig {
  const now = new Date().toISOString();
  return {
    enable_dubbing: true,
    enable_compose: true,
    subtitle_review: true,
    dubbing_review: false,
    dubbing: {
      engine: "local",
      model_or_provider_id: "kokoro-multi-lang-v1_1",
      voice: "10",
      global_speed: 1,
      local_concurrency: 1,
    },
    compose: {
      soft_subtitle: false,
      audio_mode: "replace",
      encoder_mode: "auto",
    },
    stages: [
      { kind: "transcribe", status: "done", progress: 1, message: "转录完成", started_at: null, completed_at: now, error: null },
      { kind: "translate", status: "done", progress: 1, message: "翻译完成", started_at: null, completed_at: now, error: null },
      { kind: "subtitle-review", status: "done", progress: 1, message: "已确认", started_at: null, completed_at: now, error: null },
      { kind: "dub", status: "pending", progress: 0, message: "等待配音", started_at: null, completed_at: null, error: null },
      { kind: "compose", status: "pending", progress: 0, message: "", started_at: null, completed_at: null, error: null },
      { kind: "done", status: "pending", progress: 0, message: "", started_at: null, completed_at: null, error: null },
    ],
    current_stage: "dub",
    subtitle_output_path: "<HOME>/Movies/needs-review.finalsub.zh.srt",
    dubbing_session_id: null,
    dubbed_audio_path: null,
    final_video_path: null,
  };
}

function savedSettingsFromArgs(args: InvokeArgs): Settings {
  const candidate = args?.newSettings;
  if (candidate && typeof candidate === "object") {
    const base = createMockSettings();
    const next = candidate as Partial<Settings>;
    return {
      ...base,
      ...next,
      language_auto: typeof next.language_auto === "boolean" ? next.language_auto : true,
    };
  }
  return createMockSettings();
}

const mockListenedMedia = new Set<string>();

function mockInvokeResult(command: string, args?: InvokeArgs): unknown {
  switch (command) {
    case "inspect_subtitle_quality":
      // Healthy fixture: rule correctness is covered by the native quality tests.
      return { cue_count: Array.isArray(args?.cues) ? args.cues.length : 0, affected_cues: 0, issues: [], speech_checked: mockListenedMedia.has(String(args?.mediaPath)) } satisfies QualityReport;
    case "check_missed_speech":
      mockListenedMedia.add(String(args?.mediaPath));
      return undefined;
    case "cancel_missed_speech_check":
      return undefined;
    case "get_app_info":
      return { name: "FinalSub", version: "1.0.14" } satisfies AppInfo;
    case "get_settings":
      // Fault fixture for documented browser QA; native IPC never uses mocks.
      if (new URLSearchParams(window.location.search).get("qa") === "settings-load-error") throw new Error("Synthetic settings read failure");
      return currentMockSettings();
    case "take_model_replacements":
      // 和后端一样取走就清空，免得开发模式把启动动作跑两遍时提示出现两次
      return mockModelReplacements.splice(0);
    case "get_storage_layout":
      return mockStorageLayout();
    case "inspect_storage_usage":
      return mockStorageUsage;
    case "cleanup_temp_files": {
      const freed = mockStorageUsage.total_reclaimable_bytes;
      mockStorageUsage = { ...mockStorageUsage, temp_audio_bytes: 0, temp_audio_files: 0, total_reclaimable_bytes: 0 };
      return { freed_bytes: freed, removed_files: 4 } satisfies CleanupResult;
    }
    case "get_power_save_status":
      return {
        enabled: currentMockSettings().prevent_sleep_during_tasks,
        active: false,
        active_count: 0,
        last_error: null,
      } satisfies PowerSaveStatus;
    case "reset_settings":
      mockSettingsState = createMockSettings();
      return mockSettingsState;
    case "save_settings_cmd":
      mockSettingsState = savedSettingsFromArgs(args);
      return mockSettingsState;
    case "list_asr_models":
    case "scan_models":
      return createMockModels();
    case "list_tts_models":
      return currentMockTtsModels();
    case "list_voice_profiles":
      return mockVoiceProfilesState;
    case "inspect_voice_source":
      return {
        path: String(args?.sourcePath ?? "<HOME>/Audio/voice.wav"),
        file_name: String(args?.sourcePath ?? "voice.wav").split(/[\\/]/).pop() ?? "voice.wav",
        duration_ms: 42600,
        default_selection_ms: 8000,
      } satisfies VoiceSourceInfo;
    case "list_voice_subtitle_cues":
      return [
        { start_ms: 1000, end_ms: 3100, text: "欢迎来到 FinalSub 配音工作台。" },
        { start_ms: 3300, end_ms: 5200, text: "从字幕行直接选择参考片段。" },
        { start_ms: 5450, end_ms: 7350, text: "相邻台词会自动吸收到推荐时长。" },
        { start_ms: 12000, end_ms: 14000, text: "间隔过大时不会跨越语境。" },
      ] satisfies VoiceSubtitleCue[];
    case "voice_waveform":
      return mockWaveform(/ref\.wav$/.test(String(args?.sourcePath)) ? 8 : /previews/.test(String(args?.sourcePath)) ? 4.2 : 42.6);
    case "preview_voice_profile":
      return {
        output_path: `<HOME>/FinalSub/tts/previews/voice-${String(args?.id)}.wav`,
        sample_rate: 24000,
        duration_ms: 4200,
      } satisfies TtsSynthesisResult;
    case "save_voice_recording":
      return "<HOME>/Library/Application Support/FinalSub/tts/voice-profiles/.recordings/mock.webm";
    case "discard_voice_recording":
    case "discard_prepared_voice_sample":
      return undefined;
    case "prepare_voice_sample": {
      const request = args?.request as PrepareVoiceSampleRequest | undefined;
      return {
        token: MOCK_PREPARED_VOICE_ID,
        audio_path: "<HOME>/Library/Application Support/FinalSub/tts/voice-profiles/.staging/mock/ref.wav",
        source_name: request?.source_path.split(/[\\/]/).pop() ?? "voice.wav",
        start_ms: request?.start_ms ?? 0,
        duration_ms: request?.duration_ms ?? 8000,
        quality: mockVoiceQuality,
        can_create: true,
        engine: request?.engine ?? "zipvoice",
      } satisfies PreparedVoiceSample;
    }
    case "create_voice_profile": {
      const request = args?.request as CreateVoiceProfileRequest | undefined;
      if (!request) throw new Error("Voice profile request is missing");
      const profile: VoiceProfile = {
        id: `00000000-0000-4000-8000-${String(mockVoiceProfilesState.length + 502).padStart(12, "0")}`,
        name: request.name,
        engine: "zipvoice",
        language: request.language,
        reference_audio_path: "<HOME>/FinalSub/voices/new/ref.wav",
        reference_text: request.reference_text,
        source_name: "voice.wav",
        quality: mockVoiceQuality,
        provider_id: null,
        cloud_voice_id: null,
        cloud_status: null,
        volc_training_times_left: null,
        created_at: Date.now(),
      };
      mockVoiceProfilesState = [profile, ...mockVoiceProfilesState];
      return profile;
    }
    case "create_cloud_voice_profile": {
      const request = args?.request as CreateCloudVoiceProfileRequest | undefined;
      if (!request) throw new Error("Cloud voice profile request is missing");
      const provider = mockTtsProvidersState.find((item) => item.id === request.provider_id);
      const engine = provider?.protocol === "volcengine" ? "volcengine" : "elevenlabs";
      const profile: VoiceProfile = {
        id: `00000000-0000-4000-8000-${String(mockVoiceProfilesState.length + 702).padStart(12, "0")}`,
        name: request.name,
        engine,
        language: request.language,
        reference_audio_path: "<HOME>/FinalSub/voices/cloud/ref.wav",
        reference_text: "",
        source_name: "voice.wav",
        quality: mockVoiceQuality,
        provider_id: request.provider_id,
        cloud_voice_id: engine === "volcengine" ? request.voice_id : `mock-cloud-${mockVoiceProfilesState.length + 1}`,
        cloud_status: engine === "volcengine" ? "training" : "ready",
        volc_training_times_left: engine === "volcengine" ? 2 : null,
        created_at: Date.now(),
      };
      mockVoiceProfilesState = [profile, ...mockVoiceProfilesState];
      return profile;
    }
    case "list_cloud_voices":
      return [
        {
          provider_id: String(args?.providerId ?? "00000000-0000-4000-8000-000000000302"),
          voice_id: "mock-cloud-recovered-1",
          name: "Recovered Studio Voice",
          engine: "elevenlabs",
        },
      ] satisfies CloudVoiceSummary[];
    case "link_cloud_voice_profile": {
      const request = args?.request as LinkCloudVoiceProfileRequest | undefined;
      if (!request) throw new Error("Cloud voice link request is missing");
      const provider = mockTtsProvidersState.find((item) => item.id === request.provider_id);
      const profile: VoiceProfile = {
        id: `00000000-0000-4000-8000-${String(mockVoiceProfilesState.length + 802).padStart(12, "0")}`,
        name: request.name,
        engine: provider?.protocol === "volcengine" ? "volcengine" : "elevenlabs",
        language: request.language,
        reference_audio_path: "",
        reference_text: "",
        source_name: null,
        quality: { ...mockVoiceQuality, duration_ms: 0, speech_ms: 0 },
        provider_id: request.provider_id,
        cloud_voice_id: request.voice_id,
        cloud_status: "ready",
        volc_training_times_left: null,
        created_at: Date.now(),
      };
      mockVoiceProfilesState = [profile, ...mockVoiceProfilesState];
      return profile;
    }
    case "delete_cloud_voice_remote":
      return undefined;
    case "refresh_cloud_voice_status": {
      const id = String(args?.id ?? "");
      const profile = mockVoiceProfilesState.find((item) => item.id === id);
      if (!profile) throw new Error("Voice profile not found");
      const refreshed = {
        ...profile,
        cloud_status: "ready" as const,
        volc_training_times_left: profile.engine === "volcengine" ? 1 : null,
      };
      mockVoiceProfilesState = mockVoiceProfilesState.map((item) => item.id === id ? refreshed : item);
      return refreshed;
    }
    case "retrain_cloud_voice_profile": {
      const request = args?.request as RetrainCloudVoiceProfileRequest | undefined;
      const profile = mockVoiceProfilesState.find((item) => item.id === request?.id);
      if (!profile || profile.engine !== "volcengine") throw new Error("Doubao voice profile not found");
      const retrained = { ...profile, cloud_status: "training" as const, volc_training_times_left: 1 };
      mockVoiceProfilesState = mockVoiceProfilesState.map((item) => item.id === profile.id ? retrained : item);
      return retrained;
    }
    case "rename_voice_profile": {
      const id = String(args?.id ?? "");
      const profile = mockVoiceProfilesState.find((item) => item.id === id);
      if (!profile) throw new Error("Voice profile not found");
      const renamed = { ...profile, name: String(args?.name ?? profile.name) };
      mockVoiceProfilesState = mockVoiceProfilesState.map((item) => item.id === id ? renamed : item);
      return renamed;
    }
    case "remove_voice_profile":
      mockVoiceProfilesState = mockVoiceProfilesState.filter((item) => item.id !== args?.id);
      return undefined;
    case "export_voice_profile":
      return String(args?.outputPath ?? "<HOME>/Downloads/voice.svoice");
    case "import_voice_profile": {
      const profile: VoiceProfile = {
        ...mockVoiceProfilesState[0],
        id: `00000000-0000-4000-8000-${String(mockVoiceProfilesState.length + 602).padStart(12, "0")}`,
        name: "导入的音色",
        created_at: Date.now(),
      };
      mockVoiceProfilesState = [profile, ...mockVoiceProfilesState];
      return profile;
    }
    case "download_tts_model":
      return undefined;
    case "cancel_tts_model_download":
      return true;
    case "delete_tts_model": {
      const modelId = String(args?.modelId ?? "");
      mockTtsModelsState = currentMockTtsModels().map((model) => (
        model.id === modelId
          ? { ...model, status: "not-installed" as const, path: null, location: null }
          : model
      ));
      return undefined;
    }
    case "register_tts_model_path": {
      const modelId = String(args?.modelId ?? "");
      mockTtsModelsState = currentMockTtsModels().map((model) => (
        model.id === modelId
          ? {
              ...model,
              status: "ready" as const,
              path: String(args?.sourcePath ?? "<HOME>/Local-LLM/tts/model"),
              location: "external" as const,
              missing_files: [],
            }
          : model
      ));
      return mockTtsModelsState.find((model) => model.id === modelId);
    }
    case "allow_tts_python":
      mockTtsModelsState = currentMockTtsModels().map((model) => (
        model.id === args?.modelId ? { ...model, status: "ready" as const } : model
      ));
      return mockTtsModelsState.find((model) => model.id === args?.modelId);
    case "forget_tts_model_path":
      mockTtsModelsState = currentMockTtsModels().map((model) => (
        model.id === args?.modelId
          ? { ...model, status: "not-installed" as const, path: null, location: null }
          : model
      ));
      return undefined;
    case "set_tts_models_root":
      return currentMockTtsModels();
    case "synthesize_local_tts":
      return {
        output_path: String((args?.request as LocalTtsSynthesisRequest | undefined)?.output_path ?? "<HOME>/FinalSub/preview.wav"),
        sample_rate: 24000,
        duration_ms: 1460,
      } satisfies TtsSynthesisResult;
    case "cancel_local_tts":
      return true;
    case "release_local_tts_batch_workers":
      return undefined;
    case "list_tts_providers":
      return mockTtsProvidersState;
    case "save_tts_provider": {
      const request = args?.request as SaveTtsProviderRequest | undefined;
      if (!request) throw new Error("TTS provider request is missing");
      const profile: TtsProviderProfile = {
        ...request,
        id: request.id ?? `00000000-0000-4000-8000-${String(mockTtsProvidersState.length + 301).padStart(12, "0")}`,
      };
      mockTtsProvidersState = [
        profile,
        ...mockTtsProvidersState.filter((item) => item.id !== profile.id),
      ];
      return profile;
    }
    case "delete_tts_provider":
      mockTtsProvidersState = mockTtsProvidersState.filter((item) => item.id !== args?.providerId);
      return undefined;
    case "synthesize_cloud_tts":
    case "test_tts_provider":
      return {
        output_path: "<HOME>/FinalSub/tts-provider-preview.wav",
        sample_rate: 24000,
        duration_ms: 1720,
      } satisfies TtsSynthesisResult;
    case "create_dubbing_session":
      mockDubbingSessionState = createMockDubbingSession(String(args?.subtitlePath ?? "<HOME>/Subtitles/demo.srt"));
      return mockDubbingSessionState;
    case "get_dubbing_session":
      mockDubbingSessionState ??= createMockDubbingSession();
      return mockDubbingSessionState;
    case "update_dubbing_cue": {
      mockDubbingSessionState ??= createMockDubbingSession();
      const request = args?.request as UpdateDubbingCueRequest | undefined;
      if (!request) throw new Error("Dubbing cue update request is missing");
      const previousCue = mockDubbingSessionState.cues.find((cue) => cue.index === request.cue_index);
      const textChanged = request.text !== undefined && request.text.trim() !== previousCue?.text;
      mockDubbingSessionState = {
        ...mockDubbingSessionState,
        updated_at: new Date().toISOString(),
        output_path: null,
        subtitle_dirty: mockDubbingSessionState.subtitle_dirty || textChanged,
        cues: mockDubbingSessionState.cues.map((cue) => cue.index === request.cue_index ? {
          ...cue,
          text: request.text ?? cue.text,
          voice_id: request.voice_id?.trim() ? request.voice_id.trim() : request.voice_id === undefined ? cue.voice_id : null,
          speaker: request.speaker ?? cue.speaker,
          status: "pending" as const,
          synthesized_ms: null,
          applied_speed: null,
          ratio: null,
          wav_path: null,
          audio_voice: null,
          error: null,
        } : cue),
      };
      return mockDubbingSessionState;
    }
    case "distinguish_dubbing_speakers":
      mockDubbingSessionState ??= createMockDubbingSession();
      mockSpeakerModelInstalled = true;
      mockDubbingSessionState = mockTellSpeakers(
        mockDubbingSessionState,
        args?.engine as DubbingEngineSelection,
        Number(args?.people ?? 0) || 2,
      );
      return mockDubbingSessionState;
    case "cast_dubbing_speakers":
      mockDubbingSessionState ??= createMockDubbingSession();
      mockDubbingSessionState = mockTellSpeakers(
        mockDubbingSessionState,
        args?.engine as DubbingEngineSelection,
        mockDubbingSessionState.speakers.length,
      );
      return mockDubbingSessionState;
    case "set_dubbing_speaker_voice": {
      mockDubbingSessionState ??= createMockDubbingSession();
      const engine = args?.engine as DubbingEngineSelection;
      const key = engine.kind === "local" ? `local:${engine.model_id}` : `cloud:${engine.provider_id}`;
      mockDubbingSessionState = {
        ...mockDubbingSessionState,
        speakers: mockDubbingSessionState.speakers.map((speaker, at) => at === args?.speaker
          ? { ...speaker, voices: { ...speaker.voices, [key]: String(args?.voice ?? "") } }
          : speaker),
      };
      return mockDubbingSessionState;
    }
    case "cancel_distinguish_dubbing_speakers":
    case "cancel_speaker_model_download":
      return null;
    case "speaker_model_info":
      return {
        id: SPEAKER_MODEL_ID,
        size_bytes: 28_281_165,
        installed: mockSpeakerModelInstalled,
        download_url: "https://github.com/k2-fsa/sherpa-onnx/releases",
      } satisfies SpeakerModelInfo;
    case "download_speaker_model":
    case "delete_speaker_model":
      mockSpeakerModelInstalled = command === "download_speaker_model";
      return null;
    case "set_dubbing_spoken_half":
      mockDubbingSessionState ??= createMockDubbingSession();
      mockDubbingSessionState = {
        ...createMockDubbingSession(mockDubbingSessionState.subtitle_path),
        bilingual: mockDubbingSessionState.bilingual && { ...mockDubbingSessionState.bilingual, spoken: args?.spoken as SpokenHalf },
      };
      return mockDubbingSessionState;
    case "export_dubbing_subtitle":
      return String(args?.outputPath ?? "<HOME>/Downloads/demo.finalsub-edited.srt");
    case "write_back_dubbing_subtitle":
      mockDubbingSessionState ??= createMockDubbingSession();
      if (!mockDubbingSessionState.subtitle_dirty) {
        throw new Error("finalsub:writeback-no-change 字幕文本没有变化，无需写回源文件");
      }
      mockDubbingSessionState = {
        ...mockDubbingSessionState,
        subtitle_hash: `dev-browser-mock-${Date.now()}`,
        subtitle_dirty: false,
        source_changed: false,
        updated_at: new Date().toISOString(),
      };
      return {
        session: mockDubbingSessionState,
        backup_path: "<HOME>/Subtitles/demo.finalsub-backup.srt",
      } satisfies DubbingSubtitleWriteResult;
    case "synthesize_dubbing_cue": {
      mockDubbingSessionState ??= createMockDubbingSession();
      const request = args?.request as DubbingSynthesizeCueRequest | undefined;
      const cueIndex = request?.cue_index ?? 0;
      mockDubbingSessionState = {
        ...mockDubbingSessionState,
        last_config: request ? {
          engine: request.engine,
          voice: request.overall_voice,
          global_speed: request.global_speed,
          local_concurrency: request.local_concurrency ?? 1,
          reference_audio_path: request.reference_audio_path ?? null,
          reference_text: request.reference_text ?? null,
          num_steps: request.num_steps ?? null,
        } : null,
        updated_at: new Date().toISOString(),
        cues: mockDubbingSessionState.cues.map((cue) => cue.index === cueIndex ? {
          ...cue,
          status: cueIndex === 1 ? "overlong" as const : "ready" as const,
          synthesized_ms: cueIndex === 1 ? 4420 : 2200,
          applied_speed: request?.global_speed ?? 1,
          ratio: cueIndex === 1 ? 1.7 : 0.85,
          estimated_ms: cueIndex === 1 ? 4300 : 2800,
          planned_speed: cueIndex === 1 ? 1.5 : 1.1,
          alignment_action: cueIndex === 1 ? "manual-review" as const : "resynthesized" as const,
          resynthesized: cueIndex !== 1,
          wav_path: `<HOME>/FinalSub/dubbing/cue-${cueIndex + 1}.wav`,
          audio_voice: request?.voice ?? null,
          error: null,
        } : cue),
      };
      return mockDubbingSessionState;
    }
    case "accept_dubbing_overflow":
      mockDubbingSessionState ??= createMockDubbingSession();
      mockDubbingSessionState = {
        ...mockDubbingSessionState,
        cues: mockDubbingSessionState.cues.map((cue) => cue.index === args?.cueIndex ? {
          ...cue,
          status: "accepted" as const,
          synthesized_ms: cue.slot_ms,
          applied_speed: cue.ratio ?? 1,
          alignment_action: "manual-accepted" as const,
        } : cue),
      };
      return mockDubbingSessionState;
    case "export_dubbing_audio":
      mockDubbingSessionState ??= createMockDubbingSession();
      mockDubbingSessionState = {
        ...mockDubbingSessionState,
        output_path: String(args?.outputPath ?? "<HOME>/Downloads/finalsub-dubbing.wav"),
      };
      return mockDubbingSessionState;
    case "get_model_status":
      return createMockModels().find((model) => model.id === args?.modelId) ?? null;
    case "discover_batch_inputs":
      return Array.isArray(args?.paths) ? args.paths : [];
    case "discover_mixed_batch_inputs": {
      const paths = Array.isArray(args?.paths) ? args.paths.map(String) : [];
      const subtitleExtensions = new Set(["srt", "vtt", "ass", "lrc"]);
      return {
        media: paths.filter((path) => !subtitleExtensions.has(path.split(".").pop()?.toLowerCase() ?? "")),
        subtitles: paths.filter((path) => subtitleExtensions.has(path.split(".").pop()?.toLowerCase() ?? "")),
      } satisfies MixedBatchInputs;
    }
    case "list_tasks":
      return [
        {
          ...createMockTask(),
          id: "00000000-0000-4000-8000-000000000002",
          media_name: "needs-review.mp4",
          status: "review",
          review_required: true,
          reviewed_at: null,
          progress: 0.95,
          status_message: "字幕已写出，等待校对后继续",
          pipeline: {
            enable_dubbing: true,
            enable_compose: true,
            subtitle_review: true,
            dubbing_review: false,
            dubbing: {
              engine: "local",
              model_or_provider_id: "kokoro-multi-lang-v1_1",
              voice: "10",
              global_speed: 1,
              local_concurrency: 1,
            },
            compose: {
              soft_subtitle: false,
              audio_mode: "replace",
              encoder_mode: "auto",
            },
            stages: [
              { kind: "transcribe", status: "done", progress: 1, message: "转录完成", started_at: null, completed_at: new Date().toISOString(), error: null },
              { kind: "translate", status: "done", progress: 1, message: "翻译完成", started_at: null, completed_at: new Date().toISOString(), error: null },
              { kind: "subtitle-review", status: "review", progress: 1, message: "等待字幕校对", started_at: null, completed_at: null, error: null },
              { kind: "dub", status: "pending", progress: 0, message: "", started_at: null, completed_at: null, error: null },
              { kind: "compose", status: "pending", progress: 0, message: "", started_at: null, completed_at: null, error: null },
              { kind: "done", status: "pending", progress: 0, message: "", started_at: null, completed_at: null, error: null },
            ],
            current_stage: "subtitle-review",
            subtitle_output_path: "<HOME>/Movies/needs-review.finalsub.zh.srt",
            dubbing_session_id: null,
            dubbed_audio_path: null,
            final_video_path: null,
          },
        },
        createMockTask(),
      ];
    case "list_task_recipes":
      return mockTaskRecipes;
    case "save_task_recipe": {
      const request = args?.request as SaveTaskRecipeRequest | undefined;
      if (!request) throw new Error("Task recipe request is missing");
      const now = new Date().toISOString();
      const existing = request.id
        ? mockTaskRecipes.find((recipe) => recipe.id === request.id)
        : undefined;
      const recipe: TaskRecipe = {
        id: existing?.id ?? `00000000-0000-4000-8000-${String(mockTaskRecipes.length + 101).padStart(12, "0")}`,
        name: request.name,
        snapshot: request.snapshot,
        created_at: existing?.created_at ?? now,
        updated_at: now,
      };
      mockTaskRecipes = [recipe, ...mockTaskRecipes.filter((item) => item.id !== recipe.id)];
      return recipe;
    }
    case "delete_task_recipe":
      mockTaskRecipes = mockTaskRecipes.filter((recipe) => recipe.id !== args?.recipeId);
      return String(args?.recipeId ?? "");
    case "list_subtitle_style_presets":
      return mockSubtitleStylePresets;
    case "save_subtitle_style_preset": {
      const request = args?.request as SaveSubtitleStylePresetRequest | undefined;
      if (!request) throw new Error("Subtitle style preset request is missing");
      const name = request.name.trim();
      const duplicate = mockSubtitleStylePresets.some((preset) => (
        preset.id !== request.id && preset.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase()
      ));
      if (duplicate) throw new Error("Subtitle style preset names must be unique");
      const now = new Date().toISOString();
      const existing = request.id
        ? mockSubtitleStylePresets.find((preset) => preset.id === request.id)
        : undefined;
      if (request.id && !existing) throw new Error("Subtitle style preset not found");
      const preset: SubtitleStylePreset = {
        id: existing?.id ?? `00000000-0000-4000-8000-${String(++mockSubtitleStylePresetSequence).padStart(12, "0")}`,
        name,
        style: request.style,
        created_at: existing?.created_at ?? now,
        updated_at: now,
      };
      mockSubtitleStylePresets = existing
        ? mockSubtitleStylePresets.map((item) => item.id === preset.id ? preset : item)
        : [...mockSubtitleStylePresets, preset];
      return preset;
    }
    case "delete_subtitle_style_preset":
      mockSubtitleStylePresets = mockSubtitleStylePresets.filter((preset) => preset.id !== args?.presetId);
      return String(args?.presetId ?? "");
    case "reorder_subtitle_style_presets": {
      const orderedIds = (args?.orderedIds ?? []) as string[];
      const byId = new Map(mockSubtitleStylePresets.map((preset) => [preset.id, preset]));
      if (orderedIds.length !== byId.size || new Set(orderedIds).size !== byId.size) {
        throw new Error("Subtitle style preset order is invalid");
      }
      mockSubtitleStylePresets = orderedIds.map((id) => {
        const preset = byId.get(id);
        if (!preset) throw new Error("Subtitle style preset order is invalid");
        return preset;
      });
      return mockSubtitleStylePresets;
    }
    case "get_task_logs":
      return "[dev browser mock] Task log stream is available inside the Tauri app.";
    case "get_logs": {
      const query = (args?.query ?? {}) as LogQuery;
      const levels = query.levels ?? [];
      const date = query.date ?? mockLogDate(new Date().toISOString());
      const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
      return mockLogsState
        .filter((entry) => mockLogDate(entry.timestamp) === date)
        .filter((entry) => levels.length === 0 || levels.includes(entry.level))
        .filter((entry) => !query.task_id || entry.task_id === query.task_id)
        .filter((entry) => !query.project_id || entry.project_id === query.project_id)
        .slice(-limit);
    }
    case "get_log_dates":
      return [...new Set(mockLogsState.map((entry) => mockLogDate(entry.timestamp)))].sort().reverse();
    case "clear_logs": {
      const projectId = typeof args?.projectId === "string" ? args.projectId : undefined;
      mockLogsState = projectId
        ? mockLogsState.filter((entry) => entry.project_id !== projectId)
        : [];
      return undefined;
    }
    case "add_log": {
      const entry: LogEntry = {
        timestamp: new Date().toISOString(),
        level: (args?.level as LogLevel) ?? "info",
        message: String(args?.message ?? ""),
        task_id: typeof args?.taskId === "string" ? args.taskId : null,
        project_id: typeof args?.projectId === "string" ? args.projectId : null,
      };
      mockLogsState = [...mockLogsState, entry];
      return entry;
    }
    case "list_translation_providers":
      return createMockProviders();
    case "list_translation_models":
      return ["gpt-6-luna", "gpt-6.1-terra", "qwen2.5:7b"];
    case "test_cloud_asr_connection":
      return {
        provider: "OpenAI Compatible",
        model: currentMockSettings().cloud_asr_model,
        elapsed_ms: 286,
        detected_speech: false,
      } satisfies CloudAsrConnectionTestResult;
    case "has_provider_secret":
      return mockProviderSecrets.has(mockSecretIdentity(args));
    case "check_for_update":
      return null;
    case "download_and_install_update":
      return undefined;
    case "set_provider_secret":
      mockProviderSecrets.add(mockSecretIdentity(args));
      return undefined;
    case "delete_provider_secret":
      mockProviderSecrets.delete(mockSecretIdentity(args));
      return undefined;
    case "save_proofread_tasks":
    case "authorize_subtitle_directory":
    case "delete_model":
    case "download_model":
    case "cancel_model_download":
    case "import_local_model":
    case "import_sensevoice_model":
    case "cancel_burn_subtitle":
      return undefined;
    case "import_config":
    case "import_config_from_path":
      return createMockSettings();
    case "export_config_to_path":
      return String(args?.outputPath ?? "<HOME>/Downloads/finalsub-config.json");
    case "export_encrypted_config_to_path":
      return String(args?.outputPath ?? "<HOME>/Downloads/finalsub-config.encrypted.json");
    case "import_encrypted_config_from_path":
      return createMockSettings();
    case "test_translation":
      return {
        translated_text: "你好，你怎么样？",
        provider: "dev-browser-mock",
        success: true,
        thinking_enabled: false,
      } satisfies TranslateResponse;
    case "test_translation_proxy":
      return "HTTP 200";
    case "load_proofread_tasks":
      return "[]";
    case "get_ffmpeg_version":
      return "ffmpeg dev-browser mock";
    case "get_video_encoder_info":
      return {
        available: true,
        encoder_id: "h264_videotoolbox",
        encoder_label: "VideoToolbox",
        rate_mode: "cq",
        platform_supported: true,
      } satisfies VideoEncoderInfo;
    case "get_video_metadata":
      return {
        duration_seconds: 62.4,
        duration_string: "00:01:02.400",
        width: 1920,
        height: 1080,
        fps: 30,
        codec: "h264",
        audio_codec: "aac",
        audio_sample_rate: 48000,
        audio_channels: 2,
        audio_tracks: 1,
      } satisfies VideoMetadata;
    case "list_embedded_subtitles":
      return [];
    case "extract_audio_plan":
      return {
        ffmpeg_bin: "ffmpeg-sidecar",
        args: ["-i", String(args?.videoPath ?? ""), String(args?.outputPath ?? "")],
        input: String(args?.videoPath ?? ""),
        output: String(args?.outputPath ?? ""),
      } satisfies AudioExtractPlan;
    case "extract_audio":
    case "extract_embedded_subtitle":
    case "transcribe_audio":
    case "transcribe_parakeet":
      return String(args?.outputPath ?? "<HOME>/FinalSub/output.srt");
    case "free_output_path":
      return String(args?.path ?? "");
    case "get_rendered_subtitle":
      return {
        bilingual: true,
        cues: [
          { start_ms: 800, end_ms: 3200, lines: ["Every subtitle track starts with sound", "每一条字幕，都从声音开始"] },
          { start_ms: 3400, end_ms: 6100, lines: ["Then the words find their place", "然后，文字找到自己的位置"] },
        ],
      } satisfies RenderedSubtitle;
    case "burn_subtitle":
    case "generate_subtitle_preview":
      return String(args?.req && typeof args.req === "object" && "output_path" in args.req
        ? args.req.output_path
        : "<HOME>/Movies/demo-subtitled.mp4");
    case "export_config":
      return JSON.stringify(createMockSettings(), null, 2);
    case "normalize_srt":
    case "convert_subtitle_opencc":
      return String(args?.srtContent ?? "");
    case "convert_strings_opencc":
      return Array.isArray(args?.texts) ? args.texts : [];
    case "create_task":
    case "cancel_task":
    case "pause_task":
    case "resume_task":
    case "retry_task":
      return createMockTask();
    case "approve_task":
      return {
        ...createMockTask(),
        id: String(args?.taskId ?? createMockTask().id),
        status: "pending",
        review_required: false,
        reviewed_at: new Date().toISOString(),
        progress: 0.95,
        status_message: "审核通过，正在继续后续处理…",
        output_path: "<HOME>/Movies/needs-review.finalsub.zh.srt",
        pipeline: createMockPipelineAfterApproval(),
      };
    case "approve_tasks":
      return Array.isArray(args?.taskIds)
        ? args.taskIds.map((taskId) => ({
            ...createMockTask(),
            id: String(taskId),
            status: "pending" as const,
            review_required: false,
            reviewed_at: new Date().toISOString(),
            progress: 0.95,
            status_message: "审核通过，正在继续后续处理…",
            output_path: "<HOME>/Movies/needs-review.finalsub.zh.srt",
            pipeline: createMockPipelineAfterApproval(),
          }))
        : [];
    case "create_tasks":
      return Array.isArray(args?.requests)
        ? args.requests.map((request, index) => ({
            ...createMockTask(),
            id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
            media_path: typeof request === "object" && request && "media_path" in request
              ? String(request.media_path)
              : createMockTask().media_path,
            provided_subtitle_path: typeof request === "object"
              && request
              && "provided_subtitle_path" in request
              && typeof request.provided_subtitle_path === "string"
              ? request.provided_subtitle_path
              : null,
          }))
        : [];
    case "delete_task":
      return String(args?.taskId ?? "");
    case "delete_tasks":
      return Array.isArray(args?.taskIds) ? args.taskIds : [];
    default:
      throw new Error(`Tauri command "${command}" is unavailable in browser preview.`);
  }
}
