import { useCallback, useEffect, useState } from 'react';
import { Captions, CircleCheck, FileVideo, Trash2 } from 'lucide-react';
import type { ProofreadTask } from './types';
import { getProofreadTasks, persistProofreadTasks } from './ProofreadPage';
import { useToast } from '../../components/ui/Toast';
import { useI18n } from '../../lib/i18n';
import { formatWhen } from '../../lib/languages';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Notice } from '../../components/ui/Notice';

interface ProofreadTaskListProps {
  /** 变化时重新读取 */
  version: number;
  onLoadTask: (task: ProofreadTask) => void;
  onDeleted: (taskId: string) => void;
}

/** 最近校对：打开过的文件都在这里，点一下接着改。 */
export default function ProofreadTaskList({ version, onLoadTask, onDeleted }: ProofreadTaskListProps) {
  const { locale, t } = useI18n();
  const { showToast } = useToast();
  const [tasks, setTasks] = useState<ProofreadTask[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ProofreadTask | null>(null);

  const loadTasks = useCallback(async () => {
    setLoadError(false);
    try {
      const stored = await getProofreadTasks();
      setTasks([...stored].sort((a, b) => b.updatedAt - a.updatedAt));
    } catch (error) {
      console.error('Failed to load tasks:', error);
      setLoadError(true);
    }
  }, []);

  useEffect(() => { void loadTasks(); }, [loadTasks, version]);

  const handleDelete = async (taskId: string) => {
    try {
      const stored = await getProofreadTasks();
      await persistProofreadTasks(stored.filter((task) => task.id !== taskId));
      setPendingDelete(null);
      onDeleted(taskId);
      await loadTasks();
    } catch (error) {
      console.error('Failed to delete task:', error);
      showToast('error', t('proofread.tasks.deleteFailed'));
    }
  };

  if (loadError) {
    return (
      <Notice tone="danger" action={<Button size="sm" onClick={() => void loadTasks()}>{t('proofread.standalone.retry')}</Button>}>
        {t('proofread.tasks.loadFailed')}
      </Notice>
    );
  }
  if (tasks.length === 0) return null;

  return (
    <section aria-labelledby="proofread-recent">
      <h2 id="proofread-recent" className="list-title">{t('proofread.start.recent')}</h2>
      <ul className="list-group">
        {tasks.map((task) => {
          const done = task.items.filter((item) => item.status === 'completed').length;
          const finished = task.items.length > 0 && done === task.items.length;
          const Icon = task.items.some((item) => item.videoPath) ? FileVideo : Captions;
          return (
            <li key={task.id} className="list-row">
              {finished
                ? <CircleCheck size={17} className="flex-none text-success" aria-hidden="true" />
                : <Icon size={17} strokeWidth={1.75} className="flex-none text-text-tertiary" aria-hidden="true" />}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" title={task.name}>{task.name}</p>
                <p className="field-hint mt-0.5 tabular-nums">
                  {[
                    task.items.length > 1 || finished
                      ? t('proofread.start.progress', { done, total: task.items.length })
                      : '',
                    formatWhen(new Date(task.updatedAt).toISOString(), locale),
                  ].filter(Boolean).join(' · ')}
                </p>
              </div>
              <Button size="sm" onClick={() => onLoadTask(task)}>
                {t(finished ? 'proofread.tasks.view' : 'proofread.tasks.continue')}
              </Button>
              <button
                type="button"
                onClick={() => setPendingDelete(task)}
                className="toolbar-icon-btn -mx-1.5 hover:text-danger"
                title={t('proofread.tasks.delete')}
                aria-label={t('proofread.tasks.delete')}
              >
                <Trash2 size={15} />
              </button>
            </li>
          );
        })}
      </ul>

      <Modal
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        title={t('proofread.tasks.deleteModalTitle')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPendingDelete(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={() => pendingDelete && void handleDelete(pendingDelete.id)}>
              {t('proofread.tasks.deleteConfirm')}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-text-secondary">
          {t('proofread.tasks.deleteModalDesc', { name: pendingDelete?.name ?? '' })}
        </p>
      </Modal>
    </section>
  );
}
