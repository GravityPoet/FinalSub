import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

const IS_MAC_APP =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window && /Mac/i.test(navigator.platform || navigator.userAgent);

/**
 * macOS 桌面端的红绿灯直接浮在侧栏上，需要留出位置；
 * 全屏时红绿灯会收起，这块留白也要还回来。
 */
export function useOverlayTitlebar(): boolean {
  const [overlay, setOverlay] = useState(IS_MAC_APP);

  useEffect(() => {
    if (!IS_MAC_APP) return;
    const appWindow = getCurrentWindow();
    let timer = 0;
    let disposed = false;
    const sync = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void appWindow.isFullscreen().then((fullscreen) => {
          if (!disposed) setOverlay(!fullscreen);
        }).catch(() => undefined);
      }, 80);
    };
    sync();
    const listening = appWindow.onResized(sync);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      void listening.then((stop) => stop()).catch(() => undefined);
    };
  }, []);

  return overlay;
}
