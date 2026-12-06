import asyncio
import base64
import json
import logging
import random
import re
import time
import uuid

from fastapi import WebSocket, WebSocketDisconnect
from starlette.websockets import WebSocketDisconnected

from app.observability.tracer import span, start_trace, summarize
from app.sessions import get_session
from app.voice.deepgram_stt import DeepgramSTT
from app.voice.deepgram_tts import DeepgramTTSStream

logger = logging.getLogger("voice")

# Shown as a text-only status update immediately after the user finishes
# talking, while the real agent processing (several seconds, multiple LLM
# calls) happens in the background — without this, the gap between "I
# finished speaking" and "the agent starts speaking" can feel like the app
# is broken rather than just thinking. Picked randomly so repeated turns in
# one demo don't sound robotic.
#
# These were originally spoken aloud via TTS (CLAUDE.md's voice design calls
# for "tool progress spoken briefly"), but live testing found hearing
# "Verifying your identity... Checking your subscription... Searching our
# policies..." before every single account-related answer was more
# distracting than helpful — see DECISIONS.md D27. Downgraded to text-only
# status updates: still satisfies "tool progress streamed live to the UI",
# costs no extra TTS latency/money, and removes the chattiness.
FILLER_PHRASES = [
    "Let me check that for you.",
    "One moment, looking into that now.",
    "Give me just a second.",
]

# The initial filler is skipped entirely if the agent already has an answer
# within this window — found via live testing that trivial turns ("Hi")
# still got a "let me check that for you" even though the real reply was
# already on its way, which reads as oddly repetitive rather than helpful.
# Per-tool narrations (below) aren't subject to this delay — they only fire
# when a tool call actually happens, which already implies a non-trivial turn.
INITIAL_FILLER_DELAY_SECONDS = 1.5

# Shown as each tool call fires, not just once at the start — a multi-tool
# turn can take 15+ seconds; without this, there's one status update and
# then nothing for the rest, which reads as broken rather than working.
# Keyed by tool name; unknown tools get a generic phrase.
TOOL_NARRATIONS = {
    "verify_identity": "Verifying your identity...",
    "get_subscription": "Checking your subscription...",
    "fetch_tier_docs": "Searching our policies...",
    "execute_action": "Processing that now...",
    "escalate_to_human": "Connecting you with a specialist...",
}


