import { useEffect, useRef } from "react";
import { listen, type Event } from "@tauri-apps/api/event";

/**
 * Subscribe to a Tauri event safely across fast mount/unmount cycles.
 * Prevents listener leaks if the component unmounts before `listen()` resolves.
 */
export function useTauriEvent<T>(
  eventName: string | null,
  handler: (payload: T, event: Event<T>) => void,
) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!eventName) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;

    void listen<T>(eventName, (event) => {
      if (!disposed) {
        handlerRef.current(event.payload, event);
      }
    })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [eventName]);
}
