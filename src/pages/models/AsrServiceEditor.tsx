import { useEffect, useRef, useState } from "react";
import { ChevronDown, Copy, Ellipsis, LoaderCircle, Trash2 } from "lucide-react";
import { PageToolbar } from "../../components/PageToolbar";
import { UnsavedMark, type SaveHandle } from "../../components/UnsavedGuard";
import { ActionMenu } from "../../components/ui/ActionMenu";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { FormRow } from "../../components/ui/FormRow";
import { Input, Select } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { NumberInput } from "../../components/ui/NumberInput";
import { SecretInput } from "../../components/ui/SecretInput";
import { Switch } from "../../components/ui/Switch";
import { useToast } from "../../components/ui/Toast";
import {
  ASR_PROTOCOLS,
  ASR_SERVICES,
  CUSTOM_ASR_SERVICE,
  DEFAULT_ASR_TIMEOUT,
  asrProfiles,
  asrSecretFields,
  asrServiceOf,
  defaultAsrId,
  forgetAsrSecrets,
  storeAsrSecrets,
  storedAsrSecrets,
  withAsrProfiles,
} from "../../lib/cloudAsr";
import { useI18n } from "../../lib/i18n";
import { getSettings, saveSettingsCmd, testCloudAsrConnection, type CloudAsrProfile, type CloudAsrProtocol, type Settings } from "../../lib/tauri";
import { reasonText, useProblem, type Problem } from "../../lib/useProblem";
import { RemoveDialog } from "./RemoveDialog";

interface AsrServiceEditorProps {
  profile: CloudAsrProfile;
  settings: Settings;
  /** 要填的密钥都存过了；先按它显示，随后再逐项核对 */
  keyed: boolean;
  /** 删掉默认的这个以后，换谁来听写 */
  successor?: CloudAsrProfile;
  handle: SaveHandle;
  onDirty: (dirty: boolean, name: string) => void;
  onSaved: (settings: Settings) => void;
  onDuplicate: (copy: CloudAsrProfile) => void;
  onRemoved: (settings: Settings) => void;
}

const same = (left: CloudAsrProfile, right: CloudAsrProfile) =>
  (Object.keys(left) as Array<keyof CloudAsrProfile>).every((key) => left[key] === right[key]);

