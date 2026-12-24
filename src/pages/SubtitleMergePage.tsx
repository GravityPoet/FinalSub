import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ChevronDown, Clapperboard, FolderOpen, ListVideo, LoaderCircle, Play, Trash2, X } from "lucide-react";
import { surgeLight } from "../components/LightField";
import { Monitor } from "../components/Monitor";
import { Page, PageToolbar } from "../components/PageToolbar";
import { SubtitleStylePresetManager } from "../components/SubtitleStylePresetManager";
import { Track } from "../components/Track";
import { ActionMenu } from "../components/ui/ActionMenu";
import { Button } from "../components/ui/Button";
import { Field } from "../components/ui/Field";
import { Input, Select } from "../components/ui/Input";
import { Notice } from "../components/ui/Notice";
import { Segmented } from "../components/ui/Segmented";
import { useToast } from "../components/ui/Toast";
import { composeRequiresMkv, defaultComposeOutputPath, isDefaultComposeOutput, replaceMediaExtension } from "../lib/compose";
import { setComposeActivity } from "../lib/composeActivity";
import { VIDEO_EXTENSIONS, baseName, folderOf, hasExtension } from "../lib/files";
import { useI18n, type TranslationKey } from "../lib/i18n";
import { formatWhen } from "../lib/languages";
import { isBuiltInStyle } from "../lib/subtitleStyles";
import { STAGE_ICONS, taskOutputs, type StageTone } from "../lib/stages";
import { useTaskFeed } from "../lib/taskFeed";
import {
  burnSubtitle,
  cancelBurnSubtitle,
  freeOutputPath,
  generateSubtitlePreview,
  getTaskReviewSource,
  getVideoEncoderInfo,
  getVideoMetadata,
  listen,
  openDialog,
  openPath,
  revealItemInDir,
  saveDialog,
  type SubtitleStyle,
  type Task,
  type VideoEncoderInfo,
  type VideoMetadata,
} from "../lib/tauri";
import { useFileDrop } from "../lib/useFileDrop";
import { useWorkspaceDraft } from "../lib/workspaceDraft";
import { StyleTuner } from "./compose/StyleTuner";
import { draftStyle, newDraft, validComposeDraft, type ComposeDraft } from "./compose/draft";
import { useRenderedSubtitle } from "./compose/useRenderedSubtitle";
import { createPendingFileFromVideo } from "./proofread/proofreadUtils";

const ROUTE = "/subtitle-merge";
const SUBTITLE_INPUTS = ["srt", "vtt", "ass", "ssa"];
const AUDIO_INPUTS = ["wav", "mp3", "m4a", "aac", "flac", "ogg", "opus"];
const ENCODING_PRESETS = ["ultrafast", "veryfast", "fast", "medium", "slow", "veryslow"];

/** 画质三档对应的 CRF；其他数值在“更多设置”里填 */
const QUALITY = { fine: 17, standard: 20, small: 26 } as const;

/** 音轨、字幕轨写进文件的语言代码（ISO 639-2） */
const TRACK_LANGUAGES: Array<[string, TranslationKey]> = [
  ["und", "merge.languageUnset"], ["zho", "language.zh"], ["eng", "language.en"], ["jpn", "language.ja"], ["kor", "language.ko"],
  ["yue", "language.yue"], ["deu", "language.de"], ["fra", "language.fr"], ["spa", "language.es"], ["ita", "language.it"],
  ["por", "language.pt"], ["rus", "language.ru"], ["nld", "language.nl"], ["pol", "language.pl"], ["ara", "language.ar"],
  ["hin", "language.hi"], ["vie", "language.vi"], ["tha", "language.th"], ["ind", "language.id"], ["tur", "language.tr"],
  ["ukr", "language.uk"], ["swe", "language.sv"],
];

type Panel = "source" | "subtitle" | "dub" | "compose";
const PANELS: Record<Panel, { label: TranslationKey; stage: StageTone; icon: keyof typeof STAGE_ICONS }> = {
  source: { label: "home.trackSource", stage: "source", icon: "source" },
  subtitle: { label: "home.trackSubtitle", stage: "subtitle", icon: "transcribe" },
  dub: { label: "home.trackDub", stage: "dub", icon: "dub" },
  compose: { label: "home.trackCompose", stage: "compose", icon: "compose" },
};

/** 从配音页“去合成”带过来的素材 */
interface HandedOver { video: string | null; subtitle: string | null; audio: string | null; session: string }

