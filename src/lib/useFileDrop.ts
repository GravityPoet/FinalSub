import { useEffect, useRef, useState } from "react";
import { listenDragDrop } from "./tauri";

/** 监听拖进窗口的文件；返回值表示正悬停在窗口上，用来点亮投放区。 */
export function useFileDrop(active: boolean, onDrop: (paths: string[]) => void): boolean {
  const [hovering, setHovering] = useState(false);
  const handler = useRef(onDrop);
  handler.current = onDrop;

  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void listenDragDrop((event) => {
      if (disposed) return;
      if (event.type === "enter" || event.type === "over") setHovering(true);
      else setHovering(false);
      if (event.type === "drop" && event.paths.length > 0) handler.current(event.paths);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    return () => {
      disposed = true;
      stop?.();
      setHovering(false);
    };
  }, [active]);

  return hovering;
}
