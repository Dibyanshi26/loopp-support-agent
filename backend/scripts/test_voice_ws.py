"""Self-test for the voice WebSocket pipeline — feeds pre-synthesized PCM audio
in as if it were a live microphone, so the server-side STT -> agent -> TTS
loop can be verified without needing an actual browser/mic."""

import asyncio
import json
import time

import websockets

PCM_PATH = "/tmp/test_voice_input.pcm"
CHUNK_SIZE = 640  # 20ms at 16kHz mono 16-bit
SILENCE_TAIL_SECONDS = 2


async def main():
    async with websockets.connect("ws://localhost:8000/voice/ws") as ws:
        await ws.send(json.dumps({"type": "start", "session_id": "voice_selftest"}))

        async def sender():
            with open(PCM_PATH, "rb") as f:
                data = f.read()
            for i in range(0, len(data), CHUNK_SIZE):
                await ws.send(data[i : i + CHUNK_SIZE])
                await asyncio.sleep(0.02)
            silence = b"\x00\x00" * 800  # 0.05s chunks
            for _ in range(int(SILENCE_TAIL_SECONDS / 0.05)):
                await ws.send(silence)
                await asyncio.sleep(0.05)

        async def receiver():
            chunk_count = 0
            first_chunk_at = None
            thinking_at = None
            try:
                async for message in ws:
                    if isinstance(message, bytes):
                        print("RECV binary:", len(message), "bytes")
                        continue
                    data = json.loads(message)
                    if data.get("type") == "state" and data.get("value") == "thinking":
                        thinking_at = time.time()
                        print("RECV:", data)
                    elif data.get("type") == "audio_chunk":
                        chunk_count += 1
                        if first_chunk_at is None:
                            first_chunk_at = time.time()
                            delay = (first_chunk_at - thinking_at) if thinking_at else None
                            print(
                                f"RECV first audio_chunk (#{chunk_count}), "
                                f"{len(data['data']) * 3 // 4} bytes, "
                                f"{delay:.2f}s after 'thinking'"
                                if delay is not None
                                else "RECV first audio_chunk"
                            )
                    elif data.get("type") == "audio_done":
                        print(f"RECV audio_done — {chunk_count} total chunks")
                    else:
                        print("RECV:", data)
            except websockets.exceptions.ConnectionClosed:
                print("connection closed")

        send_task = asyncio.create_task(sender())
        recv_task = asyncio.create_task(receiver())
        await send_task
        await asyncio.sleep(40)  # give the agent+TTS time to respond
        recv_task.cancel()


asyncio.run(main())
