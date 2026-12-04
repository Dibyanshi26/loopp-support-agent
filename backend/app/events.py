import itertools
import time
from typing import Literal

from pydantic import BaseModel

_seq_counter = itertools.count(1)


class Event(BaseModel):
    type: Literal[
        "session",
        "step_start",
        "step_end",
        "tool_call",
        "tool_result",
        "token",
        "citation",
        "escalation",
        "trace_span",
        "error",
        "done",
    ]
    turn_id: str
    ts: float
    seq: int
    data: dict = {}


def make_event(event_type: str, turn_id: str, **data) -> Event:
    return Event(type=event_type, turn_id=turn_id, ts=time.time(), seq=next(_seq_counter), data=data)


def to_sse(event: Event) -> str:
    return f"data: {event.model_dump_json()}\n\n"
