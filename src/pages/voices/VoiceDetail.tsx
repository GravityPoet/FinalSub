import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AudioLines, Download, Ellipsis, LoaderCircle, RefreshCw, Trash2, Volume2 } from "lucide-react";
import { PageToolbar } from "../../components/PageToolbar";
import { SoundStrip } from "../../components/Waveform";
import { ActionMenu } from "../../components/ui/ActionMenu";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Row } from "../../components/ui/Field";
import { Input, Textarea } from "../../components/ui/Input";
import { Modal } from "../../components/ui/Modal";
import { Notice } from "../../components/ui/Notice";
import { Switch } from "../../components/ui/Switch";
import { useToast } from "../../components/ui/Toast";
import { useI18n } from "../../lib/i18n";
import { formatWhen } from "../../lib/languages";
import {
  deleteCloudVoiceRemote, exportVoiceProfile, fileAssetUrl, previewVoiceProfile, refreshCloudVoiceStatus, removeVoiceProfile, renameVoiceProfile, retrainCloudVoiceProfile, saveDialog,
  type TtsProviderProfile, type TtsSynthesisResult, type VoiceProfile, type VoiceProfileLanguage,
} from "../../lib/tauri";
import { reasonText } from "../../lib/useProblem";
import type { CloneGap } from "../dubbing/voice";
import { QUALITY, issueText } from "./voiceClip";

/** 试听用的话，跟着音色的语言走，和界面语言无关 */
const SAMPLE_LINES: Record<VoiceProfileLanguage, string> = {
  zh: "你好，很高兴见到你。今天想和你聊聊最近发生的一件小事。",
  en: "Hi there, it's great to meet you. Let me tell you a short story about my day.",
};

const TRAINING_CHECK_MS = 15_000;

