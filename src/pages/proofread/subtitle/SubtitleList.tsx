import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronUp,
  ChevronDown,
  AlertTriangle,
  Sparkles,
  Scissors,
  Clock,
  Check,
  X,
} from 'lucide-react';
import { Subtitle } from '../useStandaloneSubtitles';
import { useI18n } from '../../../lib/i18n';
import { msToTime, timeToMs } from '../../../lib/subtitleTime';

const INITIAL_VISIBLE_WINDOW = 200;
const WINDOW_STEP = 200;

interface SubtitleListProps {
  mergedSubtitles: Subtitle[];
  currentSubtitleIndex: number;
  isPlaying: boolean;
  playbackTime: number;
  shouldShowTranslation: boolean;
  handleSubtitleClick: (index: number) => void;
  handleSubtitleChange: (
    index: number,
    field: 'sourceContent' | 'targetContent',
    value: string,
  ) => void;
  isTranslationFailed: (subtitle: Subtitle) => boolean;
  getFailedTranslationIndices: () => number[];
  goToNextFailedTranslation: () => void;
  goToPreviousFailedTranslation: () => void;
  onCursorPositionChange?: (position: number) => void;
  onAiOptimizeClick?: (index: number) => void;
  onSplitClick?: (index: number) => void;
  onTimestampChange?: (
    index: number,
    startMs: number,
    endMs: number,
    formattedRange: string,
  ) => void;
}

