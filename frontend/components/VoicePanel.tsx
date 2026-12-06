"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { TraceSummary } from "@/lib/trace";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const WS_URL = API_URL.replace(/^http/, "ws") + "/voice/ws";

export type VoiceState = "idle" | "listening" | "thinking" | "speaking" | "error";

// A few consecutive loud frames while the agent is speaking means "the user
// is actually talking over it", not a single noise spike or a mic blip.
// Threshold is based on real measured data (headphones, raw signal):
// baseline ~0.003-0.009, real speech peaking 0.017-0.053. Without
// headphones, the agent's own voice leaking into the mic from speakers can
// also cross this threshold briefly — raised the required consecutive
// frames (2 -> 4, roughly 65ms of audio at 60fps) so a short self-leakage
// blip doesn't count, while a deliberate multi-word interrupt phrase
// ("Wait, hold on—") still comfortably sustains long enough to trigger.
// Lowering system output volume during playback-without-headphones
// further widens the margin between self-leakage and a real interruption.
const INTERRUPT_VOLUME_THRESHOLD = 0.02;
const INTERRUPT_FRAMES_REQUIRED = 4;

// Must match app/voice/deepgram_tts.py's SPEAK_WS_URL sample_rate param —
// the main agent response streams as raw PCM16 at this rate (not a
// self-describing container format like mp3, so there's no header to read
// the rate from; both sides just need to agree).
const RESPONSE_SAMPLE_RATE = 24000;

function newId() {
  return Math.random().toString(36).slice(2);
}

// Diagnostic only — logs event types and timings (no turn_id: the WS
// protocol's state/filler/agent_text/audio_chunk messages don't carry one,
// confirmed by reading handler.py). console.log, not .debug, since Chrome
// hides "Verbose" messages by default (bit us once already on the barge-in
// rms log). Used to trace the server-state-vs-browser-playback-state gap
// behind the "old audio keeps playing after interrupt" bug.
function traceLog(event: string, details: Record<string, unknown> = {}) {
  const parts = Object.entries(details).map(([k, v]) => `${k}=${v}`);
  console.log(`[voice-trace] ${event} t=${performance.now().toFixed(0)}ms ${parts.join(" ")}`);
}

interface VoicePanelProps {
  sessionId: string;
  // The conversation list, interim text, tool-progress steps, and trace are
  // all owned by the parent now (AppShell) so chat and voice turns render
  // in one shared thread instead of two separate transcript boxes — this
  // component focuses purely on mic capture, the WS protocol, audio
  // playback, and barge-in; it reports what happened via these callbacks.
  onUserFinal: (text: string) => void;
  onInterimChange: (text: string) => void;
  onAgentText: (text: string) => void;
  onFillerChange: (text: string | null) => void;
  onVoiceStateChange: (state: VoiceState) => void;
  onTrace: (trace: TraceSummary) => void;
}

// Lets the parent (AppShell) forward typed composer input through this
// voice session's own WebSocket, instead of the separate text-chat
// pipeline — found via live testing that typing while voice was active
// silently skipped the TTS reply entirely, since it went through a
// completely different transport. See backend/app/voice/handler.py's
// "text_input" message type, which runs it through the identical
// process_turn() a spoken utterance would.
export interface VoicePanelHandle {
  sendTypedText: (text: string) => boolean; // false if there's no active session to send through
  reset: () => void; // ends any active voice session (safe to call when already idle)
}