/** 一个云端听写服务的全部设置。换一个来编辑时整个组件重建，输入过的密钥不会串。 */
export function AsrServiceEditor({ profile, settings, keyed, successor, handle, onDirty, onSaved, onDuplicate, onRemoved }: AsrServiceEditorProps) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const { problem, report, clear, errorAt } = useProblem();
  const [draft, setDraft] = useState(profile);
  /** 只放这次亲手输入的密钥；已经存下的只显示掩码，从不取回 */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [stored, setStored] = useState<Record<string, boolean>>(() => Object.fromEntries(asrSecretFields(profile.protocol).map(({ field }) => [field, keyed])));
  const [busy, setBusy] = useState<"" | "save" | "test" | "remove">("");
  const [outcome, setOutcome] = useState<{ tone: "success" | "danger"; message: string } | null>(null);
  const [removing, setRemoving] = useState(false);

  const legacyName = t("models.groupCloudAsr");
  const profiles = asrProfiles(settings, legacyName);
  const exists = profiles.some((item) => item.id === profile.id);
  const isDefault = profiles.length === 0 || defaultAsrId(settings, profiles) === profile.id;
  const service = asrServiceOf(draft);
  const fields = asrSecretFields(draft.protocol);
  const dirty = Object.values(typed).some((value) => value.trim()) || !same(draft, profile);

  const { id, protocol, endpoint } = draft;
  const firstLook = useRef(true);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      void storedAsrSecrets({ id, protocol, endpoint }).catch(() => ({})).then((found) => { if (current) setStored(found); });
    }, firstLook.current ? 0 : 300);
    firstLook.current = false;
    return () => { current = false; window.clearTimeout(timer); };
  }, [id, protocol, endpoint]);

  const patch = (next: Partial<CloudAsrProfile>) => {
    setDraft((current) => ({ ...current, ...next }));
    setOutcome(null);
    clear();
  };

  /** 声音要发去的地方变了：之前的许可和刚输入的密钥都不作数，得重新来。 */
  const sendTo = (next: Partial<CloudAsrProfile>) => {
    patch({ ...next, upload_consent: false });
    setTyped({});
    setStored({});
  };

  const nameOf = (item: typeof service) => t(item?.label ?? "models.groupCloudAsr");
  const pickService = (picked: string) => {
    const next = ASR_SERVICES.find((item) => item.id === picked);
    const renamed = draft.name.trim() !== "" && draft.name !== nameOf(service);
    sendTo({
      name: renamed ? draft.name : nameOf(next),
      protocol: next?.protocol ?? "openai-compatible",
      endpoint: next?.endpoint ?? "",
      model: next?.model ?? "",
      timeout_seconds: next?.timeout ?? DEFAULT_ASR_TIMEOUT,
    });
    if (!next) window.setTimeout(() => document.getElementById("asr-endpoint")?.focus(), 0);
  };

  /** 缺什么就指到哪里。只是保存可以先填一半；要拿来用或测试，密钥和许可都得齐。 */
  const check = async (complete: boolean): Promise<Problem | null> => {
    if (!draft.name.trim()) return { spot: "asr-name", message: t("models.nameMissing") };
    if (new TextEncoder().encode(draft.name.trim()).length > 80) return { spot: "asr-name", message: t("models.nameTooLong") };
    if (!draft.endpoint.trim()) return { spot: "asr-endpoint", message: t("translation.endpointMissing") };
    if (!draft.model.trim()) return { spot: "asr-model", message: t("models.modelMissing") };
    if (!complete) return null;
    const known = await storedAsrSecrets(draft);
    const missing = fields.find(({ field }) => !typed[field]?.trim() && !known[field]);
    if (missing) return { spot: `asr-secret-${missing.field}`, message: t("translation.keyMissing", { secrets: missing.label }) };
    if (!draft.upload_consent) return { spot: "asr-consent", message: t("models.consentMissing") };
    return null;
  };

  const save = async (use: boolean, complete = use): Promise<boolean> => {
    setBusy("save");
    clear();
    try {
      const found = await check(complete);
      if (found) { report(found); return false; }
      const tidy = { ...draft, name: draft.name.trim(), endpoint: draft.endpoint.trim(), model: draft.model.trim() };
      const fresh = Object.fromEntries(Object.entries(typed).map(([field, value]) => [field, value.trim()]).filter(([, value]) => value));
      // 以磁盘上最新的设置为底，只改这一个服务
      const latest = await getSettings();
      const list = asrProfiles(latest, legacyName);
      const next = list.some((item) => item.id === tidy.id) ? list.map((item) => item.id === tidy.id ? tidy : item) : [...list, tidy];
      const saved = await saveSettingsCmd(withAsrProfiles(latest, next, use || list.length === 0 ? tidy.id : defaultAsrId(latest, list)));
      setDraft(saved.cloud_asr_profiles.find((item) => item.id === tidy.id) ?? tidy);
      try {
        await storeAsrSecrets(tidy, fresh);
        setTyped({});
        setStored(await storedAsrSecrets(tidy));
      } finally {
        onSaved(saved);
      }
      showToast("success", t(use && !isDefault ? "models.nowDefault" : "translation.savedService", { name: tidy.name }));
      return true;
    } catch (reason) {
      report({ message: reasonText(reason) });
      return false;
    } finally {
      setBusy("");
    }
  };

  useEffect(() => { handle.current = () => save(false); });
  useEffect(() => { onDirty(dirty, draft.name); }, [dirty, draft.name, onDirty]);

  // 后端只测已经保存的服务
  const unsaved = dirty || !settings.cloud_asr_profiles.some((item) => item.id === profile.id);
  const test = async () => {
    setOutcome(null);
    clear();
    if (unsaved) {
      if (!await save(false, true)) return;
    } else {
      const found = await check(true).catch((reason): Problem => ({ message: reasonText(reason) }));
      if (found) { report(found); return; }
    }
    setBusy("test");
    try {
      const { elapsed_ms } = await testCloudAsrConnection(profile.id);
      setOutcome({ tone: "success", message: t("models.testAsrDone", { seconds: (elapsed_ms / 1000).toFixed(1) }) });
    } catch (reason) {
      setOutcome({ tone: "danger", message: reasonText(reason) });
    } finally {
      setBusy("");
    }
  };

  const remove = async () => {
    setBusy("remove");
    try {
      await forgetAsrSecrets(profile);
      const latest = await getSettings();
      const rest = asrProfiles(latest, legacyName).filter((item) => item.id !== profile.id);
      onRemoved(await saveSettingsCmd(withAsrProfiles(latest, rest, successor?.id ?? defaultAsrId(latest, rest))));
      showToast("success", t("models.removed", { name: profile.name }));
    } catch (reason) {
      setRemoving(false);
      setBusy("");
      report({ message: reasonText(reason) });
    }
  };

  const tiers = service?.tiers;
  const limits: Array<{ key: "timeout_seconds" | "retry_times" | "request_concurrency" | "request_interval_ms"; label: string; min: number; max: number; step?: number }> = [
    { key: "timeout_seconds", label: t("models.cloudTimeout"), min: 10, max: 900 },
    { key: "retry_times", label: t("models.cloudRetries"), min: 0, max: 5 },
    { key: "request_concurrency", label: t("models.cloudConcurrency"), min: 1, max: 8 },
    { key: "request_interval_ms", label: t("models.cloudInterval"), min: 0, max: 60000, step: 100 },
  ];

  return (
    <>
      <PageToolbar route="/models">
        {dirty && <UnsavedMark />}
        {isDefault ? (
          <Button size="sm" variant="primary" disabled={(exists && !dirty) || busy !== ""} onClick={() => void save(false)}>{t("common.save")}</Button>
        ) : (
          <>
            <Button size="sm" disabled={(exists && !dirty) || busy !== ""} onClick={() => void save(false)}>{t("translation.saveOnly")}</Button>
            <Button size="sm" variant="primary" disabled={busy !== ""} onClick={() => void save(true)}>
              {t(dirty || !exists ? "models.saveAsDefault" : "models.makeDefault")}
            </Button>
          </>
        )}
      </PageToolbar>

      <section className="sheet split-detail" data-glass="sheet" aria-label={draft.name}>
        <header className="inspector-head">
          <Input
            id="asr-name"
            aria-label={t("models.serviceName")}
            aria-invalid={errorAt("asr-name") ? true : undefined}
            title={t("models.serviceName")}
            className="quiet-input -ml-2.5 !w-auto min-w-0 flex-1 !text-[15px] font-semibold"
            maxLength={80}
            value={draft.name}
            onChange={(event) => patch({ name: event.target.value })}
          />
          {exists && isDefault && <Badge variant="info">{t("models.isDefault")}</Badge>}
          {exists && (
            <ActionMenu
              label={t("models.moreActions", { name: profile.name })}
              variant="ghost"
              className="!px-2"
              items={[
                { label: t("models.duplicate"), icon: <Copy size={14} />, action: () => onDuplicate({ ...draft, id: `cloud-${crypto.randomUUID()}`, name: t("models.copyName", { name: draft.name.trim() || nameOf(service) }) }) },
                { label: t("models.removeService"), icon: <Trash2 size={14} />, tone: "danger", separated: true, action: () => setRemoving(true) },
              ]}
            >
              <Ellipsis size={16} />
            </ActionMenu>
          )}
        </header>

        <div className="split-body">
          {(errorAt("asr-name") || (problem && !problem.spot)) && (
            <div className="px-4 pt-4"><Notice tone="danger">{problem?.message}</Notice></div>
          )}

          <section className="inspector-section !gap-4">
            <FormRow label={t("models.service")} htmlFor="asr-service">
              <Select id="asr-service" value={service?.id ?? CUSTOM_ASR_SERVICE} onChange={(event) => pickService(event.target.value)}>
                {ASR_SERVICES.map((item) => <option key={item.id} value={item.id}>{t(item.label)}</option>)}
                <option value={CUSTOM_ASR_SERVICE}>{t("models.cloudProviderCustom")}</option>
              </Select>
            </FormRow>

            {!service && (
              <FormRow label={t("models.cloudProtocol")} htmlFor="asr-protocol">
                <Select id="asr-protocol" value={draft.protocol} onChange={(event) => sendTo({ protocol: event.target.value as CloudAsrProtocol })}>
                  {ASR_PROTOCOLS.map((item) => <option key={item.value} value={item.value}>{t(item.label)}</option>)}
                </Select>
              </FormRow>
            )}

            {!service?.fixed && (
              <FormRow label={t("translation.endpointUrl")} htmlFor="asr-endpoint" error={errorAt("asr-endpoint")}>
                <Input id="asr-endpoint" value={draft.endpoint} spellCheck={false} placeholder="https://" onChange={(event) => sendTo({ endpoint: event.target.value })} />
              </FormRow>
            )}

            {fields.map(({ field, label }) => {
              const spot = `asr-secret-${field}`;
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
                    onChange={(value) => { setTyped((current) => ({ ...current, [field]: value })); setOutcome(null); clear(); }}
                  />
                </FormRow>
              );
            })}

            {(!tiers || tiers.length > 0) && (
              <FormRow label={t("translation.modelName")} htmlFor="asr-model" error={errorAt("asr-model")}>
                {tiers ? (
                  <Select id="asr-model" value={draft.model} onChange={(event) => patch({ model: event.target.value })}>
                    {tiers.map((tier) => <option key={tier.value} value={tier.value}>{t(tier.label)}</option>)}
                    {!tiers.some((tier) => tier.value === draft.model) && <option value={draft.model}>{draft.model}</option>}
                  </Select>
                ) : (
                  <Input id="asr-model" value={draft.model} spellCheck={false} placeholder={t("models.modelPlaceholder")} onChange={(event) => patch({ model: event.target.value })} />
                )}
              </FormRow>
            )}

            <FormRow label={t("models.consentAudio")} htmlFor="asr-consent" error={errorAt("asr-consent")} hint={t("models.consentAudioHint")}>
              <Switch id="asr-consent" className="my-1.5" checked={draft.upload_consent} label={t("models.consentAudio")} onChange={(upload_consent) => patch({ upload_consent })} />
            </FormRow>
          </section>

          <section className="inspector-section">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="mr-auto min-w-0">
                <h3 className="section-title">{t("models.testTitle")}</h3>
                <p className="field-hint">{t("models.testAsrHint")}</p>
              </div>
              <Button disabled={busy !== ""} onClick={() => void test()}>
                {busy === "test" && <LoaderCircle size={14} className="animate-spin" />}
                {t(busy === "test" ? "models.testing" : unsaved ? "models.saveAndTest" : "models.cloudTest")}
              </Button>
            </div>
            {outcome && <Notice tone={outcome.tone}>{outcome.message}</Notice>}
          </section>

          <details className="disclosure">
            <summary><ChevronDown size={15} aria-hidden="true" />{t("translation.moreTitle")}</summary>
            <div className="inspector-section !gap-4">
              {limits.map(({ key, label, ...range }) => (
                <FormRow key={key} label={label} htmlFor={`asr-${key}`}>
                  <NumberInput id={`asr-${key}`} className="!w-28" value={draft[key]} {...range} onChange={(value) => patch({ [key]: value })} />
                </FormRow>
              ))}
            </div>
          </details>
        </div>
      </section>

      <RemoveDialog name={removing ? profile.name : ""} busy={busy === "remove"} onClose={() => setRemoving(false)} onConfirm={() => void remove()}>
        {t("models.removeServiceDescription")}
        {successor && <span className="mt-1.5 block">{t("models.removeSuccessor", { name: successor.name })}</span>}
      </RemoveDialog>
    </>
  );
}
