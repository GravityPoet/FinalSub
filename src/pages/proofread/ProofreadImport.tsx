import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileVideo, FolderOpen, Captions, Pencil } from 'lucide-react';
import { useToast } from '../../components/ui/Toast';
import ProofreadTaskList from './ProofreadTaskList';
import {
  type PendingFile,
  createPendingFileFromVideo,
  createPendingFileFromSubtitle,
} from './proofreadUtils';
import type { DetectedSubtitle, ProofreadTask } from './types';
import { smartScanDirectory, matchSubtitlesByRules } from './subtitleDetector';
import { detectLanguageFromFilename } from './languageDetector';
import { Page } from '../../components/PageToolbar';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Notice';
import { useI18n } from '../../lib/i18n';
import { formatWhen, languageLabelKey } from '../../lib/languages';
import { awaitsSubtitleReview, reviewRoute } from '../../lib/stages';
import { openDialog } from '../../lib/tauri';
import { useTaskFeed } from '../../lib/taskFeed';
import { useFileDrop } from '../../lib/useFileDrop';

export const VIDEO_EXTENSIONS = ['mp4', 'avi', 'mov', 'mkv', 'flv', 'wmv', 'webm', '3gp', 'ts', 'm4v'];
export const SUBTITLE_EXTENSIONS = ['srt', 'vtt', 'ass', 'ssa', 'lrc'];

interface ProofreadImportProps {
  active: boolean;
  error: string;
  onDismissError: () => void;
  /** 有修改还没提交的队列任务 */
  queueDraftIds: string[];
  historyVersion: number;
  onImportComplete: (files: PendingFile[], type: 'video' | 'subtitle') => void;
  onLoadTask: (task: ProofreadTask) => void;
  onTaskDeleted: (taskId: string) => void;
}

function hasExtension(path: string, extensions: string[]): boolean {
  return extensions.includes(path.split('.').pop()?.toLowerCase() ?? '');
}

/** 文件夹里只有字幕时，按文件名把原文和译文配成对。 */
async function pairSubtitles(subtitles: string[]): Promise<PendingFile[]> {
  const all: DetectedSubtitle[] = subtitles.map((filePath) => {
    const language = detectLanguageFromFilename(filePath)?.code;
    return {
      filePath,
      type: language === 'en' ? 'source' : language ? 'translated' : 'unknown',
      language,
      confidence: language ? 90 : 80,
    };
  });
  return (await matchSubtitlesByRules(subtitles)).flatMap((match) => {
    if (!match.source) return [];
    const baseName = match.baseName.toLowerCase();
    const related = all.filter((subtitle) => {
      const fileName = subtitle.filePath.split('/').pop()?.toLowerCase() || '';
      return fileName.includes(baseName) || baseName.includes(fileName.replace(/\.[^.]+$/, ''));
    });
    return [{
      id: crypto.randomUUID(),
      fileName: match.baseName,
      detectedSubtitles: related.length > 0 ? related : [
        { filePath: match.source, type: 'source' as const, language: match.sourceLanguage, confidence: 90 },
        ...(match.target ? [{ filePath: match.target, type: 'translated' as const, language: match.targetLanguage, confidence: 90 }] : []),
      ],
      selectedSource: match.source,
      selectedTarget: match.target,
      sourceLanguage: match.sourceLanguage,
      targetLanguage: match.targetLanguage,
      status: 'pending' as const,
    }];
  });
}

