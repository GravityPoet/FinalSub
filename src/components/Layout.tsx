import { lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, Outlet, useLocation, useNavigate, useNavigation } from "react-router-dom";
import { Ellipsis, Moon, PanelLeft, Search, Sun, X } from "lucide-react";
import { useI18n, type TranslationKey } from "../lib/i18n";
import { awaitsDubbingReview, awaitsSubtitleReview } from "../lib/stages";
import { TaskFeedProvider, useTaskFeed } from "../lib/taskFeed";
import { revealWindow, takeModelReplacements } from "../lib/tauri";
import { useTheme } from "../lib/theme";
import { useGlassLens } from "../lib/useGlassLens";
import { useOverlayTitlebar } from "../lib/useOverlayTitlebar";
import { useWorkspaceCloseFlush } from "../lib/workspaceDraft";
import { ProofreadWorkspaceProvider } from "../pages/proofread/workspace";
import { LightField } from "./LightField";
import { ToolbarSlotsContext, type ToolbarSlots } from "./PageToolbar";
import { ToastProvider, useToast } from "./ui/Toast";
import { ActivityCenter, CommandPalette, MOD_KEY, destinations, type Destination } from "./WorkspaceOverlays";
import brandIcon from "../../src-tauri/icons/icon.png";

const HomePage = lazy(() => import("../pages/HomePage"));
const DubbingPage = lazy(() => import("../pages/DubbingPage"));
const ProofreadPage = lazy(() => import("../pages/proofread/ProofreadPage"));
const SubtitleMergePage = lazy(() => import("../pages/SubtitleMergePage"));

