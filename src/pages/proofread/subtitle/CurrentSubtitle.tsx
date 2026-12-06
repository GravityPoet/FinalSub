import React from 'react';
import { formatTime } from '../useVideoPlayer';
import { Subtitle } from '../useStandaloneSubtitles';
import { useI18n } from '../../../lib/i18n';

interface CurrentSubtitleProps {
  currentSubtitleIndex: number;
  currentTime: number;
  duration: number;
  mergedSubtitles: Subtitle[];
  shouldShowTranslation: boolean;
  hasTranslationFile: boolean;
}

const CurrentSubtitle: React.FC<CurrentSubtitleProps> = ({
  currentSubtitleIndex,
  currentTime,
  duration,
  mergedSubtitles,
  shouldShowTranslation,
  hasTranslationFile,
}) => {
  const { t } = useI18n();

  const currentSubtitle =
    currentSubtitleIndex >= 0 && currentSubtitleIndex < mergedSubtitles.length
      ? mergedSubtitles[currentSubtitleIndex]
      : null;

  return (
    <div className="mb-4 rounded-xl border border-border-default bg-surface-raised p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <div className="text-xs font-semibold text-text-secondary">{t('proofread.current.title')}</div>
        <div className="font-mono text-xs font-medium text-text-secondary">
          {formatTime(currentTime)} / {formatTime(duration)}
        </div>
      </div>

      {currentSubtitle ? (
        <div className="space-y-2">
          <div className="font-mono text-xs text-text-tertiary">
            {currentSubtitle.startEndTime}
          </div>
          {currentSubtitle.sourceContent && (
            <div className="rounded-xl border border-brand/20 bg-brand/5 p-2.5 text-sm font-medium text-text-primary">
              {currentSubtitle.sourceContent}
            </div>
          )}
          {shouldShowTranslation &&
            hasTranslationFile &&
            currentSubtitle.targetContent && (
              <div className="rounded-xl border border-success/20 bg-success/5 p-2.5 text-sm font-medium text-text-primary">
                {currentSubtitle.targetContent}
              </div>
            )}
        </div>
      ) : (
        <div className="p-2 text-center text-sm italic text-text-tertiary">
          {t('proofread.current.empty')}
        </div>
      )}
    </div>
  );
};

export default CurrentSubtitle;
