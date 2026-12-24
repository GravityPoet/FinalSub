import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import type { SubtitleStyle } from "../lib/tauri";
import { assColorToCss, MAX_MARGIN, STYLE_CANVAS_HEIGHT } from "../lib/subtitleStyles";
import { assColorToHexAndOpacity } from "../lib/subtitleTime";

/** 中日韩文字的范围，和 src-tauri/src/core/audio/mod.rs 的 contains_cjk 一致 */
const CJK = "\\u2e80-\\u2fff\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff";
const HAS_CJK = new RegExp(`[${CJK}]`);
const CJK_RUNS = new RegExp(`([${CJK}\\u3000-\\u303f\\uff00-\\uffef]+)`);

/** 成片渲染器的柔化强度换成 CSS 模糊半径的倍数，按 WebKit 实测（它糊得比标称的轻一成） */
const BLUR_SIGMA = 0.95;
/** 柔和的影子先加厚再糊开，和 src-tauri/src/core/audio/mod.rs 的 SOFT_SHADOW_SPREAD 一致 */
const SOFT_SHADOW_SPREAD = 0.4;

/**
 * 成片渲染器的字号指“上伸 + 下伸”的总高，CSS 的字号指字身，两者差一个字体自带的比例。
 * 这几种字体，浏览器报的字高和成片渲染器用的不是同一套，用成片里实测的 [常规, 加粗]。
 */
const HEIGHT_RATIOS: Record<string, [number, number]> = {
  "Hiragino Sans GB": [1.161, 1.239],
  "Hiragino Sans": [1.256, 1.389],
  "Hiragino Mincho ProN": [1.168, 1.203],
  "Lantinghei SC": [1.16, 1.174],
  "Heiti SC": [1, 1],
  "Songti SC": [1, 1],
  "Kaiti SC": [1, 1],
  "Yuanti SC": [1, 1],
  "Xingkai SC": [1, 1],
  "Wawati SC": [1.04, 1.04],
  "Weibei SC": [1.32, 1.32],
  "Hannotate SC": [1.597, 1.597],
  "HanziPen SC": [1.604, 1.604],
};
const PINGFANG_RATIO = 1.4;
/** 没有汉字的西文字体，成片里的汉字由苹方按它自己的比例来画，衬线的 Georgia 借宋体 */
const LATIN_FONTS = ["Helvetica Neue", "Helvetica", "Arial", "Arial Black", "Avenir Next", "Futura", "Georgia", "Impact"];
/** 苹方加粗后，浏览器排的每个字母比成片宽这么多字身 */
const PINGFANG_BOLD_EXTRA = 0.0105;

/** 这几种字体的粗体没标粗细，要点名才用得上，和 src-tauri/src/core/audio/mod.rs 的 bold_face 一致 */
function boldFace(family: string): string | undefined {
  if (/^(Yuanti|Kaiti|Hannotate|HanziPen) [ST]C$/.test(family)) return `${family} Bold`;
  if (/^Lantinghei [ST]C$/.test(family)) return `${family} Demibold`;
}

const ratioCache = new Map<string, number>();

function fontHeightRatio(fontName: string, bold: boolean): number {
  const measured = HEIGHT_RATIOS[fontName];
  if (measured) return measured[bold ? 1 : 0];
  const cached = ratioCache.get(fontName);
  if (cached) return cached;
  let ratio = PINGFANG_RATIO;
  const context = document.createElement("canvas").getContext("2d");
  if (context) {
    context.font = `100px "${fontName.replace(/["\\]/g, "")}", "PingFang SC", sans-serif`;
    const metrics = context.measureText("字Ag");
    const height = metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent;
    if (height > 80 && height < 260) ratio = height / 100;
  }
  ratioCache.set(fontName, ratio);
  return ratio;
}

interface StyledLinesProps {
  style: SubtitleStyle;
  /** 每一项是一种语言 */
  lines: string[];
  bilingual: boolean;
  /** 样式里的一个长度在屏幕上是多长 */
  unit: (value: number) => string;
}

