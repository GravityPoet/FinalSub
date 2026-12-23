import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Download, FolderOpen, LoaderCircle, PanelRight, TriangleAlert } from 'lucide-react';
import { useToast } from '../../components/ui/Toast';
import { useStandaloneSubtitles, type SubtitleDraft } from './useStandaloneSubtitles';
import { useVideoPlayer } from './useVideoPlayer';
import VideoPlayer from './subtitle/VideoPlayer';
import SubtitleList from './subtitle/SubtitleList';
import SubtitleEditToolbar from './subtitle/SubtitleEditToolbar';
import QualityPanel, { useSubtitleQuality } from './QualityPanel';
import type { PendingFile } from './proofreadUtils';
import { reviewCues } from './workspace';
import { Page, PageToolbar } from '../../components/PageToolbar';
import { ActionMenu } from '../../components/ui/ActionMenu';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Modal } from '../../components/ui/Modal';
import { useI18n, type TranslationKey } from '../../lib/i18n';
import { awaitsSubtitleReview } from '../../lib/stages';
import { MISSED_SPEECH, approveTask, convertStringsOpencc, publishTaskReview, revealItemInDir, saveDialog, type QualityIssue } from '../../lib/tauri';
import { useTaskFeed } from '../../lib/taskFeed';

const EXPORT_FORMATS = ['srt', 'vtt', 'ass', 'lrc', 'txt'] as const;
/** 补的一条字幕最长几秒。漏掉的话更长时，剩下的仍留在检查结果里 */
const LONGEST_NEW_CUE = 7;

interface ProofreadEditorProps {
  file: PendingFile;
  active: boolean;
  onDraftChange: (draft: SubtitleDraft) => void;
  onMarkComplete: () => void;
  /** 队列任务已通过，离开校对页 */
  onReleased: () => void;
  onBack: () => void;
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const maybeChinese = (code: string | undefined) => !code || code === 'auto' || /^(zh|yue)/i.test(code);

/**
 * 两类文件，两套收尾：
 * 自己打开的，改完“保存”写回原文件；队列任务停在校对这一步的，修改一直留在草稿里，
 * 点“通过并继续”才写回并往下走，中途按保存不会误放行。
 */
export default function ProofreadEditor({ file, active, onDraftChange, onMarkComplete, onReleased, onBack }: ProofreadEditorProps) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const { tasks, loaded, apply } = useTaskFeed();
  const task = file.originTaskId ? tasks.find((item) => item.id === file.originTaskId) : undefined;
  const gated = Boolean(file.originTaskId) && (task ? awaitsSubtitleReview(task) : !loaded);
  const reviewVersion = useRef(file.draft?.reviewVersion ?? file.originTaskVersion);

  const config = useMemo(
    () => ({
      draft: file.draft,
      videoPath: file.videoPath,
      sourceSubtitlePath: file.selectedSource,
      targetSubtitlePath: file.selectedTarget,
      reviewSourceContent: file.reviewSourceContent,
      reviewTargetContent: file.reviewTargetContent,
    }),
    [file],
  );
  const {
    mergedSubtitles: subtitles, updateSubtitles, videoPath, currentSubtitleIndex, setCurrentSubtitleIndex,
    shouldShowTranslation: bilingual, isLoading, loadError, retryLoad, handleSubtitleChange, handleSave: saveFiles, handleExport,
    isTranslationFailed, handleUndo, handleRedo, canUndo, canRedo, handleMergeSubtitles, handleSplitSubtitle,
    handleInsertSubtitle, handleDeleteSubtitle,
    handleCursorPositionChange, getCursorPosition, isDirty, setIsDirty, saveBackups, discardChanges, markSaved,
  } = useStandaloneSubtitles(config, true, (draft) => onDraftChange({ ...draft, reviewVersion: reviewVersion.current }));

  const player = useVideoPlayer(subtitles, currentSubtitleIndex, setCurrentSubtitleIndex);
  const { currentTime, playerRef, handleSubtitleClick } = player;
  useEffect(() => { if (!active) playerRef.current?.pause(); }, [active, playerRef]);

  const [panelOpen, setPanelOpen] = useState(true);
  const [trigger, setTrigger] = useState<'polish' | 'split' | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [focusRow, setFocusRow] = useState<{ index: number } | null>(null);

  const sourceLanguage = file.sourceLanguage || 'auto';
  const targetLanguage = file.targetLanguage || 'zh';
  const quality = useSubtitleQuality(subtitles, sourceLanguage, targetLanguage, bilingual, videoPath);
  const flags = useMemo(() => {
    const map = new Map<number, string>();
    for (const issue of quality.issues) {
      if (issue.code === MISSED_SPEECH) continue;
      const text = t(`quality.${issue.code}` as TranslationKey, { value: issue.value });
      const earlier = map.get(issue.cue_index);
      map.set(issue.cue_index, earlier ? `${earlier} · ${text}` : text);
    }
    return map;
  }, [quality.issues, t]);

