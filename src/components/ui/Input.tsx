import { forwardRef } from "react";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className = "", ...props }, ref) => {
    return (
      <input
        ref={ref}
        className={`surface-control h-9 w-full rounded-[10px] px-3 py-1.5 text-[13px] text-text-primary placeholder:text-text-tertiary focus:outline-none disabled:opacity-50 ${className}`}
        {...props}
      />
    );
  },
);
Input.displayName = "Input";

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ className = "", children, ...props }, ref) => {
    return (
      <select
        ref={ref}
        className={`surface-control h-9 w-full rounded-[10px] px-3 py-1.5 text-[13px] text-text-primary focus:outline-none disabled:opacity-50 ${className}`}
        {...props}
      >
        {children}
      </select>
    );
  },
);
Select.displayName = "Select";

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className = "", ...props }, ref) => {
    return (
      <textarea
        ref={ref}
        className={`surface-control w-full rounded-[10px] px-3 py-2 text-[13px] text-text-primary placeholder:text-text-tertiary focus:outline-none disabled:opacity-50 ${className}`}
        {...props}
      />
    );
  },
);
Textarea.displayName = "Textarea";
