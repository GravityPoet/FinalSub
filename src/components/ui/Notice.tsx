import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";

const ICONS = { info: Info, warning: TriangleAlert, danger: CircleAlert, success: CircleCheck };

interface NoticeProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  tone?: keyof typeof ICONS;
  action?: ReactNode;
}

export function Notice({ tone = "info", action, className = "", children, ...props }: NoticeProps) {
  const Icon = ICONS[tone];
  return (
    <div
      className={`notice ${className}`}
      data-tone={tone}
      role={tone === "danger" ? "alert" : "status"}
      {...props}
    >
      <Icon size={15} aria-hidden="true" />
      <div className="min-w-0 flex-1 break-words">{children}</div>
      {action && <div className="notice-action">{action}</div>}
    </div>
  );
}
