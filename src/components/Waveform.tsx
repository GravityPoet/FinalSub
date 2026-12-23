import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { Pause, Play } from "lucide-react";
import { voiceWaveform } from "../lib/tauri";

/** 后端每秒给 20 个点 */
export const WAVE_STEP_MS = 50;
const NOTHING: number[] = [];

export const clockText = (ms: number) => {
  const total = Math.floor(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
};

/** 读一段声音的起伏；同一个文件重新生成过时换 version 就会重读。读不到就画成平的。 */
export function useWaveform(path: string, version: number | string = ""): number[] {
  const key = path && `${path}|${version}`;
  const [loaded, setLoaded] = useState({ key: "", levels: NOTHING });
  useEffect(() => {
    if (!path) return;
    let current = true;
    voiceWaveform(path)
      .then((levels) => { if (current) setLoaded({ key, levels }); })
      .catch((reason) => console.error("Failed to read waveform", reason));
    return () => { current = false; };
  }, [key, path]);
  return key && loaded.key === key ? loaded.levels : NOTHING;
}

/** 每根竖条取它那一小段里最响的点 */
function barLevels(levels: number[], fromMs: number, toMs: number, count: number): number[] {
  const step = (toMs - fromMs) / WAVE_STEP_MS / count;
  return Array.from({ length: count }, (_, index) => {
    const start = Math.floor(fromMs / WAVE_STEP_MS + index * step);
    const end = Math.max(start + 1, Math.floor(fromMs / WAVE_STEP_MS + (index + 1) * step));
    let top = 0;
    for (let at = start; at < Math.min(end, levels.length); at += 1) top = Math.max(top, levels[at]);
    return top;
  });
}

const Bars = memo(function Bars({ values, lit }: { values: number[]; lit?: boolean }) {
  return (
    <div className={lit ? "wave-bars wave-lit" : "wave-bars"} aria-hidden="true">
      {values.map((value, index) => <i key={index} style={{ height: `${value / 2.55}%` }} />)}
    </div>
  );
});

interface WaveformProps {
  levels: number[];
  /** 画出来的时间范围 */
  fromMs?: number;
  toMs: number;
  /** 画多少根 */
  count?: number;
  /** 亮起来的时间范围；播放时由外面直接改 --to，不走渲染 */
  lit?: [number, number];
  /** 正在录音，每帧都在变，不做高度过渡 */
  live?: boolean;
  className?: string;
  ref?: Ref<HTMLDivElement>;
  children?: ReactNode;
}

export function Waveform({ levels, fromMs = 0, toMs, count = 120, lit, live, className = "", ref, children }: WaveformProps) {
  const values = useMemo(() => barLevels(levels, fromMs, toMs, count), [count, fromMs, levels, toMs]);
  const share = (ms: number) => `${toMs > fromMs ? ((ms - fromMs) / (toMs - fromMs)) * 100 : 0}%`;
  const range = lit && ({ "--from": share(lit[0]), "--to": share(lit[1]) } as CSSProperties);
  return (
    <div ref={ref} className={`wave ${className}`} data-stage="dub" data-live={live || undefined} style={range}>
      <Bars values={values} />
      <Bars values={values} lit />
      {children}
    </div>
  );
}

/** 播放时每一帧告诉外面放到了哪里；同一时间只出一个声音。 */
export function useClip(src: string, onFrame: (ms: number) => void) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const frame = useRef(onFrame);
  frame.current = onFrame;
  // 换了一段声音，旧的那段不会再发“停了”的通知
  useEffect(() => setPlaying(false), [src]);

  useEffect(() => {
    if (!playing) return;
    let request = 0;
    const follow = () => {
      if (audio.current) frame.current(audio.current.currentTime * 1000);
      request = requestAnimationFrame(follow);
    };
    request = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(request);
  }, [playing]);

  const play = () => {
    const element = audio.current;
    if (!element || !src) return;
    document.querySelectorAll<HTMLMediaElement>("audio, video").forEach((other) => { if (other !== element) other.pause(); });
    void element.play().catch(() => setPlaying(false));
  };

  return {
    playing,
    play,
    toggle: () => { if (playing) audio.current?.pause(); else play(); },
    seek: (ms: number) => { if (audio.current) audio.current.currentTime = ms / 1000; frame.current(ms); },
    element: src ? (
      <audio
        ref={audio}
        src={src}
        preload="auto"
        className="hidden"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); frame.current(0); }}
      />
    ) : null,
  };
}

export function PlayButton({ playing, disabled, onClick, label, pauseLabel, busy }: {
  playing: boolean;
  disabled?: boolean;
  onClick: () => void;
  label: string;
  pauseLabel: string;
  busy?: ReactNode;
}) {
  const text = playing ? pauseLabel : label;
  return (
    <button type="button" className="sound-play" data-stage="dub" disabled={disabled} onClick={onClick} aria-label={text} title={text}>
      {busy ?? (playing ? <Pause size={17} fill="currentColor" strokeWidth={0} /> : <Play size={17} fill="currentColor" strokeWidth={0} className="translate-x-px" />)}
    </button>
  );
}

/** 放一小段录音：波形跟着亮，点哪里从哪里放。 */
export function SoundStrip({ path, src, version, durationMs, label, pauseLabel, autoPlay }: {
  /** 磁盘上的文件，用来读波形 */
  path: string;
  /** 能播放的地址；浏览器预览里没有，按钮就不能点 */
  src: string;
  version?: number | string;
  durationMs: number;
  label: string;
  pauseLabel: string;
  autoPlay?: boolean;
}) {
  const levels = useWaveform(path, version);
  const wave = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const clip = useClip(src && `${src}?v=${version ?? ""}`, (ms) => {
    wave.current?.style.setProperty("--to", `${Math.min(100, (ms / durationMs) * 100)}%`);
    // 文字和滑块一秒变几次就够，波形才需要逐帧
    setAt(Math.round(ms / 200) * 200);
  });

  const start = useRef(clip.play);
  start.current = clip.play;
  useEffect(() => { if (autoPlay) start.current(); }, [autoPlay, src, version]);

  return (
    <div className="sound">
      {clip.element}
      <PlayButton playing={clip.playing} disabled={!src} onClick={clip.toggle} label={label} pauseLabel={pauseLabel} />
      <Waveform ref={wave} levels={levels} toMs={durationMs} className="flex-1">
        <input
          type="range"
          className="wave-seek"
          min={0}
          max={durationMs}
          step={100}
          value={Math.min(at, durationMs)}
          disabled={!src}
          aria-label={label}
          aria-valuetext={clockText(at)}
          onChange={(event) => clip.seek(Number(event.target.value))}
        />
      </Waveform>
      <span className="w-9 flex-none text-right text-[12.5px] tabular-nums text-text-tertiary">{clockText(clip.playing || at > 0 ? at : durationMs)}</span>
    </div>
  );
}
