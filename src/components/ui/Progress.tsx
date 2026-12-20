interface ProgressProps {
  value: number; // 0 to 100
  className?: string;
}

export function Progress({ value, className = "" }: ProgressProps) {
  const clampedValue = Math.min(100, Math.max(0, value));
  const running = clampedValue > 0 && clampedValue < 100;
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-full bg-surface-overlay/90 ${className}`}>
      <div
        className="relative h-full overflow-hidden rounded-full bg-gradient-to-r from-[var(--color-brand-strong)] to-[var(--color-accent-cyan)] transition-all duration-300 ease-out"
        style={{ width: `${clampedValue}%` }}
      >
        {running && (
          <span
            aria-hidden
            className="absolute inset-y-0 right-0 w-8 bg-gradient-to-r from-transparent to-white/45"
          />
        )}
      </div>
    </div>
  );
}
