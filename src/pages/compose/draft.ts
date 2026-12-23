import type { ComposeAudioMode } from "../../lib/compose";
import { DEFAULT_SUBTITLE_STYLE } from "../../lib/subtitleStyles";
import type { SubtitleStyle, VideoEncoderMode } from "../../lib/tauri";

/** 存在磁盘上的草稿，字段名和旧版本一致，升级后还能接着上次的工作。 */
export interface ComposeDraft {
  videoPath: string;
  subtitlePath: string;
  audioPath: string;
  outputPath: string;
  activePresetId: string | null;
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

export const styleFields = (style: SubtitleStyle) => ({
  fontName: style.font_name,
  fontSize: style.font_size,
  fontColor: style.font_color,
  outlineColor: style.outline_color,
  outlineWidth: style.outline_width,
  shadow: style.shadow,
  backgroundColor: style.background_color,
  opaqueBackground: style.opaque_background,
  alignment: style.alignment,
  marginV: style.margin_v,
});

export const draftStyle = (draft: ComposeDraft): SubtitleStyle => ({
  font_name: draft.fontName,
  font_size: draft.fontSize,
  font_color: draft.fontColor,
  outline_color: draft.outlineColor,
  outline_width: draft.outlineWidth,
  shadow: draft.shadow,
  background_color: draft.backgroundColor,
  opaque_background: draft.opaqueBackground,
  alignment: draft.alignment,
  margin_v: draft.marginV,
});

export const newDraft = (subtitleTitle: string, audioTitle: string): ComposeDraft => ({
  videoPath: "",
  subtitlePath: "",
  audioPath: "",
  outputPath: "",
  activePresetId: "builtin:classic",
  ...styleFields(DEFAULT_SUBTITLE_STYLE),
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

const STRINGS = ["videoPath", "subtitlePath", "outputPath", "fontName", "fontColor", "outlineColor", "backgroundColor", "encodingPreset", "audioPath", "subtitleLanguage", "subtitleTitle", "audioLanguage", "audioTitle", "result"];
const NUMBERS = ["fontSize", "outlineWidth", "shadow", "alignment", "marginV", "crf"];
const BOOLEANS = ["softSubtitle", "opaqueBackground", "interrupted"];

export function validComposeDraft(value: unknown): value is ComposeDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as Record<string, unknown>;
  return STRINGS.every((key) => typeof draft[key] === "string")
    && NUMBERS.every((key) => Number.isFinite(draft[key]))
    && BOOLEANS.every((key) => typeof draft[key] === "boolean")
    && (draft.activePresetId === null || typeof draft.activePresetId === "string")
    && ["auto", "cpu", "hardware"].includes(String(draft.encoderMode))
    && ["keep", "replace", "mix", "add-track"].includes(String(draft.audioMode));
}