export default function ProofreadImport({
  active, error, onDismissError, queueDraftIds, historyVersion, onImportComplete, onLoadTask, onTaskDeleted,
}: ProofreadImportProps) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { tasks } = useTaskFeed();
  const waiting = tasks.filter(awaitsSubtitleReview);

  const openVideos = useCallback(async (paths: string[]) => {
    onImportComplete(await Promise.all(paths.map((path) => createPendingFileFromVideo(path))), 'video');
  }, [onImportComplete]);

  const openSubtitles = useCallback(async (paths: string[]) => {
    onImportComplete(await Promise.all(paths.map((path) => createPendingFileFromSubtitle(path))), 'subtitle');
  }, [onImportComplete]);

  const openFolder = useCallback(async (directory: string) => {
    const { videos, subtitles } = await smartScanDirectory(directory);
    if (videos.length > 0) return openVideos(videos);
    const files = subtitles.length > 0 ? await pairSubtitles(subtitles) : [];
    if (files.length > 0) onImportComplete(files, 'subtitle');
    else showToast('error', t('proofread.import.noFilesFound'));
  }, [onImportComplete, openVideos, showToast, t]);

  const attempt = useCallback(async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (reason) {
      console.error('Failed to open files for proofreading', reason);
      showToast('error', t('proofread.import.failed', { error: String(reason) }));
    }
  }, [showToast, t]);

  const pick = (kind: 'video' | 'subtitle' | 'folder') => void attempt(async () => {
    const selected = await openDialog(kind === 'folder' ? { directory: true, multiple: false } : {
      multiple: true,
      directory: false,
      filters: [kind === 'video'
        ? { name: t('proofread.import.videoFilterName'), extensions: VIDEO_EXTENSIONS }
        : { name: t('proofread.import.subtitleFilterName'), extensions: SUBTITLE_EXTENSIONS }],
    });
    if (!selected) return;
    const paths: string[] = Array.isArray(selected) ? selected : [selected];
    if (paths.length === 0) return;
    await (kind === 'folder' ? openFolder(paths[0]) : kind === 'video' ? openVideos(paths) : openSubtitles(paths));
  });

  const hovering = useFileDrop(active, (paths) => void attempt(async () => {
    const videos = paths.filter((path) => hasExtension(path, VIDEO_EXTENSIONS));
    const subtitles = paths.filter((path) => hasExtension(path, SUBTITLE_EXTENSIONS));
    if (videos.length === 1 && subtitles.length > 0) {
      // 一个视频带着字幕一起拖进来，就用拖进来的这几个字幕
      const [file, ...picked] = await Promise.all([
        createPendingFileFromVideo(videos[0]),
        ...subtitles.map((path) => createPendingFileFromSubtitle(path, false)),
      ]);
      const [source, target] = picked;
      onImportComplete([{
        ...file,
        detectedSubtitles: [
          ...picked.flatMap((item) => item.detectedSubtitles),
          ...file.detectedSubtitles.filter((item) => !subtitles.includes(item.filePath)),
        ],
        selectedSource: source.selectedSource,
        sourceLanguage: source.sourceLanguage,
        selectedTarget: target?.selectedSource ?? file.selectedTarget,
        targetLanguage: target ? target.sourceLanguage : file.targetLanguage,
      }], 'video');
    } else if (videos.length > 0) await openVideos(videos);
    else if (subtitles.length > 0) await openSubtitles(subtitles);
    else await openFolder(paths[0]);
  }));

  const language = (code: string | null) => {
    const key = code ? languageLabelKey(code) : null;
    return key ? t(key) : code;
  };

  return (
    <Page className="max-w-[860px] space-y-8" testId="proofread-start">
      {error && (
        <Notice tone="danger" action={<Button size="sm" onClick={onDismissError}>{t('common.close')}</Button>}>{error}</Notice>
      )}

      {waiting.length > 0 && (
        <section aria-labelledby="proofread-waiting">
          <h2 id="proofread-waiting" className="list-title text-warning">
            {t('proofread.start.waiting')}
            <span className="font-normal tabular-nums text-text-tertiary">{waiting.length}</span>
          </h2>
          <ul className="list-group">
            {waiting.map((task) => (
              <li key={task.id} className="list-row">
                <span aria-hidden="true" className="ml-0.5 h-[11px] w-[11px] flex-none rotate-45 rounded-[2px] bg-[var(--color-attention)]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium" title={task.media_path}>{task.media_name}</p>
                  <p className="field-hint mt-0.5 truncate">
                    {[
                      [language(task.source_language), language(task.target_language)].filter(Boolean).join(' → '),
                      formatWhen(task.updated_at || task.created_at, locale),
                      queueDraftIds.includes(task.id) ? t('proofread.start.draft') : '',
                    ].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <Button size="sm" variant="attention" onClick={() => navigate(reviewRoute(task))}>
                  <Pencil size={14} />
                  {t('proofread.list.proofread')}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="proofread-open">
        <h2 id="proofread-open" className="list-title">{t('proofread.start.open')}</h2>
        <div className="drop-panel" data-active={hovering}>
          <div>
            <p className="text-h3">{t('proofread.start.drop')}</p>
            <p className="field-hint mt-1.5">{t('proofread.start.dropHint')}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant={waiting.length > 0 ? 'secondary' : 'primary'} onClick={() => pick('video')}>
              <FileVideo size={15} />
              {t('proofread.start.pickVideo')}
            </Button>
            <Button onClick={() => pick('subtitle')}>
              <Captions size={15} />
              {t('proofread.start.pickSubtitle')}
            </Button>
            <Button onClick={() => pick('folder')}>
              <FolderOpen size={15} />
              {t('proofread.start.pickFolder')}
            </Button>
          </div>
        </div>
      </section>

      <ProofreadTaskList version={historyVersion} onLoadTask={onLoadTask} onDeleted={onTaskDeleted} />
    </Page>
  );
}
