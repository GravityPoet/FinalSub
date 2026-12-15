import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

import { useDialogFocus } from "../../lib/useDialogFocus";

export type ModalSize = "sm" | "md" | "lg" | "xl" | "2xl" | "4xl";

const SIZE_CLASSES: Record<ModalSize, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-xl",
  "2xl": "max-w-3xl",
  "4xl": "max-w-4xl",
};

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  titleId?: string;
  subtitle?: ReactNode;
  eyebrow?: ReactNode;
  icon?: ReactNode;
  size?: ModalSize;
  maxWidthClass?: string;
  closeLabel?: string;
  disableClose?: boolean;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  hideCloseButton?: boolean;
  bodyClassName?: string;
  panelClassName?: string;
  footer?: ReactNode;
  children: ReactNode;
  zIndexClass?: string;
  ariaLabel?: string;
}

export function Modal({
  open,
  onClose,
  title,
  titleId: externalTitleId,
  subtitle,
  eyebrow,
  icon,
  size = "md",
  maxWidthClass,
  closeLabel = "Close",
  disableClose = false,
  closeOnBackdrop = true,
  closeOnEscape = true,
  hideCloseButton = false,
  bodyClassName = "",
  panelClassName = "",
  footer,
  children,
  zIndexClass = "z-[70]",
  ariaLabel,
}: ModalProps) {
  const generatedTitleId = useId();
  const titleId = externalTitleId ?? generatedTitleId;
  const isCustomContent = Boolean(externalTitleId && !title);
  const dialogRef = useRef<HTMLDivElement>(null);

  const safeEscapeClose = () => {
    if (!disableClose && closeOnEscape) onClose();
  };
  const safeBackdropClose = () => {
    if (!disableClose && closeOnBackdrop) onClose();
  };
  const safeClose = () => {
    if (!disableClose) onClose();
  };

  useDialogFocus(open, safeEscapeClose, dialogRef);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby={title || externalTitleId ? titleId : undefined}
      aria-label={!title && !externalTitleId ? ariaLabel : undefined}
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center bg-black/45 p-3 sm:p-4 backdrop-blur-sm outline-none`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) safeBackdropClose();
      }}
    >
      <div
        className={`flex max-h-[90vh] w-full ${maxWidthClass ?? SIZE_CLASSES[size]} flex-col overflow-hidden rounded-[var(--radius-xl)] border border-border-default bg-surface-raised text-text-primary shadow-lg ${panelClassName}`}
      >
        {!isCustomContent && (title || !hideCloseButton) && (
          <div className="flex shrink-0 items-start justify-between gap-4 border-b border-border-subtle px-5 py-4">
            <div className="flex min-w-0 items-start gap-3">
              {icon && <div className="shrink-0">{icon}</div>}
              <div className="min-w-0">
                {eyebrow && (
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brand">
                    {eyebrow}
                  </p>
                )}
                {title && (
                  <h2
                    id={titleId}
                    className="font-display text-h2 font-bold text-text-primary"
                  >
                    {title}
                  </h2>
                )}
                {subtitle && (
                  <p className="mt-1 text-xs leading-5 text-text-secondary">
                    {subtitle}
                  </p>
                )}
              </div>
            </div>
            {!hideCloseButton && (
              <button
                type="button"
                onClick={safeClose}
                disabled={disableClose}
                aria-label={closeLabel}
                title={closeLabel}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-text-tertiary transition hover:bg-surface-overlay hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50 disabled:pointer-events-none disabled:opacity-40"
              >
                <X size={16} />
              </button>
            )}
          </div>
        )}

        {isCustomContent ? (
          children
        ) : (
          <div className={`min-h-0 flex-1 overflow-y-auto px-5 py-4 ${bodyClassName}`}>
            {children}
          </div>
        )}

        {footer && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2.5 border-t border-border-subtle px-5 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
