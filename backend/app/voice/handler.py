import asyncio
import base64
import json
import logging
import random
import time
import uuid

from fastapi import WebSocket, WebSocketDisconnect

from app.observability.tracer import span, start_trace, summarize
from app.sessions import get_session
from app.voice.deepgram_stt import DeepgramSTT
from app.voice.deepgram_tts import DeepgramTTSStream, synthesize

logger = logging.getLogger("voice")

# Short, generic acknowledgement spoken immediately after the user finishes
# talking, while the real agent processing (several seconds, multiple LLM
# calls) happens in the background — without this, the gap between "I
# finished speaking" and "the agent starts speaking" can feel like the app
# is broken rather than just thinking. Picked randomly so repeated turns in
# one demo don't sound robotic.
FILLER_PHRASES = [
    "Let me check that for you.",
    "One moment, looking into that now.",
    "Give me just a second.",
]


def _extract_text(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(
            block.get("text", "")
            for block in content
            if isinstance(block, dict) and block.get("type") == "text"
        )
    return ""


async def handle_voice_websocket(websocket: WebSocket) -> None:
    await websocket.accept()

    # First message from the client must set the session_id — same session
    # store as chat, so identity/tier/history carry over between transports.
    start_raw = await websocket.receive_text()
    start = json.loads(start_raw)
    session_id = start["session_id"]
    session = get_session(session_id)

    stt = DeepgramSTT()
    await stt.connect()

    interrupted_turns: set[str] = set()
    current_turn_id: str | None = None

    async def pump_client_to_stt():
        nonlocal current_turn_id
        try:
            while True:
                message = await websocket.receive()
                if message.get("bytes") is not None:
                    await stt.send_audio(message["bytes"])
                elif message.get("text") is not None:
                    data = json.loads(message["text"])
                    if data.get("type") == "interrupt" and current_turn_id:
                        interrupted_turns.add(current_turn_id)
                        await websocket.send_json({"type": "state", "value": "listening"})
        except WebSocketDisconnect:
            pass

    async def send_filler():
        """Fires concurrently with agent processing — not awaited before it
        starts, so it doesn't add to the critical path. Its own small TTS
        call is traced too (see 'filler_tts' span) so it shows up honestly
        in the latency breakdown rather than looking like free time."""
        phrase = random.choice(FILLER_PHRASES)
        with span("filler_tts"):
            audio = await synthesize(phrase)
        await websocket.send_json(
            {"type": "filler", "text": phrase, "data": base64.b64encode(audio).decode("ascii")}
        )

    async def process_turn(transcript: str):
        nonlocal current_turn_id
        turn_id = uuid.uuid4().hex
        current_turn_id = turn_id
        trace = start_trace()
        turn_start = time.time()

        await websocket.send_json({"type": "transcript", "text": transcript, "is_final": True})
        await websocket.send_json({"type": "state", "value": "thinking"})
        filler_task = asyncio.create_task(send_filler())

        session["messages"].append({"role": "user", "content": transcript})
        with span("agent_invoke"):
            result = await asyncio.to_thread(session["agent"].invoke, {"messages": session["messages"]})
        final_message = result["messages"][-1]
        agent_text = _extract_text(final_message.content)
        agent_done_at = time.time()

        if turn_id in interrupted_turns:
            filler_task.cancel()
            return  # user already started talking again — discard this turn

        session["messages"].append({"role": "assistant", "content": agent_text})
        await websocket.send_json({"type": "agent_text", "text": agent_text})
        await websocket.send_json({"type": "state", "value": "speaking"})

        first_chunk_at = None
        with span("response_tts_stream") as rec:
            tts_stream = DeepgramTTSStream()
            await tts_stream.connect()
            async for chunk in tts_stream.synthesize(agent_text):
                if turn_id in interrupted_turns:
                    break  # stop requesting/forwarding further audio immediately
                if first_chunk_at is None:
                    first_chunk_at = time.time()
                    rec["time_to_first_chunk_ms"] = round((first_chunk_at - agent_done_at) * 1000, 1)
                await websocket.send_json(
                    {"type": "audio_chunk", "data": base64.b64encode(chunk).decode("ascii")}
                )
            await tts_stream.close()
        tts_done_at = time.time()

        if turn_id in interrupted_turns:
            return  # interrupted mid-stream — client already stopped playback locally

        await websocket.send_json({"type": "audio_done"})
        await websocket.send_json({"type": "state", "value": "listening"})

        summary = summarize(trace)
        latency_breakdown = {
            "utterance_end_to_agent_done_ms": round((agent_done_at - turn_start) * 1000, 1),
            "agent_done_to_audio_ready_ms": round((tts_done_at - agent_done_at) * 1000, 1),
            "total_utterance_end_to_audio_ms": round((tts_done_at - turn_start) * 1000, 1),
            **summary,
        }
        logger.info("voice turn %s latency: %s", turn_id, latency_breakdown)
        await websocket.send_json({"type": "trace_span", **latency_breakdown})

    async def pump_stt_to_agent():
        # Flux's "transcript" field is the cumulative text for the current
        # turn, not an incremental delta — no manual buffering/concatenation
        # needed (unlike Nova-3's Results events). We only act on "Update"
        # (interim display) and "EndOfTurn" (Flux's own semantic judgment
        # that the sentence is complete, not just a silence timer);
        # "StartOfTurn", "EagerEndOfTurn" and "TurnResumed" are part of
        # Flux's full state machine but not used here — a deliberate scope
        # cut (no early/eager response generation) given the time constraint.
        async for event in stt.events():
            if event.get("type") != "TurnInfo":
                continue
            turn_event = event.get("event")
            transcript = event.get("transcript", "")

            if turn_event == "Update" and transcript:
                await websocket.send_json({"type": "transcript", "text": transcript, "is_final": False})
            elif turn_event == "EndOfTurn" and transcript:
                # Background task, not awaited here — this loop must keep
                # consuming STT events (including a subsequent interrupt
                # signal) while the agent is thinking/speaking, not block on it.
                asyncio.create_task(process_turn(transcript))

    try:
        await websocket.send_json({"type": "state", "value": "listening"})
        await asyncio.gather(pump_client_to_stt(), pump_stt_to_agent())
    except WebSocketDisconnect:
        pass
    finally:
        await stt.close()
