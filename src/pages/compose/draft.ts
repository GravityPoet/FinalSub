import type { ComposeAudioMode } from "../../lib/compose";
import { BUILT_IN_SUBTITLE_STYLE_PRESETS, DEFAULT_SUBTITLE_STYLE, builtInStyle, modernStyle } from "../../lib/subtitleStyles";
import type { SubtitleStyle, VideoEncoderMode } from "../../lib/tauri";

/** 旧版本把样式一项项拆开存在草稿里 */
interface OldDraftStyle {
  fontName: string;
  fontSize: number;
  fontColor: string;
  outlineColor: string;
  outlineWidth: number;
  shadow: number;
  backgroundColor: string;
  opaqueBackground: boolean;
  alignment: number;
  marginV: number;
}

/** 存在磁盘上的草稿，字段名和旧版本一致，升级后还能接着上次的工作。 */
export interface ComposeDraft extends Partial<OldDraftStyle> {
  videoPath: string;
  subtitlePath: string;
  audioPath: string;
  outputPath: string;
  activePresetId: string | null;
  /** 旧草稿没有这一项 */
  style?: SubtitleStyle;
  crf: number;
  encodingPreset: string;
  encoderMode: VideoEncoderMode;
  softSubtitle: boolean;
  audioMode: ComposeAudioMode;
  subtitleLanguage: string;
  subtitleTitle: string;
  audioLanguage: string;
  audioTitle: string;
  result: string;
  interrupted: boolean;
}

const oldDraftStyle = (old: OldDraftStyle): SubtitleStyle => ({
  ...DEFAULT_SUBTITLE_STYLE,
  canvas_height: 0,
  font_name: old.fontName,
  font_size: old.fontSize,
  font_color: old.fontColor,
  outline_color: old.outlineColor,
  outline_width: old.outlineWidth,
  shadow: old.shadow,
  shadow_blur: 0,
  shadow_color: "&H00000000",
  background_color: old.backgroundColor,
  opaque_background: old.opaqueBackground,
  alignment: old.alignment,
  margin_v: old.marginV,
  latin_scale: 100,
});

/** 现在该用的样式：选着内置样式就用这个版本给它的样子，自己调过的用草稿里存的。 */
export function draftStyle(draft: ComposeDraft, bilingual: boolean): SubtitleStyle {
  const builtIn = BUILT_IN_SUBTITLE_STYLE_PRESETS.find((preset) => preset.id === draft.activePresetId);
  if (builtIn) return builtInStyle(builtIn, bilingual);
  return modernStyle(draft.style ? { ...DEFAULT_SUBTITLE_STYLE, ...draft.style } : oldDraftStyle(draft as OldDraftStyle), bilingual);
}

export const newDraft = (subtitleTitle: string, audioTitle: string): ComposeDraft => ({
  videoPath: "",
  subtitlePath: "",
  audioPath: "",
  outputPath: "",
  activePresetId: "builtin:classic",
  style: DEFAULT_SUBTITLE_STYLE,
  crf: 20,
  encodingPreset: "medium",
  encoderMode: "auto",
  softSubtitle: false,
  audioMode: "replace",
  subtitleLanguage: "und",
  subtitleTitle,
  audioLanguage: "und",
  audioTitle,
  result: "",
  interrupted: false,
});

const STRINGS = ["videoPath", "subtitlePath", "outputPath", "encodingPreset", "audioPath", "subtitleLanguage", "subtitleTitle", "audioLanguage", "audioTitle", "result"];
const BOOLEANS = ["softSubtitle", "interrupted"];
const OLD_STYLE: Record<keyof OldDraftStyle, string> = {
  fontName: "string", fontSize: "number", fontColor: "string", outlineColor: "string", outlineWidth: "number",
  shadow: "number", backgroundColor: "string", opaqueBackground: "boolean", alignment: "number", marginV: "number",
};

function validStyle(draft: Record<string, unknown>): boolean {
  if (draft.style === undefined) return Object.entries(OLD_STYLE).every(([key, type]) => typeof draft[key] === type);
  return Boolean(draft.style) && Object.entries(DEFAULT_SUBTITLE_STYLE).every(([key, sample]) => {
    const value = (draft.style as Record<string, unknown>)[key];
    return value === undefined || typeof value === typeof sample;
  });
}

export function validComposeDraft(value: unknown): value is ComposeDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as Record<string, unknown>;
  return STRINGS.every((key) => typeof draft[key] === "string")
    && BOOLEANS.every((key) => typeof draft[key] === "boolean")
    && Number.isFinite(draft.crf)
    && validStyle(draft)
    && (draft.activePresetId === null || typeof draft.activePresetId === "string")
    && ["auto", "cpu", "hardware"].includes(String(draft.encoderMode))
    && ["keep", "replace", "mix", "add-track"].includes(String(draft.audioMode));
}
