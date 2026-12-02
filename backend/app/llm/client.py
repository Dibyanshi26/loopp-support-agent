import json
import re

from openai import OpenAI

from app.config import settings

_client = OpenAI(api_key=settings.openai_api_key)


def chat(
    model: str,
    messages: list[dict],
    max_completion_tokens: int = 500,
    reasoning_effort: str | None = None,
) -> str:
    """Minimal chat-completion call shared by the RAG pipeline.

    Phase 7 wraps this with retries, timeouts, provider fallback, and cost
    tracking — every module should call through here (not the OpenAI SDK
    directly) so that wrapping only has to happen in one place later.
    """
    kwargs: dict = {
        "model": model,
        "messages": messages,
        "max_completion_tokens": max_completion_tokens,
    }
    if reasoning_effort is not None:
        kwargs["reasoning_effort"] = reasoning_effort

    response = _client.chat.completions.create(**kwargs)
    return response.choices[0].message.content or ""


def embed(text: str) -> list[float]:
    response = _client.embeddings.create(input=[text], model=settings.embedding_model)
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
