"use client";

import { useState } from "react";
import StepStatus, { type Step } from "@/components/StepStatus";
import ObservabilityDrawer from "@/components/ObservabilityDrawer";
import ChaosPanel from "@/components/ChaosPanel";
import type { TraceSummary } from "@/lib/trace";

interface ActivityDrawerProps {
  open: boolean;
  onClose: () => void;
  steps: Step[];
  trace: TraceSummary | null;
}

type Tab = "steps" | "trace";

export default function ActivityDrawer({ open, onClose, steps, trace }: ActivityDrawerProps) {
  const [tab, setTab] = useState<Tab>("steps");
  const [demoOpen, setDemoOpen] = useState(false);

  if (!open) return null;

  return (
    <>
      {/* Overlay backdrop only on narrow screens, where the drawer is a
          bottom sheet rather than a docked side panel. */}
      <div className="sm:hidden fixed inset-0 bg-black/60 z-40" onClick={onClose} aria-hidden="true" />

      <aside
        className={
          "fixed z-50 bg-panel border-line flex flex-col " +
          "inset-x-0 bottom-0 max-h-[80vh] rounded-t-2xl border-t " +
          "sm:inset-y-0 sm:right-0 sm:left-auto sm:bottom-auto sm:max-h-none sm:h-full sm:w-80 sm:rounded-none sm:border-t-0 sm:border-l"
        }
        role="dialog"
        aria-label="Agent activity"
      >
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-line shrink-0">
          <h2 className="text-sm font-semibold text-ink">Agent activity</h2>
          <button
            onClick={onClose}
            aria-label="Close agent activity"
            className="text-faint hover:text-ink transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60 rounded"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="flex gap-1 px-4 pt-3 shrink-0">
          {(["steps", "trace"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={
                "text-xs px-3 py-1.5 rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60 " +
                (tab === t
                  ? "bg-ink text-black border-ink"
                  : "border-line text-faint hover:text-ink hover:border-ink/40")
              }
            >
              {t === "steps" ? "Steps" : "Trace"}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4">
          {tab === "steps" &&
            (steps.length > 0 ? (
              <StepStatus steps={steps} />
            ) : (
              <p className="text-sm text-faint">No turn has run yet in this session.</p>
            ))}
          {tab === "trace" &&
            (trace ? <ObservabilityDrawer trace={trace} /> : <p className="text-sm text-faint">No trace yet.</p>)}
        </div>

        <div className="border-t border-line shrink-0">
          <button
            onClick={() => setDemoOpen((o) => !o)}
            className="w-full flex items-center justify-between px-4 py-3 text-xs font-medium uppercase tracking-wide text-faint hover:text-ink transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60"
            aria-expanded={demoOpen}
          >
            Demo controls
            <span className={"transition-transform " + (demoOpen ? "rotate-180" : "")} aria-hidden="true">
              ▾
            </span>
          </button>
          {demoOpen && (
            <div className="px-4 pb-4">
              <ChaosPanel />
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
