# Learning Log

## 2026-11-29/30 — Phase 0: Setup and confirmations
- Concepts learned:
  - `pgvector` is a Postgres *extension* (adds a `vector` column + similarity operators), not a separate database — this is why one Postgres can hold vectors, relational data, sessions and traces together, instead of running a dedicated vector DB alongside a normal one.
  - Why serverless function hosts (e.g. plain Vercel backend functions) don't work for this backend: WebSockets (voice) and SSE (chat) need long-lived connections, which serverless platforms typically cut off after a short timeout.
  - Multi-provider LLM fallback vs single-provider fallback: a second vendor makes a "provider is down" simulation genuinely realistic, but a single vendor can still satisfy a graceful-fallback requirement via retry-with-backoff plus stepping down to a cheaper/faster model in the same vendor.
  - Managed Postgres hosts can behave very differently for a long-running demo: Supabase's free tier pauses projects after about a week of inactivity (manual un-pause needed), which is a real risk for a live demo URL reviewed days after active work stops; Neon scales to zero but wakes automatically on a query.
- What was built (files):
  - Repo initialized (`loopp-support-agent`, public, on GitHub)
  - `.gitignore`, `README.md` (stub)
  - `docs/DECISIONS.md` (D1, D2, D-FE, D3, D3b, D4, D5, D6)
  - `docs/LEARNING_LOG.md` (this file)
- Interview Qs + my answers:
  - Q: Why Docker for local Postgres instead of installing it directly? A: `pgvector` is a C extension that must be compiled against a specific Postgres build — a bare-metal install risks a version mismatch with what Neon runs in prod ("works on my machine, breaks in prod"). The `pgvector/pgvector:pg17` image ships Postgres 17 + pgvector prebuilt and tested, matches Neon's supported version, avoids fighting over port 5432 with any other local Postgres service, and leaves zero trace on the system when torn down (`docker compose down -v`).
- Open questions:
  - Revisit D3 if Anthropic account access comes back before submission — would a real second LLM vendor be worth adding given remaining time?
  - Need to verify current OpenAI model IDs and pricing before hardcoding anything into config (not done from memory, per CLAUDE.md §0.3).

## 2026-12-01 — Phase 0: backend skeleton
- Concepts learned:
  - `uv init --app` defaults to a `src/<name>/` package layout meant for publishable libraries — had to strip that out and hand-build a flat `app/` package to match the repo layout in CLAUDE.md §4, since this backend is a deployed service, not a distributed package. Setting `[tool.uv] package = false` tells uv not to try to build/install this as an installable package (no `build-system` table needed).
  - `pydantic-settings` reads typed config straight from environment variables (and optionally an `.env` file) into a validated `Settings` object — this is what CLAUDE.md §8 means by "everything tunable lives in config/env, not scattered literals": one object, one place, type-checked at startup instead of `os.getenv()` calls scattered through the codebase.
  - CORS middleware is what allows the browser-based Next.js frontend (running on `localhost:3000`) to call this API (running on `localhost:8000`) at all — browsers block cross-origin requests by default unless the server explicitly allows the origin.
- What was built (files):
  - `backend/pyproject.toml` (uv-managed, `fastapi`, `uvicorn[standard]`, `pydantic-settings` as runtime deps; `ruff`, `pytest`, `pytest-asyncio`, `httpx` as dev deps)
  - `backend/app/config.py` (typed `Settings`, reads from repo-root `.env`)
  - `backend/app/main.py` (FastAPI app, CORS middleware, `GET /health`)
- Interview Qs + my answers: see above (Docker question carried over from Phase 0 decisions).
- Open questions: none new.

## 2026-12-01 — Phase 0: frontend scaffold (Phase 0 complete)
- Concepts learned:
  - `create-next-app`'s `--src-dir` flag nests routes under `src/app/` instead of a top-level `app/` — picked the no-`src/` layout to match CLAUDE.md §4's planned structure (`frontend/app/`, `frontend/components/`, `frontend/lib/` all siblings at the frontend root).
  - Next.js 16 regenerates an `AGENTS.md` file at dev-server startup independent of the scaffold-time CLI flag — it's gated by `agentRules` in `next.config.ts`, not just a one-time generation choice. Set `agentRules: false` to stop it, since `CLAUDE.md` already serves that purpose for the whole repo and a second, competing agent-instructions file inside `frontend/` would be confusing.
- What was built (files): `frontend/` — Next.js 16.4 (Turbopack), React 19.3, TypeScript, Tailwind 4.3, App Router, ESLint. Verified `pnpm dev` serves `200` on `http://localhost:3000`.
- Interview Qs + my answers:
  - Q: Why deploy the frontend and backend separately (Vercel + Railway) instead of one host? A: They have different hosting needs — Vercel is optimized for static/SSR Next.js builds with edge caching, while the backend needs a long-lived container for WebSocket/SSE connections, which Vercel's own serverless functions can't hold open. Separate deploys also mean each can scale, restart, and fail independently.
- Open questions: none new.
- **Phase 0 complete**: repo created, decisions D1–D6 logged, `.env.example` + `docker-compose.yml` verified (healthy DB, pgvector working), backend `/health` verified, frontend dev server verified.
