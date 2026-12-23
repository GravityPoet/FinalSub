import type { ReactNode } from "react";
import { Download, Ellipsis, LoaderCircle } from "lucide-react";
import { ActionMenu, type ActionMenuItem } from "../../components/ui/ActionMenu";
import { Button } from "../../components/ui/Button";
import { Progress } from "../../components/ui/Progress";
import { useI18n, type TranslationKey } from "../../lib/i18n";
import { formatBytes } from "../../lib/languages";
import type { ModelDownloadProgress } from "../../lib/tauri";

const PHASES: Partial<Record<NonNullable<ModelDownloadProgress["phase"]>, TranslationKey>> = {
  resuming: "models.phaseResuming",
  verifying: "models.phaseVerifying",
  installing: "models.phaseInstalling",
};

const sizeText = (megabytes: number) => megabytes >= 1000 ? `${(megabytes / 1000).toFixed(1)} GB` : `${megabytes} MB`;

interface ModelRowProps {
  name: string;
  /** 一句话说清适合什么 */
  summary: string;
  sizeMb: number | null;
  tag?: ReactNode;
  installed: boolean;
  busy: boolean;
  download?: ModelDownloadProgress;
  onDownload?: () => void;
  onCancel: () => void;
  menu: ActionMenuItem[];
  /** 这个模型特有的提醒，例如还差运行环境 */
  children?: ReactNode;
}

export function ModelRow({ name, summary, sizeMb, tag, installed, busy, download, onDownload, onCancel, menu, children }: ModelRowProps) {
  const { t } = useI18n();
  const running = download?.status === "downloading";
  const eta = download?.eta_seconds;
  return (
    <div className="model-row" data-testid="model-row">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h4 className="text-[13.5px] font-semibold leading-5 text-text-primary">{name}</h4>
          {sizeMb !== null && <span className="text-[12.5px] tabular-nums text-text-tertiary">{sizeText(sizeMb)}</span>}
          {tag}
        </div>
        <p className="field-hint mt-0.5 !text-[12.5px]">{summary}</p>
      </div>
      <div className="flex items-center gap-1">
        {running ? (
          <Button size="sm" onClick={onCancel}>{t("models.pauseDownload")}</Button>
        ) : !installed && onDownload && (
          <Button size="sm" disabled={busy} onClick={onDownload}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Download size={14} />}
            {t(download?.status === "error" ? "models.retryAction" : download?.status === "cancelled" ? "models.resumeDownload" : "models.downloadAction")}
          </Button>
        )}
        {menu.length > 0 && !running && (
          <ActionMenu label={t("models.moreActions", { name })} variant="ghost" className="!px-2" items={menu}><Ellipsis size={16} /></ActionMenu>
        )}
      </div>
      {download && download.status !== "done" && (
        <div className="model-row-wide space-y-1.5" role={download.status === "error" ? "alert" : undefined}>
          {download.status === "error" ? (
            <p className="field-error">{download.error || t("models.downloadFailed")}</p>
          ) : (
            <>
              <Progress value={download.progress * 100} label={name} />
              <div className="flex flex-wrap justify-between gap-x-4 text-xs tabular-nums text-text-tertiary">
                <span>{t(running ? PHASES[download.phase ?? "downloading"] ?? "models.phaseDownloading" : "models.phasePaused")} {Math.round(download.progress * 100)}%</span>
                <span>
                  {[
                    download.total_bytes > 0 && `${formatBytes(download.bytes_downloaded)} / ${formatBytes(download.total_bytes)}`,
                    running && Boolean(download.bytes_per_second) && `${formatBytes(download.bytes_per_second ?? 0)}/s`,
                    running && eta != null && (eta < 90 ? t("models.etaSeconds", { count: Math.max(1, Math.round(eta)) }) : t("models.etaMinutes", { count: Math.ceil(eta / 60) })),
                  ].filter(Boolean).join("  ·  ")}
                </span>
              </div>
            </>
          )}
        </div>
      )}
      {children && <div className="model-row-wide">{children}</div>}
    </div>
  );
}
