import { useEffect, useRef, useState } from "react";
import { ChevronDown, Ellipsis, LoaderCircle, Trash2, Volume2 } from "lucide-react";
import { PageToolbar } from "../../components/PageToolbar";
import { UnsavedMark, type SaveHandle } from "../../components/UnsavedGuard";
import { ActionMenu } from "../../components/ui/ActionMenu";
import { Button } from "../../components/ui/Button";
import { FormRow } from "../../components/ui/FormRow";
import { Input, Select } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { SecretInput } from "../../components/ui/SecretInput";
import { Switch } from "../../components/ui/Switch";
import { useToast } from "../../components/ui/Toast";
import { CLONE_SECRETS, TTS_SERVICES, storeTtsSecrets, storedTtsSecrets, ttsDefaultName, ttsServiceOf } from "../../lib/cloudTts";
import { useI18n, type TranslationKey } from "../../lib/i18n";
import { deleteTtsProvider, fileAssetUrl, openUrl, saveTtsProvider, testTtsProvider, type TtsProviderProfile, type TtsProviderProtocol } from "../../lib/tauri";
import { reasonText, useProblem, type Problem } from "../../lib/useProblem";
import { RemoveDialog } from "./RemoveDialog";

const MICROSOFT_VOICES = ["zh-CN-XiaoxiaoNeural", "zh-CN-YunxiNeural", "en-US-AriaNeural", "en-US-GuyNeural", "ja-JP-NanamiNeural", "ko-KR-SunHiNeural"];

/** 常用声音，输入时可以直接选 */
const VOICES: Partial<Record<TtsProviderProtocol, string[]>> = {
  "azure-speech": MICROSOFT_VOICES,
  "edge-tts": MICROSOFT_VOICES,
  volcengine: [
    "zh_female_shuangkuaisisi_uranus_bigtts",
    "zh_female_xiaohe_uranus_bigtts",
    "zh_male_yunzhou_uranus_bigtts",
    "zh_male_xiaotian_uranus_bigtts",
    "zh_female_vv_jupiter_bigtts",
  ],
};

const VOICE_HINTS: Partial<Record<TtsProviderProtocol, TranslationKey>> = {
  elevenlabs: "models.voiceHintElevenlabs",
  volcengine: "models.voiceHintVolcengine",
};

const RESOURCES: Array<{ value: string; label: TranslationKey }> = [
  { value: "seed-tts-2.0", label: "models.ttsCloudVolcResource20" },
  { value: "seed-tts-1.0", label: "models.ttsCloudVolcResource10" },
  { value: "seed-tts-1.0-concurr", label: "models.ttsCloudVolcResource10Concurrent" },
];

interface TtsServiceEditorProps {
  profile: TtsProviderProfile;
  /** 密钥存过了；先按它显示，随后再核对 */
  keyed: boolean;
  /** 已经保存的全部云端配音服务 */
  providers: TtsProviderProfile[];
  handle: SaveHandle;
  onDirty: (dirty: boolean, name: string) => void;
  onSaved: (profile: TtsProviderProfile) => void;
  onRemoved: (id: string) => void;
}

const same = (left: TtsProviderProfile, right: TtsProviderProfile) =>
  (Object.keys(left) as Array<keyof TtsProviderProfile>).every((key) => left[key] === right[key]);

