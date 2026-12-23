import type { StageTone } from "../../lib/stages";

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: "default" | "success" | "warning" | "danger" | "info";
  stage?: StageTone;
}

export function Badge({ variant = "default", stage, className = "", children, ...props }: BadgeProps) {
  return (
    <span
      className={`tag ${className}`}
      data-tone={variant === "default" ? undefined : variant}
      data-stage={stage}
      {...props}
    >
      {children}
    </span>
  );
}
