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
  const base = "inline-flex min-h-9 items-center justify-center gap-2 whitespace-nowrap rounded-lg font-semibold transition-colors duration-150 ease-out focus:outline-none focus:ring-2 focus:ring-brand/30 disabled:pointer-events-none disabled:opacity-50";
  
  const variants = {
    primary: "liquid-primary hover:shadow-brand-glow active:brightness-95",
    secondary: "liquid-control text-text-primary hover:border-border-strong hover:bg-surface-raised active:bg-surface-overlay",
    ghost: "text-text-secondary hover:bg-surface-overlay hover:text-text-primary active:bg-surface-overlay",
    danger: "border border-danger/30 bg-danger text-white shadow-sm hover:bg-danger/90 active:brightness-95",
  };
  
  const sizes = {
    sm: "min-h-8 px-3 py-1.5 text-xs",
    md: "min-h-9 px-3.5 py-2 text-sm",
    lg: "min-h-10 px-4 py-2.5 text-sm",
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
