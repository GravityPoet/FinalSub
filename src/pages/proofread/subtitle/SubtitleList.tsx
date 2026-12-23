import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import { Check, Combine, Ellipsis, Scissors, Sparkles, Trash2, X } from 'lucide-react';
import type { Subtitle } from '../useStandaloneSubtitles';
import { ActionMenu } from '../../../components/ui/ActionMenu';
import { Button } from '../../../components/ui/Button';
import { useI18n } from '../../../lib/i18n';
import { msToTime, timeToMs } from '../../../lib/subtitleTime';

const WINDOW_STEP = 200;

type CueField = 'sourceContent' | 'targetContent';

interface SubtitleListProps {
  subtitles: Subtitle[];
  currentIndex: number;
  bilingual: boolean;
  isFailed: (subtitle: Subtitle) => boolean;
  /** 有待检查问题的行：序号 → 问题说明 */
  flags: Map<number, string>;
  /** 把光标放进这一行的原文，每次给一个新对象 */
  focusRow: { index: number } | null;
  onSelect: (index: number) => void;
  onChange: (index: number, field: CueField, value: string) => void;
  onCursorChange: (position: number) => void;
  onPolish: (index: number) => void;
  onSplit: (index: number) => void;
  onMergeNext: (index: number) => void;
  onDelete: (index: number) => void;
  onTimeChange: (index: number, startMs: number, endMs: number, formattedRange: string) => void;
}

/** 一小时以内不显示小时位，毫秒保留 */
function shortTime(seconds: number | undefined): string {
  const text = msToTime(Math.round((seconds ?? 0) * 1000)).replace(',', '.');
  return text.startsWith('00:') ? text.slice(3) : text;
}

interface CueRowProps {
  cue: Subtitle;
  index: number;
  isLast: boolean;
  isOnly: boolean;
  current: boolean;
  bilingual: boolean;
  failed: boolean;
  flag: string | undefined;
  handlers: { current: Omit<SubtitleListProps, 'subtitles' | 'currentIndex' | 'bilingual' | 'isFailed' | 'flags' | 'focusRow'> & { move: (index: number, field: CueField) => void } };
}

const CueRow = memo(function CueRow({ cue, index, isLast, isOnly, current, bilingual, failed, flag, handlers }: CueRowProps) {
  const { t } = useI18n();
  const [editingTime, setEditingTime] = useState<{ start: string; end: string } | null>(null);
  const [timeError, setTimeError] = useState(false);

  const openTime = () => {
    setTimeError(false);
    setEditingTime({
      start: msToTime(Math.round((cue.startTimeInSeconds || 0) * 1000)),
      end: msToTime(Math.round((cue.endTimeInSeconds || 0) * 1000)),
    });
  };
  const commitTime = () => {
    if (!editingTime) return;
    const start = timeToMs(editingTime.start);
    const end = timeToMs(editingTime.end);
    if (end <= start) { setTimeError(true); return; }
    handlers.current.onTimeChange(index, start, end, `${msToTime(start)} --> ${msToTime(end)}`);
    setEditingTime(null);
  };

  const field = (name: CueField, placeholder: string, missing: boolean) => {
    const value = cue[name] ?? '';
    const rememberCursor = (event: SyntheticEvent<HTMLTextAreaElement>) => {
      if (name === 'sourceContent') handlers.current.onCursorChange(event.currentTarget.selectionStart || 0);
    };
    return (
      <div className="cue-text" data-value={value} data-missing={missing || undefined}>
        <textarea
          rows={1}
          dir="auto"
          value={value}
          data-cue-field={name}
          placeholder={placeholder}
          aria-label={`${index + 1} ${placeholder}`}
          onChange={(event) => handlers.current.onChange(index, name, event.target.value)}
          onFocus={() => { if (!current) handlers.current.onSelect(index); }}
          onClick={rememberCursor}
          onKeyUp={rememberCursor}
          onKeyDown={(event: KeyboardEvent) => {
            if (event.altKey && !event.metaKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault();
              handlers.current.move(index + (event.key === 'ArrowDown' ? 1 : -1), name);
            }
          }}
        />
      </div>
    );
  };

  return (
    <div
      id={`subtitle-${index}`}
      className="cue-row"
      data-current={current || undefined}
      data-bilingual={bilingual || undefined}
      data-timing={editingTime !== null || undefined}
      onClick={(event) => {
        if (!current && !(event.target as HTMLElement).closest('textarea, input, button')) handlers.current.onSelect(index);
      }}
    >
      <button type="button" className="cue-index" onClick={() => handlers.current.onSelect(index)} title={flag}>
        {(failed || flag) && (
          <span className={`h-1.5 w-1.5 flex-none rounded-full ${failed ? 'bg-danger' : 'bg-[var(--color-attention)]'}`} aria-label={failed ? t('proofread.list.emptyTranslation') : flag} />
        )}
        {index + 1}
      </button>

      {editingTime ? (
        <div className="cue-time-edit flex w-[116px] flex-col gap-1" onKeyDown={(event) => {
          if (event.key === 'Enter') commitTime();
          if (event.key === 'Escape') { event.stopPropagation(); setEditingTime(null); }
        }}>
          {(['start', 'end'] as const).map((side) => (
            <input
              key={side}
              autoFocus={side === 'start'}
              value={editingTime[side]}
              onChange={(event) => setEditingTime({ ...editingTime, [side]: event.target.value })}
              aria-label={t(side === 'start' ? 'proofread.list.startTime' : 'proofread.list.endTime')}
              aria-invalid={timeError}
              className={`surface-control h-7 w-full rounded-[var(--radius-sm)] px-1.5 text-xs tabular-nums ${timeError ? 'border-danger!' : ''}`}
            />
          ))}
          {timeError && <p className="text-xs leading-4 text-danger">{t('proofread.list.timeError')}</p>}
          <div className="flex gap-1">
            <button type="button" onClick={commitTime} className="toolbar-icon-btn h-7 flex-1 bg-surface-overlay" title={t('common.save')} aria-label={t('common.save')}><Check size={14} /></button>
            <button type="button" onClick={() => setEditingTime(null)} className="toolbar-icon-btn h-7 flex-1 bg-surface-overlay" title={t('common.cancel')} aria-label={t('common.cancel')}><X size={14} /></button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={openTime} className="cue-time" title={t('proofread.list.editTime')} aria-label={`${t('proofread.list.editTime')} ${shortTime(cue.startTimeInSeconds)} – ${shortTime(cue.endTimeInSeconds)}`}>
          <span className="block text-text-secondary">{shortTime(cue.startTimeInSeconds)}</span>
          <span className="block">{shortTime(cue.endTimeInSeconds)}</span>
        </button>
      )}

      {field('sourceContent', t('proofread.list.sourcePlaceholder'), false)}
      {bilingual && field('targetContent', t(failed ? 'proofread.list.failedPlaceholder' : 'proofread.list.targetPlaceholder'), failed)}

      <div className="cue-menu">
        <ActionMenu
          label={t('proofread.list.more')}
          variant="ghost"
          className={`h-[30px] w-[30px] px-0! ${current ? '' : 'opacity-55'}`}
          items={[
            ...(bilingual ? [{ label: t('proofread.toolbar.aiOptimize'), icon: <Sparkles size={15} />, action: () => handlers.current.onPolish(index) }] : []),
            { label: t('proofread.list.splitSubtitle'), icon: <Scissors size={15} />, action: () => handlers.current.onSplit(index) },
            { label: t('quality.merge'), icon: <Combine size={15} />, disabled: isLast, action: () => handlers.current.onMergeNext(index) },
            { label: t('proofread.list.deleteSubtitle'), icon: <Trash2 size={15} />, tone: 'danger', separated: true, disabled: isOnly, action: () => handlers.current.onDelete(index) },
          ]}
        >
          <Ellipsis size={16} />
        </ActionMenu>
      </div>
    </div>
  );
});

