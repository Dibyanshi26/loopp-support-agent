"use client";

import { useState } from "react";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

const FLAGS = [
  { key: "llm_timeout", label: "Simulate LLM timeout" },
  { key: "llm_rate_limit", label: "Simulate rate limit (429)" },
  { key: "tool_failure", label: "Simulate tool failure" },
] as const;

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
    <div className="rounded-xl border border-neutral-800 bg-neutral-900/40 px-3 py-2.5 flex flex-wrap items-center gap-2">
      <span className="text-[11px] font-medium uppercase tracking-wide text-neutral-500 pr-1">
        Chaos testing
      </span>
      {FLAGS.map((f) => (
        <button
          key={f.key}
          onClick={() => trigger(f.key)}
          className={
            "text-xs px-2.5 py-1 rounded-full border transition-colors " +
            (armed[f.key]
              ? "bg-amber-900/40 border-amber-700 text-amber-300"
              : "border-neutral-700 text-neutral-400 hover:border-neutral-600 hover:text-neutral-300")
          }
        >
          {armed[f.key] ? `${f.label} — armed` : f.label}
        </button>
      ))}
    </div>
  );
}
