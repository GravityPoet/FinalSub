import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  AudioLines,
  Box,
  Clapperboard,
  Languages,
  Layers,
  MicVocal,
  ScrollText,
  Search,
  Settings,
  SquarePen,
  SquarePlus,
  type LucideIcon,
} from "lucide-react";
import { useComposeActivity } from "../lib/composeActivity";
import { type TranslationKey, useI18n } from "../lib/i18n";
import { awaitsDubbingReview, awaitsSubtitleReview, reviewRoute, taskProgressText, type StageTone } from "../lib/stages";
import { useTaskFeed } from "../lib/taskFeed";
import { useDialogFocus } from "../lib/useDialogFocus";
import { surgeLight } from "./LightField";
import { Button } from "./ui/Button";

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
export const MOD_KEY = IS_MAC ? "⌘" : "Ctrl+";

export interface Destination {
  path: string;
  label: TranslationKey;
  hint: TranslationKey;
  icon: LucideIcon;
  /** 图标颜色跟随它产出的轨道；没有对应轨道的页面保持中性。 */
  stage?: StageTone;
}

/** 顺序即 ⌘1–⌘9，侧栏与命令面板共用。 */
export const destinations: Destination[] = [
  { path: "/", label: "nav.tasks", hint: "command.newTask", icon: SquarePlus, stage: "main" },
  { path: "/tasks", label: "nav.queue", hint: "command.openQueue", icon: Layers, stage: "main" },
  { path: "/proofread", label: "nav.proofread", hint: "command.openProofread", icon: SquarePen, stage: "subtitle" },
  { path: "/dubbing", label: "nav.dubbing", hint: "command.openDubbing", icon: AudioLines, stage: "dub" },
  { path: "/subtitle-merge", label: "nav.merge", hint: "command.openMerge", icon: Clapperboard, stage: "compose" },
  { path: "/translation", label: "nav.translation", hint: "command.configureTranslation", icon: Languages, stage: "subtitle" },
  { path: "/models", label: "nav.models", hint: "command.manageModels", icon: Box },
  { path: "/voices", label: "nav.voices", hint: "command.openVoices", icon: MicVocal, stage: "dub" },
  { path: "/logs", label: "nav.logs", hint: "command.openLogs", icon: ScrollText },
  { path: "/settings", label: "nav.settings", hint: "command.openSettings", icon: Settings },
];

