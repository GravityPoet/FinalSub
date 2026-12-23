import { useState } from 'react';
import { ArrowLeft, Check, CircleCheck, CircleDashed, Pencil, Plus, X } from 'lucide-react';
import { useToast } from '../../components/ui/Toast';
import {
  createPendingFileFromVideo,
  createPendingFileFromSubtitle,
  type PendingFile,
} from './proofreadUtils';
import { SUBTITLE_EXTENSIONS, VIDEO_EXTENSIONS } from './ProofreadImport';
import type { DetectedSubtitle } from './types';
import { detectLanguageFromFilename, getLanguageName } from './languageDetector';
import { Page, PageToolbar } from '../../components/PageToolbar';
import { Button } from '../../components/ui/Button';
import { Input, Select } from '../../components/ui/Input';
import { useI18n } from '../../lib/i18n';
import { openDialog } from '../../lib/tauri';
import { useFileDrop } from '../../lib/useFileDrop';

const BROWSE = '__browse__';

interface ProofreadFileListProps {
  active: boolean;
  files: PendingFile[];
  taskName: string;
  importType: 'video' | 'subtitle';
  onTaskNameChange: (name: string) => void;
  onStartProofread: (id: string) => void;
  onUpdateFile: (id: string, updates: Partial<PendingFile>) => void;
  onRemoveFile: (id: string) => void;
  onAddFiles: (files: PendingFile[]) => void;
  onBack: () => void;
}

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** 多个文件时的清单：确认每个文件用哪份原文、哪份译文，再逐个进去改。 */
export default function ProofreadFileList({
  active, files, taskName, importType, onTaskNameChange, onStartProofread, onUpdateFile, onRemoveFile, onAddFiles, onBack,
}: ProofreadFileListProps) {
  const { locale, t } = useI18n();
  const { showToast } = useToast();
  const [draftName, setDraftName] = useState<string | null>(null);
  const doneCount = files.filter((file) => file.status === 'completed').length;
  // 下一个该改的文件用主按钮，其余保持安静
  const nextId = files.find((file) => file.status !== 'completed' && file.selectedSource)?.id;

  const report = (error: unknown) => {
    console.error('Failed to open files for proofreading', error);
    showToast('error', t('proofread.import.failed', { error: String(error) }));
  };

  const appendPaths = async (paths: string[]) => {
    const existing = new Set(files.flatMap((file) => [file.videoPath, file.isSubtitleOnlyMode ? file.selectedSource : undefined]));
    const added = await Promise.all(paths.filter((path) => !existing.has(path)).map((path) => (
      VIDEO_EXTENSIONS.includes(path.split('.').pop()?.toLowerCase() ?? '')
        ? createPendingFileFromVideo(path)
        : createPendingFileFromSubtitle(path)
    )));
    if (added.length > 0) onAddFiles(added);
  };

  const hovering = useFileDrop(active, (paths) => {
    const known = [...VIDEO_EXTENSIONS, ...SUBTITLE_EXTENSIONS];
    void appendPaths(paths.filter((path) => known.includes(path.split('.').pop()?.toLowerCase() ?? ''))).catch(report);
  });

  const append = async () => {
    try {
      const selected = await openDialog({
        multiple: true,
        directory: false,
        filters: [importType === 'video'
          ? { name: t('proofread.list.videoFilterName'), extensions: VIDEO_EXTENSIONS }
          : { name: t('proofread.list.subtitleFilterName'), extensions: SUBTITLE_EXTENSIONS }],
      });
      if (selected) await appendPaths(Array.isArray(selected) ? selected : [selected]);
    } catch (error) { report(error); }
  };

  const choose = async (file: PendingFile, side: 'source' | 'target', value: string) => {
    let path: string | undefined = value || undefined;
    let detected: DetectedSubtitle[] = file.detectedSubtitles;
    if (value === BROWSE) {
      try {
        const selected = await openDialog({
          multiple: false,
          directory: false,
          filters: [{ name: t('proofread.list.subtitleFilterName'), extensions: SUBTITLE_EXTENSIONS }],
        });
        if (!selected || Array.isArray(selected)) return;
        path = selected;
      } catch (error) { report(error); return; }
      if (!detected.some((subtitle) => subtitle.filePath === path)) {
        detected = [...detected, {
          filePath: path, type: side === 'source' ? 'source' : 'translated',
          language: detectLanguageFromFilename(path)?.code, confidence: 100,
        }];
      }
    }
    const language = detected.find((subtitle) => subtitle.filePath === path)?.language;
    onUpdateFile(file.id, side === 'source'
      ? { detectedSubtitles: detected, selectedSource: path, sourceLanguage: language }
      : { detectedSubtitles: detected, selectedTarget: path, targetLanguage: language });
  };

  const optionLabel = (subtitle: DetectedSubtitle) => (
    subtitle.language ? `${getLanguageName(subtitle.language, locale)} · ${baseName(subtitle.filePath)}` : baseName(subtitle.filePath)
  );

  const commitName = () => {
    const name = draftName?.trim();
    if (name) onTaskNameChange(name);
    setDraftName(null);
  };

  return (
    <>
      <PageToolbar
        route="/proofread"
        title={
          <>
            <button type="button" onClick={onBack} className="toolbar-icon-btn -ml-1.5" aria-label={t('proofread.list.back')} title={t('proofread.list.back')}>
              <ArrowLeft size={17} />
            </button>
            {draftName === null ? (
              <button type="button" onClick={() => setDraftName(taskName)} className="group/name flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-text-primary/8" title={t('proofread.list.rename')}>
                <h1 className="truncate">{taskName || t('proofread.list.unnamedTask')}</h1>
                <Pencil size={13} className="flex-none text-text-tertiary opacity-0 transition-opacity group-hover/name:opacity-100 group-focus-visible/name:opacity-100" aria-hidden="true" />
              </button>
            ) : (
              <form onSubmit={(event) => { event.preventDefault(); commitName(); }} className="flex items-center gap-1">
                <Input
                  autoFocus
                  value={draftName}
                  onChange={(event) => setDraftName(event.target.value)}
                  onBlur={commitName}
                  onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setDraftName(null); } }}
                  placeholder={t('proofread.list.inputPlaceholder')}
                  aria-label={t('proofread.list.inputPlaceholder')}
                  className="w-56"
                />
                <button type="submit" className="toolbar-icon-btn" aria-label={t('common.save')}><Check size={16} /></button>
              </form>
            )}
          </>
        }
      >
        <Button size="sm" onClick={() => void append()}>
          <Plus size={14} />
          {t(importType === 'video' ? 'proofread.list.appendVideo' : 'proofread.list.appendSubtitle')}
        </Button>
      </PageToolbar>

      <Page testId="proofread-files">
        <h2 className="list-title">
          {t('proofread.start.progress', { done: doneCount, total: files.length })}
        </h2>
        <ul className={`list-group ${hovering ? 'outline-2 outline-offset-2 outline-brand' : ''}`}>
          {files.map((file) => {
            const typed = file.detectedSubtitles.filter((subtitle) => subtitle.type === 'source' || subtitle.type === 'unknown');
            const sources = typed.some((subtitle) => subtitle.filePath === file.selectedSource) || !file.selectedSource
              ? (typed.length > 0 ? typed : file.detectedSubtitles)
              : file.detectedSubtitles;
            const targets = file.detectedSubtitles.filter((subtitle) => subtitle.filePath !== file.selectedSource);
            return (
              <li key={file.id} className="file-row">
                <span title={t(`proofread.list.status${file.status === 'completed' ? 'Completed' : file.status === 'proofreading' ? 'Proofreading' : 'Pending'}`)}>
                  {file.status === 'completed'
                    ? <CircleCheck size={17} className="text-success" />
                    : file.status === 'proofreading'
                      ? <Pencil size={16} className="text-stage-subtitle" />
                      : <CircleDashed size={17} className="text-text-tertiary" />}
                </span>
                <div className="file-row-name">
                  <p className="truncate text-sm font-medium" title={file.videoPath ?? file.selectedSource}>{file.fileName}</p>
                  <p className="field-hint">
                    {[
                      t(`proofread.list.status${file.status === 'completed' ? 'Completed' : file.status === 'proofreading' ? 'Proofreading' : 'Pending'}`),
                      file.videoPath ? t('proofread.list.associatedVideo') : '',
                    ].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <label className="file-row-pick">
                  <span className="field-hint">{t('proofread.list.thSourceSub')}</span>
                  <Select
                    value={file.selectedSource ?? ''}
                    disabled={file.isSubtitleOnlyMode}
                    onChange={(event) => void choose(file, 'source', event.target.value)}
                    className={file.selectedSource ? '' : 'border-[var(--color-attention)]!'}
                  >
                    {!file.selectedSource && <option value="">{t('proofread.list.pickSource')}</option>}
                    {sources.map((subtitle) => <option key={subtitle.filePath} value={subtitle.filePath}>{optionLabel(subtitle)}</option>)}
                    <option value={BROWSE}>{t('proofread.list.browse')}</option>
                  </Select>
                </label>
                <label className="file-row-pick">
                  <span className="field-hint">{t('proofread.list.thTargetSub')}</span>
                  <Select value={file.selectedTarget ?? ''} onChange={(event) => void choose(file, 'target', event.target.value)}>
                    <option value="">{t('proofread.list.noTargetSubOption')}</option>
                    {targets.map((subtitle) => <option key={subtitle.filePath} value={subtitle.filePath}>{optionLabel(subtitle)}</option>)}
                    <option value={BROWSE}>{t('proofread.list.browse')}</option>
                  </Select>
                </label>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant={file.id === nextId ? 'primary' : 'secondary'}
                    disabled={!file.selectedSource}
                    onClick={() => onStartProofread(file.id)}
                  >
                    {t(file.status === 'completed' ? 'proofread.list.view' : 'proofread.list.proofread')}
                  </Button>
                  <button
                    type="button"
                    onClick={() => onRemoveFile(file.id)}
                    className="toolbar-icon-btn"
                    title={t('proofread.list.removeFile')}
                    aria-label={t('proofread.list.removeFile')}
                  >
                    <X size={15} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </Page>
    </>
  );
}
