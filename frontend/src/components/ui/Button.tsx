import React from "react";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "voice";
  size?: "sm" | "md" | "lg" | "touch";
  isListening?: boolean;
  children: React.ReactNode;
}

export const Button: React.FC<ButtonProps> = ({
  variant = "primary",
  size = "touch",
  isListening = false,
  className = "",
  disabled,
  children,
  ...props
}) => {
  const baseStyles =
    "inline-flex items-center justify-center font-semibold rounded-xl transition-colors duration-fast select-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed touch-press";

  const sizeStyles = {
    sm: "px-3.5 py-2 text-sm min-h-[42px]",
    md: "px-4 py-2.5 text-sm sm:text-base min-h-[48px]",
    lg: "px-6 py-3 text-base min-h-[56px]",
    touch: "px-6 py-3.5 text-base sm:text-lg min-h-[56px] w-full",
  }[size];

  const variantStyles = {
    primary:
      "bg-primary hover:bg-primary-hover active:bg-official text-white shadow-card focus:ring-primary",
    secondary:
      "bg-white dark:bg-surface-low-dark hover:bg-surface-low text-ink dark:text-ink-dark border border-divider dark:border-divider-dark shadow-touch focus:ring-primary",
    ghost:
      "bg-transparent hover:bg-surface-low dark:hover:bg-white/5 text-ink dark:text-ink-dark focus:ring-primary",
    voice: isListening
      ? "bg-risk text-white animate-pulse focus:ring-risk"
      : "bg-primary-tint dark:bg-primary/20 text-official dark:text-primary-dark border border-primary/25 hover:bg-primary/15 focus:ring-primary",
  }[variant];

  return (
    <button
      className={`${baseStyles} ${sizeStyles} ${variantStyles} ${className}`}
      disabled={disabled}
      {...props}
    >
      {children}
    </button>
  );
};

