interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: "default" | "success" | "warning" | "danger" | "info";
}

export function Badge({
  variant = "default",
  className = "",
  children,
  ...props
}: BadgeProps) {
  const base =
    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold leading-none tracking-[-0.005em] transition-colors";

  const variants = {
    default: "bg-surface-overlay/85 border-border-subtle text-text-secondary",
    success: "bg-success/12 border-success/24 text-success",
    warning: "bg-warning/12 border-warning/26 text-warning",
    danger: "bg-danger/12 border-danger/26 text-danger",
    info: "bg-info/12 border-info/24 text-info",
  };

  return (
    <span
      className={`${base} ${variants[variant]} ${className}`}
      {...props}
    >
      {children}
    </span>
  );
}
