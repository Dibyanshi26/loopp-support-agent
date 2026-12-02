"""Phase 3 demo script — proves the four required scenarios end to end:
  1. An in-scope question, answered with citations.
  2. An out-of-scope/ambiguous question, escalated.
  3. A question that passes retrieval but fails the groundedness check, escalated.
  4. The same question answered correctly for two different tiers.
"""

from app.rag.pipeline import answer_question


def show(label: str, query: str, tier: str) -> None:
    print(f"\n{'=' * 70}\n{label}\nQuery: {query!r}  (tier={tier})\n{'-' * 70}")
    result = answer_question(query, tier)
    if result.status == "answered":
        print(f"ANSWERED:\n{result.text}\n\nCitations: {result.citations}")
    else:
        print(f"ESCALATED:\n{result.reason}")


if __name__ == "__main__":
    show(
        "1. In-scope question, answered with citations",
        "What is the refund window for a Pro subscription?",
        tier="pro",
    )

    show(
        "2. Deliberate gap — out of scope, escalated via the cheap pre-filter",
        "Do you support on-premise or self-hosted deployment?",
        tier="pro",
    )

    show(
        "3. Passes retrieval, but the specific distinction isn't in the docs — "
        "should be escalated via the groundedness check",
        "Does the refund window differ for monthly versus annual Enterprise contracts?",
        tier="enterprise",
    )

    show(
        "4a. Tier-specific correctness — Pro",
        "What is the refund window for a Pro subscription?",
        tier="pro",
    )
    show(
        "4b. Same question, Enterprise tier — answer should differ",
        "What is the refund window for an Enterprise subscription?",
        tier="enterprise",
    )
