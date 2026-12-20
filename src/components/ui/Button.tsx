interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}

export function Button({
  variant = "secondary",
  size = "md",
  className = "",
  children,
  ...props
}: ButtonProps) {
  const base =
    "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[10px] font-semibold tracking-[-0.01em] transition-all duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/45 active:scale-[0.975] disabled:pointer-events-none disabled:opacity-45";

  const variants = {
    primary: "liquid-primary",
    secondary:
      "liquid-control text-text-primary hover:border-border-strong hover:bg-surface-elevated active:bg-surface-overlay",
    ghost:
      "text-text-secondary hover:bg-surface-overlay/80 hover:text-text-primary active:bg-surface-overlay",
    danger:
      "border border-danger/35 bg-danger text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_14px_-4px_rgba(201,42,66,0.45)] hover:brightness-105 active:brightness-95",
  };

  const sizes = {
    sm: "min-h-8 px-3 py-1.5 text-xs",
    md: "min-h-9 px-3.5 py-2 text-[13px]",
    lg: "min-h-11 rounded-[12px] px-5 py-2.5 text-sm",
  };

  return (
    <button
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
