import type { ReactNode } from "react";
import {
  Ban, Check, ChevronRight, CircleAlert, CircleCheck, Clock3, FileText, FolderOpen, Headphones, Pause, Pencil, Play, RotateCcw, Trash2, X,
} from "lucide-react";
import { PipelineRail } from "../../components/PipelineRail";
import { ActionMenu, type ActionMenuItem } from "../../components/ui/ActionMenu";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { useI18n, type TranslationKey } from "../../lib/i18n";
import { engineLabel, formatWhen, languageLabelKey } from "../../lib/languages";
import { STAGE_ICONS, awaitsDubbingReview, awaitsSubtitleReview, reviewRoute, taskOutputs, taskProgressText } from "../../lib/stages";
import { MISSED_SPEECH, type Task } from "../../lib/tauri";

export interface TaskActions {
  pause: (taskId: string) => void;
  resume: (taskId: string) => void;
  cancel: (taskId: string) => void;
  retry: (taskId: string) => void;
  approve: (taskIds: string[]) => void;
  remove: (taskIds: string[]) => void;
  showLogs: (taskId: string) => void;
  openFile: (path: string) => void;
  reveal: (path: string) => void;
  go: (path: string) => void;
}

interface TaskRowProps {
  task: Task;
  expanded: boolean;
  onToggle: () => void;
  selecting: boolean;
  selected: boolean;
  onSelect: () => void;
  approving: boolean;
  /** 在校对页改过，还没提交 */
  unsent: boolean;
  actions: TaskActions;
}

const OUTPUT_ICONS = { subtitle: STAGE_ICONS.transcribe, dub: STAGE_ICONS.dub, compose: STAGE_ICONS.compose };

export function canDeleteTask(task: Task): boolean {
  return ["review", "done", "error", "cancelled", "paused"].includes(task.status);
}

function StatusGlyph({ task }: { task: Task }) {
  switch (task.status) {
    case "running":
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" className="-rotate-90 text-brand">
          <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.25" />
          <circle
            cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round"
            pathLength={100} strokeDasharray={`${Math.max(task.progress * 100, 4)} 100`} className="transition-[stroke-dasharray] duration-500"
          />
        </svg>
      );
    case "review":
      return <span className="block h-[11px] w-[11px] rotate-45 rounded-[2px] bg-[var(--color-attention)]" />;
    case "done":
      return <CircleCheck size={18} className="text-success" />;
    case "error":
      return <CircleAlert size={18} className="text-danger" />;
    case "cancelled":
      return <Ban size={17} className="text-text-tertiary" />;
    case "paused":
      return <Pause size={17} className="text-text-secondary" />;
    default:
      return <Clock3 size={17} className="text-text-tertiary" />;
  }
}

function reviewCopy(task: Task): { title: TranslationKey; description: TranslationKey } {
  if (!task.pipeline) return { title: "tasks.reviewTitle", description: "tasks.reviewDesc" };
  if (task.pipeline.current_stage === "dub") {
    return { title: "tasks.dubbingAlignmentReviewTitle", description: "tasks.dubbingAlignmentReviewDesc" };
  }
  return awaitsDubbingReview(task)
    ? { title: "tasks.dubbingReviewTitle", description: "tasks.dubbingReviewDesc" }
    : { title: "tasks.subtitleReviewTitle", description: "tasks.subtitleReviewDesc" };
}

function approveLabel(task: Task): TranslationKey {
  if (task.pipeline?.current_stage === "dub") return "tasks.retryDubbingAlignment";
  return task.pipeline ? "tasks.approveAndContinue" : "tasks.approveTask";
}

