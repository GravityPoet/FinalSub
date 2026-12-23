import type { CSSProperties, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import type { StageTone } from "../lib/stages";
import { Switch } from "./ui/Switch";

export interface TrackGate {
  label: string;
  hint: string;
  active: boolean;
  onToggle: () => void;
}

interface TrackProps {
  stage: StageTone;
  icon: LucideIcon;
  label: string;
  selected: boolean;
  onSelect: () => void;
  /** 空轨道点一下要做的事，例如选文件；有开关的轨道会直接打开开关 */
  onActivate?: () => void;
  /** 能开关的轨道才传；开着才会产出 */
  toggle?: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; hint?: string; testId?: string };
  on: boolean;
  summary: ReactNode;
  offLabel: string;
  /** 挡住开工的原因，显示在片段末尾 */
  blocked?: string;
  /** 正在产出时的进度，0–100，直接填在片段上 */
  progress?: number;
  extra?: ReactNode;
  gate?: TrackGate;
  testId?: string;
}

/** 一条轨道就是一个产物：亮着的会做，虚线的不做，点一下在右侧改设置。 */
export function Track({ stage, icon: Icon, label, selected, onSelect, onActivate, toggle, on, summary, offLabel, blocked, progress, extra, gate, testId }: TrackProps) {
  return (
    <div className="track" data-stage={stage} data-selected={selected} data-testid={testId}>
      <div className="track-head">
        <button type="button" onClick={onSelect} aria-pressed={selected} className="flex h-full min-w-0 flex-1 items-center gap-2 text-left">
          <Icon size={16} strokeWidth={1.9} className={on ? "stage-ink flex-none" : "flex-none text-text-tertiary"} aria-hidden="true" />
          <span className="truncate">{label}</span>
        </button>
        {toggle && (
          <Switch
            checked={toggle.on}
            onChange={toggle.onChange}
            label={label}
            disabled={toggle.disabled}
            title={toggle.hint}
            data-testid={toggle.testId}
          />
        )}
      </div>
      <div className="track-lane">
        <button
          key={on ? "on" : "off"}
          type="button"
          onClick={() => {
            if (!on && toggle && !toggle.disabled) toggle.onChange(true);
            onSelect();
            if (!on) onActivate?.();
          }}
          className={`clip clip-main ${on ? "" : "clip-off"}`}
          data-blocked={Boolean(blocked) || undefined}
          data-running={progress !== undefined || undefined}
          style={progress === undefined ? undefined : { "--clip-progress": `${progress}%` } as CSSProperties}
        >
          <span className="min-w-0 flex-1 truncate">{on ? summary : offLabel}</span>
          {blocked && <span className="flex-none text-xs font-semibold text-warning">{blocked}</span>}
        </button>
        {extra}
        {gate && (
          <button type="button" className="gate" aria-pressed={gate.active} title={gate.hint} onClick={gate.onToggle}>
            <span className="gate-diamond" aria-hidden="true" />
            {gate.label}
          </button>
        )}
      </div>
    </div>
  );
}