const VoicePanel = forwardRef<VoicePanelHandle, VoicePanelProps>(function VoicePanel(
  { sessionId, onUserFinal, onInterimChange, onAgentText, onFillerChange, onVoiceStateChange, onTrace },
  ref,
) {
  const [state, setState] = useState<VoiceState>("idle");
  const [level, setLevel] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  // The FIRST "Start voice" click shares `sessionId` with chat, so identity
  // verified in chat carries over without re-verifying (the explicit Phase 9
  // requirement). But every click AFTER an "End voice" generates a genuinely
  // new session — confirmed via live testing that without this, ending and
  // restarting voice kept remembering the previous customer (their verified
  // identity, their subscription answers) indefinitely, since the backend's
  // session store is keyed purely by session_id with no concept of "this
  // voice connection ended, start fresh."
  const voiceSessionIdRef = useRef<string | null>(null);
  const hasEndedBeforeRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const currentSourceRef = useRef<AudioBufferSourceNode | null>(null);
  // Gapless chunk playback for the streamed response: each PCM chunk is
  // scheduled to start exactly when the previous one ends, rather than
  // waiting for a "please play now" moment per chunk (which would leave
  // gaps). scheduledSourcesRef holds every source still playing/queued so
  // interrupt() can stop all of them, not just the most recent one.
  const nextPlayTimeRef = useRef(0);
  const scheduledSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  // Set when the user interrupts; cleared when the next turn starts
  // ("thinking"). Guards against a race where the server already sent
  // agent_text/audio for the turn being interrupted before our interrupt
  // message reached it — the client should never show/play a response to
  // a question the user has already moved past.
  const suppressResponseRef = useRef(false);
  const stateRef = useRef<VoiceState>("idle");
  const isMutedRef = useRef(false);
  const interruptCounterRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    stateRef.current = state;
    onVoiceStateChange(state);
    // onVoiceStateChange intentionally omitted — it's a stable callback from
    // the parent's render and including it would re-run this on every parent
    // re-render for no reason; state is the only thing that should retrigger it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useImperativeHandle(
    ref,
    () => ({
      sendTypedText: (text: string) => {
        if (wsRef.current?.readyState !== WebSocket.OPEN) return false;
        wsRef.current.send(JSON.stringify({ type: "text_input", text }));
        return true;
      },
      reset: stop,
    }),
    [],
  );

  async function start() {
    setError(null);

    if (hasEndedBeforeRef.current) {
      voiceSessionIdRef.current = newId(); // fresh conversation, not a resume
    } else {
      voiceSessionIdRef.current = sessionId; // first-ever start: share chat's session
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        // All three disabled, diagnostically — rms stayed near-silent
        // (0.000-0.008) across every threshold tried so far, *even with
        // headphones in* (which rules out acoustic leakage as the cause).
        // noiseSuppression and autoGainControl can themselves flatten real
        // speech on some mics, same category of problem as echoCancellation
        // was. Getting the fully raw signal first to see what real speech
        // actually measures as, rather than guessing another threshold
        // against processing we haven't ruled out yet.
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      streamRef.current = stream;

      const audioContext = new AudioContext();
      audioContextRef.current = audioContext;
      // Some browsers create a new AudioContext in a "suspended" state even
      // after a user-gesture click (the button handler calling start() here)
      // — resume() explicitly is the documented fix, and costs nothing if
      // the context was already running.
      await audioContext.resume();
      await audioContext.audioWorklet.addModule("/audio-worklets/pcm-downsampler.js");

      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      analyserRef.current = analyser;
      source.connect(analyser);

      const worklet = new AudioWorkletNode(audioContext, "pcm-downsampler");
      source.connect(worklet);

      const ws = new WebSocket(WS_URL);
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "start", session_id: voiceSessionIdRef.current }));
      };

      worklet.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        // Don't forward mic audio to the server while the agent is
        // "speaking" — without headphones, the mic picks up the agent's own
        // voice from the speakers, which gets transcribed as a new "user"
        // utterance and sent back through the agent, causing an endless
        // self-feedback loop (confirmed directly: this was the cause of the
        // agent appearing to "repeat the answer" and never actually
        // listening to a real interruption). Barge-in detection still works
        // because it's a separate, purely local check on the mic's
        // AnalyserNode (see runLevelLoop below), not dependent on sending
        // audio to the server. User-initiated mute is the same idea, applied
        // manually instead of automatically.
        if (
          ws.readyState === WebSocket.OPEN &&
          stateRef.current !== "speaking" &&
          !isMutedRef.current
        ) {
          ws.send(event.data);
        }
      };

      ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        handleServerMessage(data);
      };

      ws.onerror = () => setError("Voice connection error — check your Deepgram key and try again.");
      ws.onclose = () => setState((s) => (s === "error" ? s : "idle"));

      setState("listening");
      runLevelLoop();
    } catch {
      setError("Couldn't access the microphone. Check browser permissions and try again.");
    }
  }

  function handleServerMessage(data: {
    type: string;
    value?: string;
    text?: string;
    is_final?: boolean;
    data?: string;
    [key: string]: unknown;
  }) {
    switch (data.type) {
      case "state":
        traceLog("server state", {
          value: data.value,
          nextPlayTime: nextPlayTimeRef.current.toFixed(2),
          audioCtxTime: audioContextRef.current?.currentTime.toFixed(2) ?? "n/a",
          scheduledSources: scheduledSourcesRef.current.length,
        });
        setState(data.value as VoiceState);
        if (data.value !== "speaking") {
          onInterimChange("");
        }
        if (data.value === "thinking") {
          suppressResponseRef.current = false; // a new turn has started
          // Previous turn's scheduled sources have long finished playing by
          // now — drop the references so the array doesn't grow unbounded
          // over a long session.
          scheduledSourcesRef.current = [];
        }
        break;
      case "transcript":
        if (data.is_final) {
          traceLog("transcript final", { text: JSON.stringify(data.text ?? "") });
          onUserFinal(data.text ?? "");
          onInterimChange("");
        } else {
          onInterimChange(data.text ?? "");
        }
        break;
      case "filler":
        // Text-only status update now (see backend D27) — no audio to play.
        if (!suppressResponseRef.current) {
          onFillerChange(data.text ?? null);
        }
        break;
      case "agent_text":
        traceLog("agent_text", { suppressed: suppressResponseRef.current });
        onFillerChange(null);
        if (!suppressResponseRef.current) {
          onAgentText(data.text ?? "");
        }
        break;
      case "audio_chunk":
        if (!suppressResponseRef.current) {
          playPCMChunk(data.data ?? "");
        } else {
          traceLog("audio_chunk dropped (suppressed)");
        }
        break;
      case "audio_done":
        break;
      case "trace_span": {
        // The voice payload is latency_breakdown spread with **summary (see
        // handler.py) — summary's own fields (spans/total_cost/
        // total_tokens_in/total_tokens_out/total_latency_ms/span_count)
        // exactly match TraceSummary; the three voice-specific breakdown
        // fields alongside them are simply ignored here since the shared
        // drawer doesn't have a voice-specific view.
        const { spans, total_cost, total_tokens_in, total_tokens_out, total_latency_ms, span_count } =
          data as unknown as TraceSummary;
        onTrace({ spans, total_cost, total_tokens_in, total_tokens_out, total_latency_ms, span_count });
        break;
      }
      default:
        break;
    }
  }

  function playPCMChunk(base64: string) {
    const audioContext = audioContextRef.current;
    if (!audioContext) {
      console.error("playPCMChunk: no AudioContext available");
      return;
    }
    if (audioContext.state !== "running") {
      audioContext.resume();
    }

    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

    // Raw PCM16 little-endian samples (Deepgram's "linear16" encoding) —
    // not a container format, so no decodeAudioData here; convert each
    // 16-bit sample to the [-1, 1] float range Web Audio buffers expect.
    const sampleCount = Math.floor(bytes.length / 2);
    const view = new DataView(bytes.buffer);
    const float32 = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      float32[i] = view.getInt16(i * 2, /* littleEndian */ true) / 0x8000;
    }

    const buffer = audioContext.createBuffer(1, sampleCount, RESPONSE_SAMPLE_RATE);
    buffer.getChannelData(0).set(float32);

    scheduleBuffer(audioContext, buffer);
  }

  /** Used by playPCMChunk for the streamed response. Schedules back-to-back
   * with whatever's already queued, not "now" — keeps playback gapless even
   * when chunks arrive at an uneven pace. */
  function scheduleBuffer(audioContext: AudioContext, buffer: AudioBuffer) {
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContext.destination);

    const startAt = Math.max(audioContext.currentTime, nextPlayTimeRef.current);
    const scheduledBehindQueue = nextPlayTimeRef.current > audioContext.currentTime;
    source.start(startAt);
    nextPlayTimeRef.current = startAt + buffer.duration;
    scheduledSourcesRef.current.push(source);
    currentSourceRef.current = source; // kept for compatibility, not used to stop playback anymore

    traceLog("schedule chunk", {
      startAt: startAt.toFixed(2),
      audioCtxTime: audioContext.currentTime.toFixed(2),
      newNextPlayTime: nextPlayTimeRef.current.toFixed(2),
      behindPriorQueue: scheduledBehindQueue, // true means this chunk is queued after older audio, not starting "now"
    });
  }

  function interrupt() {
    traceLog("interrupt() fired", {
      serverState: stateRef.current,
      scheduledSources: scheduledSourcesRef.current.length,
      nextPlayTime: nextPlayTimeRef.current.toFixed(2),
      audioCtxTime: audioContextRef.current?.currentTime.toFixed(2) ?? "n/a",
    });
    for (const source of scheduledSourcesRef.current) {
      try {
        source.stop();
      } catch {
        // Already finished playing naturally — stopping it again just throws, ignore.
      }
    }
    scheduledSourcesRef.current = [];
    nextPlayTimeRef.current = 0;
    currentSourceRef.current = null;
    suppressResponseRef.current = true;
    wsRef.current?.send(JSON.stringify({ type: "interrupt" }));
    setState("listening");
  }

  function runLevelLoop() {
    const analyser = analyserRef.current;
    if (!analyser) return;
    const data = new Uint8Array(analyser.frequencyBinCount);
    let debugFrameCount = 0;

    function tick() {
      if (!analyserRef.current) return;
      analyserRef.current.getByteTimeDomainData(data);
      let sumSquares = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sumSquares += v * v;
      }
      const rms = Math.sqrt(sumSquares / data.length);
      setLevel(rms);

      // Gate on whether the browser is *actually* still playing/queuing
      // audio, not on the server's reported state. The server sends
      // "listening" the instant it finishes SENDING the last TTS byte, not
      // when the browser finishes PLAYING it — for a long reply, the
      // gapless Web Audio queue (nextPlayTimeRef) can trail several seconds
      // behind that. Gating on `stateRef.current === "speaking"` meant
      // barge-in detection went dark in that window: old audio kept playing
      // to the end because interrupt() (the only thing that calls .stop()
      // on scheduled sources) never got called. Comparing the scheduling
      // cursor against the audio clock directly reflects what's actually
      // still queued, regardless of what the server last said.
      const audioStillPlaying =
        audioContextRef.current != null && nextPlayTimeRef.current > audioContextRef.current.currentTime;

      if (audioStillPlaying) {
        // Throttled to ~6/sec (every 10th frame at 60fps) — enough
        // resolution to see whether real interrupting speech is actually
        // crossing INTERRUPT_VOLUME_THRESHOLD without flooding the console.
        // If live testing still shows missed interruptions, check these
        // numbers first rather than re-guessing the threshold.
        debugFrameCount += 1;
        if (debugFrameCount % 10 === 0) {
          // console.log, not .debug — Chrome hides "Verbose"/debug-level
          // messages from the console by default, which made this log
          // invisible to a non-technical user without them knowing to flip
          // a DevTools filter setting. console.log is always shown.
          console.log(`[barge-in] rms=${rms.toFixed(3)} threshold=${INTERRUPT_VOLUME_THRESHOLD}`);
        }
        if (rms > INTERRUPT_VOLUME_THRESHOLD) {
          interruptCounterRef.current += 1;
          if (interruptCounterRef.current >= INTERRUPT_FRAMES_REQUIRED) {
            interruptCounterRef.current = 0;
            interrupt();
          }
        } else {
          interruptCounterRef.current = 0;
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    }
    tick();
  }

  function stop() {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    wsRef.current?.close();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    audioContextRef.current?.close();
    wsRef.current = null;
    streamRef.current = null;
    audioContextRef.current = null;
    analyserRef.current = null;
    scheduledSourcesRef.current = [];
    nextPlayTimeRef.current = 0;
    hasEndedBeforeRef.current = true; // next start() gets a fresh session, not a resume
    setIsMuted(false);
    setState("idle");
  }

  useEffect(() => stop, []);

  const stateLabel: Record<VoiceState, string> = {
    idle: "Voice off",
    listening: "Listening",
    thinking: "Thinking…",
    speaking: "Speaking",
    error: "Error",
  };

  const active = state !== "idle";
  const barCount = 28;

  return (
    <div className="rounded-xl border border-line bg-panel p-4 flex flex-col gap-3">
      <div className="flex items-center gap-4">
        <button
          onClick={state === "idle" ? start : undefined}
          disabled={active}
          aria-label={state === "idle" ? "Start voice session" : stateLabel[state]}
          className={
            "mic-orb shrink-0 h-14 w-14 rounded-full flex items-center justify-center " +
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60 " +
            (state === "idle" ? "cursor-pointer" : "cursor-default") +
            (state === "listening" ? " mic-orb-active" : "")
          }
        >
          <svg viewBox="0 0 24 24" className="h-6 w-6 text-black/70" fill="none" aria-hidden="true">
            <path
              d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Z"
              stroke="currentColor"
              strokeWidth="1.6"
            />
            <path
              d="M7 11v1a5 5 0 0 0 10 0v-1M12 17v3"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        </button>

        <div className="flex-1 min-w-0">
          {active ? (
            <div className="flex items-end gap-[3px] h-9" aria-hidden="true">
              {Array.from({ length: barCount }).map((_, i) => (
                <div
                  key={i}
                  className="w-[3px] rounded-full bg-faint motion-reduce:transition-none transition-[height] duration-100"
                  style={{
                    height: `${Math.max(3, Math.min(36, level * 220 * (0.5 + Math.abs(Math.sin(i + level * 10)))))}px`,
                  }}
                />
              ))}
            </div>
          ) : (
            <p className="text-sm text-faint">Tap the microphone to start a voice session.</p>
          )}
          <p className="text-sm text-ink mt-1" aria-live="polite">
            {stateLabel[state]}
          </p>
        </div>

        {active && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setIsMuted((m) => !m)}
              aria-label={isMuted ? "Unmute microphone" : "Mute microphone"}
              aria-pressed={isMuted}
              className={
                "text-xs px-3 py-1.5 rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60 " +
                (isMuted
                  ? "bg-panel-hover border-line text-ink"
                  : "border-line text-faint hover:text-ink hover:border-ink/40")
              }
            >
              {isMuted ? "Muted" : "Mute"}
            </button>
            <button
              onClick={stop}
              className="text-xs px-3 py-1.5 rounded-full border border-line text-faint hover:text-ink hover:border-ink/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60"
            >
              End voice
            </button>
          </div>
        )}
      </div>

      {error && <p className="text-xs text-faint">{error}</p>}
      {state === "speaking" && (
        <p className="text-xs text-faint">Start talking to interrupt the agent.</p>
      )}
    </div>
  );
});

export default VoicePanel;
