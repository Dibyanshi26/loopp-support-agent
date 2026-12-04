"""Shared session store — used by BOTH the chat (SSE) and voice (WebSocket)
transports, so identity verification / tier / conversation history carry over
seamlessly when a customer switches between them (same session_id, same
AgentSession + message history either way).

In-memory for now (Phase 9's full scope would be Postgres-backed so it
survives a server restart) — acceptable at this project's scale and given
the submission deadline; documented as a known simplification.
"""

from app.agent.graph import build_agent
from app.agent.session import AgentSession

_sessions: dict[str, dict] = {}


def get_session(session_id: str) -> dict:
    if session_id not in _sessions:
        agent_session = AgentSession()
        _sessions[session_id] = {
            "agent_session": agent_session,
            "agent": build_agent(agent_session),
            "messages": [],
        }
    return _sessions[session_id]
