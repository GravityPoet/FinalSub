import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { Input, type InputProps } from "./Input";

const MASK = "••••••••";

interface SecretInputProps extends Omit<InputProps, "value" | "onChange" | "type"> {
  /** 这次亲手输入的内容；已经存下的密钥从不取回 */
  value: string;
  stored: boolean;
  onChange: (value: string) => void;
}

/** 密钥框：存过的只显示掩码，点进去重新填就是替换，什么都不填则保持原样。 */
export function SecretInput({ value, stored, onChange, className = "", placeholder, onFocus, onBlur, ...props }: SecretInputProps) {
  const { t } = useI18n();
  const [focused, setFocused] = useState(false);
  const [visible, setVisible] = useState(false);
  const label = t(visible ? "translation.hideKey" : "translation.showKey");
  return (
    <div className="relative">
      <Input
        {...props}
        type={visible && value ? "text" : "password"}
        autoComplete="off"
        spellCheck={false}
        value={value || (stored && !focused ? MASK : "")}
        placeholder={placeholder ?? t("translation.keyPlaceholder")}
        className={`pr-9 ${className}`}
        onFocus={(event) => { setFocused(true); onFocus?.(event); }}
        onBlur={(event) => { setFocused(false); onBlur?.(event); }}
        onChange={(event) => onChange(event.target.value)}
      />
      <button
        type="button"
        className="toolbar-icon-btn absolute right-1 top-1 h-6 min-w-6"
        disabled={!value}
        onClick={() => setVisible(!visible)}
        aria-label={label}
        title={label}
      >
        {visible && value ? <EyeOff size={14} /> : <Eye size={14} />}
      </button>
    </div>
  );
}
