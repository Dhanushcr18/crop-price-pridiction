"use client";

import React from "react";

/**
 * Smooth GPU-accelerated page transition applied on route changes.
 * Automatically disabled when user prefers reduced motion (globals.css).
 */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="page-transition flex-1 flex flex-col">{children}</div>;
}
