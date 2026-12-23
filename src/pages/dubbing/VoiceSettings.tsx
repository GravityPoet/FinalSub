import { useMemo, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDown, FolderOpen, RefreshCw } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Field } from "../../components/ui/Field";
import { Input, Select, Textarea } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { Segmented } from "../../components/ui/Segmented";
import { useI18n } from "../../lib/i18n";
import { languageLabelKey } from "../../lib/languages";
import { modelDisplayName, voiceDisplayName } from "../../lib/modelNames";
import { openDialog, type DubbingSession, type SpokenHalf, type TtsModelInfo, type TtsVoice } from "../../lib/tauri";
import { baseName } from "../../lib/files";
import { fitLanguage, fluency, pickSource, readyCloneModel, type ResolvedVoice, type VoiceCatalog, type VoiceChoice } from "./voice";

/** 声音多的模型按语言分组，不用在上百个名字里翻。 */
export function VoiceOptions({ voices }: { voices: TtsVoice[] }) {
  const { t, locale } = useI18n();
  const groups = useMemo(() => {
    const byLanguage = new Map<string, TtsVoice[]>();
    for (const voice of voices) byLanguage.set(voice.language, [...(byLanguage.get(voice.language) ?? []), voice]);
    return [...byLanguage];
  }, [voices]);
  const option = (voice: TtsVoice) => <option key={voice.id} value={voice.id}>{voiceDisplayName(voice, locale)}</option>;
  if (groups.length < 2) return voices.map(option);
  return groups.map(([language, items]) => {
    const key = languageLabelKey(language.split("-")[0]);
    return <optgroup key={language} label={key ? t(key) : language}>{items.map(option)}</optgroup>;
  });
}

const AND = { zh: "和", en: " and ", ja: "と" } as const;

function useLanguageName() {
  const { t } = useI18n();
  return (code: string) => {
    const key = languageLabelKey(code.split("-")[0]);
    return key ? t(key) : code;
  };
}

/** 声音和要念的语言对不上时提醒一句：有口音只是小字，根本不会说用警示。 */
export function LanguageNotice({ model, voice, language }: { model: TtsModelInfo; voice: string; language: string }) {
  const { t, locale } = useI18n();
  const name = useLanguageName();
  const fit = fluency(model, voice, language);
  if (fit === "fluent") return null;
  return fit === "accent" ? (
    <p className="field-hint">
      {t("dubbing.accentHint", { voice: name(model.voices.find(({ id }) => id === voice)?.language ?? ""), language: name(language) })}
    </p>
  ) : (
    <Notice tone="warning">
      {t("dubbing.cannotSpeak", { model: modelDisplayName(model, locale), known: model.languages.map(name).join(AND[locale]), language: name(language) })}
    </Notice>
  );
}

/** 双语字幕只念一种语言，另一种留在字幕里。 */
function SpokenLanguage({ bilingual, onChange }: { bilingual: NonNullable<DubbingSession["bilingual"]>; onChange: (half: SpokenHalf) => void }) {
  const { t } = useI18n();
  const name = useLanguageName();
  const { upper, lower, spoken } = bilingual;
  return (
    <Field label={t("dubbing.spokenLanguage")} hint={spoken === "both" ? undefined : t("dubbing.spokenLanguageHint")}>
      <Segmented
        label={t("dubbing.spokenLanguage")}
        value={spoken}
        onChange={onChange}
        testId="dubbing-spoken-language"
        options={[
          { value: "upper", label: upper ? name(upper) : t("dubbing.upperLine") },
          { value: "lower", label: lower ? name(lower) : t("dubbing.lowerLine") },
          { value: "both", label: t("dubbing.bothLines") },
        ]}
      />
    </Field>
  );
}

interface VoiceSettingsProps {
  catalog: VoiceCatalog;
  choice: VoiceChoice;
  resolved: ResolvedVoice;
  onChange: (choice: VoiceChoice) => void;
  /** 要念的语言，认不出来是空的 */
  language: string;
  bilingual: DubbingSession["bilingual"];
  onSpokenHalf: (half: SpokenHalf) => void;
  disabled: boolean;
  /** 已经用别的声音生成过的句数，大于 0 时给出重做按钮 */
  redoCount: number;
  onRedo: () => void;
}

