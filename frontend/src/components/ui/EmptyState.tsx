import React from "react";

export interface EmptyStateProps {
  icon?: string;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}

/**
 * Consistent empty state component with clear icon, guidance copy, and optional recovery action.
 */
export const EmptyState: React.FC<EmptyStateProps> = ({
  icon = "search_off",
  title,
  description,
  actionLabel,
  onAction,
  className = "",
}) => {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center py-10 px-6 rounded-2xl border border-dashed border-divider dark:border-divider-dark bg-surface-low/50 dark:bg-surface-low-dark/40 space-y-3 ${className}`}
      role="status"
      aria-live="polite"
    >
      <div className="w-12 h-12 rounded-2xl bg-surface-high/80 dark:bg-surface-high-dark flex items-center justify-center text-ink-muted dark:text-ink-muted-dark">
        <span className="material-symbols-outlined text-[26px]" aria-hidden="true">
          {icon}
        </span>
      </div>
      <div className="space-y-1 max-w-sm">
        <p className="text-sm font-extrabold text-ink dark:text-ink-dark">{title}</p>
        {description && (
          <p className="text-xs text-ink-muted dark:text-ink-muted-dark leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="px-4 py-2 rounded-xl bg-primary text-white text-xs font-extrabold shadow-sm hover:opacity-95 transition-opacity touch-press"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
};
