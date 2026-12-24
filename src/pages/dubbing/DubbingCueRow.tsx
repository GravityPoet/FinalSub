import { memo, useEffect, useState, type CSSProperties, type RefObject } from "react";
import { AudioLines, Ellipsis, LoaderCircle, Pause, Play, RefreshCw, RotateCcw } from "lucide-react";
import { ActionMenu } from "../../components/ui/ActionMenu";
import { Badge } from "../../components/ui/Badge";
import { useI18n, type TranslationKey } from "../../lib/i18n";
import { fileAssetUrl, type DubbingAlignmentAction, type DubbingCue } from "../../lib/tauri";
import { SpeakerIcon, SpeakerTag } from "./SpeakerCast";

export interface CueRowHandlers {
  seek: (cue: DubbingCue) => void;
  changeText: (cue: DubbingCue, text: string) => void;
  chooseVoice: (cue: DubbingCue) => void;
  clearVoice: (cue: DubbingCue) => void;
  chooseSpeaker: (cue: DubbingCue, speaker: number) => void;
  generate: (cue: DubbingCue) => void;
  accept: (cue: DubbingCue) => void;
  listen: (cue: DubbingCue) => void;
}

interface DubbingCueRowProps {
  cue: DubbingCue;
  current: boolean;
  /** 正在生成或导出，先不能改 */
  locked: boolean;
  generating: boolean;
  sounding: boolean;
  /** 单独指定的声音名字，没有就是空 */
  voiceName: string;
  /** 模仿录音的模型没有别的声音可换 */
  canChooseVoice: boolean;
  /** 有几个人各用各的声音；不分人时是 0 */
  people: number;
  handlers: RefObject<CueRowHandlers>;
}

const ALIGNMENT: Record<DubbingAlignmentAction, TranslationKey> = {
  natural: "dubbing.actionNatural",
  precontrolled: "dubbing.actionPrecontrolled",
  resynthesized: "dubbing.actionResynthesized",
  postprocessed: "dubbing.actionPostprocessed",
  "manual-accepted": "dubbing.actionManualAccepted",
  "manual-review": "dubbing.actionManualReview",
};

const seconds = (ms: number) => (ms / 1000).toFixed(1);

