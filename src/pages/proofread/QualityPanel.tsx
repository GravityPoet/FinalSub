import { useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, CircleCheck, Download, Play, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Notice';
import { useI18n, type TranslationKey } from '../../lib/i18n';
import {
  MISSED_SPEECH, SPEECH_CHECK_PROGRESS_EVENT, cancelMissedSpeechCheck, checkMissedSpeech, inspectSubtitleQuality,
  repairSubtitleTranslation, saveDialog, writeTextFilePath, type QualityIssue, type QualityReport, type SpeechCheckProgress,
} from '../../lib/tauri';
import { useTauriEvent } from '../../lib/useTauriEvent';
import type { Subtitle } from './useStandaloneSubtitles';
import { formatTime } from './useVideoPlayer';
import { reviewCues } from './workspace';

export interface SubtitleQuality {
  report: QualityReport | null;
  issues: QualityIssue[];
  error: string;
  setError: (message: string) => void;
  ignore: (issues: QualityIssue[]) => void;
  /** 对照原声找漏掉的话。none 是没有视频，或者已经查过 */
  speech: { state: 'none' | 'unchecked' | 'checking'; heardSeconds: number; check: () => void; stop: () => void };
}

const issueKey = (issue: QualityIssue, subtitles: Subtitle[]) => (issue.code === MISSED_SPEECH
  ? `${issue.code}:${issue.start_ms}:${issue.end_ms}`
  : `${issue.code}:${issue.cue_index}:${JSON.stringify(subtitles[issue.cue_index])}`);

/** 停手 0.8 秒后重新检查；结果同时给右侧面板和字幕表里的小标记用。 */
export function useSubtitleQuality(subtitles: Subtitle[], sourceLanguage: string, targetLanguage: string, bilingual: boolean, videoPath: string): SubtitleQuality {
  const { t } = useI18n();
  const [report, setReport] = useState<QualityReport | null>(null);
  const [error, setError] = useState('');
  const [ignored, setIgnored] = useState<Set<string>>(new Set());
  const [checking, setChecking] = useState(false);
  const [heardSeconds, setHeardSeconds] = useState(0);

  // 只认最近一次检查的结果，先发后到的作废
  const round = useRef(0);
  const inspect = useRef<() => Promise<void>>(null!);
  inspect.current = async () => {
    const current = ++round.current;
    try {
      const result = await inspectSubtitleQuality(reviewCues(subtitles, bilingual), sourceLanguage, targetLanguage, videoPath);
      if (round.current === current) { setReport(result); setError(''); }
    } catch (failure) { if (round.current === current) setError(String(failure)); }
  };
  useEffect(() => {
    const timer = setTimeout(() => void inspect.current(), 800);
    return () => { clearTimeout(timer); round.current += 1; };
  }, [subtitles, sourceLanguage, targetLanguage, bilingual, videoPath]);

  const running = useRef(false);
  const stop = () => void cancelMissedSpeechCheck().catch(() => undefined);
  const check = async () => {
    running.current = true;
    setChecking(true);
    setHeardSeconds(0);
    setError('');
    try {
      await checkMissedSpeech(videoPath);
      await inspect.current();
    } catch (failure) {
      const reason = String(failure);
      if (!reason.includes('finalsub:speech-check-cancelled')) setError(reason.includes('finalsub:no-audio') ? t('quality.noAudio') : reason);
    }
    running.current = false;
    setChecking(false);
  };
  useTauriEvent<SpeechCheckProgress>(checking ? SPEECH_CHECK_PROGRESS_EVENT : null, (progress) => {
    if (progress.media_path === videoPath) setHeardSeconds(progress.heard_seconds);
  });
  useEffect(() => () => { if (running.current) stop(); }, []);

  const issues = useMemo(
    () => report?.issues.filter((issue) => issue.cue_index < subtitles.length && !ignored.has(issueKey(issue, subtitles))) ?? [],
    [ignored, report, subtitles],
  );
  const ignore = (dropped: QualityIssue[]) => {
    setIgnored((current) => new Set([...current, ...dropped.map((issue) => issueKey(issue, subtitles))]));
  };

  return {
    report, issues, error, setError, ignore,
    speech: {
      state: checking ? 'checking' : videoPath && report && !report.speech_checked ? 'unchecked' : 'none',
      heardSeconds,
      check: () => void check(),
      stop,
    },
  };
}

interface QualityPanelProps {
  quality: SubtitleQuality;
  subtitles: Subtitle[];
  sourceLanguage: string;
  targetLanguage: string;
  bilingual: boolean;
  canListen: boolean;
  /** 视频总长，还没读到时是 0 */
  duration: number;
  onChange: (subtitles: Subtitle[]) => void;
  onLocate: (index: number, play: boolean) => void;
  /** 跳到漏掉的那段话 */
  onLocateGap: (issue: QualityIssue, play: boolean) => void;
  /** 在漏掉的地方补一条字幕 */
  onAddCue: (issue: QualityIssue) => void;
  onSplit: (index: number) => void;
  onMerge: (index: number) => void;
}

export default function QualityPanel({ quality, subtitles, sourceLanguage, targetLanguage, bilingual, canListen, duration, onChange, onLocate, onLocateGap, onAddCue, onSplit, onMerge }: QualityPanelProps) {
  const { t } = useI18n();
  const { report, issues, error, setError, ignore, speech } = quality;
  const [busy, setBusy] = useState<string | null>(null);
  const [filled, setFilled] = useState(0);
  const latest = useRef({ subtitles, onChange });
  latest.current = { subtitles, onChange };
  const untranslated = bilingual ? issues.filter((issue) => issue.code === 'untranslated').map((issue) => issue.cue_index) : [];
  const missed = issues.filter((issue) => issue.code === MISSED_SPEECH);

  const repair = async (index: number) => {
    const snapshot = subtitles[index];
    setBusy(snapshot.id);
    setError('');
    try {
      const translated = await repairSubtitleTranslation(snapshot.sourceContent ?? snapshot.content.join('\n'), sourceLanguage, targetLanguage);
      const current = latest.current.subtitles;
      if (current[index] !== snapshot) throw new Error(t('quality.changed'));
      latest.current.onChange(current.map((cue, at) => at === index ? { ...cue, targetContent: translated } : cue));
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setBusy(null); }
  };

  /** 逐条补译，最后一起写回，撤销一次就能全部还原；期间被手动改过的条目不覆盖 */
  const repairAll = async () => {
    const pending = untranslated.map((index) => subtitles[index]);
    const translations = new Map<Subtitle, string>();
    setBusy('all');
    setError('');
    try {
      for (const cue of pending) {
        setFilled(translations.size);
        translations.set(cue, await repairSubtitleTranslation(cue.sourceContent ?? cue.content.join('\n'), sourceLanguage, targetLanguage));
      }
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    if (translations.size > 0) {
      latest.current.onChange(latest.current.subtitles.map((cue) => {
        const translated = translations.get(cue);
        return translated === undefined ? cue : { ...cue, targetContent: translated };
      }));
    }
    setBusy(null);
  };

  const exportReport = async () => {
    try {
      const path = await saveDialog({ defaultPath: 'FinalSub-quality.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (path) await writeTextFilePath(path, JSON.stringify({ ...report, ignored_issues: (report?.issues.length || 0) - issues.length }, null, 2));
    } catch (failure) { setError(String(failure)); }
  };

  const fix = (issue: QualityIssue): { label: TranslationKey; hint?: TranslationKey; run: () => void } | null => {
    const index = issue.cue_index;
    if (issue.code === MISSED_SPEECH) return { label: 'quality.addCue', run: () => onAddCue(issue) };
    if (issue.code === 'untranslated' && bilingual) return { label: 'quality.retranslate', run: () => void repair(index) };
    if (issue.code === 'long-line' || issue.code === 'fast-reading') return { label: 'quality.split', run: () => onSplit(index) };
    if ((issue.code === 'short-duration' || issue.code === 'repeated') && index + 1 < subtitles.length) return { label: 'proofread.toolbar.merge', hint: 'quality.merge', run: () => onMerge(index) };
    return null;
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label={t('quality.title')}>
      <div className="flex min-h-[42px] flex-none items-center gap-2 py-1.5 pl-4 pr-2.5">
        <h2 className="section-title">{t('quality.title')}</h2>
        {issues.length > 0 && <span className="text-[13px] tabular-nums text-text-tertiary">{issues.length}</span>}
        <button
          type="button"
          onClick={() => void exportReport()}
          disabled={!report}
          className="toolbar-icon-btn ml-auto disabled:opacity-40"
          title={t('quality.export')}
          aria-label={t('quality.export')}
        >
          <Download size={15} />
        </button>
      </div>
      {error && <Notice tone="danger" className="mx-3 mb-3">{error}</Notice>}
      {untranslated.length > 1 && (
        <Notice
          tone="warning"
          className="mx-3 mb-3"
          action={
            <Button size="sm" onClick={() => void repairAll()} disabled={busy !== null}>
              {busy === 'all' ? t('quality.fillProgress', { done: filled + 1, total: untranslated.length }) : t('quality.fillAll')}
            </Button>
          }
        >
          {t('proofread.list.missing', { count: untranslated.length })}
        </Notice>
      )}
      {missed.length > 2 && (
        <Notice
          tone="warning"
          className="mx-3 mb-3"
          action={<Button size="sm" onClick={() => ignore(missed)}>{t('quality.ignoreAll')}</Button>}
        >
          {t('quality.missedCount', { count: missed.length })}
        </Notice>
      )}
      {speech.state !== 'none' && (
        <div className="issue-row flex-none">
          <AudioLines size={15} className="flex-none text-text-tertiary" aria-hidden="true" />
          <span className="min-w-0 flex-1 text-[13px] leading-[18px] tabular-nums text-text-secondary" role="status">
            {speech.state === 'unchecked'
              ? t('quality.speechPrompt')
              : duration > 0
                ? t('quality.speechProgress', { percent: Math.min(99, Math.floor((speech.heardSeconds / duration) * 100)) })
                : t('quality.speechChecking')}
          </span>
          <Button size="sm" onClick={speech.state === 'checking' ? speech.stop : speech.check}>
            {t(speech.state === 'checking' ? 'common.cancel' : 'quality.speechCheck')}
          </Button>
        </div>
      )}
      <div className="editor-issues min-h-0 flex-1 overflow-y-auto">
        {report && issues.length === 0 && (
          <p className="flex items-center gap-2 px-4 py-2 text-[13px] text-text-secondary">
            <CircleCheck size={15} className="flex-none text-success" />
            {t('quality.clear')}
          </p>
        )}
        {issues.slice(0, 100).map((issue) => {
          const action = fix(issue);
          const gap = issue.code === MISSED_SPEECH;
          const locate = (play: boolean) => (gap ? onLocateGap(issue, play) : onLocate(issue.cue_index, play));
          return (
            <div key={`${issue.cue_index}:${issue.code}:${issue.start_ms}`} className="issue-row group">
              <button type="button" className="min-w-0 flex-1 text-left text-[13px] leading-[18px]" onClick={() => locate(false)}>
                <span className="mr-2 tabular-nums text-text-tertiary">{gap ? formatTime(issue.start_ms / 1000) : issue.cue_index + 1}</span>
                {t(`quality.${issue.code}` as TranslationKey, { value: issue.value })}
              </button>
              {canListen && (
                <button type="button" onClick={() => locate(true)} className="toolbar-icon-btn h-7 min-w-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" title={t('quality.listen')} aria-label={t('quality.listen')}>
                  <Play size={13} className="fill-current" />
                </button>
              )}
              {action && (
                <Button size="sm" disabled={busy !== null} onClick={action.run} title={action.hint && t(action.hint)}>
                  {t(!gap && busy === subtitles[issue.cue_index]?.id ? 'quality.working' : action.label)}
                </Button>
              )}
              <button type="button" onClick={() => ignore([issue])} className="toolbar-icon-btn h-7 min-w-7" title={t('quality.ignore')} aria-label={t('quality.ignore')}>
                <X size={14} />
              </button>
            </div>
          );
        })}
        {issues.length > 100 && <p className="field-hint px-4 py-3">{t('quality.more')}</p>}
        {issues.length > 0 && <p className="field-hint px-4 py-3">{t('quality.hint')}</p>}
      </div>
    </section>
  );
}
