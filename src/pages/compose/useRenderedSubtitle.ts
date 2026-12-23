import { useCallback, useEffect, useState } from "react";
import type { SubtitleAt } from "../../components/Monitor";
import { getRenderedSubtitle, type RenderedSubtitle } from "../../lib/tauri";

/**
 * 读出成片真正会画的字幕行。每次回到合成页都重读一遍，刚在校对页改过的字马上能看到。
 */
export function useRenderedSubtitle(path: string, active: boolean) {
  const [subtitle, setSubtitle] = useState<RenderedSubtitle | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setSubtitle(null);
    setError("");
  }, [path]);

  useEffect(() => {
    if (!path || !active) return;
    let current = true;
    getRenderedSubtitle(path)
      .then((loaded) => { if (current) { setSubtitle(loaded); setError(""); } })
      .catch((reason) => { if (current) setError(String(reason)); });
    return () => { current = false; };
  }, [path, active]);

  const linesAt = useCallback<SubtitleAt>((seconds, playing) => {
    const cues = subtitle?.cues ?? [];
    if (seconds === null) return cues[0]?.lines ?? [];
    const now = seconds * 1000;
    let low = 0;
    let high = cues.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (cues[middle].start_ms <= now) low = middle + 1;
      else high = middle;
    }
    const cue = cues[low - 1];
    if (cue && now < cue.end_ms) return cue.lines;
    // 停在两句之间时借下一句来看样式，播放时如实留空
    return playing ? [] : (cues[low] ?? cue)?.lines ?? [];
  }, [subtitle]);

  const first = subtitle?.cues[0];
  return { subtitle, error, linesAt, startAt: first ? (first.start_ms + first.end_ms) / 2000 : undefined };
}
