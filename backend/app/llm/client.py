import json
import re

from openai import OpenAI

from app.config import settings
from app.observability.pricing import estimate_cost
from app.observability.tracer import span

_client = OpenAI(api_key=settings.openai_api_key)


def chat(
    model: str,
    messages: list[dict],
    max_completion_tokens: int = 500,
    reasoning_effort: str | None = None,
) -> str:
    """Minimal chat-completion call shared by the RAG pipeline.

    Phase 7 wraps this with retries, timeouts, provider fallback — every
    module should call through here (not the OpenAI SDK directly) so that
    wrapping only has to happen in one place later. Every call records a
    trace span with real token usage and cost, not an estimate.
    """
    kwargs: dict = {
        "model": model,
        "messages": messages,
        "max_completion_tokens": max_completion_tokens,
    }
    if reasoning_effort is not None:
        kwargs["reasoning_effort"] = reasoning_effort

    with span("llm_call", model=model) as rec:
        response = _client.chat.completions.create(**kwargs)
        rec["tokens_in"] = response.usage.prompt_tokens
        rec["tokens_out"] = response.usage.completion_tokens
        rec["cost"] = estimate_cost(model, rec["tokens_in"], rec["tokens_out"])
        return response.choices[0].message.content or ""


def embed(text: str) -> list[float]:
    with span("embedding", model=settings.embedding_model) as rec:
        response = _client.embeddings.create(input=[text], model=settings.embedding_model)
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
