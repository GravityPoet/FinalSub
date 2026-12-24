import { useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown, LoaderCircle, RefreshCw } from "lucide-react";
import { PageToolbar } from "../../components/PageToolbar";
import { UnsavedMark, type SaveHandle } from "../../components/UnsavedGuard";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { FormRow } from "../../components/ui/FormRow";
import { Input, Select, Textarea } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { SecretInput } from "../../components/ui/SecretInput";
import { Switch } from "../../components/ui/Switch";
import { useToast } from "../../components/ui/Toast";
import { useI18n } from "../../lib/i18n";
import { SOURCE_LANGUAGE_OPTIONS, TARGET_LANGUAGE_OPTIONS } from "../../lib/languages";
import {
  getSettings,
  hasProviderSecret,
  listTranslationModels,
  saveSettingsCmd,
  setProviderSecret,
  testTranslation,
  type Settings,
  type TranslationProvider,
  type TranslationStructuredOutputMode,
} from "../../lib/tauri";
import { CUSTOM_OPENAI_PROVIDER_ID, providerDisplayName, requiredSecretFields } from "../../lib/translationProviders";
import { reasonText, type Problem } from "../../lib/useProblem";
import {
  alwaysThinks,
  parseJsonObject,
  readServiceConfig,
  writeServiceConfig,
  type CustomParams,
  type ServiceConfig,
} from "./serviceConfig";

const TYPE_MODEL = "\0type";

/** 服务商控制台上就是这么写的，不翻译，方便对照着复制。 */
const SECRET_LABELS: Record<string, string> = {
  apiKey: "API Key",
  appId: "App ID",
  appSecret: "App Secret",
  secretId: "Secret ID",
  secretKey: "Secret Key",
  accessKeyId: "Access Key ID",
  accessKeySecret: "Access Key Secret",
  apiSecret: "API Secret",
  apiVersion: "API Version",
  region: "Region",
};
const secretLabel = (field: string) => SECRET_LABELS[field] ?? field;

interface ServiceEditorProps {
  provider: TranslationProvider;
  settings: Settings;
  /** 第几个备用；不是备用为 0 */
  backupRank: number;
  /** 必填的密钥都存过了；先按它显示，随后再逐项核对 */
  keyed: boolean;
  /** 还没接入时推荐改用的服务 */
  alternatives: string;
  handle: SaveHandle;
  onDirty: (dirty: boolean) => void;
  onSaved: (settings: Settings) => void;
}

