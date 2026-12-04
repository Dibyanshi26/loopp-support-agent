import json

import websockets

from app.config import settings

# Verified live against developers.deepgram.com on 2026-12-04 (Phase 8).
# linear16/16kHz/mono is what our AudioWorklet downsamples the mic to in the
# browser — Deepgram (like most STT services) wants raw 16kHz mono PCM.
STT_URL = (
    "wss://api.deepgram.com/v1/listen"
    "?model=nova-3&encoding=linear16&sample_rate=16000&channels=1"
    "&interim_results=true&endpointing=300&utterance_end_ms=1000&vad_events=true"
)


class DeepgramSTT:
    """Thin wrapper around Deepgram's raw streaming STT WebSocket — talking to
    it directly rather than via the (very large, generated) Python SDK, given
    the time constraint on this build."""

    def __init__(self):
        self._ws = None

    async def connect(self) -> None:
        self._ws = await websockets.connect(
            STT_URL,
            additional_headers={"Authorization": f"Token {settings.deepgram_api_key}"},
        )

    async def send_audio(self, chunk: bytes) -> None:
        if self._ws is not None:
            await self._ws.send(chunk)

    async def close(self) -> None:
        if self._ws is not None:
            try:
                await self._ws.send(json.dumps({"type": "CloseStream"}))
                await self._ws.close()
            except Exception:
                pass

    async def events(self):
        """Async generator yielding Deepgram's parsed JSON events (Results,
        UtteranceEnd, SpeechStarted, etc.)."""
        async for message in self._ws:
            if isinstance(message, bytes):
                continue
            yield json.loads(message)