interface PaletteEntry {
  id: string;
  path: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  stage?: StageTone;
  shortcut?: string;
}

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { tasks } = useTaskFeed();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  useDialogFocus(open, close, dialogRef);

  const entries = useMemo<PaletteEntry[]>(() => {
    const waiting = tasks.filter((task) => awaitsSubtitleReview(task) || awaitsDubbingReview(task)).slice(0, 5).map((task) => ({
      id: task.id,
      path: reviewRoute(task),
      label: task.media_name,
      hint: t(awaitsSubtitleReview(task) ? "command.reviewSubtitle" : "command.reviewDubbing"),
      icon: awaitsSubtitleReview(task) ? SquarePen : AudioLines,
      stage: "attention" as const,
    }));
    const pages = destinations.map((item, index) => ({
      id: item.path,
      path: item.path,
      label: t(item.label),
      hint: t(item.hint),
      icon: item.icon,
      stage: item.stage,
      shortcut: index < 9 ? `${MOD_KEY}${index + 1}` : `${MOD_KEY},`,
    }));
    const normalized = query.trim().toLowerCase();
    return [...waiting, ...pages].filter((item) => !normalized || `${item.label} ${item.hint}`.toLowerCase().includes(normalized));
  }, [query, t, tasks]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      } else if (/^[1-9]$/.test(event.key)) {
        event.preventDefault();
        navigate(destinations[Number(event.key) - 1].path);
        onOpenChange(false);
      } else if (event.key === ",") {
        event.preventDefault();
        navigate("/settings");
        onOpenChange(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, onOpenChange, open]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    surgeLight();
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, open]);

  const run = (index: number) => {
    const chosen = entries[index];
    if (!chosen) return;
    close();
    navigate(chosen.path);
  };

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center bg-black/35 px-3 pt-[14vh] sm:px-4"
      role="presentation"
      onMouseDown={close}
    >
      <div
        ref={dialogRef}
        className="modal-panel spectrum flex max-h-[68vh] w-full max-w-[560px] flex-col overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label={t("command.title")}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex h-12 flex-none items-center gap-2.5 border-b border-border-subtle px-4">
          <Search size={17} className="shrink-0 text-text-tertiary" aria-hidden="true" />
          <input
            value={query}
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-list"
            aria-activedescendant={entries[selectedIndex] ? `command-${selectedIndex}` : undefined}
            aria-label={t("command.search")}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                setSelectedIndex((current) => entries.length ? (current + step + entries.length) % entries.length : 0);
              } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                run(selectedIndex);
              }
            }}
            placeholder={t("command.search")}
            className="command-search-input h-full min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 text-base text-text-primary outline-none placeholder:text-text-tertiary"
          />
        </div>
        <div id="command-palette-list" className="min-h-0 overflow-y-auto overscroll-contain p-1.5" role="listbox" aria-label={t("command.title")}>
          {entries.map((entry, index) => {
            const Icon = entry.icon;
            return (
              <button
                key={entry.id}
                id={`command-${index}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={index === selectedIndex}
                onMouseMove={() => setSelectedIndex(index)}
                onClick={() => run(index)}
                className="menu-item min-h-10 aria-selected:bg-[color-mix(in_srgb,var(--color-text-primary)_10%,transparent)]"
              >
                <span className="nav-icon" data-stage={entry.stage}><Icon size={17} strokeWidth={1.75} /></span>
                <span className="shrink-0 text-sm font-medium">{entry.label}</span>
                <span className="min-w-0 flex-1 truncate text-[13px] text-text-tertiary">{entry.hint}</span>
                {entry.shortcut && <kbd className="shrink-0 font-sans text-[13px] tabular-nums text-text-tertiary">{entry.shortcut}</kbd>}
              </button>
            );
          })}
          {entries.length === 0 && (
            <p className="px-3 py-8 text-center text-sm text-text-tertiary">{t("command.empty")}</p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

const STATUS_TONES: Record<string, string> = { done: "success", error: "danger", running: "running", review: "warning" };

export function ActivityCenter() {
  const composeActivity = useComposeActivity();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const { tasks } = useTaskFeed();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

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

  const running = tasks.filter((task) => task.status === "running");
  const activeCount =
    tasks.filter((task) => ["running", "pending", "review"].includes(task.status)).length + (composeActivity ? 1 : 0);
  const busy = running.length > 0 || Boolean(composeActivity);
  const progress = busy
    ? Math.round(
        ([...running.map((task) => task.progress * 100), ...(composeActivity ? [composeActivity.progress ?? 0] : [])]
          .reduce((sum, value) => sum + value, 0)) / (running.length + (composeActivity ? 1 : 0)),
      )
    : 0;
  const recent = [...tasks].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)).slice(0, 6);
  const go = (path: string) => {
    navigate(path);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative shrink-0" data-tauri-drag-region="false">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        title={t("activity.title")}
        className={`toolbar-icon-btn ${open ? "toolbar-icon-btn-active" : ""}`}
        aria-label={activeCount > 0 ? `${t("activity.title")} ${activeCount}` : t("activity.title")}
        aria-expanded={open}
        aria-controls="activity-center-panel"
      >
        <svg width="17" height="17" viewBox="0 0 18 18" aria-hidden="true" className="-rotate-90">
          <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeOpacity={busy ? 0.25 : 1} strokeWidth="1.75" />
          {busy && (
            <circle
              cx="9" cy="9" r="7" fill="none" stroke="var(--color-brand)" strokeWidth="2.25" strokeLinecap="round"
              pathLength={100} strokeDasharray={`${Math.max(progress, 4)} 100`} className="transition-[stroke-dasharray] duration-500"
            />
          )}
          {!busy && <path d="M9 5.4V9l-2.6 1.7" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" transform="rotate(90 9 9)" />}
        </svg>
        {activeCount > 0 && <span className="tabular-nums">{activeCount}</span>}
      </button>

      {open && (
        <div
          id="activity-center-panel"
          role="dialog"
          aria-label={t("activity.title")}
          className="popover absolute right-0 top-full z-50 mt-2 max-h-[calc(100dvh-10rem)] w-[min(21rem,calc(100vw-2rem))] origin-top-right overflow-y-auto overscroll-contain p-1.5"
        >
          <div className="flex items-baseline justify-between gap-3 px-2.5 pb-1.5 pt-2">
            <h3 className="section-title">{t("activity.title")}</h3>
            <p className="text-xs text-text-tertiary">{t("activity.active", { count: activeCount })}</p>
          </div>
          {composeActivity && (
            <button type="button" onClick={() => go("/subtitle-merge")} className="menu-item min-h-11">
              <span className="nav-icon" data-stage="compose"><Clapperboard size={16} /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{t("merge.title")}</span>
                <span className="block truncate text-xs text-text-tertiary">{t("merge.processing")}</span>
              </span>
              <span className="text-xs tabular-nums text-text-secondary">{Math.round(composeActivity.progress ?? 0)}%</span>
            </button>
          )}
          {recent.map((task) => (
            <button key={task.id} type="button" onClick={() => go(reviewRoute(task))} className="menu-item min-h-11">
              <span className="nav-icon"><span className="status-dot" data-tone={STATUS_TONES[task.status]} /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{task.media_name}</span>
                <span className="block truncate text-xs text-text-tertiary">{taskProgressText(task, t, locale)}</span>
              </span>
              {task.status === "review"
                ? <span className="tag" data-tone="warning">{t("activity.handle")}</span>
                : <span className="text-xs tabular-nums text-text-tertiary">{Math.round(task.progress * 100)}%</span>}
            </button>
          ))}
          {recent.length === 0 && !composeActivity && (
            <p className="px-2 py-7 text-center text-[13px] text-text-tertiary">{t("activity.empty")}</p>
          )}
          <Button type="button" onClick={() => go("/tasks")} variant="secondary" size="sm" className="mt-1.5 w-full">
            {t("activity.openQueue")}
          </Button>
        </div>
      )}
    </div>
  );
}
