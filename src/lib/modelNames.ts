import type { Locale } from "./i18n";
import type { TtsVoice } from "./tauri";

// 后端给的本地配音模型名带中文；其他语言界面按 id 换成对应写法，用户自己登记的模型原样显示。
const TTS_MODEL_NAMES: Record<string, Record<Exclude<Locale, "zh">, string>> = {
  "kokoro-multi-lang-v1_1": { en: "Kokoro Multilingual v1.1", ja: "Kokoro 多言語 v1.1" },
  "vits-zh-aishell3": { en: "VITS Chinese AIShell3", ja: "VITS 中国語 AIShell3" },
  "voxcpm2-mlx": { en: "VoxCPM2 Voice Cloning", ja: "VoxCPM2 声の複製" },
  "zipvoice-distill-zh-en": { en: "ZipVoice Chinese/English Cloning", ja: "ZipVoice 中国語・英語クローン" },
};

/** 界面上显示的模型名。名字末尾括号里的运行方式（如“（MLX 优先）”）不是名字，一律去掉。 */
export function modelDisplayName(model: { id: string; name: string }, locale: Locale): string {
  const translated = locale === "zh" ? undefined : TTS_MODEL_NAMES[model.id]?.[locale];
  return translated ?? model.name.replace(/（[^）]*）$/, "");
}

export function voiceDisplayName(voice: Pick<TtsVoice, "label" | "label_en">, locale: Locale): string {
  return locale === "zh" ? voice.label : voice.label_en || voice.label;
}
