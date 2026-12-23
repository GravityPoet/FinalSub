import { ChevronDown } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Row } from "../../components/ui/Field";
import { Input, Select } from "../../components/ui/Input";
import { NumberInput } from "../../components/ui/NumberInput";
import { Switch } from "../../components/ui/Switch";
import { useI18n } from "../../lib/i18n";
import { openDialog } from "../../lib/tauri";
import type { PaneProps, SettingsPatch } from "./useAppSettings";

/** 静音检测的几项细调；standard 是出厂值，整数项按整数存 */
const TUNING = [
  { key: "vad_threshold", name: "settings.vadThreshold", hint: "settings.vadThresholdHint", max: 1, step: 0.05, unit: "", standard: 0.5 },
  { key: "vad_min_speech_duration_ms", name: "settings.vadMinSpeech", hint: "settings.vadMinSpeechHint", max: 60_000, step: 10, unit: "ms", standard: 250 },
  { key: "vad_min_silence_duration_ms", name: "settings.vadMinSilence", hint: "settings.vadMinSilenceHint", max: 60_000, step: 10, unit: "ms", standard: 100 },
  { key: "vad_max_speech_duration_s", name: "settings.vadMaxSpeech", hint: "settings.vadMaxSpeechHint", max: 3600, step: 1, unit: "s", standard: 0 },
  { key: "vad_speech_pad_ms", name: "settings.vadPad", hint: "settings.vadPadHint", max: 5000, step: 10, unit: "ms", standard: 30 },
  { key: "vad_samples_overlap", name: "settings.vadOverlap", hint: "settings.vadOverlapHint", max: 1, step: 0.05, unit: "s", standard: 0.1 },
] as const;

const STANDARD_TUNING: SettingsPatch = Object.fromEntries(TUNING.map(({ key, standard }) => [key, standard]));

/** 参考前文：-1 交给 Whisper 自己定，0 是每句单独听 */
const LEAN = 64;

export function ListeningPane({ settings, change }: PaneProps) {
  const { t } = useI18n();
  const context = settings.max_context;
  const tuned = TUNING.some(({ key, standard }) => settings[key] !== standard);

  const pickProgram = async () => {
    const picked = await openDialog({ multiple: false, directory: false });
    if (typeof picked === "string") change({ whisper_command: picked });
  };

  return (
    <>
      <section>
        <h3 className="list-title">Whisper</h3>
        <div className="list-group">
          <Row title={t("settings.skipSilence")} description={t("settings.skipSilenceHint")}>
            <Switch label={t("settings.skipSilence")} checked={settings.use_vad} onChange={(on) => change({ use_vad: on })} />
          </Row>
          {settings.use_vad && (
            <details className="disclosure">
              <summary><ChevronDown size={14} />{t("settings.tuning")}</summary>
              <div className="pb-2">
                {TUNING.map(({ key, name, hint, max, step, unit }) => (
                  <Row key={key} title={t(name)} description={t(hint)}>
                    <NumberInput
                      aria-label={t(name)}
                      className="!w-24 text-right"
                      value={settings[key]}
                      min={0}
                      max={max}
                      step={step}
                      onChange={(value) => change({ [key]: step < 1 ? value : Math.round(value) }, true)}
                    />
                    <span className="w-6 text-[13px] text-text-tertiary">{unit}</span>
                  </Row>
                ))}
                {tuned && <button type="button" className="text-link mx-3.5 my-1.5 text-[13px]" onClick={() => change(STANDARD_TUNING)}>{t("settings.tuningReset")}</button>}
              </div>
            </details>
          )}
          <Row title={t("settings.context")} description={t("settings.contextHint")}>
            {context > 0 && (
              <>
                <NumberInput aria-label={t("settings.contextTokens")} className="!w-20 text-right" value={context} min={1} max={65_536} onChange={(value) => change({ max_context: Math.round(value) }, true)} />
                <span className="text-[13px] text-text-tertiary">token</span>
              </>
            )}
            <Select
              aria-label={t("settings.context")}
              className="!w-36"
              value={context < 0 ? "auto" : context === 0 ? "none" : "some"}
              onChange={(event) => change({ max_context: event.target.value === "auto" ? -1 : event.target.value === "none" ? 0 : LEAN })}
            >
              <option value="auto">{t("settings.contextAuto")}</option>
              <option value="none">{t("settings.contextNone")}</option>
              <option value="some">{t("settings.contextSome")}</option>
            </Select>
          </Row>
        </div>
        <p className="field-hint mt-2 px-0.5">{t("settings.listeningHint")}</p>
      </section>
      <section>
        <h3 className="list-title">{t("settings.program")}</h3>
        <div className="list-group">
          <div className="space-y-2.5 px-3.5 py-3">
            <div className="flex gap-2">
              <Input
                aria-label={t("settings.program")}
                className="min-w-0 flex-1 !font-mono !text-[12.5px]"
                spellCheck={false}
                placeholder={t("settings.programPlaceholder")}
                value={settings.whisper_command}
                onChange={(event) => change({ whisper_command: event.target.value }, true)}
              />
              <Button onClick={() => void pickProgram()}>{t("common.browse")}</Button>
            </div>
            <ul className="field-hint list-disc space-y-1 pl-4">
              <li>{t("settings.programPath")}</li>
              <li>{t("settings.programCommand")}</li>
            </ul>
          </div>
        </div>
      </section>
    </>
  );
}
