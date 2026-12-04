"use client";

import { useState } from "react";
import type { TraceSummary } from "@/lib/trace";

function fmtCost(n: number): string {
  return n < 0.01 ? `$${n.toFixed(5)}` : `$${n.toFixed(4)}`;
}

function fmtMs(n: number): string {
  return n < 1000 ? `${Math.round(n)}ms` : `${(n / 1000).toFixed(2)}s`;
}

export default function ObservabilityDrawer({ trace }: { trace: TraceSummary }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="mt-1.5 text-xs">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 text-neutral-500 hover:text-neutral-300 transition-colors"
      >
        <span className="text-neutral-600">{open ? "▾" : "▸"}</span>
        <span>
          {fmtMs(trace.total_latency_ms)} · {trace.total_tokens_in + trace.total_tokens_out} tokens ·{" "}
          {fmtCost(trace.total_cost)}
        </span>
      </button>

      {open && (
        <div className="mt-1.5 rounded-xl border border-neutral-800 overflow-hidden">
          <table className="w-full text-left">
            <thead className="bg-neutral-900 text-neutral-500">
              <tr>
                <th className="px-2.5 py-1.5 font-medium">Span</th>
                <th className="px-2.5 py-1.5 font-medium">Model</th>
                <th className="px-2.5 py-1.5 font-medium text-right">In</th>
                <th className="px-2.5 py-1.5 font-medium text-right">Out</th>
                <th className="px-2.5 py-1.5 font-medium text-right">Cost</th>
                <th className="px-2.5 py-1.5 font-medium text-right">Time</th>
              </tr>
            </thead>
            <tbody className="bg-neutral-900/40">
              {trace.spans.map((s, i) => (
                <tr key={i} className="border-t border-neutral-800">
                  <td className="px-2.5 py-1.5 text-neutral-300">
                    {s.name}
                    {s.action ? ` (${s.action})` : ""}
                  </td>
                  <td className="px-2.5 py-1.5 text-neutral-500">{s.model ?? "—"}</td>
                  <td className="px-2.5 py-1.5 text-right text-neutral-500">{s.tokens_in ?? "—"}</td>
                  <td className="px-2.5 py-1.5 text-right text-neutral-500">{s.tokens_out ?? "—"}</td>
                  <td className="px-2.5 py-1.5 text-right text-neutral-500">
                    {s.cost ? fmtCost(s.cost) : "—"}
                  </td>
                  <td className="px-2.5 py-1.5 text-right text-neutral-500">{fmtMs(s.duration_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
