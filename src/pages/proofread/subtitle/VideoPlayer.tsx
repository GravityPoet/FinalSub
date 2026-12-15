import React from 'react';
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useI18n } from '../../../lib/i18n';
import { fileAssetUrl } from '../../../lib/tauri';

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

interface VideoPlayerProps {
  videoPath: string;
  playerRef: React.RefObject<HTMLVideoElement | null>;
  isPlaying: boolean;
  playbackRate: number;
  subtitleTracks?: Array<{
    kind: string;
    src: string;
    srcLang: string;
    default?: boolean;
    label: string;
  }>;
  togglePlay: () => void;
  handlePlaybackState: (event: React.SyntheticEvent<HTMLVideoElement>) => void;
  goToNextSubtitle: () => void;
  goToPreviousSubtitle: () => void;
  seekVideo: (seconds: number) => void;
  handleTimeUpdate: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
  handleLoadedMetadata: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
  handleRateChange: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
  changePlaybackRate: (delta: number) => void;
  setPlaybackRate: (rate: number) => void;
}

const VideoPlayer: React.FC<VideoPlayerProps> = ({
  videoPath,
  playerRef,
  isPlaying,
  playbackRate,
  subtitleTracks,
  togglePlay,
  goToNextSubtitle,
  goToPreviousSubtitle,
  handleTimeUpdate,
  handleLoadedMetadata,
  handleRateChange,
  handlePlaybackState,
  setPlaybackRate,
}) => {
  const { t } = useI18n();
  const videoUrl = videoPath ? fileAssetUrl(videoPath) : '';

  return (
    <div className="relative flex flex-shrink-0 flex-col overflow-hidden rounded-[var(--radius-md)] border border-border-default bg-app-bg shadow-none">
      <div className="relative flex aspect-video max-h-[38.5vh] items-center justify-center bg-black">
        {videoUrl ? (
          <video
            ref={playerRef}
            onPlay={handlePlaybackState}
            onPause={handlePlaybackState}
            onEnded={handlePlaybackState}
            src={videoUrl}
            className="h-full max-h-[38.5vh] w-full object-contain focus-visible:outline-2 focus-visible:outline-brand"
            controls
            autoPlay={false}
            onTimeUpdate={handleTimeUpdate}
            onLoadedMetadata={handleLoadedMetadata}
            onRateChange={handleRateChange}
          >
            {subtitleTracks?.map((track, idx) => (
              <track
                key={`${idx}-${track.src}`}
                kind="subtitles"
                src={track.src}
                srcLang={track.srcLang}
                label={track.label}
                default={track.default}
              />
            ))}
          </video>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-text-tertiary">
            <span className="text-sm">{t('proofread.player.noVideo')}</span>
          </div>
        )}
      </div>

      {videoUrl && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle bg-surface-raised px-3 py-2 text-xs">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={goToPreviousSubtitle}
              className="rounded-lg p-1.5 text-text-secondary transition hover:bg-surface-overlay hover:text-text-primary"
              title="Previous cue"
              aria-label="Previous cue"
            >
              <SkipBack size={14} />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              className="rounded-lg bg-brand/12 px-2.5 py-1.5 font-semibold text-brand transition hover:bg-brand/20"
              title={isPlaying ? 'Pause' : 'Play'}
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause size={14} /> : <Play size={14} />}
            </button>
            <button
              type="button"
              onClick={goToNextSubtitle}
              className="rounded-lg p-1.5 text-text-secondary transition hover:bg-surface-overlay hover:text-text-primary"
              title="Next cue"
              aria-label="Next cue"
            >
              <SkipForward size={14} />
            </button>
          </div>
          <div className="flex items-center gap-1" role="group" aria-label="Playback speed">
            {PLAYBACK_RATES.map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => setPlaybackRate(rate)}
                className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold transition ${
                  Math.abs(playbackRate - rate) < 0.01
                    ? 'bg-brand text-white'
                    : 'text-text-tertiary hover:bg-surface-overlay hover:text-text-primary'
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default VideoPlayer;
