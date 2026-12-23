import type { ReactNode } from "react";
import { useGlassLens } from "../lib/useGlassLens";

/** 分栏页左边的列表；窗口窄时变成顶部的一排。选中项的玻璃片会滑过去。 */
export function SideList({ label, children }: { label: string; children: ReactNode }) {
  const list = useGlassLens<HTMLElement>('[aria-current="true"]', (item) => item.scrollIntoView({ block: "nearest", inline: "nearest" }));
  return <nav ref={list} data-lens="off" aria-label={label} className="side-list">{children}</nav>;
}

export function SideGroup({ children }: { children: ReactNode }) {
  return <p className="side-list-label">{children}</p>;
}

export function SideItem({ current, onSelect, icon, children, detail, mark, testId }: {
  current: boolean;
  onSelect: () => void;
  icon?: ReactNode;
  children: ReactNode;
  /** 名字下面的小字 */
  detail?: ReactNode;
  /** 右侧状态：圆点、对勾、数字 */
  mark?: ReactNode;
  testId?: string;
}) {
  return (
    <button type="button" className="side-list-item" aria-current={current} data-testid={testId} onClick={onSelect}>
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{children}</span>
        {detail && <span className="side-list-detail">{detail}</span>}
      </span>
      {mark}
    </button>
  );
}
