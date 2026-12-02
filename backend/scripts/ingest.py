import hashlib
import sys
from pathlib import Path

import yaml
from openai import OpenAI

from app.config import settings
from app.db import get_connection
from app.rag.chunking import build_embedded_text, chunk_markdown_doc

KB_DIR = Path(__file__).resolve().parent.parent / "data" / "kb"
SCHEMA_PATH = Path(__file__).resolve().parent / "schema.sql"
BACKEND_DIR = Path(__file__).resolve().parent.parent


def parse_frontmatter(raw: str) -> tuple[dict, str]:
    if not raw.startswith("---"):
        raise ValueError("Missing YAML frontmatter")
    _, frontmatter_raw, body = raw.split("---", 2)
    frontmatter = yaml.safe_load(frontmatter_raw)
    return frontmatter, body.strip() + "\n"


def ensure_schema(conn) -> None:
    conn.execute(SCHEMA_PATH.read_text())


def embed_batch(client: OpenAI, texts: list[str]) -> list[list[float]]:
    response = client.embeddings.create(input=texts, model=settings.embedding_model)
    return [item.embedding for item in response.data]


def ingest_doc(conn, client: OpenAI, path: Path) -> dict:
    raw = path.read_text()
    frontmatter, body = parse_frontmatter(raw)
    doc_id = path.stem
    content_hash = hashlib.sha256(raw.encode()).hexdigest()

    existing = conn.execute(
        "SELECT content_hash FROM documents WHERE doc_id = %s", (doc_id,)
    ).fetchone()
    if existing and existing[0] == content_hash:
        return {"doc_id": doc_id, "status": "unchanged", "chunk_count": 0, "token_counts": []}

    chunks = chunk_markdown_doc(body)
    embedded_texts = [build_embedded_text(frontmatter["title"], c) for c in chunks]
    embeddings = embed_batch(client, embedded_texts)

    conn.execute("DELETE FROM chunks WHERE doc_id = %s", (doc_id,))
    conn.execute(
        """
        INSERT INTO documents
            (doc_id, title, doc_type, tiers, effective_date, version, status, source_path, content_hash)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (doc_id) DO UPDATE SET
            title = EXCLUDED.title,
            doc_type = EXCLUDED.doc_type,
            tiers = EXCLUDED.tiers,
            effective_date = EXCLUDED.effective_date,
            version = EXCLUDED.version,
            status = EXCLUDED.status,
            source_path = EXCLUDED.source_path,
            content_hash = EXCLUDED.content_hash,
            ingested_at = now()
        """,
        (
            doc_id,
            frontmatter["title"],
            frontmatter["doc_type"],
            frontmatter["tiers"],
            frontmatter["effective_date"],
            frontmatter["version"],
            frontmatter["status"],
            str(path.relative_to(BACKEND_DIR)),
            content_hash,
        ),
    )

    for i, (chunk, embedded_text, embedding) in enumerate(
        zip(chunks, embedded_texts, embeddings)
    ):
        conn.execute(
            """
            INSERT INTO chunks
                (doc_id, chunk_index, section_heading, content, embedded_text,
                 token_count, tiers, status, embedding)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                doc_id,
                i,
                chunk.section_heading,
                chunk.content,
                embedded_text,
                chunk.token_count,
                frontmatter["tiers"],
                frontmatter["status"],
                embedding,
            ),
        )

    return {
        "doc_id": doc_id,
        "status": "ingested",
        "chunk_count": len(chunks),
        "token_counts": [c.token_count for c in chunks],
    }


def main() -> None:
    if not settings.openai_api_key:
        print("ERROR: OPENAI_API_KEY is not set in .env — cannot generate embeddings.", file=sys.stderr)
        sys.exit(1)

    client = OpenAI(api_key=settings.openai_api_key)
    conn = get_connection()
    ensure_schema(conn)

    md_files = sorted(KB_DIR.glob("*.md"))
    print(f"Found {len(md_files)} documents in {KB_DIR}\n")

    total_chunks = 0
    all_token_counts: list[int] = []
    for path in md_files:
        result = ingest_doc(conn, client, path)
        if result["status"] == "unchanged":
            print(f"  = {result['doc_id']}: unchanged, skipped")
        else:
            total_chunks += result["chunk_count"]
            all_token_counts.extend(result["token_counts"])
            print(f"  + {result['doc_id']}: {result['chunk_count']} chunks")

    print(f"\nIngested {total_chunks} new/updated chunks across {len(md_files)} documents.")
    if all_token_counts:
        print(
            f"Chunk size (tokens) — min: {min(all_token_counts)}, "
            f"max: {max(all_token_counts)}, "
            f"avg: {sum(all_token_counts) / len(all_token_counts):.0f}"
        )

    conn.close()


if __name__ == "__main__":
    main()