const SubtitleList: React.FC<SubtitleListProps> = ({
  mergedSubtitles,
  currentSubtitleIndex,
  isPlaying,
  playbackTime,
  shouldShowTranslation,
  handleSubtitleClick,
  handleSubtitleChange,
  isTranslationFailed,
  getFailedTranslationIndices,
  goToNextFailedTranslation,
  goToPreviousFailedTranslation,
  onCursorPositionChange,
  onAiOptimizeClick,
  onSplitClick,
  onTimestampChange,
}) => {
  const { t } = useI18n();
  const failedIndices = getFailedTranslationIndices();
  const hasFailedTranslations = failedIndices.length > 0;
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const skipNextAutoScrollRef = useRef(false);

  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_WINDOW);
  const [editingTimeIndex, setEditingTimeIndex] = useState<number | null>(null);
  const [editStartInput, setEditStartInput] = useState('');
  const [editEndInput, setEditEndInput] = useState('');
  const [timeError, setTimeError] = useState('');

  // Ensure the active cue is always inside the rendered window.
  useEffect(() => {
    if (currentSubtitleIndex >= visibleLimit - 20) {
      setVisibleLimit((prev) =>
        Math.min(
          mergedSubtitles.length,
          Math.max(prev, currentSubtitleIndex + WINDOW_STEP),
        ),
      );
    }
  }, [currentSubtitleIndex, mergedSubtitles.length, visibleLimit]);

  const visibleSubtitles = useMemo(
    () => mergedSubtitles.slice(0, Math.min(mergedSubtitles.length, visibleLimit)),
    [mergedSubtitles, visibleLimit],
  );

  const handleSelectionChange = (
    e: React.SyntheticEvent<HTMLTextAreaElement>,
  ) => {
    const target = e.target as HTMLTextAreaElement;
    if (onCursorPositionChange) {
      onCursorPositionChange(target.selectionStart || 0);
    }
  };

  useEffect(() => {
    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }
    if (currentSubtitleIndex >= 0 && scrollContainerRef.current) {
      const element = scrollContainerRef.current.querySelector(
        `#subtitle-${currentSubtitleIndex}`,
      );
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }, [currentSubtitleIndex]);

  const onSubtitleClick = (index: number) => {
    skipNextAutoScrollRef.current = true;
    handleSubtitleClick(index);
  };

  const openTimestampEditor = (index: number, subtitle: Subtitle) => {
    const parts = subtitle.startEndTime.split(' --> ');
    setEditStartInput(parts[0]?.trim() || msToTime(Math.round((subtitle.startTimeInSeconds || 0) * 1000)));
    setEditEndInput(parts[1]?.trim() || msToTime(Math.round((subtitle.endTimeInSeconds || 0) * 1000)));
    setTimeError('');
    setEditingTimeIndex(index);
  };

  const commitTimestampEdit = (index: number) => {
    if (!onTimestampChange) {
      setEditingTimeIndex(null);
      return;
    }
    const startMs = timeToMs(editStartInput);
    const endMs = timeToMs(editEndInput);
    if (endMs <= startMs) {
      setTimeError(t('proofread.toolbar.invalidMergeRange'));
      return;
    }
    const formatted = `${msToTime(startMs)} --> ${msToTime(endMs)}`;
    onTimestampChange(index, startMs, endMs, formatted);
    setEditingTimeIndex(null);
    setTimeError('');
  };

  return (
    <div className="subtitle-list-panel h-full flex flex-col bg-surface border border-border-default rounded-[var(--radius-md)] overflow-hidden shadow-none">
      {shouldShowTranslation && (
        <div className="flex items-center justify-between px-4 py-2.5 bg-surface-raised border-b border-border-default flex-shrink-0">
          <div className="flex items-center gap-2 text-xs text-text-secondary">
            <AlertTriangle className="h-4 w-4 text-warning flex-shrink-0" />
            <span>
              {t('proofread.list.failedCount')}
              <strong className="text-warning">{failedIndices.length}</strong> / {mergedSubtitles.length}
            </span>
          </div>
          {hasFailedTranslations && (
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={goToPreviousFailedTranslation}
                className="p-1 hover:bg-surface-overlay rounded text-text-secondary hover:text-text-primary border border-border-subtle transition-colors"
                title={t('proofread.list.prevFailed')}
                aria-label={t('proofread.list.prevFailed')}
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={goToNextFailedTranslation}
                className="p-1 hover:bg-surface-overlay rounded text-text-secondary hover:text-text-primary border border-border-subtle transition-colors"
                title={t('proofread.list.nextFailed')}
                aria-label={t('proofread.list.nextFailed')}
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5" ref={scrollContainerRef}>
        {visibleSubtitles.map((subtitle, index) => {
          const isFailed = isTranslationFailed(subtitle);
          const isCurrent = currentSubtitleIndex === index;
          const isEditingTime = editingTimeIndex === index;

          return (
            <div
              key={`${subtitle.id}-${index}`}
              id={`subtitle-${index}`}
              className={`p-3 rounded-lg border transition-all cursor-pointer group flex flex-col space-y-2 ${
                isCurrent
                  ? 'bg-surface-overlay border-brand/60 shadow-md'
                  : isFailed
                    ? 'bg-danger/10 hover:bg-danger/15 border-danger/40'
                    : 'bg-surface-raised hover:bg-surface-overlay border-border-subtle'
              }`}
              onClick={() => onSubtitleClick(index)}
            >
              <div className="flex flex-wrap justify-between items-center gap-2 text-[10px] text-text-secondary">
                <div className="flex flex-wrap items-center gap-1.5 font-medium">
                  {isFailed && <AlertTriangle className="h-3.5 w-3.5 text-danger" />}
                  {isEditingTime ? (
                    <div
                      className="flex flex-wrap items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="font-mono text-text-tertiary">#{subtitle.id}</span>
                      <input
                        type="text"
                        value={editStartInput}
                        onChange={(e) => setEditStartInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitTimestampEdit(index);
                          if (e.key === 'Escape') setEditingTimeIndex(null);
                        }}
                        aria-label="Start time"
                        className="w-28 rounded border border-border-default bg-app-bg px-1.5 py-0.5 font-mono text-[11px] text-text-primary focus:border-brand focus:outline-none"
                      />
                      <span className="font-mono text-text-tertiary">→</span>
                      <input
                        type="text"
                        value={editEndInput}
                        onChange={(e) => setEditEndInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitTimestampEdit(index);
                          if (e.key === 'Escape') setEditingTimeIndex(null);
                        }}
                        aria-label="End time"
                        className="w-28 rounded border border-border-default bg-app-bg px-1.5 py-0.5 font-mono text-[11px] text-text-primary focus:border-brand focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => commitTimestampEdit(index)}
                        className="rounded p-1 text-success hover:bg-success/10"
                        title={t('common.save')}
                        aria-label={t('common.save')}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingTimeIndex(null)}
                        className="rounded p-1 text-text-tertiary hover:bg-surface-overlay"
                        title={t('common.cancel')}
                        aria-label={t('common.cancel')}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                      {timeError && <span className="text-[10px] text-danger">{timeError}</span>}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        if (!onTimestampChange) return;
                        e.stopPropagation();
                        openTimestampEditor(index, subtitle);
                      }}
                      className="inline-flex items-center gap-1 rounded px-1 py-0.5 font-mono transition hover:bg-surface-overlay hover:text-text-primary"
                      title={onTimestampChange ? t('proofread.toolbar.timelineShift') : undefined}
                    >
                      <span>#{subtitle.id} · {subtitle.startEndTime}</span>
                      {onTimestampChange && <Clock className="h-3 w-3 opacity-60" />}
                    </button>
                  )}
                  {isCurrent && (
                    <span className="ml-1 rounded border border-border-default bg-brand-subtle px-1.5 py-0.5 text-[9px] text-brand-text">
                      {t(
                        isPlaying &&
                          playbackTime >= (subtitle.startTimeInSeconds ?? 0) &&
                          playbackTime < (subtitle.endTimeInSeconds ?? 0)
                          ? 'proofread.list.playing'
                          : 'proofread.list.current',
                      )}
                    </span>
                  )}
                  {isFailed && (
                    <span className="ml-1 rounded border border-danger/30 bg-danger/15 px-1.5 py-0.5 text-[9px] text-danger">
                      {t('proofread.list.emptyTranslation')}
                    </span>
                  )}
                </div>

                {/* 单条字幕操作按钮：当前条/键盘聚焦/悬停时始终可操作 */}
                <div
                  className={`flex items-center gap-1 transition-opacity ${
                    isCurrent
                      ? 'opacity-100'
                      : 'opacity-45 group-hover:opacity-100 group-focus-within:opacity-100'
                  }`}
                >
                  {shouldShowTranslation && onAiOptimizeClick && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAiOptimizeClick(index);
                      }}
                      className="p-1 hover:bg-surface-overlay rounded transition-colors text-text-secondary hover:text-text-primary"
                      title={t('proofread.list.aiOptimize')}
                      aria-label={t('proofread.list.aiOptimize')}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {onSplitClick && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSplitClick(index);
                      }}
                      className="p-1 hover:bg-surface-overlay rounded transition-colors text-text-secondary hover:text-text-primary"
                      title={t('proofread.list.splitSubtitle')}
                      aria-label={t('proofread.list.splitSubtitle')}
                    >
                      <Scissors className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <textarea
                className="w-full bg-app-bg border border-border-default rounded-lg p-2 text-xs text-text-primary focus:outline-none focus:border-brand min-h-[32px] resize-none"
                value={subtitle.sourceContent || ''}
                onChange={(e) => handleSubtitleChange(index, 'sourceContent', e.target.value)}
                onClick={handleSelectionChange}
                onKeyUp={handleSelectionChange}
                placeholder={t('proofread.list.sourcePlaceholder')}
                rows={Math.max(1, (subtitle.sourceContent || '').split('\n').length)}
              />

              {shouldShowTranslation && (
                <textarea
                  className={`w-full bg-app-bg border rounded-lg p-2 text-xs text-text-primary focus:outline-none focus:border-brand min-h-[32px] resize-none ${
                    isFailed ? 'border-danger/40 focus:border-danger' : 'border-border-default'
                  }`}
                  value={subtitle.targetContent || ''}
                  onChange={(e) => handleSubtitleChange(index, 'targetContent', e.target.value)}
                  placeholder={isFailed ? t('proofread.list.failedPlaceholder') : t('proofread.list.targetPlaceholder')}
                  rows={Math.max(1, (subtitle.targetContent || '').split('\n').length)}
                />
              )}
            </div>
          );
        })}

        {visibleLimit < mergedSubtitles.length && (
          <div className="flex flex-wrap items-center justify-center gap-2 py-3">
            <button
              type="button"
              onClick={() => setVisibleLimit((prev) => Math.min(mergedSubtitles.length, prev + WINDOW_STEP))}
              className="rounded-xl border border-border-default bg-surface-raised px-4 py-2 text-xs font-semibold text-text-primary transition hover:bg-surface-overlay"
            >
              +{Math.min(WINDOW_STEP, mergedSubtitles.length - visibleLimit)} ({visibleLimit} / {mergedSubtitles.length})
            </button>
            <button
              type="button"
              onClick={() => setVisibleLimit(mergedSubtitles.length)}
              className="rounded-xl border border-border-subtle px-3 py-2 text-xs font-medium text-text-secondary transition hover:bg-surface-overlay hover:text-text-primary"
            >
              {mergedSubtitles.length}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default SubtitleList;
