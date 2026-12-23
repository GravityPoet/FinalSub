import { useCallback, useState } from "react";

/** spot 是出错控件的 id；没有对应控件的错误显示在最上面 */
export interface Problem {
  spot?: string;
  message: string;
}

export const reasonText = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

/** 表单出错时直接把光标送到要改的那一格。 */
export function useProblem() {
  const [problem, setProblem] = useState<Problem | null>(null);
  const report = useCallback((found: Problem) => {
    setProblem(found);
    const { spot } = found;
    if (spot) window.setTimeout(() => document.getElementById(spot)?.focus(), 0);
  }, []);
  const clear = useCallback(() => setProblem(null), []);
  return {
    problem,
    report,
    clear,
    errorAt: (spot: string) => problem?.spot === spot ? problem.message : undefined,
  };
}
