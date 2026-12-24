import { useCallback, useMemo, useState } from "react";
import { useToast } from "../../components/ui/Toast";
import { useI18n } from "../../lib/i18n";
import { modelDisplayName } from "../../lib/modelNames";
import {
  allowTtsPython,
  cancelModelDownload,
  cancelTtsModelDownload,
  deleteModel,
  deleteTtsModel,
  downloadModel,
  downloadTtsModel,
  forgetTtsModelPath,
  getStorageLayout,
  importLocalModel,
  importSensevoiceModel,
  listTtsModels,
  openDialog,
  registerTtsModelPath,
  scanModels,
  type AsrModelInfo,
  type ModelDownloadProgress,
  type StorageLayout,
  type TtsModelInfo,
} from "../../lib/tauri";
import { reasonText } from "../../lib/useProblem";
import { useTauriEvent } from "../../lib/useTauriEvent";

const startedDownload = (id: string, over: Partial<ModelDownloadProgress> = {}): ModelDownloadProgress => ({
  model_id: id, bytes_downloaded: 0, total_bytes: 0, progress: 0, status: "downloading", phase: "downloading", error: null, ...over,
});
const pickOne = (selected: string | string[] | null) => Array.isArray(selected) ? selected[0] : selected;

interface FoundModels {
  asr?: AsrModelInfo[];
  tts?: TtsModelInfo[];
  layout?: StorageLayout;
  /** 有一项没读到；读到的照常显示 */
  failure?: string;
}

export async function findLocalModels(): Promise<FoundModels> {
  const [asr, tts, layout] = await Promise.allSettled([scanModels(), listTtsModels(), getStorageLayout()]);
  const failed = [asr, tts].find((result) => result.status === "rejected");
  return {
    asr: asr.status === "fulfilled" ? asr.value.filter((model) => !["custom-command", "cloud-asr"].includes(model.engine_id)) : undefined,
    tts: tts.status === "fulfilled" ? tts.value : undefined,
    layout: layout.status === "fulfilled" ? layout.value : undefined,
    failure: failed && reasonText(failed.reason),
  };
}

/** 本机上的听写模型和配音模型：扫描、下载、导入、删除都在这里，两张列表和左侧的数量共用。 */
export function useLocalModels(first: FoundModels) {
  const { t, locale } = useI18n();
  const { showToast } = useToast();
  const [found, setFound] = useState(first);
  const [downloads, setDownloads] = useState<Record<string, ModelDownloadProgress>>({});
  const [scanning, setScanning] = useState(false);
  /** 正在导入、登记或删除的模型 */
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(first.failure ? t("models.scanFailed", { error: first.failure }) : "");
  const { asr, tts } = useMemo(() => {
    const named = <M extends { id: string; name: string }>(models: M[] = []) => models.map((model) => ({ ...model, name: modelDisplayName(model, locale) }));
    return { asr: named(found.asr), tts: named(found.tts) };
  }, [found, locale]);

  const setDownload = useCallback((id: string, progress: ModelDownloadProgress | null) => {
    setDownloads(({ [id]: _, ...rest }) => progress ? { ...rest, [id]: progress } : rest);
  }, []);

  const refresh = useCallback(async () => {
    setScanning(true);
    const next = await findLocalModels();
    // 这次没读到的，先留着上次的
    setFound((before) => ({ asr: next.asr ?? before.asr, tts: next.tts ?? before.tts, layout: next.layout ?? before.layout }));
    if (next.failure) setError(t("models.scanFailed", { error: next.failure }));
    setScanning(false);
  }, [t]);

  useTauriEvent<ModelDownloadProgress>("model-download-updated", (progress) => {
    if (progress.status === "done") {
      void refresh().then(() => setDownload(progress.model_id, null));
      return;
    }
    setDownload(progress.model_id, progress);
  });

  const isTts = (id: string) => tts.some((model) => model.id === id);

  const download = async (id: string) => {
    setError("");
    setDownload(id, startedDownload(id));
    try {
      await (isTts(id) ? downloadTtsModel(id) : downloadModel(id));
    } catch (reason) {
      setDownload(id, startedDownload(id, { status: "error", phase: "error", error: reasonText(reason) }));
    }
  };

  const cancel = async (id: string) => {
    try {
      await (isTts(id) ? cancelTtsModelDownload(id) : cancelModelDownload(id));
    } catch (reason) {
      setError(reasonText(reason));
    }
  };

  /** 做完一件事就重新扫描；失败的原因留在页面上，不会一闪而过。 */
  const run = async (id: string, work: () => Promise<string | null>) => {
    setBusy(id);
    setError("");
    try {
      const done = await work();
      if (done) { showToast("success", done); await refresh(); }
    } catch (reason) {
      setError(reasonText(reason));
    } finally {
      setBusy("");
    }
  };

  const importWhisper = (model: AsrModelInfo) => run(model.id, async () => {
    const path = pickOne(await openDialog({ multiple: false, title: t("models.importChoose", { name: model.name }), filters: [{ name: "Whisper", extensions: ["bin"] }] }));
    if (!path) return null;
    await importLocalModel(model.id, path);
    return t("models.imported", { name: model.name });
  });

  const importSensevoice = (model: AsrModelInfo) => run(model.id, async () => {
    const weights = pickOne(await openDialog({ multiple: false, title: t("models.importChoose", { name: "model.onnx" }), filters: [{ name: "ONNX", extensions: ["onnx"] }] }));
    if (!weights) return null;
    const tokens = pickOne(await openDialog({ multiple: false, title: t("models.importChoose", { name: "tokens.txt" }), filters: [{ name: "Tokens", extensions: ["txt"] }] }));
    if (!tokens) return null;
    await importSensevoiceModel(weights, tokens);
    return t("models.imported", { name: model.name });
  });

  const useFolder = (model: TtsModelInfo) => run(model.id, async () => {
    const path = pickOne(await openDialog({ directory: true, multiple: false, title: t("models.ttsChooseTitle", { name: model.name }) }));
    if (!path) return null;
    await registerTtsModelPath(model.id, path);
    return t("models.ttsReuseSuccess", { name: model.name });
  });

  /** 同意用找到的这个 Python 来运行它 */
  const allowPython = (model: TtsModelInfo) => run(model.id, async () => {
    await allowTtsPython(model.id, model.python ?? "");
    return t("models.ttsReuseSuccess", { name: model.name });
  });

  const forgetFolder = (model: TtsModelInfo) => run(model.id, async () => {
    await forgetTtsModelPath(model.id);
    return t("models.ttsForgetSuccess", { name: model.name });
  });

  const remove = (model: { id: string; name: string }) => run(model.id, async () => {
    await (isTts(model.id) ? deleteTtsModel(model.id) : deleteModel(model.id));
    setDownload(model.id, null);
    return t("models.removed", { name: model.name });
  });

  return {
    asr, tts, layout: found.layout, downloads, scanning, busy, error,
    refresh, download, cancel, importWhisper, importSensevoice, useFolder, allowPython, forgetFolder, remove, report: setError,
  };
}

export type LocalModels = ReturnType<typeof useLocalModels>;
