interface ProgressProps {
  value: number; // 0 to 100
  className?: string;
}

export function Progress({ value, className = "" }: ProgressProps) {
  const clampedValue = Math.min(100, Math.max(0, value));
  const running = clampedValue > 0 && clampedValue < 100;
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-full bg-surface-overlay ${className}`}>
      <div
        className="relative h-full overflow-hidden rounded-full bg-brand transition-all duration-300 ease-out"
        style={{ width: `${clampedValue}%` }}
      >
        {running && <span aria-hidden className="absolute inset-y-0 right-0 w-1/4 bg-white/25" />}
      </div>
    </div>
  );
}
