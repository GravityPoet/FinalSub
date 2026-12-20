import { useComposeActivity } from "../lib/composeActivity";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import {
  AudioLines,
  Bot,
  CircleGauge,
  Edit3,
  FileVideo2,
  Film,
  Languages,
  ListTodo,
  Search,
  ScrollText,
  Settings,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";
import { TASK_DELETED_EVENT, TASK_UPDATED_EVENT, listTasks, type Task } from "../lib/tauri";
import { useTauriEvent } from "../lib/useTauriEvent";
import { type TranslationKey, useI18n } from "../lib/i18n";
import { Button } from "./ui/Button";

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
const MOD_KEY = IS_MAC ? "⌘" : "Ctrl+";

const commands: Array<{
  path: string;
  label: TranslationKey;
  hint: TranslationKey;
  icon: typeof FileVideo2;
}> = [
  { path: "/", label: "nav.tasks", hint: "command.newTask", icon: FileVideo2 },
  { path: "/tasks", label: "nav.queue", hint: "command.openQueue", icon: ListTodo },
  { path: "/proofread", label: "nav.proofread", hint: "command.openProofread", icon: Edit3 },
  { path: "/dubbing", label: "nav.dubbing", hint: "command.openDubbing", icon: AudioLines },
  { path: "/subtitle-merge", label: "nav.merge", hint: "command.openMerge", icon: Film },
  { path: "/translation", label: "nav.translation", hint: "command.configureTranslation", icon: Languages },
  { path: "/models", label: "nav.models", hint: "command.manageModels", icon: Bot },
  { path: "/voices", label: "nav.voices", hint: "command.openVoices", icon: UserRound },
  { path: "/logs", label: "nav.logs", hint: "command.openLogs", icon: ScrollText },
  { path: "/settings", label: "nav.settings", hint: "command.openSettings", icon: Settings },
];

function CommandPalette({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const visibleCommands = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return commands;
    return commands.filter((command) =>
      `${t(command.label)} ${t(command.hint)}`.toLowerCase().includes(normalized),
    );
  }, [query, t]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, open]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && /^[1-9]$/.test(event.key)) {
        event.preventDefault();
        navigate(commands[Number(event.key) - 1].path);
        setOpen(false);
        return;
      }
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const runSelected = useCallback(
    (index: number) => {
      const chosen = visibleCommands[index];
      if (!chosen) return;
      navigate(chosen.path);
      setOpen(false);
    },
    [navigate, visibleCommands],
  );

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={`${t("command.open")} (${MOD_KEY}K)`}
        aria-label={t("command.open")}
        className={`sidebar-command-trigger liquid-control inline-flex items-center rounded-full text-xs font-medium text-text-secondary transition hover:border-border-strong hover:text-text-primary ${
          compact ? "h-8 w-8 justify-center p-0" : "h-8 gap-2 px-2.5 sm:min-w-[11rem] sm:justify-between sm:px-3"
        }`}
      >
        <span className="flex items-center gap-1.5">
          <Search size={13} className="text-text-tertiary" />
          {!compact && <span className="hidden sm:inline">{t("command.open")}</span>}
        </span>
        {!compact && (
          <kbd className="hidden rounded-md border border-border-subtle bg-surface-overlay/75 px-1.5 py-0.5 font-mono text-[10px] leading-none text-text-tertiary sm:inline">
            {MOD_KEY}K
          </kbd>
        )}
      </button>

      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[80] flex items-start justify-center bg-black/50 px-3 pt-[10vh] backdrop-blur-md sm:px-4 sm:pt-[13vh]"
            role="presentation"
            onMouseDown={() => setOpen(false)}
          >
            <div
              className="activity-popover max-h-[80vh] w-full max-w-xl overflow-hidden p-0"
              role="dialog"
              aria-modal="true"
              aria-label={t("command.title")}
              onMouseDown={(event) => event.stopPropagation()}
            >
              <div className="flex items-center gap-2.5 border-b border-border-subtle px-4 py-3">
                <Search size={17} className="shrink-0 text-brand" />
                <input
                  ref={inputRef}
                  value={query}
                  aria-label={t("command.search")}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      setSelectedIndex((prev) =>
                        visibleCommands.length > 0 ? (prev + 1) % visibleCommands.length : 0,
                      );
                    } else if (event.key === "ArrowUp") {
                      event.preventDefault();
                      setSelectedIndex((prev) =>
                        visibleCommands.length > 0
                          ? (prev - 1 + visibleCommands.length) % visibleCommands.length
                          : 0,
                      );
                    } else if (event.key === "Enter") {
                      event.preventDefault();
                      runSelected(selectedIndex);
                    }
                  }}
                  placeholder={t("command.search")}
                  className="command-search-input h-8 min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 text-sm text-text-primary shadow-none outline-none ring-0 placeholder:text-text-tertiary"
                />
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-text-tertiary transition hover:bg-surface-overlay hover:text-text-primary"
                  aria-label={t("common.close")}
                >
                  <X size={15} />
                </button>
              </div>
              <div
                className="max-h-[min(56vh,26rem)] overscroll-contain overflow-y-auto p-2"
                role="listbox"
              >
                {visibleCommands.map((command, idx) => {
                  const Icon = command.icon;
                  const shortcut = commands.findIndex((item) => item.path === command.path) + 1;
                  const isSelected = idx === selectedIndex;
                  return (
                    <button
                      key={command.path}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => runSelected(idx)}
                      className={`grid w-full grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-[11px] px-2.5 py-2.5 text-left transition ${
                        isSelected ? "nav-item-active text-text-primary" : "hover:bg-surface-overlay/70"
                      }`}
                    >
                      <span className={`nav-icon ${isSelected ? "nav-icon-active" : ""}`}>
                        <Icon size={15} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate whitespace-nowrap text-[13px] font-semibold text-text-primary">
                          {t(command.label)}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-text-tertiary">
                          {t(command.hint)}
                        </span>
                      </span>
                      {shortcut <= 9 && (
                        <kbd className="rounded-md border border-border-subtle bg-surface-overlay/70 px-1.5 py-0.5 font-mono text-[10px] text-text-secondary">
                          {MOD_KEY}
                          {shortcut}
                        </kbd>
                      )}
                    </button>
                  );
                })}
                {visibleCommands.length === 0 && (
                  <p className="px-3 py-8 text-center text-sm text-text-tertiary">
                    {t("command.empty")}
                  </p>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

export function ActivityCenter({ compact = false }: { compact?: boolean }) {
  const composeActivity = useComposeActivity();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void listTasks().then(setTasks).catch(() => undefined);
  }, []);

  useTauriEvent<Task>(TASK_UPDATED_EVENT, (payload) => {
    setTasks((current) => {
      const next = current.filter((task) => task.id !== payload.id);
      return [payload, ...next].slice(0, 50);
    });
  });

  useTauriEvent<{ task_id: string }>(TASK_DELETED_EVENT, (payload) => {
    setTasks((current) => current.filter((task) => task.id !== payload.task_id));
  });

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePress);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePress);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const activeCount =
    tasks.filter(
      (task) => task.status === "running" || task.status === "pending" || task.status === "review",
    ).length + (composeActivity ? 1 : 0);
  const recent = [...tasks]
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
    .slice(0, 6);

  return (
    <div ref={rootRef} className="relative z-[55] shrink-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        title={`${t("activity.title")}${activeCount > 0 ? ` (${activeCount})` : ""}`}
        className={`toolbar-activity-trigger toolbar-icon-btn relative ${
          open ? "toolbar-icon-btn-active" : ""
        } ${compact ? "h-9 w-9 p-0" : ""}`}
        aria-label={activeCount > 0 ? `${t("activity.title")} ${activeCount}` : t("activity.title")}
        aria-expanded={open}
        aria-controls="activity-center-panel"
      >
        <span className={`flex items-center ${activeCount > 0 ? "text-brand" : ""}`}>
          <CircleGauge size={15} />
          <span className="sr-only">{t("activity.title")}</span>
        </span>
        {activeCount > 0 && (
          <span className="inline-flex min-w-[1.1rem] items-center justify-center rounded-full bg-brand px-1 text-center text-[10px] font-bold leading-4 text-white">
            {activeCount}
          </span>
        )}
      </button>

      {open && (
        <div
          id="activity-center-panel"
          role="dialog"
          aria-label={t("activity.title")}
          className="activity-popover absolute right-0 top-full mt-2.5 max-h-[calc(100dvh-10rem)] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain p-3"
        >
          <div className="flex items-center justify-between px-1.5 pb-2.5">
            <div>
              <h3 className="font-display text-sm font-semibold text-text-primary">
                {t("activity.title")}
              </h3>
              <p className="mt-0.5 text-xs text-text-tertiary">
                {t("activity.active", { count: activeCount })}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="flex h-7 w-7 items-center justify-center rounded-full text-text-tertiary transition hover:bg-surface-overlay hover:text-text-primary"
              aria-label={t("common.close")}
            >
              <X size={14} />
            </button>
          </div>
          <div className="space-y-1 border-t border-border-subtle pt-2">
            {composeActivity && (
              <button
                type="button"
                onClick={() => {
                  navigate("/subtitle-merge");
                  setOpen(false);
                }}
                className="flex w-full items-center gap-3 rounded-[11px] px-2.5 py-2 text-left transition hover:bg-surface-overlay/75"
              >
                <Film size={15} className="shrink-0 text-brand" />
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-text-primary">
                    {t("merge.title")}
                  </span>
                  <span className="block truncate text-xs text-text-tertiary">
                    {t("merge.processing")}
                  </span>
                </span>
                <span className="font-mono text-xs font-semibold text-brand">
                  {Math.round(composeActivity.progress ?? 0)}%
                </span>
              </button>
            )}
            {recent.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => {
                  navigate("/tasks");
                  setOpen(false);
                }}
                className="flex w-full items-center gap-3 rounded-[11px] px-2.5 py-2 text-left transition hover:bg-surface-overlay/75"
              >
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    task.status === "done"
                      ? "bg-success"
                      : task.status === "error"
                        ? "bg-danger"
                        : task.status === "running"
                          ? "bg-brand animate-pulse"
                          : "bg-warning"
                  }`}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-text-primary">
                    {task.media_name}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-text-tertiary">
                    {task.status_message}
                  </span>
                </span>
                <span className="font-mono text-[11px] text-text-tertiary">
                  {Math.round(task.progress * 100)}%
                </span>
              </button>
            ))}
            {recent.length === 0 && !composeActivity && (
              <p className="px-2 py-7 text-center text-xs text-text-tertiary">
                {t("activity.empty")}
              </p>
            )}
          </div>
          <Button
            type="button"
            onClick={() => {
              navigate("/tasks");
              setOpen(false);
            }}
            variant="secondary"
            size="sm"
            className="mt-2.5 w-full"
          >
            {t("activity.openQueue")}
          </Button>
        </div>
      )}
    </div>
  );
}

function Onboarding() {
  const { t } = useI18n();
  const location = useLocation();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(location.pathname === "/" && localStorage.getItem("finalsub:onboarding:v2") !== "done");
  }, [location.pathname]);

  if (!visible || location.pathname !== "/") return null;

  const finish = (focusGoal = false) => {
    localStorage.setItem("finalsub:onboarding:v2", "done");
    setVisible(false);
    if (focusGoal) {
      requestAnimationFrame(() => {
        const target =
          document.getElementById("task-goal-trigger") ?? document.getElementById("task-goal");
        target?.focus();
      });
    }
  };

  return (
    <div className="mx-auto mb-4 max-w-[84rem]">
      <div className="liquid-control relative flex items-center gap-3 rounded-[16px] px-4 py-3 pr-10">
        <div className="liquid-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-brand">
          <Sparkles size={17} />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-text-primary">
            {t("onboarding.welcomeTitle")}
          </h2>
          <p className="mt-0.5 text-xs text-text-secondary">
            {t("home.goalLabel")} → {t("home.sourceStep")} → {t("home.summaryStep")}
          </p>
        </div>
        <Button type="button" onClick={() => finish(true)} variant="primary" size="sm" className="shrink-0">
          {t("onboarding.start")}
        </Button>
        <button
          type="button"
          onClick={() => finish()}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-text-tertiary transition hover:bg-surface-overlay hover:text-text-primary"
          aria-label={t("onboarding.skip")}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}

export function WorkspaceOverlays() {
  return <Onboarding />;
}

export { CommandPalette };
