import { useComposeActivity } from "../lib/composeActivity";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import {
  AudioLines,
  Bot,
  CircleGauge,
  Command,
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
import { Card } from "./ui/Card";

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
const MOD_KEY = IS_MAC ? "⌘" : "Ctrl+";

const commands: Array<{
  path: string;
  label: TranslationKey;
  hint: TranslationKey;
  icon: typeof FileVideo2;
}> = [
  { path: "/", label: "nav.tasks", hint: "command.newTask", icon: FileVideo2 },
  { path: "/tasks", label: "nav.queue", hint: "command.openQueue", icon: ListTodo },
  { path: "/models", label: "nav.models", hint: "command.manageModels", icon: Bot },
  { path: "/translation", label: "nav.translation", hint: "command.configureTranslation", icon: Languages },
  { path: "/voices", label: "nav.voices", hint: "command.openVoices", icon: UserRound },
  { path: "/logs", label: "nav.logs", hint: "command.openLogs", icon: ScrollText },
  { path: "/dubbing", label: "nav.dubbing", hint: "command.openDubbing", icon: AudioLines },
  { path: "/proofread", label: "nav.proofread", hint: "command.openProofread", icon: Edit3 },
  { path: "/subtitle-merge", label: "nav.merge", hint: "command.openMerge", icon: Film },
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

  const runSelected = useCallback((index: number) => {
    const chosen = visibleCommands[index];
    if (!chosen) return;
    navigate(chosen.path);
    setOpen(false);
  }, [navigate, visibleCommands]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={compact ? `${t("command.open")} (${MOD_KEY}K)` : undefined}
        className={`sidebar-command-trigger liquid-control flex items-center rounded-xl text-xs font-semibold text-text-secondary transition hover:text-text-primary ${compact ? "mx-auto h-11 w-11 justify-center p-0" : "h-10 w-full justify-between px-3"}`}
        aria-label={compact ? t("command.open") : undefined}
      >
        <span className="flex items-center gap-2"><Command size={14} />{!compact && t("command.open")}</span>
        {!compact && <kbd className="rounded-md border border-border-subtle bg-surface-overlay px-1.5 py-0.5 font-mono text-[10px] text-text-secondary">{MOD_KEY}K</kbd>}
      </button>
      {open && createPortal(
        <div className="fixed inset-0 z-[80] flex items-start justify-center bg-black/50 px-2 pt-[8vh] backdrop-blur-md sm:px-4 sm:pt-[12vh]" role="presentation" onMouseDown={() => setOpen(false)}>
          <Card
            className="max-h-[84vh] w-full max-w-xl overflow-hidden border border-border-strong bg-surface-raised p-0 shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-label={t("command.title")}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-border-subtle px-3 py-3 sm:gap-3 sm:px-4 sm:py-3.5">
              <div className="surface-control flex h-10 min-w-0 flex-1 items-center gap-2 rounded-xl px-3 focus-within:border-brand/65 focus-within:ring-2 focus-within:ring-brand/20">
                <Search size={17} className="shrink-0 text-brand" />
                <input
                  ref={inputRef}
                  value={query}
                  aria-label={t("command.search")}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      setSelectedIndex((prev) => visibleCommands.length > 0 ? (prev + 1) % visibleCommands.length : 0);
                    } else if (event.key === "ArrowUp") {
                      event.preventDefault();
                      setSelectedIndex((prev) => visibleCommands.length > 0 ? (prev - 1 + visibleCommands.length) % visibleCommands.length : 0);
                    } else if (event.key === "Enter") {
                      event.preventDefault();
                      runSelected(selectedIndex);
                    }
                  }}
                  placeholder={t("command.search")}
                  className="command-search-input h-full min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 text-sm text-text-primary shadow-none outline-none ring-0 placeholder:text-text-tertiary focus:border-0 focus:outline-none focus:ring-0"
                />
              </div>
              <button type="button" onClick={() => setOpen(false)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-text-tertiary transition hover:bg-surface-overlay hover:text-text-primary" aria-label={t("common.close")}>
                <X size={16} />
              </button>
            </div>
            <div className="max-h-[calc(84vh-4.75rem)] overscroll-contain overflow-y-auto p-2 sm:max-h-[55vh] sm:p-2.5" role="listbox">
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
                    className={`grid w-full grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-xl px-2.5 py-3 text-left transition sm:gap-x-3 sm:px-3 ${
                      isSelected ? "liquid-selected text-text-primary" : "hover:bg-surface-overlay"
                    }`}
                  >
                    <span className={`nav-icon ${isSelected ? "nav-icon-active" : ""}`}><Icon size={16} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate whitespace-nowrap text-sm font-semibold text-text-primary">{t(command.label)}</span>
                      <span className="mt-0.5 block truncate text-xs text-text-tertiary">{t(command.hint)}</span>
                    </span>
                    {shortcut <= 9 && <kbd className="whitespace-nowrap font-mono text-[10px] text-text-secondary">{MOD_KEY}{shortcut}</kbd>}
                  </button>
                );
              })}
              {visibleCommands.length === 0 && <p className="px-3 py-8 text-center text-sm text-text-tertiary">{t("command.empty")}</p>}
            </div>
          </Card>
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

  const activeCount = tasks.filter(
    (task) => task.status === "running" || task.status === "pending" || task.status === "review",
  ).length + (composeActivity ? 1 : 0);
  const recent = [...tasks]
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
    .slice(0, 6);

  return (
    <div ref={rootRef} className="relative z-[55] shrink-0 sm:w-full">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        title={compact ? `${t("activity.title")}${activeCount > 0 ? ` (${activeCount})` : ""}` : undefined}
        className={`sidebar-activity-trigger relative flex items-center rounded-xl text-xs font-semibold text-text-secondary transition hover:text-text-primary ${
          compact
            ? "mx-auto h-11 w-11 justify-center bg-surface-overlay"
            : "liquid-control h-9 w-9 justify-center shadow-sm sm:h-10 sm:w-full sm:justify-between sm:px-3"
        }`}
        aria-label={compact ? (activeCount > 0 ? `${t("activity.title")} ${activeCount}` : t("activity.title")) : undefined}
        aria-expanded={open}
        aria-controls="activity-center-panel"
      >
        <span className={`flex items-center gap-2 ${activeCount > 0 ? "text-brand" : ""}`}>
          <CircleGauge size={16} />
          {!compact && <span className="hidden sm:inline">{t("activity.title")}</span>}
        </span>
        {activeCount > 0 && (
          <span
            className={`inline-flex min-w-4 items-center justify-center rounded-full bg-brand px-1 text-center text-[10px] font-bold leading-4 text-white ${
              compact ? "absolute -right-0.5 -top-0.5" : "absolute -right-1 -top-1 sm:static"
            }`}
          >
            {activeCount}
          </span>
        )}
      </button>
      {open && (
        <Card
          id="activity-center-panel"
          role="dialog"
          aria-label={t("activity.title")}
          className="activity-popover absolute right-0 top-full mt-2 w-[min(21.5rem,calc(100vw-2rem))] border border-border-strong p-3 sm:left-[calc(100%+0.75rem)] sm:right-auto sm:top-0 sm:mt-0"
        >
          <div className="flex items-center justify-between px-1 pb-2">
            <div>
              <h3 className="font-display text-sm font-bold text-text-primary">{t("activity.title")}</h3>
              <p className="mt-0.5 text-xs text-text-tertiary">{t("activity.active", { count: activeCount })}</p>
            </div>
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1 text-text-tertiary hover:bg-surface-overlay" aria-label={t("common.close")}><X size={15} /></button>
          </div>
          <div className="space-y-1">
            {composeActivity && <button type="button" onClick={() => { navigate('/subtitle-merge'); setOpen(false); }} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left hover:bg-surface-overlay"><Film size={16} className="text-brand" /><span className="min-w-0 flex-1"><span className="block text-xs font-semibold">{t('merge.title')}</span><span className="block truncate text-xs text-text-tertiary">{t('merge.processing')}</span></span><span className="font-mono text-xs">{Math.round(composeActivity.progress ?? 0)}%</span></button>}
            {recent.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => { navigate("/tasks"); setOpen(false); }}
                className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition hover:bg-surface-overlay"
              >
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${task.status === "done" ? "bg-success" : task.status === "error" ? "bg-danger" : task.status === "running" ? "bg-brand animate-pulse" : "bg-warning"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-text-primary">{task.media_name}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-text-tertiary">{task.status_message}</span>
                </span>
                <span className="font-mono text-[10px] text-text-tertiary">{Math.round(task.progress * 100)}%</span>
              </button>
            ))}
            {recent.length === 0 && !composeActivity && <p className="px-2 py-7 text-center text-xs text-text-tertiary">{t("activity.empty")}</p>}
          </div>
          <Button type="button" onClick={() => { navigate("/tasks"); setOpen(false); }} variant="secondary" size="sm" className="mt-2 w-full">
            {t("activity.openQueue")}
          </Button>
        </Card>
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
        const target = document.getElementById("task-goal-trigger") ?? document.getElementById("task-goal");
        target?.focus();
      });
    }
  };
  return (
    <div className="pointer-events-none fixed inset-x-3 top-[5.25rem] z-[90] flex justify-center sm:inset-x-6 sm:top-2 sm:justify-end">
      <Card className="pointer-events-auto relative w-full max-w-[28rem] overflow-hidden border border-brand/25 bg-surface-raised p-3.5 shadow-xl sm:p-4">
        <button type="button" onClick={() => finish()} className="absolute right-2.5 top-2.5 z-20 rounded-lg p-1.5 text-text-tertiary transition hover:bg-surface-overlay hover:text-text-primary" aria-label={t("onboarding.skip")}><X size={15} /></button>
        <div className="relative z-10 flex items-center gap-3 pr-6">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand/12 text-brand"><Sparkles size={18} /></div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold tracking-[-0.015em] text-text-primary">{t("onboarding.welcomeTitle")}</h2>
            <p className="mt-0.5 text-xs leading-5 text-text-secondary">{t("onboarding.welcomeDesc")}</p>
          </div>
          <Button type="button" onClick={() => finish(true)} variant="primary" size="sm" className="shrink-0">{t("onboarding.start")}</Button>
        </div>
      </Card>
    </div>
  );
}

export function WorkspaceOverlays() {
  return <Onboarding />;
}

export { CommandPalette };
