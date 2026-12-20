interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
}

export function Card({
  interactive = false,
  className = "",
  children,
  ...props
}: CardProps) {
  return (
    <div
      className={`content-panel rounded-[var(--radius-lg)] p-5 ${
        interactive
          ? "cursor-pointer hover:-translate-y-[1px] hover:border-border-strong"
          : ""
      } ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}
