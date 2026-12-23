import { useEffect, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Row } from "../../components/ui/Field";
import { Progress } from "../../components/ui/Progress";
import { useI18n } from "../../lib/i18n";
import { releaseSummary } from "../../lib/languages";
import { checkForUpdate, downloadAndInstallUpdate, getAppInfo, openUrl, type AppUpdateEvent, type UpdateInfo } from "../../lib/tauri";
import { reasonText } from "../../lib/useProblem";

/** 现在是哪个版本、有没有新的；有就在这里直接装。 */
export function UpdateRow() {
  const { t, locale } = useI18n();
  const [version, setVersion] = useState("");
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<AppUpdateEvent | null>(null);
  /** 上一步的结果：已是最新，或出错的原因 */
  const [result, setResult] = useState<{ text: string; failed: boolean } | null>(null);

  useEffect(() => {
    getAppInfo().then((info) => setVersion(info.version)).catch(console.error);
  }, []);

  const check = async () => {
    setChecking(true);
    setResult(null);
    try {
      const found = await checkForUpdate();
      setUpdate(found);
      if (!found) setResult({ text: t("settings.upToDate"), failed: false });
    } catch (reason) {
      setResult({ text: t("settings.updateCheckFailed", { reason: reasonText(reason) }), failed: true });
    } finally {
      setChecking(false);
    }
  };

  const install = async (found: UpdateInfo) => {
    setResult(null);
    try {
      if (!found.install_supported) {
        await openUrl(found.url);
        return;
      }
      setProgress({ phase: "downloading", downloaded_bytes: 0, total_bytes: null });
      await downloadAndInstallUpdate(found.latest_version, setProgress);
    } catch (reason) {
      setProgress(null);
      setResult({ text: t("settings.updateInstallFailed", { reason: reasonText(reason) }), failed: true });
    }
  };

  const downloaded = progress?.phase === "downloading" && progress.total_bytes ? (progress.downloaded_bytes / progress.total_bytes) * 100 : null;

  return (
    <Row
      title={`FinalSub ${version}`}
      description={result ? (
        <span className={result.failed ? "text-danger" : "text-success"} role={result.failed ? "alert" : "status"}>{result.text}</span>
      ) : update ? (
        <>
          <span className="font-medium text-text-primary">{t("settings.updateAvailable", { version: update.latest_version })}</span>
          {update.body && <span className="block">{releaseSummary(update.body, locale, 120)}</span>}
          {downloaded !== null && <Progress className="mt-2" label={t("home.updateDownloadProgress")} value={downloaded} />}
        </>
      ) : undefined}
    >
      {update ? (
        <Button variant="primary" size="sm" disabled={progress !== null} onClick={() => void install(update)}>
          <Download size={14} />
          {progress ? t(`home.updatePhase.${progress.phase}`) : t(update.install_supported ? "home.installUpdate" : "home.goDownload")}
        </Button>
      ) : (
        <Button size="sm" disabled={checking} onClick={() => void check()}>
          <RefreshCw size={14} className={checking ? "animate-spin" : ""} />
          {t(checking ? "settings.checkingUpdate" : "settings.checkNow")}
        </Button>
      )}
    </Row>
  );
}
