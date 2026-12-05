"use client";

import { useEffect, useRef, useState } from "react";
import { streamChat } from "@/lib/sseClient";
import StepStatus, { type Step, toolLabel } from "@/components/StepStatus";
import NavRail from "@/components/NavRail";
import ActivityDrawer from "@/components/ActivityDrawer";
import VoicePanel, { type VoiceState, type VoicePanelHandle } from "@/components/VoicePanel";
import type { TraceSummary } from "@/lib/trace";

type Channel = "chat" | "voice";

interface ConversationMessage {
  id: string;
  role: "user" | "assistant";
  channel: Channel;
  content: string;
  citations?: string[];
  escalated?: boolean;
}

function newId() {
  return Math.random().toString(36).slice(2);
}

function Avatar({ role }: { role: "user" | "assistant" }) {
  return (
    <div className="h-7 w-7 rounded-full border border-line bg-panel-hover flex items-center justify-center shrink-0">
      {role === "user" ? (
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-faint" fill="none" aria-hidden="true">
          <circle cx="12" cy="8" r="3.2" stroke="currentColor" strokeWidth="1.5" />
          <path d="M5.5 19a6.5 6.5 0 0 1 13 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-faint" fill="none" aria-hidden="true">
          <path
            d="M7 17a4 4 0 0 1-1-7.874 5 5 0 0 1 9.584-2.064A4.5 4.5 0 0 1 17 17H7Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </div>
  );
}

function MicGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="h-3 w-3 text-faint" fill="none" aria-hidden="true">
      <path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Z" stroke="currentColor" strokeWidth="1.6" />
      <path d="M7 11v1a5 5 0 0 0 10 0v-1M12 17v2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export default function AppShell() {
  const [mode, setMode] = useState<Channel>("chat");
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [input, setInput] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [trace, setTrace] = useState<TraceSummary | null>(null);
  const [streamingText, setStreamingText] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceState>("idle");
  const [interimVoiceText, setInterimVoiceText] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const conversationEndRef = useRef<HTMLDivElement | null>(null);
  const voicePanelRef = useRef<VoicePanelHandle | null>(null);

  // Generated client-side after mount (not in a ref initializer, not in
  // useState's initializer) — Next.js's Cache Components prerendering flags
  // Math.random() evaluated during render as non-deterministic, since it'd
  // get baked into the prerendered output. Same session_id is shared with
  // VoicePanel below, so identity/tier/history carry over between transports.
  const [sessionId, setSessionId] = useState("");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional one-time client-only ID generation
    setSessionId(newId());
  }, []);

  useEffect(() => {
    conversationEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, streamingText, interimVoiceText, steps]);

  // The composer is shared by both modes. If a voice session is actually
  // active, typed input goes through that session's own WebSocket instead
  // of the separate text-chat pipeline below, so the reply comes back
  // spoken via TTS like any other voice turn — found via live testing that
  // it was silently going through the text-only path instead, even while
  // on the voice tab with a live session running.
  function submit() {
    const text = input.trim();
    if (!text || isStreaming) return;
    if (mode === "voice" && voicePanelRef.current?.sendTypedText(text)) {
      setInput("");
      return;
    }
    sendChat();
  }

  async function sendChat() {
    const text = input.trim();
    if (!text || isStreaming) return;

    setMessages((prev) => [...prev, { id: newId(), role: "user", channel: "chat", content: text }]);
    setInput("");
    setSteps([]);
    setStreamingText("");
    setIsStreaming(true);

    let assistantText = "";
    const citations: string[] = [];
    let escalated = false;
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
              setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, status: "done" } : s)));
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
            setTrace(event.data as unknown as TraceSummary);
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
      { id: newId(), role: "assistant", channel: "chat", content: assistantText, citations, escalated },
    ]);
    setStreamingText("");
    setIsStreaming(false);
  }

  // Starts a genuinely fresh, unverified session without a page reload —
  // added because testing different mock customers (Alice, then Bruno,
  // then Bruno again over voice) otherwise required reloading the browser
  // each time, since identity is tied to session_id for the lifetime of the
  // page. Ends any live voice connection first so it doesn't keep running
  // against the old (now-abandoned) session_id.
  function startNewSession() {
    voicePanelRef.current?.reset();
    setSessionId(newId());
    setMode("chat");
    setMessages([]);
    setSteps([]);
    setTrace(null);
    setStreamingText("");
    setInterimVoiceText("");
    setInput("");
    setIsStreaming(false);
  }

  function handleVoiceUserFinal(text: string) {
    setMessages((prev) => [...prev, { id: newId(), role: "user", channel: "voice", content: text }]);
    setSteps([]); // a new turn is starting
  }

  function handleVoiceAgentText(text: string) {
    setMessages((prev) => [...prev, { id: newId(), role: "assistant", channel: "voice", content: text }]);
  }

  function handleVoiceFiller(text: string | null) {
    // Voice's tool progress arrives as flat narration text, not a paired
    // tool_call/tool_result like chat gets — there's no event marking a
    // specific tool as finished. This is a truthful inference, not fake
    // data: by the time the NEXT narration (or the final agent_text) fires,
    // the previous tool call has genuinely already completed, since the
    // agent's tool calls run one at a time.
    setSteps((prev) => {
      const closedOut = prev.map((s) => (s.status === "running" ? { ...s, status: "done" as const } : s));
      if (text === null) return closedOut;
      return [...closedOut, { id: newId(), label: text, status: "running" }];
    });
  }

  function handleVoiceTrace(summary: TraceSummary) {
    setTrace(summary);
  }

  const showInlineSteps = (isStreaming || voiceState === "thinking") && steps.length > 0;

  return (
    <div className="h-dvh flex bg-canvas">
      <NavRail />

      <div className="flex-1 min-w-0 flex flex-col h-full">
        <header className="shrink-0 border-b border-line px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3">
          <h1 className="font-semibold text-ink text-lg">Nimbus Support</h1>

          <div className="flex items-center gap-2.5">
            <div className="flex rounded-full border border-line p-0.5" role="tablist" aria-label="Conversation mode">
              {(["chat", "voice"] as const).map((m) => (
                <button
                  key={m}
                  role="tab"
                  aria-selected={mode === m}
                  onClick={() => setMode(m)}
                  className={
                    "text-xs px-3.5 py-1.5 rounded-full font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60 " +
                    (mode === m ? "bg-ink text-black" : "text-faint hover:text-ink")
                  }
                >
                  {m === "chat" ? "Chat" : "Voice"}
                </button>
              ))}
            </div>

            <button
              onClick={startNewSession}
              className="text-xs px-3.5 py-2 rounded-full border border-line text-faint hover:text-ink hover:border-ink/40 transition-colors flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60"
            >
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" aria-hidden="true">
                <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
              New chat
            </button>

            <button
              onClick={() => setDrawerOpen((o) => !o)}
              aria-pressed={drawerOpen}
              className="text-xs px-3.5 py-2 rounded-full border border-line text-faint hover:text-ink hover:border-ink/40 transition-colors flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60"
            >
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" aria-hidden="true">
                <path d="M3 12h4l2 6 4-14 2 8h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Activity
            </button>
          </div>
        </header>

        <div className="flex-1 min-h-0 flex flex-col items-center overflow-hidden">
          <div className="w-full max-w-3xl flex-1 min-h-0 flex flex-col px-4 sm:px-6">
            {mode === "voice" && sessionId && (
              <div className="pt-4 shrink-0">
                <VoicePanel
                  ref={voicePanelRef}
                  sessionId={sessionId}
                  onUserFinal={handleVoiceUserFinal}
                  onInterimChange={setInterimVoiceText}
                  onAgentText={handleVoiceAgentText}
                  onFillerChange={handleVoiceFiller}
                  onVoiceStateChange={setVoiceState}
                  onTrace={handleVoiceTrace}
                />
              </div>
            )}

            <div className="flex-1 min-h-0 overflow-y-auto py-5 flex flex-col gap-5">
              <h2 className="text-sm font-medium text-faint shrink-0">Conversation</h2>

              {messages.length === 0 && !interimVoiceText && (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-1.5 text-faint px-6">
                  <p className="text-sm font-medium text-ink">Ask about billing, plans, or your account</p>
                  <p className="text-xs">Try: &ldquo;What&rsquo;s your refund policy for Pro plans?&rdquo;</p>
                </div>
              )}

              {messages.map((m) => (
                <div key={m.id} className="flex items-start gap-3">
                  <Avatar role={m.role} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-xs text-faint mb-1">
                      <span>{m.role === "user" ? "You" : "Nimbus"}</span>
                      {m.channel === "voice" && <MicGlyph />}
                    </div>
                    <p className="text-sm text-ink leading-relaxed whitespace-pre-wrap">{m.content}</p>

                    {m.escalated && (
                      <div className="mt-2 text-xs px-3 py-1.5 rounded-lg border border-line text-faint flex items-center gap-1.5 w-fit">
                        <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" aria-hidden="true">
                          <path d="M5 21V4m0 0h11l-2 4 2 4H5" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                        </svg>
                        Escalated to a human agent
                      </div>
                    )}

                    {m.citations && m.citations.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {m.citations.map((c, j) => (
                          <span
                            key={j}
                            className="text-xs px-2.5 py-1 rounded-lg border border-line text-faint flex items-center gap-1.5"
                          >
                            <svg viewBox="0 0 24 24" className="h-3 w-3 shrink-0" fill="none" aria-hidden="true">
                              <path
                                d="M7 3h7l4 4v14H7V3Z M14 3v4h4"
                                stroke="currentColor"
                                strokeWidth="1.4"
                                strokeLinejoin="round"
                              />
                            </svg>
                            {c}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {interimVoiceText && (
                <div className="flex items-start gap-3">
                  <Avatar role="user" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-xs text-faint mb-1">
                      <span>You</span>
                      <MicGlyph />
                    </div>
                    <p className="text-sm text-faint leading-relaxed">{interimVoiceText}</p>
                  </div>
                </div>
              )}

              {showInlineSteps && (
                <div className="flex items-start gap-3">
                  <div className="h-7 w-7 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    {/* Only the current step, not the whole history — reads
                        like standard chatbot "typing: doing X" status that
                        replaces itself, rather than an accumulating
                        checklist. The full history still lives in the
                        Activity drawer's Steps tab (see `steps` passed to
                        ActivityDrawer below), which is where reviewing the
                        whole sequence after the fact is actually useful. */}
                    <StepStatus steps={steps.slice(-1)} />
                  </div>
                </div>
              )}

              {isStreaming && streamingText && (
                <div className="flex items-start gap-3">
                  <Avatar role="assistant" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs text-faint mb-1">Nimbus</div>
                    <p className="text-sm text-ink leading-relaxed whitespace-pre-wrap">{streamingText}</p>
                  </div>
                </div>
              )}

              <div ref={conversationEndRef} />
            </div>

            <form
              className="shrink-0 border-t border-line py-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <input
                className="flex-1 rounded-full border border-line bg-panel px-4 py-2.5 text-sm outline-none focus:border-ink/50 transition-colors placeholder:text-faint text-ink"
                placeholder="Message Nimbus Support…"
                value={input}
                onChange={(e) => setInput(e.target.value)}
              />
              <button
                type="submit"
                disabled={isStreaming}
                className="rounded-full bg-ink hover:bg-white text-black px-5 py-2.5 text-sm font-medium disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60"
              >
                Send
              </button>
            </form>
          </div>
        </div>
      </div>

      <ActivityDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} steps={steps} trace={trace} />
    </div>
  );
}
