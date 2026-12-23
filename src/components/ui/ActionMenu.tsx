import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./Button";

export interface ActionMenuItem {
  label: string;
  /** 第二行小字，例如文件的更新时间 */
  detail?: string;
  action: () => void;
  icon?: ReactNode;
  tone?: "danger";
  disabled?: boolean;
  /** 在这一项上方加分隔线 */
  separated?: boolean;
}

export function ActionMenu({ label, children, items, variant = "secondary", align = "right", className = "" }: {
  label: string;
  children?: ReactNode;
  items: ActionMenuItem[];
  variant?: "secondary" | "ghost";
  align?: "left" | "right";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [upward, setUpward] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // 靠近窗口底边的行，菜单往上弹
  useLayoutEffect(() => {
    if (!open) { setUpward(false); return; }
    const anchor = root.current?.getBoundingClientRect();
    const height = menu.current?.offsetHeight ?? 0;
    if (anchor) setUpward(anchor.bottom + height + 12 > window.innerHeight && anchor.top > height + 12);
  }, [open]);
  const close = () => { setOpen(false); root.current?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.focus(); };
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus());
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => { cancelAnimationFrame(frame); document.removeEventListener("pointerdown", outside); };
  }, [open]);
  return <div ref={root} className="relative shrink-0" onKeyDown={(event) => {
    if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); close(); }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (!open) { setOpen(true); return; }
      const buttons = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (current + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
    if (event.key === "Tab") setOpen(false);
  }}>
    <Button type="button" variant={variant} size="sm" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} className={className} onClick={() => setOpen(!open)}>{children ?? label}</Button>
    {open && <div ref={menu} role="menu" aria-label={label} className={`popover absolute z-50 max-h-[60vh] min-w-44 max-w-[min(22rem,calc(100vw-2rem))] overflow-y-auto p-1 ${align === "left" ? "left-0" : "right-0"} ${upward ? "bottom-full mb-1.5" : "top-full mt-1.5"}`}>
      {items.map((item, index) => (
        <div key={index} className={item.separated ? "mt-1 border-t border-border-subtle pt-1" : undefined}>
          <button role="menuitem" type="button" disabled={item.disabled} className={`menu-item whitespace-nowrap disabled:opacity-40 ${item.tone === "danger" ? "text-danger" : ""}`} onClick={() => { close(); item.action(); }}>
            {item.icon}
            <span className="min-w-0 truncate" title={item.detail && item.label}>
              {item.label}
              {item.detail && <span className="block truncate text-xs leading-[17px] text-text-tertiary">{item.detail}</span>}
            </span>
          </button>
        </div>
      ))}
    </div>}
  </div>;
}
