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
- Interview Qs + my answers: (to be filled in as we build the actual Phase 0 code — docker-compose, FastAPI `/health`, Next.js scaffold — since those give something concrete to be questioned on)
- Open questions:
  - Revisit D3 if Anthropic account access comes back before submission — would a real second LLM vendor be worth adding given remaining time?
  - Need to verify current OpenAI model IDs and pricing before hardcoding anything into config (not done from memory, per CLAUDE.md §0.3).
