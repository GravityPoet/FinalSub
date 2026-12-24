import { useEffect, useMemo, useRef, useState } from "react";
import { Play, UserRound, UsersRound } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Field } from "../../components/ui/Field";
import { Input, Select } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { Progress } from "../../components/ui/Progress";
import { useI18n } from "../../lib/i18n";
import {
  DUBBING_SPEAKERS_PROGRESS_EVENT,
  cancelDistinguishDubbingSpeakers,
  castDubbingSpeakers,
  distinguishDubbingSpeakers,
  setDubbingSpeakerVoice,
  type DubbingCue,
  type DubbingSession,
  type DubbingSpeakersProgress,
} from "../../lib/tauri";
import { reasonText } from "../../lib/useProblem";
import { useSpeakerModel } from "../../lib/useSpeakerModel";
import { useTauriEvent } from "../../lib/useTauriEvent";
import { FoldSection } from "./FoldSection";
import { VoiceOptions } from "./VoiceSettings";
import { engineKey, needsCasting, type ResolvedVoice } from "./voice";

const COLORS = 6;

export function SpeakerIcon({ speaker, size }: { speaker: number; size: number }) {
  return <UserRound size={size} className="speaker-ink" data-who={speaker % COLORS} aria-hidden="true" />;
}

/** 说话人的编号。每个人一种颜色，但编号总写在旁边，不只靠颜色分辨。 */
export function SpeakerTag({ speaker }: { speaker: number }) {
  const { t } = useI18n();
  return (
    <span className="tag speaker-tag speaker-ink" data-who={speaker % COLORS} title={t("dubbing.speaker", { n: speaker + 1 })}>
      <SpeakerIcon speaker={speaker} size={12} />
      <span className="sr-only">{t("dubbing.speaker", { n: "" })}</span>
      {speaker + 1}
    </span>
  );
}

interface SpeakerCastOptions {
  session: DubbingSession;
  onSession: (session: DubbingSession) => void;
  resolved: ResolvedVoice;
  active: boolean;
  /** 正在生成或导出，先不能改 */
  locked: boolean;
}

/** 听原声分清每句是谁说的，再给每个人配声音。听要花一会儿，随时可以停。 */
export function useSpeakerCast({ session, onSession, resolved, active, locked }: SpeakerCastOptions) {
  const { t } = useI18n();
  const model = useSpeakerModel(active);
  const [running, setRunning] = useState(false);
  const [heard, setHeard] = useState<number | null>(null);
  const [error, setError] = useState("");
  const { engine, voice } = resolved;

  const listening = useRef(false);
  const stop = () => void cancelDistinguishDubbingSpeakers().catch(() => undefined);
  const tell = async (people?: number) => {
    if (!engine) return;
    listening.current = true;
    setRunning(true);
    setHeard(null);
    setError("");
    try {
      onSession(await distinguishDubbingSpeakers(session.id, engine, voice, people));
    } catch (failure) {
      const reason = reasonText(failure);
      if (!reason.includes("finalsub:speakers-cancelled")) setError(reason.includes("finalsub:no-audio") ? t("dubbing.peopleNoAudio") : reason);
    }
    listening.current = false;
    setRunning(false);
  };
  useTauriEvent<DubbingSpeakersProgress>(running ? DUBBING_SPEAKERS_PROGRESS_EVENT : null, (progress) => {
    if (progress.session_id === session.id) setHeard(progress.progress);
  });
  useEffect(() => () => { if (listening.current) stop(); }, []);

  const setVoice = async (speaker: number, next: string) => {
    if (!engine) return;
    setError("");
    try {
      onSession(await setDubbingSpeakerVoice(session.id, speaker, engine, next));
    } catch (failure) {
      setError(reasonText(failure));
    }
  };

  // 换了本机模型，马上给每个人在新模型里也配好声音；没配成就不再反复试
  const waiting = !locked && !running && needsCasting(session.speakers, resolved);
  const tried = useRef("");
  useEffect(() => {
    if (!needsCasting(session.speakers, resolved)) tried.current = "";
    if (!waiting || !engine || tried.current === engineKey(engine)) return;
    tried.current = engineKey(engine);
    castDubbingSpeakers(session.id, engine, voice).then(onSession).catch((failure) => setError(reasonText(failure)));
  }, [engine, onSession, resolved, session, voice, waiting]);

  return { model, running, heard, error, tell, stop, setVoice };
}

interface SpeakerCastProps {
  cast: ReturnType<typeof useSpeakerCast>;
  session: DubbingSession;
  resolved: ResolvedVoice;
  disabled: boolean;
  onListen: (cue: DubbingCue) => void;
}

