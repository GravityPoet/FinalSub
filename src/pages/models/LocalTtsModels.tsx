import { ExternalLink, FolderInput, Trash2, Unlink } from "lucide-react";
import { Badge } from "../../components/ui/Badge";
import { useI18n, type TranslationKey } from "../../lib/i18n";
import { openUrl, type TtsModelFamily, type TtsModelInfo } from "../../lib/tauri";
import { LocalModelList } from "./LocalModelList";
import { ModelRow } from "./ModelRow";
import type { LocalModels } from "./useLocalModels";

const SUMMARIES: Record<TtsModelFamily, TranslationKey> = {
  kokoro: "models.ttsBestKokoro",
  vits: "models.ttsBestVits",
  zipvoice: "models.ttsBestZipvoice",
};

export function LocalTtsModels({ local }: { local: LocalModels }) {
  const { t } = useI18n();
  return (
    <LocalModelList<TtsModelInfo>
      title={t("models.localTts")}
      local={local}
      models={local.tts}
      isInstalled={(model) => model.status === "ready"}
      firstPick={t("models.firstTts")}
      places={local.layout ? [local.layout.tts_models.path] : []}
      renderRow={(model, installed, askRemove) => (
        <ModelRow
          key={model.id}
          name={model.name}
          summary={SUMMARIES[model.family] ? t(SUMMARIES[model.family], { count: model.voices.length }) : model.description}
          sizeMb={model.size_mb}
          tag={installed && model.location === "external" ? <Badge>{t("models.ttsExternal")}</Badge> : undefined}
          installed={installed}
          busy={local.busy === model.id}
          download={local.downloads[model.id]}
          onDownload={() => void local.download(model.id)}
          onCancel={() => void local.cancel(model.id)}
          menu={installed
            ? model.location === "external"
              ? [{ label: t("models.ttsForget"), detail: t("models.ttsForgetHint"), icon: <Unlink size={14} />, action: () => void local.forgetFolder(model) }]
              : [{ label: t("models.deleteAction"), icon: <Trash2 size={14} />, tone: "danger", action: askRemove }]
            : [
              { label: t("models.ttsUseExisting"), icon: <FolderInput size={14} />, action: () => void local.useFolder(model) },
              { label: t("models.ttsOfficialSource"), icon: <ExternalLink size={14} />, action: () => void openUrl(model.download_url) },
            ]}
        >
          {installed && model.location === "external" && model.path && (
            <p className="select-text break-all font-mono text-xs leading-5 text-text-tertiary">{model.path}</p>
          )}
          {model.status === "incomplete" && model.missing_files.length > 0 && (
            <p className="text-[12.5px] leading-[18px] text-warning">{t("models.ttsMissing", { files: model.missing_files.slice(0, 4).join("、") })}</p>
          )}
        </ModelRow>
      )}
    />
  );
}
