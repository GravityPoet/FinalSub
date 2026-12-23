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
  title: ReactNode;
  titleId?: string;
  subtitle?: ReactNode;
  size?: ModalSize;
  closeLabel?: string;
  disableClose?: boolean;
  hideCloseButton?: boolean;
  bodyClassName?: string;
  panelClassName?: string;
  footer?: ReactNode;
  children: ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  titleId: externalTitleId,
  subtitle,
  size = "md",
  closeLabel = "Close",
  disableClose = false,
  hideCloseButton = false,
  bodyClassName = "",
  panelClassName = "",
  footer,
  children,
}: ModalProps) {
  const generatedTitleId = useId();
  const titleId = externalTitleId ?? generatedTitleId;
  const dialogRef = useRef<HTMLDivElement>(null);

  const safeClose = () => {
    if (!disableClose) onClose();
  };

  useDialogFocus(open, safeClose, dialogRef);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-3 sm:p-4 outline-none"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) safeClose();
      }}
    >
      <div
        className={`modal-panel flex max-h-[90vh] w-full ${SIZE_CLASSES[size]} flex-col overflow-hidden text-text-primary ${panelClassName}`}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-border-subtle px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="font-display text-h2 text-text-primary">{title}</h2>
            {subtitle && <p className="mt-1 text-[13px] leading-5 text-text-secondary">{subtitle}</p>}
          </div>
          {!hideCloseButton && (
            <button
              type="button"
              onClick={safeClose}
              disabled={disableClose}
              aria-label={closeLabel}
              title={closeLabel}
              className="toolbar-icon-btn -mr-1.5 -mt-1 disabled:opacity-40"
            >
              <X size={16} />
            </button>
          )}
        </div>

        <div className={`min-h-0 flex-1 overflow-y-auto px-5 py-4 ${bodyClassName}`}>{children}</div>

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
