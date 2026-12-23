import { useState } from "react";
import { FileDown, FileUp, LockKeyhole, RotateCcw } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Row } from "../../components/ui/Field";
import { Modal } from "../../components/ui/Modal";
import { useToast } from "../../components/ui/Toast";
import { useI18n } from "../../lib/i18n";
import { dayKey } from "../../lib/languages";
import {
  exportConfigToPath, exportEncryptedConfigToPath, importConfigFromPath, importEncryptedConfigFromPath,
  openDialog, resetSettings, revealItemInDir, saveDialog, type Settings,
} from "../../lib/tauri";
import { reasonText } from "../../lib/useProblem";
import { PassphraseDialog } from "./PassphraseDialog";

const JSON_ONLY = [{ name: "JSON", extensions: ["json"] }];

export function BackupPane({ replace }: { replace: (action: () => Promise<Settings>, done: string) => Promise<void> }) {
  const { t } = useI18n();
  const { showToast } = useToast();
  /** 正在问口令：要加密导出，或选到了加密过的文件（path） */
  const [locked, setLocked] = useState<{ path?: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);

  const exportReason = (reason: unknown) => {
    const text = reasonText(reason);
    return t("settings.exportFailed", { reason: text.includes("already exists") ? t("settings.exportExists") : text });
  };
  /** 返回是否存成了；在存储对话框里取消不算出错 */
  const exportTo = async (write: (path: string) => Promise<string>, suffix: string) => {
    const path = await saveDialog({ defaultPath: `finalsub-${suffix}-${dayKey()}.json`, filters: JSON_ONLY });
    if (!path) return false;
    await write(path);
    showToast("success", t("settings.exported"), { label: t("settings.reveal"), run: () => void revealItemInDir(path).catch(console.error) });
    return true;
  };

  const importFile = async () => {
    const path = await openDialog({ multiple: false, filters: JSON_ONLY });
    if (typeof path !== "string") return;
    try {
      await replace(() => importConfigFromPath(path), t("settings.imported"));
    } catch (reason) {
      const text = reasonText(reason);
      if (text.includes("finalsub:config-encrypted")) setLocked({ path });
      else showToast("error", t("settings.importFailed", { reason: text.startsWith("json error") ? t("settings.importNotOurs") : text }));
    }
  };

  const unlock = async (passphrase: string) => {
    const path = locked?.path;
    try {
      if (path) await replace(() => importEncryptedConfigFromPath(path, passphrase), t("settings.imported"));
      else if (!(await exportTo((target) => exportEncryptedConfigToPath(target, passphrase), "locked"))) return "";
      setLocked(null);
      return "";
    } catch (reason) {
      const text = reasonText(reason);
      return path ? (text.includes("口令错误") ? t("settings.passphraseWrong") : t("settings.importFailed", { reason: text })) : exportReason(reason);
    }
  };

  const reset = async () => {
    setResetting(true);
    try {
      await replace(resetSettings, t("settings.restored"));
      setConfirming(false);
    } catch (reason) {
      showToast("error", t("settings.resetFailed", { reason: reasonText(reason) }));
    } finally {
      setResetting(false);
    }
  };

  return (
    <>
      <section>
        <h3 className="list-title">{t("settings.backup")}</h3>
        <div className="list-group">
          <Row className="list-row-stack" title={t("settings.export")} description={t("settings.exportHint")}>
            <Button size="sm" onClick={() => void exportTo(exportConfigToPath, "settings").catch((reason) => showToast("error", exportReason(reason)))}>
              <FileDown size={14} />{t("settings.exportAction")}
            </Button>
            <Button size="sm" onClick={() => setLocked({})}><LockKeyhole size={14} />{t("settings.exportLocked")}</Button>
          </Row>
          <Row className="list-row-stack" title={t("settings.import")} description={t("settings.importHint")}>
            <Button size="sm" onClick={() => void importFile()}><FileUp size={14} />{t("settings.importAction")}</Button>
          </Row>
        </div>
      </section>
      <section>
        <h3 className="list-title">{t("settings.startOver")}</h3>
        <div className="list-group">
          <Row className="list-row-stack" title={t("settings.reset")} description={t("settings.resetHint")}>
            <Button size="sm" onClick={() => setConfirming(true)}><RotateCcw size={14} />{t("settings.resetAction")}</Button>
          </Row>
        </div>
      </section>
      <PassphraseDialog open={locked !== null} importing={Boolean(locked?.path)} onClose={() => setLocked(null)} onSubmit={unlock} />
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t("settings.resetTitle")}
        titleId="settings-reset-title"
        hideCloseButton
        disableClose={resetting}
        footer={(
          <>
            <Button disabled={resetting} onClick={() => setConfirming(false)}>{t("common.cancel")}</Button>
            <Button variant="danger" disabled={resetting} onClick={() => void reset()}>{t("settings.reset")}</Button>
          </>
        )}
      >
        <dl className="space-y-3 text-sm">
          <div><dt className="font-medium">{t("settings.resetLoses")}</dt><dd className="mt-0.5 text-text-secondary">{t("settings.resetLosesList")}</dd></div>
          <div><dt className="font-medium">{t("settings.resetKeeps")}</dt><dd className="mt-0.5 text-text-secondary">{t("settings.resetKeepsList")}</dd></div>
        </dl>
      </Modal>
    </>
  );
}
