from app.rag.retrieve import Candidate

# Calibrated empirically (2026-12-02) against our own corpus:
#   clearly in-scope, direct phrasing   -> top similarity 0.686
#   clearly in-scope, colloquial phrasing ("get my money back", no word
#     "refund" at all)                  -> top similarity 0.447
#   adjacent-but-uncovered question     -> top similarity 0.431
#   deliberate out-of-scope gap         -> top similarity 0.372
#   totally unrelated question          -> top similarity 0.077
#
# The colloquial in-scope case (0.447) and the adjacent-uncovered case (0.431)
# are too close together for any single threshold to separate reliably — a
# real precision limit of similarity-only scope detection, not a bug. 0.40
# is set low enough to admit naturally-phrased in-scope questions; this is a
# deliberate trade-off that lets a few borderline out-of-scope questions
# through the cheap filter, relying on the downstream groundedness/
# sufficiency check (see rag/verify.py) to catch those instead.
MIN_SIMILARITY_FOR_IN_SCOPE = 0.40


def is_in_scope(candidates: list[Candidate]) -> bool:
    """Cheap pre-filter: is there anything even remotely relevant to this query?

    This exists specifically so a clearly out-of-scope or unrelated question is
    rejected immediately, without spending an LLM call on reranking or drafting
    an answer that would just get caught by the (more expensive) groundedness
    check anyway.
    """
    if not candidates:
        return False
    return max(c.vector_score for c in candidates) >= MIN_SIMILARITY_FOR_IN_SCOPE