/** 一个云端配音服务的全部设置。换一个来编辑时整个组件重建，输入过的密钥不会串。 */
export function TtsServiceEditor({ profile, keyed, providers, handle, onDirty, onSaved, onRemoved }: TtsServiceEditorProps) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const { problem, report, clear, errorAt } = useProblem();
  const [draft, setDraft] = useState(profile);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [stored, setStored] = useState<Record<string, boolean>>({ apiKey: keyed });
  const [busy, setBusy] = useState<"" | "save" | "test" | "remove">("");
  const [sample, setSample] = useState<{ path: string; seconds: string } | null>(null);
  const [failure, setFailure] = useState("");
  const [removing, setRemoving] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => player.current?.pause(), []);

  const exists = providers.some((item) => item.id === profile.id);
  const dirty = Object.values(typed).some((value) => value.trim()) || !same(draft, profile);
  const { id, protocol, endpoint, region } = draft;
  const needsKey = protocol !== "edge-tts";
  const needsAddress = protocol === "openai-compatible" || protocol === "elevenlabs";

  const firstLook = useRef(true);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      void storedTtsSecrets({ id, protocol, endpoint, region }).catch(() => ({})).then((found) => { if (current) setStored(found); });
    }, firstLook.current ? 0 : 300);
    firstLook.current = false;
    return () => { current = false; window.clearTimeout(timer); };
  }, [id, protocol, endpoint, region]);

  const patch = (next: Partial<TtsProviderProfile>) => {
    setDraft((current) => ({ ...current, ...next }));
    setSample(null);
    setFailure("");
    clear();
  };

  /** 字幕要发去的地方变了：之前的许可和刚输入的密钥都不作数，得重新来。 */
  const sendTo = (next: Partial<TtsProviderProfile>) => {
    patch({ ...next, text_upload_consent: false });
    setTyped({});
    setStored({});
  };

  const pickService = (next: TtsProviderProtocol) => {
    const service = ttsServiceOf(next);
    const renamed = draft.name.trim() !== "" && draft.name !== ttsDefaultName(ttsServiceOf(protocol), t);
    sendTo({ name: renamed ? draft.name : ttsDefaultName(service, t), protocol: next, ...service.defaults });
  };

  const check = async (complete: boolean): Promise<Problem | null> => {
    if (!draft.name.trim()) return { spot: "tts-name", message: t("models.nameMissing") };
    if (new TextEncoder().encode(draft.name.trim()).length > 80) return { spot: "tts-name", message: t("models.nameTooLong") };
    if (needsAddress && !endpoint.trim()) return { spot: "tts-endpoint", message: t("translation.endpointMissing") };
    if (protocol === "azure-speech" && !region.trim() && !endpoint.trim()) return { spot: "tts-region", message: t("models.regionMissing") };
    if (needsAddress && !draft.model.trim()) return { spot: "tts-model", message: t("models.modelMissing") };
    if (!draft.voice.trim()) return { spot: "tts-voice", message: t("models.voiceMissing") };
    if (!complete) return null;
    if (needsKey && !typed.apiKey?.trim() && !(await storedTtsSecrets(draft)).apiKey) {
      return { spot: "tts-secret-apiKey", message: t("translation.keyMissing", { secrets: "API Key" }) };
    }
    if (!draft.text_upload_consent) return { spot: "tts-consent", message: t("models.consentMissing") };
    return null;
  };

  const save = async (complete = false): Promise<boolean> => {
    setBusy("save");
    clear();
    try {
      const found = await check(complete);
      if (found) { report(found); return false; }
      const fresh = Object.fromEntries(Object.entries(typed).map(([field, value]) => [field, value.trim()]).filter(([, value]) => value));
      const saved = await saveTtsProvider(draft);
      setDraft(saved);
      try {
        await storeTtsSecrets(saved, fresh);
        setTyped({});
        setStored(await storedTtsSecrets(saved));
      } finally {
        onSaved(saved);
      }
      showToast("success", t("translation.savedService", { name: saved.name }));
      return true;
    } catch (reason) {
      report({ message: reasonText(reason) });
      return false;
    } finally {
      setBusy("");
    }
  };

  useEffect(() => { handle.current = () => save(); });
  useEffect(() => { onDirty(dirty, draft.name); }, [dirty, draft.name, onDirty]);

  const play = (path: string) => {
    const url = fileAssetUrl(path);
    if (!url) return;
    player.current ??= new Audio();
    // 每次试听都写同一个文件，加个后缀避开缓存
    player.current.src = `${url}?v=${Date.now()}`;
    void player.current.play().catch(() => undefined);
  };

  const unsaved = dirty || !exists;
  const test = async () => {
    setSample(null);
    setFailure("");
    clear();
    if (unsaved) {
      if (!await save(true)) return;
    } else {
      const found = await check(true).catch((reason): Problem => ({ message: reasonText(reason) }));
      if (found) { report(found); return; }
    }
    setBusy("test");
    try {
      const result = await testTtsProvider(profile.id);
      setSample({ path: result.output_path, seconds: (result.duration_ms / 1000).toFixed(1) });
      play(result.output_path);
    } catch (reason) {
      setFailure(reasonText(reason));
    } finally {
      setBusy("");
    }
  };

  const remove = async () => {
    setBusy("remove");
    try {
      await deleteTtsProvider(profile.id);
      onRemoved(profile.id);
      showToast("success", t("models.removed", { name: profile.name }));
    } catch (reason) {
      setRemoving(false);
      setBusy("");
      report({ message: reasonText(reason) });
    }
  };

  const secret = (field: string, label: string) => {
    const spot = `tts-secret-${field}`;
    return (
      <FormRow
        key={field}
        label={label}
        htmlFor={spot}
        error={errorAt(spot)}
        hint={typed[field]?.trim() ? t("translation.toSaveSecretStore") : stored[field] ? t("translation.savedSecretStore") : undefined}
      >
        <SecretInput
          id={spot}
          value={typed[field] ?? ""}
          stored={Boolean(stored[field])}
          onChange={(value) => { setTyped((current) => ({ ...current, [field]: value })); setSample(null); setFailure(""); clear(); }}
        />
      </FormRow>
    );
  };

  const voices = VOICES[protocol];
  const voiceHint = VOICE_HINTS[protocol];

  return (
    <>
      <PageToolbar route="/models">
        {dirty && <UnsavedMark />}
        <Button size="sm" variant="primary" disabled={!unsaved || busy !== ""} onClick={() => void save()}>{t("common.save")}</Button>
      </PageToolbar>

      <section className="sheet split-detail" data-glass="sheet" aria-label={draft.name}>
        <header className="inspector-head">
          <Input
            id="tts-name"
            aria-label={t("models.serviceName")}
            aria-invalid={errorAt("tts-name") ? true : undefined}
            title={t("models.serviceName")}
            className="quiet-input -ml-2.5 !w-auto min-w-0 flex-1 !text-[15px] font-semibold"
            maxLength={80}
            value={draft.name}
            onChange={(event) => patch({ name: event.target.value })}
          />
          {exists && (
            <ActionMenu
              label={t("models.moreActions", { name: profile.name })}
              variant="ghost"
              className="!px-2"
              items={[{ label: t("models.removeService"), icon: <Trash2 size={14} />, tone: "danger", action: () => setRemoving(true) }]}
            >
              <Ellipsis size={16} />
            </ActionMenu>
          )}
        </header>

        <div className="split-body">
          {(errorAt("tts-name") || (problem && !problem.spot) || protocol === "edge-tts" || protocol === "volcengine") && (
            <div className="space-y-2.5 px-4 pt-4">
              {(errorAt("tts-name") || (problem && !problem.spot)) && <Notice tone="danger">{problem?.message}</Notice>}
              {protocol === "edge-tts" && <Notice tone="warning">{t("models.edgeNotice")}</Notice>}
              {protocol === "volcengine" && <Notice>{t("models.volcengineNotice")}</Notice>}
            </div>
          )}

          <section className="inspector-section !gap-4">
            <FormRow label={t("models.service")} htmlFor="tts-service">
              <Select id="tts-service" value={protocol} onChange={(event) => pickService(event.target.value as TtsProviderProtocol)}>
                {TTS_SERVICES.map((service) => (
                  <option
                    key={service.protocol}
                    value={service.protocol}
                    // 豆包只能有一份设置
                    disabled={service.protocol === "volcengine" && providers.some((item) => item.protocol === "volcengine" && item.id !== profile.id)}
                  >
                    {t(service.label)}
                  </option>
                ))}
              </Select>
            </FormRow>

            {protocol === "azure-speech" && (
              <FormRow label={t("models.region")} htmlFor="tts-region" error={errorAt("tts-region")} hint={t("models.regionHint")}>
                <Input id="tts-region" value={region} spellCheck={false} placeholder="japaneast" onChange={(event) => sendTo({ region: event.target.value })} />
              </FormRow>
            )}

            {(needsAddress || protocol === "azure-speech") && (
              <FormRow
                label={needsAddress ? t("translation.endpointUrl") : t("translation.optionalField", { field: t("translation.endpointUrl") })}
                htmlFor="tts-endpoint"
                error={errorAt("tts-endpoint")}
              >
                <Input
                  id="tts-endpoint"
                  value={endpoint}
                  spellCheck={false}
                  placeholder={needsAddress ? "https://" : t("models.endpointFromRegion")}
                  onChange={(event) => sendTo({ endpoint: event.target.value })}
                />
              </FormRow>
            )}

            {needsKey && secret("apiKey", "API Key")}

            {needsAddress && (
              <FormRow label={t("translation.modelName")} htmlFor="tts-model" error={errorAt("tts-model")}>
                <Input id="tts-model" value={draft.model} spellCheck={false} placeholder={t("models.modelPlaceholder")} onChange={(event) => patch({ model: event.target.value })} />
              </FormRow>
            )}

            {protocol === "volcengine" && (
              <FormRow label={t("models.ttsCloudVolcResource")} htmlFor="tts-resource">
                <Select id="tts-resource" value={draft.resource_id || RESOURCES[0].value} onChange={(event) => patch({ resource_id: event.target.value })}>
                  {RESOURCES.map(({ value, label }) => <option key={value} value={value}>{t(label)}</option>)}
                </Select>
              </FormRow>
            )}

            <FormRow
              label={t("models.defaultVoice")}
              htmlFor="tts-voice"
              error={errorAt("tts-voice")}
              hint={voiceHint && (
                <>
                  {t(voiceHint)}
                  {protocol === "volcengine" && (
                    <button type="button" className="text-link ml-1.5" onClick={() => void openUrl("https://www.volcengine.com/docs/6561/1257544")}>{t("models.ttsCloudVolcVoiceDocs")}</button>
                  )}
                </>
              )}
            >
              <Input id="tts-voice" value={draft.voice} spellCheck={false} list={voices && "tts-voices"} onChange={(event) => patch({ voice: event.target.value })} />
              {voices && <datalist id="tts-voices">{voices.map((voice) => <option key={voice} value={voice} />)}</datalist>}
            </FormRow>

            {protocol === "edge-tts" && (
              <FormRow label={t("translation.optionalField", { field: t("models.edgeLocale") })} htmlFor="tts-region" hint={t("models.edgeLocaleHint")}>
                <Input id="tts-region" value={region} spellCheck={false} placeholder="zh-CN" onChange={(event) => patch({ region: event.target.value })} />
              </FormRow>
            )}

            <FormRow label={t("models.consentText")} htmlFor="tts-consent" error={errorAt("tts-consent")} hint={t("models.consentTextHint")}>
              <Switch id="tts-consent" className="my-1.5" checked={draft.text_upload_consent} label={t("models.consentText")} onChange={(text_upload_consent) => patch({ text_upload_consent })} />
            </FormRow>
          </section>

          <section className="inspector-section">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="mr-auto min-w-0">
                <h3 className="section-title">{t("models.testTitle")}</h3>
                <p className="field-hint">{t(needsKey ? "models.testTtsHint" : "models.testTtsFreeHint")}</p>
              </div>
              <Button disabled={busy !== ""} onClick={() => void test()}>
                {busy === "test" ? <LoaderCircle size={14} className="animate-spin" /> : <Volume2 size={14} />}
                {t(busy === "test" ? "models.synthesizing" : unsaved ? "models.saveAndListen" : "models.listen")}
              </Button>
            </div>
            {failure && <Notice tone="danger">{failure}</Notice>}
            {sample && (
              <Notice tone="success" action={<Button size="sm" onClick={() => play(sample.path)}>{t("models.listenAgain")}</Button>}>
                {t("models.testTtsDone", { seconds: sample.seconds })}
              </Notice>
            )}
          </section>

          {protocol === "volcengine" && (
            <details className="disclosure">
              <summary><ChevronDown size={15} aria-hidden="true" />{t("models.cloneSecrets")}</summary>
              <div className="inspector-section !gap-4">
                <p className="field-hint">{t("models.cloneSecretsHint")}</p>
                {CLONE_SECRETS.map(({ field, label }) => secret(field, label))}
              </div>
            </details>
          )}
        </div>
      </section>

      <RemoveDialog name={removing ? profile.name : ""} busy={busy === "remove"} onClose={() => setRemoving(false)} onConfirm={() => void remove()}>
        {t("models.removeServiceDescription")}
      </RemoveDialog>
    </>
  );
}
