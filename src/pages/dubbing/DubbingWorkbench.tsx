import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, AudioLines, Check, Clapperboard, Download, Ellipsis, FileCheck2, FolderOpen, LoaderCircle, RefreshCw, Square } from "lucide-react";
import { PageToolbar } from "../../components/PageToolbar";
import { ActionMenu } from "../../components/ui/ActionMenu";
import { Button } from "../../components/ui/Button";
import { Input, Select } from "../../components/ui/Input";
import { Modal } from "../../components/ui/Modal";
import { Notice } from "../../components/ui/Notice";
import { Progress } from "../../components/ui/Progress";
import { Segmented } from "../../components/ui/Segmented";
import { useToast } from "../../components/ui/Toast";
import { baseName } from "../../lib/files";
import { useI18n } from "../../lib/i18n";
import { voiceDisplayName } from "../../lib/modelNames";
import { awaitsDubbingReview } from "../../lib/stages";
import { useTaskFeed } from "../../lib/taskFeed";
import {
  acceptDubbingOverflow,
  approveTask,
  cancelLocalTts,
  castDubbingSpeakers,
  exportDubbingAudio,
  exportDubbingSubtitle,
  freeOutputPath,
  getDubbingSession,
  releaseLocalTtsBatchWorkers,
  revealItemInDir,
  saveDialog,
  setDubbingSpokenHalf,
  synthesizeDubbingCue,
  updateDubbingCue,
  writeBackDubbingSubtitle,
  type DubbingCue,
  type DubbingEngineSelection,
  type DubbingSession,
  type SpokenHalf,
} from "../../lib/tauri";
import VideoPlayer from "../proofread/subtitle/VideoPlayer";
import { useVideoPlayer } from "../proofread/useVideoPlayer";
import { DubbingCueRow, type CueRowHandlers } from "./DubbingCueRow";
import { SpeakerCast, useSpeakerCast } from "./SpeakerCast";
import { VoiceOptions, VoiceSettings } from "./VoiceSettings";
import { exportPath, isQueueSubtitle, sessionName } from "./session";
import { useDubAudio } from "./useDubAudio";
import { canSpeakTogether, fitLanguage, needsCasting, numSteps, outdatedCues, ownVoice, resolveVoice, spokenLanguage, voiceOf, type VoiceCatalog, type VoiceChoice } from "./voice";

const WINDOW_STEP = 150;

type CueFilter = "all" | "pending" | "overlong" | "failed" | "ready";

const MATCHES: Record<CueFilter, (cue: DubbingCue) => boolean> = {
  all: () => true,
  pending: (cue) => cue.status === "pending" || cue.status === "synthesizing",
  overlong: (cue) => cue.status === "overlong",
  failed: (cue) => cue.status === "failed",
  ready: (cue) => cue.status === "ready" || cue.status === "accepted",
};

const FILTER_LABELS = {
  all: "dubbing.filterAll",
  pending: "dubbing.filterPending",
  overlong: "dubbing.filterOverlong",
  failed: "dubbing.filterFailed",
  ready: "dubbing.filterReady",
} as const;

interface DubbingWorkbenchProps {
  session: DubbingSession;
  onSession: (session: DubbingSession) => void;
  catalog: VoiceCatalog;
  choice: VoiceChoice;
  onChoice: (choice: VoiceChoice) => void;
  active: boolean;
  onBack: () => void;
  /** 用同一份字幕的最新内容重新开始 */
  onRestart: () => void;
  /** 正在生成时，外面不能换成别的会话 */
  busyRef: RefObject<boolean>;
}

