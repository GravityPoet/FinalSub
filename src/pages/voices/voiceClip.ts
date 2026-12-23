import type { TranslationKey, useI18n } from "../../lib/i18n";
import type { VoiceCloneEngine, VoiceQualityIssue, VoiceQualityReport, VoiceSubtitleCue } from "../../lib/tauri";
import { WAVE_STEP_MS } from "../../components/Waveform";

export interface ClipLimits { min: number; ideal: number; max: number }
export interface Clip { start: number; length: number }

export const CLIP_LIMITS: Record<VoiceCloneEngine, ClipLimits> = {
  zipvoice: { min: 3000, ideal: 8000, max: 10000 },
  elevenlabs: { min: 5000, ideal: 60000, max: 180000 },
  // 后端按“说话的部分”不足 14 秒提示偏短，默认选得比它长一些，免得一上来就报提醒
  volcengine: { min: 5000, ideal: 18000, max: 30000 },
};

export const VOICE_MEDIA = ["wav", "mp3", "m4a", "aac", "flac", "ogg", "opus", "mp4", "mov", "mkv", "webm", "avi", "m4v", "ts"];

export function fitClip(start: number, length: number, total: number, { min, max }: ClipLimits): Clip {
  const kept = Math.min(Math.max(length, min), max, total);
  return { start: Math.max(0, Math.min(start, total - kept)), length: kept };
}

/** 从第一句话选起，录音头尾的空白自动去掉；整段装得下就整段都用。 */
export function spokenClip(levels: number[], total: number, limits: ClipLimits): Clip {
  const LOUD = 48;
  const first = levels.findIndex((level) => level > LOUD);
  if (first < 0) return fitClip(0, limits.ideal, total, limits);
  let last = levels.length - 1;
  while (levels[last] <= LOUD) last -= 1;
  const start = Math.max(0, first * WAVE_STEP_MS - 150);
  const spoken = Math.min(total, (last + 1) * WAVE_STEP_MS + 150) - start;
  return fitClip(start, spoken <= limits.max ? spoken : limits.ideal, total, limits);
}

/** 点一句台词：后面紧挨着的也收进来，直到够推荐长度；中间停了两秒以上就断开。 */
export function clipFromCue(cues: VoiceSubtitleCue[], index: number, total: number, limits: ClipLimits): (Clip & { text: string }) | null {
  const first = cues[index];
  if (!first) return null;
  const start = Math.max(0, first.start_ms - 150);
  let end = first.end_ms;
  let spoken = Math.max(0, first.end_ms - first.start_ms);
  const text = [first.text];
  for (const next of cues.slice(index + 1)) {
    if (spoken >= limits.ideal || next.start_ms - end > 2_000 || next.end_ms + 150 - start > limits.max) break;
    end = next.end_ms;
    spoken += Math.max(0, next.end_ms - next.start_ms);
    text.push(next.text);
  }
  return { ...fitClip(start, end + 150 - start, total, limits), text: joinLines(text) };
}

/** 中文、日文的句子之间不需要空格 */
const joinLines = (lines: string[]) => lines
  .map((line) => line.trim())
  .filter(Boolean)
  .reduce((all, line) => all + (!all || /[\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef]$/.test(all) ? "" : " ") + line, "");

export const QUALITY: Record<VoiceQualityReport["verdict"], { label: TranslationKey; tone: "success" | "warning" | "danger" }> = {
  good: { label: "voices.qualityGood", tone: "success" },
  fair: { label: "voices.qualityFair", tone: "warning" },
  poor: { label: "voices.qualityPoor", tone: "danger" },
};

const SHORT: Record<VoiceCloneEngine, TranslationKey> = {
  zipvoice: "voices.issueShort",
  elevenlabs: "voices.cloudIssueShort",
  volcengine: "voices.volcIssueShort",
};

export function issueText({ code, value }: VoiceQualityIssue, engine: VoiceCloneEngine, t: ReturnType<typeof useI18n>["t"]): string {
  const amount = value ?? 0;
  const seconds = (amount / 1000).toFixed(1);
  switch (code) {
    case "no-speech": return t("voices.issueNoSpeech");
    case "too-short": return t("voices.issueTooShort", { seconds, min: CLIP_LIMITS[engine].min / 1000 });
    case "short-for-engine": return t(SHORT[engine], { seconds });
    case "low-snr": return t("voices.issueLowSnr");
    case "clipping": return t("voices.issueClipping");
    case "low-volume": return t("voices.issueLowVolume");
    case "low-speech-ratio": return t("voices.issueSpeechRatio", { value: Math.round(amount * 100) });
    case "long-silence": return t("voices.issueLongSilence", { seconds });
  }
}
