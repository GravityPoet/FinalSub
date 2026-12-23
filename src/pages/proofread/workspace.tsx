import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import type { PendingFile } from './proofreadUtils';
import type { Subtitle, SubtitleDraft } from './useStandaloneSubtitles';
import { publishTaskReview, type QualityCue } from '../../lib/tauri';
import { useTaskFeed } from '../../lib/taskFeed';
import { useWorkspaceDraft } from '../../lib/workspaceDraft';

export type WorkflowStage = 'import' | 'list' | 'edit';

export interface ProofreadWorkspace {
  /** 旧版本的标签页状态，只为读得懂旧草稿而保留 */
  activeTab: 'new' | 'history'; stage: WorkflowStage; pendingFiles: PendingFile[];
  currentEditIndex: number; savedTaskId: string | null; taskName: string; importType: 'video' | 'subtitle';
}
const emptyWorkspace: ProofreadWorkspace = { activeTab: 'new', stage: 'import', pendingFiles: [], currentEditIndex: -1, savedTaskId: null, taskName: '', importType: 'video' };

function isSubtitleDraft(value: unknown): value is SubtitleDraft {
  if (!value || typeof value !== 'object') return false;
  const data = value as Partial<SubtitleDraft>;
  const cues = (items: unknown): items is Subtitle[] => Array.isArray(items) && items.every((cue) => cue && typeof cue.id === 'string' && typeof cue.startEndTime === 'string' && Array.isArray(cue.content) && cue.content.every((line: unknown) => typeof line === 'string') && (cue.sourceContent === undefined || typeof cue.sourceContent === 'string') && (cue.targetContent === undefined || typeof cue.targetContent === 'string'));
  return cues(data.subtitles) && cues(data.lastSavedSubtitles) && typeof data.dirty === 'boolean' && !!data.originalContents && typeof data.originalContents === 'object' && Object.values(data.originalContents).every((text) => typeof text === 'string');
}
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

/** 去掉一部分文件；正开着的那份也在其中，就回到校对首页 */
function without(workspace: ProofreadWorkspace, drop: (file: PendingFile) => boolean): ProofreadWorkspace {
  if (!workspace.pendingFiles.some(drop)) return workspace;
  const open = workspace.stage === 'edit' ? workspace.pendingFiles[workspace.currentEditIndex] : undefined;
  const pendingFiles = workspace.pendingFiles.filter((file) => !drop(file));
  const currentEditIndex = open ? pendingFiles.indexOf(open) : -1;
  return { ...workspace, pendingFiles, currentEditIndex, stage: open && currentEditIndex < 0 ? 'import' : workspace.stage };
}

/** 提交给后端的校对稿 */
export const reviewCues = (subtitles: Subtitle[], bilingual: boolean): QualityCue[] => subtitles.map((cue) => ({
  start_ms: Math.round((cue.startTimeInSeconds || 0) * 1000),
  end_ms: Math.round((cue.endTimeInSeconds || 0) * 1000),
  source: cue.sourceContent ?? cue.content.join('\n'),
  target: bilingual ? cue.targetContent ?? '' : null,
}));

type ProofreadWorkspaceStore = ReturnType<typeof useWorkspaceDraft<ProofreadWorkspace>> & {
  /** 改过、还没提交的队列任务，按任务 id 查 */
  unsent: ReadonlyMap<string, PendingFile>;
  /** 把没提交的修改写回任务；没有要写的就返回 false */
  submitEdits: (taskId: string) => Promise<boolean>;
  /** 任务已经放行或删除，这里的副本不用留了 */
  forgetTasks: (taskIds: string[]) => void;
};

const ProofreadWorkspaceContext = createContext<ProofreadWorkspaceStore | undefined>(undefined);

/** 校对工作区放在外壳这一层：队列页放行、删除任务时，也要知道校对页手上有没有没提交的修改。 */
export function ProofreadWorkspaceProvider({ children }: { children: ReactNode }) {
  const { tasks, loaded, refreshing, error: feedError } = useTaskFeed();
  const { draft, setDraft, ready, error, retry, flush } = useWorkspaceDraft('proofread', emptyWorkspace, validWorkspace);
  const { pendingFiles } = draft;

  const unsent = useMemo(
    () => new Map(pendingFiles.flatMap((file) => (file.originTaskId && file.draft?.dirty ? [[file.originTaskId, file] as const] : []))),
    [pendingFiles],
  );
  const forgetTasks = useCallback(
    (taskIds: string[]) => setDraft((previous) => without(previous, (file) => taskIds.includes(file.originTaskId ?? ''))),
    [setDraft],
  );
  const submitEdits = useCallback(async (taskId: string) => {
    const file = unsent.get(taskId);
    if (!file?.draft) return false;
    await publishTaskReview(taskId, reviewCues(file.draft.subtitles, Boolean(file.selectedTarget)), file.draft.reviewVersion ?? file.originTaskVersion ?? '');
    forgetTasks([taskId]);
    return true;
  }, [forgetTasks, unsent]);

  // 任务已经不在队列里，这里的副本也就提交不了了。没改过的直接清掉；改过的留着，还能导出
  useEffect(() => {
    if (!ready || !loaded || refreshing || feedError) return;
    const known = new Set(tasks.map((task) => task.id));
    setDraft((previous) => without(previous, (file) => Boolean(file.originTaskId && !known.has(file.originTaskId) && !file.draft?.dirty)));
  }, [feedError, loaded, ready, refreshing, setDraft, tasks]);

  const store = useMemo(
    () => ({ draft, setDraft, ready, error, retry, flush, unsent, submitEdits, forgetTasks }),
    [draft, error, flush, forgetTasks, ready, retry, setDraft, submitEdits, unsent],
  );
  return <ProofreadWorkspaceContext.Provider value={store}>{children}</ProofreadWorkspaceContext.Provider>;
}

export function useProofreadWorkspace(): ProofreadWorkspaceStore {
  const store = useContext(ProofreadWorkspaceContext);
  if (!store) throw new Error('useProofreadWorkspace must be used within ProofreadWorkspaceProvider');
  return store;
}
