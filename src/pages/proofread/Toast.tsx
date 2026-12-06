import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, XCircle, AlertCircle, X } from "lucide-react";

type ToastType = "success" | "error" | "info";

interface Toast {
  id: string;
  type: ToastType;
  message: string;
}

interface ToastContextType {
  showToast: (type: ToastType, message: string) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return context;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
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
    (type: ToastType, message: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      setToasts((prev) => [...prev.slice(-4), { id, type, message }]);
      scheduleRemove(id, type === "error" ? 5000 : 3200);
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
            className="pointer-events-none fixed right-4 top-4 z-[95] flex w-full max-w-md flex-col gap-2.5"
          >
            {toasts.map((toast) => {
              const icon =
                toast.type === "success" ? (
                  <CheckCircle2 className="mt-0.5 shrink-0 text-success" size={18} />
                ) : toast.type === "error" ? (
                  <XCircle className="mt-0.5 shrink-0 text-danger" size={18} />
                ) : (
                  <AlertCircle className="mt-0.5 shrink-0 text-info" size={18} />
                );

              const ringStyle =
                toast.type === "success"
                  ? "border-success/25"
                  : toast.type === "error"
                    ? "border-danger/30"
                    : "border-info/25";

              return (
                <div
                  key={toast.id}
                  onMouseEnter={() => pauseRemove(toast.id)}
                  onMouseLeave={() => scheduleRemove(toast.id, 2000)}
                  className={`pointer-events-auto flex items-start gap-3 rounded-2xl border bg-surface-raised p-3.5 shadow-lg transition-all duration-200 ${ringStyle}`}
                >
                  {icon}
                  <div className="flex-1 break-words font-sans text-sm font-medium leading-relaxed text-text-primary">
                    {toast.message}
                  </div>
                  <button
                    type="button"
                    onClick={() => removeToast(toast.id)}
                    aria-label="Close notification"
                    className="shrink-0 rounded-lg p-1 text-text-tertiary transition hover:bg-surface-overlay hover:text-text-primary"
                  >
                    <X size={14} />
                  </button>
                </div>
              );
            })}
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  );
}