/** 字幕表：一行一条，原文译文并排，直接点开就能改。 */
export default function SubtitleList({ subtitles, currentIndex, bilingual, isFailed, flags, focusRow, ...actions }: SubtitleListProps) {
  const { t } = useI18n();
  const container = useRef<HTMLDivElement>(null);
  const skipScroll = useRef(false);
  const [limit, setLimit] = useState(WINDOW_STEP);

  const handlers = useRef<CueRowProps['handlers']['current']>(null!);
  handlers.current = {
    ...actions,
    // 点到的行本来就在眼前，不要再滚动一次
    onSelect: (index) => { skipScroll.current = true; actions.onSelect(index); },
    move: (index, field) => {
      if (index < 0 || index >= subtitles.length) return;
      actions.onSelect(index);
      requestAnimationFrame(() => {
        container.current?.querySelector<HTMLTextAreaElement>(`#subtitle-${index} [data-cue-field="${field}"]`)?.focus({ preventScroll: true });
      });
    },
  };

  // 当前行必须在已渲染的范围内
  useEffect(() => {
    if (currentIndex >= limit - 20) {
      setLimit((previous) => Math.min(subtitles.length, Math.max(previous, currentIndex + WINDOW_STEP)));
    }
  }, [currentIndex, limit, subtitles.length]);

  useEffect(() => {
    if (skipScroll.current) { skipScroll.current = false; return; }
    if (currentIndex >= 0) {
      container.current?.querySelector(`#subtitle-${currentIndex}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [currentIndex]);

  // 靠后的行要等上面把它渲染出来，所以随 limit 再试一次
  const focused = useRef(focusRow);
  useEffect(() => {
    if (!focusRow || focused.current === focusRow) return;
    const field = container.current?.querySelector<HTMLTextAreaElement>(`#subtitle-${focusRow.index} [data-cue-field="sourceContent"]`);
    if (!field) return;
    focused.current = focusRow;
    field.focus({ preventScroll: true });
  }, [focusRow, limit, subtitles]);

  const visible = useMemo(() => subtitles.slice(0, limit), [limit, subtitles]);
  const remaining = subtitles.length - limit;

  return (
    <div ref={container} className="editor-cues" data-testid="cue-list">
      {visible.map((cue, index) => (
        <CueRow
          key={`${cue.id}-${index}`}
          cue={cue}
          index={index}
          isLast={index === subtitles.length - 1}
          isOnly={subtitles.length === 1}
          current={currentIndex === index}
          bilingual={bilingual}
          failed={isFailed(cue)}
          flag={flags.get(index)}
          handlers={handlers}
        />
      ))}
      {remaining > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-2 py-4">
          <Button size="sm" onClick={() => setLimit((previous) => previous + WINDOW_STEP)}>
            {t('proofread.list.showMore', { count: Math.min(WINDOW_STEP, remaining), shown: limit, total: subtitles.length })}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setLimit(subtitles.length)}>{t('proofread.list.showAll')}</Button>
        </div>
      )}
    </div>
  );
}
