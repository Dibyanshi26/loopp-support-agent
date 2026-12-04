import json

import httpx
import websockets

from app.config import settings

# Verified live against developers.deepgram.com on 2026-12-04 (Phase 8).
# mp3 output (Deepgram's default) — used only for the short filler phrase,
# where batch latency (~1s measured) doesn't matter. The main response uses
# DeepgramTTSStream below instead: measured directly that this REST call
# takes ~9-10s for a response-length paragraph (dead air before any audio
# plays), versus Deepgram's documented ~115-200ms time-to-first-byte over
# their streaming WebSocket — see docs/DECISIONS.md D20.
SPEAK_URL = "https://api.deepgram.com/v1/speak?model=aura-2-thalia-en"

# Verified live against developers.deepgram.com/reference/text-to-speech/speak-streaming
# on 2026-12-04. linear16/24000 (Deepgram's own default) so the output is raw
# PCM16 the browser can schedule directly via Web Audio — no container
# format to decode, which also means decodeAudioData (file-based) can't be
# used for this; the frontend builds AudioBuffers from the raw samples.
SPEAK_WS_URL = "wss://api.deepgram.com/v1/speak?model=aura-2-thalia-en&encoding=linear16&sample_rate=24000"
TTS_SAMPLE_RATE = 24000


async def synthesize(text: str) -> bytes:
    async with httpx.AsyncClient(timeout=20.0) as client:
        response = await client.post(
            SPEAK_URL,
            headers={
                "Authorization": f"Token {settings.deepgram_api_key}",
                "Content-Type": "application/json",
            },
            json={"text": text},
        )
        response.raise_for_status()
        return response.content


class DeepgramTTSStream:
    """Streaming TTS over Deepgram's WebSocket — yields raw PCM16 audio
    chunks as they're generated, instead of waiting for the entire response
    to synthesize before returning anything (see `synthesize()` above)."""

    def __init__(self):
        self._ws = None

    async def connect(self) -> None:
        self._ws = await websockets.connect(
            SPEAK_WS_URL,
            additional_headers={"Authorization": f"Token {settings.deepgram_api_key}"},
        )

    async def synthesize(self, text: str):
        await self._ws.send(json.dumps({"type": "Speak", "text": text}))
        await self._ws.send(json.dumps({"type": "Flush"}))

        async for message in self._ws:
            if isinstance(message, bytes):
                yield message
                continue
            data = json.loads(message)
            if data.get("type") == "Flushed":
                break
            # Metadata/Warning messages are ignored — not needed for playback.

    async def close(self) -> None:
        if self._ws is not None:
            try:
                await self._ws.send(json.dumps({"type": "Close"}))
                await self._ws.close()
            except Exception:
                pass
