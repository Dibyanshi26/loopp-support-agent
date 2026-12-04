"use client";

import { useEffect, useState } from "react";
import { streamChat } from "@/lib/sseClient";
import StepStatus, { type Step, toolLabel } from "@/components/StepStatus";
import ObservabilityDrawer from "@/components/ObservabilityDrawer";
import ChaosPanel from "@/components/ChaosPanel";
import VoicePanel from "@/components/VoicePanel";
import type { TraceSummary } from "@/lib/trace";

interface Message {
  role: "user" | "assistant";
  content: string;
  citations?: string[];
  escalated?: boolean;
  trace?: TraceSummary;
}

function newId() {
  return Math.random().toString(36).slice(2);
}

export default function Chat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [streamingText, setStreamingText] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  // Generated client-side after mount (not in a ref initializer, not in
  // useState's initializer) — Next.js's Cache Components prerendering flags
  // Math.random() evaluated during render as non-deterministic, since it'd
  // get baked into the prerendered output. Same session_id is shared with
  // VoicePanel below, so identity/tier/history carry over between transports.
  const [sessionId, setSessionId] = useState("");
  const [voiceOpen, setVoiceOpen] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional one-time client-only ID generation
    setSessionId(newId());
  }, []);

  async function send() {
    const text = input.trim();
    if (!text || isStreaming) return;

    setMessages((prev) => [...prev, { role: "user", content: text }]);
    setInput("");
    setSteps([]);
    setStreamingText("");
    setIsStreaming(true);

    let assistantText = "";
    const citations: string[] = [];
    let escalated = false;
    let trace: TraceSummary | undefined;
    const stepByTool: Record<string, string> = {};

    try {
      for await (const event of streamChat(sessionId, text)) {
        switch (event.type) {
          case "tool_call": {
            const name = event.data.name as string;
            const id = newId();
            stepByTool[name] = id;
            setSteps((prev) => [...prev, { id, label: toolLabel(name), status: "running" }]);
            break;
          }
          case "tool_result": {
            const name = event.data.name as string;
            const id = stepByTool[name];
            if (id) {
              setSteps((prev) =>
                prev.map((s) => (s.id === id ? { ...s, status: "done" } : s)),
              );
            }
            break;
          }
          case "token": {
            assistantText += event.data.text as string;
            setStreamingText(assistantText);
            break;
          }
          case "citation": {
            citations.push(event.data.source as string);
            break;
          }
          case "escalation": {
            escalated = true;
            break;
          }
          case "trace_span": {
            trace = event.data as unknown as TraceSummary;
            break;
          }
          default:
            break;
        }
      }
    } catch {
      assistantText = assistantText || "Sorry, something went wrong reaching the agent.";
    }

    setMessages((prev) => [
      ...prev,
      { role: "assistant", content: assistantText, citations, escalated, trace },
    ]);
    setStreamingText("");
    setIsStreaming(false);
  }

  return (
    <div className="flex flex-col h-screen max-w-2xl mx-auto bg-white dark:bg-neutral-950">
      <header className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
        <h1 className="font-semibold text-neutral-900 dark:text-neutral-100">Nimbus Cloud Support</h1>
        <button
          onClick={() => setVoiceOpen((v) => !v)}
          className={
            "text-xs px-3 py-1.5 rounded-full font-medium " +
            (voiceOpen
              ? "bg-blue-600 text-white"
              : "bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300")
          }
        >
          🎙 Voice
        </button>
      </header>

      <ChaosPanel />

      {voiceOpen && sessionId && (
        <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800">
          <VoicePanel sessionId={sessionId} />
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-4 py-4 flex flex-col gap-3">
        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "self-end max-w-[80%]" : "self-start max-w-[80%]"}>
            <div
              className={
                m.role === "user"
                  ? "bg-blue-600 text-white rounded-2xl rounded-br-sm px-4 py-2"
                  : "bg-neutral-100 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 rounded-2xl rounded-bl-sm px-4 py-2"
              }
            >
              <p className="whitespace-pre-wrap text-sm">{m.content}</p>
            </div>
            {m.escalated && (
              <div className="mt-1 text-xs px-3 py-1.5 rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                Escalated to a human agent
              </div>
            )}
            {m.citations && m.citations.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {m.citations.map((c, j) => (
                  <span
                    key={j}
                    className="text-xs px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400"
                  >
                    {c}
                  </span>
                ))}
              </div>
            )}
            {m.trace && <ObservabilityDrawer trace={m.trace} />}
          </div>
        ))}

        {isStreaming && (
          <div className="self-start max-w-[80%]">
            <StepStatus steps={steps} />
            {streamingText && (
              <div className="bg-neutral-100 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 rounded-2xl rounded-bl-sm px-4 py-2">
                <p className="whitespace-pre-wrap text-sm">{streamingText}</p>
              </div>
            )}
          </div>
        )}
      </div>

      <form
        className="px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          className="flex-1 rounded-full border border-neutral-300 dark:border-neutral-700 bg-transparent px-4 py-2 text-sm outline-none focus:border-blue-500"
          placeholder="Message Nimbus Cloud support…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button
          type="submit"
          disabled={isStreaming}
          className="rounded-full bg-blue-600 text-white px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </div>
  );
}
