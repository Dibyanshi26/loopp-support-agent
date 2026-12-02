from dataclasses import dataclass

from app.config import settings
from app.llm.client import chat
from app.rag.retrieve import Candidate

ANSWER_PROMPT = """You are a Nimbus Cloud customer support agent. This customer is on the \
**{tier}** tier. Answer their question using ONLY the excerpts below — never use outside \
knowledge, and never guess at something the excerpts don't state. If an excerpt covers multiple \
tiers (e.g. a comparison table), answer specifically for the customer's own tier ({tier}) rather \
than listing every tier. If the excerpts don't fully answer the question, say so honestly rather \
than filling in the gap.

Customer's question: {query}

Excerpts:
{excerpts}

Write a concise, friendly answer. After each claim, cite the excerpt it came from like [1], [2], \
matching the excerpt numbers below.
"""


@dataclass
class DraftAnswer:
    text: str
    citations: list[Candidate]


def draft_answer(query: str, candidates: list[Candidate], tier: str) -> DraftAnswer:
    excerpts = "\n\n".join(
        f"[{i + 1}] ({c.doc_id} > {c.section_heading}) {c.content}"
        for i, c in enumerate(candidates)
    )
    text = chat(
        model=settings.llm_model_large,
        messages=[
            {
                "role": "user",
                "content": ANSWER_PROMPT.format(query=query, excerpts=excerpts, tier=tier),
            }
        ],
        max_completion_tokens=400,
    )
    return DraftAnswer(text=text, citations=candidates)
