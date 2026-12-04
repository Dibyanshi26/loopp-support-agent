"use client";

import { useEffect, useRef, useState } from "react";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const WS_URL = API_URL.replace(/^http/, "ws") + "/voice/ws";

type VoiceState = "idle" | "listening" | "thinking" | "speaking" | "error";

// A few consecutive loud frames while the agent is speaking means "the user
// is actually talking over it", not a single noise spike or a mic blip.
const INTERRUPT_VOLUME_THRESHOLD = 0.08;
const INTERRUPT_FRAMES_REQUIRED = 4;

export default function VoicePanel({ sessionId }: { sessionId: string }) {
  const [state, setState] = useState<VoiceState>("idle");
  const [interimText, setInterimText] = useState("");
  const [transcript, setTranscript] = useState<{ role: "user" | "agent"; text: string }[]>([]);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const currentSourceRef = useRef<AudioBufferSourceNode | null>(null);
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

  async function start() {
    setError(null);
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
        ws.send(JSON.stringify({ type: "start", session_id: sessionId }));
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
  }) {
    switch (data.type) {
      case "state":
        setState(data.value as VoiceState);
        if (data.value !== "speaking") {
          setInterimText("");
        }
        if (data.value === "thinking") {
          suppressResponseRef.current = false; // a new turn has started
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
      case "agent_text":
        if (!suppressResponseRef.current) {
          setTranscript((prev) => [...prev, { role: "agent", text: data.text ?? "" }]);
        }
        break;
      case "audio":
        if (!suppressResponseRef.current) {
          playAudio(data.data ?? "");
        }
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
      const source = audioContext.createBufferSource();
      source.buffer = buffer;
      source.connect(audioContext.destination);
      currentSourceRef.current = source;
      source.start();
    } catch (err) {
      // Surfaced, not swallowed — if this is still broken, the browser
      // console will show exactly why (e.g. a decode error) instead of just
      // silent failure.
      console.error("playAudio: decodeAudioData/playback failed", err);
      setError("Couldn't play the agent's voice response (see console) — the text reply still works.");
    }
  }

  function interrupt() {
    currentSourceRef.current?.stop();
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

      <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto text-sm">
        {transcript.map((t, i) => (
          <p key={i} className={t.role === "user" ? "text-neutral-900 dark:text-neutral-100" : "text-neutral-500"}>
            <span className="font-medium">{t.role === "user" ? "You: " : "Agent: "}</span>
            {t.text}
          </p>
        ))}
        {interimText && <p className="text-neutral-400 italic">You: {interimText}</p>}
      </div>

      {state === "speaking" && (
        <p className="text-xs text-neutral-400">Start talking to interrupt the agent.</p>
      )}
    </div>
  );
}
