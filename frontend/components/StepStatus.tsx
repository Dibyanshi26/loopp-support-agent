export interface Step {
  id: string;
  label: string;
  status: "running" | "done" | "error";
}

const TOOL_LABELS: Record<string, string> = {
  verify_identity: "Verifying identity",
  get_subscription: "Checking subscription",
  fetch_tier_docs: "Searching policies",
  execute_action: "Executing action",
  escalate_to_human: "Escalating to a human",
};

export function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name;
}

export default function StepStatus({ steps }: { steps: Step[] }) {
  if (steps.length === 0) return null;

  return (
    <div className="flex flex-col gap-1.5 mb-2">
      {steps.map((step) => (
        <div
          key={step.id}
          className="flex items-center gap-2 text-sm text-neutral-500 dark:text-neutral-400"
        >
          {step.status === "running" && (
            <span className="inline-block w-3 h-3 rounded-full border-2 border-neutral-300 border-t-blue-500 animate-spin" />
          )}
          {step.status === "done" && <span className="text-green-600">✓</span>}
          {step.status === "error" && <span className="text-red-500">✕</span>}
          <span>{step.label}…</span>
        </div>
      ))}
    </div>
  );
}
