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

export const ASR_ENGINE_LABELS: Record<string, string> = {
  "whisper-cpp": "Whisper.cpp",
  "parakeet-v3": "Parakeet TDT V3 (25 Languages · Native)",
  "parakeet-mlx": "Parakeet TDT V2 (MLX / Native)",
  sensevoice: "SenseVoice",
  paraformer: "Paraformer",
  "qwen3-asr": "Qwen3-ASR",
  "firered-asr": "FireRedASR2",
  "cloud-asr": "Cloud ASR",
  "custom-command": "Custom Command",
};

export function formatEngineLabel(engineId: string, customLabel?: string): string {
  if (engineId === "custom-command" && customLabel) return customLabel;
  return ASR_ENGINE_LABELS[engineId] ?? engineId;
}

export function stripMarkdownSummary(raw: string, maxLen = 120): string {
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

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}
