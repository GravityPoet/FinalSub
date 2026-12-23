import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle, Mic, Square } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { saveVoiceRecording } from "../lib/tauri";
import { reasonText } from "../lib/useProblem";
import { Button } from "./ui/Button";
import { Notice } from "./ui/Notice";
import { WAVE_STEP_MS, Waveform, clockText } from "./Waveform";

const MAX_RECORDING_MS = 120_000;
const BARS = 110;
const SILENCE: number[] = Array.from({ length: BARS }, () => 0);

function blobBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read recording"));
    reader.onload = () => {
      const value = String(reader.result ?? "");
      const comma = value.indexOf(",");
      if (comma < 0) reject(new Error("Invalid recording payload"));
      else resolve(value.slice(comma + 1));
    };
    reader.readAsDataURL(blob);
  });
}

/** 照着念一段：按停就直接拿去用，不满意在下一步可以重录。 */
export function VoiceRecorder({ hint, onDone, onCancel }: {
  hint: string;
  onDone: (path: string) => Promise<unknown>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<"idle" | "recording" | "saving">("idle");
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState(SILENCE);
  const [error, setError] = useState("");
  const gone = useRef(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const stopCapture = useRef<() => void>(() => undefined);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      stopCapture.current();
    };
  }, []);

  const stop = useCallback(() => {
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
  }, []);

  const start = async () => {
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError(t("voices.recordUnavailable"));
      return;
    }
    let stream: MediaStream;
    try {
      // 系统的回声消除和自动增益会改变音色，都关掉
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch (reason) {
      const name = (reason as DOMException)?.name;
      setError(name === "NotAllowedError" || name === "SecurityError"
        ? t("voices.recordDenied")
        : t("voices.recordFailed", { error: reasonText(reason) }));
      return;
    }
    const context = new AudioContext();
    let timer = 0;
    stopCapture.current = () => {
      window.clearInterval(timer);
      void context.close().catch(() => undefined);
      stream.getTracks().forEach((track) => track.stop());
      stopCapture.current = () => undefined;
    };
    // 等系统授权的时候已经离开这个页面了
    if (gone.current) { stopCapture.current(); return; }
    try {
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);

      const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((type) => MediaRecorder.isTypeSupported(type));
      const session = new MediaRecorder(stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 128_000 });
      const chunks: Blob[] = [];
      session.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
      session.onstop = async () => {
        stopCapture.current();
        if (gone.current) return;
        setPhase("saving");
        try {
          const type = session.mimeType || mimeType || "audio/mp4";
          const path = await saveVoiceRecording(await blobBase64(new Blob(chunks, { type })), type);
          await done.current(path);
        } catch (reason) {
          setError(reasonText(reason));
        }
        if (!gone.current) setPhase("idle");
      };
      recorder.current = session;
      session.start(500);
      const began = Date.now();
      setElapsed(0);
      setLevels(SILENCE);
      setPhase("recording");
      timer = window.setInterval(() => {
        analyser.getByteTimeDomainData(samples);
        const energy = samples.reduce((sum, sample) => sum + ((sample - 128) / 128) ** 2, 0) / samples.length;
        const level = Math.round(Math.min(1, (Math.sqrt(energy) * 3) ** 0.7) * 255);
        setLevels((current) => [...current.slice(1), level]);
        const spent = Date.now() - began;
        setElapsed(spent);
        if (spent >= MAX_RECORDING_MS) stop();
      }, WAVE_STEP_MS);
    } catch (reason) {
      stopCapture.current();
      setPhase("idle");
      setError(t("voices.recordFailed", { error: reasonText(reason) }));
    }
  };

  return (
    <div className="recorder" data-recording={phase === "recording" || undefined}>
      <div>
        <p className="field-hint">{t("voices.recordScriptTitle")}</p>
        <p className="mt-1.5 text-lg font-medium text-pretty">{t("voices.recordScript")}</p>
      </div>
      <Waveform levels={levels} toMs={BARS * WAVE_STEP_MS} count={BARS} live lit={[0, phase === "recording" ? BARS * WAVE_STEP_MS : 0]} className="h-14" />
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-2.5">
        <p className="mr-auto text-[12.5px] tabular-nums text-text-tertiary" aria-live="off">
          {phase === "recording" ? <span className="text-sm font-medium text-danger">{clockText(elapsed)}</span> : hint}
        </p>
        {phase !== "recording" && <Button variant="ghost" disabled={phase === "saving"} onClick={onCancel}>{t("common.cancel")}</Button>}
        {phase === "recording" ? (
          <Button variant="danger" onClick={stop}><Square size={13} fill="currentColor" strokeWidth={0} />{t("voices.recordStop")}</Button>
        ) : (
          <Button variant="primary" disabled={phase === "saving"} onClick={() => void start()}>
            {phase === "saving" ? <LoaderCircle size={14} className="animate-spin" /> : <Mic size={14} />}
            {t("voices.recordStart")}
          </Button>
        )}
      </div>
    </div>
  );
}