export function DubbingWorkbench({ session, onSession, catalog, choice, onChoice, active, onBack, onRestart, busyRef }: DubbingWorkbenchProps) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { tasks, apply } = useTaskFeed();
  const { cues } = session;

  const [filter, setFilter] = useState<CueFilter>("all");
  const [limit, setLimit] = useState(WINDOW_STEP);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [runningCues, setRunningCues] = useState<number[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [working, setWorking] = useState<"export" | "compose" | "release" | "save" | null>(null);
  const [dubbed, setDubbed] = useState(true);
  const [voiceCue, setVoiceCue] = useState<DubbingCue | null>(null);
  const [voiceDraft, setVoiceDraft] = useState("");
  const [writeBackOpen, setWriteBackOpen] = useState(false);
  const [askHalf, setAskHalf] = useState<SpokenHalf | null>(null);
  const requests = useRef(new Set<string>());
  const stopped = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const skipScroll = useRef(false);

  const resolved = useMemo(() => resolveVoice(choice, catalog), [catalog, choice]);
  const language = useMemo(() => spokenLanguage(session), [session]);
  const counts = useMemo(() => Object.fromEntries(
    (Object.keys(MATCHES) as CueFilter[]).map((key) => [key, cues.filter(MATCHES[key]).length]),
  ) as Record<CueFilter, number>, [cues]);
  const task = tasks.find((item) => item.pipeline?.dubbing_session_id === session.id);
  const gated = Boolean(task && awaitsDubbingReview(task));
  // 队列正在给这份字幕配音：只看不改，每做完一句就刷新
  const inQueue = Boolean(task && ["running", "pending"].includes(task.status) && ["dub", "subtitle-review"].includes(task.pipeline?.current_stage ?? ""));
  const generating = progress !== null || runningCues.length > 0;
  const occupied = generating || working !== null || inQueue;
  const cast = useSpeakerCast({ session, onSession, resolved, active, locked: occupied });
  const locked = occupied || cast.running;
  // 模仿录音的模型只有一个声音，分了人也没用
  const canCast = Boolean(session.video_path && resolved.engine && !resolved.model?.clone_only);
  const people = canCast && session.speakers.length > 1 ? session.speakers.length : 0;
  const finished = cues.length > 0 && counts.ready === cues.length;
  const waiting = cues.filter((cue) => cue.status !== "overlong" && !MATCHES.ready(cue));
  const redoable = resolved.problem ? [] : outdatedCues(session, choice, resolved, catalog);
  const busy = generating || working !== null || cast.running;
  busyRef.current = busy;
  // 工具栏右边永远只给下一步
  const next = generating ? "stop"
    : waiting.length > 0 ? "generate"
      : counts.overlong > 0 ? "overlong"
        : gated ? "release"
          : session.video_path ? "compose" : "export";

  useEffect(() => {
    if (inQueue) getDubbingSession(session.id).then(onSession).catch(() => undefined);
  }, [inQueue, onSession, session.id, task?.updated_at]);

  // ---- 画面与声音 ----
  const timeline = useMemo(() => cues.map((cue) => ({ startTimeInSeconds: cue.start_ms / 1000, endTimeInSeconds: cue.end_ms / 1000 })), [cues]);
  const player = useVideoPlayer(timeline, currentIndex, setCurrentIndex);
  const hasDub = cues.some((cue) => cue.wav_path);
  const { soloIndex, toggleSolo } = useDubAudio({
    cues, revision: session.updated_at, videoRef: player.playerRef, videoPlaying: player.isPlaying, dubbed: dubbed && hasDub, active,
  });
  const nowMs = player.currentTime * 1000;
  const lines = useMemo(() => {
    const cue = cues.find((item) => nowMs >= item.start_ms && nowMs < item.end_ms);
    return cue ? cue.text.split("\n") : [];
  }, [cues, nowMs]);

  // 听一个人本来的声音：放他最长的那一句，放完就停，再换回刚才听的那条声音
  const sample = useRef<{ cue: DubbingCue; dubbed: boolean } | null>(null);
  const listenTo = (cue: DubbingCue) => {
    sample.current = { cue, dubbed: sample.current?.dubbed ?? dubbed };
    setDubbed(false);
    handlers.current.seek(cue);
    void player.playerRef.current?.play().catch(() => undefined);
  };
  const endSample = () => {
    if (sample.current) setDubbed(sample.current.dubbed);
    sample.current = null;
  };
  useEffect(() => {
    const cue = sample.current?.cue;
    if (!cue || (nowMs > cue.start_ms - 500 && nowMs < cue.end_ms)) return;
    // 中途跳到别处去了就接着放
    if (nowMs >= cue.end_ms && nowMs < cue.end_ms + 1000) player.playerRef.current?.pause();
    else endSample();
  }, [nowMs]);
  useEffect(() => { if (!player.isPlaying) endSample(); }, [player.isPlaying]);

  const shown = useMemo(() => cues.filter(MATCHES[filter]), [cues, filter]);
  useEffect(() => {
    if (filter === "all" && currentIndex >= limit - 10) setLimit(currentIndex + WINDOW_STEP);
  }, [currentIndex, filter, limit]);
  useEffect(() => {
    if (skipScroll.current) { skipScroll.current = false; return; }
    if (currentIndex >= 0) list.current?.querySelector(`#dub-cue-${currentIndex}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [currentIndex]);
  // 当前筛选做完了就回到全部，不留一张空表
  useEffect(() => {
    if (filter !== "all" && counts[filter] === 0) setFilter("all");
  }, [counts, filter]);

  // ---- 生成 ----
  const request = async <T,>(work: (id: string) => Promise<T>): Promise<T> => {
    const id = crypto.randomUUID();
    requests.current.add(id);
    try {
      return await work(id);
    } finally {
      requests.current.delete(id);
    }
  };

  const onCue = async (index: number, work: (id: string) => Promise<DubbingSession>) => {
    setRunningCues((current) => [...current, index]);
    try {
      onSession(await request(work));
    } finally {
      setRunningCues((current) => current.filter((item) => item !== index));
    }
  };

  const synthesize = (cue: DubbingCue, engine: DubbingEngineSelection, voice: string) => onCue(cue.index, (id) => synthesizeDubbingCue(id, {
    session_id: session.id,
    cue_index: cue.index,
    engine,
    voice,
    overall_voice: resolved.voice,
    global_speed: choice.speed,
    local_concurrency: choice.concurrency,
    reference_audio_path: resolved.referenceAudio || undefined,
    reference_text: resolved.referenceText || undefined,
    num_steps: numSteps(choice),
  }));

  const generate = async (targets: DubbingCue[]) => {
    const { engine, model, problem } = resolved;
    if (!engine || problem) { showToast("error", t(problem ?? "dubbing.noEngine")); return; }
    if (targets.length === 0) return;
    let { speakers } = session;
    if (needsCasting(speakers, resolved)) {
      try {
        ({ speakers } = await castDubbingSpeakers(session.id, engine, resolved.voice));
      } catch (error) {
        showToast("error", String(error));
        return;
      }
    }
    // 先定好每句用谁的声音，免得做到一半整体声音变了
    const queue = targets.map((cue) => ({ cue, voice: voiceOf(cue, speakers, resolved, catalog) }));
    let failed = 0;
    let reason = "";
    stopped.current = false;
    setProgress({ done: 0, total: queue.length });
    const work = async () => {
      while (!stopped.current) {
        const item = queue.shift();
        if (!item) return;
        try {
          await synthesize(item.cue, engine, item.voice);
        } catch (error) {
          failed += 1;
          reason ||= String(error);
        }
        setProgress((current) => current && { ...current, done: current.done + 1 });
      }
    };
    await Promise.all(Array.from({ length: model && canSpeakTogether(model) ? Math.min(choice.concurrency, targets.length) : 1 }, work));
    const latest = await getDubbingSession(session.id).catch(() => null);
    if (latest) onSession(latest);
    if (engine.kind === "local" && targets.length > 1) await releaseLocalTtsBatchWorkers().catch(() => undefined);
    setProgress(null);
    const overlong = latest?.cues.filter(MATCHES.overlong).length ?? 0;
    if (stopped.current) showToast("info", t("dubbing.batchCancelled"));
    else if (failed > 0) showToast("error", targets.length > 1 ? t("dubbing.batchPartial", { count: failed, error: reason }) : reason);
    else if (targets.length > 1) showToast(overlong > 0 ? "info" : "success", overlong > 0 ? t("dubbing.batchNeedsReview", { count: overlong }) : t("dubbing.batchComplete"));
  };

  const accept = async (targets: DubbingCue[]) => {
    stopped.current = false;
    if (targets.length > 1) setProgress({ done: 0, total: targets.length });
    try {
      for (const cue of targets) {
        if (stopped.current) break;
        await onCue(cue.index, (id) => acceptDubbingOverflow(id, session.id, cue.index));
        setProgress((current) => current && { ...current, done: current.done + 1 });
      }
    } catch (error) {
      if (!stopped.current) showToast("error", String(error));
    }
    setProgress(null);
  };

  const stop = () => {
    stopped.current = true;
    requests.current.forEach((id) => void cancelLocalTts(id).catch(() => undefined));
  };

  // ---- 改字、换声音 ----
  const update = async (cue: DubbingCue, change: { text?: string; voice_id?: string; speaker?: number }) => {
    try {
      onSession(await updateDubbingCue({ session_id: session.id, cue_index: cue.index, ...change }));
    } catch (error) {
      showToast("error", String(error));
    }
  };

  /** 双语字幕换一种语言念，声音也跟着换成会说它的 */
  const speakHalf = async (half: SpokenHalf) => {
    setAskHalf(null);
    try {
      const switched = await setDubbingSpokenHalf(session.id, half);
      onSession(switched);
      onChoice(fitLanguage(choice, catalog, spokenLanguage(switched)));
    } catch (error) {
      showToast("error", String(error));
    }
  };

  const voiceName = useCallback((cue: DubbingCue) => {
    const id = ownVoice(cue, resolved, catalog);
    const own = catalog.profiles.find((profile) => id && profile.cloud_voice_id === id);
    const builtIn = resolved.model?.voices.find((voice) => voice.id === id);
    return own?.name ?? (builtIn ? voiceDisplayName(builtIn, locale) : id);
  }, [catalog, resolved, locale]);

  /** 不单独指定时，这一句是谁的声音 */
  const plainVoice = (cue: DubbingCue | null) => (people > 0 && cue && cue.speaker !== null
    ? t("dubbing.useSpeakerVoice", { n: cue.speaker + 1 })
    : t("dubbing.useGlobalVoice"));

  const handlers = useRef<CueRowHandlers>(null!);
  handlers.current = {
    seek: (cue) => { skipScroll.current = true; player.handleSubtitleClick(cue.index); },
    changeText: (cue, text) => void update(cue, { text }),
    chooseVoice: (cue) => { setVoiceDraft(ownVoice(cue, resolved, catalog)); setVoiceCue(cue); },
    clearVoice: (cue) => void update(cue, { voice_id: "" }),
    chooseSpeaker: (cue, speaker) => void update(cue, { speaker }),
    generate: (cue) => void generate([cue]),
    accept: (cue) => void accept([cue]),
    listen: toggleSolo,
  };

  // ---- 导出与放行 ----
  const attempt = async (kind: NonNullable<typeof working>, work: () => Promise<void>) => {
    setWorking(kind);
    try {
      await work();
    } catch (error) {
      showToast("error", String(error));
    } finally {
      setWorking(null);
    }
  };
  const reveal = (path: string) => ({ label: t("dubbing.revealOutput"), run: () => void revealItemInDir(path).catch((error) => showToast("error", String(error))) });

  const exportAudio = async () => {
    const path = await saveDialog({
      defaultPath: exportPath(session, ".finalsub-dub.wav"),
      filters: [{ name: "WAV", extensions: ["wav"] }, { name: "MP3", extensions: ["mp3"] }],
    });
    if (path) await attempt("export", async () => onSession(await request((id) => exportDubbingAudio(id, session.id, path))));
  };

  const saveSubtitle = async () => {
    const extension = session.subtitle_path.split(".").pop()?.toLowerCase() ?? "srt";
    const path = await saveDialog({
      defaultPath: exportPath(session, `.finalsub-edited.${extension}`),
      filters: [{ name: t("dubbing.subtitleFiles"), extensions: [extension] }],
    });
    if (path) await attempt("save", async () => {
      const output = await exportDubbingSubtitle(session.id, path);
      showToast("success", t("dubbing.subtitleCopySuccess"), reveal(output));
    });
  };

  const writeBack = () => attempt("save", async () => {
    try {
      const result = await writeBackDubbingSubtitle(session.id);
      onSession(result.session);
      showToast("success", t("dubbing.writeBackSuccess"), reveal(result.backup_path));
    } catch (error) {
      if (!String(error).includes("finalsub:writeback-no-change")) throw error;
      showToast("info", t("dubbing.writeBackNoChange"));
    } finally {
      setWriteBackOpen(false);
    }
  });

  const release = () => task && attempt("release", async () => {
    apply([await approveTask(task.id)]);
    navigate("/tasks");
  });

  /** 合成要一条完整的配音。还没导出过，或改过之后没再导出，就先按默认名字存在字幕旁边 */
  const compose = () => attempt("compose", async () => {
    let audio = session.output_path;
    if (!audio) {
      const path = await freeOutputPath(exportPath(session, ".finalsub-dub.wav"));
      const exported = await request((id) => exportDubbingAudio(id, session.id, path));
      onSession(exported);
      audio = exported.output_path;
    }
    navigate("/subtitle-merge", {
      state: { compose: { video: session.video_path, subtitle: isQueueSubtitle(session.subtitle_path) ? null : session.subtitle_path, audio, session: session.id } },
    });
  });

  const name = sessionName(session);
  const canWriteBack = session.subtitle_dirty && !session.source_changed && !isQueueSubtitle(session.subtitle_path);

  return (
    <>
      <PageToolbar
        route="/dubbing"
        title={
          <>
            <button type="button" onClick={onBack} disabled={busy} className="toolbar-icon-btn -ml-1.5 disabled:opacity-40" aria-label={t("proofread.list.back")} title={t("proofread.list.back")}>
              <ArrowLeft size={17} />
            </button>
            <h1 className="truncate" title={session.subtitle_path}>{name}</h1>
            <span className="flex-none text-[13px] tabular-nums text-text-secondary max-sm:hidden">
              {t("dubbing.progress", { done: counts.ready, total: cues.length })}
            </span>
          </>
        }
      >
        <ActionMenu
          label={t("proofread.list.more")}
          variant="ghost"
          items={[
            ...(finished && next !== "export" ? [{ label: t("dubbing.exportAudio"), icon: <AudioLines size={15} />, disabled: locked, action: () => void exportAudio() }] : []),
            { label: t("dubbing.exportSubtitle"), icon: <Download size={15} />, disabled: locked, action: () => void saveSubtitle() },
            ...(canWriteBack ? [{ label: t("dubbing.writeBackSubtitle"), icon: <FileCheck2 size={15} />, disabled: locked, action: () => setWriteBackOpen(true) }] : []),
          ]}
        >
          {working === "export" && next !== "export" ? <LoaderCircle size={16} className="animate-spin" /> : <Ellipsis size={17} />}
        </ActionMenu>
        {next === "stop" && (
          <Button size="sm" variant="danger" onClick={stop}><Square size={12} className="fill-current" />{t("dubbing.cancelBatch")}</Button>
        )}
        {next === "generate" && (
          <Button size="sm" variant="primary" onClick={() => void generate(waiting)} disabled={locked} data-ready={Boolean(resolved.engine && !resolved.problem) || undefined}>
            <AudioLines size={15} />
            {t(counts.ready + counts.overlong > 0 ? "dubbing.generateRest" : "dubbing.generateAll", { count: waiting.length })}
          </Button>
        )}
        {next === "overlong" && (
          <Button size="sm" variant="attention" onClick={() => setFilter("overlong")} disabled={locked}>{t("dubbing.fixOverlong", { count: counts.overlong })}</Button>
        )}
        {next === "release" && (
          <Button size="sm" variant="primary" onClick={() => void release()} disabled={locked} data-ready="true">
            {working === "release" ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={15} />}
            {t("proofread.editor.release")}
          </Button>
        )}
        {next === "compose" && (
          <Button size="sm" variant="primary" onClick={() => void compose()} disabled={locked || !finished} data-ready="true">
            {working === "compose" ? <LoaderCircle size={14} className="animate-spin" /> : <Clapperboard size={15} />}
            {t("dubbing.goCompose")}
          </Button>
        )}
        {next === "export" && (
          <Button size="sm" variant="primary" onClick={() => void exportAudio()} disabled={locked || !finished} data-ready={!session.output_path || undefined}>
            {working === "export" ? <LoaderCircle size={14} className="animate-spin" /> : <Download size={14} />}
            {t("dubbing.exportAudio")}
          </Button>
        )}
      </PageToolbar>

      <div className="workbench">
        <section className="sheet editor-main" data-glass="sheet" aria-label={name}>
          <div className="editor-tool-row gap-2!">
            <Segmented
              className="segmented-scroll"
              label={t("dubbing.filterLabel")}
              value={filter}
              onChange={(value) => { setFilter(value); setLimit(WINDOW_STEP); }}
              options={(Object.keys(MATCHES) as CueFilter[]).filter((key) => key === "all" || counts[key] > 0).map((key) => ({
                value: key,
                label: <>{t(FILTER_LABELS[key])} <span className="tabular-nums opacity-60">{counts[key]}</span></>,
              }))}
            />
            {progress && progress.total > 1 ? (
              <div className="ml-auto flex min-w-40 items-center gap-3 pr-1">
                <Progress value={(progress.done / progress.total) * 100} stage="dub" label={t("dubbing.rowRunning")} />
                <span className="flex-none text-[12.5px] tabular-nums text-text-secondary">{progress.done} / {progress.total}</span>
              </div>
            ) : filter === "overlong" && counts.overlong > 1 && (
              <Button size="sm" className="ml-auto" disabled={locked} onClick={() => void accept(cues.filter(MATCHES.overlong))}>
                {t("dubbing.acceptAll")}
              </Button>
            )}
          </div>

          <div ref={list} className="editor-cues" data-testid="dubbing-cues">
            <div className="flex flex-col gap-2 p-2 empty:hidden">
              {inQueue && <Notice>{t("dubbing.inQueue")}</Notice>}
              {session.source_changed && !gated && (
                <Notice tone="warning" action={<Button size="sm" onClick={onRestart} disabled={locked}>{t("dubbing.restart")}</Button>}>{t("dubbing.sourceChanged")}</Notice>
              )}
              {canWriteBack && !gated && (
                <Notice action={<Button size="sm" onClick={() => setWriteBackOpen(true)} disabled={locked}>{t("dubbing.writeBackSubtitle")}</Button>}>{t("dubbing.textOnlyInDub")}</Notice>
              )}
              {session.output_path && finished && !gated && !inQueue && (
                <Notice
                  tone="success"
                  action={<Button size="sm" onClick={() => reveal(session.output_path as string).run()}><FolderOpen size={14} />{t("dubbing.revealOutput")}</Button>}
                >
                  {t("dubbing.outputReady", { name: baseName(session.output_path) })}
                </Notice>
              )}
            </div>
            {shown.slice(0, limit).map((cue) => (
              <DubbingCueRow
                key={cue.index}
                cue={cue}
                current={currentIndex === cue.index}
                locked={locked}
                generating={runningCues.includes(cue.index)}
                sounding={soloIndex === cue.index}
                voiceName={voiceName(cue)}
                canChooseVoice={!resolved.model?.clone_only}
                people={people}
                handlers={handlers}
              />
            ))}
            {shown.length > limit && (
              <div className="py-4 text-center">
                <Button size="sm" onClick={() => setLimit((value) => value + WINDOW_STEP)}>{t("dubbing.showMore", { count: Math.min(WINDOW_STEP, shown.length - limit) })}</Button>
              </div>
            )}
          </div>
        </section>

        <aside className="sheet editor-panel" data-glass="sheet" aria-label={t("dubbing.voiceTitle")}>
          {session.video_path && (
            <VideoPlayer
              videoPath={session.video_path}
              playerRef={player.playerRef}
              lines={lines}
              currentTime={player.currentTime}
              duration={player.duration}
              isPlaying={player.isPlaying}
              playbackRate={player.playbackRate}
              togglePlay={player.togglePlay}
              handlePlaybackState={player.handlePlaybackState}
              goToNextSubtitle={player.goToNextSubtitle}
              goToPreviousSubtitle={player.goToPreviousSubtitle}
              handleTimeUpdate={player.handleTimeUpdate}
              handleLoadedMetadata={player.handleLoadedMetadata}
              handleRateChange={player.handleRateChange}
              setPlaybackRate={player.setPlaybackRate}
              extra={hasDub && (
                <Segmented
                  label={t("dubbing.soundTrack")}
                  value={dubbed ? "dub" : "source"}
                  onChange={(value) => setDubbed(value === "dub")}
                  options={[{ value: "dub", label: t("dubbing.hearDub") }, { value: "source", label: t("dubbing.hearSource") }]}
                />
              )}
            />
          )}
          <div className="inspector-body">
            <VoiceSettings
              catalog={catalog}
              choice={choice}
              resolved={resolved}
              onChange={onChoice}
              language={language}
              bilingual={session.bilingual}
              onSpokenHalf={(half) => (hasDub ? setAskHalf(half) : void speakHalf(half))}
              disabled={locked}
            >
              {canCast && <SpeakerCast cast={cast} session={session} resolved={resolved} disabled={occupied} onListen={listenTo} />}
            </VoiceSettings>
            {redoable.length > 0 && (
              <div className="inspector-section">
                <Button onClick={() => void generate(redoable)} disabled={locked}>
                  <RefreshCw size={14} />
                  {t("dubbing.redoAll", { count: redoable.length })}
                </Button>
              </div>
            )}
          </div>
        </aside>
      </div>

      <Modal
        open={voiceCue !== null}
        onClose={() => setVoiceCue(null)}
        title={t("dubbing.ownVoiceTitle", { index: (voiceCue?.index ?? 0) + 1 })}
        subtitle={voiceCue?.text}
        size="sm"
        closeLabel={t("common.close")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setVoiceCue(null)}>{t("common.cancel")}</Button>
            <Button variant="primary" onClick={() => { if (voiceCue) void update(voiceCue, { voice_id: voiceDraft.trim() }); setVoiceCue(null); }}>{t("common.save")}</Button>
          </>
        }
      >
        {resolved.model ? (
          <Select value={voiceDraft} onChange={(event) => setVoiceDraft(event.target.value)} aria-label={t("dubbing.voice")}>
            <option value="">{plainVoice(voiceCue)}</option>
            <VoiceOptions voices={resolved.model.voices} />
          </Select>
        ) : (
          <Input value={voiceDraft} onChange={(event) => setVoiceDraft(event.target.value)} placeholder={plainVoice(voiceCue)} aria-label={t("dubbing.voiceId")} spellCheck={false} />
        )}
        <p className="field-hint mt-2">{t("dubbing.ownVoiceHint")}</p>
      </Modal>

      <Modal
        open={askHalf !== null}
        onClose={() => setAskHalf(null)}
        title={t("dubbing.switchLanguageTitle")}
        size="sm"
        closeLabel={t("common.close")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAskHalf(null)}>{t("common.cancel")}</Button>
            <Button variant="primary" onClick={() => { if (askHalf) void speakHalf(askHalf); }}>{t("dubbing.switchLanguage")}</Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-text-secondary">{t("dubbing.switchLanguageDesc")}</p>
      </Modal>

      <Modal
        open={writeBackOpen}
        onClose={() => setWriteBackOpen(false)}
        disableClose={working === "save"}
        title={t("dubbing.writeBackModalTitle")}
        titleId="dubbing-writeback-title"
        closeLabel={t("common.close")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setWriteBackOpen(false)} disabled={working === "save"}>{t("common.cancel")}</Button>
            <Button variant="primary" onClick={() => void writeBack()} disabled={working === "save"}>
              {working === "save" && <LoaderCircle size={14} className="animate-spin" />}
              {t("dubbing.writeBackConfirm")}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-text-secondary">{t("dubbing.writeBackModalDesc", { name: baseName(session.subtitle_path) })}</p>
        <p className="field-hint mt-3">{t("dubbing.writeBackFormatNotice")}</p>
      </Modal>
    </>
  );
}
