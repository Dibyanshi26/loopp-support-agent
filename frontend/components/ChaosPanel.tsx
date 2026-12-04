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
    <div className="px-4 py-2 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap gap-2">
      {FLAGS.map((f) => (
        <button
          key={f.key}
          onClick={() => trigger(f.key)}
          className={
            "text-xs px-2.5 py-1 rounded-full border transition-colors " +
            (armed[f.key]
              ? "bg-amber-100 border-amber-300 text-amber-800 dark:bg-amber-900/40 dark:border-amber-700 dark:text-amber-300"
              : "border-neutral-300 dark:border-neutral-700 text-neutral-500 hover:border-neutral-400")
          }
        >
          {armed[f.key] ? `${f.label} — armed` : f.label}
        </button>
      ))}
    </div>
  );
}
