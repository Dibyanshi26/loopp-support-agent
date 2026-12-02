from app.config import settings
from app.llm.client import chat, parse_json_response
from app.rag.retrieve import Candidate

RERANK_PROMPT = """You are scoring how well each excerpt answers a customer's question.

Question: {query}

Excerpts:
{excerpts}

For EACH excerpt, output how relevant it is to answering the question, from 0 (irrelevant) to \
100 (directly answers it). Respond with ONLY a JSON array, no other text, like:
[{{"chunk_id": 123, "score": 85}}, {{"chunk_id": 456, "score": 10}}]
"""


def llm_rerank(query: str, candidates: list[Candidate], top_k: int = 5) -> list[Candidate]:
    """Re-score the retrieval shortlist by relevance using the small model, since
    bi-encoder similarity alone can't tell 'about the same topic' apart from
    'actually answers this question' (see the superseded-doc smoke test in
    Phase 2). Falls back to the original retrieval order if the model's output
    can't be parsed, rather than failing the whole request.
    """
    if not candidates:
        return []

    excerpts = "\n\n".join(
        f"[chunk_id={c.chunk_id}] {c.section_heading}: {c.content[:500]}" for c in candidates
    )
    raw = chat(
        model=settings.llm_model_small,
        messages=[{"role": "user", "content": RERANK_PROMPT.format(query=query, excerpts=excerpts)}],
        max_completion_tokens=500,
        reasoning_effort="none",
    )

    try:
        scores = {item["chunk_id"]: item["score"] for item in parse_json_response(raw)}
        ranked = sorted(candidates, key=lambda c: scores.get(c.chunk_id, 0), reverse=True)
    except (ValueError, KeyError, TypeError):
        ranked = candidates

    return ranked[:top_k]
