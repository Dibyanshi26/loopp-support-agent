// Mirrors backend/app/events.py's Event model — keep these in sync.
export type EventType =
  | "session"
  | "step_start"
  | "step_end"
  | "tool_call"
  | "tool_result"
  | "token"
  | "citation"
  | "escalation"
  | "trace_span"
  | "error"
  | "done";

export interface ChatEvent {
  type: EventType;
  turn_id: string;
  ts: number;
  seq: number;
  data: Record<string, unknown>;
}