export function VoiceSettings({ catalog, choice, resolved, onChange, language, bilingual, onSpokenHalf, disabled, redoCount, onRedo }: VoiceSettingsProps) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const { models, providers, profiles } = catalog;
  const { model, provider, profile, problem } = resolved;
  const speaking = models.filter((item) => item.status === "ready" && !item.clone_only);
  const cloneModel = readyCloneModel(models);
  const usable = speaking.length > 0 || Boolean(cloneModel) || providers.length > 0;
  const set = (patch: Partial<VoiceChoice>) => onChange({ ...choice, ...patch });
  const reference = !profile && model?.clone_only;
  // 窄窗里声音设置在字幕表上方，选好了就收成一行，不挡着字幕
  const [unfolded, setUnfolded] = useState(false);
  const folded = !unfolded && !problem;
  const spoken = !profile && model && !model.clone_only ? model.voices.find((voice) => voice.id === choice.voice) : undefined;
  const summary = [
    profile?.name ?? (model ? modelDisplayName(model, locale) : provider?.name),
    spoken && voiceDisplayName(spoken, locale),
  ].filter(Boolean).join(" · ");

  const chooseReference = async () => {
    const selected = await openDialog({ multiple: false, filters: [{ name: t("dubbing.audioFiles"), extensions: ["wav"] }] });
    if (typeof selected === "string") set({ referenceAudio: selected, referenceText: "" });
  };

  if (!usable) {
    return (
      <div className="inspector-section">
        <h2 className="section-title">{t("dubbing.voiceTitle")}</h2>
        <p className="field-hint">{t("dubbing.noVoiceYet")}</p>
        <Button className="self-start" variant="primary" onClick={() => navigate("/models?show=tts")}>{t("dubbing.installVoice")}</Button>
      </div>
    );
  }

  return (
    <fieldset className="voice-fold inspector-section min-w-0" data-folded={folded} disabled={disabled}>
      <h2 className="section-title max-lg:hidden">{t("dubbing.voiceTitle")}</h2>
      <button type="button" className="voice-fold-head lg:hidden" aria-expanded={!folded} onClick={() => setUnfolded(folded)}>
        <span className="section-title">{t("dubbing.voiceTitle")}</span>
        <span className="min-w-0 flex-1 truncate text-[13px] text-text-secondary">{summary}</span>
        <ChevronDown size={16} className={`flex-none text-text-tertiary transition-transform ${folded ? "" : "rotate-180"}`} aria-hidden="true" />
      </button>

      {bilingual && <SpokenLanguage bilingual={bilingual} onChange={onSpokenHalf} />}

      <Field
        label={t("dubbing.source")}
        htmlFor="dubbing-source"
        hint={provider ? t("dubbing.cloudHint") : model ? t("dubbing.localHint") : undefined}
      >
        <Select id="dubbing-source" value={choice.source} onChange={(event) => onChange(fitLanguage(pickSource(choice, event.target.value, catalog), catalog, language))}>
          {!choice.source && <option value="">{t("dubbing.chooseSource")}</option>}
          {profiles.length > 0 && (
            <optgroup label={t("nav.voices")}>
              {profiles.map((item) => <option key={item.id} value={`voice:${item.id}`}>{item.name}</option>)}
            </optgroup>
          )}
          {(speaking.length > 0 || cloneModel) && (
            <optgroup label={t("dubbing.sourceLocal")}>
              {speaking.map((item) => <option key={item.id} value={`local:${item.id}`}>{modelDisplayName(item, locale)}</option>)}
              {cloneModel && <option value={`local:${cloneModel.id}`}>{t("dubbing.sourceReference")}</option>}
            </optgroup>
          )}
          {providers.length > 0 && (
            <optgroup label={t("dubbing.sourceCloud")}>
              {providers.map((item) => <option key={item.id} value={`cloud:${item.id}`}>{item.name}</option>)}
            </optgroup>
          )}
        </Select>
      </Field>

      {problem && choice.source && problem !== "dubbing.cloneReferenceRequired" && (
        <Notice tone="warning" action={<Button size="sm" onClick={() => navigate(problem === "dubbing.cloneEngineUnavailable" ? "/models?show=tts" : "/voices")}>{t("dubbing.goFix")}</Button>}>
          {t(problem)}
        </Notice>
      )}

      {!profile && model && !model.clone_only && (
        <Field label={t("dubbing.voice")} htmlFor="dubbing-voice">
          <Select id="dubbing-voice" value={choice.voice} onChange={(event) => set({ voice: event.target.value })}>
            <VoiceOptions voices={model.voices} />
          </Select>
        </Field>
      )}

      {model && <LanguageNotice model={model} voice={resolved.voice} language={language} />}

      {!profile && provider && (
        <Field label={t("dubbing.voiceId")} htmlFor="dubbing-voice" hint={provider.protocol === "edge-tts" ? t("dubbing.edgeFallbackTip") : undefined}>
          <Input id="dubbing-voice" value={choice.voice} onChange={(event) => set({ voice: event.target.value })} placeholder={provider.voice} spellCheck={false} />
        </Field>
      )}

      {reference && (
        <>
          <Field label={t("dubbing.referenceLabel")} hint={t("dubbing.referenceAudio")}>
            <Button onClick={() => void chooseReference()} className="justify-start! overflow-hidden">
              <FolderOpen size={15} className="flex-none" />
              <span className="truncate">{choice.referenceAudio ? baseName(choice.referenceAudio) : t("dubbing.chooseReference")}</span>
            </Button>
          </Field>
          <Field
            label={t("dubbing.referenceTextLabel")}
            htmlFor="dubbing-reference-text"
            hint={<>{t("dubbing.referenceText")} <button type="button" className="text-link" onClick={() => navigate("/voices?show=new")}>{t("dubbing.createSavedVoice")}</button></>}
          >
            <Textarea id="dubbing-reference-text" value={choice.referenceText} onChange={(event) => set({ referenceText: event.target.value })} rows={3} />
          </Field>
        </>
      )}

      {model?.clone_only && (
        <Field label={t("dubbing.cloneQuality")}>
          <Segmented
            label={t("dubbing.cloneQuality")}
            value={choice.quality}
            onChange={(quality) => set({ quality })}
            options={[
              { value: "standard", label: t("dubbing.cloneStandard") },
              { value: "high", label: t("dubbing.cloneHigh") },
            ]}
          />
        </Field>
      )}

      <Field label={t("dubbing.globalSpeed")} htmlFor="dubbing-speed" action={<span className="text-[12.5px] tabular-nums text-text-secondary">{choice.speed.toFixed(2)}×</span>}>
        <input
          id="dubbing-speed"
          type="range"
          min="0.5"
          max="2"
          step="0.05"
          value={choice.speed}
          onChange={(event) => set({ speed: Number(event.target.value) })}
          className="scrubber w-full"
          style={{ "--fill": `${((choice.speed - 0.5) / 1.5) * 100}%` } as CSSProperties}
        />
      </Field>

      {model && (
        <Field label={t("dubbing.localConcurrency")} hint={t("dubbing.localConcurrencyHint")}>
          <Segmented
            label={t("dubbing.localConcurrency")}
            value={String(choice.concurrency)}
            onChange={(count) => set({ concurrency: Number(count) })}
            options={["1", "2", "3"].map((count) => ({ value: count, label: t("dubbing.lines", { count }) }))}
          />
        </Field>
      )}

      {redoCount > 0 && !problem && (
        <Button onClick={onRedo}>
          <RefreshCw size={14} />
          {t("dubbing.redoAll", { count: redoCount })}
        </Button>
      )}
    </fieldset>
  );
}
