import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import ProofreadImport from './ProofreadImport';
import ProofreadFileList from './ProofreadFileList';
import ProofreadEditor from './ProofreadEditor';
import type { ProofreadTask } from './types';
import { loadPendingFileFromItem, pendingFileToSaveFormat, type PendingFile } from './proofreadUtils';
import { isSubtitleDraft, type SubtitleDraft } from './useStandaloneSubtitles';
import { Page } from '../../components/PageToolbar';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Notice } from '../../components/ui/Notice';
import { useI18n } from '../../lib/i18n';
import { getTaskReviewSource, loadProofreadTasks, saveProofreadTasks } from '../../lib/tauri';
import { useWorkspaceDraft } from '../../lib/workspaceDraft';

type WorkflowStage = 'import' | 'list' | 'edit';

export async function getProofreadTasks(): Promise<ProofreadTask[]> {
  const raw = await loadProofreadTasks();
  if (!raw || raw.trim() === '') return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error('Invalid proofread task history format');
  }
  return parsed as ProofreadTask[];
}

export async function persistProofreadTasks(tasks: ProofreadTask[]): Promise<void> {
  await saveProofreadTasks(JSON.stringify(tasks));
}

interface ProofreadWorkspace {
  /** 旧版本的标签页状态，只为读得懂旧草稿而保留 */
  activeTab: 'new' | 'history'; stage: WorkflowStage; pendingFiles: PendingFile[];
  currentEditIndex: number; savedTaskId: string | null; taskName: string; importType: 'video' | 'subtitle';
}
const emptyWorkspace: ProofreadWorkspace = { activeTab: 'new', stage: 'import', pendingFiles: [], currentEditIndex: -1, savedTaskId: null, taskName: '', importType: 'video' };
function validWorkspace(value: unknown): value is ProofreadWorkspace {
  if (!value || typeof value !== 'object') return false;
  const data = value as Partial<ProofreadWorkspace>;
  return (data.activeTab === 'new' || data.activeTab === 'history') && ['import', 'list', 'edit'].includes(data.stage ?? '')
    && typeof data.taskName === 'string' && (data.savedTaskId === null || typeof data.savedTaskId === 'string')
    && (data.importType === 'video' || data.importType === 'subtitle') && Number.isInteger(data.currentEditIndex)
    && Array.isArray(data.pendingFiles) && data.pendingFiles.every((file) => file && typeof file.id === 'string' && typeof file.fileName === 'string' && Array.isArray(file.detectedSubtitles)
      && (file.draft === undefined || isSubtitleDraft(file.draft)))
    && (data.stage !== 'edit' || (data.currentEditIndex! >= 0 && data.currentEditIndex! < data.pendingFiles.length));
}

const stem = (name: string | undefined) => name?.replace(/\.[^.]+$/, '') ?? '';

/** 只有一个文件而且字幕已经配好，直接进编辑，不用再过一遍清单 */
const opensDirectly = (files: PendingFile[]) => files.length === 1 && Boolean(files[0].selectedSource);
const started = (file: PendingFile): PendingFile => (file.status === 'pending' ? { ...file, status: 'proofreading' } : file);

/**
 * 工作区里有两类文件：队列任务送来等校对的（带 originTaskId），和用户自己打开的。
 * 两类互不影响：打开新文件只替换后者，自动存进“最近校对”的也只有后者。
 */
