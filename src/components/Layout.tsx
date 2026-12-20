import { useWorkspaceCloseFlush } from "../lib/workspaceDraft";
import { lazy, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Outlet, Link, useLocation } from "react-router-dom";
import {
  AudioLines,
  Bot,
  Edit3,
  FileVideo2,
  Film,
  Languages,
  ListTodo,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ScrollText,
  Settings,
  Sun,
  UserRound,
  Wrench,
  X,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import { useTheme } from "../lib/theme";
import { ActivityCenter, CommandPalette, WorkspaceOverlays } from "./WorkspaceOverlays";
import brandIcon from "../../src-tauri/icons/icon.png";

const HomePage = lazy(() => import("../pages/HomePage"));
const DubbingPage = lazy(() => import("../pages/DubbingPage"));
const ProofreadPage = lazy(() => import("../pages/proofread/ProofreadPage"));
const SubtitleMergePage = lazy(() => import("../pages/SubtitleMergePage"));

function RetainedWorkspace({ active, children }: { active: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(active);
  useEffect(() => {
    if (active) setVisited(true);
  }, [active]);
  return active || visited ? (
    <div hidden={!active} className="h-full">
      {children}
    </div>
  ) : null;
}

const navItems = [
  { to: "/", key: "nav.tasks", icon: FileVideo2 },
  { to: "/tasks", key: "nav.queue", icon: ListTodo },
  { to: "/models", key: "nav.models", icon: Bot },
  { to: "/translation", key: "nav.translation", icon: Languages },
  { to: "/voices", key: "nav.voices", icon: UserRound },
  { to: "/logs", key: "nav.logs", icon: ScrollText },
  { to: "/dubbing", key: "nav.dubbing", icon: AudioLines },
  { to: "/proofread", key: "nav.proofread", icon: Edit3 },
  { to: "/subtitle-merge", key: "nav.merge", icon: Film },
  { to: "/settings", key: "nav.settings", icon: Settings },
] as const;

// End-to-end production pipeline on top, studio engines & resources below
const workflowNavItems = [navItems[0], navItems[1], navItems[7], navItems[6], navItems[8]] as const;
const resourceNavItems = [navItems[3], navItems[2], navItems[4], navItems[5]] as const;
const settingsNavItem = navItems[9];

const mobilePrimaryNavItems = [navItems[0], navItems[1], navItems[7], navItems[3]] as const;
const mobileMoreNavItems = [navItems[6], navItems[8], navItems[2], navItems[4], navItems[5], navItems[9]] as const;

const Logo = () => <img className="brand-logo" src={brandIcon} alt="" aria-hidden="true" />;

function ThemeQuickToggle() {
  const { theme, setTheme } = useTheme();
  const { t } = useI18n();
  const isDark =
    theme === "dark" ||
    (theme === "system" &&
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);

  const toggle = () => setTheme(isDark ? "light" : "dark");
  const label = isDark ? t("settings.themeLight") : t("settings.themeDark");

  return (
    <button
      type="button"
      onClick={toggle}
      title={label}
      aria-label={label}
      className="toolbar-icon-btn"
    >
      {isDark ? <Sun size={15} /> : <Moon size={15} />}
    </button>
  );
}

export default function Layout() {
  const location = useLocation();
  useWorkspaceCloseFlush();
  const { t } = useI18n();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("finalsub:nav-collapsed") === "true");
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const mobileNavRef = useRef<HTMLElement>(null);
  const currentNavItem = navItems.find(({ to }) => to === location.pathname) ?? navItems[0];

  useEffect(() => {
    const activeItem = mobileNavRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    activeItem?.scrollIntoView({ block: "nearest", inline: "center" });
    setMobileMoreOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileMoreOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileMoreOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [mobileMoreOpen]);

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      const next = !value;
      localStorage.setItem("finalsub:nav-collapsed", String(next));
      return next;
    });
  };

  const renderNavLink = ({ to, key, icon: Icon }: (typeof navItems)[number]) => {
    const isActive = location.pathname === to;
    return (
      <Link
        key={to}
        to={to}
        title={collapsed ? t(key) : undefined}
        aria-current={isActive ? "page" : undefined}
        data-nav-key={key}
        className={`nav-item group flex shrink-0 items-center text-[13px] font-medium ${
          collapsed
            ? "mx-auto h-10 w-10 justify-center p-0"
            : "min-h-[2.25rem] gap-2.5 px-2 py-1"
        } ${isActive ? "nav-item-active" : "nav-item-idle"}`}
      >
        <span className={`nav-icon ${isActive ? "nav-icon-active" : ""}`}>
          <Icon size={16} />
        </span>
        <span className={collapsed ? "sr-only" : "truncate"}>{t(key)}</span>
      </Link>
    );
  };

  return (
    <div className="app-frame flex-col overflow-hidden text-text-primary sm:flex-row">
      {/* Desktop Floating Inset Liquid Glass Sidebar */}
      <aside
        className={`app-sidebar relative z-20 hidden shrink-0 sm:flex sm:flex-col ${
          collapsed ? "sm:w-[4.75rem]" : "sm:w-[14.75rem]"
        }`}
        data-sidebar-collapsed={collapsed}
      >
        <div
          className={`relative z-10 flex items-center gap-2.5 px-3.5 py-3.5 ${
            collapsed ? "justify-center px-0" : ""
          }`}
        >
          <Logo />
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-[0.95rem] font-semibold tracking-[-0.025em] text-text-primary">
                FinalSub
              </h1>
              <p className="brand-kicker">Subtitle Studio</p>
            </div>
          )}
        </div>

        <nav
          aria-label="Primary"
          className={`relative z-10 min-h-0 flex-1 overflow-x-hidden overflow-y-auto ${
            collapsed ? "sidebar-nav-collapsed space-y-1.5 px-2 py-2" : "space-y-0.5 px-2.5 pb-3"
          }`}
        >
          {collapsed ? (
            <>
              {workflowNavItems.map(renderNavLink)}
              <div className="mx-2 my-2 h-px bg-border-subtle" role="separator" />
              {resourceNavItems.map(renderNavLink)}
            </>
          ) : (
            <>
              <p className="sidebar-section-label">{t("nav.workflow")}</p>
              <div className="space-y-0.5">{workflowNavItems.map(renderNavLink)}</div>

              <p className="sidebar-section-label mt-2">{t("nav.tools")}</p>
              <div className="space-y-0.5">{resourceNavItems.map(renderNavLink)}</div>
            </>
          )}
        </nav>

        <div
          className={`relative z-10 mt-auto border-t border-border-subtle ${
            collapsed ? "px-2 py-2.5" : "p-2.5"
          }`}
        >
          {renderNavLink(settingsNavItem)}
        </div>
      </aside>

      {/* Main Content Workspace */}
      <main className="app-main relative z-10 min-h-0 min-w-0 flex-1 overflow-hidden">
        {/* Unified Floating Liquid Glass Toolbar */}
        <div className="app-toolbar-wrap">
          <header className="app-toolbar" data-tauri-drag-region>
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={toggleCollapsed}
                className="sidebar-collapse-toggle toolbar-icon-btn hidden sm:inline-flex"
                aria-label={collapsed ? t("nav.expand") : t("nav.collapse")}
                title={collapsed ? t("nav.expand") : t("nav.collapse")}
              >
                {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
              </button>
              <div className="hidden h-4 w-px bg-border-subtle sm:block" aria-hidden="true" />
              <div className="flex min-w-0 items-center gap-2 pl-1 sm:pl-0.5">
                <span className="sm:hidden">
                  <Logo />
                </span>
                <h2 className="truncate">{t(currentNavItem.key)}</h2>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <CommandPalette />
              <div className="toolbar-capsule">
                <ThemeQuickToggle />
                <ActivityCenter />
              </div>
            </div>
          </header>
        </div>

        <div className="content-scroll min-h-0 overflow-y-auto overflow-x-hidden px-3.5 py-4 sm:py-5">
          <div className="content-stage">
            <RetainedWorkspace active={location.pathname === "/"}>
              <WorkspaceOverlays />
              <HomePage />
            </RetainedWorkspace>
            <RetainedWorkspace active={location.pathname === "/dubbing"}>
              <DubbingPage />
            </RetainedWorkspace>
            <RetainedWorkspace active={location.pathname === "/proofread"}>
              <ProofreadPage />
            </RetainedWorkspace>
            <RetainedWorkspace active={location.pathname === "/subtitle-merge"}>
              <SubtitleMergePage />
            </RetainedWorkspace>
            <Outlet />
          </div>
        </div>
      </main>

      {/* Mobile / Narrow Sheet */}
      {mobileMoreOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[70] sm:hidden"
            role="presentation"
            onMouseDown={() => setMobileMoreOpen(false)}
          >
            <div className="absolute inset-0 bg-black/48 backdrop-blur-md" />
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t("nav.mobileMore")}
              className="activity-popover absolute inset-x-3 bottom-[5.75rem] max-h-[70vh] overflow-y-auto p-3.5"
              onMouseDown={(event) => event.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 px-1 pb-2.5">
                <div>
                  <p className="font-display text-sm font-semibold text-text-primary">
                    {t("nav.mobileMore")}
                  </p>
                  <p className="mt-0.5 text-xs text-text-tertiary">{t("home.advancedOptionsHint")}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMoreOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-text-tertiary transition hover:bg-surface-overlay hover:text-text-primary"
                  aria-label={t("common.close")}
                >
                  <X size={16} />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 border-t border-border-subtle pt-2.5">
                {mobileMoreNavItems.map(({ to, key, icon: Icon }) => {
                  const isActive = location.pathname === to;
                  return (
                    <Link
                      key={to}
                      to={to}
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => setMobileMoreOpen(false)}
                      className={`flex min-h-11 items-center gap-2 rounded-[11px] px-3 py-2 text-xs font-semibold transition ${
                        isActive
                          ? "nav-item-active text-text-primary"
                          : "text-text-secondary hover:bg-surface-overlay hover:text-text-primary"
                      }`}
                    >
                      <Icon size={16} className={isActive ? "text-brand" : "text-text-tertiary"} />
                      <span className="truncate">{t(key)}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Mobile Floating Liquid Glass Dock */}
      <nav
        ref={mobileNavRef}
        className="liquid-dock mx-3 mb-3 grid shrink-0 grid-cols-5 gap-1 p-1.5 sm:hidden"
      >
        {mobilePrimaryNavItems.map(({ to, key, icon: Icon }) => {
          const isActive = location.pathname === to;
          return (
            <Link
              key={to}
              to={to}
              aria-current={isActive ? "page" : undefined}
              className={`flex min-h-[3.25rem] min-w-0 flex-col items-center justify-center gap-1 rounded-[13px] px-0.5 text-[10px] font-semibold transition ${
                isActive
                  ? "nav-item-active text-text-primary"
                  : "text-text-tertiary hover:bg-surface-overlay/60 hover:text-text-primary"
              }`}
            >
              <Icon size={17} className={isActive ? "text-brand" : "text-text-tertiary"} />
              <span className="max-w-full truncate">{t(key)}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMoreOpen(true)}
          aria-expanded={mobileMoreOpen}
          aria-haspopup="dialog"
          className={`flex min-h-[3.25rem] min-w-0 flex-col items-center justify-center gap-1 rounded-[13px] px-0.5 text-[10px] font-semibold transition ${
            mobileMoreOpen || mobileMoreNavItems.some(({ to }) => location.pathname === to)
              ? "nav-item-active text-text-primary"
              : "text-text-tertiary hover:bg-surface-overlay/60 hover:text-text-primary"
          }`}
        >
          <Wrench
            size={17}
            className={
              mobileMoreOpen || mobileMoreNavItems.some(({ to }) => location.pathname === to)
                ? "text-brand"
                : "text-text-tertiary"
            }
          />
          <span className="max-w-full truncate">{t("nav.mobileMore")}</span>
        </button>
      </nav>
    </div>
  );
}
