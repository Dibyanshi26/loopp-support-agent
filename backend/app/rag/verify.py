from app.config import settings
from app.llm.client import chat, parse_json_response
from app.rag.answer import DraftAnswer

VERIFY_PROMPT = """You are fact-checking a customer support answer against its sources.

Answer to check:
{answer}

Sources it was supposed to be based on:
{sources}

Check TWO things:
1. Grounded: is every claim in the answer actually supported by the sources — no invented \
specifics, no distinctions the sources don't actually make?
2. Sufficient: does the answer actually resolve the customer's question, rather than mostly \
telling them the policy doesn't cover it? An honest "the policy doesn't address this" is \
grounded, but NOT sufficient — the customer still needs a human to help.

Respond with ONLY JSON:
{{"grounded": true or false, "sufficient": true or false, "reason": "short explanation"}}
"""


def check_grounded(draft: DraftAnswer) -> tuple[bool, str]:
    """Secondary verification check: does the drafted answer actually say only
    what its cited sources support? This is a different question than retrieval
    similarity — a chunk can be the *most similar* one available and the answer
    can still overreach it (e.g. inventing a monthly-vs-annual distinction the
    source never makes).
    """
    sources = "\n\n".join(
        f"({c.doc_id} > {c.section_heading}) {c.content}" for c in draft.citations
    )
    raw = chat(
        model=settings.llm_model_small,
        messages=[
            {"role": "user", "content": VERIFY_PROMPT.format(answer=draft.text, sources=sources)}
        ],
        max_completion_tokens=400,
        # "none" forces 0 reasoning tokens — "low" was tried first, but it
        # consumes a *variable* number of reasoning tokens from the same
        # budget as the visible output, and occasionally used the entire
        # budget on reasoning alone (finish_reason="length", empty content).
        # "none" is reliable for this fairly mechanical check.
        reasoning_effort="none",
    )
    try:
        result = parse_json_response(raw)
        passed = bool(result["grounded"]) and bool(result["sufficient"])
        return passed, str(result.get("reason", ""))
    except (ValueError, KeyError, TypeError):
        # Fail safe: if the verdict can't be parsed, don't trust the answer.
        return False, "Could not parse the groundedness check's output."
