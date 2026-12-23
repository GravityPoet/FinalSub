import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { fileAssetUrl, type DubbingCue } from "../../lib/tauri";

interface DubAudioOptions {
  cues: DubbingCue[];
  /** 会话每次写盘都会变，用来避开同名音频文件的缓存 */
  revision: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  videoPlaying: boolean;
  /** 放视频时用配音代替原声 */
  dubbed: boolean;
  active: boolean;
}

/** 单句试听，以及放视频时按时间轴接上已经生成的配音；共用一个播放器，不会叠着响。 */
export function useDubAudio({ cues, revision, videoRef, videoPlaying, dubbed, active }: DubAudioOptions) {
  const player = useRef<HTMLAudioElement | null>(null);
  const [soloIndex, setSoloIndex] = useState<number | null>(null);
  const latest = useRef({ cues, revision });
  latest.current = { cues, revision };

  const start = useCallback((cue: DubbingCue, offsetMs: number, rate: number) => {
    const url = cue.wav_path ? fileAssetUrl(cue.wav_path) : "";
    if (!url) return Promise.reject(new Error("no audio"));
    if (!player.current) {
      player.current = new Audio();
      player.current.addEventListener("ended", () => setSoloIndex(null));
    }
    const audio = player.current;
    audio.src = `${url}?v=${encodeURIComponent(latest.current.revision)}`;
    if (offsetMs > 60) audio.currentTime = offsetMs / 1000;
    audio.playbackRate = rate;
    return audio.play();
  }, []);

  const toggleSolo = useCallback((cue: DubbingCue) => {
    if (soloIndex === cue.index) {
      player.current?.pause();
      setSoloIndex(null);
      return;
    }
    videoRef.current?.pause();
    setSoloIndex(cue.index);
    start(cue, 0, 1).catch(() => setSoloIndex((current) => (current === cue.index ? null : current)));
  }, [soloIndex, start, videoRef]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = dubbed;
    if (!dubbed || !videoPlaying) return;
    setSoloIndex(null);
    let sounding = -1;
    let frame = 0;
    const follow = () => {
      const now = video.currentTime * 1000;
      const { cues: lines } = latest.current;
      // 有重叠时取后开口的那一句
      let at = lines.length - 1;
      while (at >= 0 && !(lines[at].wav_path && now >= lines[at].start_ms && now < lines[at].start_ms + (lines[at].synthesized_ms ?? lines[at].slot_ms))) at -= 1;
      if (at >= 0 && at !== sounding) {
        start(lines[at], now - lines[at].start_ms, video.playbackRate).catch(() => undefined);
      }
      if (at >= 0) sounding = at;
      frame = requestAnimationFrame(follow);
    };
    const resync = () => { sounding = -1; player.current?.pause(); };
    frame = requestAnimationFrame(follow);
    video.addEventListener("seeked", resync);
    video.addEventListener("ratechange", resync);
    return () => {
      cancelAnimationFrame(frame);
      video.removeEventListener("seeked", resync);
      video.removeEventListener("ratechange", resync);
      player.current?.pause();
    };
  }, [dubbed, start, videoPlaying, videoRef]);

  // 页面切走后仍挂在后台，别让声音继续放
  useEffect(() => {
    if (active) return;
    videoRef.current?.pause();
    player.current?.pause();
    setSoloIndex(null);
  }, [active, videoRef]);

  useEffect(() => () => {
    player.current?.pause();
    player.current?.removeAttribute("src");
  }, []);

  return { soloIndex, toggleSolo };
}
