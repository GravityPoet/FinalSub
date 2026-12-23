import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { PlayButton, WAVE_STEP_MS, Waveform, clockText, useClip } from "../../components/Waveform";
import { useI18n } from "../../lib/i18n";
import { fitClip, type Clip, type ClipLimits } from "./voiceClip";

const tenths = (ms: number) => `${clockText(ms)}.${Math.floor((ms % 1000) / 100)}`;
const between = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));
const snap = (ms: number) => Math.round(ms / WAVE_STEP_MS) * WAVE_STEP_MS;

interface ClipPickerProps {
  levels: number[];
  /** 素材总长 */
  total: number;
  clip: Clip;
  limits: ClipLimits;
  onChange: (clip: Clip) => void;
  /** 剪好的这一段；还没剪好时为空 */
  src: string;
  checking: boolean;
  /** 右上角：质量结论 */
  children?: ReactNode;
}

/** 在波形上框出一段：拖中间挪位置，拖两边改长短，点别处直接跳过去。 */
export function ClipPicker({ levels, total, clip, limits, onChange, src, checking, children }: ClipPickerProps) {
  const { t } = useI18n();
  const wave = useRef<HTMLDivElement>(null);
  const held = useRef<{ part: "move" | "start" | "end"; x: number; clip: Clip; scale: number } | null>(null);
  // 素材很长时只显示选中位置附近，不然框会细得看不见
  const span = Math.min(total, Math.max(limits.max * 3, 30_000));
  const [from, setFrom] = useState(0);
  const view = between(from, 0, total - span);
  const end = clip.start + clip.length;
  const outside = clip.start < view || end > view + span;
  useEffect(() => {
    if (outside) setFrom(clip.start - (span - clip.length) / 2);
  }, [clip.length, clip.start, outside, span]);

  const player = useClip(src, (ms) => wave.current?.style.setProperty("--head", `${((clip.start + ms - view) / span) * 100}%`));

  const grab = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    const scale = span / box.width;
    const at = view + (event.clientX - box.left) * scale;
    const grip = (event.target as HTMLElement).dataset.grip as "start" | "end" | undefined;
    let base = clip;
    if (!grip && (at < clip.start || at > end)) {
      base = { ...clip, start: snap(between(at - clip.length / 2, view, view + span - clip.length)) };
      onChange(base);
    }
    held.current = { part: grip ?? "move", x: event.clientX, clip: base, scale };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (!held.current) return;
    const { part, x, clip: base, scale } = held.current;
    const delta = (event.clientX - x) * scale;
    const until = base.start + base.length;
    if (part === "move") {
      onChange({ ...base, start: snap(between(base.start + delta, view, view + span - base.length)) });
    } else if (part === "end") {
      onChange({ ...base, length: snap(between(base.length + delta, limits.min, Math.min(limits.max, view + span - base.start))) });
    } else {
      const start = snap(between(base.start + delta, Math.max(view, until - limits.max), until - limits.min));
      onChange({ start, length: until - start });
    }
  };

  const nudge = (event: KeyboardEvent, change: (step: number) => Clip) => {
    const direction = event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    onChange(change(direction * (event.shiftKey ? 1000 : 100)));
  };

  const seconds = (clip.length / 1000).toFixed(1);
  const range = `${tenths(clip.start)} – ${tenths(end)}`;

  return (
    <div className="space-y-2.5" data-stage="dub">
      <div className="flex items-center gap-3">
        {player.element}
        <PlayButton
          playing={player.playing}
          disabled={!src}
          onClick={player.toggle}
          label={t("voices.playClip")}
          pauseLabel={t("voices.pause")}
          busy={checking ? <LoaderCircle size={17} className="animate-spin" /> : undefined}
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium tabular-nums">{t("voices.clipLength", { seconds })}</p>
          <p className="field-hint tabular-nums">{range}</p>
        </div>
        {children}
      </div>

      <div onPointerDown={grab} onPointerMove={drag} onPointerUp={() => { held.current = null; }} onPointerCancel={() => { held.current = null; }} className="clip-track">
        <Waveform ref={wave} levels={levels} fromMs={view} toMs={view + span} count={150} lit={[clip.start, end]} className="h-20">
          <div
            className="clip-window"
            role="slider"
            tabIndex={0}
            aria-label={t("voices.clipStart")}
            aria-valuemin={0}
            aria-valuemax={total - clip.length}
            aria-valuenow={clip.start}
            aria-valuetext={range}
            onKeyDown={(event) => nudge(event, (step) => fitClip(clip.start + step, clip.length, total, limits))}
          >
            <span className="clip-grip" data-grip="start" />
            <span
              className="clip-grip"
              data-grip="end"
              role="slider"
              tabIndex={0}
              aria-label={t("voices.segmentDuration")}
              aria-valuemin={limits.min}
              aria-valuemax={Math.min(limits.max, total - clip.start)}
              aria-valuenow={clip.length}
              aria-valuetext={t("voices.clipLength", { seconds })}
              onKeyDown={(event) => nudge(event, (step) => fitClip(clip.start, between(clip.length + step, limits.min, total - clip.start), total, limits))}
            />
          </div>
          {player.playing && <span className="clip-head" />}
        </Waveform>
      </div>

      <div className="flex items-center gap-3 text-[12px] tabular-nums text-text-tertiary">
        <span>{clockText(view)}</span>
        {total > span ? (
          <input
            type="range"
            className="scrubber min-w-0 flex-1"
            min={0}
            max={total - span}
            step={WAVE_STEP_MS}
            value={view}
            aria-label={t("voices.scrollSource")}
            aria-valuetext={clockText(view)}
            onChange={(event) => {
              const next = Number(event.target.value);
              setFrom(next);
              onChange({ ...clip, start: snap(next + (span - clip.length) / 2) });
            }}
          />
        ) : <span className="flex-1" />}
        <span>{clockText(view + span)}</span>
      </div>
    </div>
  );
}
