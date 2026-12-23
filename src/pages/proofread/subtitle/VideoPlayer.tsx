import { useState, type CSSProperties, type ReactNode, type RefObject, type SyntheticEvent } from 'react';
import { FileVideo, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { SubtitlePreview } from '../../../components/SubtitlePreview';
import { useI18n } from '../../../lib/i18n';
import { fileAssetUrl } from '../../../lib/tauri';
import { formatTime } from '../useVideoPlayer';

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

interface VideoPlayerProps {
  videoPath: string;
  playerRef: RefObject<HTMLVideoElement | null>;
  /** 当前时间点的字幕，直接来自编辑中的内容，改一个字画面上就跟着变 */
  lines: string[];
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  playbackRate: number;
  togglePlay: () => void;
  handlePlaybackState: (event: SyntheticEvent<HTMLVideoElement>) => void;
  goToNextSubtitle: () => void;
  goToPreviousSubtitle: () => void;
  handleTimeUpdate: (event: SyntheticEvent<HTMLVideoElement>) => void;
  handleLoadedMetadata: (event: SyntheticEvent<HTMLVideoElement>) => void;
  handleRateChange: (event: SyntheticEvent<HTMLVideoElement>) => void;
  setPlaybackRate: (rate: number) => void;
  /** 放在播放按钮和倍速之间，例如切换原声和配音 */
  extra?: ReactNode;
}

export default function VideoPlayer({
  videoPath, playerRef, lines, currentTime, duration, isPlaying, playbackRate, togglePlay, handlePlaybackState,
  goToNextSubtitle, goToPreviousSubtitle, handleTimeUpdate, handleLoadedMetadata, handleRateChange, setPlaybackRate, extra,
}: VideoPlayerProps) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const [ratio, setRatio] = useState(16 / 9);
  const videoUrl = fileAssetUrl(videoPath);
  const playable = Boolean(videoUrl) && !failed;

  return (
    <div className="flex-none border-b border-border-subtle p-3">
      <div className="monitor aspect-video">
        <div className="monitor-frame" style={{ '--frame-ratio': ratio } as CSSProperties}>
          {videoUrl && (
            <video
              ref={playerRef}
              src={videoUrl}
              playsInline
              onPlay={handlePlaybackState}
              onPause={handlePlaybackState}
              onEnded={handlePlaybackState}
              onTimeUpdate={handleTimeUpdate}
              onRateChange={handleRateChange}
              onError={() => setFailed(true)}
              onLoadedMetadata={(event) => {
                const { videoWidth, videoHeight } = event.currentTarget;
                if (videoWidth > 0 && videoHeight > 0) setRatio(videoWidth / videoHeight);
                setFailed(false);
                handleLoadedMetadata(event);
              }}
              onClick={togglePlay}
            />
          )}
          {playable ? <SubtitlePreview lines={lines} picture /> : (
            <div className="absolute inset-0 grid place-items-center px-6 text-center text-text-secondary">
              <div>
                <FileVideo size={26} strokeWidth={1.5} className="mx-auto" aria-hidden="true" />
                <p className="mt-2 text-[13px]">{t('player.unsupported')}</p>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="mt-2 flex items-center gap-2.5">
        <input
          type="range"
          min={0}
          max={duration || 0}
          step={0.1}
          value={currentTime}
          disabled={!playable}
          aria-label={t('player.seek')}
          onChange={(event) => { if (playerRef.current) playerRef.current.currentTime = Number(event.target.value); }}
          className="scrubber min-w-0 flex-1"
          style={{ '--fill': `${duration > 0 ? (currentTime / duration) * 100 : 0}%` } as CSSProperties}
        />
        <span className="flex-none text-xs tabular-nums text-text-secondary">{formatTime(currentTime)} / {formatTime(duration)}</span>
      </div>
      <div className="mt-0.5 flex items-center gap-0.5">
        <button type="button" onClick={goToPreviousSubtitle} className="toolbar-icon-btn -ml-1" title={t('player.previousCue')} aria-label={t('player.previousCue')}>
          <SkipBack size={15} />
        </button>
        <button type="button" onClick={togglePlay} disabled={!playable} className="toolbar-icon-btn disabled:opacity-40" title={t(isPlaying ? 'player.pause' : 'player.play')} aria-label={t(isPlaying ? 'player.pause' : 'player.play')}>
          {isPlaying ? <Pause size={16} className="fill-current" /> : <Play size={16} className="fill-current" />}
        </button>
        <button type="button" onClick={goToNextSubtitle} className="toolbar-icon-btn" title={t('player.nextCue')} aria-label={t('player.nextCue')}>
          <SkipForward size={15} />
        </button>
        <div className="ml-auto">{extra}</div>
        <select
          value={PLAYBACK_RATES.find((rate) => Math.abs(rate - playbackRate) < 0.01) ?? 1}
          onChange={(event) => setPlaybackRate(Number(event.target.value))}
          disabled={!playable}
          aria-label={t('player.speed')}
          title={t('player.speed')}
          className="surface-control h-7 rounded-[var(--radius-sm)] pl-2 text-xs disabled:opacity-40"
        >
          {PLAYBACK_RATES.map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
        </select>
      </div>
    </div>
  );
}
