import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { TASK_DELETED_EVENT, TASK_UPDATED_EVENT, listTasks, type Task, type TaskDeletedPayload } from "./tauri";
import { useTauriEvent } from "./useTauriEvent";

interface TaskFeed {
  /** 新的在前 */
  tasks: Task[];
  loaded: boolean;
  refreshing: boolean;
  error: string;
  refresh: () => void;
  /** 操作接口会直接返回更新后的任务，先放进列表，不用等后台事件 */
  apply: (tasks: Task[]) => void;
  remove: (taskIds: string[]) => void;
}

const noop = () => undefined;
const TaskFeedContext = createContext<TaskFeed>({
  tasks: [],
  loaded: false,
  refreshing: false,
  error: "",
  refresh: noop,
  apply: noop,
  remove: noop,
});

function merge(current: Task[], incoming: Task[]): Task[] {
  const byId = new Map(current.map((task) => [task.id, task]));
  for (const task of incoming) byId.set(task.id, task);
  return [...byId.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/** 侧栏徽标、任务动态、队列页、校对/配音/合成页的“来自队列”共用这一份任务列表。 */
export function TaskFeedProvider({ children }: { children: ReactNode }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(() => {
    setRefreshing(true);
    setError("");
    listTasks()
      .then((next) => setTasks(merge([], next)))
      .catch((reason) => {
        setError(reason instanceof Error ? reason.message : String(reason));
        console.error("Failed to load tasks", reason);
      })
      .finally(() => {
        setLoaded(true);
        setRefreshing(false);
      });
  }, []);

  const apply = useCallback((incoming: Task[]) => setTasks((current) => merge(current, incoming)), []);
  const remove = useCallback((taskIds: string[]) => {
    setTasks((current) => current.filter((task) => !taskIds.includes(task.id)));
  }, []);

  useEffect(refresh, [refresh]);
  useTauriEvent<Task>(TASK_UPDATED_EVENT, (payload) => apply([payload]));
  useTauriEvent<TaskDeletedPayload>(TASK_DELETED_EVENT, (payload) => remove([payload.task_id]));

  const value = useMemo(
    () => ({ tasks, loaded, refreshing, error, refresh, apply, remove }),
    [apply, error, loaded, refresh, refreshing, remove, tasks],
  );
  return <TaskFeedContext.Provider value={value}>{children}</TaskFeedContext.Provider>;
}

export function useTaskFeed(): TaskFeed {
  return useContext(TaskFeedContext);
}
