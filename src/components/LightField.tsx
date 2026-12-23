import { useEffect, useMemo, useRef } from "react";
import { useLocation } from "react-router-dom";
import { createLightField, type LightField as Field, type LightMix, type LightState } from "../lib/lightField";
import { railStages, type StageTone } from "../lib/stages";
import { useTaskFeed } from "../lib/taskFeed";

const FAINT: LightMix = { source: 0.16, subtitle: 0.16, translate: 0.16, dub: 0.16, compose: 0.16 };

/** 每个页面点亮自己那条轨道的光，其余几条只留一点底色 */
const ROUTE_LIGHT: Record<string, LightMix> = {
  "/tasks": { source: 0.4, subtitle: 0.5, translate: 0.45, dub: 0.45, compose: 0.45 },
  "/proofread": { subtitle: 1, translate: 0.7 },
  "/dubbing": { dub: 1, translate: 0.35 },
  "/subtitle-merge": { compose: 1, subtitle: 0.4 },
  "/translation": { translate: 1, subtitle: 0.6 },
  "/models": { source: 0.9, translate: 0.5 },
  "/voices": { dub: 0.9, compose: 0.4 },
  "/logs": { source: 0.8 },
  "/settings": { source: 0.8, translate: 0.35 },
};

const TONE_LIGHT: Partial<Record<StageTone, LightMix>> = {
  subtitle: { subtitle: 1, translate: 0.8 },
  dub: { dub: 1 },
  compose: { compose: 1 },
};

let field: Field | null = null;
let recipe: LightMix = { source: 0.35, subtitle: 1 };

/** 首页的轨道开关直接控制光：打开配音，青色的光就流进来。 */
export function setRecipeLight(mix: LightMix) {
  recipe = mix;
  field?.wake();
}

/** 按下“开始处理”：一道光从左扫到右 */
export function surgeLight() {
  field?.surge();
}

export function LightField() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { pathname } = useLocation();
  const { tasks } = useTaskFeed();

  const active = useMemo(() => {
    const mixes = tasks
      .filter((task) => task.status === "running")
      .map((task) => TONE_LIGHT[railStages(task).find((stage) => stage.state === "running")?.tone ?? "subtitle"] ?? {});
    return mixes.length ? Object.assign({}, ...mixes) as LightMix : null;
  }, [tasks]);

  const state = useRef<() => LightState>(() => ({ mix: FAINT, running: false }));
  state.current = () => ({
    mix: {
      ...FAINT,
      ...(pathname === "/" ? recipe : ROUTE_LIGHT[pathname]),
      ...(pathname === "/tasks" ? active : null),
    },
    running: Boolean(active),
  });

  useEffect(() => {
    if (!canvas.current) return;
    field = createLightField(canvas.current, () => state.current());
    document.documentElement.dataset.light = field ? "on" : "off";
    return () => {
      field?.dispose();
      field = null;
    };
  }, []);

  useEffect(() => { field?.wake(); }, [active, pathname]);

  return <canvas ref={canvas} className="light-field" aria-hidden="true" />;
}
