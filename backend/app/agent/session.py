from dataclasses import dataclass, field


@dataclass
class AgentSession:
    """Holds the per-conversation state that must persist across tool calls and
    survive a turn boundary — identity verification, in particular, must be
    enforced in CODE (checked inside tool implementations), not merely
    suggested in the system prompt, per the assignment's requirement.
    """

    verified: bool = False
    customer_id: str | None = None
    name: str | None = None
    tier: str | None = None
    contract_status: str | None = None
    events: list[dict] = field(default_factory=list)

    def log(self, event_type: str, **data) -> None:
        self.events.append({"type": event_type, **data})
