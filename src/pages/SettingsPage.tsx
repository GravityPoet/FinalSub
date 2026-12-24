import { useState } from "react";
import { useLoaderData, useSearchParams } from "react-router-dom";
import { Archive, AudioLines, CircleAlert, HardDrive, ListPlus, SlidersHorizontal } from "lucide-react";
import { Page } from "../components/PageToolbar";
import { SideItem, SideList } from "../components/SideList";
import { Button } from "../components/ui/Button";
import { EmptyState } from "../components/ui/EmptyState";
import { useToast } from "../components/ui/Toast";
import { useI18n } from "../lib/i18n";
import { engineLabel, languageLabelKey } from "../lib/languages";
import { getAppInfo, getPowerSaveStatus, getSettings, recoverSettings, revealItemInDir } from "../lib/tauri";
import { useTheme } from "../lib/theme";
import { reasonText } from "../lib/useProblem";
import { BackupPane } from "./settings/BackupPane";
import { GeneralPane } from "./settings/GeneralPane";
import { ListeningPane } from "./settings/ListeningPane";
import { StoragePane } from "./settings/StoragePane";
import { TaskDefaultsPane } from "./settings/TaskDefaultsPane";
import { useAppSettings } from "./settings/useAppSettings";

const THEME_NAMES = { light: "settings.themeLight", dark: "settings.themeDark", system: "settings.themeSystem" } as const;

/** 换到这一页之前先读好的内容 */
export async function firstLook() {
  const [settings, app, power] = await Promise.allSettled([getSettings(), getAppInfo(), getPowerSaveStatus()]);
  return {
    settings: settings.status === "fulfilled" ? settings.value : null,
    error: settings.status === "rejected" ? reasonText(settings.reason) : "",
    version: app.status === "fulfilled" ? app.value.version : "",
    power: power.status === "fulfilled" ? power.value : null,
  };
}

export default function SettingsPage() {
  const { t } = useI18n();
  const { theme } = useTheme();
  const { showToast } = useToast();
  const first = useLoaderData<Awaited<ReturnType<typeof firstLook>>>();
  const { settings, loadError, load, change, replace } = useAppSettings(first);
  const [recovering, setRecovering] = useState(false);
  // 看哪一类记在地址里，别的页面能直接带到某一类，例如模型页的“更改位置”
  const [params, setParams] = useSearchParams();

  const recover = async () => {
    setRecovering(true);
    try {
      let copy: string | null = null;
      await replace(async () => {
        const recovered = await recoverSettings();
        copy = recovered.backup_path;
        return recovered.settings;
      }, t("settings.restored"));
      if (copy) showToast("info", t("settings.recovered"), { label: t("settings.reveal"), run: () => void revealItemInDir(copy!).catch(console.error) });
    } catch (reason) {
      showToast("error", t("settings.resetFailed", { reason: reasonText(reason) }));
    } finally {
      setRecovering(false);
    }
  };

  if (!settings) {
    return (
      <Page>
        {loadError && (
          <EmptyState
            icon={<CircleAlert size={28} className="text-danger" />}
            title={t("settings.loadFailed")}
            description={<>{t("settings.loadFailedHint")}<span className="mt-2 block select-text break-words font-mono text-xs text-text-tertiary">{loadError}</span></>}
            action={(
              <>
                <Button variant="primary" disabled={recovering} onClick={load}>{t("common.retry")}</Button>
                <Button disabled={recovering} onClick={() => void recover()}>{t("settings.reset")}</Button>
              </>
            )}
          />
        )}
      </Page>
    );
  }

  const target = languageLabelKey(settings.target_language);
  const places = [
    { id: "general", name: t("settings.general"), now: t(THEME_NAMES[theme]), icon: SlidersHorizontal, pane: <GeneralPane settings={settings} change={change} version={first.version} firstPower={first.power} /> },
    { id: "tasks", name: t("settings.newTasks"), now: `${engineLabel(settings.asr_engine, t)} → ${target ? t(target) : settings.target_language}`, icon: ListPlus, pane: <TaskDefaultsPane settings={settings} change={change} /> },
    { id: "listening", name: t("settings.listening"), now: t(settings.use_vad ? "settings.skipsSilence" : "settings.hearsAll"), icon: AudioLines, pane: <ListeningPane settings={settings} change={change} /> },
    { id: "storage", name: t("settings.storage"), now: settings.storage_root || t("settings.rootStandard"), icon: HardDrive, pane: <StoragePane settings={settings} change={change} /> },
    { id: "backup", name: t("settings.backupReset"), now: "", icon: Archive, pane: <BackupPane replace={replace} /> },
  ];
  const place = places.find(({ id }) => id === params.get("show")) ?? places[0];

  return (
    <div className="split" data-testid="settings-page">
      <div className="split-list" data-glass="pane">
        <SideList label={t("nav.settings")}>
          {places.map(({ id, name, now, icon: Icon }) => (
            <SideItem
              key={id}
              current={id === place.id}
              onSelect={() => setParams({ show: id }, { replace: true })}
              icon={<Icon size={16} className="flex-none text-text-secondary" />}
              detail={now}
              testId={`settings-${id}`}
            >
              {name}
            </SideItem>
          ))}
        </SideList>
      </div>
      <section className="sheet split-detail" data-glass="sheet" aria-label={place.name}>
        <header className="inspector-head"><h2 className="text-[15px] font-semibold">{place.name}</h2></header>
        <div className="split-body" key={place.id}>
          <div className="space-y-6 px-4 py-4">{place.pane}</div>
        </div>
      </section>
    </div>
  );
}