/**
 * 按成片的画法排一块字幕：底框垫在整块下面，影子单独一层，字在最上面。
 * 对应 src-tauri/src/core/audio/mod.rs 的 subtitles_filter 与 serialize_bilingual_ass。
 */
export function StyledLines({ style, lines, bilingual, unit }: StyledLinesProps) {
  const isLatin = (text: string) => bilingual && !HAS_CJK.test(text);
  const swap = lines.length === 2 && style.latin_position !== "as-written"
    && isLatin(lines[0]) !== isLatin(lines[1]) && isLatin(lines[0]) !== (style.latin_position === "above");
  const ordered = swap ? [lines[1], lines[0]] : lines;
  const ratio = fontHeightRatio(style.font_name, style.bold);
  const outline = Math.max(0, style.outline_width);
  const shadow = assColorToHexAndOpacity(style.shadow_color);
  const latinColor = style.latin_color && `${style.font_color.slice(0, 4)}${style.latin_color.slice(-6)}`;
  const face = style.bold ? boldFace(style.font_name) : undefined;
  const tighten = style.bold && style.font_name.startsWith("PingFang ") ? PINGFANG_BOLD_EXTRA : 0;

  const content = (text: string): ReactNode => {
    const padded = style.opaque_background ? text.split("\n").map((line) => `\u00a0${line}\u00a0`).join("\n") : text;
    if (!LATIN_FONTS.includes(style.font_name) || !HAS_CJK.test(text)) return padded;
    const [han, hanRatio] = style.font_name === "Georgia" ? ["Songti SC", 1] : ["PingFang SC", PINGFANG_RATIO];
    return padded.split(CJK_RUNS).map((part, index) =>
      index % 2 ? <span key={index} style={{ fontFamily: `"${han}", sans-serif`, fontSize: `${ratio / hanRatio}em` }}>{part}</span> : part);
  };
  const paint = (stroke: number, strokeColor: string, fill?: string) => ordered.map((text, index) => {
    const latin = isLatin(text);
    const size = Math.max(10, style.font_size) * (latin ? style.latin_scale / 100 : 1);
    return (
      <span
        key={`${index}-${text}`}
        dir="auto"
        style={{
          fontSize: unit(size / ratio),
          lineHeight: unit(size),
          letterSpacing: `calc(${unit(style.letter_spacing)} - ${HAS_CJK.test(text) ? 0 : tighten}em)`,
          marginTop: index > 0 && style.line_gap >= 1 ? unit(style.line_gap) : undefined,
          color: fill ?? assColorToCss((latin && latinColor) || style.font_color),
          WebkitTextStroke: stroke ? `${unit(stroke * 2)} ${strokeColor}` : undefined,
        }}
      >
        {content(text)}
      </span>
    );
  });

  return (
    <div
      className="styled-lines"
      style={{
        fontFamily: `${face ? `"${face}", ` : ""}"${style.font_name}", "PingFang SC", sans-serif`,
        fontWeight: style.bold && !face ? 700 : 400,
      }}
    >
      {style.opaque_background ? (
        <i style={{ inset: unit(-style.background_padding), background: assColorToCss(style.background_color) }} />
      ) : (style.shadow > 0 || style.shadow_blur > 0) && (
        <div
          className="styled-shadow"
          aria-hidden="true"
          style={{
            opacity: shadow.opacity / 100,
            transform: `translate(${unit(style.shadow)}, ${unit(style.shadow)})`,
            filter: style.shadow_blur ? `blur(${unit(style.shadow_blur * BLUR_SIGMA)})` : undefined,
          }}
        >
          {paint(outline + style.shadow_blur * SOFT_SHADOW_SPREAD, shadow.hex, shadow.hex)}
        </div>
      )}
      {paint(outline, assColorToCss(style.outline_color))}
    </div>
  );
}

