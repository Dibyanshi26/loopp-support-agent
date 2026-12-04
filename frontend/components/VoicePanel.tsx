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
        // Always forward audio, regardless of state — Deepgram's STT
        // connection needs a continuous stream to stay alive, and this is
        // also what lets the server detect speech during "speaking" if we
        // ever add server-side barge-in detection alongside the client-side
        // check below.
        if (ws.readyState === WebSocket.OPEN) {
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
        setTranscript((prev) => [...prev, { role: "agent", text: data.text ?? "" }]);
        break;
      case "audio":
        playAudio(data.data ?? "");
        break;
      default:
        break;
    }
  }

  async function playAudio(base64: string) {
    const audioContext = audioContextRef.current;
    if (!audioContext) return;
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

    try {
      const buffer = await audioContext.decodeAudioData(bytes.buffer);
      const source = audioContext.createBufferSource();
      source.buffer = buffer;
      source.connect(audioContext.destination);
      currentSourceRef.current = source;
      source.start();
    } catch {
      // Decoding failure shouldn't crash the session — the transcript text is
      // still shown even if audio playback fails.
    }
  }

  function interrupt() {
    currentSourceRef.current?.stop();
    currentSourceRef.current = null;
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
