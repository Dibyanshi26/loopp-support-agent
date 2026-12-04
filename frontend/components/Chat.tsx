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
    <div className="min-h-screen flex flex-col items-center px-3 py-6 sm:py-10">
      <div className="w-full max-w-2xl flex flex-col gap-3">
        <header className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-sm font-bold shadow-lg shadow-blue-950/50">
              N
            </div>
            <div>
              <h1 className="font-semibold text-neutral-100 leading-tight">Nimbus Cloud Support</h1>
              <p className="text-xs text-neutral-500 flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Online
              </p>
            </div>
          </div>
          <button
            onClick={() => setVoiceOpen((v) => !v)}
            className={
              "text-xs px-3.5 py-2 rounded-full font-medium transition-colors flex items-center gap-1.5 " +
              (voiceOpen
                ? "bg-blue-600 text-white shadow-lg shadow-blue-950/40"
                : "bg-neutral-900 border border-neutral-800 text-neutral-300 hover:border-neutral-700")
            }
          >
            🎙 Voice
          </button>
        </header>

        <ChaosPanel />

        {voiceOpen && sessionId && <VoicePanel sessionId={sessionId} />}

        <div className="rounded-2xl border border-neutral-800 bg-neutral-900/60 shadow-2xl shadow-black/20 flex flex-col overflow-hidden">
          <div className="h-[55vh] min-h-80 overflow-y-auto px-4 py-4 flex flex-col gap-3">
            {messages.length === 0 && (
              <div className="flex-1 flex flex-col items-center justify-center text-center gap-1.5 text-neutral-600 px-6">
                <p className="text-sm font-medium text-neutral-400">
                  Ask about billing, plans, or your account
                </p>
                <p className="text-xs">Try: “What’s your refund policy for Pro plans?”</p>
              </div>
            )}

            {messages.map((m, i) => (
              <div key={i} className={m.role === "user" ? "self-end max-w-[85%]" : "self-start max-w-[85%]"}>
                <div
                  className={
                    m.role === "user"
                      ? "bg-blue-600 text-white rounded-2xl rounded-br-md px-4 py-2.5 shadow-md shadow-blue-950/30"
                      : "bg-neutral-800/80 text-neutral-100 rounded-2xl rounded-bl-md px-4 py-2.5 border border-neutral-700/50"
                  }
                >
                  <p className="whitespace-pre-wrap text-sm leading-relaxed">{m.content}</p>
                </div>
                {m.escalated && (
                  <div className="mt-1.5 text-xs px-3 py-1.5 rounded-lg bg-amber-900/30 text-amber-300 border border-amber-800/40 flex items-center gap-1.5">
                    <span>⚑</span> Escalated to a human agent
                  </div>
                )}
                {m.citations && m.citations.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {m.citations.map((c, j) => (
                      <span
                        key={j}
                        className="text-xs px-2 py-0.5 rounded-full bg-neutral-800 text-neutral-400 border border-neutral-700/50"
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
              <div className="self-start max-w-[85%]">
                <StepStatus steps={steps} />
                {streamingText && (
                  <div className="bg-neutral-800/80 text-neutral-100 rounded-2xl rounded-bl-md px-4 py-2.5 border border-neutral-700/50">
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">{streamingText}</p>
                  </div>
                )}
              </div>
            )}
          </div>

          <form
            className="px-3 py-3 border-t border-neutral-800 flex gap-2 bg-neutral-900/40"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <input
              className="flex-1 rounded-full border border-neutral-700 bg-neutral-950/60 px-4 py-2.5 text-sm outline-none focus:border-blue-500 transition-colors placeholder:text-neutral-600"
              placeholder="Message Nimbus Cloud support…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <button
              type="submit"
              disabled={isStreaming}
              className="rounded-full bg-blue-600 hover:bg-blue-500 text-white px-5 py-2.5 text-sm font-medium disabled:opacity-40 transition-colors"
            >
              Send
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
