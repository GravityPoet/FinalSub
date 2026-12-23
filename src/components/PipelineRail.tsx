import { railStages } from "../lib/stages";
import type { Task } from "../lib/tauri";
import { useI18n } from "../lib/i18n";

/** 一条任务的流水线：机器阶段是色条，人工审核是菱形关卡。 */
export function PipelineRail({ task }: { task: Task }) {
  const { t, locale } = useI18n();
  return (
    <ol className="rail" data-testid="task-pipeline-rail" aria-label={t("tasks.pipelineProgress")}>
      {railStages(task).map((stage) => {
        const label = t(stage.label);
        // 后端写的阶段说明只有中文
        const hint = (locale === "zh" && stage.message) || label;
        const percent = Math.round(stage.progress * 100);
        if (stage.gate) {
          return (
            <li key={stage.key} className="rail-gate" data-state={stage.state} title={hint}>
              <i aria-hidden="true" />
              <span className="rail-label">{label}</span>
            </li>
          );
        }
        return (
          <li key={stage.key} className="rail-stage" data-stage={stage.tone} data-state={stage.state} title={hint}>
            <span className="rail-bar" aria-hidden="true">
              <span className="rail-fill block" style={{ width: `${stage.state === "error" ? Math.max(percent, 8) : percent}%` }} />
            </span>
            <span className="rail-label">
              {label}
              {(stage.state === "running" || stage.state === "paused") && ` ${percent}%`}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
