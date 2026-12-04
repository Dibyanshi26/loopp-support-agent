import asyncio
import base64
import json
import uuid

from fastapi import WebSocket, WebSocketDisconnect

from app.sessions import get_session
from app.voice.deepgram_stt import DeepgramSTT
from app.voice.deepgram_tts import synthesize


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

    async def process_turn(transcript: str):
        nonlocal current_turn_id
        turn_id = uuid.uuid4().hex
        current_turn_id = turn_id

        await websocket.send_json({"type": "transcript", "text": transcript, "is_final": True})
        await websocket.send_json({"type": "state", "value": "thinking"})

        session["messages"].append({"role": "user", "content": transcript})
        result = await asyncio.to_thread(session["agent"].invoke, {"messages": session["messages"]})
        final_message = result["messages"][-1]
        agent_text = _extract_text(final_message.content)

        if turn_id in interrupted_turns:
            return  # user already started talking again — discard this turn

        session["messages"].append({"role": "assistant", "content": agent_text})
        await websocket.send_json({"type": "agent_text", "text": agent_text})
        await websocket.send_json({"type": "state", "value": "speaking"})

        audio_bytes = await synthesize(agent_text)

        if turn_id in interrupted_turns:
            return  # interrupted while synthesizing — don't send stale audio

        await websocket.send_json({"type": "audio", "data": base64.b64encode(audio_bytes).decode("ascii")})
        await websocket.send_json({"type": "state", "value": "listening"})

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
