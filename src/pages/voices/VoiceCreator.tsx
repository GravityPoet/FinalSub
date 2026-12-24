import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AudioLines, ChevronDown, FolderOpen, LoaderCircle, Mic } from "lucide-react";
import { PageToolbar } from "../../components/PageToolbar";
import type { SaveHandle } from "../../components/UnsavedGuard";
import { VoiceRecorder } from "../../components/VoiceRecorder";
import { clockText, useWaveform } from "../../components/Waveform";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { FormRow } from "../../components/ui/FormRow";
import { Input, Select, Textarea } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { Segmented } from "../../components/ui/Segmented";
import { Switch } from "../../components/ui/Switch";
import { useI18n, type TranslationKey } from "../../lib/i18n";
import { SUBTITLE_EXTENSIONS, baseName, hasExtension } from "../../lib/files";
import { formatWhen } from "../../lib/languages";
import { useTaskFeed } from "../../lib/taskFeed";
import {
  createCloudVoiceProfile, createVoiceProfile, discardPreparedVoiceSample, discardVoiceRecording, fileAssetUrl, getTaskReviewSource,
  inspectVoiceSource, listVoiceSubtitleCues, openDialog, prepareVoiceSample,
  type PreparedVoiceSample, type TtsProviderProfile, type VoiceCloneEngine, type VoiceProfile, type VoiceProfileLanguage, type VoiceSourceInfo, type VoiceSubtitleCue,
} from "../../lib/tauri";
import { reasonText, useProblem } from "../../lib/useProblem";
import type { CloneGap } from "../dubbing/voice";
import { ClipPicker } from "./ClipPicker";
import { CLIP_LIMITS, QUALITY, VOICE_MEDIA, clipFromCue, fitClip, issueText, spokenClip, type Clip } from "./voiceClip";

const RECORD_HINTS: Record<VoiceCloneEngine, TranslationKey> = {
  zipvoice: "voices.recordHint",
  elevenlabs: "voices.cloudRecordHint",
  volcengine: "voices.volcRecordHint",
};

interface VoiceCreatorProps {
  /** 能克隆声音的云端服务 */
  providers: TtsProviderProfile[];
  /** 还不能用本机音色念时差什么 */
  gap: CloneGap | null;
  /** 已有的音色名，取默认名时避开 */
  names: string[];
  /** 拖进窗口的文件 */
  dropped: string[] | null;
  hovering: boolean;
  handle: SaveHandle;
  onDirty: (dirty: boolean, name: string) => void;
  onCreated: (profile: VoiceProfile) => void;
}

