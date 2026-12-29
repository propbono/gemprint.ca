"use client";

import type { ReactNode } from "react";
import { ORDER_SIDEBAR_PANEL_STYLE } from "./sidebar-section-style";

/**
 * Shared wrapper for the custom admin order sidebar panels (Job status, Wave
 * invoice, Emails, Payment attempts). Besides the panel box it applies the
 * shared bottom margin so consecutive sidebar sections are visually separated.
 */
export function OrderSidebarPanel({ children }: { children: ReactNode }) {
  return <div style={ORDER_SIDEBAR_PANEL_STYLE}>{children}</div>;
}