  const lines = useMemo(() => {
    const cue = subtitles.find((item) => (item.startTimeInSeconds ?? 0) <= currentTime && (item.endTimeInSeconds ?? 0) > currentTime);
    return [cue?.sourceContent, bilingual ? cue?.targetContent : ''].filter((text): text is string => Boolean(text?.trim()));
  }, [bilingual, currentTime, subtitles]);

  const locate = (index: number, play = false) => {
    handleSubtitleClick(index);
    if (play && playerRef.current) {
      playerRef.current.currentTime = Math.max(0, (subtitles[index]?.startTimeInSeconds || 0) - 0.5);
      void playerRef.current.play().catch(() => undefined);
    }
  };

  const locateGap = (issue: QualityIssue, play: boolean) => {
    setCurrentSubtitleIndex(issue.cue_index);
    const video = playerRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, issue.start_ms / 1000 - (play ? 0.5 : 0));
    if (play) void video.play().catch(() => undefined);
  };

  /** 在漏掉的地方补一条空白字幕，光标直接放进去 */
  const addCue = (issue: QualityIssue) => {
    const start = issue.start_ms / 1000;
    const index = handleInsertSubtitle(start, Math.min(issue.end_ms / 1000, start + LONGEST_NEW_CUE));
    setCurrentSubtitleIndex(index);
    setFocusRow({ index });
    if (playerRef.current) playerRef.current.currentTime = start;
  };

  const publish = async (taskId: string) => {
    if (!reviewVersion.current) throw new Error(t('quality.changed'));
    const blank = subtitles.findIndex((cue) => !(cue.sourceContent ?? cue.content.join('\n')).trim());
    if (blank >= 0) {
      locate(blank);
      throw new Error(t('proofread.editor.fillBlank', { index: blank + 1 }));
    }
    reviewVersion.current = await publishTaskReview(taskId, reviewCues(subtitles, bilingual), reviewVersion.current);
    return markSaved();
  };

  /** 返回 true 表示界面上的内容已经全部写回 */
  const save = async (): Promise<boolean> => {
    if (!file.originTaskId) return saveFiles();
    if (gated) {
      showToast('info', t('proofread.editor.draftKept'));
      return false;
    }
    setBusy(true);
    try {
      const saved = await publish(file.originTaskId);
      showToast('success', t('proofread.standalone.saveSuccess'));
      return saved;
    } catch (error) {
      setIsDirty(true);
      showToast('error', reasonOf(error));
      return false;
    } finally { setBusy(false); }
  };

  const release = async () => {
    if (!file.originTaskId) return;
    const missing = subtitles.findIndex(isTranslationFailed);
    if (missing >= 0) {
      locate(missing);
      showToast('error', t('proofread.editor.fillMissing'));
      return;
    }
    setBusy(true);
    try {
      await publish(file.originTaskId);
      // 有流水线的任务写回后自己会往下走，没有流水线的旧任务要再放行一次
      if (!task?.pipeline) apply([await approveTask(file.originTaskId)]);
      onReleased();
    } catch (error) {
      showToast('error', reasonOf(error));
    } finally { setBusy(false); }
  };

  const finish = async () => {
    setBusy(true);
    try {
      if (!isDirty || await saveFiles()) onMarkComplete();
    } finally { setBusy(false); }
  };

  const shortcuts = useRef({ save, undo: handleUndo, redo: handleRedo, togglePlay: player.togglePlay });
  shortcuts.current = { save, undo: handleUndo, redo: handleRedo, togglePlay: player.togglePlay };
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const inField = target.closest?.('input, textarea, select');
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        if (key === 's') {
          event.preventDefault();
          void shortcuts.current.save();
        }
        // 查找框这类输入框保留系统自己的撤销
        if (key === 'z' && (!inField || target.dataset.cueField)) {
          event.preventDefault();
          if (event.shiftKey) shortcuts.current.redo();
          else shortcuts.current.undo();
        }
      } else if (key === ' ' && !inField && !target.closest?.('button, a, [role="dialog"], [role="menu"]')) {
        event.preventDefault();
        shortcuts.current.togglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);

  const changeTime = useCallback((index: number, startMs: number, endMs: number, formattedRange: string) => {
    updateSubtitles(subtitles.map((cue, at) => (at === index
      ? { ...cue, startEndTime: formattedRange, startTimeInSeconds: startMs / 1000, endTimeInSeconds: endMs / 1000 }
      : cue)));
  }, [subtitles, updateSubtitles]);

  const exportAs = async (format: typeof EXPORT_FORMATS[number]) => {
    try {
      const path = await saveDialog({
        filters: [{ name: format.toUpperCase(), extensions: [format] }],
        defaultPath: `${file.fileName.replace(/\.[^.]+$/, '').trim() || 'subtitle'}.${format}`,
      });
      if (!path) return;
      const done = await handleExport(path, format, bilingual ? 'sourceAndTranslate' : 'source');
      showToast(done ? 'success' : 'error', t(done ? 'proofread.editor.exportSuccess' : 'proofread.editor.exportFailed'));
    } catch (error) {
      console.error('Failed to export subtitles', error);
      showToast('error', t('proofread.editor.exportError', { error: String(error) }));
    }
  };

  const convert = async (conversion: string) => {
    try {
      const texts = subtitles.flatMap((cue) => [cue.sourceContent ?? cue.content.join('\n'), cue.targetContent ?? '']);
      if (!texts.some(Boolean)) {
        showToast('info', t('proofread.editor.noConvertibleSubtitles'));
        return;
      }
      const converted = await convertStringsOpencc(texts, conversion);
      updateSubtitles(subtitles.map((cue, index) => {
        const source = converted[index * 2];
        return { ...cue, content: source.split('\n'), sourceContent: source, targetContent: converted[index * 2 + 1] };
      }));
      showToast('success', t('proofread.editor.openccConvertSuccess'));
    } catch (error) {
      console.error('Failed to convert subtitles', error);
      showToast('error', t('proofread.editor.openccConvertFailed', { error: String(error) }));
    }
  };

  const back = () => {
    // 队列任务的修改一直在草稿里，回来接着改；自己的文件才需要问
    if (isDirty && !file.originTaskId) setLeaving(true);
    else onBack();
  };

  const openTool = (kind: 'polish' | 'split') => (index: number) => {
    handleSubtitleClick(index);
    setTimeout(() => setTrigger(kind), 0);
  };
  const clearTrigger = useCallback(() => setTrigger(null), []);

  const title = (
    <>
      <button type="button" onClick={back} className="toolbar-icon-btn -ml-1.5" aria-label={t('proofread.list.back')} title={t('proofread.list.back')}>
        <ArrowLeft size={17} />
      </button>
      <h1 className="truncate" title={file.fileName}>{file.fileName}</h1>
      {!isLoading && !loadError && (
        <span className="flex-none text-[13px] tabular-nums text-text-secondary max-sm:hidden">
          {t('proofread.list.cueCount', { count: subtitles.length })}
          {isDirty && ` · ${t('proofread.editor.edited')}`}
        </span>
      )}
    </>
  );

  if (isLoading || loadError) {
    return (
      <>
        <PageToolbar route="/proofread" title={title} />
        <Page>
          {loadError ? (
            <EmptyState
              icon={<TriangleAlert size={26} className="text-warning" />}
              title={t('proofread.standalone.loadFailed')}
              description={<span className="break-words">{loadError}</span>}
              action={
                <>
                  <Button onClick={onBack}>{t('proofread.list.back')}</Button>
                  <Button variant="primary" onClick={retryLoad}>{t('proofread.standalone.retry')}</Button>
                </>
              }
            />
          ) : (
            <div className="grid place-items-center py-24 text-text-secondary">
              <LoaderCircle size={26} className="animate-spin" aria-label={t('home.loading')} />
            </div>
          )}
        </Page>
      </>
    );
  }

  return (
    <>
      <PageToolbar route="/proofread" title={title}>
        <button
          type="button"
          onClick={() => setPanelOpen((open) => !open)}
          aria-pressed={panelOpen}
          className={`toolbar-icon-btn ${panelOpen ? 'toolbar-icon-btn-active' : ''}`}
          title={t('proofread.editor.togglePanel')}
          aria-label={t('proofread.editor.togglePanel')}
        >
          <PanelRight size={16} strokeWidth={1.75} />
        </button>
        <ActionMenu
          label={t('proofread.editor.exportSubtitle')}
          variant="ghost"
          items={[
            ...EXPORT_FORMATS.map((format) => ({ label: format.toUpperCase(), action: () => void exportAs(format) })),
            ...(saveBackups.length > 0 ? [{
              label: t('proofread.standalone.openBackup'),
              icon: <FolderOpen size={15} />,
              separated: true,
              action: () => void revealItemInDir(saveBackups[0]).catch((error) => showToast('error', String(error))),
            }] : []),
          ]}
        >
          <Download size={15} />
          <span className="max-sm:sr-only">{t('proofread.editor.exportSubtitle')}</span>
        </ActionMenu>
        {gated ? (
          <Button variant="primary" size="sm" onClick={() => void release()} disabled={busy} data-ready="true">
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={15} />}
            {t('proofread.editor.release')}
          </Button>
        ) : file.originTaskId ? (
          <Button variant="primary" size="sm" onClick={() => void save()} disabled={busy || !isDirty} title="⌘S">
            {busy && <LoaderCircle size={14} className="animate-spin" />}
            {t('proofread.editor.saveChanges')}
          </Button>
        ) : (
          <>
            <Button size="sm" variant="ghost" onClick={() => void save()} disabled={busy || !isDirty} title="⌘S">{t('common.save')}</Button>
            <Button variant="primary" size="sm" onClick={() => void finish()} disabled={busy}>
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={15} />}
              {t(isDirty ? 'proofread.editor.saveComplete' : 'proofread.editor.markComplete')}
            </Button>
          </>
        )}
      </PageToolbar>

      <div className="workbench" inert={busy}>
        <section className="sheet editor-main" data-glass="sheet" aria-label={file.fileName}>
          <SubtitleEditToolbar
            subtitles={subtitles}
            onSubtitlesChange={updateSubtitles}
            onUndo={handleUndo}
            onRedo={handleRedo}
            canUndo={canUndo}
            canRedo={canRedo}
            currentSubtitleIndex={currentSubtitleIndex}
            onMergeSubtitles={handleMergeSubtitles}
            onSplitSubtitle={handleSplitSubtitle}
            shouldShowTranslation={bilingual}
            getCursorPosition={getCursorPosition}
            triggerAiOptimize={trigger === 'polish'}
            triggerSplit={trigger === 'split'}
            onTriggerHandled={clearTrigger}
            onConvert={maybeChinese(file.sourceLanguage) || maybeChinese(file.targetLanguage) ? (conversion) => void convert(conversion) : undefined}
            onLocate={locate}
          />
          <SubtitleList
            subtitles={subtitles}
            currentIndex={currentSubtitleIndex}
            bilingual={bilingual}
            isFailed={isTranslationFailed}
            flags={flags}
            focusRow={focusRow}
            onSelect={handleSubtitleClick}
            onChange={handleSubtitleChange}
            onCursorChange={handleCursorPositionChange}
            onPolish={openTool('polish')}
            onSplit={openTool('split')}
            onMergeNext={(index) => handleMergeSubtitles(index, index + 2)}
            onDelete={handleDeleteSubtitle}
            onTimeChange={changeTime}
          />
        </section>

        {panelOpen && (
          <aside className="sheet editor-panel" data-glass="sheet" aria-label={t('quality.title')}>
            {videoPath && (
              <VideoPlayer
                videoPath={videoPath}
                playerRef={playerRef}
                lines={lines}
                currentTime={currentTime}
                duration={player.duration}
                isPlaying={player.isPlaying}
                playbackRate={player.playbackRate}
                togglePlay={player.togglePlay}
                handlePlaybackState={player.handlePlaybackState}
                goToNextSubtitle={player.goToNextSubtitle}
                goToPreviousSubtitle={player.goToPreviousSubtitle}
                handleTimeUpdate={player.handleTimeUpdate}
                handleLoadedMetadata={player.handleLoadedMetadata}
                handleRateChange={player.handleRateChange}
                setPlaybackRate={player.setPlaybackRate}
              />
            )}
            <QualityPanel
              quality={quality}
              subtitles={subtitles}
              sourceLanguage={sourceLanguage}
              targetLanguage={targetLanguage}
              bilingual={bilingual}
              canListen={Boolean(videoPath)}
              duration={player.duration}
              onChange={updateSubtitles}
              onLocate={locate}
              onLocateGap={locateGap}
              onAddCue={addCue}
              onSplit={openTool('split')}
              onMerge={(index) => handleMergeSubtitles(index, index + 2)}
            />
          </aside>
        )}
      </div>

      <Modal
        open={leaving}
        onClose={() => setLeaving(false)}
        title={t('proofread.editor.unsavedTitle')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="ghost" className="mr-auto" onClick={() => { setLeaving(false); discardChanges(); onBack(); }}>
              {t('proofread.editor.discardExit')}
            </Button>
            <Button onClick={() => setLeaving(false)}>{t('common.cancel')}</Button>
            <Button variant="primary" onClick={() => { setLeaving(false); void saveFiles().then((saved) => { if (saved) onBack(); }); }}>
              {t('proofread.editor.saveExit')}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-text-secondary">{t('proofread.editor.unsavedDesc')}</p>
      </Modal>
    </>
  );
}
