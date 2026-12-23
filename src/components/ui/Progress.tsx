import type { StageTone } from "../../lib/stages";

interface ProgressProps {
  value: number; // 0 to 100
  stage?: StageTone;
  className?: string;
  label?: string;
}

export function Progress({ value, stage, className = "", label }: ProgressProps) {
  const clampedValue = Math.min(100, Math.max(0, value));
  return (
    <div
      className={`rail-bar w-full ${className}`}
      data-stage={stage ?? "main"}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clampedValue)}
    >
      <div className="rail-fill" style={{ width: `${clampedValue}%` }} />
    </div>
  );
}
