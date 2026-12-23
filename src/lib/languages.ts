import type { TranslationKey } from "./i18n";

export interface LanguageOption {
  value: string;
  labelKey: TranslationKey;
}

export const SOURCE_LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  { value: "auto", labelKey: "language.auto" },
  { value: "zh", labelKey: "language.zh" },
  { value: "en", labelKey: "language.en" },
  { value: "ja", labelKey: "language.ja" },
  { value: "ko", labelKey: "language.ko" },
  { value: "yue", labelKey: "language.yue" },
  { value: "de", labelKey: "language.de" },
  { value: "fr", labelKey: "language.fr" },
  { value: "es", labelKey: "language.es" },
  { value: "it", labelKey: "language.it" },
  { value: "pt", labelKey: "language.pt" },
  { value: "ru", labelKey: "language.ru" },
  { value: "nl", labelKey: "language.nl" },
  { value: "pl", labelKey: "language.pl" },
  { value: "ar", labelKey: "language.ar" },
  { value: "hi", labelKey: "language.hi" },
  { value: "vi", labelKey: "language.vi" },
  { value: "th", labelKey: "language.th" },
  { value: "id", labelKey: "language.id" },
  { value: "tr", labelKey: "language.tr" },
  { value: "uk", labelKey: "language.uk" },
  { value: "sv", labelKey: "language.sv" },
] as const;

export const TARGET_LANGUAGE_OPTIONS: readonly LanguageOption[] = SOURCE_LANGUAGE_OPTIONS.filter(
  ({ value }) => value !== "auto",
);

/** 语言代码对应的界面名称；不认识的代码原样返回，由调用方直接显示。 */
export function languageLabelKey(code: string): TranslationKey | null {
  return SOURCE_LANGUAGE_OPTIONS.find(({ value }) => value === code)?.labelKey ?? null;
}

const PARAKEET_V3_LANGUAGES = new Set([
  "auto",
  "en",
  "de",
  "fr",
  "es",
  "it",
  "pt",
  "ru",
  "nl",
  "pl",
  "uk",
  "sv",
]);

export function sourceLanguagesForEngine(engineId: string): readonly LanguageOption[] {
  switch (engineId) {
    case "parakeet-mlx":
      return SOURCE_LANGUAGE_OPTIONS.filter(({ value }) => value === "auto" || value === "en");
    case "parakeet-v3":
      return SOURCE_LANGUAGE_OPTIONS.filter(({ value }) => PARAKEET_V3_LANGUAGES.has(value));
    case "paraformer":
      return SOURCE_LANGUAGE_OPTIONS.filter(({ value }) => value === "auto" || value === "zh");
    case "firered-asr":
      return SOURCE_LANGUAGE_OPTIONS.filter(({ value }) => ["auto", "zh", "en", "yue"].includes(value));
    case "sensevoice":
      return SOURCE_LANGUAGE_OPTIONS.filter(({ value }) => ["auto", "zh", "en", "ja", "ko", "yue"].includes(value));
    default:
      return SOURCE_LANGUAGE_OPTIONS;
  }
}

type Translate = (key: TranslationKey) => string;

/** 听写引擎，顺序就是菜单里的顺序。产品名各语言一样，带说明的走翻译。 */
const ENGINE_NAMES: Record<string, string | { key: TranslationKey }> = {
  "whisper-cpp": "Whisper",
  "parakeet-v3": { key: "engine.parakeetV3" },
  "parakeet-mlx": { key: "engine.parakeetV2" },
  sensevoice: "SenseVoice",
  paraformer: "Paraformer",
  "qwen3-asr": "Qwen3-ASR",
  "firered-asr": "FireRedASR2",
  "cloud-asr": { key: "engine.cloud" },
  "custom-command": { key: "engine.command" },
};

export const ASR_ENGINES = Object.keys(ENGINE_NAMES);

export function engineLabel(id: string, t: Translate): string {
  const name = ENGINE_NAMES[id] ?? id;
  return typeof name === "string" ? name : t(name.key);
}

function plainSummary(raw: string, maxLen: number): string {
  const plain = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/[*_~>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > maxLen ? `${plain.slice(0, maxLen)}…` : plain;
}

/** 发布说明里中英文各有一大段：只取界面语言那段开头的介绍，认不出就从头截。 */
export function releaseSummary(notes: string, locale: string, maxLen: number): string {
  const heading = locale === "zh" ? "中文" : "English";
  const section = notes.split(/^##[ \t]+/m).find((part) => part.startsWith(heading));
  const intro = section?.split(/\r?\n/).slice(1).find((line) => line.trim());
  return plainSummary(intro ?? notes, maxLen);
}

/** 和访达一样按 1000 进位 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1000 && idx < units.length - 1) {
    value /= 1000;
    idx += 1;
  }
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

const DATE_LOCALES = { zh: "zh-CN", en: "en-US", ja: "ja-JP" } as const;

/** 今天只显示时间，其他日期显示月日和时间。 */
export function formatWhen(iso: string, locale: keyof typeof DATE_LOCALES): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const today = date.toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat(DATE_LOCALES[locale], {
    ...(today ? {} : { month: "short", day: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

/** 本地日期，写成 2026-12-23，用来按天分日志、给导出的文件起名 */
export function dayKey(date = new Date()): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}
