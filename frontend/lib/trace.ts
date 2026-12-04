export interface TraceSpan {
  name: string;
  model?: string;
  start: number;
  end: number;
  duration_ms: number;
  tokens_in?: number;
  tokens_out?: number;
  cost?: number;
  action?: string;
}

export interface TraceSummary {
  spans: TraceSpan[];
  total_cost: number;
  total_tokens_in: number;
  total_tokens_out: number;
  total_latency_ms: number;
  span_count: number;
}
