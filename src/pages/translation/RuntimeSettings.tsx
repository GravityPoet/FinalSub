import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { PageToolbar } from "../../components/PageToolbar";
import { UnsavedMark, type SaveHandle } from "../../components/UnsavedGuard";
import { Button } from "../../components/ui/Button";
import { Row } from "../../components/ui/Field";
import { Input, Select } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { NumberInput } from "../../components/ui/NumberInput";
import { Switch } from "../../components/ui/Switch";
import { useToast } from "../../components/ui/Toast";
import { useI18n } from "../../lib/i18n";
import { getSettings, saveSettingsCmd, testTranslationProxy, type Settings, type TranslationProvider } from "../../lib/tauri";
import { providerDisplayName } from "../../lib/translationProviders";

const MAX_BACKUPS = 3;

type Runtime = Pick<Settings, "translate_batch_size" | "translate_concurrency" | "translate_request_interval_ms" | "proxy_enabled" | "proxy_url"> & { backups: string[] };

const readRuntime = (settings: Settings): Runtime => ({
  backups: settings.translate_fallback_providers ?? [],
  translate_batch_size: settings.translate_batch_size,
  translate_concurrency: settings.translate_concurrency,
  translate_request_interval_ms: settings.translate_request_interval_ms,
  proxy_enabled: settings.proxy_enabled,
  proxy_url: settings.proxy_url,
});

interface RuntimeSettingsProps {
  settings: Settings;
  providers: TranslationProvider[];
  configured: Set<string>;
  handle: SaveHandle;
  onDirty: (dirty: boolean) => void;
  onSaved: (settings: Settings) => void;
}