def _clean_for_voice(text: str) -> str:
    """The agent's prompt is shared with chat, which renders markdown fine —
    voice has no renderer, so a literal '**TICK-123**' gets read aloud as
    "asterisk asterisk TICK dash one two three asterisk asterisk" (confirmed
    directly by the user). Strips markdown syntax before the text is ever
    displayed or spoken, rather than adapting the whole shared prompt, which
    risks destabilizing chat's behavior under this time constraint."""
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)  # **bold**
    text = re.sub(r"(?<!\*)\*([^*]+?)\*(?!\*)", r"\1", text)  # *italic*, not already-stripped bold
    text = re.sub(r"`([^`]+)`", r"\1", text)  # `code`
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)  # [text](url) -> text
    text = text.replace("→", " to ").replace("*", "")
    return re.sub(r"\s+", " ", text).strip()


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
                        logger.info(
                            "voice turn %s | INTERRUPT received at %.3f",
                            current_turn_id,
                            time.time(),
                        )
                        interrupted_turns.add(current_turn_id)
                        await websocket.send_json({"type": "state", "value": "listening"})
                    elif data.get("type") == "text_input" and data.get("text"):
                        # Typed input during an active voice session (e.g. an
                        # email address that's error-prone to dictate) — goes
                        # through the exact same process_turn() a spoken
                        # EndOfTurn transcript does, so the reply is spoken
                        # aloud via TTS like any other turn, not silently
                        # text-only. Found via live testing: typing while on
                        # the voice tab was going through the separate chat
                        # (SSE) pipeline entirely, bypassing the voice
                        # session's TTS — confirmed as a real gap, not
                        # intended behavior.
                        asyncio.create_task(process_turn(data["text"]))
        except (WebSocketDisconnect, WebSocketDisconnected):
            pass

    async def speak_filler(phrase: str, turn_id: str):
        """Text-only status update — no TTS call, see D27. Still async/
        awaitable so call sites (the delayed initial filler, and per-tool
        narration fired from the agent's streaming loop) don't need to
        change shape even though there's no synthesis latency to await now."""
        logger.info("voice turn %s | AGENT (status): %s", turn_id, phrase)
        await websocket.send_json({"type": "filler", "text": phrase})

    async def maybe_speak_initial_filler(turn_id: str, agent_done_event: asyncio.Event):
        try:
            await asyncio.wait_for(agent_done_event.wait(), timeout=INITIAL_FILLER_DELAY_SECONDS)
            return  # agent already answered — no acknowledgement needed
        except TimeoutError:
            pass
        await speak_filler(random.choice(FILLER_PHRASES), turn_id)

    async def process_turn(transcript: str):
        nonlocal current_turn_id
        turn_id = uuid.uuid4().hex
        previous_turn_id = current_turn_id
        current_turn_id = turn_id
        trace = start_trace()
        turn_start = time.time()
        logger.info(
            "voice turn %s | new turn started at %.3f (previous turn: %s, already interrupted: %s)",
            turn_id,
            turn_start,
            previous_turn_id,
            previous_turn_id in interrupted_turns if previous_turn_id else "n/a",
        )

        try:
            await _process_turn_body(transcript, turn_id, trace, turn_start)
        except (WebSocketDisconnect, WebSocketDisconnected):
            logger.info("voice turn %s | client disconnected mid-turn, discarding", turn_id)
        except Exception:
            logger.exception("voice turn %s | unexpected error", turn_id)

    async def _process_turn_body(transcript: str, turn_id: str, trace: list, turn_start: float):
        logger.info("voice turn %s | USER: %s", turn_id, transcript)
        logger.info("voice turn %s | state -> thinking at %.3f", turn_id, time.time())
        await websocket.send_json({"type": "transcript", "text": transcript, "is_final": True})
        await websocket.send_json({"type": "state", "value": "thinking"})
        agent_done_event = asyncio.Event()
        # Every filler/narration TTS call is tracked here so ALL of them —
        # not just the initial one — can be force-cancelled the instant the
        # real response is ready, regardless of how close the timing race
        # was (see the cancellation below for why this matters).
        pending_speech_tasks: list = []
        pending_speech_tasks.append(
            asyncio.create_task(maybe_speak_initial_filler(turn_id, agent_done_event))
        )

        session["messages"].append({"role": "user", "content": transcript})
        agent_text = ""
        with span("agent_invoke"):
            # .stream(stream_mode="updates") instead of .invoke() — lets us
            # narrate each tool call as it fires (see TOOL_NARRATIONS above),
            # not just a single phrase followed by silence for the rest of a
            # multi-tool turn. Synchronous LangGraph iteration, so run it in
            # a thread — same reason .invoke() was run via asyncio.to_thread
            # before: it must not block the event loop (which also needs to
            # keep servicing pump_client_to_stt for interrupts).
            def run_agent_stream():
                nonlocal agent_text
                for update in session["agent"].stream(
                    {"messages": session["messages"]}, stream_mode="updates"
                ):
                    if turn_id in interrupted_turns:
                        return
                    for node_name, node_output in update.items():
                        messages = (node_output or {}).get("messages", [])
                        for msg in messages:
                            tool_calls = getattr(msg, "tool_calls", None)
                            if node_name == "agent" and tool_calls:
                                for tc in tool_calls:
                                    phrase = TOOL_NARRATIONS.get(tc["name"], "Working on that...")
                                    pending_speech_tasks.append(
                                        asyncio.run_coroutine_threadsafe(
                                            speak_filler(phrase, turn_id), loop
                                        )
                                    )
                            elif node_name == "agent" and not tool_calls:
                                text = _extract_text(msg.content)
                                if text:
                                    agent_text = text

            loop = asyncio.get_running_loop()
            await asyncio.to_thread(run_agent_stream)
        agent_done_at = time.time()
        agent_done_event.set()
        # Belt-and-suspenders beyond the event: setting it only stops a
        # filler/narration from *starting* if it hasn't yet — if one is
        # already mid-synthesis (lost the timing race by a hair), cancel it
        # outright so it can never send its audio at all. Confirmed via live
        # testing this race is real: a filler/narration's own TTS call (~1s,
        # batch REST) is slower than the real response's time-to-first-chunk
        # (~350ms, streaming), so one that "loses" the race by even a
        # little can still have its audio arrive AFTER the real answer has
        # already started playing, cutting into the middle of it.
        for pending_task in pending_speech_tasks:
            pending_task.cancel()

        agent_text = _clean_for_voice(agent_text)

        if turn_id in interrupted_turns:
            return  # user already started talking again — discard this turn

        session["messages"].append({"role": "assistant", "content": agent_text})
        logger.info("voice turn %s | AGENT: %s", turn_id, agent_text)
        await websocket.send_json({"type": "agent_text", "text": agent_text})
        logger.info("voice turn %s | state -> speaking at %.3f", turn_id, time.time())
        await websocket.send_json({"type": "state", "value": "speaking"})

        first_chunk_at = None
        chunk_count = 0
        with span("response_tts_stream") as rec:
            tts_stream = DeepgramTTSStream()
            await tts_stream.connect()
            async for chunk in tts_stream.synthesize(agent_text):
                if turn_id in interrupted_turns:
                    logger.info(
                        "voice turn %s | TTS loop broke on interrupted_turns at %.3f "
                        "(%d chunks sent before this)",
                        turn_id,
                        time.time(),
                        chunk_count,
                    )
                    break  # stop requesting/forwarding further audio immediately
                if first_chunk_at is None:
                    first_chunk_at = time.time()
                    rec["time_to_first_chunk_ms"] = round((first_chunk_at - agent_done_at) * 1000, 1)
                    logger.info("voice turn %s | first audio_chunk sent at %.3f", turn_id, first_chunk_at)
                chunk_count += 1
                await websocket.send_json(
                    {"type": "audio_chunk", "data": base64.b64encode(chunk).decode("ascii")}
                )
            await tts_stream.close()
        tts_done_at = time.time()
        logger.info(
            "voice turn %s | last audio_chunk sent at %.3f (%d chunks total)",
            turn_id,
            tts_done_at,
            chunk_count,
        )

        if turn_id in interrupted_turns:
            return  # interrupted mid-stream — client already stopped playback locally

        await websocket.send_json({"type": "audio_done"})
        logger.info("voice turn %s | state -> listening at %.3f (all audio SENT, not necessarily played)", turn_id, time.time())
        await websocket.send_json({"type": "state", "value": "listening"})

        summary = summarize(trace)
        latency_breakdown = {
            "utterance_end_to_agent_done_ms": round((agent_done_at - turn_start) * 1000, 1),
            "agent_done_to_audio_ready_ms": round((tts_done_at - agent_done_at) * 1000, 1),
            "total_utterance_end_to_audio_ms": round((tts_done_at - turn_start) * 1000, 1),
            **summary,
        }
        span_lines = "\n".join(
            f"    {s['name']:<22} {s.get('model', ''):<20} {s['duration_ms']:>8.1f}ms"
            for s in summary["spans"]
        )
        tts_span = next((s for s in summary["spans"] if s["name"] == "response_tts_stream"), {})
        logger.info(
            "voice turn %s | LATENCY: agent_thinking=%.1fs  tts_time_to_first_audio=%.0fms  "
            "tts_full_synthesis=%.1fs  total=%.1fs  cost=$%.4f\n%s",
            turn_id,
            latency_breakdown["utterance_end_to_agent_done_ms"] / 1000,
            tts_span.get("time_to_first_chunk_ms", 0.0),
            latency_breakdown["agent_done_to_audio_ready_ms"] / 1000,
            latency_breakdown["total_utterance_end_to_audio_ms"] / 1000,
            summary["total_cost"],
            span_lines,
        )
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
    except (WebSocketDisconnect, WebSocketDisconnected):
        pass
    finally:
        await stt.close()
