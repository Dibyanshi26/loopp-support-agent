import psycopg
from pgvector.psycopg import register_vector

from app.config import settings


def get_connection() -> psycopg.Connection:
    conn = psycopg.connect(settings.database_url, autocommit=True)
    # register_vector requires the `vector` type to already exist in this
    # database — on a genuinely fresh database (confirmed directly against
    # a new Neon project) it doesn't yet, since schema.sql's CREATE
    # EXTENSION only runs later, inside ingest.py's ensure_schema(). This
    # was masked locally because our docker-compose database had the
    # extension created manually during earlier testing. Idempotent, so
    # safe to run on every connection.
    conn.execute("CREATE EXTENSION IF NOT EXISTS vector;")
    register_vector(conn)
    return conn
