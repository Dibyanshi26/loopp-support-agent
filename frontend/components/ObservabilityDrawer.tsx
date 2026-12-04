import type { TraceSummary } from "@/lib/trace";

function fmtCost(n: number): string {
  return n < 0.01 ? `$${n.toFixed(5)}` : `$${n.toFixed(4)}`;
}

function fmtMs(n: number): string {
  return n < 1000 ? `${Math.round(n)}ms` : `${(n / 1000).toFixed(2)}s`;
}

// A plain trace table — no collapsible toggle of its own, since it only
// ever renders inside the Activity drawer's Trace tab, and that drawer is
// itself the collapsible layer (see ActivityDrawer.tsx).
export default function ObservabilityDrawer({ trace }: { trace: TraceSummary }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-4 text-sm">
        <div>
          <p className="text-faint text-xs">Latency</p>
          <p className="text-ink">{fmtMs(trace.total_latency_ms)}</p>
        </div>
        <div>
          <p className="text-faint text-xs">Tokens</p>
          <p className="text-ink">{trace.total_tokens_in + trace.total_tokens_out}</p>
        </div>
        <div>
          <p className="text-faint text-xs">Est. cost</p>
          <p className="text-ink">{fmtCost(trace.total_cost)}</p>
        </div>
      </div>

      <div className="rounded-lg border border-line overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-faint">
            <tr>
              <th className="px-2.5 py-1.5 font-medium">Span</th>
              <th className="px-2.5 py-1.5 font-medium">Model</th>
              <th className="px-2.5 py-1.5 font-medium text-right">In</th>
              <th className="px-2.5 py-1.5 font-medium text-right">Out</th>
              <th className="px-2.5 py-1.5 font-medium text-right">Cost</th>
              <th className="px-2.5 py-1.5 font-medium text-right">Time</th>
            </tr>
          </thead>
          <tbody>
            {trace.spans.map((s, i) => (
              <tr key={i} className="border-t border-line">
                <td className="px-2.5 py-1.5 text-ink">
                  {s.name}
                  {s.action ? ` (${s.action})` : ""}
                </td>
                <td className="px-2.5 py-1.5 text-faint">{s.model ?? "—"}</td>
                <td className="px-2.5 py-1.5 text-right text-faint">{s.tokens_in ?? "—"}</td>
                <td className="px-2.5 py-1.5 text-right text-faint">{s.tokens_out ?? "—"}</td>
                <td className="px-2.5 py-1.5 text-right text-faint">{s.cost ? fmtCost(s.cost) : "—"}</td>
                <td className="px-2.5 py-1.5 text-right text-faint">{fmtMs(s.duration_ms)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
