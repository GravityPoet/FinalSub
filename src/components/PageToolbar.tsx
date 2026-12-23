import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";

export interface ToolbarSlots {
  title: HTMLElement | null;
  actions: HTMLElement | null;
}

export const ToolbarSlotsContext = createContext<ToolbarSlots>({ title: null, actions: null });

interface PageToolbarProps {
  /** 所属路由。首页、校对、配音、合成会一直挂在后台，靠它避免隐藏页的按钮串到当前页。 */
  route: string;
  /** 需要覆盖默认标题时才传，例如校对时显示文件名。 */
  title?: ReactNode;
  children?: ReactNode;
}

/** 把页面的标题和操作放进窗口工具栏，页面里不再单独占一行放按钮。 */
export function PageToolbar({ route, title, children }: PageToolbarProps) {
  const { pathname } = useLocation();
  const slots = useContext(ToolbarSlotsContext);
  if (pathname !== route) return null;
  return (
    <>
      {title && slots.title && createPortal(title, slots.title)}
      {children && slots.actions && createPortal(children, slots.actions)}
    </>
  );
}

interface PageProps {
  children: ReactNode;
  className?: string;
  testId?: string;
}

/** 普通滚动页：滚动条贴窗口边，内容限宽居中。 */
export function Page({ children, className = "", testId }: PageProps) {
  return (
    <div className="sheet h-full" data-glass="sheet">
      <div className="page-scroll" data-testid={testId}>
        <div className={`page-body ${className}`}>{children}</div>
      </div>
    </div>
  );
}
