import { forwardRef } from "react";

const CONTROL =
  "surface-control w-full rounded-[var(--radius-md)] text-[13.5px] text-text-primary placeholder:text-text-tertiary disabled:opacity-45";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

export const Input = forwardRef<HTMLInputElement, InputProps>(({ className = "", ...props }, ref) => (
  <input ref={ref} className={`${CONTROL} h-8 px-2.5 ${className}`} {...props} />
));
Input.displayName = "Input";

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(({ className = "", children, ...props }, ref) => (
  <select ref={ref} className={`${CONTROL} h-8 pl-2.5 ${className}`} {...props}>
    {children}
  </select>
));
Select.displayName = "Select";

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(({ className = "", ...props }, ref) => (
  <textarea ref={ref} className={`${CONTROL} px-2.5 py-2 leading-5 ${className}`} {...props} />
));
Textarea.displayName = "Textarea";
