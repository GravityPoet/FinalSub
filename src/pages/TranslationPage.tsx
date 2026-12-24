import { useCallback, useEffect, useRef, useState } from "react";
import { useLoaderData } from "react-router-dom";
import { Check, Plus } from "lucide-react";
import { SideGroup, SideItem, SideList } from "../components/SideList";
import { Page } from "../components/PageToolbar";
import { useUnsavedGuard } from "../components/UnsavedGuard";
import { Notice } from "../components/ui/Notice";
import { Segmented } from "../components/ui/Segmented";
import { useI18n } from "../lib/i18n";
import { getSettings, listTranslationProviders, type Settings, type TranslationProvider } from "../lib/tauri";
import { configuredServices, providerDisplayName } from "../lib/translationProviders";
import { reasonText } from "../lib/useProblem";
import { GlossaryEditor } from "./translation/GlossaryEditor";
import { RuntimeSettings } from "./translation/RuntimeSettings";
import { ServiceEditor } from "./translation/ServiceEditor";
import { MAX_GLOSSARIES, useGlossaryDrafts } from "./translation/useGlossaryDrafts";

type Tab = "services" | "glossaries";
/** 列表最下面那一项：所有服务共用的设置 */
const RUNTIME = "\0runtime";

interface FirstLook {
  providers: TranslationProvider[];
  settings: Settings | null;
  configured: Set<string>;
  error: string;
}

/** 换到这一页之前先读好的内容 */
export async function firstLook(): Promise<FirstLook> {
  try {
    const [providers, settings] = await Promise.all([listTranslationProviders(), getSettings()]);
    return { providers, settings, configured: await configuredServices(providers, settings), error: "" };
  } catch (reason) {
    return { providers: [], settings: null, configured: new Set(), error: reasonText(reason) };
  }
}

export default function TranslationPage() {
  const { t, locale } = useI18n();
  const first = useLoaderData<FirstLook>();
  const { providers } = first;
  const [settings, setSettings] = useState(first.settings);
  const [configured, setConfigured] = useState(first.configured);
  const [tab, setTab] = useState<Tab>("services");
  const [service, setService] = useState(first.settings?.translate_provider || providers[0]?.id || RUNTIME);
  const [editorDirty, setEditorDirty] = useState(false);
  const saveEditor = useRef<() => Promise<boolean>>(async () => true);
  const drafts = useGlossaryDrafts(settings, setSettings);

  useEffect(() => {
    if (!settings) return;
    let current = true;
    void configuredServices(providers, settings).then((found) => { if (current) setConfigured(found); });
    return () => { current = false; };
  }, [providers, settings]);

  const provider = providers.find((item) => item.id === service);
  const defaultProvider = providers.find((item) => item.id === settings?.translate_provider);
  const nameOf = useCallback((item: TranslationProvider) => providerDisplayName(item, locale), [locale]);
  const editing = tab === "glossaries"
    ? t("translation.tabGlossaries")
    : provider ? nameOf(provider) : t("translation.runtimeTitle");
  const { attempt, dialog } = useUnsavedGuard({
    dirty: tab === "glossaries" ? drafts.dirty : editorDirty,
    name: editing,
    save: () => tab === "glossaries" ? drafts.save() : saveEditor.current(),
    discard: drafts.reset,
  });

  if (!settings) return <Page><Notice tone="danger">{t("translation.loadFailed", { error: first.error })}</Notice></Page>;

  const groups = [
    { label: t("translation.groupFree"), items: providers.filter((item) => !item.requires_api_key) },
    { label: t("translation.groupAi"), items: providers.filter((item) => item.requires_api_key && item.is_ai) },
    { label: t("translation.groupApi"), items: providers.filter((item) => item.requires_api_key && !item.is_ai) },
  ].filter((group) => group.items.length > 0);

  const pick = (id: string) => { if (id !== service) attempt(() => setService(id)); };
  const mark = (item: TranslationProvider) => {
    if (item.id === settings.translate_provider) return <Check size={15} strokeWidth={2.4} className="flex-none text-brand-text" aria-label={t("translation.inUse")} />;
    if (configured.has(item.id)) return <span className="status-dot" data-tone="success" role="img" aria-label={t("translation.configured")} title={t("translation.configured")} />;
    return undefined;
  };

  return (
    <div className="split">
      <div className="split-list" data-glass="pane">
        <div className="split-list-head">
          <Segmented<Tab>
            label={t("nav.translation")}
            value={tab}
            onChange={(next) => attempt(() => setTab(next))}
            options={[
              { value: "services", label: t("translation.tabServices") },
              { value: "glossaries", label: t("translation.tabGlossaries") },
            ]}
            className="w-full"
          />
        </div>
        {tab === "services" ? (
          <SideList label={t("translation.tabServices")}>
            {groups.map((group) => [
              <SideGroup key={group.label}>{group.label}</SideGroup>,
              ...group.items.map((item) => (
                <SideItem key={item.id} current={service === item.id} onSelect={() => pick(item.id)} mark={mark(item)}>{nameOf(item)}</SideItem>
              )),
            ])}
            <SideGroup>{t("translation.groupShared")}</SideGroup>
            <SideItem current={service === RUNTIME} onSelect={() => pick(RUNTIME)}>{t("translation.runtimeTitle")}</SideItem>
          </SideList>
        ) : (
          <SideList label={t("translation.tabGlossaries")}>
            {drafts.glossaries.map((glossary) => (
              <SideItem
                key={glossary.id}
                current={drafts.active?.id === glossary.id}
                onSelect={() => drafts.select(glossary.id)}
                detail={t("translation.glossaryEntryCount", { count: glossary.entries.length })}
                mark={glossary.enabled ? <span className="status-dot" data-tone="success" role="img" aria-label={t("translation.glossaryOn")} title={t("translation.glossaryOn")} /> : undefined}
              >
                {glossary.name || t("translation.glossaryUnnamed")}
              </SideItem>
            ))}
            <SideItem current={false} onSelect={() => { if (drafts.glossaries.length < MAX_GLOSSARIES) drafts.add(); }} icon={<Plus size={15} className="flex-none" />}>
              {t("translation.glossaryAdd")}
            </SideItem>
          </SideList>
        )}
      </div>

      {tab === "glossaries" ? (
        <GlossaryEditor drafts={drafts} unsupportedBy={defaultProvider && !defaultProvider.is_ai ? nameOf(defaultProvider) : undefined} />
      ) : provider ? (
        <ServiceEditor
          key={provider.id}
          provider={provider}
          settings={settings}
          backupRank={(settings.translate_fallback_providers ?? []).indexOf(provider.id) + 1}
          keyed={configured.has(provider.id)}
          alternatives={providers.filter((item) => configured.has(item.id)).map(nameOf).join(locale === "en" ? ", " : "、")}
          handle={saveEditor}
          onDirty={setEditorDirty}
          onSaved={setSettings}
        />
      ) : (
        <RuntimeSettings
          settings={settings}
          providers={providers}
          configured={configured}
          handle={saveEditor}
          onDirty={setEditorDirty}
          onSaved={setSettings}
        />
      )}
      {dialog}
    </div>
  );
}
