import type { ReactNode } from "react";

/** 表单的一行：左边标签、右边控件，出错信息紧跟着控件。 */
export function FormRow({ label, htmlFor, hint, error, children }: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="form-row">
      <label className="field-label" htmlFor={htmlFor}>{label}</label>
      <div className="flex min-w-0 flex-col gap-1.5">
        {children}
        {error && <p className="field-error" role="alert">{error}</p>}
        {hint && <p className="field-hint">{hint}</p>}
      </div>
    </div>
  );
}