export function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  const minutes = Math.floor(total / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(total % 60)}` : `${pad(minutes)}:${pad(total % 60)}`;
}

/** 一句一行：文字直接改，右边的条表示念完要占掉多少时间。 */
export const DubbingCueRow = memo(function DubbingCueRow({ cue, current, locked, generating, sounding, voiceName, canChooseVoice, people, handlers }: DubbingCueRowProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(cue.text);
  useEffect(() => setDraft(cue.text), [cue.text]);

  const overlong = cue.status === "overlong";
  const spent = cue.synthesized_ms ?? 0;
  const state = generating || cue.status === "synthesizing" ? "running" : cue.status;
  const share = spent > 0 ? Math.min(100, (Math.min(spent, cue.slot_ms) / Math.max(spent, cue.slot_ms)) * 100) : 0;
  const speed = cue.applied_speed ?? 1;
  const hasAudio = Boolean(cue.wav_path && fileAssetUrl(cue.wav_path));
  const redo = Boolean(cue.wav_path);
  const speaker = people > 0 ? cue.speaker : null;

  const commit = () => {
    const text = draft.trim();
    if (!text) setDraft(cue.text);
    else if (text !== cue.text) handlers.current.changeText(cue, text);
  };

  const label = state === "running" ? t("dubbing.rowRunning")
    : state === "failed" ? t("dubbing.statusFailed")
      : state === "pending" ? t("dubbing.rowPending", { seconds: seconds(cue.slot_ms) })
        : t("dubbing.rowSpent", { spent: seconds(spent), slot: seconds(cue.slot_ms) });
  const detail = [
    cue.alignment_action && t(ALIGNMENT[cue.alignment_action]),
    cue.applied_speed !== null && t("dubbing.appliedSpeed", { speed: speed.toFixed(2) }),
  ].filter(Boolean).join(" · ");

  return (
    <div id={`dub-cue-${cue.index}`} className="dub-row" data-current={current || undefined} data-speaker={speaker !== null || undefined} data-stage="dub">
      <button type="button" className="cue-index" onClick={() => handlers.current.seek(cue)} aria-label={t("dubbing.seekCue", { index: cue.index + 1 })}>
        {cue.index + 1}
      </button>
      <div className="dub-when">
        <button type="button" className="cue-time" onClick={() => handlers.current.seek(cue)} tabIndex={-1}>{clock(cue.start_ms)}</button>
        {speaker !== null && <SpeakerTag speaker={speaker} />}
      </div>

      <div className="dub-text">
        <div className="cue-text" data-value={draft}>
          <textarea
            rows={1}
            dir="auto"
            value={draft}
            readOnly={locked}
            aria-label={t("dubbing.editCueText", { index: cue.index + 1 })}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.blur(); }
              if (event.key === "Escape") { event.stopPropagation(); setDraft(cue.text); requestAnimationFrame(() => (document.activeElement as HTMLElement | null)?.blur()); }
            }}
          />
        </div>
        {(voiceName || cue.overlap) && (
          <div className="flex flex-wrap gap-1.5 px-2 pb-1">
            {voiceName && <Badge stage="dub"><AudioLines size={12} />{voiceName}</Badge>}
            {cue.overlap && <Badge title={t("dubbing.overlapDesc")}>{t("dubbing.overlap")}</Badge>}
          </div>
        )}
        {overlong && (
          <p className="px-2 pb-1 text-[12.5px] leading-[18px] text-warning">
            {t("dubbing.overlongHint", { over: seconds(spent - cue.slot_ms) })}{" "}
            <button type="button" className="text-link" disabled={locked} onClick={() => handlers.current.accept(cue)}>
              {t("dubbing.acceptSpeed", { speed: (speed * spent / cue.slot_ms).toFixed(1) })}
            </button>
          </p>
        )}
        {cue.status === "failed" && cue.error && <p className="break-words px-2 pb-1 text-[12.5px] leading-[18px] text-danger">{cue.error}</p>}
      </div>

      <div className="dub-fit rail-stage" data-state={state === "running" ? "running" : undefined} title={detail || undefined}>
        {state !== "failed" && (
          <div className="rail-bar" data-overlong={overlong || undefined} style={{ "--share": `${share}%` } as CSSProperties}>
            <div className="rail-fill" style={{ width: `${overlong ? 100 : share}%` }} />
          </div>
        )}
        <span className="rail-label tabular-nums" data-testid={`dubbing-alignment-action-${cue.index}`} data-tone={overlong ? "warning" : state === "failed" ? "danger" : undefined}>
          {label}
          {(state === "ready" || state === "accepted") && Math.abs(speed - 1) > 0.02 && ` · ${speed.toFixed(1)}×`}
        </span>
      </div>

      <div className="dub-actions">
        {redo && (
          <button
            type="button"
            className={`toolbar-icon-btn ${sounding ? "toolbar-icon-btn-active" : ""}`}
            onClick={() => handlers.current.listen(cue)}
            disabled={!hasAudio}
            title={t(sounding ? "dubbing.pauseCue" : "dubbing.playCue")}
            aria-label={t(sounding ? "dubbing.pauseCue" : "dubbing.playCue")}
          >
            {sounding ? <Pause size={15} className="fill-current" /> : <Play size={15} className="fill-current" />}
          </button>
        )}
        <button
          type="button"
          className="toolbar-icon-btn"
          onClick={() => handlers.current.generate(cue)}
          disabled={locked}
          title={t(redo ? "dubbing.regenerate" : "dubbing.generate")}
          aria-label={t(redo ? "dubbing.regenerate" : "dubbing.generate")}
        >
          {state === "running" ? <LoaderCircle size={15} className="animate-spin" /> : redo ? <RefreshCw size={14} /> : <AudioLines size={15} />}
        </button>
        {canChooseVoice && (
          <ActionMenu
            label={t("proofread.list.more")}
            variant="ghost"
            className="h-[30px] w-[30px] px-0!"
            items={[
              { label: t("dubbing.chooseOwnVoice"), icon: <AudioLines size={15} />, disabled: locked, action: () => handlers.current.chooseVoice(cue) },
              ...(voiceName ? [{
                label: speaker === null ? t("dubbing.useGlobalVoice") : t("dubbing.useSpeakerVoice", { n: speaker + 1 }),
                icon: <RotateCcw size={15} />,
                disabled: locked,
                action: () => handlers.current.clearVoice(cue),
              }] : []),
              ...Array.from({ length: people }, (_, at) => at).filter((at) => at !== speaker).map((at, position) => ({
                label: t("dubbing.assignSpeaker", { n: at + 1 }), icon: <SpeakerIcon speaker={at} size={15} />, disabled: locked, separated: position === 0, action: () => handlers.current.chooseSpeaker(cue, at),
              })),
            ]}
          >
            <Ellipsis size={16} />
          </ActionMenu>
        )}
      </div>
    </div>
  );
});
