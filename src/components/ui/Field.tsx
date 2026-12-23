import type { ReactNode } from "react";

interface FieldProps {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  /** 标签右侧的小操作，例如“获取列表” */
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function Field({ label, htmlFor, hint, action, className = "", children }: FieldProps) {
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      <div className="flex min-h-[17px] items-center justify-between gap-2">
        <label className="field-label" htmlFor={htmlFor}>
          {label}
        </label>
        {action}
      </div>
      {children}
      {hint && <p className="field-hint">{hint}</p>}
    </div>
  );
}

interface RowProps {
  id?: string;
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  className?: string;
  children?: ReactNode;
}

/** 左边说明、右边控件的一行；放进 .list-group 里就是 macOS 的分组设置列表。 */
export function Row({ id, title, description, icon, className = "", children }: RowProps) {
  return (
    <div id={id} className={`list-row ${className}`}>
      {icon}
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] font-medium leading-5 text-text-primary">{title}</div>
        {description && <div className="field-hint mt-0.5">{description}</div>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  );
}
