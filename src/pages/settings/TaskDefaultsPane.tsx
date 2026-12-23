import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Row } from "../../components/ui/Field";
import { Select } from "../../components/ui/Input";
import { useI18n } from "../../lib/i18n";
import { ASR_ENGINES, TARGET_LANGUAGE_OPTIONS, engineLabel } from "../../lib/languages";
import { listAsrModels, type AsrModelInfo } from "../../lib/tauri";
import type { PaneProps } from "./useAppSettings";

const FORMATS = ["srt", "vtt", "ass", "lrc", "txt"];

/** 首页新建任务时先填好的内容。 */
export function TaskDefaultsPane({ settings, change }: PaneProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [models, setModels] = useState<AsrModelInfo[] | null>(null);

  useEffect(() => {
    listAsrModels().then(setModels).catch(console.error);
  }, []);

  const engine = settings.asr_engine;
  // 选了还不能用的引擎，当场说清楚差什么、去哪里补
  const gap = engine === "custom-command"
    ? (settings.whisper_command.trim() ? null : { text: t("settings.commandMissing"), action: t("settings.goListening"), to: "/settings?show=listening" })
    : models && !models.some((model) => model.engine_id === engine && model.status === "downloaded")
      ? { text: t(engine === "cloud-asr" ? "settings.cloudNotReady" : "settings.engineNotReady"), action: t("settings.goModels"), to: engine === "cloud-asr" ? "/models?show=cloud-asr" : "/models" }
      : null;

  return (
    <>
      <section>
        <h3 className="list-title">{t("settings.prefill")}</h3>
        <div className="list-group">
          <Row
            title={t("settings.engine")}
            description={gap && (
              <span className="text-warning">
                {gap.text} <button type="button" className="text-link" onClick={() => navigate(gap.to)}>{gap.action}</button>
              </span>
            )}
          >
            <Select aria-label={t("settings.engine")} className="!w-52" value={engine} onChange={(event) => change({ asr_engine: event.target.value })}>
              {ASR_ENGINES.map((id) => <option key={id} value={id}>{engineLabel(id, t)}</option>)}
            </Select>
          </Row>
          <Row title={t("settings.targetLanguage")}>
            <Select aria-label={t("settings.targetLanguage")} className="!w-52" value={settings.target_language} onChange={(event) => change({ target_language: event.target.value })}>
              {!TARGET_LANGUAGE_OPTIONS.some((item) => item.value === settings.target_language) && <option value={settings.target_language}>{settings.target_language}</option>}
              {TARGET_LANGUAGE_OPTIONS.map(({ value, labelKey }) => <option key={value} value={value}>{t(labelKey)}</option>)}
            </Select>
          </Row>
          <Row title={t("settings.format")}>
            <Select aria-label={t("settings.format")} className="!w-52" value={settings.subtitle_output_format} onChange={(event) => change({ subtitle_output_format: event.target.value })}>
              {FORMATS.map((format) => <option key={format} value={format}>{format.toUpperCase()}</option>)}
            </Select>
          </Row>
        </div>
        <p className="field-hint mt-2 px-0.5">{t("settings.prefillHint")}</p>
      </section>
      <section>
        <h3 className="list-title">{t("settings.queue")}</h3>
        <div className="list-group">
          <Row title={t("settings.parallel")} description={t("settings.parallelHint")}>
            <Select aria-label={t("settings.parallel")} className="!w-24" value={settings.max_concurrent_tasks} onChange={(event) => change({ max_concurrent_tasks: Number(event.target.value) })}>
              {[1, 2, 3, 4, 5, 6, 7, 8].map((count) => <option key={count} value={count}>{t("settings.parallelCount", { count })}</option>)}
            </Select>
          </Row>
        </div>
      </section>
    </>
  );
}
