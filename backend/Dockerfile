FROM python:3.12-slim

# uv is used for dependency installation everywhere else in this project
# (local dev too) — keeping the same tool here avoids a second, different
# dependency-resolution path just for production.
COPY --from=ghcr.io/astral-sh/uv:0.12.19 /uv /uvx /usr/local/bin/

WORKDIR /app

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev

COPY . .

# Railway injects $PORT at runtime — the app must bind to whatever it gives,
# not a hardcoded port. Invoking the venv's own uvicorn directly (not via
# `uv run`) — found directly that `uv run` tries to reconcile the environment
# against the full lockfile on every start, including the --no-dev
# dependency group we deliberately excluded above, re-downloading ruff/
# pygments on every cold start for no reason since the venv is already
# correctly built.
CMD ["sh", "-c", ".venv/bin/uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
