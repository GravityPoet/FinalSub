import type { ReactNode } from "react";

interface EmptyStateProps {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className = "" }: EmptyStateProps) {
  return (
    <div className={`empty-state ${className}`}>
      {icon && <div className="mb-3 text-text-tertiary">{icon}</div>}
      <p className="text-h3 text-text-primary">{title}</p>
      {description && <p className="mt-1.5 max-w-[44ch] text-sm text-text-secondary">{description}</p>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
