from dataclasses import dataclass

from app.db import get_connection
from app.llm.client import embed

RRF_K = 60


@dataclass
class Candidate:
    chunk_id: int
    doc_id: str
    section_heading: str
    content: str
    tiers: list[str]
    vector_score: float
    rrf_score: float


def hybrid_search(query: str, tier: str, top_k: int = 15, candidate_pool: int = 30) -> list[Candidate]:
    """Retrieve candidates via vector similarity + full-text search, fused with
    Reciprocal Rank Fusion (RRF). Filtered to current-status chunks applicable to
    the customer's tier — this is what keeps the superseded refund policy, and
    any tier-restricted doc like Security/SSO, out of consideration entirely.
    """
    query_embedding = embed(query)
    conn = get_connection()

    vector_rows = conn.execute(
        """
        SELECT id, doc_id, section_heading, content, tiers,
               1 - (embedding <=> %(emb)s::vector) AS score
        FROM chunks
        WHERE status = 'current' AND %(tier)s = ANY(tiers)
        ORDER BY embedding <=> %(emb)s::vector
        LIMIT %(pool)s
        """,
        {"emb": query_embedding, "tier": tier, "pool": candidate_pool},
    ).fetchall()

    fts_rows = conn.execute(
        """
        SELECT id, doc_id, section_heading, content, tiers,
               ts_rank(tsv, plainto_tsquery('english', %(q)s)) AS score
        FROM chunks
        WHERE status = 'current' AND %(tier)s = ANY(tiers)
              AND tsv @@ plainto_tsquery('english', %(q)s)
        ORDER BY score DESC
        LIMIT %(pool)s
        """,
        {"q": query, "tier": tier, "pool": candidate_pool},
    ).fetchall()
    conn.close()

    rows_by_id: dict[int, tuple] = {}
    rrf_scores: dict[int, float] = {}
    vector_score_by_id: dict[int, float] = {}

    for rank, row in enumerate(vector_rows):
        chunk_id = row[0]
        rows_by_id[chunk_id] = row
        vector_score_by_id[chunk_id] = row[5]
        rrf_scores[chunk_id] = rrf_scores.get(chunk_id, 0.0) + 1 / (RRF_K + rank + 1)

    for rank, row in enumerate(fts_rows):
        chunk_id = row[0]
        rows_by_id.setdefault(chunk_id, row)
        rrf_scores[chunk_id] = rrf_scores.get(chunk_id, 0.0) + 1 / (RRF_K + rank + 1)

    ranked_ids = sorted(rrf_scores, key=lambda cid: rrf_scores[cid], reverse=True)[:top_k]

    return [
        Candidate(
            chunk_id=cid,
            doc_id=rows_by_id[cid][1],
            section_heading=rows_by_id[cid][2],
            content=rows_by_id[cid][3],
            tiers=rows_by_id[cid][4],
            vector_score=vector_score_by_id.get(cid, 0.0),
            rrf_score=rrf_scores[cid],
        )
        for cid in ranked_ids
    ]
