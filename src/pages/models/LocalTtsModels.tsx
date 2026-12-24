import { useState } from "react";
import { ExternalLink, FolderInput, Trash2, Unlink } from "lucide-react";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { useI18n, type TranslationKey } from "../../lib/i18n";
import { openUrl, type TtsModelFamily, type TtsModelInfo } from "../../lib/tauri";
import { reasonText } from "../../lib/useProblem";
import { useSpeakerModel } from "../../lib/useSpeakerModel";
import { LocalModelList } from "./LocalModelList";
import { ModelRow } from "./ModelRow";
import { RemoveDialog } from "./RemoveDialog";
import type { LocalModels } from "./useLocalModels";

const SUMMARIES: Record<TtsModelFamily, TranslationKey> = {
  kokoro: "models.ttsBestKokoro",
  vits: "models.ttsBestVits",
  zipvoice: "models.ttsBestZipvoice",
  voxcpm: "models.ttsBestVoxcpm",
};

/** VoxCPM2 是用户自己准备的：找到了才列出来，这里不下载也不删除 */
const isBorrowed = (model: TtsModelInfo) => model.family === "voxcpm";

export function LocalTtsModels({ local }: { local: LocalModels }) {
  const { t } = useI18n();
  return (
    <LocalModelList<TtsModelInfo>
      title={t("models.localTts")}
      local={local}
      models={local.tts}
      isInstalled={(model) => model.status === "ready" || isBorrowed(model)}
      firstPick={t("models.firstTts")}
      places={local.layout ? [local.layout.tts_models.path] : []}
      helpers={<SpeakerModelRow onError={local.report} />}
      renderRow={(model, installed, askRemove) => (
        <ModelRow
          key={model.id}
          name={model.name}
          summary={SUMMARIES[model.family] ? t(SUMMARIES[model.family], { count: model.voices.length, languages: model.languages.length }) : model.description}
          sizeMb={model.size_mb}
          tag={installed && model.location === "external" ? <Badge>{t("models.ttsExternal")}</Badge> : undefined}
          installed={installed}
          busy={local.busy === model.id}
          download={local.downloads[model.id]}
          onDownload={() => void local.download(model.id)}
          onCancel={() => void local.cancel(model.id)}
          menu={installed && model.location !== "external"
            ? [{ label: t("models.deleteAction"), icon: <Trash2 size={14} />, tone: "danger", action: askRemove }]
            : [
              ...(!installed ? [{ label: t("models.ttsUseExisting"), icon: <FolderInput size={14} />, action: () => void local.useFolder(model) }] : []),
              // 自动找到的文件夹下次扫描还会找到，“不再使用”只对选过的、允许过的有意义
              ...(installed && (model.registered || (isBorrowed(model) && model.status === "ready")) ? [{ label: t("models.ttsForget"), detail: t("models.ttsForgetHint"), icon: <Unlink size={14} />, action: () => void local.forgetFolder(model) }] : []),
              { label: t("models.ttsOfficialSource"), icon: <ExternalLink size={14} />, action: () => void openUrl(model.download_url) },
            ]}
        >
          {installed && model.location === "external" && model.path && (
            <p className="select-text break-all font-mono text-xs leading-5 text-text-tertiary">{model.path}</p>
          )}
          {model.status === "needs-consent" && (
            <Notice
              className="mt-2"
              action={<Button size="sm" variant="primary" disabled={local.busy !== ""} onClick={() => void local.allowPython(model)}>{t("models.ttsAllow")}</Button>}
            >
              {t("models.ttsAskPython")}
              <span className="mt-1 block select-text break-all font-mono text-xs leading-5">{model.python}</span>
            </Notice>
          )}
          {model.status === "incomplete" && model.missing_files.length > 0 && (
            <p className="text-[12.5px] leading-[18px] text-warning">
              {model.missing_files[0] === "mlx-audio" ? t("models.ttsNeedsRuntime") : t("models.ttsMissing", { files: model.missing_files.slice(0, 4).join("、") })}
            </p>
          )}
        </ModelRow>
      )}
    />
  );
}

/** 声纹模型：按人配音时用来听出每句是谁说的。 */
function SpeakerModelRow({ onError }: { onError: (message: string) => void }) {
  const { t } = useI18n();
  const { info, progress, megabytes, download, pause, remove } = useSpeakerModel();
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  if (!info) return null;
  const confirm = async () => {
    setRemoving(true);
    onError("");
    try {
      await remove();
    } catch (reason) {
      onError(reasonText(reason));
    }
    setRemoving(false);
    setAsking(false);
  };
  return (
    <section>
      <h3 className="list-title">{t("models.groupHelpers")}</h3>
      <div className="list-group">
        <ModelRow
          name={t("models.speakerModel")}
          summary={t("models.speakerModelHint")}
          sizeMb={megabytes}
          installed={info.installed}
          busy={removing}
          download={progress ?? undefined}
          onDownload={() => void download()}
          onCancel={() => void pause()}
          menu={[info.installed
            ? { label: t("models.deleteAction"), icon: <Trash2 size={14} />, tone: "danger", action: () => setAsking(true) }
            : { label: t("models.ttsOfficialSource"), icon: <ExternalLink size={14} />, action: () => void openUrl(info.download_url) }]}
        />
      </div>
      <RemoveDialog name={asking ? t("models.speakerModel") : ""} busy={removing} onClose={() => setAsking(false)} onConfirm={() => void confirm()}>
        {t("models.removeDescription")}
      </RemoveDialog>
    </section>
  );
}
