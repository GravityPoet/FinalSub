import { useLayoutEffect, useRef } from "react";

/**
 * 选中项的玻璃片从上一项滑到这一项。位置写成 --lens-* 变量，由 CSS 用弹簧曲线过渡；
 * 第一次出现直接就位，不从角落飞进来。选中项换了、挪了或变宽了会通知 onMoved。
 */
export function useGlassLens<T extends HTMLElement>(selector: string, onMoved?: (target: HTMLElement) => void) {
  const ref = useRef<T>(null);
  const place = useRef(() => {});
  const moved = useRef(onMoved);
  moved.current = onMoved;
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    let frame = 0;
    let last = "";
    place.current = () => {
      const target = box.querySelector<HTMLElement>(selector);
      if (!target?.offsetWidth) {
        box.dataset.lens = "off";
        last = "";
        return;
      }
      const { offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h } = target;
      if (last !== `${x},${y},${w},${h}`) {
        last = `${x},${y},${w},${h}`;
        for (const [name, value] of Object.entries({ x, y, w, h })) box.style.setProperty(`--lens-${name}`, `${value}px`);
        moved.current?.(target);
      }
      if (box.dataset.lens === "on") return;
      box.dataset.lens = "placed";
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { box.dataset.lens = "on"; });
    };
    place.current();
    const observer = new ResizeObserver(() => place.current());
    observer.observe(box);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      place.current = () => {};
    };
  }, [selector]);
  // 换了选中项，或者上面多出一行，每次渲染后都对一遍
  useLayoutEffect(() => place.current());
  return ref;
}
