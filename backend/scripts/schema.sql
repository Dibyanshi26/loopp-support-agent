CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS documents (
    doc_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    doc_type TEXT NOT NULL,
    tiers TEXT[] NOT NULL,
    effective_date DATE NOT NULL,
    version INT NOT NULL,
    status TEXT NOT NULL,
    source_path TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    ingested_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chunks (
    id BIGSERIAL PRIMARY KEY,
    doc_id TEXT NOT NULL REFERENCES documents (doc_id) ON DELETE CASCADE,
    chunk_index INT NOT NULL,
    section_heading TEXT NOT NULL,
    content TEXT NOT NULL,
    embedded_text TEXT NOT NULL,
    token_count INT NOT NULL,
    tiers TEXT[] NOT NULL,
    status TEXT NOT NULL,
    embedding VECTOR(1536) NOT NULL,
    tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', content)) STORED
);

CREATE INDEX IF NOT EXISTS chunks_embedding_hnsw_idx
    ON chunks USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS chunks_tsv_gin_idx
    ON chunks USING gin (tsv);

CREATE INDEX IF NOT EXISTS chunks_doc_id_idx
    ON chunks (doc_id);