/** 首页、校对、配音、合成切走后仍挂在后台，编辑到一半的内容不会丢。 */
function RetainedWorkspace({ active, children }: { active: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(active);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) setVisited(true);
  }, [active]);
  // 藏起来的元素重新露面时，浏览器会把入场动画从头放一遍；放过的直接跳到结尾
  useLayoutEffect(() => {
    if (!active || !visited) return;
    for (const animation of box.current?.getAnimations({ subtree: true }) ?? []) {
      if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
    }
    // 只在切回来的那一刻做；刚打开时的动画照常放
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  return active || visited ? (
    <div ref={box} hidden={!active} className="h-full">
      {children}
    </div>
  ) : null;
}

/** 要去的页面：点了马上算数，不等那一页备好内容 */
function useDestinationPath(): string {
  const { pathname } = useLocation();
  return useNavigation().location?.pathname ?? pathname;
}

const byPath = (path: string) => destinations.find((item) => item.path === path) as Destination;
const WORKFLOW = ["/", "/tasks", "/proofread", "/dubbing", "/subtitle-merge"].map(byPath);
const RESOURCES = ["/translation", "/models", "/voices", "/logs"].map(byPath);
const SETTINGS = byPath("/settings");
const DOCK = ["/", "/tasks", "/proofread", "/dubbing"].map(byPath);
const DOCK_MORE = destinations.filter((item) => !DOCK.includes(item));

function ThemeQuickToggle() {
  const { theme, setTheme } = useTheme();
  const { t } = useI18n();
  const isDark =
    theme === "dark" ||
    (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const label = isDark ? t("settings.themeLight") : t("settings.themeDark");

  return (
    <button
      type="button"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      title={label}
      aria-label={label}
      className="toolbar-icon-btn"
    >
      {isDark ? <Sun size={16} strokeWidth={1.75} /> : <Moon size={16} strokeWidth={1.75} />}
    </button>
  );
}

interface NavCount {
  value: number;
  attention: boolean;
  label: TranslationKey;
}

/** 队列只报“正在跑几个”；等人处理的数字直接挂在该去的工作台上。 */
function useNavCounts(): Record<string, NavCount> {
  const { tasks } = useTaskFeed();
  return useMemo(() => ({
    "/tasks": { value: tasks.filter((task) => ["running", "pending"].includes(task.status)).length, attention: false, label: "nav.countActive" },
    "/proofread": { value: tasks.filter(awaitsSubtitleReview).length, attention: true, label: "nav.countWaiting" },
    "/dubbing": { value: tasks.filter(awaitsDubbingReview).length, attention: true, label: "nav.countWaiting" },
  }), [tasks]);
}

function NavLink({ item, collapsed, count }: { item: Destination; collapsed: boolean; count?: NavCount }) {
  const { t } = useI18n();
  const active = useDestinationPath() === item.path;
  const Icon = item.icon;
  const countLabel = count?.value ? t(count.label, { count: count.value }) : undefined;
  return (
    <Link
      to={item.path}
      title={collapsed ? t(item.label) : undefined}
      aria-current={active ? "page" : undefined}
      data-nav-key={item.label}
      data-stage={item.stage}
      className={`nav-item ${active ? "nav-item-active" : ""} ${collapsed ? "justify-center px-0" : ""}`}
    >
      <span className="nav-icon">
        <Icon size={17} strokeWidth={active ? 2.1 : 1.75} />
      </span>
      <span className={collapsed ? "sr-only" : "truncate"}>{t(item.label)}</span>
      {count && count.value > 0 && (collapsed ? (
        <span
          className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full"
          style={{ background: count.attention ? "var(--color-attention)" : "var(--color-brand)" }}
          title={countLabel}
        />
      ) : (
        <span className="nav-count" data-tone={count.attention ? "attention" : undefined} title={countLabel}>
          {count.value}
        </span>
      ))}
    </Link>
  );
}

function Sidebar({ collapsed, overlay, onToggle, onSearch }: {
  collapsed: boolean;
  overlay: boolean;
  onToggle: () => void;
  onSearch: () => void;
}) {
  const { t } = useI18n();
  const counts = useNavCounts();
  const lens = useGlassLens<HTMLElement>('[aria-current="page"]');
  const links = (items: Destination[]) =>
    items.map((item) => <NavLink key={item.path} item={item} collapsed={collapsed} count={counts[item.path]} />);

  return (
    <aside className="app-sidebar hidden shrink-0 sm:flex" data-glass="pane" data-sidebar-collapsed={collapsed}>
      <div className="sidebar-head" data-tauri-drag-region="deep">
        {!overlay && (
          <span className={`flex min-w-0 flex-1 items-center gap-2 ${collapsed ? "justify-center" : "pl-1"}`}>
            <img src={brandIcon} alt="" width={24} height={24} aria-hidden="true" />
            {!collapsed && <span className="truncate text-sm font-semibold">FinalSub</span>}
          </span>
        )}
        {!collapsed && (
          <button
            type="button"
            onClick={onToggle}
            className="sidebar-collapse-toggle toolbar-icon-btn"
            aria-label={t("nav.collapse")}
            title={t("nav.collapse")}
          >
            <PanelLeft size={17} strokeWidth={1.75} />
          </button>
        )}
      </div>

      <div className={collapsed ? "px-2 pb-1" : "px-2.5 pb-1"}>
        <button
          type="button"
          onClick={onSearch}
          title={`${t("command.open")} (${MOD_KEY}K)`}
          aria-label={t("command.open")}
          className={`sidebar-search ${collapsed ? "justify-center px-0" : ""}`}
        >
          <Search size={15} aria-hidden="true" />
          {!collapsed && (
            <>
              <span className="truncate">{t("command.trigger")}</span>
              <kbd className="ml-auto font-sans text-xs">{MOD_KEY}K</kbd>
            </>
          )}
        </button>
      </div>

      <nav
        ref={lens}
        data-lens="off"
        aria-label={t("nav.workflow")}
        className={`flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden pb-3 ${collapsed ? "px-2 pt-2" : "px-2.5"}`}
      >
        {!collapsed && <p className="sidebar-section-label">{t("nav.groupMake")}</p>}
        {links(WORKFLOW)}
        {collapsed
          ? <div className="mx-2 my-2 h-px flex-none bg-border-default" role="separator" />
          : <p className="sidebar-section-label">{t("nav.groupResources")}</p>}
        {links(RESOURCES)}
      </nav>

      <div className={`flex flex-none items-center gap-1 pb-2.5 pt-1 ${collapsed ? "flex-col px-2" : "px-2.5"}`}>
        <div className={collapsed ? "w-full" : "min-w-0 flex-1"}>{links([SETTINGS])}</div>
        <ThemeQuickToggle />
      </div>
    </aside>
  );
}

function MobileDock() {
  const { t } = useI18n();
  const pathname = useDestinationPath();
  const counts = useNavCounts();
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => setMoreOpen(false), [pathname]);

  useEffect(() => {
    if (!moreOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [moreOpen]);

  return (
    <>
      <nav className="mobile-dock sm:hidden" data-glass="pane" aria-label={t("nav.workflow")}>
        {DOCK.map((item) => {
          const Icon = item.icon;
          const count = counts[item.path];
          return (
            <Link
              key={item.path}
              to={item.path}
              aria-current={pathname === item.path ? "page" : undefined}
              data-active={pathname === item.path}
              data-stage={item.stage}
              className="mobile-dock-item"
            >
              <span className="relative">
                <Icon size={19} strokeWidth={1.75} className={pathname === item.path ? "stage-ink" : ""} />
                {count?.attention && count.value > 0 && <span className="absolute -right-1.5 -top-1 h-2 w-2 rounded-full bg-[var(--color-attention)]" />}
              </span>
              <span className="max-w-full truncate px-0.5">{t(item.label)}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          aria-expanded={moreOpen}
          aria-haspopup="dialog"
          data-active={moreOpen || DOCK_MORE.some((item) => item.path === pathname)}
          className="mobile-dock-item"
        >
          <Ellipsis size={19} strokeWidth={1.75} />
          <span className="max-w-full truncate">{t("nav.mobileMore")}</span>
        </button>
      </nav>

      {moreOpen && createPortal(
        <div className="fixed inset-0 z-[70] bg-black/45 sm:hidden" role="presentation" onMouseDown={() => setMoreOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("nav.mobileMore")}
            className="modal-panel absolute inset-x-3 bottom-20 max-h-[70vh] overflow-y-auto p-2"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-2 pb-1.5 pt-1">
              <p className="section-title">{t("nav.mobileMore")}</p>
              <button type="button" onClick={() => setMoreOpen(false)} className="toolbar-icon-btn" aria-label={t("common.close")}>
                <X size={16} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {DOCK_MORE.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    aria-current={pathname === item.path ? "page" : undefined}
                    data-stage={item.stage}
                    className={`nav-item h-11 ${pathname === item.path ? "nav-item-active" : ""}`}
                  >
                    <span className="nav-icon"><Icon size={17} strokeWidth={1.75} /></span>
                    <span className="truncate">{t(item.label)}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

/** 旧模型被官方停用后会自动换成新的，价格和声音可能不一样，所以告诉用户一声。 */
function useRetiredModelNotice() {
  const { t } = useI18n();
  const { showToast } = useToast();
  const navigate = useNavigate();
  useEffect(() => {
    takeModelReplacements()
      .then((items) => items.forEach(({ service, from, to }) => showToast("info", t("models.retired", { from, to }), {
        label: t("models.retiredView"),
        run: () => navigate(service === "translation" ? "/translation" : "/models"),
      })))
      .catch(() => {}); // 只是提示；配置读不出来时，用到它的页面会报错
    // 只在启动时问一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

function Frame() {
  useRetiredModelNotice();
  const { pathname } = useLocation();
  const { t } = useI18n();
  const overlay = useOverlayTitlebar();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("finalsub:nav-collapsed") === "true");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  const slots = useMemo<ToolbarSlots>(() => ({ title: titleSlot, actions: actionsSlot }), [actionsSlot, titleSlot]);
  const current = destinations.find((item) => item.path === pathname) ?? destinations[0];

  const toggleCollapsed = useCallback(() => {
    setCollapsed((value) => {
      localStorage.setItem("finalsub:nav-collapsed", String(!value));
      return !value;
    });
  }, []);
  const openPalette = useCallback(() => setPaletteOpen(true), []);

  return (
    <div className="app-frame flex-col sm:flex-row" data-overlay-titlebar={overlay}>
      <LightField />
      <Sidebar collapsed={collapsed} overlay={overlay} onToggle={toggleCollapsed} onSearch={openPalette} />

      <main className="app-main">
        <header className={`app-toolbar ${overlay ? "max-sm:pl-[88px]" : ""}`} data-tauri-drag-region="deep">
          {collapsed && (
            <button
              type="button"
              onClick={toggleCollapsed}
              className="sidebar-collapse-toggle toolbar-icon-btn -ml-1.5 hidden sm:inline-flex"
              aria-label={t("nav.expand")}
              title={t("nav.expand")}
            >
              <PanelLeft size={17} strokeWidth={1.75} />
            </button>
          )}
          <div className="toolbar-title">
            <div ref={setTitleSlot} className="toolbar-title-slot" />
            <h1 className="toolbar-title-default">{t(current.label)}</h1>
          </div>
          <div className="toolbar-cluster" data-glass="capsule">
            <button type="button" onClick={openPalette} className="toolbar-search toolbar-icon-btn sm:hidden" aria-label={t("command.open")}>
              <Search size={17} strokeWidth={1.75} />
            </button>
            <ActivityCenter />
            <span className="toolbar-divider" aria-hidden="true" />
            <div ref={setActionsSlot} className="toolbar-actions" />
          </div>
        </header>

        <div className="app-content">
          <ToolbarSlotsContext.Provider value={slots}>
            <RetainedWorkspace active={pathname === "/"}><HomePage /></RetainedWorkspace>
            <RetainedWorkspace active={pathname === "/dubbing"}><DubbingPage /></RetainedWorkspace>
            <RetainedWorkspace active={pathname === "/proofread"}><ProofreadPage /></RetainedWorkspace>
            <RetainedWorkspace active={pathname === "/subtitle-merge"}><SubtitleMergePage /></RetainedWorkspace>
            <Outlet />
          </ToolbarSlotsContext.Provider>
        </div>
      </main>

      <MobileDock />
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}

export default function Layout() {
  useWorkspaceCloseFlush();
  // 走到这里时外壳、当前页面和光场都画好了，窗口一出来就是完整的界面
  useEffect(revealWindow, []);
  return (
    <TaskFeedProvider>
      <ProofreadWorkspaceProvider>
        <ToastProvider>
          <Frame />
        </ToastProvider>
      </ProofreadWorkspaceProvider>
    </TaskFeedProvider>
  );
}
