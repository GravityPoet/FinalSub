import { useCallback, useEffect, useState } from "react";
import { Check, LoaderCircle, RefreshCw } from "lucide-react";
import { PageToolbar } from "../../components/PageToolbar";
import { Button } from "../../components/ui/Button";
import { FormRow } from "../../components/ui/FormRow";
import { Input, Select } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { Segmented } from "../../components/ui/Segmented";
import { Switch } from "../../components/ui/Switch";
import { useI18n } from "../../lib/i18n";
import { linkCloudVoiceProfile, listCloudVoices, type CloudVoiceSummary, type TtsProviderProfile, type VoiceProfile, type VoiceProfileLanguage } from "../../lib/tauri";
import { reasonText, useProblem } from "../../lib/useProblem";

/** 换了电脑或重装以后，把云端已经训练好的音色加回来，不用重新上传。 */
export function VoiceRecovery({ providers, profiles, onLinked }: {
  providers: TtsProviderProfile[];
  profiles: VoiceProfile[];
  onLinked: (profile: VoiceProfile) => void;
}) {
  const { t, locale } = useI18n();
  const { problem, report, clear, errorAt } = useProblem();
  const [target, setTarget] = useState(providers[0]?.id ?? "");
  const [voices, setVoices] = useState<CloudVoiceSummary[]>([]);
  const [listing, setListing] = useState(false);
  const [listError, setListError] = useState("");
  const [voiceId, setVoiceId] = useState("");
  const [name, setName] = useState("");
  const [language, setLanguage] = useState<VoiceProfileLanguage>(locale === "en" ? "en" : "zh");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);

  const provider = providers.find((item) => item.id === target);
  const listed = provider?.protocol === "elevenlabs";
  const linked = new Set(profiles.filter((profile) => profile.provider_id === target).map((profile) => profile.cloud_voice_id));

  const load = useCallback(() => {
    setListing(true);
    setListError("");
    listCloudVoices(target)
      .then(setVoices)
      .catch((reason) => setListError(reasonText(reason)))
      .finally(() => setListing(false));
  }, [target]);
  useEffect(() => { if (listed) load(); }, [listed, load]);

  const link = async () => {
    clear();
    if (!voiceId.trim()) return report({ spot: "recover-id", message: t("voices.idMissing") });
    if (!name.trim()) return report({ spot: "recover-name", message: t("voices.nameMissing") });
    if (!consent) return report({ spot: "recover-consent", message: t("voices.consentMissing") });
    setBusy(true);
    try {
      onLinked(await linkCloudVoiceProfile({ name: name.trim(), language, provider_id: target, voice_id: voiceId.trim(), consent }));
    } catch (reason) {
      report({ message: reasonText(reason) });
      setBusy(false);
    }
  };

  return (
    <>
      <PageToolbar route="/voices">
        <Button size="sm" variant="primary" disabled={busy || !voiceId.trim()} onClick={() => void link()}>
          {busy && <LoaderCircle size={14} className="animate-spin" />}
          {t(busy ? "voices.linking" : "voices.linkCloud")}
        </Button>
      </PageToolbar>

      <section className="sheet split-detail" data-glass="sheet" aria-label={t("voices.recoveryAction")}>
        <header className="inspector-head">
          <h2 className="truncate text-[15px] font-semibold">{t("voices.recoveryAction")}</h2>
        </header>
        <div className="split-body">
          {problem && !problem.spot && <div className="px-4 pt-4"><Notice tone="danger">{problem.message}</Notice></div>}
          <section className="inspector-section !gap-4">
            <p className="field-hint">{t("voices.recoveryDesc")}</p>
            <FormRow label={t("voices.cloudProvider")} htmlFor="recover-provider">
              <Select id="recover-provider" value={target} onChange={(event) => { setTarget(event.target.value); setVoices([]); setVoiceId(""); setName(""); clear(); }}>
                {providers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
            </FormRow>

            {listed && (
              <FormRow label={t("voices.remoteListTitle")}>
                {listError ? (
                  <Notice tone="danger" action={<Button size="sm" onClick={load}><RefreshCw size={13} />{t("common.retry")}</Button>}>{listError}</Notice>
                ) : listing && voices.length === 0 ? (
                  <p className="field-hint flex items-center gap-2 py-2"><LoaderCircle size={14} className="animate-spin" />{t("voices.loadingRemote")}</p>
                ) : voices.length === 0 ? (
                  <p className="field-hint py-2">{t("voices.remoteEmpty")}</p>
                ) : (
                  <ul className="list-group" role="radiogroup" aria-label={t("voices.remoteListTitle")}>
                    {voices.map((voice) => {
                      const chosen = voice.voice_id === voiceId;
                      const known = linked.has(voice.voice_id);
                      return (
                        <li key={voice.voice_id}>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={chosen}
                            disabled={known}
                            className="list-row w-full text-left disabled:opacity-55"
                            onClick={() => { setVoiceId(voice.voice_id); setName(voice.name); clear(); }}
                          >
                            <span className="min-w-0 flex-1 truncate text-sm font-medium">{voice.name}</span>
                            {known && <span className="field-hint flex-none">{t("voices.alreadyLinked")}</span>}
                            {chosen && <Check size={16} strokeWidth={2.4} className="flex-none text-brand-text" />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </FormRow>
            )}

            <FormRow label={t("voices.cloudVoiceId")} htmlFor="recover-id" error={errorAt("recover-id")} hint={t(listed ? "voices.idFromList" : "voices.slotHint")}>
              <Input id="recover-id" value={voiceId} spellCheck={false} placeholder={listed ? undefined : "S_"} onChange={(event) => { setVoiceId(event.target.value); clear(); }} />
            </FormRow>
            <FormRow label={t("voices.name")} htmlFor="recover-name" error={errorAt("recover-name")}>
              <Input id="recover-name" value={name} maxLength={60} onChange={(event) => { setName(event.target.value); clear(); }} />
            </FormRow>
            <FormRow label={t("voices.language")}>
              <Segmented
                className="self-start"
                label={t("voices.language")}
                value={language}
                onChange={setLanguage}
                options={[{ value: "zh", label: t("language.zh") }, { value: "en", label: t("language.en") }]}
              />
            </FormRow>
            <FormRow label={t("voices.consentLabel")} htmlFor="recover-consent" error={errorAt("recover-consent")} hint={t("voices.consentDesc")}>
              <div className="flex items-center gap-2.5 py-1.5">
                <Switch id="recover-consent" className="flex-none" checked={consent} label={t("voices.linkConsentTitle")} onChange={(next) => { setConsent(next); clear(); }} />
                <span className="text-sm" aria-hidden="true">{t("voices.linkConsentTitle")}</span>
              </div>
            </FormRow>
          </section>
        </div>
      </section>
    </>
  );
}
