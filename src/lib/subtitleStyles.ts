import type { SubtitleStyle } from "./tauri";
import type { TranslationKey } from "./i18n";
import { hexAndOpacityToAssColor as ass } from "./subtitleTime";

/** 样式里的长度按 720 高的画面写，和 src-tauri/src/core/style_presets.rs 的同名常量一致 */
export const STYLE_CANVAS_HEIGHT = 720;
/** 字幕离画面边缘最远到半个画面高 */
export const MAX_MARGIN = STYLE_CANVAS_HEIGHT / 2;

export interface BuiltInSubtitleStylePreset {
  id: string;
  nameKey: TranslationKey;
  /** 一句话：适合什么视频 */
  hintKey: TranslationKey;
  /** 双语用的样子 */
  style: SubtitleStyle;
  /** 单语只有一行，字可以比双语大一些 */
  singleSize: number;
}

const BASE: SubtitleStyle = {
  canvas_height: STYLE_CANVAS_HEIGHT,
  font_name: "PingFang SC",
  font_size: 42,
  bold: false,
  letter_spacing: 0,
  font_color: ass("#ffffff", 100),
  outline_color: ass("#000000", 100),
  outline_width: 0,
  shadow: 0,
  shadow_blur: 0,
  shadow_color: ass("#000000", 100),
  background_color: ass("#000000", 58),
  opaque_background: false,
  background_padding: 10,
  alignment: 2,
  margin_v: 44,
  latin_position: "as-written",
  latin_scale: 80,
  latin_color: "",
  line_gap: 0,
};

const preset = (
  name: "classic" | "news" | "movie" | "fansub" | "youtube" | "minimal" | "bold" | "variety" | "retro",
  singleSize: number,
  look: Partial<SubtitleStyle>,
): BuiltInSubtitleStylePreset => ({
  id: `builtin:${name}`,
  nameKey: `merge.style.${name}`,
  hintKey: `merge.style.${name}Hint`,
  singleSize,
  style: { ...BASE, ...look },
});

export const BUILT_IN_SUBTITLE_STYLE_PRESETS: BuiltInSubtitleStylePreset[] = [
  preset("classic", 55, { outline_width: 2, shadow: 0.5, shadow_blur: 3, shadow_color: ass("#000000", 55) }),
  // 抬到新闻画面底部标题栏的上面
  preset("news", 50, {
    font_size: 40, bold: true, opaque_background: true, background_padding: 9, margin_v: 160,
    latin_position: "above", latin_scale: 88, latin_color: ass("#ffd34d", 100),
  }),
  preset("movie", 50, {
    font_size: 40, letter_spacing: 0.5, font_color: ass("#f7f5ef", 100), margin_v: 40,
    outline_width: 0.5, outline_color: ass("#000000", 70), shadow: 0.5, shadow_blur: 5, shadow_color: ass("#000000", 80),
    latin_position: "below", latin_scale: 64, latin_color: ass("#dad7cf", 100),
  }),
  preset("fansub", 55, {
    font_size: 46, bold: true, margin_v: 36, outline_width: 2.5, outline_color: ass("#1a1a1a", 100), shadow: 1.5,
    latin_position: "below", latin_scale: 60, latin_color: ass("#ffe9a8", 100),
  }),
  preset("youtube", 48, {
    font_size: 36, opaque_background: true, background_color: ass("#080808", 75), background_padding: 8, margin_v: 40, latin_scale: 92,
  }),
  preset("minimal", 45, {
    font_size: 34, letter_spacing: 1.5, margin_v: 48, shadow: 0.5, shadow_blur: 6, shadow_color: ass("#000000", 75), latin_scale: 72,
  }),
  // 抬高一点，避开短视频平台压在底部的标题和按钮
  preset("bold", 75, { font_size: 60, bold: true, outline_width: 5, shadow: 3, margin_v: 112, latin_scale: 58 }),
  preset("variety", 68, {
    font_size: 54, bold: true, font_color: ass("#ffe14d", 100), margin_v: 60,
    outline_width: 5, outline_color: ass("#3b1a6e", 100), shadow: 3.5, shadow_color: ass("#14062e", 100),
    latin_scale: 60, latin_color: ass("#ffffff", 100),
  }),
  preset("retro", 40, {
    font_name: "Songti SC", font_size: 32, bold: true, letter_spacing: 2, font_color: ass("#f4e6c3", 100),
    outline_width: 0.5, outline_color: ass("#1c120a", 80), shadow: 0.5, shadow_blur: 5, shadow_color: ass("#120a04", 80),
    latin_scale: 78, line_gap: 6,
  }),
];

export const isBuiltInStyle = (presetId: string | null) => presetId?.startsWith("builtin:") ?? false;

export const builtInStyle = (preset: BuiltInSubtitleStylePreset, bilingual: boolean): SubtitleStyle =>
  bilingual ? preset.style : { ...preset.style, font_size: preset.singleSize };

export const DEFAULT_SUBTITLE_STYLE = builtInStyle(BUILT_IN_SUBTITLE_STYLE_PRESETS[0], false);

/** 没动过的内置样式，跟着字幕是单语还是双语换成合适的字号；自己调过的原样返回。 */
export function fitBuiltInStyle(style: SubtitleStyle, bilingual: boolean): SubtitleStyle {
  const preset = BUILT_IN_SUBTITLE_STYLE_PRESETS.find((item) =>
    subtitleStylesEqual({ ...builtInStyle(item, !bilingual), alignment: style.alignment }, style));
  return preset ? { ...style, font_size: builtInStyle(preset, bilingual).font_size } : style;
}

/**
 * 旧版本存下来的样式没写画布：单语按 288 高的画面起的数，换成 720 要乘 2.5。
 * 放到双语里只放大字号，比例和内置样式的单双语字号差不多，不然字小得看不清。
 * 超过 48 号的是照着双语调大的，本来就是 720 的数。
 */
export function modernStyle(style: SubtitleStyle, bilingual: boolean): SubtitleStyle {
  if (style.canvas_height) return style;
  const [size, length] = style.font_size > 48 ? [1, 1] : bilingual ? [1.75, 1] : [2.5, 2.5];
  return {
    ...style,
    canvas_height: STYLE_CANVAS_HEIGHT,
    font_size: Math.round(style.font_size * size),
    outline_width: Math.min(10, style.outline_width * length),
    shadow: Math.min(20, style.shadow * length),
    margin_v: Math.round(style.margin_v * length),
    background_padding: BASE.background_padding,
  };
}

export function assColorToCss(assColor: string): string {
  if (!assColor) return "rgb(255, 255, 255)";
  const cleanColor = assColor.trim().toUpperCase();
  const match = cleanColor.match(/^&H([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})$/);
  if (match) {
    const alpha = (1 - parseInt(match[1], 16) / 255).toFixed(2);
    return `rgba(${parseInt(match[4], 16)}, ${parseInt(match[3], 16)}, ${parseInt(match[2], 16)}, ${alpha})`;
  }
  const matchNoAlpha = cleanColor.match(/^&H([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})$/);
  if (matchNoAlpha) {
    return `rgb(${parseInt(matchNoAlpha[3], 16)}, ${parseInt(matchNoAlpha[2], 16)}, ${parseInt(matchNoAlpha[1], 16)})`;
  }
  return "rgb(255, 255, 255)";
}

export function subtitleStylesEqual(left: SubtitleStyle, right: SubtitleStyle): boolean {
  return (Object.keys(BASE) as Array<keyof SubtitleStyle>).every((key) => left[key] === right[key]);
}
