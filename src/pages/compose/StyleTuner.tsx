import { useState, type CSSProperties, type ReactNode } from "react";
import { Input, Select } from "../../components/ui/Input";
import { Segmented } from "../../components/ui/Segmented";
import { Switch } from "../../components/ui/Switch";
import { useI18n } from "../../lib/i18n";
import { MAX_MARGIN } from "../../lib/subtitleStyles";
import { assColorToHexAndOpacity, hexAndOpacityToAssColor } from "../../lib/subtitleTime";
import type { SubtitleStyle } from "../../lib/tauri";

/** 字体名，中文界面里显示的名字 */
const FONTS: Array<[family: string, zh?: string]> = [
  ["PingFang SC", "苹方"], ["Hiragino Sans GB", "冬青黑"], ["Heiti SC", "黑体"], ["Lantinghei SC", "兰亭黑"], ["Yuanti SC", "圆体"],
  ["Songti SC", "宋体"], ["Kaiti SC", "楷体"], ["Weibei SC", "魏碑"], ["Xingkai SC", "行楷"],
  ["Hannotate SC", "手札体"], ["HanziPen SC", "翩翩体"], ["Wawati SC", "娃娃体"], ["PingFang TC", "苹方（繁体）"],
  ["Microsoft YaHei", "微软雅黑"], ["SimHei", "中易黑体"], ["Noto Sans CJK SC", "思源黑体"],
  ["Hiragino Sans"], ["Hiragino Mincho ProN"], ["Apple SD Gothic Neo"],
  ["Helvetica Neue"], ["Avenir Next"], ["Futura"], ["Georgia"], ["Arial"], ["Arial Black"], ["Impact"],
];

/** 这台电脑上没有的字体，排出来和兜底字体一样宽。系统另外下载的中文字体在 canvas 里用不了，要真的排一遍 */
function installedFonts() {
  const probe = document.createElement("span");
  probe.textContent = "mmmwwlli";
  probe.style.cssText = "position:absolute;visibility:hidden;font-size:72px";
  document.body.append(probe);
  const width = (family: string) => {
    probe.style.fontFamily = family;
    return probe.getBoundingClientRect().width;
  };
  const found = FONTS.filter(([family]) => ["monospace", "serif"].some((fallback) => width(`"${family}", ${fallback}`) !== width(fallback)));
  probe.remove();
  return found;
}
let fonts: typeof FONTS | undefined;

/** 小键盘排列，和 ASS 的位置编号一致 */
const ANCHORS = [7, 8, 9, 4, 5, 6, 1, 2, 3];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function Group({ title, on, disabled, onToggle, children }: { title: string; on?: boolean; disabled?: boolean; onToggle?: (on: boolean) => void; children: ReactNode }) {
  return (
    <section className="inspector-section tuner" role="group" aria-label={title}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="section-title">{title}</h3>
        {onToggle && <Switch checked={Boolean(on)} disabled={disabled} label={title} onChange={onToggle} />}
      </div>
      {on !== false && <div className="tuner-lines">{children}</div>}
    </section>
  );
}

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
  const set = (next: number) => onChange(step === 1 ? Math.round(next) : next);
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
        onChange={(event) => set(Number(event.target.value))}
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
        onChange={(event) => set(Number(event.target.value))}
        onBlur={() => onChange(clamp(value, min, max))}
        className="!w-16 flex-none tabular-nums"
      />
    </Line>
  );
}

