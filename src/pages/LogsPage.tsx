import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLoaderData } from "react-router-dom";
import { ArrowDown, CircleAlert, Copy, MoreHorizontal, RefreshCw, ScrollText, Trash2, TriangleAlert } from "lucide-react";
import { PageToolbar } from "../components/PageToolbar";
import { ActionMenu } from "../components/ui/ActionMenu";
import { Button } from "../components/ui/Button";
import { EmptyState } from "../components/ui/EmptyState";
import { Select } from "../components/ui/Input";
import { Modal } from "../components/ui/Modal";
import { Segmented } from "../components/ui/Segmented";
import { useToast } from "../components/ui/Toast";
import { useI18n } from "../lib/i18n";
import { dayKey } from "../lib/languages";
import { clearLogs, getLogDates, getLogs, listTasks, type LogEntry, type Task } from "../lib/tauri";
import { reasonText } from "../lib/useProblem";
import { useTauriEvent } from "../lib/useTauriEvent";

type LevelFilter = "all" | "error" | "warn";

const LIMITS = [100, 200, 500];

function clock(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : date.toLocaleTimeString("en-GB");
}

/** 换到这一页之前先读好的内容；没读到的进来以后会再读一次并说明原因 */
export async function firstLook() {
  const [entries, dates, tasks] = await Promise.all([
    getLogs({ date: dayKey(), limit: LIMITS[0] }).catch((): LogEntry[] => []),
    getLogDates().catch((): string[] => []),
    listTasks().catch((): Task[] => []),
  ]);
  return { entries, dates, tasks };
}