const safeFileName = (value: string) => value.replace(/[\\/:*?"<>|]/g, "-").trim() || "FinalSub Voice";

interface VoiceDetailProps {
  profile: VoiceProfile;
  provider?: TtsProviderProfile;
  /** 还不能用本机音色念时差什么 */
  gap: CloneGap | null;
  onChanged: (profile: VoiceProfile) => void;
  onRemoved: (id: string) => void;
}

/** 一个音色：听原来的录音、让它念一句、拿去配音。换一个音色时整个组件重建。 */
export function VoiceDetail({ profile, provider, gap, onChanged, onRemoved }: VoiceDetailProps) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [name, setName] = useState(profile.name);
  const [line, setLine] = useState(SAMPLE_LINES[profile.language]);
  const [spoken, setSpoken] = useState<(TtsSynthesisResult & { at: number }) | null>(null);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState<"" | "speak" | "export" | "refresh" | "retrain" | "remove">("");
  const [asking, setAsking] = useState<"" | "retrain" | "remove">("");
  const [eraseRemote, setEraseRemote] = useState(false);
  useEffect(() => setName(profile.name), [profile.name]);

  const local = profile.engine === "zipvoice";
  const training = profile.cloud_status === "training";
  const failed = profile.cloud_status === "failed";
  const usable = local || (profile.cloud_status === "ready" && Boolean(provider));
  const recording = profile.reference_audio_path;

  // 训练中的音色开着这一页就自己去问结果，不用一直点刷新
  const update = useRef(onChanged);
  update.current = onChanged;
  useEffect(() => {
    if (!training) return;
    const ask = () => {
      refreshCloudVoiceStatus(profile.id)
        .then((next) => update.current(next))
        .catch((reason) => { window.clearInterval(timer); setFailure(reasonText(reason)); });
    };
    const timer = window.setInterval(ask, TRAINING_CHECK_MS);
    ask();
    return () => window.clearInterval(timer);
  }, [profile.id, training]);

  /** 按 Esc 也会让输入框失焦，得记住这次是放弃 */
  const discardName = useRef(false);
  const rename = async () => {
    const next = name.trim();
    if (discardName.current || !next || next === profile.name) {
      discardName.current = false;
      setName(profile.name);
      return;
    }
    try {
      onChanged(await renameVoiceProfile(profile.id, next));
    } catch (reason) {
      setName(profile.name);
      showToast("error", reasonText(reason));
    }
  };

  const speak = async () => {
    setBusy("speak");
    setFailure("");
    setSpoken(null);
    try {
      setSpoken({ ...await previewVoiceProfile(profile.id, line), at: Date.now() });
    } catch (reason) {
      setFailure(reasonText(reason));
    } finally {
      setBusy("");
    }
  };

  const exportVoice = async () => {
    const output = await saveDialog({ defaultPath: `${safeFileName(profile.name)}.svoice`, filters: [{ name: "SmartSub / FinalSub Voice", extensions: ["svoice"] }] });
    if (!output) return;
    setBusy("export");
    try {
      await exportVoiceProfile(profile.id, output);
      showToast("success", t("voices.exported", { name: profile.name }));
    } catch (reason) {
      showToast("error", reasonText(reason));
    } finally {
      setBusy("");
    }
  };

  const refresh = async () => {
    setBusy("refresh");
    setFailure("");
    try {
      onChanged(await refreshCloudVoiceStatus(profile.id));
    } catch (reason) {
      setFailure(reasonText(reason));
    } finally {
      setBusy("");
    }
  };

  const retrain = async () => {
    setBusy("retrain");
    setFailure("");
    try {
      onChanged(await retrainCloudVoiceProfile({ id: profile.id, remove_background_noise: true, enable_mss: false }));
      showToast("success", t("voices.retrainStarted"));
    } catch (reason) {
      setFailure(reasonText(reason));
    } finally {
      setBusy("");
      setAsking("");
    }
  };

  const remove = async () => {
    setBusy("remove");
    try {
      if (eraseRemote) await deleteCloudVoiceRemote(profile.id);
      await removeVoiceProfile(profile.id);
      onRemoved(profile.id);
      showToast("success", t(eraseRemote ? "voices.remoteDeleted" : "voices.deleted", { name: profile.name }));
    } catch (reason) {
      setBusy("");
      setAsking("");
      setFailure(reasonText(reason));
    }
  };

  const { quality } = profile;
  const facts: Array<[string, React.ReactNode]> = [
    [t("voices.language"), t(profile.language === "zh" ? "language.zh" : "language.en")],
    [t("voices.storeIn"), local ? t("voices.thisDevice") : provider?.name ?? t("voices.cloudProviderUnknown")],
    [t("voices.createdAt"), [formatWhen(new Date(profile.created_at).toISOString(), locale), profile.source_name].filter(Boolean).join(" · ")],
  ];
  if (profile.cloud_voice_id) facts.push([t("voices.cloudVoiceId"), <span className="select-text break-all font-mono text-[12.5px]">{profile.cloud_voice_id}</span>]);
  if (profile.volc_training_times_left !== null && profile.engine === "volcengine") {
    facts.push([t("voices.trainingLeftLabel"), t("voices.trainingTimesLeft", { count: profile.volc_training_times_left })]);
  }

  return (
    <>
      <PageToolbar route="/voices">
        <Button size="sm" variant="primary" disabled={!usable} title={usable ? undefined : t("voices.cloudNotReadyHint")} onClick={() => navigate(`/dubbing?voice=${encodeURIComponent(profile.id)}`)}>
          <AudioLines size={14} />
          {t("voices.useForDubbing")}
        </Button>
      </PageToolbar>

      <section className="sheet split-detail" data-glass="sheet" aria-label={profile.name}>
        <header className="inspector-head">
          <Input
            aria-label={t("voices.name")}
            title={t("voices.renameTitle")}
            className="quiet-input -ml-2.5 !w-auto min-w-0 flex-1 !text-[15px] font-semibold"
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => void rename()}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") { discardName.current = true; event.currentTarget.blur(); }
            }}
          />
          <ActionMenu
            label={t("models.moreActions", { name: profile.name })}
            variant="ghost"
            className="!px-2"
            items={[
              { label: t("voices.exportAction"), icon: <Download size={14} />, disabled: busy !== "", action: () => void exportVoice() },
              ...(profile.engine === "volcengine" ? [
                { label: t("voices.refreshStatus"), icon: <RefreshCw size={14} />, disabled: busy !== "", action: () => void refresh() },
                {
                  label: t("voices.retrainAction"),
                  detail: recording ? undefined : t("voices.retrainMissingReference"),
                  icon: <AudioLines size={14} />,
                  disabled: busy !== "" || !recording,
                  action: () => setAsking("retrain"),
                },
              ] : []),
              { label: t(local ? "common.delete" : "voices.unlinkAction"), icon: <Trash2 size={14} />, tone: "danger" as const, separated: true, action: () => { setEraseRemote(false); setAsking("remove"); } },
            ]}
          >
            <Ellipsis size={16} />
          </ActionMenu>
        </header>

        <div className="split-body">
          {(training || failed || !(local || provider)) && (
            <div className="space-y-2.5 px-4 pt-4">
              {training && <Notice>{t("voices.trainingNotice")}</Notice>}
              {failed && (
                <Notice tone="danger" action={recording ? <Button size="sm" onClick={() => setAsking("retrain")}>{t("voices.retrainAction")}</Button> : undefined}>
                  {t("voices.failedNotice")}
                </Notice>
              )}
              {!local && !provider && <Notice tone="warning">{t("voices.providerGone")}</Notice>}
            </div>
          )}

          {recording && (
            <section className="inspector-section !gap-3">
              <SoundStrip
                path={recording}
                src={fileAssetUrl(recording)}
                durationMs={quality.duration_ms || 8000}
                label={t("voices.playRecording")}
                pauseLabel={t("voices.pause")}
              />
              {profile.reference_text && <p className="text-[15px] leading-6 text-pretty text-text-primary">{profile.reference_text}</p>}
              {quality.speech_ms > 0 && (
                <div className="space-y-1 text-[13px] leading-[19px] text-text-secondary">
                  <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <Badge variant={QUALITY[quality.verdict].tone}>{t(QUALITY[quality.verdict].label)}</Badge>
                    <span className="tabular-nums">{t("voices.qualityFacts", { seconds: (quality.speech_ms / 1000).toFixed(1), snr: Math.round(quality.snr_db) })}</span>
                  </p>
                  {quality.issues.map((issue) => <p key={issue.code}>{issueText(issue, profile.engine, t)}</p>)}
                </div>
              )}
            </section>
          )}

          <section className="inspector-section">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="mr-auto min-w-0">
                <h3 className="section-title">{t("voices.speakTitle")}</h3>
                <p className="field-hint">{provider ? t("voices.speakCloudHint", { name: provider.name }) : t("voices.speakHint")}</p>
              </div>
              {local && gap ? (
                <Button onClick={() => navigate("/models?show=tts")}>{t(gap === "voices.cloneWaiting" ? "voices.goAllow" : "voices.getCloneModel")}</Button>
              ) : provider && !provider.text_upload_consent ? (
                <Button onClick={() => navigate(`/models?show=tts:${provider.id}`)}>{t("voices.allowUpload")}</Button>
              ) : (
                <Button disabled={!usable || busy !== "" || !line.trim()} onClick={() => void speak()}>
                  {busy === "speak" ? <LoaderCircle size={14} className="animate-spin" /> : <Volume2 size={14} />}
                  {t(busy === "speak" ? "voices.speaking" : "voices.speak")}
                </Button>
              )}
            </div>
            {local && gap && <Notice>{t(gap)}</Notice>}
            {provider && !provider.text_upload_consent && <Notice>{t("voices.uploadNotAllowed", { name: provider.name })}</Notice>}
            <Textarea rows={2} maxLength={200} value={line} aria-label={t("voices.speakLine")} onChange={(event) => setLine(event.target.value)} />
            {failure && <Notice tone="danger">{failure}</Notice>}
            {spoken && (
              <SoundStrip
                path={spoken.output_path}
                src={fileAssetUrl(spoken.output_path)}
                version={spoken.at}
                durationMs={spoken.duration_ms}
                label={t("voices.playSpoken")}
                pauseLabel={t("voices.pause")}
                autoPlay
              />
            )}
          </section>

          <dl className="inspector-section !gap-2.5">
            {facts.map(([label, value]) => (
              <div key={label} className="fact-row">
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <Modal
        open={asking === "retrain"}
        onClose={() => setAsking("")}
        title={t("voices.retrainTitle", { name: profile.name })}
        hideCloseButton
        disableClose={busy !== ""}
        size="sm"
        footer={(
          <>
            <Button disabled={busy !== ""} onClick={() => setAsking("")}>{t("common.cancel")}</Button>
            <Button variant="primary" disabled={busy !== ""} onClick={() => void retrain()}>
              {busy === "retrain" && <LoaderCircle size={14} className="animate-spin" />}
              {t("voices.retrainAction")}
            </Button>
          </>
        )}
      >
        <p className="text-sm text-text-secondary">
          {t("voices.retrainDesc")}
          {profile.volc_training_times_left !== null && t("voices.retrainLeft", { count: profile.volc_training_times_left })}
        </p>
      </Modal>

      <Modal
        open={asking === "remove"}
        onClose={() => setAsking("")}
        title={t(local ? "voices.deleteTitle" : "voices.unlinkTitle", { name: profile.name })}
        hideCloseButton
        disableClose={busy !== ""}
        size="sm"
        footer={(
          <>
            <Button disabled={busy !== ""} onClick={() => setAsking("")}>{t("common.cancel")}</Button>
            <Button variant="danger" disabled={busy !== ""} onClick={() => void remove()}>
              {busy === "remove" ? <LoaderCircle size={14} className="animate-spin" /> : <Trash2 size={14} />}
              {t(local ? "common.delete" : eraseRemote ? "voices.eraseAction" : "voices.unlinkAction")}
            </Button>
          </>
        )}
      >
        <p className="text-sm text-text-secondary">{t(local ? "voices.deleteDesc" : "voices.unlinkDesc")}</p>
        {profile.engine === "elevenlabs" && (
          <div className="list-group mt-4">
            <Row title={t("voices.remoteDeleteTitle")} description={t("voices.remoteDeleteDesc")}>
              <Switch checked={eraseRemote} label={t("voices.remoteDeleteTitle")} onChange={setEraseRemote} />
            </Row>
          </div>
        )}
      </Modal>
    </>
  );
}
