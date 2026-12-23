import { useEffect, useState } from "react";
import { FolderOpen, FolderSync, MoreHorizontal, Trash2, Undo2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { ActionMenu } from "../../components/ui/ActionMenu";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Row } from "../../components/ui/Field";
import { Modal } from "../../components/ui/Modal";
import { useToast } from "../../components/ui/Toast";
import { folderOf } from "../../lib/files";
import { useI18n } from "../../lib/i18n";
import { formatBytes } from "../../lib/languages";
import {
  cleanupTempFiles, getStorageLayout, inspectStorageUsage, openDialog, revealItemInDir,
  type ResolvedStoragePath, type Settings, type StorageLayout, type StorageUsageReport,
} from "../../lib/tauri";
import { reasonText } from "../../lib/useProblem";
import type { PaneProps } from "./useAppSettings";

type PlaceKey = "storage_root" | "models_path" | "parakeet_models_path";

export function StoragePane({ settings, change }: PaneProps) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [layout, setLayout] = useState<StorageLayout | null>(null);
  const [usage, setUsage] = useState<StorageUsageReport | null>(null);
  const [asking, setAsking] = useState(false);
  const [cleaning, setCleaning] = useState(false);

  // 位置改完存好了才重新问一遍实际用的是哪里
  useEffect(() => {
    const read = () => {
      getStorageLayout().then(setLayout).catch(console.error);
      inspectStorageUsage().then(setUsage).catch(console.error);
    };
    read();
    window.addEventListener("settings-changed", read);
    return () => window.removeEventListener("settings-changed", read);
  }, []);

  /** 只换位置、不搬文件，所以要当场说清楚，并且能退回去 */
  const relocate = (key: PlaceKey, path: string) => {
    const before = settings[key];
    change({ [key]: path });
    showToast("info", t("settings.relocated"), { label: t("common.undo"), run: () => change({ [key]: before }) });
  };
  const choose = async (key: PlaceKey) => {
    const picked = await openDialog({ directory: true });
    if (typeof picked === "string") relocate(key, picked);
  };
  const reveal = (path: string) => { revealItemInDir(path).catch(() => showToast("info", t("settings.folderMissing"))); };

  const clean = async () => {
    setCleaning(true);
    try {
      const { freed_bytes } = await cleanupTempFiles();
      showToast("success", t("settings.cleaned", { size: formatBytes(freed_bytes) }));
      setUsage(await inspectStorageUsage());
      setAsking(false);
    } catch (reason) {
      showToast("error", t("settings.cleanFailed", { reason: reasonText(reason) }));
    } finally {
      setCleaning(false);
    }
  };

  const place = (name: string, at: ResolvedStoragePath, own?: { key: keyof Settings & PlaceKey; standard: string }) => (
    <Row
      key={name}
      title={<span className="flex flex-wrap items-center gap-2">{name}{at.source === "override" && <Badge>{t("settings.placeOwn")}</Badge>}</span>}
      description={<span className="select-text break-all font-mono">{at.path}</span>}
    >
      <ActionMenu
        label={t("settings.placeActions", { name })}
        variant="ghost"
        items={[
          { label: t("settings.reveal"), icon: <FolderOpen size={14} />, action: () => reveal(at.path) },
          ...(own ? [{ label: t("settings.placeMove"), icon: <FolderSync size={14} />, action: () => void choose(own.key) }] : []),
          ...(own && at.source === "override" ? [{ label: t("settings.placeFollow"), icon: <Undo2 size={14} />, action: () => relocate(own.key, own.standard) }] : []),
        ]}
      >
        <MoreHorizontal size={16} />
      </ActionMenu>
    </Row>
  );

  const clearable = usage?.total_reclaimable_bytes ?? 0;
  const amount = (bytes: number, count: string) => <span className="whitespace-nowrap text-[13px] tabular-nums text-text-secondary">{formatBytes(bytes)}<span className="text-text-tertiary"> · {count}</span></span>;

  return (
    <>
      <section>
        <h3 className="list-title">{t("settings.places")}</h3>
        <div className="list-group">
          <Row
            title={t("settings.root")}
            description={(
              <>
                <span className="select-text break-all font-mono" data-testid="storage-root-value">{settings.storage_root || (layout && folderOf(layout.default_models_path))}</span>
                <span className="block">{t(settings.storage_root ? "settings.rootHint" : "settings.rootDefault")}</span>
              </>
            )}
          >
            {settings.storage_root && <Button size="sm" variant="ghost" onClick={() => relocate("storage_root", "")}>{t("settings.useDefault")}</Button>}
            <Button size="sm" onClick={() => void choose("storage_root")}>{t("settings.change")}</Button>
          </Row>
          {layout && (
            <>
              {place(t("settings.placeAsr"), layout.whisper_models, { key: "models_path", standard: layout.default_models_path })}
              {place(t("settings.placeParakeet"), layout.parakeet_models, { key: "parakeet_models_path", standard: layout.default_parakeet_models_path })}
              {place(t("settings.placeTts"), layout.tts_models)}
              {place(t("settings.placeTemp"), layout.temp_files)}
            </>
          )}
        </div>
      </section>
      {usage && (
        <section>
          <h3 className="list-title">{t("settings.usage")}</h3>
          <div className="list-group">
            <Row title={t("settings.usageAudio")} description={t("settings.usageAudioHint")}>
              {amount(usage.temp_audio_bytes, t("settings.countFiles", { count: usage.temp_audio_files }))}
            </Row>
            <Row title={t("settings.usageBackups")} description={t("settings.usageBackupsHint")}>
              {amount(usage.backup_bytes, t("settings.countCopies", { count: usage.backup_dirs }))}
            </Row>
            <Row
              title={t("settings.usageDubbing")}
              description={<>{t("settings.usageDubbingHint")} <button type="button" className="text-link" onClick={() => navigate("/dubbing")}>{t("settings.goDubbing")}</button></>}
            >
              {amount(usage.dubbing_sessions_bytes, t("settings.countSessions", { count: usage.dubbing_sessions_count }))}
            </Row>
            <Row title={clearable > 0 ? t("settings.clearable", { size: formatBytes(clearable) }) : t("settings.nothingToClean")}>
              <Button size="sm" disabled={clearable === 0} onClick={() => setAsking(true)}><Trash2 size={14} />{t("settings.clean")}</Button>
            </Row>
          </div>
        </section>
      )}
      <Modal
        open={asking}
        onClose={() => setAsking(false)}
        title={t("settings.cleanTitle", { size: formatBytes(clearable) })}
        hideCloseButton
        disableClose={cleaning}
        size="sm"
        footer={(
          <>
            <Button disabled={cleaning} onClick={() => setAsking(false)}>{t("common.cancel")}</Button>
            <Button variant="danger" disabled={cleaning} onClick={() => void clean()}><Trash2 size={14} />{t("settings.cleanConfirm")}</Button>
          </>
        )}
      >
        <p className="text-sm text-text-secondary">{t("settings.cleanHint")}</p>
      </Modal>
    </>
  );
}