export default function LogsPage() {
  const { t, locale } = useI18n();
  const { showToast } = useToast();
  const today = dayKey();
  const first = useLoaderData<Awaited<ReturnType<typeof firstLook>>>();
  const { tasks } = first;
  const [entries, setEntries] = useState(first.entries);
  const [dates, setDates] = useState(first.dates);
  const [date, setDate] = useState(today);
  const [level, setLevel] = useState<LevelFilter>("all");
  const [limit, setLimit] = useState(LIMITS[0]);
  const [taskId, setTaskId] = useState("");
  const [loadError, setLoadError] = useState("");
  /** 准备清空的范围：某个任务，或全部 */
  const [clearing, setClearing] = useState<{ taskId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  /** 往上翻着看时来了新日志，不抢滚动，只提示一声 */
  const [behind, setBehind] = useState(false);
  const request = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  const taskNames = useMemo(() => new Map(tasks.map((task) => [task.id, task.media_name])), [tasks]);
  const days = useMemo(() => [...new Set([today, ...dates])].sort().reverse(), [dates, today]);
  const dayName = (day: string) => day === today
    ? t("logs.today")
    : new Date(`${day}T00:00`).toLocaleDateString(locale, { month: "short", day: "numeric", weekday: "short" });

  const loadDates = useCallback(() => { getLogDates().then(setDates).catch(console.error); }, []);
  const load = useCallback(async () => {
    const revision = ++request.current;
    setLoadError("");
    following.current = true;
    setBehind(false);
    try {
      const found = await getLogs({ date, limit, levels: level === "all" ? undefined : [level], task_id: taskId || undefined });
      if (request.current === revision) setEntries(found);
    } catch (reason) {
      if (request.current === revision) setLoadError(reasonText(reason));
    }
  }, [date, level, limit, taskId]);

  // 刚进来时也再读一次：从读好到换页之间可能又来了新日志
  useEffect(() => { void load(); }, [load]);

  useTauriEvent<LogEntry>("new-log", (entry) => {
    if (date !== today || (level !== "all" && entry.level !== level) || (taskId && entry.task_id !== taskId)) return;
    setEntries((current) => [...current, entry].slice(-limit));
    if (!following.current) setBehind(true);
  });

  const toLatest = () => {
    following.current = true;
    setBehind(false);
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  };
  useLayoutEffect(() => {
    if (following.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [entries]);

  const copy = () => {
    const text = entries.map((entry) => `[${entry.timestamp}] [${entry.level}] ${entry.message}`).join("\n");
    navigator.clipboard.writeText(text)
      .then(() => showToast("success", t("logs.copied", { count: entries.length })))
      .catch((reason) => showToast("error", t("logs.copyFailed", { reason: reasonText(reason) })));
  };

  const clear = async (target: { taskId: string }) => {
    setBusy(true);
    try {
      await clearLogs(target.taskId || undefined);
      showToast("success", t("logs.cleared"));
      setClearing(null);
      loadDates();
      if (!target.taskId && date !== today) setDate(today);
      else await load();
    } catch (reason) {
      showToast("error", t("logs.clearFailed", { reason: reasonText(reason) }));
    } finally {
      setBusy(false);
    }
  };

  const filtered = level !== "all" || taskId !== "";

  return (
    <section className="sheet log-sheet" data-glass="sheet" data-testid="logs-page">
      <PageToolbar route="/logs">
        <Button size="sm" disabled={entries.length === 0} onClick={copy}><Copy size={14} /><span className="max-sm:sr-only">{t("logs.copy")}</span></Button>
        <ActionMenu
          label={t("tasks.moreActions")}
          items={[
            { label: t("logs.refresh"), icon: <RefreshCw size={14} />, action: () => { loadDates(); void load(); } },
            ...(taskId ? [{ label: t("logs.clearTask"), icon: <Trash2 size={14} />, tone: "danger" as const, separated: true, action: () => setClearing({ taskId }) }] : []),
            { label: t("logs.clearAll"), icon: <Trash2 size={14} />, tone: "danger", separated: !taskId, disabled: dates.length === 0 && entries.length === 0, action: () => setClearing({ taskId: "" }) },
          ]}
        >
          <MoreHorizontal size={16} />
        </ActionMenu>
      </PageToolbar>

      <div className="log-filters">
        <Segmented
          label={t("logs.level")}
          value={level}
          onChange={setLevel}
          options={(["all", "warn", "error"] as const).map((value) => ({ value, label: t(`logs.level.${value}`), testId: `logs-level-${value}` }))}
        />
        <Select aria-label={t("logs.taskFilter")} className="log-filter-task !w-auto" value={taskId} onChange={(event) => setTaskId(event.target.value)} data-testid="logs-task">
          <option value="">{t("logs.allTasks")}</option>
          {tasks.map((task) => <option key={task.id} value={task.id}>{task.media_name}</option>)}
        </Select>
        <Select aria-label={t("logs.date")} className="!w-auto" value={date} onChange={(event) => setDate(event.target.value)} data-testid="logs-date">
          {days.map((day) => <option key={day} value={day}>{dayName(day)}</option>)}
        </Select>
        <Select aria-label={t("logs.limit")} className="!w-auto" value={limit} onChange={(event) => setLimit(Number(event.target.value))} data-testid="logs-limit">
          {LIMITS.map((count) => <option key={count} value={count}>{t("logs.recent", { count })}</option>)}
        </Select>
      </div>

      <div
        ref={list}
        className="log-scroll"
        data-testid="logs-list"
        onScroll={({ currentTarget: box }) => {
          following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 32;
          if (following.current) setBehind(false);
        }}
      >
        {loadError ? (
          <EmptyState
            icon={<CircleAlert size={28} className="text-danger" />}
            title={t("logs.loadFailed")}
            description={loadError}
            action={<Button onClick={() => void load()}>{t("common.retry")}</Button>}
          />
        ) : entries.length > 0 ? (
          <ol>
            {entries.map((entry, index) => (
              <li key={`${entry.timestamp}-${index}`} className="log-row" data-level={entry.level}>
                <time dateTime={entry.timestamp}>{clock(entry.timestamp)}</time>
                {entry.level === "error" ? <CircleAlert size={14} role="img" aria-label={t("logs.level.error")} />
                  : entry.level === "warn" ? <TriangleAlert size={14} role="img" aria-label={t("logs.level.warn")} />
                  : <span />}
                <p>{entry.message}</p>
                <span className="log-row-task" title={entry.task_id ?? undefined}>{entry.task_id ? taskNames.get(entry.task_id) ?? t("logs.goneTask") : t("logs.system")}</span>
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState
            icon={<ScrollText size={28} />}
            title={t(filtered ? "logs.noMatch" : "logs.empty")}
            description={t("logs.emptyHint")}
            action={filtered ? <Button onClick={() => { setLevel("all"); setTaskId(""); }}>{t("logs.showAll")}</Button> : undefined}
          />
        )}
      </div>
      {behind && <Button variant="primary" size="sm" className="log-latest" onClick={toLatest}><ArrowDown size={14} />{t("logs.newBelow")}</Button>}

      <Modal
        open={clearing !== null}
        onClose={() => setClearing(null)}
        title={t(clearing?.taskId ? "logs.clearTaskTitle" : "logs.clearAllTitle", { name: taskNames.get(clearing?.taskId ?? "") ?? "" })}
        titleId="clear-logs-title"
        hideCloseButton
        disableClose={busy}
        size="sm"
        footer={(
          <>
            <Button disabled={busy} onClick={() => setClearing(null)}>{t("common.cancel")}</Button>
            <Button variant="danger" disabled={busy} data-testid="logs-clear-confirm" onClick={() => { if (clearing) void clear(clearing); }}><Trash2 size={14} />{t("logs.clearConfirm")}</Button>
          </>
        )}
      >
        <p className="text-sm text-text-secondary">{t("logs.clearHint")}</p>
      </Modal>
    </section>
  );
}
