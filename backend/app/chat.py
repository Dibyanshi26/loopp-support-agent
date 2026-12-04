import json
from collections.abc import Iterator

from app.agent.graph import build_agent
from app.agent.session import AgentSession
from app.events import Event, make_event
from app.observability.tracer import start_trace, summarize

# In-memory session store. Phase 9 replaces this with Postgres-backed shared
# memory (chat <-> voice); this is enough for Phase 5's own scope (the
# streaming protocol itself).
_sessions: dict[str, dict] = {}


def _get_session(session_id: str) -> dict:
    if session_id not in _sessions:
        agent_session = AgentSession()
        _sessions[session_id] = {
            "agent_session": agent_session,
            "agent": build_agent(agent_session),
            "messages": [],
        }
    return _sessions[session_id]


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


def stream_chat_turn(session_id: str, turn_id: str, user_message: str) -> Iterator[Event]:
    session = _get_session(session_id)
    session["messages"].append({"role": "user", "content": user_message})
    trace = start_trace()

    yield make_event("step_start", turn_id, label="Thinking…")

    final_ai_message = None
    citations: list[str] = []
    escalated = False

    for mode, payload in session["agent"].stream(
        {"messages": session["messages"]}, stream_mode=["updates", "messages"]
    ):
        if mode == "updates":
            for node_name, node_output in payload.items():
                messages = (node_output or {}).get("messages", [])
                for msg in messages:
                    tool_calls = getattr(msg, "tool_calls", None)
                    if node_name != "tools" and tool_calls:
                        for tc in tool_calls:
                            yield make_event("tool_call", turn_id, name=tc["name"], args=tc["args"])
                    if msg.__class__.__name__ == "ToolMessage":
                        yield make_event("tool_result", turn_id, name=msg.name, result=msg.content)
                        if msg.name == "fetch_tier_docs" and '"citations"' in msg.content:
                            try:
                                parsed = json.loads(msg.content)
                                for c in parsed.get("citations", []):
                                    citations.append(c)
                            except json.JSONDecodeError:
                                pass
                        if msg.name == "escalate_to_human":
                            escalated = True

        elif mode == "messages":
            msg, meta = payload
            if meta.get("langgraph_node") == "agent":
                content = msg.content
                if isinstance(content, list):
                    for block in content:
                        if isinstance(block, dict) and block.get("type") == "text" and block.get("text"):
                            yield make_event("token", turn_id, text=block["text"])
                if _extract_text(content):
                    final_ai_message = msg

    for citation in citations:
        yield make_event("citation", turn_id, source=citation)

    if escalated:
        yield make_event("escalation", turn_id)

    yield make_event("step_end", turn_id, label="Done")
    yield make_event("trace_span", turn_id, **summarize(trace))
    yield make_event("done", turn_id)

    # Keep conversation history for the next turn. NOTE: only user/assistant
    # text is kept, not the intermediate tool-call messages — identity/tier
    # state survives via the AgentSession object itself (see app/agent/
    # session.py), not via message replay. Full transcript-accurate memory
    # across turns is Phase 9's job.
    if final_ai_message is not None:
        session["messages"].append({"role": "assistant", "content": _extract_text(final_ai_message.content)})