/** 一个翻译服务的全部设置。换服务时整个组件重建，输入过的密钥不会串到别的服务上。 */
export function ServiceEditor({ provider, settings, backupRank, keyed, alternatives, handle, onDirty, onSaved }: ServiceEditorProps) {
  const { t, locale } = useI18n();
  const { showToast } = useToast();
  const [config, setConfig] = useState(() => readServiceConfig(settings, provider));
  /** 只放这次亲手输入的密钥；已经存下的只显示掩码，从不取回 */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [stored, setStored] = useState<Record<string, boolean>>(() => Object.fromEntries(requiredSecretFields(provider.id).map((field) => [field, keyed])));
  const [models, setModels] = useState<string[]>([]);
  const [typingModel, setTypingModel] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [sample, setSample] = useState({ text: "Hello, how are you?", from: "en", to: "zh" });
  const [testing, setTesting] = useState(false);
  const [outcome, setOutcome] = useState<{ text?: string; error?: string; thinking?: boolean } | null>(null);

  const name = providerDisplayName(provider, locale);
  const isDefault = settings.translate_provider === provider.id;
  const required = requiredSecretFields(provider.id);
  const configurable = provider.requires_endpoint || provider.requires_model || provider.secret_fields.length > 0;
  const dirty = Object.values(typed).some((value) => value.trim())
    || JSON.stringify(config) !== JSON.stringify(readServiceConfig(settings, provider));

  // 地址一变，或者离开了这个服务，进行中的保存、测试都作废：密钥是跟着地址存的，不能写错地方。
  const scope = useRef(0);
  useEffect(() => () => { scope.current += 1; }, []);

  const endpoint = config.endpoint.trim();
  const firstLook = useRef(true);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      void Promise.all(provider.secret_fields.map((field) => hasProviderSecret(provider.id, endpoint, field).catch(() => false)))
        .then((found) => {
          if (current) setStored(Object.fromEntries(provider.secret_fields.map((field, index) => [field, found[index]])));
        });
    }, firstLook.current ? 0 : 300);
    firstLook.current = false;
    return () => { current = false; window.clearTimeout(timer); };
  }, [endpoint, provider]);

  const patch = (next: Partial<ServiceConfig>) => {
    setConfig((current) => ({ ...current, ...next }));
    setProblem(null);
  };

  const changeEndpoint = (value: string) => {
    scope.current += 1;
    patch({ endpoint: value });
    setTyped({});
    setStored({});
    setModels([]);
  };

  /** 已经输入、还没保存的密钥。没动过的由后端自己去本地取，不经过界面。 */
  const freshSecrets = (): Record<string, string> => Object.fromEntries(
    Object.entries(typed).map(([field, value]) => [field, value.trim()]).filter(([, value]) => value),
  );

  const report = (found: Problem) => {
    setProblem(found);
    if (!found.spot) return;
    const { spot } = found;
    if (spot === "translation-custom-headers" || spot === "translation-custom-body") setAdvanced(true);
    window.setTimeout(() => document.getElementById(spot)?.focus(), 0);
  };

  const readCustom = (): CustomParams | Problem => {
    if (!provider.is_ai) return { headers: {}, body: {} };
    const headers = parseJsonObject(config.headers);
    if (typeof headers === "string") return { spot: "translation-custom-headers", message: t(headers) };
    const odd = Object.keys(headers).find((key) => typeof headers[key] !== "string");
    if (odd) return { spot: "translation-custom-headers", message: t("translation.headerStringRequired", { key: odd }) };
    const body = parseJsonObject(config.body);
    if (typeof body === "string") return { spot: "translation-custom-body", message: t(body) };
    return { headers: headers as Record<string, string>, body };
  };

  /** 缺什么就指到哪里；都齐了返回解析好的附加参数。 */
  const check = async (): Promise<CustomParams | Problem> => {
    if (!provider.implemented) return { message: t("translation.notImplementedSelect", { name, available: alternatives }) };
    if (provider.requires_endpoint && !endpoint) return { spot: "translation-endpoint", message: t("translation.endpointMissing") };
    const fresh = freshSecrets();
    for (const field of required) {
      if (!fresh[field] && !(await hasProviderSecret(provider.id, endpoint, field))) {
        return { spot: `translation-secret-${field}`, message: t("translation.keyMissing", { secrets: secretLabel(field) }) };
      }
    }
    if (provider.requires_model && !config.model.trim()) return { spot: "translation-model", message: t("translation.modelMissing") };
    return readCustom();
  };

  const save = async (use: boolean): Promise<boolean> => {
    const version = scope.current;
    const stillHere = () => { if (version !== scope.current) throw new Error(t("translation.configChangedRetry")); };
    setSaving(true);
    setProblem(null);
    try {
      const checked = await check();
      if ("message" in checked) { report(checked); return false; }
      for (const [field, value] of Object.entries(freshSecrets())) {
        stillHere();
        await setProviderSecret(provider.id, endpoint, field, value);
      }
      const confirmed: Record<string, boolean> = {};
      for (const field of provider.secret_fields) confirmed[field] = await hasProviderSecret(provider.id, endpoint, field);
      // 以磁盘上最新的设置为底，只改这一个服务的部分
      const latest = await getSettings();
      stillHere();
      const next = writeServiceConfig({ ...latest, translate_provider: use ? provider.id : latest.translate_provider }, provider.id, config, checked);
      await saveSettingsCmd(next);
      setStored(confirmed);
      setTyped({});
      setConfig(readServiceConfig(next, provider));
      onSaved(next);
      showToast("success", t(use && !isDefault ? "translation.nowUsing" : "translation.savedService", { name }));
      return true;
    } catch (reason) {
      report({ message: reasonText(reason) });
      return false;
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => { handle.current = () => save(false); });
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);

  const fetchModels = async () => {
    if (!endpoint) { report({ spot: "translation-endpoint", message: t("translation.endpointMissing") }); return; }
    const custom = readCustom();
    if ("message" in custom) { report(custom); return; }
    const version = scope.current;
    const fresh = freshSecrets();
    setFetching(true);
    setProblem(null);
    try {
      const found = await listTranslationModels(
        provider.id,
        endpoint,
        Object.keys(custom.headers).length > 0 ? custom.headers : undefined,
        fresh.apiKey,
        Object.keys(fresh).length > 0 ? fresh : undefined,
      );
      if (version !== scope.current) return;
      setModels(found);
      setTypingModel(false);
      if (found.length === 0) setProblem({ spot: "translation-model", message: t("translation.modelsEmpty") });
      else if (!config.model.trim()) patch({ model: found[0] });
    } catch (reason) {
      if (version === scope.current) setProblem({ spot: "translation-model", message: t("translation.fetchModelsFailed", { error: reasonText(reason) }) });
    } finally {
      setFetching(false);
    }
  };

  const test = async () => {
    const version = scope.current;
    setTesting(true);
    setOutcome(null);
    setProblem(null);
    try {
      const checked = await check();
      if ("message" in checked) { report(checked); return; }
      if (version !== scope.current) return;
      const fresh = freshSecrets();
      const response = await testTranslation({
        text: sample.text,
        source_language: sample.from,
        target_language: sample.to,
        provider: provider.id,
        api_url: endpoint || undefined,
        model_name: config.model.trim() || undefined,
        api_key: fresh.apiKey,
        secret_fields: Object.keys(fresh).length > 0 ? fresh : undefined,
        system_prompt: config.systemPrompt.trim() || undefined,
        user_prompt: config.userPrompt.trim() || undefined,
        proxy_url: settings.proxy_enabled ? settings.proxy_url.trim() || undefined : undefined,
        custom_headers: Object.keys(checked.headers).length > 0 ? checked.headers : undefined,
        custom_body: Object.keys(checked.body).length > 0 ? checked.body : undefined,
        enable_thinking: config.thinking,
      });
      if (version !== scope.current) return;
      setOutcome(response.success
        ? { text: response.translated_text, thinking: config.thinking ? undefined : response.thinking_enabled ?? undefined }
        : { error: response.error || t("translation.testFailed") });
    } catch (reason) {
      if (version === scope.current) setOutcome({ error: reasonText(reason) });
    } finally {
      setTesting(false);
    }
  };

  const errorAt = (spot: string) => problem?.spot === spot ? problem.message : undefined;

  return (
    <>
      <PageToolbar route="/translation">
        {dirty && <UnsavedMark />}
        {isDefault ? (
          <Button size="sm" variant="primary" disabled={!dirty || saving} onClick={() => void save(false)}>{t("common.save")}</Button>
        ) : (
          <>
            {configurable && <Button size="sm" disabled={!dirty || saving} onClick={() => void save(false)}>{t("translation.saveOnly")}</Button>}
            <Button size="sm" variant="primary" disabled={saving || !provider.implemented} onClick={() => void save(true)}>
              {t(dirty ? "translation.saveAndUse" : "translation.useThis")}
            </Button>
          </>
        )}
      </PageToolbar>

      <section className="sheet split-detail" data-glass="sheet" aria-label={name}>
        <header className="inspector-head">
          <h2 className="min-w-0 truncate text-[15px] font-semibold">{name}</h2>
          {isDefault && <Badge variant="info">{t("translation.inUse")}</Badge>}
          {!isDefault && backupRank > 0 && <Badge>{t("translation.asBackup", { index: backupRank })}</Badge>}
        </header>

        <div className="split-body">
          {(problem && !problem.spot || !provider.implemented || provider.id === "auto-free") && (
            <div className="space-y-2.5 px-4 pt-4">
              {problem && !problem.spot && <Notice tone="danger">{problem.message}</Notice>}
              {!provider.implemented && <Notice tone="warning">{t("translation.notImplementedSelect", { name, available: alternatives })}</Notice>}
              {provider.id === "auto-free" && <Notice>{t("translation.autoFreeNotice")}</Notice>}
            </div>
          )}

          {configurable && (
            <section className="inspector-section !gap-4">
              {provider.requires_endpoint && (
                <FormRow label={t("translation.endpointUrl")} htmlFor="translation-endpoint" error={errorAt("translation-endpoint")}>
                  <Input
                    id="translation-endpoint"
                    value={config.endpoint}
                    spellCheck={false}
                    onChange={(event) => changeEndpoint(event.target.value)}
                    placeholder={provider.id === CUSTOM_OPENAI_PROVIDER_ID ? "https://your-gateway.example.com/v1" : provider.default_endpoint || "https://"}
                  />
                </FormRow>
              )}

              {provider.secret_fields.map((field) => {
                const id = `translation-secret-${field}`;
                const fresh = Boolean(typed[field]?.trim());
                return (
                  <FormRow
                    key={field}
                    label={required.includes(field) ? secretLabel(field) : t("translation.optionalField", { field: secretLabel(field) })}
                    htmlFor={id}
                    error={errorAt(id)}
                    hint={fresh ? t("translation.toSaveSecretStore") : stored[field] ? t("translation.savedSecretStore") : undefined}
                  >
                    <SecretInput
                      id={id}
                      value={typed[field] ?? ""}
                      stored={Boolean(stored[field])}
                      onChange={(value) => { setTyped((current) => ({ ...current, [field]: value })); setProblem(null); }}
                    />
                  </FormRow>
                );
              })}

              {provider.requires_model && (
                <FormRow
                  label={t("translation.modelName")}
                  htmlFor="translation-model"
                  error={errorAt("translation-model")}
                  hint={alwaysThinks(config.model) && !config.thinking ? t("translation.thinkingOnlyHint") : undefined}
                >
                  <div className="flex gap-2">
                    {models.length > 0 && !typingModel ? (
                      <Select
                        id="translation-model"
                        value={config.model}
                        aria-describedby="translation-model-fetch-status"
                        onChange={(event) => { if (event.target.value === TYPE_MODEL) setTypingModel(true); else patch({ model: event.target.value }); }}
                      >
                        {!models.includes(config.model) && <option value={config.model}>{config.model || t("translation.pickModel")}</option>}
                        {models.map((model) => <option key={model} value={model}>{model}</option>)}
                        <option value={TYPE_MODEL}>{t("translation.typeModel")}</option>
                      </Select>
                    ) : (
                      <Input
                        id="translation-model"
                        value={config.model}
                        spellCheck={false}
                        autoFocus={typingModel}
                        aria-describedby="translation-model-fetch-status"
                        placeholder={t("translation.modelPlaceholder")}
                        onChange={(event) => patch({ model: event.target.value })}
                      />
                    )}
                    <Button disabled={fetching} onClick={() => void fetchModels()}>
                      <RefreshCw size={14} className={fetching ? "animate-spin" : ""} />
                      {t(fetching ? "translation.fetchingModels" : "translation.fetchModels")}
                    </Button>
                  </div>
                  <p id="translation-model-fetch-status" aria-live="polite" className={models.length > 0 ? "field-hint" : "sr-only"}>
                    {models.length > 0 && t("translation.modelsFound", { count: models.length })}
                  </p>
                </FormRow>
              )}
            </section>
          )}

          <section className="inspector-section" aria-labelledby="translation-test-title">
            <div className="flex flex-wrap items-center gap-2">
              <h3 id="translation-test-title" className="section-title mr-auto">{t("translation.testTitle")}</h3>
              <Select id="translation-test-source-lang" aria-label={t("translation.testSourceLang")} className="!w-auto" value={sample.from} onChange={(event) => setSample({ ...sample, from: event.target.value })}>
                {SOURCE_LANGUAGE_OPTIONS.map(({ value, labelKey }) => <option key={value} value={value}>{t(labelKey)}</option>)}
              </Select>
              <ArrowRight size={14} className="text-text-tertiary" aria-hidden="true" />
              <Select id="translation-test-target-lang" aria-label={t("translation.testTargetLang")} className="!w-auto" value={sample.to} onChange={(event) => setSample({ ...sample, to: event.target.value })}>
                {TARGET_LANGUAGE_OPTIONS.map(({ value, labelKey }) => <option key={value} value={value}>{t(labelKey)}</option>)}
              </Select>
              <Button disabled={testing || saving || !provider.implemented || !sample.text.trim()} onClick={() => void test()}>
                {testing && <LoaderCircle size={14} className="animate-spin" />}
                {t(testing ? "translation.testingBtn" : "translation.testBtn")}
              </Button>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <Textarea
                id="translation-test-text"
                aria-label={t("translation.testLabel")}
                rows={3}
                value={sample.text}
                onChange={(event) => setSample({ ...sample, text: event.target.value })}
                className="resize-none"
              />
              <output
                htmlFor="translation-test-text"
                aria-live="polite"
                aria-label={t("translation.testResult")}
                className={`content-panel max-h-40 min-h-[78px] select-text overflow-y-auto whitespace-pre-wrap break-words px-2.5 py-2 text-[13.5px] leading-5 ${outcome?.error ? "text-danger" : outcome?.text ? "text-text-primary" : "text-text-tertiary"}`}
              >
                {outcome?.error ?? outcome?.text ?? t("translation.testPlaceholder")}
              </output>
            </div>
            {outcome?.thinking !== undefined && (
              <p className={`field-hint ${outcome.thinking ? "!text-warning" : ""}`}>
                {t(outcome.thinking ? "translation.thinkingUnavailable" : "translation.thinkingDisabled")}
              </p>
            )}
          </section>

          {provider.is_ai && (
            <>
              <details className="disclosure">
                <summary><ChevronDown size={15} aria-hidden="true" />{t("translation.promptTitle")}</summary>
                <div className="inspector-section !gap-4">
                  <FormRow label={t("translation.systemPrompt")} htmlFor="translation-system-prompt">
                    <Textarea id="translation-system-prompt" rows={5} maxLength={20000} value={config.systemPrompt} placeholder={t("translation.systemPromptPlaceholder")} onChange={(event) => patch({ systemPrompt: event.target.value })} />
                  </FormRow>
                  <FormRow label={t("translation.userPrompt")} htmlFor="translation-user-prompt" hint={t("translation.promptTokensHint")}>
                    <Textarea id="translation-user-prompt" rows={4} maxLength={20000} value={config.userPrompt} placeholder={t("translation.userPromptPlaceholder")} onChange={(event) => patch({ userPrompt: event.target.value })} />
                  </FormRow>
                </div>
              </details>

              <details className="disclosure" open={advanced} onToggle={(event) => setAdvanced(event.currentTarget.open)}>
                <summary><ChevronDown size={15} aria-hidden="true" />{t("translation.moreTitle")}</summary>
                <div className="inspector-section !gap-4">
                  <FormRow label={t("translation.echoAnchoring")} hint={t("translation.echoAnchoringDesc")}>
                    <Switch className="my-1.5" checked={config.echo} label={t("translation.echoAnchoring")} onChange={(echo) => patch({ echo })} />
                  </FormRow>
                  <FormRow label={t("translation.thinkingMode")} hint={t("translation.thinkingModeDesc")}>
                    <Switch className="my-1.5" checked={config.thinking} label={t("translation.thinkingMode")} onChange={(thinking) => patch({ thinking })} />
                  </FormRow>
                  <FormRow label={t("translation.structuredOutput")} htmlFor="translation-structured-output" hint={t("translation.structuredFallback")}>
                    <Select id="translation-structured-output" value={config.structured} onChange={(event) => patch({ structured: event.target.value as TranslationStructuredOutputMode })}>
                      <option value="json_schema">{t("translation.structuredJsonSchema")}</option>
                      <option value="json_object">{t("translation.structuredJsonObject")}</option>
                      <option value="disabled">{t("translation.structuredDisabled")}</option>
                    </Select>
                  </FormRow>
                  <FormRow label={t("translation.customHeaders")} htmlFor="translation-custom-headers" error={errorAt("translation-custom-headers")}>
                    <Textarea id="translation-custom-headers" rows={4} spellCheck={false} className="font-mono text-xs" value={config.headers} placeholder={'{\n  "X-Client": "FinalSub"\n}'} onChange={(event) => patch({ headers: event.target.value })} />
                  </FormRow>
                  <FormRow label={t("translation.customBody")} htmlFor="translation-custom-body" error={errorAt("translation-custom-body")} hint={t("translation.customParamsHint")}>
                    <Textarea id="translation-custom-body" rows={4} spellCheck={false} className="font-mono text-xs" value={config.body} placeholder={'{\n  "temperature": 0.2\n}'} onChange={(event) => patch({ body: event.target.value })} />
                  </FormRow>
                </div>
              </details>
            </>
          )}
        </div>
      </section>
    </>
  );
}
