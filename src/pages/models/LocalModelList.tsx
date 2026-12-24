import { useState, type ReactNode } from "react";
import { FolderOpen, RefreshCw } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { PageToolbar } from "../../components/PageToolbar";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { useI18n } from "../../lib/i18n";
import { RemoveDialog } from "./RemoveDialog";
import type { LocalModels } from "./useLocalModels";

interface ListedModel { id: string; name: string; download_url: string | null }

interface LocalModelListProps<T extends ListedModel> {
  title: string;
  local: LocalModels;
  models: T[];
  isInstalled: (model: T) => boolean;
  /** 一个都没有时，告诉用户先下哪个 */
  firstPick: string;
  /** 存放位置；听写模型分两处放时会有两行 */
  places: string[];
  renderRow: (model: T, installed: boolean, askRemove: () => void) => ReactNode;
  /** 不能单独用、只给别的功能帮忙的模型 */
  helpers?: ReactNode;
}

/** 本机模型列表：已经有的排在前面，没有的排在后面。听写和配音共用。 */
export function LocalModelList<T extends ListedModel>({ title, local, models, isInstalled, firstPick, places, renderRow, helpers }: LocalModelListProps<T>) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [removing, setRemoving] = useState<T | null>(null);
  const installed = models.filter(isInstalled);
  const available = models.filter((model) => !isInstalled(model));
  const hosts = [...new Set(available.flatMap((model) => (model.download_url ? [new URL(model.download_url).hostname] : [])))];
  const group = (label: string, list: T[], here: boolean) => list.length > 0 && (
    <section>
      <h3 className="list-title">{label}<span className="font-normal tabular-nums text-text-tertiary">{list.length}</span></h3>
      <div className="list-group">{list.map((model) => renderRow(model, here, () => setRemoving(model)))}</div>
      {!here && hosts.length > 0 && <p className="field-hint mt-2 px-1">{t("models.downloadSafety", { hosts: hosts.join(" / ") })}</p>}
    </section>
  );

  return (
    <>
      <PageToolbar route="/models">
        <Button size="sm" disabled={local.scanning} onClick={() => void local.refresh()} title={t("models.rescanHint")}>
          <RefreshCw size={14} className={local.scanning ? "animate-spin" : ""} />
          <span className="max-sm:sr-only">{t("models.rescan")}</span>
        </Button>
      </PageToolbar>
      <section className="sheet split-detail" data-glass="sheet" aria-label={title}>
        <header className="inspector-head"><h2 className="text-[15px] font-semibold">{title}</h2></header>
        <div className="split-body">
          <div className="space-y-6 px-4 py-4">
            {local.error && <Notice tone="danger">{local.error}</Notice>}
            {!local.ready && models.length === 0 && <p className="text-sm text-text-secondary">{t("models.scanning")}</p>}
            {local.ready && models.length > 0 && installed.length === 0 && <Notice>{firstPick}</Notice>}
            {group(t("models.groupInstalled"), installed, true)}
            {group(t("models.groupAvailable"), available, false)}
            {helpers}
            {places.length > 0 && (
              <section>
                <h3 className="list-title">{t("models.places")}</h3>
                <div className="list-group">
                  <div className="list-row">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      {places.map((place) => <p key={place} className="select-text break-all font-mono text-xs leading-5 text-text-secondary">{place}</p>)}
                    </div>
                    <Button size="sm" onClick={() => navigate("/settings?show=storage")}><FolderOpen size={14} />{t("models.changePlace")}</Button>
                  </div>
                </div>
              </section>
            )}
          </div>
        </div>
      </section>
      <RemoveDialog
        name={removing?.name ?? ""}
        busy={local.busy !== ""}
        onClose={() => setRemoving(null)}
        onConfirm={() => { if (removing) void local.remove(removing).then(() => setRemoving(null)); }}
      >
        {t("models.removeDescription")}
      </RemoveDialog>
    </>
  );
}
