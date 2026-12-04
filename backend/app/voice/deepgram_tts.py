import httpx

from app.config import settings

# Verified live against developers.deepgram.com on 2026-12-04 (Phase 8).
# mp3 output (Deepgram's default) so the browser can decode it directly via
# AudioContext.decodeAudioData with no manual PCM framing — simpler given the
# time constraint, at the cost of true low-latency streaming playback (no
# sentence-level pipelining yet; see docs/DECISIONS.md).
SPEAK_URL = "https://api.deepgram.com/v1/speak?model=aura-2-thalia-en"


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
