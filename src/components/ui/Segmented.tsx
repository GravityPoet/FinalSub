import type { KeyboardEvent, ReactNode } from "react";
import { useGlassLens } from "../../lib/useGlassLens";

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
  title?: string;
  testId?: string;
}

interface SegmentedProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: Array<SegmentedOption<T>>;
  /** 给读屏软件用的分组名称 */
  label: string;
  className?: string;
  testId?: string;
}

export function Segmented<T extends string>({ value, onChange, options, label, className = "", testId }: SegmentedProps<T>) {
  const lens = useGlassLens<HTMLDivElement>('[aria-checked="true"]');
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const enabled = options.filter((option) => !option.disabled);
    const next = enabled[(enabled.findIndex((option) => option.value === value) + step + enabled.length) % enabled.length];
    if (!next) return;
    onChange(next.value);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[options.indexOf(next)]?.focus();
  };

  return (
    <div ref={lens} data-lens="off" role="radiogroup" aria-label={label} data-testid={testId} onKeyDown={move} className={`segmented ${className}`}>
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            disabled={option.disabled}
            title={option.title}
            data-testid={option.testId}
            onClick={() => onChange(option.value)}
            className="segment"
          >
            {option.icon}
            <span className="truncate">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
