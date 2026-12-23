interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** attention 只用于“等你处理”的那一步，不当装饰色用。 */
  variant?: "primary" | "secondary" | "ghost" | "danger" | "attention";
  size?: "sm" | "md" | "lg";
}

export function Button({
  variant = "secondary",
  size = "md",
  className = "",
  children,
  ...props
}: ButtonProps) {
  return (
    <button className={`btn btn-${variant} btn-${size} ${className}`} {...props}>
      {children}
    </button>
  );
}
