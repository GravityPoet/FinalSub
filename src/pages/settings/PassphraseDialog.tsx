import { useEffect, useState } from "react";
import { Button } from "../../components/ui/Button";
import { Field } from "../../components/ui/Field";
import { Modal } from "../../components/ui/Modal";
import { SecretInput } from "../../components/ui/SecretInput";
import { useI18n } from "../../lib/i18n";

const MIN_LENGTH = 8;

/** 导出时定一个口令，导入时输回同一个。onSubmit 返回出错原因，空字符串表示没出错。 */
export function PassphraseDialog({ open, importing, onClose, onSubmit }: {
  open: boolean;
  importing: boolean;
  onClose: () => void;
  onSubmit: (passphrase: string) => Promise<string>;
}) {
  const { t } = useI18n();
  const [passphrase, setPassphrase] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) return;
    setPassphrase("");
    setProblem("");
  }, [open]);

  const ready = [...passphrase].length >= MIN_LENGTH && !busy;
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setProblem(await onSubmit(passphrase));
    setBusy(false);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t(importing ? "settings.unlockTitle" : "settings.lockTitle")}
      titleId="settings-crypto-title"
      hideCloseButton
      disableClose={busy}
      size="sm"
      footer={(
        <>
          <Button disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={!ready} onClick={() => void submit()}>{t(importing ? "settings.unlockAction" : "settings.exportAction")}</Button>
        </>
      )}
    >
      <Field label={t("settings.passphrase")} htmlFor="config-passphrase" hint={t(importing ? "settings.unlockHint" : "settings.lockHint")}>
        <SecretInput
          id="config-passphrase"
          autoFocus
          placeholder=""
          stored={false}
          value={passphrase}
          onChange={(value) => { setPassphrase(value); setProblem(""); }}
          onKeyDown={(event) => { if (event.key === "Enter") void submit(); }}
        />
        {problem && <p className="field-error" role="alert">{problem}</p>}
      </Field>
    </Modal>
  );
}
