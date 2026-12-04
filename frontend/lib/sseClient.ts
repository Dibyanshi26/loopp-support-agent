import type { ChatEvent } from "./events";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

// EventSource only supports GET with no body, so we POST via fetch and parse
// the SSE stream ourselves from the response's ReadableStream.
export async function* streamChat(
  sessionId: string,
  message: string,
): AsyncGenerator<ChatEvent> {
  const response = await fetch(`${API_URL}/chat/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session_id: sessionId, message }),
  });

  if (!response.ok || !response.body) {
    throw new Error(`Chat stream failed: ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";

    for (const part of parts) {
      const line = part.trim();
      if (!line.startsWith("data:")) continue;
      const jsonStr = line.slice("data:".length).trim();
      if (!jsonStr) continue;
      yield JSON.parse(jsonStr) as ChatEvent;
    }
  }
}
