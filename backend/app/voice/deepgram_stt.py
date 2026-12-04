import json

import websockets

from app.config import settings

# Verified live against developers.deepgram.com on 2026-12-04 (Phase 8).
# Flux (not Nova-3): purpose-built for voice agents, with NATIVE end-of-turn
# detection (judges whether the sentence sounds semantically complete) rather
# than Nova-3's pure silence-timer endpointing — meaningfully better for
# utterances with natural mid-sentence pauses, like spelling out an email or
# reading back a PIN (exactly our identity-verification flow). Lives at a
# different endpoint (/v2/listen) with a different event model entirely —
# see events() below and app/voice/handler.py. eot_threshold=0.8 is on the
# patient side of the 0.5-1.0 range (less eager to cut someone off).
STT_URL = (
    "wss://api.deepgram.com/v2/listen"
    "?model=flux-general-en&encoding=linear16&sample_rate=16000"
    "&eot_threshold=0.8&eager_eot_threshold=0.6&eot_timeout_ms=5000"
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
        """Async generator yielding Deepgram's parsed JSON events. Flux sends
        `{"type": "TurnInfo", "event": "StartOfTurn"|"Update"|"EagerEndOfTurn"
        |"EndOfTurn"|"TurnResumed", "transcript": "...", "turn_index": N,
        "end_of_turn_confidence": 0.0-1.0, ...}` — see app/voice/handler.py
        for how each `event` value is handled."""
        async for message in self._ws:
            if isinstance(message, bytes):
                continue
            yield json.loads(message)
