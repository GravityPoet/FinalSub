import { useCallback } from 'react';
import { Video, FileText, FolderOpen } from 'lucide-react';
import { useToast } from './Toast';
import {
  PendingFile,
  createPendingFileFromVideo,
  createPendingFileFromSubtitle,
} from './proofreadUtils';
import { DetectedSubtitle } from './types';
import {
  smartScanDirectory,
  matchSubtitlesByRules,
} from './subtitleDetector';
import { detectLanguageFromFilename } from './languageDetector';
import { useI18n } from '../../lib/i18n';
import { openDialog } from '../../lib/tauri';

interface ProofreadImportProps {
  onImportComplete: (files: PendingFile[], type: 'video' | 'subtitle') => void;
}

export default function ProofreadImport({
  onImportComplete,
}: ProofreadImportProps) {
  const { t } = useI18n();
  const { showToast } = useToast();

  // 导入视频文件
  const handleImportVideos = useCallback(async () => {
    try {
      const selected = await openDialog({
        multiple: true,
        directory: false,
        filters: [
          {
            name: t('proofread.import.videoFilterName'),
            extensions: ['mp4', 'avi', 'mov', 'mkv', 'flv', 'wmv', 'webm', '3gp', 'ts', 'm4v'],
          },
        ],
      });

      if (!selected) return;
      const filePaths = Array.isArray(selected) ? selected : [selected];

      const files = await Promise.all(
        filePaths.map((videoPath: string) =>
          createPendingFileFromVideo(videoPath),
        ),
      );

      if (files.length > 0) {
        onImportComplete(files, 'video');
      }
    } catch (error) {
      console.error('Failed to import videos:', error);
      showToast('error', t('proofread.import.failed', { error: String(error) }));
    }
  }, [onImportComplete, showToast, t]);

  // 导入字幕文件
  const handleImportSubtitles = useCallback(async () => {
    try {
      const selected = await openDialog({
        multiple: true,
        directory: false,
        filters: [
          {
            name: t('proofread.import.subtitleFilterName'),
            extensions: ['srt', 'vtt', 'ass', 'ssa', 'lrc'],
          },
        ],
      });

      if (!selected) return;
      const filePaths = Array.isArray(selected) ? selected : [selected];

      const files = await Promise.all(
        filePaths.map((filePath: string) =>
          createPendingFileFromSubtitle(filePath),
        ),
      );

      if (files.length > 0) {
        onImportComplete(files, 'subtitle');
      }
    } catch (error) {
      console.error('Failed to import subtitles:', error);
      showToast('error', t('proofread.import.failed', { error: String(error) }));
    }
  }, [onImportComplete, showToast, t]);

  // 导入文件夹（智能检测）
  const handleImportFolder = useCallback(async () => {
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
      });
      if (!selected || Array.isArray(selected)) return;
      const directoryPath = selected;

      // 智能扫描目录
      const scanResult = await smartScanDirectory(directoryPath);
      const { videos, subtitles } = scanResult;

      if (videos.length === 0 && subtitles.length === 0) {
        showToast('error', t('proofread.import.noFilesFound'));
        return;
      }

      // 智能检测：如果有视频，按视频模式处理
      if (videos.length > 0) {
        const files = await Promise.all(
          videos.map((videoPath: string) =>
            createPendingFileFromVideo(videoPath),
          ),
        );

        if (files.length > 0) {
          onImportComplete(files, 'video');
        }
      } else {
        // 没有视频，按字幕模式处理
        const allSubtitles: DetectedSubtitle[] = [];

        for (const filePath of subtitles) {
          const langInfo = detectLanguageFromFilename(filePath);
          const lang = langInfo?.code;
          const type =
            lang === 'en' ? 'source' : lang ? 'translated' : 'unknown';
          allSubtitles.push({
            filePath,
            type: type as 'source' | 'translated' | 'unknown',
            language: lang,
            confidence: lang ? 90 : 80,
          });
        }

        // 匹配字幕对
        const matches = await matchSubtitlesByRules(subtitles);

        const files: PendingFile[] = [];

        for (const match of matches) {
          if (match.source) {
            const baseName = match.baseName.toLowerCase();
            const relatedSubtitles = allSubtitles.filter((s) => {
              const fileName = s.filePath.split('/').pop()?.toLowerCase() || '';
              return (
                fileName.includes(baseName) ||
                baseName.includes(fileName.replace(/\.[^.]+$/, ''))
              );
            });

            // 简单防重复随机生成 ID
            const randomId = Math.random().toString(36).substring(2, 11);

            files.push({
              id: randomId,
              fileName: match.baseName,
              detectedSubtitles:
                relatedSubtitles.length > 0
                  ? relatedSubtitles
                  : [
                      {
                        filePath: match.source,
                        type: 'source' as const,
                        language: match.sourceLanguage,
                        confidence: 90,
                      },
                      ...(match.target
                        ? [
                            {
                              filePath: match.target,
                              type: 'translated' as const,
                              language: match.targetLanguage,
                              confidence: 90,
                            },
                          ]
                        : []),
                    ],
              selectedSource: match.source,
              selectedTarget: match.target,
              sourceLanguage: match.sourceLanguage,
              targetLanguage: match.targetLanguage,
              status: 'pending',
            });
          }
        }

        if (files.length > 0) {
          onImportComplete(files, 'subtitle');
        }
      }
    } catch (error) {
      console.error('Failed to import folder:', error);
      showToast('error', t('proofread.import.failed', { error: String(error) }));
    }
  }, [onImportComplete, showToast, t]);

  return (
    <div className="mx-auto max-w-5xl space-y-7 py-4">
      <div className="text-center">
        <h2 className="font-display text-display font-semibold tracking-tight text-text-primary">{t('proofread.import.selectMethod')}</h2>
        <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-text-secondary">
          {t('proofread.import.selectMethodDesc')}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <button
          type="button"
          className="content-panel group flex min-h-60 cursor-pointer flex-col items-center justify-center rounded-[20px] p-6 text-center transition-all duration-200 hover:-translate-y-1 hover:border-brand/45 hover:shadow-[var(--card-hover-shadow)]"
          onClick={handleImportVideos}
        >
          <div className="drop-medallion mb-5 h-14 w-14 rounded-[16px]">
            <Video className="h-7 w-7 text-brand" />
          </div>
          <span className="font-display text-base font-semibold text-text-primary">{t('proofread.import.importVideos')}</span>
          <span className="mt-2 text-xs leading-5 text-text-secondary">
            {t('proofread.import.importVideosDesc')}
          </span>
          <span className="mt-4 rounded-full border border-border-subtle bg-surface-overlay/75 px-3 py-1 font-mono text-[10px] font-semibold text-text-tertiary">
            MP4 · MKV · MOV
          </span>
        </button>

        <button
          type="button"
          className="content-panel group flex min-h-60 cursor-pointer flex-col items-center justify-center rounded-[20px] p-6 text-center transition-all duration-200 hover:-translate-y-1 hover:border-success/45 hover:shadow-[var(--card-hover-shadow)]"
          onClick={handleImportSubtitles}
        >
          <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-[16px] border border-success/25 bg-success/12 text-success shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] transition-transform duration-200 group-hover:scale-105">
            <FileText className="h-7 w-7" />
          </div>
          <span className="font-display text-base font-semibold text-text-primary">{t('proofread.import.importSubtitles')}</span>
          <span className="mt-2 text-xs leading-5 text-text-secondary">
            {t('proofread.import.importSubtitlesDesc')}
          </span>
          <span className="mt-4 rounded-full border border-border-subtle bg-surface-overlay/75 px-3 py-1 font-mono text-[10px] font-semibold text-text-tertiary">
            SRT · VTT · ASS · LRC
          </span>
        </button>

        <button
          type="button"
          className="content-panel group flex min-h-60 cursor-pointer flex-col items-center justify-center rounded-[20px] p-6 text-center transition-all duration-200 hover:-translate-y-1 hover:border-warning/45 hover:shadow-[var(--card-hover-shadow)]"
          onClick={handleImportFolder}
        >
          <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-[16px] border border-warning/25 bg-warning/12 text-warning shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] transition-transform duration-200 group-hover:scale-105">
            <FolderOpen className="h-7 w-7" />
          </div>
          <span className="font-display text-base font-semibold text-text-primary">{t('proofread.import.importFolder')}</span>
          <span className="mt-2 text-xs leading-5 text-text-secondary">
            {t('proofread.import.importFolderDesc')}
          </span>
          <span className="mt-4 rounded-full border border-border-subtle bg-surface-overlay/75 px-3 py-1 font-mono text-[10px] font-semibold text-text-tertiary">
            BATCH AUTO-MATCH
          </span>
        </button>
      </div>
    </div>
  );
}
