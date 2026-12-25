import type { ButtonHTMLAttributes } from "react";

const VARIANTS = {
  primary: "bg-ink text-white hover:bg-ink/85",
  secondary: "border border-line bg-surface text-ink shadow-card hover:bg-canvas",
  quiet: "text-muted hover:bg-ink/5 hover:text-ink",
  danger: "bg-danger text-white hover:bg-danger/90",
};

export type ButtonVariant = keyof typeof VARIANTS;

/** Also used on links that look like buttons. `compact` suits icons. */
export const buttonClass = (variant: ButtonVariant = "secondary", compact = false) =>
  `inline-flex min-h-10 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] ${compact ? "min-w-10 px-2.5 sm:min-w-8" : "px-3"} text-body font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-8 ${VARIANTS[variant]}`;

export function Button({ variant, compact, className = "", type = "button", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; compact?: boolean }) {
  return <button type={type} className={`${buttonClass(variant, compact)} ${className}`} {...props} />;
}
