import { useState, type ReactNode, type Ref } from "react";
import { ChevronDown } from "lucide-react";

interface FoldSectionProps {
  title: string;
  /** 收起来时，标题旁边写现在选的是什么 */
  summary: string;
  /** 有事要处理时不收起来 */
  open?: boolean;
  disabled: boolean;
  ref?: Ref<HTMLFieldSetElement>;
  children: ReactNode;
}

/** 窄窗里设置排在字幕表上方，平时收成一行，不挡着字幕；宽窗里一直展开。 */
export function FoldSection({ title, summary, open = false, disabled, ref, children }: FoldSectionProps) {
  const [unfolded, setUnfolded] = useState(false);
  const folded = !unfolded && !open;
  return (
    <fieldset ref={ref} className="voice-fold inspector-section min-w-0" data-folded={folded} disabled={disabled}>
      <h2 className="section-title max-lg:hidden">{title}</h2>
      <button type="button" className="voice-fold-head lg:hidden" aria-expanded={!folded} onClick={() => setUnfolded(folded)}>
        <span className="section-title">{title}</span>
        <span className="min-w-0 flex-1 truncate text-[13px] text-text-secondary">{summary}</span>
        <ChevronDown size={16} className={`flex-none text-text-tertiary transition-transform ${folded ? "" : "rotate-180"}`} aria-hidden="true" />
      </button>
      {children}
    </fieldset>
  );
}