/** 所有翻译服务共用的设置：出错时换谁、一次翻多少、走不走代理。 */
export function RuntimeSettings({ settings, providers, configured, handle, onDirty, onSaved }: RuntimeSettingsProps) {
  const { t, locale } = useI18n();
  const { showToast } = useToast();
  const [draft, setDraft] = useState(() => readRuntime(settings));
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const [proxyResult, setProxyResult] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(readRuntime(settings));

  const current = providers.find((provider) => provider.id === settings.translate_provider);
  const candidates = providers.filter((provider) => provider.implemented && provider.id !== current?.id && provider.is_ai === current?.is_ai);

  const patch = (next: Partial<Runtime>) => {
    setDraft((before) => ({ ...before, ...next }));
    setError("");
  };
  const setBackup = (index: number, id: string) => {
    const chain = [...draft.backups];
    chain[index] = id;
    patch({ backups: [...new Set(chain.filter(Boolean))] });
  };

  const save = async (): Promise<boolean> => {
    setSaving(true);
    setError("");
    try {
      const { backups, ...rest } = draft;
      const saved = await saveSettingsCmd({ ...(await getSettings()), ...rest, proxy_url: rest.proxy_url.trim(), translate_fallback_providers: backups });
      setDraft(readRuntime(saved));
      onSaved(saved);
      showToast("success", t("translation.runtimeSaved"));
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    } finally {
      setSaving(false);
    }
  };
  useEffect(() => { handle.current = save; });
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);

  const testProxy = async () => {
    if (!draft.proxy_url.trim()) { setProxyResult({ ok: false, text: t("translation.proxyMissing") }); return; }
    setTesting(true);
    setProxyResult(null);
    try {
      const target = (current && settings.translate_endpoints?.[current.id]) || current?.default_endpoint || "https://example.com/";
      const status = await testTranslationProxy(draft.proxy_url.trim(), target);
      setProxyResult({ ok: true, text: t("translation.proxySuccess", { status }) });
    } catch (reason) {
      setProxyResult({ ok: false, text: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      setTesting(false);
    }
  };

  // 已选的加一个空位；选满三个就不再给空位
  const slots = Array.from({ length: Math.min(MAX_BACKUPS, draft.backups.length + 1) }, (_, index) => draft.backups[index] ?? "");

  return (
    <>
      <PageToolbar route="/translation">
        {dirty && <UnsavedMark />}
        <Button size="sm" variant="primary" disabled={!dirty || saving} onClick={() => void save()}>{t("common.save")}</Button>
      </PageToolbar>

      <section className="sheet split-detail" data-glass="sheet" aria-label={t("translation.runtimeTitle")}>
        <header className="inspector-head">
          <h2 className="text-[15px] font-semibold">{t("translation.runtimeTitle")}</h2>
        </header>
        <div className="split-body">
          {error && <div className="px-4 pt-4"><Notice tone="danger">{error}</Notice></div>}

          <section className="px-4 pt-4">
            <h3 className="list-title">{t("translation.backupTitle")}</h3>
            <div className="list-group">
              {slots.map((id, index) => (
                <Row key={index} title={t("translation.backupRank", { index: index + 1 })}>
                  <Select aria-label={t("translation.backupRank", { index: index + 1 })} className="!w-60" value={id} onChange={(event) => setBackup(index, event.target.value)}>
                    <option value="">{t("translation.noBackup")}</option>
                    {id && !candidates.some((provider) => provider.id === id) && (
                      <option value={id}>{providers.filter((provider) => provider.id === id).map((provider) => providerDisplayName(provider, locale))[0] ?? id}</option>
                    )}
                    {candidates.filter((provider) => provider.id === id || !draft.backups.includes(provider.id)).map((provider) => (
                      <option key={provider.id} value={provider.id}>
                        {providerDisplayName(provider, locale)}{configured.has(provider.id) ? "" : t("translation.backupNotReady")}
                      </option>
                    ))}
                  </Select>
                </Row>
              ))}
            </div>
            <p className="field-hint px-0.5 pt-2">{t("translation.backupHint")}</p>
          </section>

          <section className="px-4 pt-6">
            <h3 className="list-title">{t("translation.paceTitle")}</h3>
            <div className="list-group">
              <Row title={<label htmlFor="translation-batch-size">{t("translation.batchSize")}</label>} description={t("translation.batchSizeHint")}>
                <NumberInput id="translation-batch-size" className="!w-20" min={1} max={50} value={draft.translate_batch_size} onChange={(value) => patch({ translate_batch_size: Math.round(value) })} />
              </Row>
              <Row title={<label htmlFor="translation-concurrency">{t("translation.concurrency")}</label>} description={t("translation.concurrencyHint")}>
                <NumberInput id="translation-concurrency" className="!w-20" min={1} max={8} value={draft.translate_concurrency} onChange={(value) => patch({ translate_concurrency: Math.round(value) })} />
              </Row>
              <Row title={<label htmlFor="translation-request-interval">{t("translation.requestInterval")}</label>} description={t("translation.requestIntervalHint")}>
                <NumberInput id="translation-request-interval" className="!w-24" min={0} max={60000} step={100} value={draft.translate_request_interval_ms} onChange={(value) => patch({ translate_request_interval_ms: Math.round(value) })} />
              </Row>
            </div>
          </section>

          <section className="px-4 pb-6 pt-6">
            <h3 className="list-title">{t("translation.proxyTitle")}</h3>
            <div className="list-group">
              <Row title={t("translation.enableProxy")} description={t("translation.proxyHint")}>
                <Switch checked={draft.proxy_enabled} label={t("translation.enableProxy")} onChange={(proxy_enabled) => { patch({ proxy_enabled }); setProxyResult(null); }} />
              </Row>
              {draft.proxy_enabled && (
                <div className="list-row flex-wrap">
                  <Input
                    id="translation-proxy-url"
                    type="url"
                    spellCheck={false}
                    aria-label={t("translation.proxyUrl")}
                    className="!w-auto min-w-52 flex-1"
                    value={draft.proxy_url}
                    placeholder="http://127.0.0.1:7890"
                    onChange={(event) => { patch({ proxy_url: event.target.value }); setProxyResult(null); }}
                  />
                  <Button disabled={testing} onClick={() => void testProxy()}>
                    {testing && <LoaderCircle size={14} className="animate-spin" />}
                    {t(testing ? "translation.proxyTesting" : "translation.proxyTest")}
                  </Button>
                  {proxyResult && <p className={`w-full text-[12.5px] ${proxyResult.ok ? "text-success" : "text-danger"}`} role="status">{proxyResult.text}</p>}
                </div>
              )}
            </div>
          </section>
        </div>
      </section>
    </>
  );
}
