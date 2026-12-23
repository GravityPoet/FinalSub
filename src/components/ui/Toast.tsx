import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { useI18n } from "../../lib/i18n";

type ToastType = "success" | "error" | "info";

interface ToastAction {
  label: string;
  run: () => void;
}

interface Toast {
  id: string;
  type: ToastType;
  message: string;
  action?: ToastAction;
}

interface ToastContextType {
  showToast: (type: ToastType, message: string, action?: ToastAction) => void;
}

const ICONS = {
  success: <CircleCheck size={17} className="mt-px flex-none text-success" />,
  error: <CircleAlert size={17} className="mt-px flex-none text-danger" />,
  info: <Info size={17} className="mt-px flex-none text-info" />,
};

const ToastContext = createContext<ToastContextType | undefined>(undefined);

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return context;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const removeToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const scheduleRemove = useCallback(
    (id: string, delayMs = 3500) => {
      const existing = timersRef.current.get(id);
      if (existing !== undefined) window.clearTimeout(existing);
      const timer = window.setTimeout(() => {
        timersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, delayMs);
      timersRef.current.set(id, timer);
    },
    [],
  );

  const pauseRemove = useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      timersRef.current.delete(id);
    }
  }, []);

  useEffect(() => {
    const map = timersRef.current;
    return () => {
      map.forEach((timer) => window.clearTimeout(timer));
      map.clear();
    };
  }, []);

  const showToast = useCallback(
    (type: ToastType, message: string, action?: ToastAction) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      setToasts((prev) => [...prev.slice(-4), { id, type, message, action }]);
      scheduleRemove(id, action ? 8000 : type === "error" ? 5000 : 3200);
    },
    [scheduleRemove],
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {typeof document !== "undefined" &&
        toasts.length > 0 &&
        createPortal(
          <div
            role="status"
            aria-live="polite"
            aria-atomic="false"
            className="pointer-events-none fixed inset-x-0 bottom-6 z-[95] mx-auto flex w-fit max-w-[min(560px,calc(100vw-2rem))] flex-col items-center gap-2 max-sm:bottom-24"
          >
            {toasts.map((toast) => (
              <div
                key={toast.id}
                onMouseEnter={() => pauseRemove(toast.id)}
                onMouseLeave={() => scheduleRemove(toast.id, 2000)}
                className="popover pointer-events-auto flex max-w-full items-start gap-2.5 py-2.5 pl-3.5 pr-2"
              >
                {ICONS[toast.type]}
                <p className="min-w-0 flex-1 select-text break-words text-[13.5px] leading-5">{toast.message}</p>
                {toast.action && (
                  <button
                    type="button"
                    onClick={() => {
                      toast.action?.run();
                      removeToast(toast.id);
                    }}
                    className="text-link flex-none px-1 text-[13.5px] leading-5"
                  >
                    {toast.action.label}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => removeToast(toast.id)}
                  aria-label={t("common.close")}
                  className="toolbar-icon-btn -my-0.5 h-6 min-w-6"
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  );
}
