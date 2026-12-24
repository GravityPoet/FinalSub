import { useCallback, useEffect, useState } from "react";
import type { SubtitleAt } from "../../components/Monitor";
import { getRenderedSubtitle, type RenderedSubtitle, type SubtitleStyle } from "../../lib/tauri";

/**
 * 读出成片真正会画的字幕行。每次回到合成页都重读一遍，刚在校对页改过的字马上能看到；
 * 换了会影响断行和上下顺序的样式，或者画面比例变了，也要重读。
 * `styleFor` 按单语还是双语给出样式，读完文件才知道是哪一种。
 */
export function useRenderedSubtitle(path: string, active: boolean, aspect: number | undefined, styleFor: (bilingual: boolean) => SubtitleStyle) {
  const [subtitle, setSubtitle] = useState<RenderedSubtitle | null>(null);
  const [startAt, setStartAt] = useState<number>();
  const [error, setError] = useState("");
  const style = styleFor(subtitle?.bilingual ?? false);
  const layout = JSON.stringify([
    style.font_name, style.font_size, style.bold, style.letter_spacing, style.opaque_background, style.latin_position, style.latin_scale,
  ]);

  useEffect(() => {
    setSubtitle(null);
    setStartAt(undefined);
    setError("");
  }, [path]);

  useEffect(() => {
    if (!path || !active) return;
    let current = true;
    // 拖字号时一秒会变几十次，手停一下再重排
    const timer = window.setTimeout(() => {
      getRenderedSubtitle(path, style, aspect)
        .then((loaded) => {
          if (!current) return;
          setSubtitle(loaded);
          setError("");
          const first = loaded.cues[0];
          if (first) setStartAt((known) => known ?? (first.start_ms + first.end_ms) / 2000);
        })
        .catch((reason) => { if (current) setError(String(reason)); });
    }, subtitle ? 120 : 0);
    return () => { current = false; window.clearTimeout(timer); };
  }, [path, active, layout, aspect]);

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

  return { subtitle, style, error, linesAt, startAt };
}
