import { AudioLines, Captions, Clapperboard, FileVideo, Languages, type LucideIcon } from "lucide-react";
import type { Locale, TranslationKey } from "./i18n";
import type { PipelineStageKind, Task } from "./tauri";

/** 颜色语义：同一种产物在侧栏、首页轨道、队列进度和工作台里始终是同一个颜色。 */
export type StageTone = "source" | "subtitle" | "dub" | "compose" | "main" | "attention";

export const STAGE_ICONS: Record<"source" | "transcribe" | "translate" | "dub" | "compose", LucideIcon> = {
  source: FileVideo,
  transcribe: Captions,
  translate: Languages,
  dub: AudioLines,
  compose: Clapperboard,
};

const STAGE_META: Record<PipelineStageKind, { label: TranslationKey; tone: StageTone; gate?: true }> = {
  transcribe: { label: "home.stageTranscribe", tone: "subtitle" },
  translate: { label: "home.stageTranslate", tone: "subtitle" },
  "subtitle-review": { label: "home.stageSubtitleReview", tone: "subtitle", gate: true },
  dub: { label: "home.stageDub", tone: "dub" },
  "dubbing-review": { label: "home.stageDubbingReview", tone: "dub", gate: true },
  compose: { label: "home.stageCompose", tone: "compose" },
  done: { label: "home.stageDeliver", tone: "main" },
};

export type RailState = "pending" | "running" | "paused" | "review" | "done" | "skipped" | "error";

export interface RailStage {
  key: string;
  label: TranslationKey;
  tone: StageTone;
  gate: boolean;
  state: RailState;
  progress: number;
  message: string;
}

/** 把任务折算成进度条要画的阶段；没有流水线的旧任务画成一整段。 */
export function railStages(task: Task): RailStage[] {
  const stages = task.pipeline?.stages?.filter((stage) => stage.kind !== "done");
  if (stages?.length) {
    return stages.map((stage) => ({
      key: stage.kind,
      label: STAGE_META[stage.kind].label,
      tone: STAGE_META[stage.kind].tone,
      gate: STAGE_META[stage.kind].gate ?? false,
      state: stage.status === "running" && task.status === "paused" ? "paused" : stage.status,
      progress: stage.status === "done" ? 1 : stage.progress,
      message: stage.message,
    }));
  }
  const state = (["pending", "running", "paused", "review", "done", "error"] as const).find((value) => value === task.status) ?? "pending";
  return [{
    key: task.task_type,
    label: `tasks.type.${task.task_type}` as TranslationKey,
    tone: "subtitle",
    gate: false,
    state,
    progress: state === "done" || state === "review" ? 1 : task.progress,
    message: task.status_message,
  }];
}

/** 任务此刻在做什么。后端的进度说明只有中文，其他语言界面按阶段和百分比说。 */
export function taskProgressText(task: Task, t: (key: TranslationKey) => string, locale: Locale): string {
  if (locale === "zh") return task.status_message;
  const stage = task.status === "running" ? railStages(task).find((item) => item.state === "running") : undefined;
  return stage ? `${t(stage.label)} ${Math.round(stage.progress * 100)}%` : t(`tasks.status.${task.status}` as TranslationKey);
}

/** 停在字幕校对关卡（没有流水线的旧任务也走校对页）。 */
export function awaitsSubtitleReview(task: Task): boolean {
  return task.status === "review" && (!task.pipeline || task.pipeline.current_stage === "subtitle-review");
}

/** 停在配音关卡：包括配音对不上时间轴、需要人改一句的情况。 */
export function awaitsDubbingReview(task: Task): boolean {
  return task.status === "review" && ["dub", "dubbing-review"].includes(task.pipeline?.current_stage ?? "");
}

/** 点这个任务该去哪里处理。 */
export function reviewRoute(task: Task): string {
  if (awaitsSubtitleReview(task)) return `/proofread?task=${encodeURIComponent(task.id)}`;
  if (awaitsDubbingReview(task) && task.pipeline?.dubbing_session_id) {
    return `/dubbing?session=${encodeURIComponent(task.pipeline.dubbing_session_id)}`;
  }
  return "/tasks";
}

export interface TaskOutput {
  kind: "subtitle" | "dub" | "compose";
  label: TranslationKey;
  path: string;
  /** 大写扩展名，例如 SRT */
  format: string;
}

/** 任务已经写到磁盘的产物，按字幕、配音、成片排列。 */
export function taskOutputs(task: Task): TaskOutput[] {
  const subtitles = task.output_paths?.length
    ? task.output_paths
    : [task.pipeline?.subtitle_output_path ?? task.output_path];
  const outputs = [
    ...subtitles.map((path) => ({ kind: "subtitle" as const, label: "tasks.artifactSubtitle" as const, path })),
    { kind: "dub" as const, label: "tasks.artifactDubbing" as const, path: task.pipeline?.dubbed_audio_path },
    { kind: "compose" as const, label: "tasks.artifactVideo" as const, path: task.pipeline?.final_video_path },
  ];
  return outputs.flatMap(({ path, ...output }) => (
    path ? [{ ...output, path, format: path.split(".").pop()?.toUpperCase() ?? "" }] : []
  ));
}