export default function ProofreadPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const active = pathname === '/proofread';
  const originTaskId = active ? params.get('task') : null;
  const { draft: workspace, setDraft, ready, error: workspaceError, retry } = useWorkspaceDraft('proofread', emptyWorkspace, validWorkspace);
  const { stage, pendingFiles, currentEditIndex, savedTaskId, taskName, importType } = workspace;
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState('');
  const [historyVersion, setHistoryVersion] = useState(0);
  /** 打开别的文件会丢掉未保存的修改时，先停在这里问一句 */
  const [blocked, setBlocked] = useState<{ file: PendingFile; proceed: () => void } | null>(null);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const ownFiles = useMemo(() => pendingFiles.filter((file) => !file.originTaskId), [pendingFiles]);
  const queueDraftIds = useMemo(
    () => pendingFiles.filter((file) => file.originTaskId && file.draft?.dirty).map((file) => file.originTaskId as string),
    [pendingFiles],
  );
  const patch = useCallback((update: Partial<ProofreadWorkspace>) => setDraft((previous) => ({ ...previous, ...update })), [setDraft]);

  useEffect(() => {
    if (!ready || !originTaskId) return;
    const cached = workspaceRef.current.pendingFiles.findIndex((file) => file.originTaskId === originTaskId && file.draft);
    if (cached >= 0) { patch({ currentEditIndex: cached, stage: 'edit' }); return; }
    let current = true;
    setOpenError('');
    setOpening(true);
    getTaskReviewSource(originTaskId).then((source) => {
      if (!current) return;
      const file: PendingFile = {
        id: originTaskId, originTaskId, originTaskVersion: source.version, reviewSourceContent: source.source_content, reviewTargetContent: source.target_content || undefined,
        fileName: (source.media_path || source.source_path).split(/[\\/]/).pop() || '', videoPath: source.media_path || undefined,
        selectedSource: source.source_path, selectedTarget: source.target_path || undefined, sourceLanguage: source.source_language, targetLanguage: source.target_language,
        detectedSubtitles: [], status: 'proofreading',
      };
      setDraft((previous) => ({
        ...previous, stage: 'edit', currentEditIndex: 0,
        pendingFiles: [file, ...previous.pendingFiles.filter((item) => item.originTaskId !== originTaskId)],
      }));
    }).catch((error) => { if (current) setOpenError(String(error)); })
      .finally(() => { if (current) setOpening(false); });
    return () => { current = false; };
  }, [originTaskId, ready, patch, setDraft]);

  // 地址里的任务参数用完就清掉，否则再点同一个任务不会重新打开
  const leaveEditor = useCallback((nextStage: WorkflowStage) => {
    patch({ currentEditIndex: -1, stage: nextStage });
    if (originTaskId) navigate('/proofread', { replace: true });
  }, [navigate, originTaskId, patch]);

  const guardUnsaved = useCallback((proceed: () => void) => {
    const file = workspaceRef.current.pendingFiles.find((item) => !item.originTaskId && item.draft?.dirty);
    if (file) setBlocked({ file, proceed });
    else proceed();
  }, []);

  const openFiles = useCallback((files: PendingFile[], options: { type: 'video' | 'subtitle'; name: string; taskId: string | null }) => {
    setDraft((previous) => {
      const queued = previous.pendingFiles.filter((file) => file.originTaskId);
      const direct = opensDirectly(files);
      return {
        ...previous,
        pendingFiles: [...queued, ...(direct ? files.map(started) : files)],
        savedTaskId: options.taskId ?? crypto.randomUUID(),
        taskName: options.name,
        importType: options.type,
        stage: direct ? 'edit' : 'list',
        currentEditIndex: direct ? queued.length : -1,
      };
    });
  }, [setDraft]);

  const handleImportComplete = useCallback((files: PendingFile[], type: 'video' | 'subtitle') => {
    // 只有字幕时 fileName 已经去掉扩展名，再去一次会把 demo.en 变成 demo
    const name = files[0]?.videoPath ? stem(files[0].fileName) : files[0]?.fileName ?? '';
    guardUnsaved(() => openFiles(files, { type, name, taskId: null }));
  }, [guardUnsaved, openFiles]);

  const startProofread = useCallback((id: string) => {
    setDraft((previous) => ({
      ...previous,
      stage: 'edit',
      currentEditIndex: previous.pendingFiles.findIndex((file) => file.id === id),
      pendingFiles: previous.pendingFiles.map((file) => (file.id === id ? started(file) : file)),
    }));
  }, [setDraft]);

  const handleLoadTask = useCallback((task: ProofreadTask) => {
    // 就是手上这一份，接着用，不重新读盘
    const inHand = task.id === workspaceRef.current.savedTaskId ? workspaceRef.current.pendingFiles.filter((file) => !file.originTaskId) : [];
    if (inHand.length > 0) {
      if (opensDirectly(inHand)) startProofread(inHand[0].id);
      else patch({ stage: 'list' });
      return;
    }
    guardUnsaved(() => {
      setOpening(true);
      setOpenError('');
      Promise.all(task.items.map(loadPendingFileFromItem))
        .then((files) => openFiles(files, { type: task.items.some((item) => item.videoPath) ? 'video' : 'subtitle', name: task.name, taskId: task.id }))
        .catch((error) => setOpenError(String(error)))
        .finally(() => setOpening(false));
    });
  }, [guardUnsaved, openFiles, patch, startProofread]);

  const updateFile = useCallback((id: string, updates: Partial<PendingFile>) => {
    setDraft((previous) => ({
      ...previous,
      pendingFiles: previous.pendingFiles.map((file) => {
        if (file.id !== id) return file;
        const pathsChanged = ('selectedSource' in updates && updates.selectedSource !== file.selectedSource) || ('selectedTarget' in updates && updates.selectedTarget !== file.selectedTarget);
        return { ...file, ...updates, ...(pathsChanged ? { draft: undefined } : {}) };
      }),
    }));
  }, [setDraft]);

  const finishFile = useCallback((id: string) => {
    updateFile(id, { status: 'completed' });
    leaveEditor('list');
  }, [leaveEditor, updateFile]);

  /** 队列任务通过后就不归校对页管了，回队列看它继续往下走 */
  const releaseTask = useCallback((id: string) => {
    setDraft((previous) => ({
      ...previous, stage: 'import', currentEditIndex: -1,
      pendingFiles: previous.pendingFiles.filter((file) => file.id !== id),
    }));
    navigate('/tasks');
  }, [navigate, setDraft]);

  const forgetOwnFiles = useCallback((taskId: string) => {
    setDraft((previous) => (previous.savedTaskId === taskId
      ? { ...previous, savedTaskId: null, taskName: '', pendingFiles: previous.pendingFiles.filter((file) => file.originTaskId) }
      : previous));
  }, [setDraft]);

  // 打开过的文件自动进“最近校对”；只在清单内容真的变化时写盘，改字不会触发
  const historyEntry = useMemo(
    () => (savedTaskId && ownFiles.length > 0 ? JSON.stringify({ id: savedTaskId, name: taskName, items: ownFiles.map(pendingFileToSaveFormat) }) : ''),
    [ownFiles, savedTaskId, taskName],
  );
  useEffect(() => {
    if (!ready || !historyEntry) return;
    const timer = setTimeout(() => {
      void (async () => {
        const entry = JSON.parse(historyEntry) as Pick<ProofreadTask, 'id' | 'name' | 'items'>;
        const tasks = await getProofreadTasks();
        const existing = tasks.find((task) => task.id === entry.id);
        if (existing && existing.name === entry.name && JSON.stringify(existing.items) === JSON.stringify(entry.items)) return;
        const now = Date.now();
        const next: ProofreadTask = {
          createdAt: now, currentItemIndex: 0, ...existing, ...entry,
          name: entry.name || stem(entry.items[0]?.videoPath?.split(/[\\/]/).pop()) || t('proofread.unnamedTask'),
          updatedAt: now,
          status: entry.items.every((item) => item.status === 'completed') ? 'completed' : 'in_progress',
        };
        await persistProofreadTasks([next, ...tasks.filter((task) => task.id !== entry.id)]);
        setHistoryVersion((version) => version + 1);
      })().catch((error) => console.error('Failed to save proofread history', error));
    }, 500);
    return () => clearTimeout(timer);
  }, [historyEntry, ready, t]);

  if (!ready) {
    return (
      <Page>
        {workspaceError ? (
          <Notice tone="danger" action={<Button size="sm" onClick={retry}>{t('common.retry')}</Button>}>
            {t('workspace.loadFailed')} {workspaceError}
          </Notice>
        ) : <p className="text-text-secondary">{t('home.loading')}</p>}
      </Page>
    );
  }

  const currentFile = stage === 'edit' ? pendingFiles[currentEditIndex] : undefined;
  return (
    <>
      <div className="flex h-full min-h-0 flex-col">
        {workspaceError && <Notice tone="danger" className="m-3">{t('workspace.saveFailed')} {workspaceError}</Notice>}
        <div className="min-h-0 flex-1">
          {opening ? (
            <div className="grid h-full place-items-center text-text-secondary">
              <LoaderCircle size={26} className="animate-spin" aria-label={t('home.loading')} />
            </div>
          ) : currentFile ? (
            <ProofreadEditor
              key={currentFile.id}
              active={active}
              file={currentFile}
              onDraftChange={(draft: SubtitleDraft) => updateFile(currentFile.id, { draft })}
              onMarkComplete={() => finishFile(currentFile.id)}
              onReleased={() => releaseTask(currentFile.id)}
              onBack={() => leaveEditor(currentFile.originTaskId || ownFiles.length === 0 ? 'import' : 'list')}
            />
          ) : stage !== 'import' && ownFiles.length > 0 ? (
            <ProofreadFileList
              active={active}
              files={ownFiles}
              taskName={taskName}
              importType={importType}
              onTaskNameChange={(name) => patch({ taskName: name })}
              onStartProofread={startProofread}
              onUpdateFile={updateFile}
              onRemoveFile={(id) => setDraft((previous) => ({ ...previous, pendingFiles: previous.pendingFiles.filter((file) => file.id !== id) }))}
              onAddFiles={(files) => setDraft((previous) => ({ ...previous, pendingFiles: [...previous.pendingFiles, ...files] }))}
              onBack={() => patch({ stage: 'import' })}
            />
          ) : (
            <ProofreadImport
              active={active}
              error={openError}
              onDismissError={() => { setOpenError(''); if (originTaskId) navigate('/proofread', { replace: true }); }}
              queueDraftIds={queueDraftIds}
              historyVersion={historyVersion}
              onImportComplete={handleImportComplete}
              onLoadTask={handleLoadTask}
              onTaskDeleted={forgetOwnFiles}
            />
          )}
        </div>
      </div>

      <Modal
        open={blocked !== null}
        onClose={() => setBlocked(null)}
        title={t('proofread.replace.title')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="ghost" onClick={() => { const proceed = blocked?.proceed; setBlocked(null); proceed?.(); }}>
              {t('proofread.replace.discard')}
            </Button>
            <Button variant="primary" onClick={() => { const id = blocked?.file.id; setBlocked(null); if (id) startProofread(id); }}>
              {t('proofread.replace.goSave')}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-text-secondary">{t('proofread.replace.desc', { name: blocked?.file.fileName ?? '' })}</p>
      </Modal>
    </>
  );
}
