import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AudioLines, Captions, FileVideo, Pause, Play } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { fileAssetUrl, type SubtitleStyle, type VideoMetadata } from "../lib/tauri";
import { SubtitlePreview } from "./SubtitlePreview";

/** 按播放位置给出该显示的字幕行；画面放不出来时 seconds 为 null */
export type SubtitleAt = (seconds: number | null, playing: boolean) => string[];

interface MonitorProps {
  /** 空字符串表示还没选素材，此时显示 children（导入提示）。 */
  path: string;
  name: string;
  kind: "video" | "audio" | "subtitle";
  metadata: VideoMetadata | null;
  active: boolean;
  dragActive: boolean;
  /** 烧进画面时才传，预览按成片口径画 */
  style?: SubtitleStyle;
  /** 固定的示例行，或跟着画面走的真实字幕 */
  lines: string[] | SubtitleAt;
  bilingual?: boolean;
  /** 打开后先停在这一秒；不传就跳过片头黑场 */
  startAt?: number;
  /** 传了就能在画面里上下拖字幕 */
  onMoveSubtitle?: (place: Pick<SubtitleStyle, "alignment" | "margin_v">) => void;
  /** 画面停下来时给出这一帧的缩小图；没画面时给 null */
  onStill?: (still: HTMLCanvasElement | null) => void;
  /** 画面右上角的小控件 */
  corner?: ReactNode;
  children?: ReactNode;
}

/** 把视频当前这一帧缩小留一份。只画不读，本地视频不受跨域限制。 */
function still(video: HTMLVideoElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = Math.round((480 * video.videoHeight) / video.videoWidth);
  canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const rest = String(total % 60).padStart(2, "0");
  return total >= 3600 ? `${Math.floor(total / 3600)}:${minutes}:${rest}` : `${minutes}:${rest}`;
}

export function Monitor({ path, name, kind, metadata, active, dragActive, style, lines, bilingual, startAt, onMoveSubtitle, onStill, corner, children }: MonitorProps) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const touched = useRef(false);
  const [playable, setPlayable] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const url = path && kind === "video" ? fileAssetUrl(path) : "";
  const ratio = metadata && metadata.width > 0 && metadata.height > 0 ? metadata.width / metadata.height : 16 / 9;
  const Icon = kind === "subtitle" ? Captions : kind === "audio" ? AudioLines : FileVideo;
  const live = typeof lines === "function";

  useEffect(() => {
    touched.current = false;
    setPlayable(false);
    setPlaying(false);
    setTime(0);
    setDuration(0);
    onStill?.(null);
  }, [url]);

  // 页面切走后仍挂在后台，别让声音继续放。
  useEffect(() => {
    if (!active) videoRef.current?.pause();
  }, [active]);

  // 字幕往往比画面晚读好；用户还没动过进度条时，把画面挪到第一句字幕上。
  useEffect(() => {
    const video = videoRef.current;
    if (startAt !== undefined && video && duration > 0 && video.paused && !touched.current) {
      video.currentTime = Math.min(startAt, duration);
    }
  }, [startAt, duration]);

  // timeupdate 每秒只有四次，真实字幕要跟着画面逐帧换。
  useEffect(() => {
    if (!live || !playing) return;
    let frame = requestAnimationFrame(function follow() {
      if (videoRef.current) setTime(videoRef.current.currentTime);
      frame = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(frame);
  }, [live, playing]);

  const share = (video: HTMLVideoElement) => { if (video.videoWidth > 0) onStill?.(still(video)); };

  const toggle = () => {
    const video = videoRef.current;
    if (!video) return;
    touched.current = true;
    if (video.paused) void video.play().catch(() => setPlaying(false));
    else video.pause();
  };

  return (
    <div className={`monitor-deck ${dragActive ? "monitor-drop" : ""}`}>
      <div className={`monitor ${path ? "" : "monitor-empty"}`} data-picture={playable || undefined}>
        <div className="monitor-frame" style={{ "--frame-ratio": ratio } as CSSProperties}>
          {url && (
            <video
              ref={videoRef}
              key={url}
              src={url}
              playsInline
              preload="metadata"
              className={playable ? "" : "opacity-0"}
              onLoadedMetadata={(event) => {
                const video = event.currentTarget;
                setDuration(video.duration || 0);
                // 跳过开头的黑场，停在能看清画面的位置
                if (startAt === undefined && video.duration > 2) video.currentTime = Math.min(video.duration * 0.12, 12);
              }}
              onLoadedData={(event) => { setPlayable(event.currentTarget.videoWidth > 0); share(event.currentTarget); }}
              onSeeked={(event) => { if (event.currentTarget.paused) share(event.currentTarget); }}
              onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
              onPlay={() => setPlaying(true)}
              onPause={(event) => { setPlaying(false); share(event.currentTarget); }}
              onError={() => setPlayable(false)}
            />
          )}
          {path && !playable && (
            <div className="absolute inset-0 grid place-items-center px-8 pb-[18%] text-center text-text-secondary">
              <div className="max-w-full">
                <Icon size={34} strokeWidth={1.4} className="mx-auto" aria-hidden="true" />
                <p className="mt-3 truncate text-sm font-medium text-text-primary">{name}</p>
              </div>
            </div>
          )}
          <SubtitlePreview style={style} lines={live ? lines(playable ? time : null, playing) : lines} bilingual={bilingual} live={live} picture={playable} onMove={onMoveSubtitle} />
        </div>
      </div>

      {!path && <div className="monitor-cover">{children}</div>}
      {corner && <div className="monitor-corner">{corner}</div>}

      {playable && (
        <div className="monitor-controls">
          <button
            type="button"
            onClick={toggle}
            aria-label={playing ? t("player.pause") : t("player.play")}
            title={playing ? t("player.pause") : t("player.play")}
            className="toolbar-icon-btn flex-none"
          >
            {playing ? <Pause size={15} className="fill-current" /> : <Play size={15} className="fill-current" />}
          </button>
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.1}
            value={time}
            aria-label={t("player.seek")}
            onChange={(event) => {
              const next = Number(event.target.value);
              touched.current = true;
              setTime(next);
              if (videoRef.current) videoRef.current.currentTime = next;
            }}
            className="scrubber min-w-0 flex-1"
            style={{ "--fill": `${duration > 0 ? (time / duration) * 100 : 0}%` } as CSSProperties}
          />
          <span className="flex-none text-xs tabular-nums">{clock(time)} / {clock(duration)}</span>
        </div>
      )}

      {dragActive && <div className="monitor-veil">{t("home.dropNow")}</div>}
    </div>
  );
}
