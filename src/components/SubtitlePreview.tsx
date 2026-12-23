import type { CSSProperties } from "react";
import type { SubtitleStyle } from "../lib/tauri";
import { assColorToCss } from "../lib/subtitleStyles";

const ratioCache = new Map<string, number>();

/**
 * 成片渲染器的字号指“上伸 + 下伸”的总高，CSS 的字号指字身，两者差一个字体自带的比例
 * （苹方约 1.4）。按字体实测换算，预览里的字才和成片一样大。
 */
function fontHeightRatio(fontName: string): number {
  const cached = ratioCache.get(fontName);
  if (cached) return cached;
  let ratio = 1.4;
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

interface SubtitlePreviewProps {
  /** 不传表示字幕不烧进画面，按播放器的常见样子示意，不代表成片效果。 */
  style?: SubtitleStyle;
  /** 每一项是一种语言，两项就是双语；双语和单语在成片里用的坐标系不同。 */
  lines: string[];
  /** 双语字幕里只有一种语言的那几句，也按双语画布排 */
  bilingual?: boolean;
  /** 跟着画面走的真实字幕，换句时不做入场动画 */
  live?: boolean;
  /** 字幕底下有没有真实画面 */
  picture?: boolean;
}

function PlayerSubtitle({ lines, live, picture }: { lines: string[]; live: boolean; picture: boolean }) {
  return (
    <div className="monitor-subtitle monitor-caption" data-live={live || undefined} data-picture={picture || undefined} data-testid="subtitle-preview">
      <div className="monitor-lines">
        {lines.map((text, index) => (
          <span key={`${index}-${text}`} dir="auto">{text}</span>
        ))}
      </div>
    </div>
  );
}

/**
 * 把字幕样式按成片的真实口径画在画面上，父元素需要是 size 容器（.monitor-frame）。
 * 单语：FFmpeg 默认 384×288 画布；双语：应用自己写的 1280×720 画布，字号限制 10–32。
 * 对应 src-tauri/src/core/audio/mod.rs 的 subtitles_filter 与 serialize_bilingual_ass。
 */
export function SubtitlePreview({ style, lines, bilingual = lines.length > 1, live = false, picture = false }: SubtitlePreviewProps) {
  if (!style) return <PlayerSubtitle lines={lines} live={live} picture={picture} />;
  const canvasHeight = bilingual ? 720 : 288;
  const unit = (value: number) => `calc(${value} * 100cqh / ${canvasHeight})`;
  const size = bilingual ? Math.min(32, Math.max(10, style.font_size)) : style.font_size;
  const lead = bilingual ? Math.max(Math.round(size * 1.25), size + 4) - size : 0;
  const column = (style.alignment - 1) % 3;
  const side = bilingual ? (column === 1 ? 48 / 1280 : 64 / 1280) : 10 / 384;
  const outline = Math.max(0, style.outline_width);
  const shadow = style.opaque_background ? 0 : style.shadow;

  const box: CSSProperties = {
    left: `${side * 100}%`,
    right: `${side * 100}%`,
    gap: bilingual ? unit(10) : 0,
    alignItems: column === 0 ? "flex-start" : column === 1 ? "center" : "flex-end",
    textAlign: column === 0 ? "left" : column === 1 ? "center" : "right",
    ...(style.alignment >= 7
      ? { top: unit(style.margin_v) }
      : style.alignment >= 4
        ? { top: "50%", transform: "translateY(-50%)" }
        : { bottom: unit(style.margin_v) }),
  };
  const line: CSSProperties = {
    fontFamily: `"${style.font_name}", "PingFang SC", sans-serif`,
    fontSize: unit(size / fontHeightRatio(style.font_name)),
    lineHeight: unit(size),
    marginBottom: lead ? unit(lead) : undefined,
    color: assColorToCss(style.font_color),
    WebkitTextStroke: outline ? `${unit(outline * 2)} ${assColorToCss(style.outline_color)}` : undefined,
    paintOrder: "stroke fill",
    strokeLinejoin: "round",
    textShadow: shadow ? `${unit(shadow)} ${unit(shadow)} 0 #000` : undefined,
    ...(style.opaque_background
      ? {
          background: assColorToCss(style.background_color),
          boxShadow: `0 0 0 ${unit(bilingual ? 5 : 4)} ${assColorToCss(style.background_color)}`,
        }
      : {}),
  };

  return (
    <div className="monitor-subtitle" style={box} data-live={live || undefined} data-testid="subtitle-preview">
      <div className="monitor-lines" data-sample={(!picture && lines.length > 0) || undefined}>
        {lines.map((text, index) => (
          <span key={`${index}-${text}`} style={line} dir="auto">{text}</span>
        ))}
      </div>
    </div>
  );
}
