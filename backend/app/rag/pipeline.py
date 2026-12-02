from dataclasses import dataclass

from app.guardrails.scope import is_in_scope
from app.rag.answer import draft_answer
from app.rag.rerank import llm_rerank
from app.rag.retrieve import hybrid_search
from app.rag.verify import check_grounded


@dataclass
class AnswerResult:
    status: str  # "answered" or "escalated"
    text: str | None = None
    citations: list[str] | None = None
    reason: str | None = None


def answer_question(query: str, tier: str) -> AnswerResult:
    """The full Phase 3 pipeline: retrieve -> cheap scope pre-filter -> LLM
    rerank -> draft an answer -> groundedness check -> answer or escalate.
    """
    candidates = hybrid_search(query, tier)

    if not is_in_scope(candidates):
        return AnswerResult(
            status="escalated",
            reason="No sufficiently relevant policy found for this question.",
        )

    reranked = llm_rerank(query, candidates, top_k=5)
    draft = draft_answer(query, reranked, tier=tier)
    grounded, reason = check_grounded(draft)

    if not grounded:
        return AnswerResult(
            status="escalated",
            reason=f"Draft answer failed the groundedness check: {reason}",
        )

    return AnswerResult(
        status="answered",
        text=draft.text,
        citations=[f"{c.doc_id} > {c.section_heading}" for c in draft.citations],
    )
