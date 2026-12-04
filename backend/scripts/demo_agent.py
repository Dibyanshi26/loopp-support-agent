"""Phase 4 demo — runs a full multi-step scenario through the LangGraph agent
and prints every tool call/result in order, proving the identity gate and
policy-validated actions work end to end."""

from app.agent.graph import build_agent
from app.agent.session import AgentSession


def extract_text(content) -> str:
    """Message content can be a plain string or a list of content blocks (text,
    reasoning, etc., the latter encrypted and not meant for display) — pull out
    just the human-readable text."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return " ".join(
            block.get("text", "")
            for block in content
            if isinstance(block, dict) and block.get("type") == "text"
        )
    return str(content)


def run_scenario(label: str, user_message: str) -> None:
    print(f"\n{'=' * 70}\n{label}\nUser: {user_message!r}\n{'-' * 70}")
    session = AgentSession()
    agent = build_agent(session)
    result = agent.invoke({"messages": [{"role": "user", "content": user_message}]})

    for msg in result["messages"]:
        role = msg.__class__.__name__
        tool_calls = getattr(msg, "tool_calls", None)
        if tool_calls:
            for tc in tool_calls:
                print(f"  [{role}] tool_call: {tc['name']}({tc['args']})")
        elif role == "ToolMessage":
            print(f"  [{role}] tool_result ({msg.name}): {msg.content}")
        else:
            text = extract_text(msg.content)
            if text:
                print(f"  [{role}]: {text}")

    print(
        f"\n  final session state -> verified={session.verified} "
        f"tier={session.tier} contract_status={session.contract_status}"
    )


if __name__ == "__main__":
    run_scenario(
        "Refund — Alice Chen (Pro, active, within window)",
        "Hi, I'm Alice Chen, alice.chen@example.com, PIN 4821. I'd like a refund "
        "for the charge on 2026-11-25.",
    )

    run_scenario(
        "Refund attempt with WRONG pin — should refuse everything account-related",
        "Hi, this is alice.chen@example.com, PIN 0000. Can you refund my last charge?",
    )

    run_scenario(
        "Locked account (cust_008) — should escalate, never guess",
        "Hi, I'm Sophie Turner, sophie.turner@example.com, PIN 1234. Can you check my subscription?",
    )
