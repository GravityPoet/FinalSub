import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ListChecks, Plus, RefreshCw, Search } from "lucide-react";
import { Page, PageToolbar } from "../components/PageToolbar";
import { Button } from "../components/ui/Button";
import { EmptyState } from "../components/ui/EmptyState";
import { Input } from "../components/ui/Input";
import { Modal } from "../components/ui/Modal";
import { Notice } from "../components/ui/Notice";
import { Segmented } from "../components/ui/Segmented";
import { useI18n, type TranslationKey } from "../lib/i18n";
import {
  approveTasks,
  cancelTask,
  deleteTask,
  deleteTasks,
  openPath,
  pauseTask,
  resumeTask,
  retryTask,
  revealItemInDir,
  type Task,
} from "../lib/tauri";
import { awaitsSubtitleReview } from "../lib/stages";
import { useTaskFeed } from "../lib/taskFeed";
import { useProofreadWorkspace } from "./proofread/workspace";
import { TaskLogModal } from "./tasks/TaskLogModal";
import { TaskRow, canDeleteTask, type TaskActions } from "./tasks/TaskRow";

type GroupId = "review" | "active" | "error" | "done";

/** 从上到下就是该先看什么：等你处理 → 正在跑 → 失败 → 做完的。 */
const GROUPS: Array<{ id: GroupId; statuses: string[]; heading: TranslationKey; filter: TranslationKey }> = [
  { id: "review", statuses: ["review"], heading: "tasks.groupReview", filter: "tasks.filterReview" },
  { id: "active", statuses: ["running", "pending", "paused"], heading: "tasks.filterActive", filter: "tasks.filterActive" },
  { id: "error", statuses: ["error", "cancelled"], heading: "tasks.filterError", filter: "tasks.filterError" },
  { id: "done", statuses: ["done"], heading: "tasks.filterDone", filter: "tasks.filterDone" },
];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function TasksPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { tasks, loaded, refreshing, error: loadError, refresh, apply, remove } = useTaskFeed();
  const { unsent, submitEdits, forgetTasks } = useProofreadWorkspace();
  const [filter, setFilter] = useState<GroupId | "all">("all");
  const [query, setQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [logTaskId, setLogTaskId] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [approvingIds, setApprovingIds] = useState<string[]>([]);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [actionError, setActionError] = useState("");

  const matching = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? tasks.filter((task) => `${task.media_name} ${task.media_path} ${task.id}`.toLowerCase().includes(needle))
      : tasks;
  }, [query, tasks]);
  const groups = GROUPS
    .filter((group) => filter === "all" || filter === group.id)
    .map((group) => ({ ...group, tasks: matching.filter((task) => group.statuses.includes(task.status)) }))
    .filter((group) => group.tasks.length > 0);

  const byId = new Map(tasks.map((task) => [task.id, task]));
  // 选中的任务可能已被删除或重新跑起来，只对仍然能操作的生效
  const selected = selectedIds.map((id) => byId.get(id)).filter((task): task is Task => Boolean(task && canDeleteTask(task)));
  const selectable = groups.flatMap((group) => group.tasks).filter(canDeleteTask);
  const selectedReviewIds = selected.filter((task) => task.status === "review").map((task) => task.id);
  const pendingDelete = (pendingDeleteIds ?? []).map((id) => byId.get(id)).filter((task): task is Task => Boolean(task));
  const unsentDeletes = pendingDelete.filter((task) => unsent.has(task.id)).length;

  useEffect(refresh, [refresh]);

  const leaveSelection = () => {
    setSelecting(false);
    setSelectedIds([]);
  };

  useEffect(() => {
    if (!selecting) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector('[aria-modal="true"]')) leaveSelection();
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [selecting]);

  const run = async (label: string, work: () => Promise<Task[] | void>) => {
    setActionError("");
    try {
      const updated = await work();
      if (updated) apply(updated);
    } catch (reason) {
      setActionError(errorMessage(reason));
      console.error(`Failed to ${label}`, reason);
    }
  };

  const approve = async (taskIds: string[]) => {
    if (taskIds.length === 0) return;
    setApprovingIds(taskIds);
    await run("approve task", async () => {
      const proofread = taskIds.filter((id) => { const task = byId.get(id); return task && awaitsSubtitleReview(task); });
      // 在校对页改过、还没提交的，连同修改一起交上去；有流水线的任务交上去就会自己接着跑
      const rest = new Set(taskIds);
      for (const id of proofread) if (await submitEdits(id) && byId.get(id)?.pipeline) rest.delete(id);
      const approved = rest.size > 0 ? await approveTasks([...rest]) : undefined;
      forgetTasks(proofread);
      return approved;
    });
    setApprovingIds([]);
    setSelectedIds((current) => current.filter((id) => !taskIds.includes(id)));
  };

  const askDelete = (taskIds: string[]) => {
    setDeleteError("");
    setPendingDeleteIds(taskIds);
  };

  const confirmDelete = async () => {
    if (!pendingDeleteIds?.length) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const deleted = pendingDeleteIds.length === 1
        ? [await deleteTask(pendingDeleteIds[0])]
        : await deleteTasks(pendingDeleteIds);
      remove(deleted);
      forgetTasks(deleted);
      setPendingDeleteIds(null);
      if (selecting) leaveSelection();
    } catch (reason) {
      setDeleteError(errorMessage(reason));
      console.error("Failed to delete task", reason);
    } finally {
      setDeleting(false);
    }
  };

  const actions: TaskActions = {
    pause: (id) => void run("pause task", async () => [await pauseTask(id)]),
    resume: (id) => void run("resume task", async () => [await resumeTask(id)]),
    cancel: (id) => void run("cancel task", async () => [await cancelTask(id)]),
    retry: (id) => void run("retry task", async () => [await retryTask(id)]),
    approve: (ids) => void approve(ids),
    remove: askDelete,
    showLogs: setLogTaskId,
    openFile: (path) => void run("open file", () => openPath(path)),
    reveal: (path) => void run("open directory", () => revealItemInDir(path)),
    go: navigate,
  };

  return (
    <Page testId="queue-page">
      <PageToolbar route="/tasks">
        {tasks.length > 0 && (
          <Button type="button" size="sm" variant="ghost" onClick={() => (selecting ? leaveSelection() : setSelecting(true))} aria-pressed={selecting}>
            <ListChecks size={15} />
            <span className="max-sm:sr-only">{t(selecting ? "tasks.selectDone" : "tasks.select")}</span>
          </Button>
        )}
        <button type="button" className="toolbar-icon-btn max-sm:hidden" onClick={refresh} aria-label={t("tasks.refresh")} title={t("tasks.refresh")}>
          <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} />
        </button>
        <Button type="button" size="sm" variant="primary" onClick={() => navigate("/")}>
          <Plus size={15} />
          {t("nav.tasks")}
        </Button>
      </PageToolbar>

      {tasks.length > 0 && (
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <Segmented
            className="segmented-scroll"
            label={t("tasks.title")}
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: <>{t("tasks.filterAll")} <span className="tabular-nums opacity-60">{tasks.length}</span></> },
              ...GROUPS.map((group) => ({
                value: group.id,
                label: <>{t(group.filter)} <span className="tabular-nums opacity-60">{tasks.filter((task) => group.statuses.includes(task.status)).length}</span></>,
              })),
            ]}
          />
          <div className="relative ml-auto w-60 max-sm:w-full">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-tertiary" />
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("tasks.searchPlaceholder")} aria-label={t("tasks.searchPlaceholder")} className="pl-8" />
          </div>
        </div>
      )}

      {actionError && <Notice tone="danger" className="mb-4">{actionError}</Notice>}
      {loadError && (
        <Notice
          tone="danger"
          className="mb-4"
          action={<Button type="button" size="sm" onClick={refresh} disabled={refreshing}>{t("tasks.retryLoad")}</Button>}
        >
          {t("tasks.loadFailed")}: {loadError}
        </Notice>
      )}

      {!loaded ? (
        <p className="py-20 text-center text-sm text-text-tertiary">{t("tasks.loading")}</p>
      ) : tasks.length === 0 && !loadError ? (
        <EmptyState
          title={t("tasks.noTasks")}
          description={t("tasks.noTasksDesc")}
          action={<Button type="button" variant="primary" onClick={() => navigate("/")}><Plus size={15} />{t("nav.tasks")}</Button>}
        />
      ) : groups.length === 0 && tasks.length > 0 ? (
        <EmptyState title={t("tasks.noMatchingTasks")} />
      ) : (
        <div className="queue space-y-7">
          {groups.map((group) => (
            <section key={group.id} aria-labelledby={`task-group-${group.id}`}>
              <div className="flex items-start justify-between gap-3">
                <h2 id={`task-group-${group.id}`} className={`list-title ${group.id === "review" ? "text-warning" : ""}`}>
                  {t(group.heading)}
                  <span className="font-normal tabular-nums text-text-tertiary">{group.tasks.length}</span>
                </h2>
                {group.id === "done" && !selecting && (
                  <button type="button" className="text-link text-[13px]" onClick={() => askDelete(group.tasks.map((task) => task.id))}>
                    {t("tasks.clearCompleted")}
                  </button>
                )}
              </div>
              <ul className="list-group">
                {group.tasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    expanded={expandedId === task.id}
                    onToggle={() => setExpandedId((current) => (current === task.id ? null : task.id))}
                    selecting={selecting}
                    selected={selectedIds.includes(task.id)}
                    onSelect={() => setSelectedIds((current) => (current.includes(task.id) ? current.filter((id) => id !== task.id) : [...current, task.id]))}
                    approving={approvingIds.includes(task.id)}
                    unsent={unsent.has(task.id)}
                    actions={actions}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {selecting && (
        <div className="selection-bar" role="toolbar" aria-label={t("tasks.select")}>
          <span className="text-[13px] font-medium tabular-nums">{t("tasks.selectedCount", { count: selected.length })}</span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setSelectedIds(selected.length === selectable.length ? [] : selectable.map((task) => task.id))}
          >
            {t(selected.length === selectable.length && selectable.length > 0 ? "tasks.selectNone" : "tasks.selectAll")}
          </Button>
          <span className="toolbar-divider" aria-hidden="true" />
          <Button type="button" size="sm" disabled={selectedReviewIds.length === 0 || approvingIds.length > 0} onClick={() => void approve(selectedReviewIds)}>
            {t("tasks.approveSelected", { count: selectedReviewIds.length })}
          </Button>
          <Button type="button" size="sm" variant="danger" disabled={selected.length === 0} onClick={() => askDelete(selected.map((task) => task.id))}>
            {t("tasks.deleteSelected", { count: selected.length })}
          </Button>
        </div>
      )}

      <Modal
        open={Boolean(pendingDeleteIds)}
        onClose={() => setPendingDeleteIds(null)}
        disableClose={deleting}
        titleId="delete-task-title"
        title={t("tasks.deleteModalTitle", { count: pendingDeleteIds?.length ?? 0 })}
        closeLabel={t("common.close")}
        footer={(
          <>
            <Button type="button" onClick={() => setPendingDeleteIds(null)} disabled={deleting}>{t("common.cancel")}</Button>
            <Button type="button" variant="danger" onClick={() => void confirmDelete()} disabled={deleting}>
              {t(deleting ? "tasks.deleting" : "tasks.deleteModalConfirm")}
            </Button>
          </>
        )}
      >
        <p className="text-sm text-text-secondary">{t("tasks.deleteModalDesc")}</p>
        {pendingDelete.length > 0 && (
          <ul className="mt-3 text-[13px] font-medium">
            {pendingDelete.slice(0, 3).map((task) => <li key={task.id} className="truncate">{task.media_name}</li>)}
            {pendingDelete.length > 3 && <li className="font-normal text-text-tertiary">{t("tasks.andMore", { count: pendingDelete.length - 3 })}</li>}
          </ul>
        )}
        {unsentDeletes > 0 && <Notice tone="warning" className="mt-3">{t("tasks.deleteUnsent", { count: unsentDeletes })}</Notice>}
        {deleteError && <Notice tone="danger" className="mt-3">{deleteError}</Notice>}
      </Modal>

      <TaskLogModal task={logTaskId ? byId.get(logTaskId) ?? null : null} onClose={() => setLogTaskId(null)} />
    </Page>
  );
}
