import type { CSSProperties, ReactNode } from "react";
import { Input } from "../../components/ui/Input";
import { Switch } from "../../components/ui/Switch";
import { useI18n } from "../../lib/i18n";
import { assColorToHexAndOpacity, hexAndOpacityToAssColor } from "../../lib/subtitleTime";
import type { SubtitleStyle } from "../../lib/tauri";

const FONTS = [
  "PingFang SC", "PingFang TC", "Hiragino Sans GB", "Songti SC", "Kaiti SC", "Heiti SC",
  "Hiragino Sans", "Apple SD Gothic Neo", "Helvetica Neue", "Arial", "Microsoft YaHei", "SimHei", "Noto Sans CJK SC",
];

/** 小键盘排列，和 ASS 的位置编号一致 */
const ANCHORS = [7, 8, 9, 4, 5, 6, 1, 2, 3];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function Line({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <>
      <label className="field-label" htmlFor={htmlFor}>{label}</label>
      <div className="flex min-h-8 min-w-0 items-center gap-2.5">{children}</div>
    </>
  );
}

function SliderLine({ id, label, value, min, max, step = 1, disabled, onChange }: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <Line label={label} htmlFor={id}>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        className="scrubber min-w-0 flex-1"
        style={{ "--fill": `${clamp(((value - min) / (max - min)) * 100, 0, 100)}%` } as CSSProperties}
      />
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        onBlur={() => onChange(clamp(value, min, max))}
        className="!w-16 flex-none tabular-nums"
      />
    </Line>
  );
}

function ColorLine({ id, label, value, disabled, onChange }: { id: string; label: string; value: string; disabled: boolean; onChange: (value: string) => void }) {
  const { t } = useI18n();
  const { hex, opacity } = assColorToHexAndOpacity(value);
  return (
    <Line label={label} htmlFor={id}>
      <input id={id} type="color" value={hex} disabled={disabled} onChange={(event) => onChange(hexAndOpacityToAssColor(event.target.value, opacity))} className="color-well" />
      <input
        type="range"
        aria-label={`${label} ${t("merge.opacityLabel")}`}
        title={t("merge.opacityLabel")}
        min={0}
        max={100}
        step={5}
        value={opacity}
        disabled={disabled}
        onChange={(event) => onChange(hexAndOpacityToAssColor(hex, Number(event.target.value)))}
        className="scrubber min-w-0 flex-1"
        style={{ "--fill": `${opacity}%` } as CSSProperties}
      />
      <span className="w-10 flex-none text-right text-[12.5px] tabular-nums text-text-secondary">{opacity}%</span>
    </Line>
  );
}

interface StyleTunerProps {
  style: SubtitleStyle;
  disabled: boolean;
  onChange: (next: Partial<SubtitleStyle>) => void;
}

/** 预设之外的细调，一行一项，左边的画面立刻跟着变。 */
export function StyleTuner({ style, disabled, onChange }: StyleTunerProps) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5">
      <Line label={t("merge.fontName")} htmlFor="merge-font-name">
        <Input id="merge-font-name" list="merge-fonts" maxLength={128} value={style.font_name} disabled={disabled} onChange={(event) => onChange({ font_name: event.target.value })} />
        <datalist id="merge-fonts">{FONTS.map((font) => <option key={font} value={font} />)}</datalist>
      </Line>
      <SliderLine id="merge-font-size" label={t("merge.fontSize")} min={10} max={72} value={style.font_size} disabled={disabled} onChange={(font_size) => onChange({ font_size })} />
      <ColorLine id="merge-font-color" label={t("merge.fontColor")} value={style.font_color} disabled={disabled} onChange={(font_color) => onChange({ font_color })} />
      <ColorLine id="merge-outline-color" label={t("merge.outlineColor")} value={style.outline_color} disabled={disabled} onChange={(outline_color) => onChange({ outline_color })} />
      <SliderLine id="merge-outline-width" label={t("merge.outlineWidth")} min={0} max={10} step={0.5} value={style.outline_width} disabled={disabled} onChange={(outline_width) => onChange({ outline_width })} />
      {!style.opaque_background && (
        <SliderLine id="merge-shadow" label={t("merge.shadow")} min={0} max={20} step={0.5} value={style.shadow} disabled={disabled} onChange={(shadow) => onChange({ shadow })} />
      )}
      <Line label={t("merge.opaqueBackground")}>
        <Switch checked={style.opaque_background} disabled={disabled} label={t("merge.opaqueBackground")} onChange={(opaque_background) => onChange({ opaque_background })} />
      </Line>
      {style.opaque_background && (
        <ColorLine id="merge-background-color" label={t("merge.backgroundColor")} value={style.background_color} disabled={disabled} onChange={(background_color) => onChange({ background_color })} />
      )}
      <Line label={t("merge.alignment")}>
        <div role="group" aria-label={t("merge.alignment")} className="anchor-grid">
          {ANCHORS.map((anchor) => (
            <button
              key={anchor}
              type="button"
              disabled={disabled}
              aria-pressed={style.alignment === anchor}
              aria-label={t(`merge.anchor.${anchor}` as "merge.anchor.1")}
              title={t(`merge.anchor.${anchor}` as "merge.anchor.1")}
              onClick={() => onChange({ alignment: anchor })}
            />
          ))}
        </div>
      </Line>
      <SliderLine id="merge-margin-v" label={t("merge.marginV")} min={0} max={100} value={style.margin_v} disabled={disabled || (style.alignment >= 4 && style.alignment <= 6)} onChange={(margin_v) => onChange({ margin_v })} />
    </div>
  );
}