interface SubtitlePreviewProps {
  /** 不传表示字幕不烧进画面，按播放器的常见样子示意，不代表成片效果。 */
  style?: SubtitleStyle;
  /** 每一项是一种语言，两项就是双语 */
  lines: string[];
  /** 不传就看这几行是不是一行中日韩、一行外文，和成片的判断一样 */
  bilingual?: boolean;
  /** 跟着画面走的真实字幕，换句时不做入场动画 */
  live?: boolean;
  /** 字幕底下有没有真实画面 */
  picture?: boolean;
  /** 传了就能在画面里上下拖字幕 */
  onMove?: (place: Pick<SubtitleStyle, "alignment" | "margin_v">) => void;
}

function PlayerSubtitle({ lines, live, picture }: { lines: string[]; live: boolean; picture: boolean }) {
  return (
    <div className="monitor-subtitle monitor-caption" data-live={live || undefined} data-picture={picture || undefined} data-testid="subtitle-preview">
      {lines.map((text, index) => (
        <span key={`${index}-${text}`} dir="auto">{text}</span>
      ))}
    </div>
  );
}

const frameUnit = (value: number) => `calc(${value} * 100cqh / ${STYLE_CANVAS_HEIGHT})`;

/** 把字幕按成片的位置和大小画在画面上，父元素需要是 size 容器（.monitor-frame）。 */
export function SubtitlePreview({ style, lines, bilingual, live = false, picture = false, onMove }: SubtitlePreviewProps) {
  const grip = useRef<{ from: number; margin: number; frame: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  if (!style) return <PlayerSubtitle lines={lines} live={live} picture={picture} />;

  const mixed = bilingual ?? (lines.some((text) => HAS_CJK.test(text)) && lines.some((text) => !HAS_CJK.test(text)));
  const column = (style.alignment - 1) % 3;
  const top = style.alignment >= 7;
  const middle = !top && style.alignment >= 4;
  const place: CSSProperties = {
    alignItems: column === 0 ? "flex-start" : column === 1 ? "center" : "flex-end",
    textAlign: column === 0 ? "left" : column === 1 ? "center" : "right",
    ...(top
      ? { top: frameUnit(style.margin_v) }
      : middle ? { top: "50%", transform: "translateY(-50%)" } : { bottom: frameUnit(style.margin_v) }),
  };

  const grab = (event: PointerEvent<HTMLDivElement>) => {
    const frame = event.currentTarget.closest(".monitor-frame")?.getBoundingClientRect();
    if (!onMove || !frame || event.button !== 0) return;
    const block = event.currentTarget.getBoundingClientRect();
    const scale = STYLE_CANVAS_HEIGHT / frame.height;
    event.currentTarget.setPointerCapture(event.pointerId);
    // 在正中间的字幕一拖就改成靠下，从眼前的位置接着走
    grip.current = { from: event.clientY, margin: middle ? (frame.bottom - block.bottom) * scale : style.margin_v, frame: frame.height };
  };
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    // 手抖一两个像素不算拖
    if (!grip.current || (!dragging && Math.abs(event.clientY - grip.current.from) < 3)) return;
    setDragging(true);
    const moved = ((event.clientY - grip.current.from) / grip.current.frame) * STYLE_CANVAS_HEIGHT;
    const margin = grip.current.margin + (top ? moved : -moved);
    onMove?.({ alignment: middle ? column + 1 : style.alignment, margin_v: Math.round(Math.min(MAX_MARGIN, Math.max(0, margin))) });
  };
  const release = () => { grip.current = null; setDragging(false); };

  return (
    <div
      className="monitor-subtitle"
      style={place}
      data-live={live || undefined}
      // 真实的双语字幕已经按成片拆好，每种语言只占一行
      data-split={(live && mixed) || undefined}
      data-dragging={dragging || undefined}
      data-testid="subtitle-preview"
    >
      <div
        className="monitor-lines"
        data-sample={(!picture && lines.length > 0) || undefined}
        data-movable={Boolean(onMove) || undefined}
        onPointerDown={grab}
        onPointerMove={drag}
        onPointerUp={release}
        onPointerCancel={release}
      >
        <StyledLines style={style} lines={lines} bilingual={mixed} unit={frameUnit} />
      </div>
    </div>
  );
}
