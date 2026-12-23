import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleCheck, Download, Play, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Notice';
import { useI18n, type TranslationKey } from '../../lib/i18n';
import {
  inspectSubtitleQuality, repairSubtitleTranslation, saveDialog, writeTextFilePath,
  type QualityIssue, type QualityReport,
} from '../../lib/tauri';
import type { Subtitle } from './useStandaloneSubtitles';

export interface SubtitleQuality {
  report: QualityReport | null;
  issues: QualityIssue[];
  error: string;
  setError: (message: string) => void;
  ignore: (issue: QualityIssue) => void;
}

/** 停手 0.8 秒后重新检查；结果同时给右侧面板和字幕表里的小标记用。 */
export function useSubtitleQuality(subtitles: Subtitle[], sourceLanguage: string, targetLanguage: string, bilingual: boolean): SubtitleQuality {
  const [report, setReport] = useState<QualityReport | null>(null);
  const [error, setError] = useState('');
  const [ignored, setIgnored] = useState<Set<string>>(new Set());

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      inspectSubtitleQuality(subtitles.map((cue) => ({ start_ms: Math.round((cue.startTimeInSeconds || 0) * 1000), end_ms: Math.round((cue.endTimeInSeconds || 0) * 1000), source: cue.sourceContent ?? cue.content.join('\n'), target: bilingual ? cue.targetContent ?? '' : null })), sourceLanguage, targetLanguage)
        .then((result) => { if (active) { setReport(result); setError(''); } })
        .catch((failure) => { if (active) setError(String(failure)); });
    }, 800);
    return () => { active = false; clearTimeout(timer); };
  }, [subtitles, sourceLanguage, targetLanguage, bilingual]);

  const issues = useMemo(() => {
    const key = (issue: QualityIssue) => `${issue.code}:${issue.cue_index}:${JSON.stringify(subtitles[issue.cue_index])}`;
    return report?.issues.filter((issue) => issue.cue_index < subtitles.length && !ignored.has(key(issue))) ?? [];
  }, [ignored, report, subtitles]);

  const ignore = (issue: QualityIssue) => {
    setIgnored((current) => new Set([...current, `${issue.code}:${issue.cue_index}:${JSON.stringify(subtitles[issue.cue_index])}`]));
  };

  return { report, issues, error, setError, ignore };
}

interface QualityPanelProps {
  quality: SubtitleQuality;
  subtitles: Subtitle[];
  sourceLanguage: string;
  targetLanguage: string;
  bilingual: boolean;
  canListen: boolean;
  onChange: (subtitles: Subtitle[]) => void;
  onLocate: (index: number, play: boolean) => void;
  onSplit: (index: number) => void;
  onMerge: (index: number) => void;
}

export default function QualityPanel({ quality, subtitles, sourceLanguage, targetLanguage, bilingual, canListen, onChange, onLocate, onSplit, onMerge }: QualityPanelProps) {
  const { t } = useI18n();
  const { report, issues, error, setError, ignore } = quality;
  const [busy, setBusy] = useState<string | null>(null);
  const [filled, setFilled] = useState(0);
  const latest = useRef({ subtitles, onChange });
  latest.current = { subtitles, onChange };
  const untranslated = bilingual ? issues.filter((issue) => issue.code === 'untranslated').map((issue) => issue.cue_index) : [];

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
      <div className="editor-issues min-h-0 flex-1 overflow-y-auto">
        {report && issues.length === 0 && (
          <p className="flex items-center gap-2 px-4 py-2 text-[13px] text-text-secondary">
            <CircleCheck size={15} className="flex-none text-success" />
            {t('quality.clear')}
          </p>
        )}
        {issues.slice(0, 100).map((issue) => {
          const action = fix(issue);
          return (
            <div key={`${issue.cue_index}:${issue.code}`} className="issue-row group">
              <button type="button" className="min-w-0 flex-1 text-left text-[13px] leading-[18px]" onClick={() => onLocate(issue.cue_index, false)}>
                <span className="mr-2 tabular-nums text-text-tertiary">{issue.cue_index + 1}</span>
                {t(`quality.${issue.code}` as TranslationKey, { value: issue.value })}
              </button>
              {canListen && (
                <button type="button" onClick={() => onLocate(issue.cue_index, true)} className="toolbar-icon-btn h-7 min-w-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" title={t('quality.listen')} aria-label={t('quality.listen')}>
                  <Play size={13} className="fill-current" />
                </button>
              )}
              {action && (
                <Button size="sm" disabled={busy !== null} onClick={action.run} title={action.hint && t(action.hint)}>
                  {t(busy === subtitles[issue.cue_index]?.id ? 'quality.working' : action.label)}
                </Button>
              )}
              <button type="button" onClick={() => ignore(issue)} className="toolbar-icon-btn h-7 min-w-7" title={t('quality.ignore')} aria-label={t('quality.ignore')}>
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
