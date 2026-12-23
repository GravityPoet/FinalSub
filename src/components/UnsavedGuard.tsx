import { useState, type RefObject } from "react";
import { useBlocker } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { Button } from "./ui/Button";
import { Modal } from "./ui/Modal";

/** 页面拿它来保存当前正在编辑的内容；存好了返回 true。 */
export type SaveHandle = RefObject<() => Promise<boolean>>;

/** 工具栏里保存按钮前的那句话 */
export function UnsavedMark() {
  const { t } = useI18n();
  return <span className="px-1 text-[13px] text-text-secondary max-md:sr-only" role="status">{t("unsaved.mark")}</span>;
}

interface UnsavedOptions {
  dirty: boolean;
  /** 正在改的东西叫什么，写进提醒里 */
  name: string;
  /** 存好了返回 true；没存成就留在原处，原因由页面自己显示 */
  save: () => Promise<boolean>;
  discard?: () => void;
}

/** 有改动没保存时，换一个对象编辑或离开页面都先问一句。 */
export function useUnsavedGuard({ dirty, name, save, discard }: UnsavedOptions) {
  const { t } = useI18n();
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  const [next, setNext] = useState<{ run: () => void } | null>(null);
  const [saving, setSaving] = useState(false);

  const stay = () => {
    setNext(null);
    blocker.reset?.();
  };
  const leave = () => {
    next?.run();
    setNext(null);
    blocker.proceed?.();
  };
  const attempt = (run: () => void) => {
    if (dirty) setNext({ run });
    else run();
  };

  const dialog = (
    <Modal
      open={blocker.state === "blocked" || next !== null}
      onClose={stay}
      title={t("unsaved.title", { name })}
      hideCloseButton
      disableClose={saving}
      size="sm"
      footer={(
        <>
          <Button variant="ghost" className="-ml-3 mr-auto" disabled={saving} onClick={() => { discard?.(); leave(); }}>{t("unsaved.discard")}</Button>
          <Button disabled={saving} onClick={stay}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              const saved = await save();
              setSaving(false);
              if (saved) leave();
              else stay();
            }}
          >
            {t("common.save")}
          </Button>
        </>
      )}
    >
      <p className="text-sm text-text-secondary">{t("unsaved.description")}</p>
    </Modal>
  );

  return { attempt, dialog };
}
