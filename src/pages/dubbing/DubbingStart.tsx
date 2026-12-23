import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AudioLines, Captions, CircleCheck, FileVideo, LoaderCircle, Plus, Trash2, X } from "lucide-react";
import { Page } from "../../components/PageToolbar";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { Notice } from "../../components/ui/Notice";
import { useToast } from "../../components/ui/Toast";
import { useI18n } from "../../lib/i18n";
import { SUBTITLE_EXTENSIONS, VIDEO_EXTENSIONS, baseName, hasExtension } from "../../lib/files";
import { formatBytes, formatWhen, languageLabelKey } from "../../lib/languages";
import { awaitsDubbingReview, reviewRoute, taskOutputs } from "../../lib/stages";
import { useTaskFeed } from "../../lib/taskFeed";
import { deleteDubbingSession, getTaskReviewSource, listDubbingSessions, openDialog, type DubbingSessionSummary, type Task } from "../../lib/tauri";
import { useFileDrop } from "../../lib/useFileDrop";
import { createPendingFileFromVideo } from "../proofread/proofreadUtils";
import { sessionName } from "./session";

const RECENT_LIMIT = 8;

interface DubbingStartProps {
  active: boolean;
  error: string;
  /** 正在读字幕、建会话 */
  opening: boolean;
  onStart: (subtitlePath: string, videoPath?: string) => void;
  onOpen: (sessionId: string) => void;
  onDeleted: (sessionId: string) => void;
}

/** 字幕已经做好、还没配过音的任务 */
const canDub = (task: Task) => task.status === "done" && !task.pipeline?.dubbed_audio_path && taskOutputs(task).some((output) => output.kind === "subtitle");