export function SpeakerCast({ cast, session, resolved, disabled, onListen }: SpeakerCastProps) {
  const { t } = useI18n();
  const { model, running, heard, error, tell, stop, setVoice } = cast;
  const { speakers, cues } = session;
  const { engine } = resolved;
  const lines = useMemo(() => speakers.map((_, speaker) => cues.filter((cue) => cue.speaker === speaker)), [cues, speakers]);
  // 刚听过一遍的，换人数马上就有结果，不闪一下进度
  const showProgress = running && (speakers.length === 0 || model.downloading || heard !== null);
  // 模型还没装时，一开始就是在等下载
  const downloading = model.downloading || model.info?.installed === false;
  const percent = Math.min(99, Math.floor((downloading ? model.progress?.progress ?? 0 : heard ?? 0) * 100));
  const doing = t(downloading ? "dubbing.peopleDownloading" : "dubbing.peopleListening", { percent });
  const several = speakers.length > 1;

  // 结果比原来那一小块长，分完把它整个露出来
  const section = useRef<HTMLFieldSetElement>(null);
  const wasShowing = useRef(false);
  useEffect(() => {
    if (wasShowing.current && !showProgress && several) section.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    wasShowing.current = showProgress;
  }, [several, showProgress]);

  return (
    <FoldSection
      ref={section}
      title={t("dubbing.peopleTitle")}
      summary={speakers.length > 0 ? t("dubbing.peopleNumber", { count: speakers.length }) : t("dubbing.peopleNone")}
      open={running || error !== ""}
      disabled={disabled}
    >
      {error && <Notice tone="danger">{error}</Notice>}

      {showProgress ? (
        <div className="flex flex-col gap-2.5" role="status">
          <Progress value={percent} stage="dub" label={doing} />
          <div className="flex items-center justify-between gap-3">
            <span className="field-hint tabular-nums">{doing}</span>
            <Button size="sm" onClick={stop}>{t("common.cancel")}</Button>
          </div>
        </div>
      ) : speakers.length === 0 ? (
        <>
          <p className="field-hint">
            {t("dubbing.peopleHint")}
            {model.info && !model.info.installed && ` ${t("dubbing.peopleFirstTime", { size: model.megabytes })}`}
          </p>
          <Button className="self-start" onClick={() => void tell()}>
            <UsersRound size={15} />
            {t("dubbing.peopleTell")}
          </Button>
        </>
      ) : (
        <>
          <Field label={t("dubbing.peopleCount")} htmlFor="dubbing-people" hint={t(several ? "dubbing.peopleRetell" : "dubbing.peopleAlone")}>
            <Select
              id="dubbing-people"
              value={speakers.length}
              disabled={running}
              onChange={(event) => void tell(Number(event.target.value) || undefined)}
            >
              <option value={0}>{t("dubbing.peopleAuto")}</option>
              {Array.from({ length: Math.max(8, speakers.length + 2) }, (_, at) => (
                <option key={at} value={at + 1}>{t("dubbing.peopleNumber", { count: at + 1 })}</option>
              ))}
            </Select>
          </Field>
          {several && (
            <>
              <ul className="flex flex-col gap-2">
                {lines.map((own, speaker) => {
                  const longest = own.reduce<DubbingCue | null>((best, cue) => (best && best.end_ms - best.start_ms >= cue.end_ms - cue.start_ms ? best : cue), null);
                  const voice = (engine && speakers[speaker].voices[engineKey(engine)]) ?? "";
                  const label = t("dubbing.speakerVoice", { n: speaker + 1 });
                  return (
                    <li key={speaker} className="flex items-center gap-2" data-testid="dubbing-speaker">
                      <SpeakerTag speaker={speaker} />
                      <span className="w-14 flex-none truncate text-[12.5px] tabular-nums text-text-tertiary">{t("dubbing.speakerLines", { count: own.length })}</span>
                      <div className="min-w-0 flex-1">
                        {resolved.model ? (
                          <Select value={voice} disabled={running} onChange={(event) => void setVoice(speaker, event.target.value)} aria-label={label}>
                            <option value="">{t("dubbing.useGlobalVoice")}</option>
                            <VoiceOptions voices={resolved.model.voices} />
                          </Select>
                        ) : (
                          <VoiceId key={voice} voice={voice} disabled={running} label={label} onChange={(next) => void setVoice(speaker, next)} />
                        )}
                      </div>
                      <button
                        type="button"
                        className="toolbar-icon-btn -mr-1.5"
                        disabled={!longest}
                        onClick={() => { if (longest) onListen(longest); }}
                        title={t("dubbing.speakerListen", { n: speaker + 1 })}
                        aria-label={t("dubbing.speakerListen", { n: speaker + 1 })}
                      >
                        <Play size={14} className="fill-current" />
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="field-hint">{t("dubbing.peopleFix")}</p>
            </>
          )}
        </>
      )}
    </FoldSection>
  );
}

/** 在线服务的音色编号，填完离开这一格才保存。 */
function VoiceId({ voice, label, disabled, onChange }: { voice: string; label: string; disabled: boolean; onChange: (voice: string) => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(voice);
  return (
    <Input
      value={draft}
      disabled={disabled}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => { if (draft.trim() !== voice) onChange(draft.trim()); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") { event.stopPropagation(); setDraft(voice); }
      }}
      placeholder={t("dubbing.useGlobalVoice")}
      aria-label={label}
      spellCheck={false}
    />
  );
}
