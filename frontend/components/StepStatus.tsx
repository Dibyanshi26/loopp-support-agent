export interface Step {
  id: string;
  label: string;
  status: "running" | "done" | "error";
}

const TOOL_LABELS: Record<string, string> = {
  verify_identity: "Verify identity",
  get_subscription: "Check subscription",
  fetch_tier_docs: "Search policies",
  execute_action: "Execute action",
  escalate_to_human: "Escalate to a human",
};

export function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name;
}

// Strictly monochrome — status is conveyed by icon/weight, not color (no
// green check, no red error, no blue spinner).
export default function StepStatus({ steps }: { steps: Step[] }) {
  if (steps.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      {steps.map((step) => (
        <div key={step.id} className="flex items-center gap-2.5 text-sm">
          {step.status === "running" && (
            <span
              className="inline-block w-3.5 h-3.5 rounded-full border-2 border-line border-t-ink motion-reduce:animate-none animate-spin shrink-0"
              aria-hidden="true"
            />
          )}
          {step.status === "done" && (
            <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border border-ink shrink-0" aria-hidden="true">
              <svg viewBox="0 0 12 12" className="w-2 h-2" fill="none">
                <path d="M2 6.2 4.8 9 10 3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          )}
          {step.status === "error" && (
            <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border border-faint shrink-0" aria-hidden="true">
              <svg viewBox="0 0 12 12" className="w-2 h-2" fill="none">
                <path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </span>
          )}
          <span className={step.status === "done" ? "text-ink" : "text-faint"}>{step.label}</span>
        </div>
      ))}
    </div>
  );
}
