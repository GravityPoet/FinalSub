import type { ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { useI18n } from "../../lib/i18n";

/** 删模型、删云端服务前都先问一句。 */
export function RemoveDialog({ name, busy, onClose, onConfirm, children }: {
  /** 空字符串表示不显示 */
  name: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <Modal
      open={name !== ""}
      onClose={onClose}
      title={t("models.removeTitle", { name })}
      hideCloseButton
      disableClose={busy}
      size="sm"
      footer={(
        <>
          <Button disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="danger" disabled={busy} onClick={onConfirm}><Trash2 size={14} />{t("common.delete")}</Button>
        </>
      )}
    >
      <p className="text-sm text-text-secondary">{children}</p>
    </Modal>
  );
}
