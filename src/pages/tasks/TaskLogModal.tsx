import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { useI18n, type TranslationKey } from "../../lib/i18n";
import { getTaskLogs, type Task } from "../../lib/tauri";
import { useTauriEvent } from "../../lib/useTauriEvent";

const LIVE_STATES = ["pending", "paused", "review", "done", "error", "cancelled"];

export function TaskLogModal({ task, onClose }: { task: Task | null; onClose: () => void }) {
  const { t } = useI18n();
  const [logs, setLogs] = useState("");
  const [copied, setCopied] = useState(false);
  const body = useRef<HTMLPreElement>(null);
  const taskId = task?.id ?? null;

  useEffect(() => {
    if (!taskId) return;
    let active = true;
    setLogs("");
    setCopied(false);
    getTaskLogs(taskId)
      .then((existing) => {
        if (active) setLogs(existing);
      })
      .catch(console.error);
    return () => {
      active = false;
    };
  }, [taskId]);

  useTauriEvent<{ task_id: string; message: string }>(taskId ? "task-log" : null, (payload) => {
    if (payload.task_id === taskId) setLogs((current) => current + payload.message);
  });

  useEffect(() => {
    if (body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [logs]);

  const copy = () => {
    navigator.clipboard.writeText(logs).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };
  const status = task && LIVE_STATES.includes(task.status) ? task.status : "streaming";

  return (
    <Modal
      open={Boolean(task)}
      onClose={onClose}
      titleId="task-log-title"
      title={t("tasks.modal.title")}
      subtitle={task?.media_name}
      size="2xl"
      closeLabel={t("common.close")}
      panelClassName="h-[80vh]"
      bodyClassName="!p-0"
      footer={(
        <>
          <p className="mr-auto min-w-0 truncate text-xs text-text-tertiary">{t(`tasks.log.${status}` as TranslationKey)}</p>
          <Button type="button" size="sm" onClick={copy} disabled={!logs}>
            {copied ? <Check size={14} className="text-success" /> : <Copy size={14} />}
            {copied ? t("tasks.modal.copied") : t("tasks.modal.copy")}
          </Button>
        </>
      )}
    >
      <pre ref={body} className="h-full overflow-y-auto whitespace-pre-wrap break-words bg-lane px-5 py-4 font-mono text-[12.5px] leading-[1.6] text-text-secondary">
        {logs || t("tasks.logModalNoLogs")}
      </pre>
    </Modal>
  );
}