/** 任务里能直接拿来合成的字幕文件；歌词和纯文本不能烧进画面 */
const composableSubtitle = (task: Task) => taskOutputs(task).find((output) => output.kind === "subtitle" && hasExtension(output.path, SUBTITLE_INPUTS))?.path;
const canCompose = (task: Task) => hasExtension(task.media_path, VIDEO_EXTENSIONS) && Boolean(composableSubtitle(task));

function TrackLanguage({ id, value, disabled, onChange }: { id: string; value: string; disabled: boolean; onChange: (value: string) => void }) {
  const { t } = useI18n();
  return (
    <Select id={id} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
      {!TRACK_LANGUAGES.some(([code]) => code === value) && <option value={value}>{value}</option>}
      {TRACK_LANGUAGES.map(([code, label]) => <option key={code} value={code}>{t(label)}</option>)}
    </Select>
  );
}

export default function SubtitleMergePage() {
  const { t, locale } = useI18n();
  const { showToast } = useToast();
  const { tasks } = useTaskFeed();
  const navigate = useNavigate();
  const location = useLocation();
  const active = location.pathname === ROUTE;
  const { draft, setDraft, ready, error: draftError, retry } = useWorkspaceDraft(
    "compose",
    newDraft(t("merge.subtitleTrackDefaultTitle"), t("merge.audioTrackDefaultTitle")),
    validComposeDraft,
  );
  const { videoPath, subtitlePath, audioPath, outputPath, softSubtitle, audioMode, encoderMode, crf, result } = draft;
  const [panel, setPanel] = useState<Panel>("subtitle");
  const [progress, setProgress] = useState<number | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [showResult, setShowResult] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [metadata, setMetadata] = useState<VideoMetadata | null>(null);
  const [metadataError, setMetadataError] = useState("");
  const [encoder, setEncoder] = useState<VideoEncoderInfo | null>(null);
  const aspect = metadata?.width && metadata.height ? metadata.width / metadata.height : undefined;
  const { subtitle, style, error: subtitleError, linesAt, startAt } = useRenderedSubtitle(subtitlePath, active, aspect, (bilingual) => draftStyle(draft, bilingual));
  const [still, setStill] = useState<HTMLCanvasElement | null>(null);

  const processing = progress !== null;
  const busy = processing || previewing;
  const requiresMkv = composeRequiresMkv(softSubtitle, audioPath, audioMode);
  const composeReady = Boolean(videoPath && subtitlePath);
  const styledFile = hasExtension(subtitlePath, ["ass", "ssa"]);
  const resultPlayable = Boolean(result) && hasExtension(result, ["mp4"]);
  const watchingResult = showResult && resultPlayable;

  /** 改了任何一项，上一次的成片就和当前设置对不上了，主按钮回到“开始合成”。 */
  const change = useCallback((next: Partial<ComposeDraft>) => {
    setDraft((current) => ({ ...current, result: "", ...next }));
  }, [setDraft]);

  /** 动过的内置样式就是自己的了，不再跟着单双语换字号 */
  const tune = (next: Partial<SubtitleStyle>) => change({
    style: { ...style, ...next },
    ...(isBuiltInStyle(draft.activePresetId) && { activePresetId: null }),
  });

  const chooseVideo = useCallback((path: string) => setDraft((current) => ({
    ...current,
    result: "",
    videoPath: path,
    outputPath: current.outputPath && !isDefaultComposeOutput(current.outputPath, current.videoPath)
      ? current.outputPath
      : defaultComposeOutputPath(path, composeRequiresMkv(current.softSubtitle, current.audioPath, current.audioMode)),
  })), [setDraft]);

  useEffect(() => { if (ready && draft.interrupted) setNotice(t("merge.interrupted")); }, [ready]);
  useEffect(() => {
    if (ready) setDraft((current) => current.interrupted === processing ? current : { ...current, interrupted: processing });
    setComposeActivity(processing ? { progress, outputPath } : null);
  }, [processing, progress, outputPath, ready, setDraft]);

  useEffect(() => {
    setMetadata(null);
    setMetadataError("");
    if (!videoPath) return;
    let current = true;
    getVideoMetadata(videoPath)
      .then((loaded) => { if (current) setMetadata(loaded); })
      .catch((reason) => { if (current) setMetadataError(String(reason)); });
    return () => { current = false; };
  }, [videoPath]);

  useEffect(() => {
    getVideoEncoderInfo().then(setEncoder).catch(() => setEncoder({ available: false, platform_supported: true }));
  }, []);

  // 没有原声就没法混音；字幕可开关或双音轨只有 MKV 装得下。
  useEffect(() => {
    if (metadata?.audio_tracks === 0 && audioMode === "mix") change({ audioMode: "replace" });
  }, [audioMode, change, metadata]);
  useEffect(() => {
    if (!outputPath || processing) return;
    if (requiresMkv && !hasExtension(outputPath, ["mkv"])) change({ outputPath: replaceMediaExtension(outputPath, "mkv") });
    else if (!requiresMkv && !result && hasExtension(outputPath, ["mkv"]) && isDefaultComposeOutput(outputPath, videoPath)) change({ outputPath: replaceMediaExtension(outputPath, "mp4") });
  }, [change, outputPath, processing, requiresMkv, result, videoPath]);

  useEffect(() => {
    if (!processing || !outputPath) return;
    let disposed = false;
    const stops: Array<() => void> = [];
    const keep = (stop: () => void) => { if (disposed) stop(); else stops.push(stop); };
    void listen<{ burn_id: string; progress: number }>("subtitle-burn-updated", ({ payload }) => {
      if (payload.burn_id === outputPath) setProgress(payload.progress);
    }).then(keep);
    void listen<{ burn_id: string; encoder: string }>("subtitle-burn-fallback", ({ payload }) => {
      if (payload.burn_id === outputPath) setNotice(t("merge.hardwareFallback", { encoder: payload.encoder }));
    }).then(keep);
    return () => { disposed = true; stops.forEach((stop) => stop()); };
  }, [outputPath, processing, t]);

  const addFiles = async (paths: string[]) => {
    const video = paths.find((path) => hasExtension(path, VIDEO_EXTENSIONS));
    const subtitleFile = paths.find((path) => hasExtension(path, SUBTITLE_INPUTS));
    const audio = paths.find((path) => hasExtension(path, AUDIO_INPUTS));
    if (busy) { showToast("info", t("merge.busy")); return; }
    if (!video && !subtitleFile && !audio) { showToast("error", t("merge.unsupportedFile")); return; }
    const replacingVideo = Boolean(videoPath);
    if (video) chooseVideo(video);
    if (subtitleFile || audio) change({ ...(subtitleFile && { subtitlePath: subtitleFile }), ...(audio && { audioPath: audio }) });
    if (!video || subtitleFile || (subtitlePath && !replacingVideo)) return;
    // 只给了视频：找同一文件夹里的同名字幕，双语和译文优先
    const found = await createPendingFileFromVideo(video).catch(() => null);
    const nearby = [found?.detectedSubtitles.find(({ filePath }) => /bilingual|双语/i.test(filePath))?.filePath, found?.selectedTarget, found?.selectedSource];
    const match = nearby.find((path) => path && hasExtension(path, SUBTITLE_INPUTS));
    if (match) change({ subtitlePath: match });
    else if (!subtitlePath) showToast("info", t("merge.noMatchingSubtitle"));
  };
  const hovering = useFileDrop(active, (paths) => void addFiles(paths));

  const pick = async (kind: "video" | "subtitle" | "audio") => {
    const [name, extensions] = kind === "video"
      ? [t("merge.videoFiles"), VIDEO_EXTENSIONS]
      : kind === "subtitle" ? [t("merge.subtitleFiles"), SUBTITLE_INPUTS] : [t("merge.audioFiles"), AUDIO_INPUTS];
    const selected = await openDialog({ multiple: false, filters: [{ name, extensions }] });
    if (typeof selected === "string") await addFiles([selected]);
  };

  const fillFromTask = async (task: Task) => {
    if (busy) { showToast("info", t("merge.busy")); return; }
    // 顺便让应用能播放这个视频；读不到审核稿也不影响合成
    await getTaskReviewSource(task.id).catch(() => null);
    chooseVideo(task.media_path);
    change({ subtitlePath: composableSubtitle(task) ?? "", audioPath: task.pipeline?.dubbed_audio_path ?? "" });
    setPanel("subtitle");
  };

  // 配音页点“去合成”过来：素材直接填好
  const handed = active && ready ? (location.state as { compose?: HandedOver } | null)?.compose : undefined;
  const received = useRef<HandedOver | null>(null);
  useEffect(() => {
    if (!handed || received.current === handed) return;
    received.current = handed;
    navigate(ROUTE, { replace: true, state: null });
    if (processing) { showToast("info", t("merge.busy")); return; }
    const task = tasks.find((item) => item.pipeline?.dubbing_session_id === handed.session);
    if (handed.video) chooseVideo(handed.video);
    change({ subtitlePath: handed.subtitle ?? (task && composableSubtitle(task)) ?? "", audioPath: handed.audio ?? "", audioMode: "replace" });
    setPanel(handed.audio ? "dub" : "subtitle");
  }, [change, handed, navigate, processing, showToast, t, tasks, chooseVideo]);

  const clearSources = () => {
    const before = draft;
    change({ videoPath: "", subtitlePath: "", audioPath: "", outputPath: "" });
    setError("");
    setNotice("");
    showToast("info", t("merge.cleared"), { label: t("home.undoSource"), run: () => setDraft(before) });
  };

  const pickOutput = async () => {
    const selected = await saveDialog({
      defaultPath: outputPath || defaultComposeOutputPath(videoPath, requiresMkv),
      filters: [...(requiresMkv ? [] : [{ name: "MP4", extensions: ["mp4"] }]), { name: "MKV", extensions: ["mkv"] }],
    });
    if (selected) change({ outputPath: selected });
  };

  const start = async () => {
    setError("");
    setNotice("");
    setProgress(0);
    surgeLight();
    try {
      const wanted = isDefaultComposeOutput(outputPath, videoPath) ? defaultComposeOutputPath(videoPath, requiresMkv) : outputPath;
      const target = await freeOutputPath(wanted);
      change({ outputPath: target });
      const finished = await burnSubtitle({
        ...style,
        video_path: videoPath,
        subtitle_path: subtitlePath,
        output_path: target,
        crf,
        preset: draft.encodingPreset,
        encoder_mode: softSubtitle ? "cpu" : encoderMode,
        soft_subtitle: softSubtitle,
        audio_path: audioPath || undefined,
        audio_mode: audioPath ? audioMode : "keep",
        subtitle_language: draft.subtitleLanguage,
        subtitle_title: draft.subtitleTitle,
        audio_language: draft.audioLanguage,
        audio_title: draft.audioTitle,
      });
      change({ result: finished });
      setShowResult(true);
      surgeLight();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      if (message.includes("finalsub:burn-cancelled")) showToast("info", t("merge.cancelled"));
      else setError(message);
    } finally {
      setProgress(null);
    }
  };

  const attempt = (action: Promise<unknown>) => action.catch((reason) => setError(String(reason)));

  const tryTenSeconds = async () => {
    setPreviewing(true);
    setError("");
    await attempt(generateSubtitlePreview({ ...style, video_path: videoPath, subtitle_path: subtitlePath, output_path: "", crf, preset: "ultrafast", encoder_mode: "cpu" })
      .then(() => showToast("success", t("merge.previewSuccess"))));
    setPreviewing(false);
  };

  if (!ready) {
    return (
      <Page>
        {draftError
          ? <Notice tone="danger" action={<Button size="sm" onClick={retry}>{t("common.retry")}</Button>}>{t("workspace.loadFailed")} {draftError}</Notice>
          : <p className="text-text-secondary">{t("home.loading")}</p>}
      </Page>
    );
  }

  const candidates = tasks.filter(canCompose).slice(0, 12);
  const candidateParts = (task: Task) => [
    t("home.trackSubtitle"),
    task.pipeline?.dubbed_audio_path && t("home.trackDub"),
  ].filter(Boolean).join(" + ");
  const quality = (Object.keys(QUALITY) as Array<keyof typeof QUALITY>).find((key) => QUALITY[key] === crf) ?? "custom";
  const details = metadata ? [
    `${metadata.width} × ${metadata.height}`,
    metadata.duration_string.replace(/\.\d+$/, ""),
    `${metadata.fps} fps`,
    metadata.codec.toUpperCase(),
    metadata.audio_tracks ? metadata.audio_codec?.toUpperCase() : t("merge.silentVideo"),
  ].filter(Boolean) as string[] : [];
  const panelInfo = PANELS[panel];
  const PanelIcon = STAGE_ICONS[panelInfo.icon];
  const removeChip = (label: string, onClick: () => void) => (
    <button type="button" className="lane-chip !px-2.5" disabled={busy} onClick={onClick} aria-label={label} title={label}><X size={14} /></button>
  );

  const missing = (text: string, button: string, kind: "video" | "subtitle" | "audio") => (
    <section className="inspector-section">
      <p className="field-hint">{text}</p>
      <Button size="sm" className="self-start" onClick={() => void pick(kind)}><FolderOpen size={14} />{button}</Button>
    </section>
  );
  const fileRow = (path: string, kind: "video" | "subtitle" | "audio") => (
    <div className="flex items-center gap-3">
      <p className="min-w-0 flex-1 truncate text-[13.5px] font-medium" title={path}>{baseName(path)}</p>
      <Button size="sm" disabled={busy} onClick={() => void pick(kind)}>{t("home.replaceSource")}</Button>
    </div>
  );
  const trackFields = (kind: "subtitle" | "audio") => (
    <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2.5">
      <Field label={t("merge.trackLanguage")} htmlFor={`merge-${kind}-language`}>
        <TrackLanguage
          id={`merge-${kind}-language`}
          value={kind === "subtitle" ? draft.subtitleLanguage : draft.audioLanguage}
          disabled={busy}
          onChange={(code) => change(kind === "subtitle" ? { subtitleLanguage: code } : { audioLanguage: code })}
        />
      </Field>
      <Field label={t("merge.trackTitle")} htmlFor={`merge-${kind}-title`}>
        <Input
          id={`merge-${kind}-title`}
          value={kind === "subtitle" ? draft.subtitleTitle : draft.audioTitle}
          maxLength={128}
          disabled={busy}
          onChange={(event) => change(kind === "subtitle" ? { subtitleTitle: event.target.value } : { audioTitle: event.target.value })}
        />
      </Field>
    </div>
  );

  const inspectors: Record<Panel, ReactNode> = {
    source: !videoPath ? missing(t("merge.videoHint"), t("merge.selectVideo"), "video") : (
      <section className="inspector-section">
        {fileRow(videoPath, "video")}
        {metadataError && <Notice tone="warning">{t("merge.metadataError", { error: metadataError })}</Notice>}
        {metadata && (
          <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-5 gap-y-2 text-[13px] tabular-nums">
            {([
              ["merge.resolution", `${metadata.width} × ${metadata.height}`],
              ["merge.duration", metadata.duration_string],
              ["merge.fps", `${metadata.fps} fps`],
              ["merge.codec", metadata.codec.toUpperCase()],
              ["merge.sourceAudio", metadata.audio_tracks
                ? [metadata.audio_codec?.toUpperCase(), metadata.audio_sample_rate && `${metadata.audio_sample_rate / 1000} kHz`, metadata.audio_tracks > 1 && t("merge.audioTrackCount", { count: metadata.audio_tracks })].filter(Boolean).join(" · ")
                : t("merge.silentVideo")],
            ] as const).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-text-tertiary">{t(label)}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>
    ),

    subtitle: (
      <>
        <section className="inspector-section">
          {subtitlePath ? fileRow(subtitlePath, "subtitle") : (
            <Button size="sm" className="self-start" onClick={() => void pick("subtitle")}><FolderOpen size={14} />{t("merge.selectSubtitle")}</Button>
          )}
          {subtitleError && <Notice tone="danger">{subtitleError}</Notice>}
          <Segmented
            label={t("home.composeSubtitleMode")}
            value={softSubtitle ? "soft" : "hard"}
            onChange={(mode) => { if (!busy) change({ softSubtitle: mode === "soft" }); }}
            options={[
              { value: "hard", label: t("home.burnIn"), testId: "compose-mode-hard", disabled: busy },
              { value: "soft", label: t("home.softTrack"), testId: "compose-mode-soft", disabled: busy },
            ]}
            className="w-full"
          />
          <p className="field-hint">{t(softSubtitle ? "merge.softSubtitleDesc" : "merge.hardSubtitleDesc")}</p>
          {softSubtitle && trackFields("subtitle")}
        </section>
        {!softSubtitle && (
          <>
            <section className="inspector-section">
              <h3 className="section-title">{t("merge.subtitleStyle")}</h3>
              {styledFile && <p className="field-hint">{t("merge.styledFileHint")}</p>}
              <SubtitleStylePresetManager
                currentStyle={style}
                bilingual={subtitle?.bilingual ?? false}
                still={still}
                activePresetId={draft.activePresetId}
                disabled={busy}
                onApply={(next, activePresetId) => change({ style: next, activePresetId })}
                onActivePresetRemoved={() => change({ activePresetId: null })}
              />
            </section>
            <StyleTuner style={style} bilingual={subtitle?.bilingual ?? false} disabled={busy} onChange={tune} />
          </>
        )}
      </>
    ),

    dub: !audioPath ? missing(t("merge.audioComposeEmpty"), t("merge.selectAudio"), "audio") : (
      <>
        <section className="inspector-section">
          {fileRow(audioPath, "audio")}
          <Segmented
            label={t("merge.audioCompose")}
            value={audioMode}
            onChange={(mode) => change({ audioMode: mode })}
            options={(["replace", "mix", "add-track"] as const).map((mode) => ({
              value: mode,
              label: t(`merge.audioMode.${mode}`),
              testId: `compose-audio-mode-${mode}`,
              disabled: busy || (mode === "mix" && metadata?.audio_tracks === 0),
            }))}
            className="w-full"
          />
          <p className="field-hint">{t(`merge.audioMode.${audioMode}Desc`)}</p>
          {metadata?.audio_tracks === 0 && <p className="field-hint text-warning">{t("merge.mixNeedsSourceAudio")}</p>}
        </section>
        <section className="inspector-section">{trackFields("audio")}</section>
      </>
    ),

    compose: (
      <>
        <section className="inspector-section">
          <Field label={t("merge.saveTo")} hint={t(requiresMkv ? "merge.saveToMkvHint" : "merge.saveToHint")}>
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1" title={outputPath || undefined}>
                <p className="truncate text-[13.5px] font-medium">{outputPath ? baseName(outputPath) : t("merge.outputPending")}</p>
                {outputPath && <p className="field-hint truncate">{folderOf(outputPath)}</p>}
              </div>
              <Button size="sm" disabled={busy || !videoPath} onClick={() => void pickOutput()}>{t("merge.changeOutput")}</Button>
            </div>
          </Field>
        </section>
        {softSubtitle ? (
          <section className="inspector-section"><p className="field-hint">{t("merge.softNoEncode")}</p></section>
        ) : (
          <>
            <section className="inspector-section">
              <Field label={t("merge.quality")} hint={quality === "custom" ? t("merge.qualityCustomHint", { value: crf }) : t(`merge.quality.${quality}Desc`)}>
                <Segmented
                  label={t("merge.quality")}
                  value={quality}
                  onChange={(next) => { if (next !== "custom") change({ crf: QUALITY[next] }); }}
                  options={(["fine", "standard", "small"] as const).map((key) => ({ value: key as typeof quality, label: t(`merge.quality.${key}`), disabled: busy }))}
                  className="w-full"
                />
              </Field>
              <Button size="sm" className="self-start" disabled={busy || !composeReady} onClick={() => void tryTenSeconds()}>
                {previewing ? <LoaderCircle size={14} className="animate-spin" /> : <Play size={14} />}
                {t(previewing ? "merge.generatingPreview" : "merge.generatePreview")}
              </Button>
            </section>
            <details className="disclosure" data-testid="video-encoder-panel">
              <summary><ChevronDown size={15} aria-hidden="true" />{t("merge.moreSettings")}</summary>
              <div className="inspector-section">
                <Field
                  label={t("merge.encoderMode")}
                  hint={t(`merge.encoderMode.${encoderMode}Desc`)}
                  action={(
                    <span className="text-xs text-text-tertiary" data-testid="video-encoder-status">
                      {!encoder ? t("merge.hardwareChecking") : encoder.available ? encoder.encoder_label : t(encoder.platform_supported ? "merge.hardwareUnavailable" : "merge.hardwareUnsupported")}
                    </span>
                  )}
                >
                  <Segmented
                    label={t("merge.encoderMode")}
                    value={encoderMode}
                    onChange={(mode) => change({ encoderMode: mode })}
                    options={(["auto", "hardware", "cpu"] as const).map((mode) => ({
                      value: mode,
                      label: t(`merge.encoderMode.${mode}`),
                      testId: `video-encoder-${mode}`,
                      disabled: busy || (mode === "hardware" && !encoder?.available),
                    }))}
                    className="w-full"
                  />
                </Field>
                <div className="grid grid-cols-2 gap-2.5">
                  <Field label={t("merge.encodingPreset")} htmlFor="merge-encoding-preset">
                    <Select id="merge-encoding-preset" value={draft.encodingPreset} disabled={busy || encoderMode === "hardware"} onChange={(event) => change({ encodingPreset: event.target.value })}>
                      {ENCODING_PRESETS.map((value) => <option key={value} value={value}>{t(`merge.preset.${value}` as TranslationKey)}</option>)}
                    </Select>
                  </Field>
                  <Field label={t("merge.crf")} htmlFor="merge-quality" hint={t("merge.crfHint")}>
                    <Input id="merge-quality" type="number" min={0} max={51} value={crf} disabled={busy} onChange={(event) => change({ crf: Math.min(51, Math.max(0, Math.round(Number(event.target.value)))) })} />
                  </Field>
                </div>
              </div>
            </details>
          </>
        )}
      </>
    ),
  };

  return (
    <div className="workbench">
      <PageToolbar route={ROUTE}>
        {candidates.length > 0 && !processing && (
          <ActionMenu
            label={t("merge.fromQueue")}
            items={candidates.map((task) => ({
              label: task.media_name,
              detail: `${candidateParts(task)} · ${formatWhen(task.updated_at || task.created_at, locale)}`,
              action: () => void fillFromTask(task),
            }))}
          >
            <ListVideo size={14} />
            <span className="max-lg:sr-only">{t("merge.fromQueue")}</span>
            <ChevronDown size={13} className="opacity-60" />
          </ActionMenu>
        )}
        {processing ? (
          <>
            <span className="flex items-center gap-2 text-[13px] tabular-nums text-text-secondary" role="status">
              <LoaderCircle size={14} className="animate-spin" />
              {t("merge.burningAt", { percent: Math.floor(progress) })}
            </span>
            <Button size="sm" onClick={() => void attempt(cancelBurnSubtitle(outputPath))}>{t("merge.cancelBurn")}</Button>
          </>
        ) : result ? (
          <>
            <button type="button" className="toolbar-icon-btn" onClick={() => void attempt(revealItemInDir(result))} aria-label={t("merge.revealOutput")} title={t("merge.revealOutput")}>
              <FolderOpen size={16} />
            </button>
            <Button size="sm" variant="primary" onClick={() => void attempt(openPath(result))}><Play size={12} className="fill-current" />{t("merge.openOutput")}</Button>
          </>
        ) : (
          <Button size="sm" variant="primary" data-ready={composeReady} disabled={!composeReady || busy} title={composeReady ? undefined : t(videoPath ? "merge.needSubtitle" : "merge.needVideo")} onClick={() => void start()}>
            <Clapperboard size={14} />
            {t("merge.startBurn")}
          </Button>
        )}
      </PageToolbar>

      <div className="workbench-main home-main">
        {draftError && <Notice tone="danger">{t("workspace.saveFailed")} {draftError}</Notice>}
        {error && (
          <Notice tone="danger" action={<button type="button" className="toolbar-icon-btn -my-1.5" aria-label={t("common.close")} onClick={() => setError("")}><X size={15} /></button>}>
            <p className="font-medium">{t("merge.failed")}</p>
            <p className="mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap text-[12.5px]">{error}</p>
          </Notice>
        )}
        {notice && (
          <Notice tone="warning" action={<button type="button" className="toolbar-icon-btn -my-1.5" aria-label={t("common.close")} onClick={() => setNotice("")}><X size={15} /></button>}>
            {notice}
          </Notice>
        )}

        <div className="sheet home-stage" data-glass="sheet" data-testid="compose-monitor">
          <Monitor
            path={watchingResult ? result : videoPath}
            name={baseName(watchingResult ? result : videoPath)}
            kind="video"
            metadata={metadata}
            active={active}
            dragActive={hovering}
            style={softSubtitle ? undefined : style}
            lines={watchingResult ? [] : subtitle ? linesAt : [t("merge.sampleLine")]}
            bilingual={subtitle?.bilingual}
            startAt={watchingResult ? 0 : startAt}
            onMoveSubtitle={busy || watchingResult ? undefined : tune}
            // 成片里已经有字幕了，样式卡还是垫原来的画面
            onStill={(next) => { if (!watchingResult) setStill(next); }}
            corner={resultPlayable && (
              <Segmented
                label={t("merge.watching")}
                value={watchingResult ? "result" : "edit"}
                onChange={(view) => setShowResult(view === "result")}
                options={[{ value: "edit", label: t("merge.watchPreview") }, { value: "result", label: t("merge.watchResult") }]}
              />
            )}
          >
            <div
              className="flex h-full cursor-pointer flex-col items-center justify-center px-6 pb-[12%] text-center"
              onClick={(event) => { if (!(event.target as HTMLElement).closest("button")) void pick("video"); }}
            >
              <p className="text-[17px] font-semibold">{t("merge.dropTitle")}</p>
              <p className="mt-1 text-[13px] text-text-secondary">{t("merge.dropHint")}</p>
              <Button variant="primary" className="mt-5" onClick={() => void pick("video")}><FolderOpen size={15} />{t("merge.selectVideo")}</Button>
              {candidates.length > 0 && (
                <div className="monitor-picks">
                  <span className="text-[13px] text-text-secondary">{t("merge.recentFromQueue")}</span>
                  {candidates.slice(0, 3).map((task) => (
                    <button key={task.id} type="button" className="btn btn-sm btn-secondary max-w-52" title={`${task.media_name} · ${candidateParts(task)}`} onClick={() => void fillFromTask(task)}>
                      <span className="truncate">{task.media_name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Monitor>
        </div>

        <section className="sheet flex-none" data-glass="sheet">
          {(videoPath || subtitlePath || audioPath) && (
            <div className="flex min-h-11 flex-none items-center gap-3 border-b border-border-subtle pl-3.5 pr-2">
              <p className="min-w-0 truncate text-sm font-semibold" title={videoPath}>{videoPath ? baseName(videoPath) : t("merge.needVideo")}</p>
              <p className="min-w-0 flex-1 truncate text-[13px] tabular-nums text-text-tertiary">
                {metadataError ? <span className="text-danger" title={metadataError}>{t("merge.metadataError", { error: metadataError })}</span> : details.join("　")}
              </p>
              <Button variant="ghost" size="sm" className="px-2" disabled={busy} aria-label={t("merge.clear")} title={t("merge.clear")} onClick={clearSources}>
                <Trash2 size={15} />
              </Button>
            </div>
          )}
          <div className="tracks">
            <Track
              stage="source"
              icon={STAGE_ICONS.source}
              label={t("home.trackSource")}
              selected={panel === "source"}
              onSelect={() => setPanel("source")}
              onActivate={() => void pick("video")}
              on={Boolean(videoPath)}
              summary={baseName(videoPath)}
              offLabel={t("merge.selectVideo")}
            />
            <Track
              stage="subtitle"
              icon={STAGE_ICONS.transcribe}
              label={t("home.trackSubtitle")}
              selected={panel === "subtitle"}
              onSelect={() => setPanel("subtitle")}
              onActivate={() => void pick("subtitle")}
              on={Boolean(subtitlePath)}
              summary={`${baseName(subtitlePath)} · ${t(softSubtitle ? "home.softTrack" : "home.burnIn")}`}
              offLabel={t("merge.selectSubtitle")}
              blocked={subtitleError ? t("merge.unreadable") : undefined}
              extra={subtitlePath ? removeChip(t("merge.removeSubtitle"), () => change({ subtitlePath: "" })) : undefined}
            />
            <Track
              stage="dub"
              icon={STAGE_ICONS.dub}
              label={t("home.trackDub")}
              selected={panel === "dub"}
              onSelect={() => setPanel("dub")}
              onActivate={() => void pick("audio")}
              on={Boolean(audioPath)}
              summary={`${baseName(audioPath)} · ${t(`merge.audioMode.${audioMode}`)}`}
              offLabel={t("merge.dubOff")}
              extra={audioPath ? removeChip(t("merge.removeAudio"), () => change({ audioPath: "" })) : undefined}
            />
            <Track
              stage="compose"
              icon={STAGE_ICONS.compose}
              label={t("home.trackCompose")}
              selected={panel === "compose"}
              onSelect={() => setPanel("compose")}
              on={composeReady}
              progress={progress ?? undefined}
              summary={processing
                ? t("merge.burningAt", { percent: Math.floor(progress) })
                : `${result ? t("merge.finished") : baseName(outputPath)} · ${result ? baseName(result) : softSubtitle ? t("merge.keepPicture") : quality === "custom" ? `CRF ${crf}` : t(`merge.quality.${quality}`)}`}
              offLabel={t("merge.outputPending")}
            />
          </div>
        </section>
      </div>

      <aside className="sheet inspector" data-glass="sheet" data-stage={panelInfo.stage} aria-label={t(panelInfo.label)}>
        <div className="inspector-head">
          <PanelIcon size={17} strokeWidth={1.9} className="stage-ink flex-none" aria-hidden="true" />
          <h2 className="text-[14px] font-semibold">{t(panelInfo.label)}</h2>
        </div>
        <div className="inspector-body" key={panel}>{inspectors[panel]}</div>
      </aside>
    </div>
  );
}
