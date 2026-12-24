import { useCallback, useEffect, useState } from "react";
import {
  SPEAKER_MODEL_ID,
  cancelSpeakerModelDownload,
  deleteSpeakerModel,
  downloadSpeakerModel,
  speakerModelInfo,
  type ModelDownloadProgress,
  type SpeakerModelInfo,
} from "./tauri";
import { reasonText } from "./useProblem";
import { useTauriEvent } from "./useTauriEvent";

const step = (status: "downloading" | "error", error: string | null = null): ModelDownloadProgress => ({
  model_id: SPEAKER_MODEL_ID, bytes_downloaded: 0, total_bytes: 0, progress: 0, status, phase: status, error,
});

/** 区分说话人用的声纹模型：装了没有、下载到哪了。每次切回页面都重新看一眼，可能刚在别处装好或删掉。 */
export function useSpeakerModel(active = true) {
  const [info, setInfo] = useState<SpeakerModelInfo | null>(null);
  const [progress, setProgress] = useState<ModelDownloadProgress | null>(null);

  const refresh = useCallback(() => speakerModelInfo().then(setInfo).catch(() => setInfo(null)), []);
  useEffect(() => { if (active) void refresh(); }, [active, refresh]);

  useTauriEvent<ModelDownloadProgress>("model-download-updated", (next) => {
    if (next.model_id !== SPEAKER_MODEL_ID) return;
    if (next.status === "done") void refresh().then(() => setProgress(null));
    else setProgress(next);
  });

  /** 下载好了，或者被叫停，都会正常返回；进度和失败的原因在 progress 里 */
  const download = useCallback(async () => {
    setProgress(step("downloading"));
    try {
      await downloadSpeakerModel();
      await refresh();
      setProgress((current) => (current?.status === "downloading" ? null : current));
    } catch (reason) {
      setProgress(step("error", reasonText(reason)));
    }
  }, [refresh]);

  const remove = useCallback(async () => {
    await deleteSpeakerModel();
    setProgress(null);
    await refresh();
  }, [refresh]);

  return {
    info,
    progress,
    downloading: progress?.status === "downloading",
    megabytes: info ? Math.round(info.size_bytes / 1_000_000) : 0,
    download,
    pause: cancelSpeakerModelDownload,
    remove,
  };
}

export type SpeakerModel = ReturnType<typeof useSpeakerModel>;
