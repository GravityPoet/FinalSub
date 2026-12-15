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
      className={`content-panel rounded-[var(--radius-lg)] p-5 transition-colors duration-150 ${
        interactive ? "cursor-pointer hover:border-border-default hover:bg-surface-raised" : ""
      } ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}