function ColorLine({ id, value, disabled, onChange }: { id: string; value: string; disabled: boolean; onChange: (value: string) => void }) {
  const { t } = useI18n();
  const { hex, opacity } = assColorToHexAndOpacity(value);
  return (
    <Line label={t("merge.color")} htmlFor={id}>
      <input id={id} type="color" value={hex} disabled={disabled} onChange={(event) => onChange(hexAndOpacityToAssColor(event.target.value, opacity))} className="color-well" />
      <input
        type="range"
        aria-label={t("merge.opacityLabel")}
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

function FontLine({ value, disabled, onChange }: { value: string; disabled: boolean; onChange: (value: string) => void }) {
  const { t, locale } = useI18n();
  const [typing, setTyping] = useState(false);
  fonts ??= installedFonts();
  return (
    <Line label={t("merge.fontName")} htmlFor="merge-font-name">
      {typing ? (
        <Input
          id="merge-font-name"
          autoFocus
          maxLength={128}
          value={value}
          disabled={disabled}
          placeholder={t("merge.otherFontPlaceholder")}
          onChange={(event) => onChange(event.target.value)}
          onBlur={() => { setTyping(false); if (!value.trim()) onChange("PingFang SC"); }}
        />
      ) : (
        <Select id="merge-font-name" value={value} disabled={disabled} onChange={(event) => event.target.value ? onChange(event.target.value) : setTyping(true)}>
          {!fonts.some(([family]) => family === value) && <option value={value}>{value}</option>}
          {fonts.map(([family, zh]) => <option key={family} value={family}>{(locale === "zh" && zh) || family}</option>)}
          <option value="">{t("merge.otherFont")}</option>
        </Select>
      )}
    </Line>
  );
}

interface StyleTunerProps {
  style: SubtitleStyle;
  bilingual: boolean;
  disabled: boolean;
  onChange: (next: Partial<SubtitleStyle>) => void;
}

/** 预设之外的细调，一组一类，左边的画面立刻跟着变。 */
export function StyleTuner({ style, bilingual, disabled, onChange }: StyleTunerProps) {
  const { t } = useI18n();
  const slider = (id: string, label: string, key: "font_size" | "letter_spacing" | "latin_scale" | "line_gap" | "outline_width" | "shadow" | "shadow_blur" | "background_padding" | "margin_v", min: number, max: number, step = 1, off = false) => (
    <SliderLine id={id} label={label} min={min} max={max} step={step} value={style[key]} disabled={disabled || off} onChange={(value) => onChange({ [key]: value })} />
  );
  const color = (id: string, key: "font_color" | "outline_color" | "shadow_color" | "background_color") => (
    <ColorLine id={id} value={style[key]} disabled={disabled} onChange={(value) => onChange({ [key]: value })} />
  );
  return (
    <>
      <Group title={t("merge.textGroup")}>
        <FontLine value={style.font_name} disabled={disabled} onChange={(font_name) => onChange({ font_name })} />
        {slider("merge-font-size", t("merge.fontSize"), "font_size", 16, 120)}
        {color("merge-font-color", "font_color")}
        {slider("merge-letter-spacing", t("merge.letterSpacing"), "letter_spacing", 0, 20, 0.5)}
        <Line label={t("merge.bold")}>
          <Switch checked={style.bold} disabled={disabled} label={t("merge.bold")} onChange={(bold) => onChange({ bold })} />
        </Line>
      </Group>

      {bilingual && (
        <Group title={t("merge.latinGroup")}>
          <Line label={t("merge.latinPosition")}>
            <Segmented
              label={t("merge.latinPosition")}
              value={style.latin_position}
              onChange={(latin_position) => onChange({ latin_position })}
              options={(["as-written", "above", "below"] as const).map((value) => ({ value, label: t(`merge.latinPosition.${value}`), testId: `latin-position-${value}`, disabled }))}
              className="w-full"
            />
          </Line>
          {slider("merge-latin-scale", t("merge.latinScale"), "latin_scale", 50, 150)}
          <Line label={t("merge.color")} htmlFor="merge-latin-color">
            <input
              id="merge-latin-color"
              type="color"
              value={assColorToHexAndOpacity(style.latin_color || style.font_color).hex}
              disabled={disabled}
              onChange={(event) => onChange({ latin_color: hexAndOpacityToAssColor(event.target.value, 100) })}
              className="color-well"
            />
            {style.latin_color
              ? <button type="button" className="text-link text-xs" disabled={disabled} onClick={() => onChange({ latin_color: "" })}>{t("merge.sameAsText")}</button>
              : <span className="field-hint">{t("merge.sameAsText")}</span>}
          </Line>
          {slider("merge-line-gap", t("merge.lineGap"), "line_gap", 0, 60)}
        </Group>
      )}

      <Group title={t("merge.outline")} on={style.outline_width > 0} disabled={disabled} onToggle={(on) => onChange({ outline_width: on ? 2 : 0 })}>
        {color("merge-outline-color", "outline_color")}
        {slider("merge-outline-width", t("merge.outlineWidth"), "outline_width", 0.5, 10, 0.5)}
      </Group>

      {/* 成片里有底框就不画影子 */}
      {!style.opaque_background && (
        <Group title={t("merge.shadow")} on={style.shadow > 0 || style.shadow_blur > 0} disabled={disabled} onToggle={(on) => onChange(on ? { shadow: 1, shadow_blur: 4 } : { shadow: 0, shadow_blur: 0 })}>
          {color("merge-shadow-color", "shadow_color")}
          {slider("merge-shadow", t("merge.shadowDistance"), "shadow", 0, 20, 0.5)}
          {slider("merge-shadow-blur", t("merge.shadowBlur"), "shadow_blur", 0, 20, 0.5)}
        </Group>
      )}

      <Group title={t("merge.opaqueBackground")} on={style.opaque_background} disabled={disabled} onToggle={(opaque_background) => onChange({ opaque_background })}>
        {color("merge-background-color", "background_color")}
        {slider("merge-background-padding", t("merge.backgroundPadding"), "background_padding", 0, 40)}
      </Group>

      <Group title={t("merge.alignment")}>
        <span />
        <div className="anchor-grid">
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
        {slider("merge-margin-v", t("merge.marginV"), "margin_v", 0, MAX_MARGIN, 1, style.alignment >= 4 && style.alignment <= 6)}
        <span />
        <p className="field-hint">{t("merge.dragHint")}</p>
      </Group>
    </>
  );
}
