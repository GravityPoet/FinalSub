import { useCallback, useEffect, useState } from "react";
import { FileInput, Trash2 } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { useI18n, type TranslationKey } from "../../lib/i18n";
import { cancelParakeetRuntime, getParakeetRuntime, prepareParakeetRuntime, type AsrModelInfo, type ParakeetRuntimeInfo } from "../../lib/tauri";
import { useTauriEvent } from "../../lib/useTauriEvent";
import { LocalModelList } from "./LocalModelList";
import { ModelRow } from "./ModelRow";
import type { LocalModels } from "./useLocalModels";

/** 后端的介绍是写给开发者看的，这里按用途换成大白话；没收录的新模型用后端原文。 */
const SUMMARIES: Record<string, TranslationKey> = {
  "general-multilingual": "models.bestGeneral",
  "high-accuracy-multilingual": "models.bestAccurate",
  balanced: "models.bestBalanced",
  "fast-low-memory": "models.bestLight",
  "multilingual-eu-fast": "models.bestEurope",
  "english-fast": "models.bestEnglish",
  "chinese-cantonese": "models.bestCantonese",
  "chinese-dialects-fast": "models.bestSichuan",
  "multilingual-dialects-music": "models.bestThirty",
  "chinese-english-dialects": "models.bestDialects",
};

/** Parakeet V2 除了模型文件，还要一套离线运行环境。 */
function RuntimeNotice({ report }: { report: (message: string) => void }) {
  const { t } = useI18n();
  const [runtime, setRuntime] = useState<ParakeetRuntimeInfo | null>(null);
  const refresh = useCallback(() => { void getParakeetRuntime().then(setRuntime).catch((reason) => report(String(reason))); }, [report]);
  useEffect(refresh, [refresh]);
  useTauriEvent("parakeet-runtime-updated", refresh);
  useEffect(() => {
    if (!runtime?.preparing) return;
    const timer = window.setInterval(refresh, 1500);
    return () => window.clearInterval(timer);
  }, [runtime?.preparing, refresh]);

  const prepare = async () => {
    setRuntime({ kind: "mlx", ready: false, preparing: true });
    try {
      setRuntime(await prepareParakeetRuntime());
    } catch (reason) {
      report(String(reason));
      refresh();
    }
  };

  if (!runtime || runtime.ready) return null;
  return (
    <Notice
      tone={runtime.preparing ? "info" : "warning"}
      action={runtime.preparing
        ? <Button size="sm" onClick={() => void cancelParakeetRuntime().catch((reason) => report(String(reason)))}>{t("common.cancel")}</Button>
        : <Button size="sm" onClick={() => void prepare()}>{t("models.prepareRuntime")}</Button>}
    >
      {t(runtime.preparing ? "models.runtimePreparing" : "models.runtimeNeedsSetup")}
    </Notice>
  );
}

export function LocalAsrModels({ local }: { local: LocalModels }) {
  const { t } = useI18n();
  const { layout } = local;
  const places = layout ? [...new Set([layout.whisper_models.path, layout.parakeet_models.path])] : [];
  return (
    <LocalModelList<AsrModelInfo>
      title={t("models.localAsr")}
      local={local}
      models={local.asr}
      isInstalled={(model) => model.status === "downloaded"}
      firstPick={t("models.firstAsr")}
      places={places}
      renderRow={(model, installed, askRemove) => {
        const best = SUMMARIES[model.best_for];
        return (
          <ModelRow
            key={model.id}
            name={model.name.replace(/（[^）]*）$/, "")}
            summary={best ? t(best) : model.description}
            sizeMb={model.size_mb}
            installed={installed}
            busy={local.busy === model.id}
            download={local.downloads[model.id]}
            onDownload={model.download_url ? () => void local.download(model.id) : undefined}
            onCancel={() => void local.cancel(model.id)}
            menu={installed
              ? [{ label: t("models.deleteAction"), icon: <Trash2 size={14} />, tone: "danger", action: askRemove }]
              : model.engine_id === "whisper-cpp" ? [{ label: t("models.importFile"), icon: <FileInput size={14} />, action: () => void local.importWhisper(model) }]
              : model.engine_id === "sensevoice" ? [{ label: t("models.importFile"), icon: <FileInput size={14} />, action: () => void local.importSensevoice(model) }]
              : []}
          >
            {installed && model.engine_id === "parakeet-mlx" && <RuntimeNotice report={local.report} />}
          </ModelRow>
        );
      }}
    />
  );
}