export function TaskRow({ task, expanded, onToggle, selecting, selected, onSelect, approving, unsent, actions }: TaskRowProps) {
  const { t, locale } = useI18n();
  const outputs = taskOutputs(task);
  const deletable = canDeleteTask(task);
  const waiting = task.status === "review";
  const unfinished = ["pending", "running", "paused"].includes(task.status);
  const language = (code: string) => {
    const key = languageLabelKey(code);
    return key ? t(key) : code;
  };

  const report = task.quality_report;
  const missedPlaces = report?.issues.filter((issue) => issue.code === MISSED_SPEECH).length ?? 0;
  const missedNote = missedPlaces > 0 && t("quality.missedCount", { count: missedPlaces });

  const summary = waiting
    ? [t(reviewCopy(task).title), unsent && t("proofread.start.draft"), awaitsSubtitleReview(task) && missedNote].filter(Boolean).join(" · ")
    : task.status === "error"
      ? (task.error || task.status_message).split("\n")[0]
      : task.status === "running"
        ? taskProgressText(task, t, locale)
        : [t(`tasks.status.${task.status}` as TranslationKey), task.status === "done" && missedNote, formatWhen(task.updated_at || task.created_at, locale)].filter(Boolean).join(" · ");

  const main: ReactNode = waiting && (awaitsSubtitleReview(task) || task.pipeline?.dubbing_session_id) ? (
    <Button type="button" size="sm" variant="attention" onClick={() => actions.go(reviewRoute(task))}>
      {awaitsDubbingReview(task) ? <Headphones size={14} /> : <Pencil size={14} />}
      {t(awaitsDubbingReview(task) ? "tasks.goListen" : "tasks.goProofread")}
    </Button>
  ) : waiting ? (
    <Button type="button" size="sm" variant="attention" disabled={approving} onClick={() => actions.approve([task.id])}>
      {t(approving ? "tasks.approving" : approveLabel(task))}
    </Button>
  ) : task.status === "running" || task.status === "pending" ? (
    <Button type="button" size="sm" onClick={() => actions.pause(task.id)}>
      <Pause size={13} />
      {t("tasks.pause")}
    </Button>
  ) : task.status === "paused" ? (
    <Button type="button" size="sm" onClick={() => actions.resume(task.id)}>
      <Play size={13} />
      {t("tasks.resume")}
    </Button>
  ) : task.status === "done" && outputs.length > 0 ? (
    <Button type="button" size="sm" onClick={() => actions.reveal(outputs[outputs.length - 1].path)} title={t("tasks.openOutputDir")}>
      <FolderOpen size={14} />
      {t("tasks.reveal")}
    </Button>
  ) : task.status === "error" || task.status === "cancelled" ? (
    <Button type="button" size="sm" onClick={() => actions.retry(task.id)}>
      <RotateCcw size={13} />
      {t("tasks.retry")}
    </Button>
  ) : null;

  const menu: ActionMenuItem[] = [
    ...(waiting && !approving ? [{ label: t(approveLabel(task)), icon: <Check size={15} />, action: () => actions.approve([task.id]) }] : []),
    ...(!waiting && ["done", "error"].includes(task.status)
      ? [{ label: t("quality.open"), icon: <Pencil size={15} />, action: () => actions.go(`/proofread?task=${encodeURIComponent(task.id)}`) }]
      : []),
    { label: t("tasks.viewLogs"), icon: <FileText size={15} />, action: () => actions.showLogs(task.id) },
    ...(outputs.length > 0 && task.status !== "done"
      ? [{ label: t("tasks.openOutputDir"), icon: <FolderOpen size={15} />, action: () => actions.reveal(outputs[outputs.length - 1].path) }]
      : []),
    ...(unfinished
      ? [{ label: t("tasks.cancelTask"), icon: <X size={15} />, tone: "danger" as const, separated: true, action: () => actions.cancel(task.id) }]
      : []),
    ...(deletable
      ? [{ label: t("tasks.deleteTaskRecord"), icon: <Trash2 size={15} />, tone: "danger" as const, separated: !unfinished, action: () => actions.remove([task.id]) }]
      : []),
  ];

  const details: Array<[string, ReactNode]> = [
    [t("tasks.detailSource"), <span className="select-text break-all">{task.media_path}</span>],
    [t("tasks.detailType"), t(`tasks.type.${task.task_type}` as TranslationKey)],
    ...(task.task_type === "translate-only" ? [] : [[
      t("tasks.detailModel"),
      task.provided_subtitle_path ? t("tasks.usingPairedSubtitle") : `${engineLabel(task.engine_id, t)} · ${task.model_id}`,
    ] as [string, ReactNode]]),
    [
      t("tasks.detailLanguage"),
      [task.source_language, task.target_language].filter((code): code is string => Boolean(code)).map(language).join(" → "),
    ],
    [t("tasks.detailCreated"), formatWhen(task.created_at, locale)],
  ];

  return (
    <li data-testid="task-row" data-status={task.status}>
      <div className="task-row" data-selected={selected || undefined} data-selecting={selecting || undefined} data-wide={task.status === "done" || undefined}>
        <button
          type="button"
          onClick={selecting ? (deletable ? onSelect : undefined) : onToggle}
          aria-expanded={selecting ? undefined : expanded}
          aria-pressed={selecting ? selected : undefined}
          disabled={selecting && !deletable}
          title={selecting && !deletable ? t("tasks.deleteRunningPrereq") : undefined}
          className="flex min-w-0 items-center gap-3.5 text-left disabled:opacity-45"
        >
          <span className="grid w-[18px] flex-none place-items-center" aria-hidden="true">
            {selecting ? (
              <span className={`grid h-[17px] w-[17px] place-items-center rounded-full border ${selected ? "border-brand-strong bg-brand-strong text-white" : "border-border-strong"}`}>
                {selected && <Check size={11} strokeWidth={3} />}
              </span>
            ) : <StatusGlyph task={task} />}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[14px] font-semibold leading-5 text-text-primary" title={task.media_name}>{task.media_name}</span>
            <span className={`mt-0.5 block truncate text-[12.5px] leading-[17px] ${waiting ? "text-warning" : task.status === "error" ? "text-danger" : "text-text-tertiary"}`}>
              {summary}
            </span>
          </span>
        </button>

        <div className="task-row-middle">
          {task.status === "done" ? (
            <div className="task-row-outputs">
              {outputs.map((output) => {
                const Icon = OUTPUT_ICONS[output.kind];
                return (
                  <button
                    key={output.path}
                    type="button"
                    className="output-chip"
                    data-stage={output.kind}
                    title={`${t("tasks.openOutputFile")}: ${output.path}`}
                    onClick={() => actions.openFile(output.path)}
                  >
                    <Icon size={14} className="stage-ink" aria-hidden="true" />
                    {t(output.label)}
                    <span className="text-text-tertiary">{output.format}</span>
                  </button>
                );
              })}
            </div>
          ) : <PipelineRail task={task} />}
        </div>

        {!selecting && (
          <div className="flex items-center justify-end gap-1.5">
            {main}
            <ActionMenu label={t("tasks.moreActions")} variant="ghost" className="px-1.5" items={menu}>
              <span aria-hidden="true" className="px-0.5 text-base leading-none tracking-wider">⋯</span>
            </ActionMenu>
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={expanded}
              aria-label={t("tasks.details")}
              title={t("tasks.details")}
              className="task-row-toggle toolbar-icon-btn h-7 min-w-7 px-0"
            >
              <ChevronRight size={15} className={`transition-transform duration-200 ${expanded ? "rotate-90" : ""}`} />
            </button>
          </div>
        )}
      </div>

      {expanded && !selecting && (
        <div className="task-row-detail space-y-3.5 border-t border-border-subtle">
          {waiting && (
            <Notice
              tone="warning"
              action={(
                <Button type="button" size="sm" disabled={approving} onClick={() => actions.approve([task.id])}>
                  {t(approving ? "tasks.approving" : approveLabel(task))}
                </Button>
              )}
            >
              {t(reviewCopy(task).description)}
            </Notice>
          )}
          {task.error && <Notice tone="danger"><span className="select-text whitespace-pre-wrap break-all">{task.error}</span></Notice>}
          {report && (report.affected_cues > 0 || missedNote) && (
            <Notice action={<Button type="button" size="sm" onClick={() => actions.go(`/proofread?task=${encodeURIComponent(task.id)}`)}>{t("quality.open")}</Button>}>
              {missedNote && <p>{missedNote}</p>}
              {report.affected_cues > 0 && <p>{t("quality.summary", { count: report.affected_cues, total: report.cue_count })}</p>}
            </Notice>
          )}
          {outputs.length > 0 && (
            <ul className="space-y-1">
              {outputs.map((output) => {
                const Icon = OUTPUT_ICONS[output.kind];
                return (
                  <li key={output.path} data-stage={output.kind} className="flex min-h-8 items-center gap-2.5 text-[13px]">
                    <Icon size={16} className="stage-ink flex-none" aria-hidden="true" />
                    <span className="w-24 flex-none font-medium">{t(output.label)} {output.format}</span>
                    <span className="min-w-0 flex-1 truncate text-text-tertiary" title={output.path}>{output.path}</span>
                    <Button type="button" size="sm" variant="ghost" onClick={() => actions.openFile(output.path)}>{t("tasks.open")}</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => actions.reveal(output.path)}>{t("tasks.reveal")}</Button>
                  </li>
                );
              })}
            </ul>
          )}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5 text-[12.5px] leading-[18px]">
            {details.filter(([, value]) => value).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-text-tertiary">{label}</dt>
                <dd className="min-w-0 text-text-secondary">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </li>
  );
}