/** 新建音色：给一段声音、框出一段、填两行字就能建，质量在背后自动检查。 */
export function VoiceCreator({ providers, gap, names, dropped, hovering, handle, onDirty, onCreated }: VoiceCreatorProps) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const { tasks } = useTaskFeed();
  const { problem, report, clear, errorAt } = useProblem();
  /** 存到哪个云端服务；空字符串是这台电脑 */
  const [target, setTarget] = useState("");
  const [source, setSource] = useState<VoiceSourceInfo | null>(null);
  const [recording, setRecording] = useState(false);
  /** 刚录的临时文件，建好或换掉以后要清理 */
  const [recorded, setRecorded] = useState("");
  const [clip, setClip] = useState<Clip>({ start: 0, length: 0 });
  const [cues, setCues] = useState<VoiceSubtitleCue[]>([]);
  const [denoise, setDenoise] = useState(false);
  const [name, setName] = useState("");
  const [language, setLanguage] = useState<VoiceProfileLanguage>(locale === "en" ? "en" : "zh");
  const [text, setText] = useState("");
  const [slot, setSlot] = useState("");
  const [enableMss, setEnableMss] = useState(false);
  const [consent, setConsent] = useState(false);
  const [upload, setUpload] = useState(false);
  const [busy, setBusy] = useState<"" | "open" | "create">("");
  const [checked, setChecked] = useState<{ key: string; sample?: PreparedVoiceSample; error?: string }>({ key: "" });
  /** 亲手选过位置以后，波形读出来也不再自动挑 */
  const picked = useRef(false);
  const named = useRef(false);

  const provider = providers.find((item) => item.id === target);
  const engine: VoiceCloneEngine = !provider ? "zipvoice" : provider.protocol === "elevenlabs" ? "elevenlabs" : "volcengine";
  const limits = CLIP_LIMITS[engine];
  const levels = useWaveform(source?.path ?? "");

  useEffect(() => {
    if (source && levels.length > 0 && !picked.current) setClip(spokenClip(levels, source.duration_ms, CLIP_LIMITS[engine]));
  }, [engine, levels, source]);

  // 选好位置就自动剪出来检查，不用再点一次“分析”
  const key = source ? [source.path, engine, clip.start, clip.length, denoise].join("|") : "";
  useEffect(() => {
    if (!source) return;
    let current = true;
    const timer = window.setTimeout(() => {
      prepareVoiceSample({
        source_path: source.path,
        start_ms: clip.start,
        duration_ms: clip.length,
        engine,
        local_denoise: engine === "zipvoice" && denoise,
      })
        .then((sample) => {
          if (current) setChecked({ key, sample });
          else void discardPreparedVoiceSample(sample.token).catch(() => undefined);
        })
        .catch((reason) => { if (current) setChecked({ key, error: reasonText(reason) }); });
    }, 450);
    return () => { current = false; window.clearTimeout(timer); };
    // key 已经包含了其余几项
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const token = checked.sample?.token;
  useEffect(() => () => { if (token) void discardPreparedVoiceSample(token).catch(() => undefined); }, [token]);
  useEffect(() => () => { if (recorded) void discardVoiceRecording(recorded).catch(() => undefined); }, [recorded]);

  const checking = Boolean(source) && checked.key !== key;
  const sample = checking ? undefined : checked.sample;
  const checkError = checking ? undefined : checked.error;

  const defaultName = (base: string) => {
    let candidate = base;
    for (let count = 2; names.includes(candidate); count += 1) candidate = `${base} ${count}`;
    return candidate;
  };

  const loadCues = async (path: string) => {
    try {
      setCues(await listVoiceSubtitleCues(path));
    } catch (reason) {
      report({ message: reasonText(reason) });
    }
  };

  const openMedia = async (path: string, fromMicrophone = false) => {
    setBusy("open");
    clear();
    try {
      const info = await inspectVoiceSource(path);
      if (info.duration_ms < limits.min) throw new Error(t("voices.sourceTooShort", { min: limits.min / 1000 }));
      picked.current = false;
      setSource(info);
      setClip(fitClip(0, limits.ideal, info.duration_ms, limits));
      setCues([]);
      setRecorded(fromMicrophone ? info.path : "");
      setRecording(false);
      if (!named.current) setName(defaultName(fromMicrophone ? t("voices.defaultName") : baseName(info.file_name).replace(/\.[^.]+$/, "").slice(0, 60)));
      setText(fromMicrophone ? t("voices.recordScript") : "");

      // 这个文件转写过，台词直接拿来用
      const task = fromMicrophone ? undefined : tasks.find((item) => item.media_path === path && item.status === "done");
      const review = task && await getTaskReviewSource(task.id).catch(() => null);
      if (review) {
        setCues(await listVoiceSubtitleCues(review.source_path).catch(() => []));
        const spoken = review.source_language.split("-")[0];
        if (spoken === "zh" || spoken === "en") setLanguage(spoken);
      }
    } catch (reason) {
      if (fromMicrophone) void discardVoiceRecording(path).catch(() => undefined);
      report({ message: reasonText(reason) });
    } finally {
      setBusy("");
    }
  };

  const take = async (paths: string[]) => {
    const media = paths.find((path) => hasExtension(path, VOICE_MEDIA));
    const subtitle = paths.find((path) => hasExtension(path, SUBTITLE_EXTENSIONS));
    if (media) await openMedia(media);
    if (subtitle && (media || source)) await loadCues(subtitle);
    if (!media && !(subtitle && source)) report({ message: t("voices.unsupportedFile") });
  };
  const taking = useRef(take);
  taking.current = take;
  useEffect(() => { if (dropped) void taking.current(dropped); }, [dropped]);

  const pick = async (kind: "media" | "subtitle") => {
    const selected = await openDialog({
      multiple: false,
      filters: [kind === "media"
        ? { name: t("voices.mediaFiles"), extensions: VOICE_MEDIA }
        : { name: t("voices.subtitleFiles"), extensions: SUBTITLE_EXTENSIONS }],
    });
    if (typeof selected === "string") await take([selected]);
  };

  const change = useCallback((next: Clip) => {
    picked.current = true;
    setClip(next);
    clear();
  }, [clear]);

  const pickCue = (index: number) => {
    const found = source && clipFromCue(cues, index, source.duration_ms, limits);
    if (!found) return;
    change({ start: found.start, length: found.length });
    if (found.text) setText(found.text);
  };

  const pickTarget = (next: string) => {
    const chosen = providers.find((item) => item.id === next);
    const wanted = CLIP_LIMITS[!chosen ? "zipvoice" : chosen.protocol === "elevenlabs" ? "elevenlabs" : "volcengine"];
    setTarget(next);
    // 换了去处，之前的上传许可不作数
    setUpload(false);
    setSlot("");
    if (source) setClip(fitClip(clip.start, wanted.ideal, source.duration_ms, wanted));
    clear();
  };

  const startOver = () => {
    setSource(null);
    setRecorded("");
    setCues([]);
    setText("");
    clear();
  };

  const missing = () => {
    if (!source) return { spot: "voice-source", message: t("voices.needSource") };
    if (checking) return { message: t("voices.stillChecking") };
    if (!sample) return { message: checkError ?? t("voices.needSource") };
    if (!sample.can_create) {
      const worst = sample.quality.issues.find((issue) => issue.severity === "error") ?? sample.quality.issues[0];
      return { message: worst ? issueText(worst, engine, t) : t("voices.qualityPoor") };
    }
    if (!name.trim()) return { spot: "voice-name", message: t("voices.nameMissing") };
    if (engine === "zipvoice" && !text.trim()) return { spot: "voice-text", message: t("voices.textMissing") };
    if (engine === "volcengine" && !slot.trim().startsWith("S_")) return { spot: "voice-slot", message: t("voices.slotMissing") };
    if (!consent) return { spot: "voice-consent", message: t("voices.consentMissing") };
    if (provider && !upload) return { spot: "voice-upload", message: t("voices.uploadMissing", { name: provider.name }) };
    return null;
  };

  const create = async (): Promise<boolean> => {
    clear();
    const found = missing();
    if (found) { report(found); return false; }
    if (!sample) return false;
    setBusy("create");
    try {
      const shared = { token: sample.token, name: name.trim(), language, consent };
      const profile = provider
        ? await createCloudVoiceProfile({
          ...shared,
          provider_id: provider.id,
          upload_consent: upload,
          voice_id: slot.trim(),
          remove_background_noise: denoise,
          enable_mss: enableMss,
        })
        : await createVoiceProfile({ ...shared, reference_text: text.trim() });
      onCreated(profile);
      return true;
    } catch (reason) {
      report({ message: reasonText(reason) });
      return false;
    } finally {
      setBusy("");
    }
  };

  useEffect(() => { handle.current = create; });
  useEffect(() => { onDirty(Boolean(source), name || t("voices.newVoice")); }, [name, onDirty, source, t]);

  const seen = new Set<string>();
  const spoken = tasks.filter((task) => {
    if (task.status !== "done" || !hasExtension(task.media_path, VOICE_MEDIA) || seen.has(task.media_path)) return false;
    seen.add(task.media_path);
    return true;
  }).slice(0, 4);

  return (
    <>
      <PageToolbar route="/voices">
        <Button size="sm" variant="primary" data-ready={Boolean(sample?.can_create)} disabled={!source || checking || busy !== ""} onClick={() => void create()}>
          {busy === "create" && <LoaderCircle size={14} className="animate-spin" />}
          {t(busy === "create" ? "voices.creating" : "voices.createAction")}
        </Button>
      </PageToolbar>

      <section className="sheet split-detail" data-glass="sheet" aria-label={t("voices.newVoice")}>
        <header className="inspector-head">
          <h2 className="truncate text-[15px] font-semibold">{t("voices.newVoice")}</h2>
        </header>

        <div className="split-body">
          {((problem && !problem.spot) || (!provider && gap)) && (
            <div className="space-y-2.5 px-4 pt-4">
              {problem && !problem.spot && <Notice tone="danger">{problem.message}</Notice>}
              {!provider && gap && (
                <Notice action={<Button size="sm" onClick={() => navigate("/models?show=tts")}>{t(gap === "voices.cloneWaiting" ? "voices.goAllow" : "voices.getCloneModel")}</Button>}>
                  {t(gap)}
                </Notice>
              )}
            </div>
          )}

          {providers.length > 0 && (
            <section className="inspector-section">
              <FormRow label={t("voices.storeIn")} htmlFor="voice-target" hint={t(provider ? "voices.storeCloudHint" : "voices.storeLocalHint")}>
                <Select id="voice-target" value={target} onChange={(event) => pickTarget(event.target.value)}>
                  <option value="">{t("voices.thisDevice")}</option>
                  {providers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </Select>
              </FormRow>
            </section>
          )}

          {!source && (
            <section className="inspector-section !gap-5" id="voice-source" tabIndex={-1}>
              {recording ? (
                <VoiceRecorder hint={t(RECORD_HINTS[engine])} onCancel={() => setRecording(false)} onDone={(path) => openMedia(path, true)} />
              ) : (
                <div className="drop-panel" data-active={hovering}>
                  <div>
                    <p className="text-h3">{t("voices.sourceTitle")}</p>
                    <p className="field-hint mt-1.5">{t("voices.sourceDesc")}</p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button variant="primary" disabled={busy !== ""} onClick={() => setRecording(true)}><Mic size={15} />{t("voices.recordEntry")}</Button>
                    <Button disabled={busy !== ""} onClick={() => void pick("media")}>
                      {busy === "open" ? <LoaderCircle size={15} className="animate-spin" /> : <FolderOpen size={15} />}
                      {t("voices.chooseMedia")}
                    </Button>
                  </div>
                </div>
              )}

              {!recording && spoken.length > 0 && (
                <div>
                  <h3 className="list-title">{t("voices.fromQueue")}</h3>
                  <p className="field-hint -mt-1.5 mb-2.5 px-0.5">{t("voices.fromQueueHint")}</p>
                  <ul className="list-group">
                    {spoken.map((task) => (
                      <li key={task.id} className="list-row">
                        <AudioLines size={17} strokeWidth={1.75} className="flex-none text-stage-dub" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium" title={task.media_path}>{task.media_name}</p>
                          <p className="field-hint mt-0.5 truncate">{formatWhen(task.updated_at || task.created_at, locale)}</p>
                        </div>
                        <Button size="sm" disabled={busy !== ""} onClick={() => void openMedia(task.media_path)}>{t("voices.useThis")}</Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {source && (
            <section className="inspector-section !gap-4">
              <div className="flex items-center gap-3">
                <p className="min-w-0 flex-1 truncate text-[13px] text-text-secondary" title={recorded ? undefined : source.path}>
                  {recorded ? t("voices.justRecorded") : source.file_name} · <span className="tabular-nums">{clockText(source.duration_ms)}</span>
                </p>
                <Button size="sm" disabled={busy !== ""} onClick={startOver}>{t(recorded ? "voices.recordAgain" : "voices.changeSource")}</Button>
              </div>

              <ClipPicker
                levels={levels}
                total={source.duration_ms}
                clip={clip}
                limits={limits}
                onChange={change}
                checking={checking}
                src={sample ? fileAssetUrl(sample.audio_path) : ""}
              >
                {sample && <Badge variant={QUALITY[sample.quality.verdict].tone}>{t(QUALITY[sample.quality.verdict].label)}</Badge>}
              </ClipPicker>

              {checkError && <p className="field-error">{checkError}</p>}
              {sample && sample.quality.issues.length > 0 && (
                <ul className="space-y-1 text-[13px] leading-[19px] text-text-secondary">
                  {sample.quality.issues.map((issue) => <li key={issue.code}>{issueText(issue, engine, t)}</li>)}
                </ul>
              )}

              {cues.length > 0 ? (
                <div>
                  <p className="field-hint mb-1.5">{t("voices.subtitleCueHint")}</p>
                  <ul className="cue-picks">
                    {cues.map((cue, index) => (
                      <li key={`${cue.start_ms}-${index}`}>
                        <button type="button" data-inside={(cue.start_ms >= clip.start - 200 && cue.end_ms <= clip.start + clip.length + 200) || undefined} onClick={() => pickCue(index)}>
                          <span className="tabular-nums text-text-tertiary">{clockText(cue.start_ms)}</span>
                          <span className="min-w-0 flex-1 truncate">{cue.text}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : !recorded && (
                <p className="field-hint">
                  {t("voices.subtitleOptional")}{" "}
                  <button type="button" className="text-link" onClick={() => void pick("subtitle")}>{t("voices.chooseSubtitle")}</button>
                </p>
              )}
            </section>
          )}

          {source && (
            <section className="inspector-section !gap-4">
              <FormRow label={t("voices.name")} htmlFor="voice-name" error={errorAt("voice-name")}>
                <Input id="voice-name" value={name} maxLength={60} onChange={(event) => { named.current = true; setName(event.target.value); clear(); }} />
              </FormRow>
              <FormRow label={t("voices.language")}>
                <Segmented
                  className="self-start"
                  label={t("voices.language")}
                  value={language}
                  onChange={setLanguage}
                  options={[{ value: "zh", label: t("language.zh") }, { value: "en", label: t("language.en") }]}
                />
              </FormRow>
              {engine === "zipvoice" && (
                <FormRow
                  label={t("voices.referenceText")}
                  htmlFor="voice-text"
                  error={errorAt("voice-text")}
                  hint={t(recorded && text === t("voices.recordScript") ? "voices.referenceFromScript" : "voices.referenceTextHint")}
                >
                  <Textarea id="voice-text" rows={3} maxLength={1200} value={text} placeholder={t("voices.referenceTextPlaceholder")} onChange={(event) => { setText(event.target.value); clear(); }} />
                </FormRow>
              )}
              {engine === "volcengine" && (
                <FormRow label={t("voices.cloudVoiceId")} htmlFor="voice-slot" error={errorAt("voice-slot")} hint={t("voices.slotHint")}>
                  <Input id="voice-slot" value={slot} spellCheck={false} placeholder="S_" onChange={(event) => { setSlot(event.target.value); clear(); }} />
                </FormRow>
              )}
              <FormRow label={t("voices.denoise")} htmlFor="voice-denoise" hint={t(provider ? "voices.denoiseCloudHint" : "voices.denoiseHint")}>
                <Switch id="voice-denoise" className="my-1.5" checked={denoise} label={t("voices.denoise")} onChange={setDenoise} />
              </FormRow>
              <FormRow label={t("voices.consentLabel")} htmlFor="voice-consent" error={errorAt("voice-consent")} hint={t("voices.consentDesc")}>
                <div className="flex items-center gap-2.5 py-1.5">
                  <Switch id="voice-consent" className="flex-none" checked={consent} label={t("voices.consentTitle")} onChange={(next) => { setConsent(next); clear(); }} />
                  <span className="text-sm" aria-hidden="true">{t("voices.consentTitle")}</span>
                </div>
              </FormRow>
              {provider && (
                <FormRow label={t("voices.uploadLabel")} htmlFor="voice-upload" error={errorAt("voice-upload")} hint={t("voices.uploadConsentDesc")}>
                  <div className="flex items-center gap-2.5 py-1.5">
                    <Switch id="voice-upload" className="flex-none" checked={upload} label={t("voices.uploadConsentTitle", { name: provider.name })} onChange={(next) => { setUpload(next); clear(); }} />
                    <span className="text-sm" aria-hidden="true">{t("voices.uploadConsentTitle", { name: provider.name })}</span>
                  </div>
                </FormRow>
              )}
            </section>
          )}

          {source && engine === "volcengine" && (
            <details className="disclosure">
              <summary><ChevronDown size={15} aria-hidden="true" />{t("translation.moreTitle")}</summary>
              <div className="inspector-section">
                <FormRow label={t("voices.volcMssTitle")} htmlFor="voice-mss" hint={t("voices.volcMssDesc")}>
                  <Switch id="voice-mss" className="my-1.5" checked={enableMss} label={t("voices.volcMssTitle")} onChange={setEnableMss} />
                </FormRow>
              </div>
            </details>
          )}

          {!source && !recording && providers.length === 0 && (
            <p className="field-hint px-4 pb-6">
              {t("voices.cloudProviderMissing")}{" "}
              <button type="button" className="text-link" onClick={() => navigate("/models")}>{t("voices.openModels")}</button>
            </p>
          )}
        </div>
      </section>
    </>
  );
}
