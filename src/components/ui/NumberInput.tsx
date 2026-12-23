import { useEffect, useState } from "react";
import { Input, type InputProps } from "./Input";

interface NumberInputProps extends Omit<InputProps, "value" | "onChange" | "min" | "max" | "type"> {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}

/** 数字框：打字时不打断（可以先清空再输），离开时才收进范围内。 */
export function NumberInput({ value, min, max, onChange, onBlur, className = "", ...props }: NumberInputProps) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((current) => (Number(current) === value && current.trim() ? current : String(value)));
  }, [value]);
  return (
    <Input
      type="number"
      min={min}
      max={max}
      value={text}
      className={`tabular-nums ${className}`}
      onChange={(event) => {
        setText(event.target.value);
        const next = Number(event.target.value);
        if (event.target.value.trim() && next >= min && next <= max) onChange(next);
      }}
      onBlur={(event) => {
        const typed = Number(text);
        const next = text.trim() && Number.isFinite(typed) ? Math.min(max, Math.max(min, typed)) : value;
        setText(String(next));
        if (next !== value) onChange(next);
        onBlur?.(event);
      }}
      {...props}
    />
  );
}
