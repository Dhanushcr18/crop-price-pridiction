import React from "react";

export interface SkeletonProps {
  className?: string;
}

export const Skeleton: React.FC<SkeletonProps> = ({ className = "" }) => {
  return (
    <div
      className={`animate-pulse bg-surface-high dark:bg-surface-high-dark rounded-xl ${className}`}
      aria-hidden="true"
    />
  );
};

export const CardSkeleton: React.FC<{ className?: string }> = ({ className = "" }) => (
  <div
    className={`p-4 rounded-2xl border border-divider dark:border-divider-dark bg-white dark:bg-surface-dark space-y-3 min-h-[120px] ${className}`}
    aria-hidden="true"
  >
    <div className="flex items-center justify-between gap-3">
      <Skeleton className="h-5 w-1/3" />
      <Skeleton className="h-5 w-16 rounded-full" />
    </div>
    <Skeleton className="h-8 w-1/2" />
    <Skeleton className="h-4 w-3/4" />
  </div>
);

export const PriceCardSkeleton: React.FC = () => (
  <div
    className="p-5 rounded-3xl border border-divider dark:border-divider-dark bg-white dark:bg-surface-dark space-y-4 min-h-[180px]"
    aria-hidden="true"
  >
    <div className="flex items-center justify-between">
      <Skeleton className="h-6 w-40" />
      <Skeleton className="h-6 w-20 rounded-full" />
    </div>
    <Skeleton className="h-12 w-48" />
    <div className="grid grid-cols-3 gap-3 pt-2">
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-12 w-full" />
    </div>
  </div>
);

export const ListSkeleton: React.FC<{ rows?: number }> = ({ rows = 4 }) => (
  <div className="space-y-2.5" aria-hidden="true">
    {Array.from({ length: rows }).map((_, i) => (
      <div
        key={i}
        className="p-3.5 rounded-2xl border border-divider dark:border-divider-dark bg-white dark:bg-surface-dark flex items-center justify-between gap-3 min-h-[68px]"
      >
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <Skeleton className="w-10 h-10 rounded-xl shrink-0" />
          <div className="space-y-1.5 flex-1">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-1/4" />
          </div>
        </div>
        <Skeleton className="h-6 w-16 rounded-full shrink-0" />
      </div>
    ))}
  </div>
);
