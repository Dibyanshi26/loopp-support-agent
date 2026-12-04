"use client";

import { useState } from "react";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

const FLAGS = [
  { key: "llm_timeout", label: "Simulate LLM timeout" },
  { key: "llm_rate_limit", label: "Simulate rate limit (429)" },
  { key: "tool_failure", label: "Simulate tool failure" },
] as const;

// Rendered inside the Activity drawer's collapsed "Demo controls" section —
// no outer border/label of its own; the drawer provides that framing.
export default function ChaosPanel() {
  const [armed, setArmed] = useState<Record<string, boolean>>({});

  async function trigger(flag: string) {
    await fetch(`${API_URL}/chaos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flag, value: true }),
    });
    setArmed((prev) => ({ ...prev, [flag]: true }));
    setTimeout(() => setArmed((prev) => ({ ...prev, [flag]: false })), 4000);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {FLAGS.map((f) => (
        <button
          key={f.key}
          onClick={() => trigger(f.key)}
          aria-pressed={!!armed[f.key]}
          className={
            "text-xs px-2.5 py-1.5 rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60 " +
            (armed[f.key]
              ? "bg-ink border-ink text-black"
              : "border-line text-faint hover:border-ink/40 hover:text-ink")
          }
        >
          {armed[f.key] ? `${f.label} — armed` : f.label}
        </button>
      ))}
    </div>
  );
}
