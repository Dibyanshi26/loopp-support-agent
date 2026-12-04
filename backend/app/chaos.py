"""Failure-injection flags for the chaos panel. Toggled via POST /chaos from
the frontend; checked by app/llm/client.py before every real API call so the
exact same retry/fallback/degrade code path handles both a simulated failure
and a genuine one.
"""

_flags = {
    "llm_timeout": False,
    "llm_rate_limit": False,
    "tool_failure": False,
}


def set_flag(name: str, value: bool) -> None:
    if name in _flags:
        _flags[name] = value


def is_active(name: str) -> bool:
    return _flags.get(name, False)


def get_flags() -> dict:
    return dict(_flags)
