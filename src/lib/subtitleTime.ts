const MIN_CUE_DURATION_MS = 100;
const MAX_SUBTITLE_MS = 359_999_999; // 99:59:59,999

export function timeToMs(timeStr: string): number {
  const trimmed = timeStr.trim();
  const match = trimmed.match(/^(\d+):(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/);
  if (match) {
    const hours = Number.parseInt(match[1], 10);
    const minutes = Number.parseInt(match[2], 10);
    const seconds = Number.parseInt(match[3], 10);
    const millis = Number.parseInt(match[4].padEnd(3, "0"), 10);
    return Math.max(0, ((hours * 3600 + minutes * 60 + seconds) * 1000) + millis);
  }
  const parts = trimmed.replace(",", ".").split(":");
  if (parts.length !== 3) return 0;
  const hours = Number.parseInt(parts[0], 10);
  const minutes = Number.parseInt(parts[1], 10);
  const seconds = Number.parseFloat(parts[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return 0;
  }
  return Math.max(0, Math.round((hours * 3600 + minutes * 60 + seconds) * 1000));
}

export function msToTime(ms: number): string {
  const clamped = Number.isFinite(ms)
    ? Math.min(MAX_SUBTITLE_MS, Math.max(0, Math.round(ms)))
    : 0;
  const hours = Math.floor(clamped / 3_600_000);
  const minutes = Math.floor((clamped % 3_600_000) / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1_000);
  const millis = clamped % 1_000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

export function timeToSeconds(timeStr: string): number {
  return timeToMs(timeStr) / 1000;
}

export function secondsToTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "00:00:00,000";
  return msToTime(Math.round(seconds * 1000));
}

/**
 * Shift a subtitle cue's [startMs, endMs] by offsetMs while guaranteeing that
 * the resulting cue always retains a positive duration (endMs > startMs),
 * preventing zero-duration cues that backend validation would reject on save.
 */
export function shiftSubtitleRange(
  startMs: number,
  endMs: number,
  offsetMs: number,
): { startMs: number; endMs: number } {
  const originalDuration = Math.max(MIN_CUE_DURATION_MS, Math.round(endMs - startMs));
  const rawStart = Math.round(startMs + offsetMs);
  const rawEnd = Math.round(endMs + offsetMs);
  const nextStart = Math.min(MAX_SUBTITLE_MS - MIN_CUE_DURATION_MS, Math.max(0, rawStart));
  const nextEnd = rawStart < 0
    ? Math.max(nextStart + MIN_CUE_DURATION_MS, Math.min(MAX_SUBTITLE_MS, rawEnd > nextStart ? rawEnd : nextStart + originalDuration))
    : Math.min(MAX_SUBTITLE_MS, Math.max(nextStart + MIN_CUE_DURATION_MS, rawEnd));
  return { startMs: nextStart, endMs: nextEnd };
}

/**
 * Convert 1-based inclusive UI range [start1Based, end1Based] to validated
 * 0-based exclusive slice indices [start, end) for merging subtitles.
 */
export function resolveInclusiveMergeRange(
  start1Based: number,
  end1Based: number,
  total: number,
): { start: number; end: number } | null {
  if (
    !Number.isInteger(start1Based) ||
    !Number.isInteger(end1Based) ||
    !Number.isInteger(total) ||
    total < 2
  ) {
    return null;
  }
  if (start1Based < 1 || end1Based > total || start1Based >= end1Based) {
    return null;
  }
  return { start: start1Based - 1, end: end1Based };
}

/**
 * Parse ASS &HAABBGGRR (or &HBBGGRR) color string into CSS #RRGGBB and opacity (0-100).
 * In ASS, AA=00 is fully opaque (100%) and AA=FF is fully transparent (0%).
 */
export function assColorToHexAndOpacity(ass: string): { hex: string; opacity: number } {
  const cleaned = ass.trim().toUpperCase().replace(/^&H/, "").replace(/&$/, "");
  const padded = cleaned.padStart(8, "0").slice(-8);
  if (!/^[0-9A-F]{8}$/.test(padded)) {
    return { hex: "#ffffff", opacity: 100 };
  }
  const aa = Number.parseInt(padded.slice(0, 2), 16);
  const bb = padded.slice(2, 4);
  const gg = padded.slice(4, 6);
  const rr = padded.slice(6, 8);
  const opacity = Math.round(((255 - aa) / 255) * 100);
  return { hex: `#${rr}${gg}${bb}`.toLowerCase(), opacity };
}

/**
 * Convert CSS #RRGGBB and opacity (0-100) into ASS &HAABBGGRR format.
 */
export function hexAndOpacityToAssColor(hex: string, opacity: number): string {
  const cleaned = hex.trim().replace(/^#/, "").toUpperCase();
  const validHex = /^[0-9A-F]{6}$/.test(cleaned) ? cleaned : "FFFFFF";
  const clampedOpacity = Number.isFinite(opacity) ? Math.min(100, Math.max(0, opacity)) : 100;
  const aa = Math.round(((100 - clampedOpacity) / 100) * 255)
    .toString(16)
    .toUpperCase()
    .padStart(2, "0");
  const rr = validHex.slice(0, 2);
  const gg = validHex.slice(2, 4);
  const bb = validHex.slice(4, 6);
  return `&H${aa}${bb}${gg}${rr}`;
}
