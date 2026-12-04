import json
import random
import re
import time

import openai
from openai import OpenAI

from app import chaos
from app.config import settings
from app.observability.pricing import estimate_cost
from app.observability.tracer import span

_client = OpenAI(api_key=settings.openai_api_key, timeout=20.0)

RETRYABLE_ERRORS = (openai.APITimeoutError, openai.RateLimitError, openai.APIConnectionError)
MAX_RETRIES = 2


def _maybe_inject_chaos() -> None:
    """Consume a chaos flag (one-shot) and raise the same exception type a
    real failure would raise, so the retry/fallback path below handles a
    simulated failure identically to a genuine one."""
    if chaos.is_active("llm_timeout"):
        chaos.set_flag("llm_timeout", False)
        raise openai.APITimeoutError(request=_fake_request())
    if chaos.is_active("llm_rate_limit"):
        chaos.set_flag("llm_rate_limit", False)
        raise openai.RateLimitError("Simulated rate limit", response=_fake_response(429), body=None)


def _fake_request():
    import httpx

    return httpx.Request("POST", "https://api.openai.com")


def _fake_response(status_code: int):
    import httpx

    return httpx.Response(status_code, request=_fake_request())


def _call_with_retry(kwargs: dict, model: str):
    last_error = None
    for attempt in range(MAX_RETRIES + 1):
        try:
            _maybe_inject_chaos()
            return _client.chat.completions.create(**kwargs)
        except RETRYABLE_ERRORS as e:
            last_error = e
            if attempt < MAX_RETRIES:
                backoff = (2**attempt) + random.uniform(0, 0.5)
                time.sleep(backoff)
    raise last_error


def chat(
    model: str,
    messages: list[dict],
    max_completion_tokens: int = 500,
    reasoning_effort: str | None = None,
) -> str:
    """Chat-completion call shared by the RAG pipeline, with timeout/retry
    (exponential backoff) and a same-vendor model-size fallback: if the large
    model fails even after retries, degrade to the small model once rather
    than failing the whole turn outright. Every module should call through
    here (not the OpenAI SDK directly) so resilience and trace capture only
    live in one place.
    """
    kwargs: dict = {
        "model": model,
        "messages": messages,
        "max_completion_tokens": max_completion_tokens,
    }
    if reasoning_effort is not None:
        kwargs["reasoning_effort"] = reasoning_effort

    with span("llm_call", model=model) as rec:
        try:
            response = _call_with_retry(kwargs, model)
        except RETRYABLE_ERRORS:
            if model != settings.llm_model_small:
                rec["fallback"] = True
                fallback_kwargs = {**kwargs, "model": settings.llm_model_small}
                response = _call_with_retry(fallback_kwargs, settings.llm_model_small)
                rec["model"] = settings.llm_model_small
            else:
                raise

        rec["tokens_in"] = response.usage.prompt_tokens
        rec["tokens_out"] = response.usage.completion_tokens
        rec["cost"] = estimate_cost(rec["model"], rec["tokens_in"], rec["tokens_out"])
        return response.choices[0].message.content or ""


def embed(text: str) -> list[float]:
    with span("embedding", model=settings.embedding_model) as rec:
        last_error = None
        response = None
        for attempt in range(MAX_RETRIES + 1):
            try:
                response = _client.embeddings.create(input=[text], model=settings.embedding_model)
                break
            except RETRYABLE_ERRORS as e:
                last_error = e
                if attempt < MAX_RETRIES:
                    time.sleep((2**attempt) + random.uniform(0, 0.5))
        if response is None:
            raise last_error

        rec["tokens_in"] = response.usage.prompt_tokens
        rec["tokens_out"] = 0
        rec["cost"] = estimate_cost(settings.embedding_model, rec["tokens_in"])
        return response.data[0].embedding


def parse_json_response(raw: str):
    """Models don't reliably return bare JSON even when asked to — sometimes
    it's wrapped in a ```json ... ``` fence, sometimes with stray text around
    it. Strip fences and extract the outermost {...} or [...] before parsing,
    instead of assuming `raw` is already clean JSON.
    """
    text = raw.strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip(), flags=re.IGNORECASE)
    match = re.search(r"[\[{].*[\]}]", text, flags=re.DOTALL)
    if match:
        text = match.group(0)
    return json.loads(text)
