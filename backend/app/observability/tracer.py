import time
from contextlib import contextmanager

# NOTE: this is a plain module-level variable, not a contextvars.ContextVar.
# contextvars was tried first and found broken here: FastAPI/Starlette runs a
# streaming sync generator's steps through a threadpool, and each resumption
# gets a FRESH COPY of the context — so a contextvar set in one step never
# reaches code called in a later step (verified directly: trace_span came
# back with 0 spans despite several LLM/tool calls happening in between). A
# plain global avoids that, at the cost of not being safe for truly
# concurrent requests (one trace list at a time, process-wide) — an
# acceptable trade-off for this project's scale, not a production design.
# See docs/DEBUG.md.
_current_trace: list | None = None


def start_trace() -> list:
    global _current_trace
    _current_trace = []
    return _current_trace


def get_trace() -> list:
    return _current_trace or []


def record_span(record: dict) -> None:
    """Append an already-complete span record (start/end/duration_ms already
    set) directly — for callers that measure timing themselves, such as the
    LangChain callback handler, rather than using the `span()` context
    manager."""
    if _current_trace is not None:
        _current_trace.append(record)


@contextmanager
def span(name: str, **meta):
    """A span records one unit of work (an LLM call, a tool call, a retrieval
    step): its name, start/end time, and whatever metadata the caller adds to
    the yielded dict while the work runs (model, tokens, cost, ...)."""
    record: dict = {"name": name, "start": time.time(), **meta}
    try:
        yield record
    finally:
        record["end"] = time.time()
        record["duration_ms"] = round((record["end"] - record["start"]) * 1000, 1)
        if _current_trace is not None:
            _current_trace.append(record)


def summarize(trace: list) -> dict:
    total_cost = sum(s.get("cost", 0.0) for s in trace)
    total_tokens_in = sum(s.get("tokens_in", 0) for s in trace)
    total_tokens_out = sum(s.get("tokens_out", 0) for s in trace)
    # Wall-clock span of the whole turn (first start to last end), not a sum
    # of individual span durations — spans don't nest here, but summing would
    # still misrepresent elapsed time if anything ever ran concurrently.
    total_latency_ms = (
        round((max(s["end"] for s in trace) - min(s["start"] for s in trace)) * 1000, 1) if trace else 0.0
    )
    return {
        "spans": trace,
        "total_cost": round(total_cost, 6),
        "total_tokens_in": total_tokens_in,
        "total_tokens_out": total_tokens_out,
        "total_latency_ms": total_latency_ms,
        "span_count": len(trace),
    }
