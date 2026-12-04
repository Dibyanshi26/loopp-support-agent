"use client";

import { useEffect, useRef, useState } from "react";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const WS_URL = API_URL.replace(/^http/, "ws") + "/voice/ws";

type VoiceState = "idle" | "listening" | "thinking" | "speaking" | "error";

// A few consecutive loud frames while the agent is speaking means "the user
// is actually talking over it", not a single noise spike or a mic blip.
const INTERRUPT_VOLUME_THRESHOLD = 0.08;
const INTERRUPT_FRAMES_REQUIRED = 4;

// Must match app/voice/deepgram_tts.py's SPEAK_WS_URL sample_rate param —
// the main agent response streams as raw PCM16 at this rate (not a
// self-describing container format like mp3, so there's no header to read
// the rate from; both sides just need to agree).
const RESPONSE_SAMPLE_RATE = 24000;

function newId() {
  return Math.random().toString(36).slice(2);
}

export default function VoicePanel({ sessionId }: { sessionId: string }) {
  const [state, setState] = useState<VoiceState>("idle");
  const [interimText, setInterimText] = useState("");
  const [transcript, setTranscript] = useState<{ role: "user" | "agent"; text: string }[]>([]);
  const [level, setLevel] = useState(0);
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
  const [fillerLabel, setFillerLabel] = useState<string | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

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
  const interruptCounterRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    // Without this, the transcript box's own scroll position stays wherever
    // it was — new turns keep getting added correctly, but scroll out of
    // view below the visible area, looking like the conversation stopped
    // updating even though it hasn't (confirmed via the backend log: a
    // multi-turn conversation was processed correctly while the UI only
    // ever showed the first couple of turns).
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [transcript, interimText, fillerLabel]);

  async function start() {
    setError(null);

    if (hasEndedBeforeRef.current) {
      voiceSessionIdRef.current = newId(); // fresh conversation, not a resume
      setTranscript([]);
      setInterimText("");
      setFillerLabel(null);
    } else {
      voiceSessionIdRef.current = sessionId; // first-ever start: share chat's session
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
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
        // audio to the server.
        if (ws.readyState === WebSocket.OPEN && stateRef.current !== "speaking") {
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
        setState(data.value as VoiceState);
        if (data.value !== "speaking") {
          setInterimText("");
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
          setTranscript((prev) => [...prev, { role: "user", text: data.text ?? "" }]);
          setInterimText("");
        } else {
          setInterimText(data.text ?? "");
        }
        break;
      case "filler":
        // Plays immediately, doesn't go in the permanent transcript — it's
        // an acknowledgement ("let me check that"), not part of the actual
        // answer, and shouldn't clutter conversation history.
        if (!suppressResponseRef.current) {
          setFillerLabel(data.text ?? null);
          playAudio(data.data ?? "");
        }
        break;
      case "agent_text":
        setFillerLabel(null);
        if (!suppressResponseRef.current) {
          setTranscript((prev) => [...prev, { role: "agent", text: data.text ?? "" }]);
        }
        break;
      case "audio_chunk":
        if (!suppressResponseRef.current) {
          playPCMChunk(data.data ?? "");
        }
        break;
      case "audio_done":
        break;
      case "trace_span":
        console.log("[voice latency]", data);
        break;
      default:
        break;
    }
  }

  async function playAudio(base64: string) {
    const audioContext = audioContextRef.current;
    if (!audioContext) {
      console.error("playAudio: no AudioContext available");
      return;
    }
    // Defensive: a context can end up suspended again later (e.g. after tab
    // backgrounding) even if resumed at start() — cheap to re-check here.
    if (audioContext.state !== "running") {
      await audioContext.resume();
    }

    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

    try {
      // decodeAudioData detaches/consumes the buffer it's given — pass a
      // copy, since bytes.buffer could in principle be reused/inspected
      // afterward and a detached buffer would throw on reuse.
      const buffer = await audioContext.decodeAudioData(bytes.buffer.slice(0));
      // Scheduled through the same gapless queue as the streamed response
      // (see scheduleBuffer below) — filler/narration phrases can now fire
      // multiple times per turn (one per tool call), so without shared
      // scheduling, two arriving close together would overlap instead of
      // playing back-to-back.
      scheduleBuffer(audioContext, buffer);
    } catch (err) {
      // Surfaced, not swallowed — if this is still broken, the browser
      // console will show exactly why (e.g. a decode error) instead of just
      // silent failure.
      console.error("playAudio: decodeAudioData/playback failed", err);
      setError("Couldn't play the agent's voice response (see console) — the text reply still works.");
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

  /** Shared by playAudio (filler/narration, mp3-decoded) and playPCMChunk
   * (the streamed response, raw PCM) — once either has produced a decoded
   * AudioBuffer, scheduling it is identical regardless of source format.
   * Schedules back-to-back with whatever's already queued, not "now" — that
   * keeps everything gapless even when clips arrive at an uneven pace
   * (narration phrases especially, which fire asynchronously per tool call). */
  function scheduleBuffer(audioContext: AudioContext, buffer: AudioBuffer) {
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContext.destination);

    const startAt = Math.max(audioContext.currentTime, nextPlayTimeRef.current);
    source.start(startAt);
    nextPlayTimeRef.current = startAt + buffer.duration;
    scheduledSourcesRef.current.push(source);
    currentSourceRef.current = source; // kept for compatibility, not used to stop playback anymore
  }

  function interrupt() {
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

      if (stateRef.current === "speaking") {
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
    setState("idle");
  }

  useEffect(() => stop, []);

  const stateLabel: Record<VoiceState, string> = {
    idle: "Voice off",
    listening: "Listening…",
    thinking: "Thinking…",
    speaking: "Speaking…",
    error: "Error",
  };

  return (
    <div className="border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
          {stateLabel[state]}
        </span>
        <button
          onClick={state === "idle" ? start : stop}
          className={
            "text-xs px-3 py-1.5 rounded-full font-medium " +
            (state === "idle"
              ? "bg-blue-600 text-white"
              : "bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300")
          }
        >
          {state === "idle" ? "Start voice" : "End voice"}
        </button>
      </div>

      {error && <p className="text-xs text-red-600">{error}</p>}

      {state !== "idle" && (
        <div className="flex items-center gap-0.5 h-8">
          {Array.from({ length: 24 }).map((_, i) => (
            <div
              key={i}
              className="w-1 rounded-full bg-blue-500 transition-all"
              style={{
                height: `${Math.max(4, Math.min(32, level * 200 * (0.5 + Math.abs(Math.sin(i + level * 10)))))}px`,
              }}
            />
          ))}
        </div>
      )}

      <div className="flex flex-col gap-1.5 max-h-80 overflow-y-auto text-sm">
        {transcript.map((t, i) => (
          <p key={i} className={t.role === "user" ? "text-neutral-900 dark:text-neutral-100" : "text-neutral-500"}>
            <span className="font-medium">{t.role === "user" ? "You: " : "Agent: "}</span>
            {t.text}
          </p>
        ))}
        {interimText && <p className="text-neutral-400 italic">You: {interimText}</p>}
        {fillerLabel && state === "thinking" && (
          <p className="text-neutral-400 italic">Agent: {fillerLabel}</p>
        )}
        <div ref={transcriptEndRef} />
      </div>

      {state === "speaking" && (
        <p className="text-xs text-neutral-400">Start talking to interrupt the agent.</p>
      )}
    </div>
  );
}