export function DubbingStart({ active, error, opening, onStart, onOpen, onDeleted }: DubbingStartProps) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { tasks } = useTaskFeed();
  const [subtitlePath, setSubtitlePath] = useState("");
  const [videoPath, setVideoPath] = useState("");
  const [recent, setRecent] = useState<DubbingSessionSummary[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<DubbingSessionSummary | null>(null);
  const waiting = tasks.filter(awaitsDubbingReview);
  const dubbable = tasks.filter(canDub).slice(0, 5);
  const waitingSessions = new Set(waiting.map((task) => task.pipeline?.dubbing_session_id));
  const history = recent.filter((item) => !waitingSessions.has(item.id));

  const refresh = useCallback(() => {
    listDubbingSessions().then(setRecent).catch((reason) => console.error("Failed to list dubbing sessions", reason));
  }, []);
  useEffect(() => { if (active) refresh(); }, [active, refresh]);

  const addFiles = useCallback(async (paths: string[]) => {
    const subtitle = paths.find((path) => hasExtension(path, SUBTITLE_EXTENSIONS));
    const video = paths.find((path) => hasExtension(path, VIDEO_EXTENSIONS));
    if (!subtitle && !video) { showToast("error", t("dubbing.unsupportedFile")); return; }
    if (subtitle) setSubtitlePath(subtitle);
    if (!video) return;
    setVideoPath(video);
    if (subtitle || subtitlePath) return;
    // 只给了视频：先找同一文件夹里的同名字幕，优先用译文
    const found = await createPendingFileFromVideo(video).catch(() => null);
    const match = found?.selectedTarget ?? found?.selectedSource;
    if (match) setSubtitlePath(match);
    else showToast("info", t("dubbing.noMatchingSubtitle"));
  }, [showToast, subtitlePath, t]);

  const hovering = useFileDrop(active, (paths) => void addFiles(paths));

  const pick = async (kind: "subtitle" | "video") => {
    const selected = await openDialog({
      multiple: false,
      filters: [kind === "subtitle"
        ? { name: t("dubbing.subtitleFiles"), extensions: SUBTITLE_EXTENSIONS }
        : { name: t("dubbing.videoFiles"), extensions: VIDEO_EXTENSIONS }],
    });
    if (typeof selected === "string") await addFiles([selected]);
  };

  const startFromTask = async (task: Task) => {
    try {
      const source = await getTaskReviewSource(task.id);
      onStart(source.target_path ?? source.source_path, source.media_path ?? undefined);
    } catch (reason) {
      showToast("error", String(reason));
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await deleteDubbingSession(pendingDelete.id);
      setRecent((current) => current.filter((item) => item.id !== pendingDelete.id));
      onDeleted(pendingDelete.id);
      setPendingDelete(null);
    } catch (reason) {
      showToast("error", String(reason));
    }
  };

  const meta = (task: Task) => [
    [task.source_language, task.target_language].flatMap((code) => {
      const key = code ? languageLabelKey(code) : null;
      return code ? [key ? t(key) : code] : [];
    }).join(" → "),
    formatWhen(task.updated_at || task.created_at, locale),
  ].filter(Boolean).join(" · ");

  return (
    <Page className="max-w-[860px] space-y-8" testId="dubbing-start">
      {error && <Notice tone="danger">{error}</Notice>}

      {waiting.length > 0 && (
        <section aria-labelledby="dubbing-waiting">
          <h2 id="dubbing-waiting" className="list-title text-warning">
            {t("dubbing.waiting")}
            <span className="font-normal tabular-nums text-text-tertiary">{waiting.length}</span>
          </h2>
          <ul className="list-group">
            {waiting.map((task) => (
              <li key={task.id} className="list-row">
                <span aria-hidden="true" className="ml-0.5 h-[11px] w-[11px] flex-none rotate-45 rounded-[2px] bg-[var(--color-attention)]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium" title={task.media_path}>{task.media_name}</p>
                  <p className="field-hint mt-0.5 truncate">{task.pipeline?.current_stage === "dub" ? t("dubbing.waitingOverlong") : meta(task)}</p>
                </div>
                <Button size="sm" variant="attention" onClick={() => navigate(reviewRoute(task))}>
                  <AudioLines size={14} />
                  {t("dubbing.check")}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="dubbing-open">
        <h2 id="dubbing-open" className="list-title">{t("dubbing.open")}</h2>
        {subtitlePath || videoPath ? (
          <div className="list-group">
            {([
              { kind: "subtitle", path: subtitlePath, icon: Captions, empty: "dubbing.chooseSubtitle", clear: () => setSubtitlePath("") },
              { kind: "video", path: videoPath, icon: FileVideo, empty: "dubbing.chooseVideo", clear: () => setVideoPath("") },
            ] as const).map(({ kind, path, icon: Icon, empty, clear }) => (
              <div key={kind} className="list-row">
                <Icon size={17} strokeWidth={1.75} className="flex-none text-text-tertiary" aria-hidden="true" />
                <p className={`min-w-0 flex-1 truncate text-sm ${path ? "font-medium" : "text-text-secondary"}`} title={path || undefined}>
                  {path ? baseName(path) : t(kind === "subtitle" ? "dubbing.subtitleRequired" : "dubbing.videoOptional")}
                </p>
                {path ? (
                  <button type="button" className="toolbar-icon-btn -mr-1.5" onClick={clear} title={t("dubbing.removeFile")} aria-label={t("dubbing.removeFile")}>
                    <X size={15} />
                  </button>
                ) : (
                  <Button size="sm" onClick={() => void pick(kind)}><Plus size={14} />{t(empty)}</Button>
                )}
              </div>
            ))}
            <div className="list-row justify-end">
              <Button variant="primary" disabled={!subtitlePath || opening} onClick={() => onStart(subtitlePath, videoPath || undefined)}>
                {opening ? <LoaderCircle size={15} className="animate-spin" /> : <AudioLines size={15} />}
                {t("dubbing.createSession")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="drop-panel" data-active={hovering}>
            <div>
              <p className="text-h3">{t("dubbing.drop")}</p>
              <p className="field-hint mt-1.5">{t("dubbing.dropHint")}</p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant={waiting.length > 0 ? "secondary" : "primary"} onClick={() => void pick("subtitle")}>
                <Captions size={15} />
                {t("dubbing.chooseSubtitle")}
              </Button>
              <Button onClick={() => void pick("video")}>
                <FileVideo size={15} />
                {t("dubbing.chooseVideo")}
              </Button>
            </div>
          </div>
        )}
      </section>

      {dubbable.length > 0 && (
        <section aria-labelledby="dubbing-queue">
          <h2 id="dubbing-queue" className="list-title">{t("dubbing.fromQueue")}</h2>
          <ul className="list-group">
            {dubbable.map((task) => (
              <li key={task.id} className="list-row">
                <Captions size={17} strokeWidth={1.75} className="flex-none text-stage-subtitle" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium" title={task.media_path}>{task.media_name}</p>
                  <p className="field-hint mt-0.5 truncate">{meta(task)}</p>
                </div>
                <Button size="sm" disabled={opening} onClick={() => void startFromTask(task)}>{t("dubbing.createSession")}</Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {history.length > 0 && (
        <section aria-labelledby="dubbing-recent">
          <h2 id="dubbing-recent" className="list-title">{t("dubbing.historyTitle")}</h2>
          <ul className="list-group">
            {(showAll ? history : history.slice(0, RECENT_LIMIT)).map((item) => {
              const finished = item.total_cues > 0 && item.ready_cues === item.total_cues;
              return (
                <li key={item.id} className="list-row">
                  {finished
                    ? <CircleCheck size={17} className="flex-none text-success" aria-hidden="true" />
                    : <AudioLines size={17} strokeWidth={1.75} className="flex-none text-stage-dub" aria-hidden="true" />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium" title={item.subtitle_path}>{sessionName(item)}</p>
                    <p className="field-hint mt-0.5 truncate tabular-nums">
                      {[t("dubbing.progress", { done: item.ready_cues, total: item.total_cues }), formatWhen(item.updated_at, locale), formatBytes(item.disk_bytes)].join(" · ")}
                    </p>
                  </div>
                  <Button size="sm" disabled={opening} onClick={() => onOpen(item.id)}>{t(finished ? "dubbing.historyView" : "dubbing.historyOpen")}</Button>
                  <button type="button" onClick={() => setPendingDelete(item)} className="toolbar-icon-btn -mx-1.5 hover:text-danger" title={t("common.delete")} aria-label={t("common.delete")}>
                    <Trash2 size={15} />
                  </button>
                </li>
              );
            })}
          </ul>
          {!showAll && history.length > RECENT_LIMIT && (
            <Button size="sm" variant="ghost" className="mt-2" onClick={() => setShowAll(true)}>{t("dubbing.showAll", { count: history.length })}</Button>
          )}
        </section>
      )}

      <Modal
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        title={t("dubbing.deleteTitle")}
        closeLabel={t("common.close")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPendingDelete(null)}>{t("common.cancel")}</Button>
            <Button variant="danger" onClick={() => void confirmDelete()}>{t("common.delete")}</Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-text-secondary">
          {t("dubbing.deleteDesc", { name: pendingDelete ? sessionName(pendingDelete) : "", count: pendingDelete?.ready_cues ?? 0 })}
        </p>
      </Modal>
    </Page>
  );
}
