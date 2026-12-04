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

## 2026-12-01 — Phase 1: knowledge base and mock data
- Concepts learned:
  - RAG (retrieval-augmented generation) needs the agent to answer from *real retrieved text*, not general knowledge — since Nimbus Cloud is fictional (per D6), that source text has to be deliberately authored, not found. The KB docs aren't config or boilerplate; they're the actual "ground truth" the agent is graded against.
  - Deliberate corpus edge cases are what make retrieval and guardrails testable at all: a document that differs by tier (forces correct tier-specific retrieval, not just topic-matching), a superseded older version of a doc (tests that ingestion/retrieval prefers current over outdated), and a topic with zero coverage (on-premise/self-hosted deployment — tests that the agent escalates instead of inventing an answer).
  - Mock customer identity fields should include a deliberately unverifiable record (`cust_008`, PIN is `null`/locked) — this is what will later prove the agent actually enforces "must verify identity before account actions" as a hard gate, not just a prompt suggestion.
- What was built (files):
  - `backend/data/kb/` — 18 Markdown policy/guide docs for Nimbus Cloud, each with YAML frontmatter (`title`, `doc_type`, `tiers`, `effective_date`, `version`, `status`), cross-linked to each other, with clean heading structure and tables for tier-specific data (chosen deliberately — Phase 2's chunker will need to decide how to handle headings/tables without splitting them awkwardly).
  - `backend/data/seed/customers.json` — 8 mock customers covering: Pro/active (verified), Enterprise/active (SSO), Free, Pro/past_due, Pro/expired, Enterprise/cancelled (soft-delete window passed), Pro/trial, and one with identity verification permanently locked.
- Interview Qs + my answers:
  - Q: How did you make sure your eval and demo data cover the failure paths, not just the happy path? A: Each mock customer maps to a specific policy edge case — past_due blocks a clean refund, cancelled-over-60-days blocks it entirely, the locked customer forces an escalation instead of an answer, and the superseded doc tests that retrieval doesn't surface outdated policy. The data was designed backward from "what should fail and why," not just "what should succeed."
- Open questions:
  - Exact chunking strategy (fixed/recursive/structure-aware, size, overlap) is Phase 2 — these docs were written with clear heading hierarchy and tables specifically so that choice has real structure to work with.

## 2026-12-02 — Phase 2: ingestion and chunking
- Concepts learned:
  - Structure-aware chunking (split on `##` headings, recursive paragraph-split fallback only if a section is oversized) keeps tables and related sentences intact — verified directly: the `refund-policy` tier-comparison table came through as a single unbroken chunk.
  - A contextual header (`"{title} > {section_heading}"`) prepended before embedding is what lets an isolated chunk (e.g. a bare table row) still carry enough meaning to match a query that never repeats the document's own title.
  - **Vector similarity alone is not enough for grounding.** Smoke-tested query "How long is the refund window for an Enterprise customer?" against the ingested chunks by pure cosine similarity — the superseded (outdated) refund policy ranked *above* the current one (0.72 vs 0.65), because both documents are genuinely similar in wording. This is the exact failure the superseded-doc edge case was built to expose, and it's the concrete reason Phase 3 needs metadata filtering (`status = 'current'`) layered on top of similarity search, not just a theoretical justification.
  - Idempotent re-ingestion via content hashing (sha256 of the raw file) — confirmed by running `ingest.py` twice; the second run reported 0 new/updated chunks across all 18 docs.
- What was built (files):
  - `backend/app/db.py` — psycopg connection helper with pgvector type registration
  - `backend/app/rag/chunking.py` — structure-aware chunker (500-token cap, 50-token overlap on fallback splits)
  - `backend/scripts/schema.sql` — `documents` + `chunks` tables, HNSW index on `embedding`, GIN index on a generated `tsv` column for full-text search
  - `backend/scripts/ingest.py` — idempotent ingestion: parses frontmatter, chunks, embeds (OpenAI `text-embedding-3-small`, verified current via live docs before use), upserts
- Interview Qs + my answers:
  - Q: What happens with tables or lists split across chunks? A: They mostly don't get split — structure-aware chunking keeps each `##` section (where our tables live) as one chunk as long as it's under the token cap, which held true for every doc here (max chunk was 172 tokens, well under the 500 cap). If a section with a table ever exceeded the cap, the paragraph-boundary fallback could still cut inside a table, since it splits on blank lines, not table boundaries — a known limitation, not yet handled.
- Open questions:
  - How exactly will Phase 3 filter out superseded/wrong-tier chunks — before the vector search (SQL `WHERE`) or by re-ranking after? To be decided in Phase 3.

## 2026-12-02 — Phase 3: retrieval, grounding, escalation
- Concepts learned:
  - Bi-encoder (Phase 2's embeddings) vs cross-encoder (a true reranker): a bi-encoder embeds the query and each chunk *independently*, so it can only judge general topical closeness; a cross-encoder feeds the query and one candidate *together*, so it can judge fine-grained relevance — but can't be precomputed, which is why reranking is always a second pass over a small shortlist, never the whole corpus.
  - Metadata filtering (status/tier) has to happen *before* ranking, not after — this is what actually fixes the superseded-doc problem found in Phase 2, not a better similarity metric.
  - A similarity threshold has a real precision limit: calibrated empirically against our own corpus and found two genuinely different cases (a colloquial in-scope question at 0.447, an out-of-scope-but-adjacent question at 0.431) sitting too close together for any single cutoff to separate. The fix isn't a cleverer threshold — it's accepting the cheap filter only catches the clear-cut cases, and deferring the fine distinction to a check that looks at the actual drafted answer (groundedness/sufficiency), not just the query.
  - "Grounded" and "sufficient" are different properties of an answer: an honest "the policy doesn't cover this" is fully grounded (no invented claims) but not sufficient (doesn't resolve the customer's question) — both need to hold for an answer to go out, otherwise escalate.
  - Newer reasoning-capable models can consume a *variable* number of reasoning tokens from the same budget as the visible output — confirmed directly via `usage.completion_tokens_details`, not assumed. `reasoning_effort="none"` was the fix for mechanical, non-deliberative tasks (reranking, groundedness checks) — see `docs/DEBUG.md`.
- What was built (files):
  - `app/llm/client.py` — minimal shared chat/embed wrapper plus a `parse_json_response()` helper that strips markdown fences before parsing (models don't reliably return bare JSON even when asked to)
  - `app/rag/retrieve.py` — hybrid search (vector + full-text) fused via Reciprocal Rank Fusion, filtered to `status='current'` and the customer's tier
  - `app/rag/rerank.py` — LLM-as-reranker (small model, `reasoning_effort="none"`)
  - `app/rag/answer.py` — drafts a tier-aware answer with citations
  - `app/rag/verify.py` — groundedness + sufficiency check
  - `app/guardrails/scope.py` — cheap similarity pre-filter (threshold 0.40, empirically calibrated)
  - `app/rag/pipeline.py` — orchestrates the full flow; `scripts/demo_rag.py` proves all 4 required scenarios
  - Verified current OpenAI chat model IDs live (`gpt-6.2-sol` for large/reasoning, `gpt-6-luna` for small/cheap) rather than from memory — lineup had moved on substantially since training data
- Interview Qs + my answers:
  - Q: How did you pick your confidence thresholds, and what are the false-positive/false-negative costs of escalation? A: Calibrated the similarity pre-filter empirically against four representative query types rather than guessing a number. The two-layer design (cheap filter + groundedness/sufficiency check) exists because a false negative (confidently answering wrong or incomplete) is worse for a support agent than a false positive (escalating something a human could've answered) — so the system is deliberately biased toward escalating when in doubt, at the cost of occasionally escalating answers that were actually fine.
- Open questions:
  - Groundedness/sufficiency verdicts showed observed run-to-run variance on borderline-completeness answers (same query, same tier, different verdict across runs) — a real characteristic of LLM-based judgment. Phase 7's resilience work could revisit this (e.g. a second opinion on ambiguous verdicts) if time allows; not fixed now, logged as a known trade-off in `docs/DECISIONS.md` (D9).

## 2026-12-03 — Phase 4: tools and the LangGraph agent
- Concepts learned:
  - A ReAct tool-calling loop (`create_react_agent`) gives an LLM full freedom to choose *which* tools to call and in what order — which means business rules cannot live only in the system prompt, since the LLM is free to ignore or reorder prompt instructions. Verified this directly: across runs the LLM sometimes skipped straight from `verify_identity` to `execute_action`, bypassing `get_subscription`/`fetch_tier_docs` entirely, even though the prompt said to call them. The identity gate only held because it's enforced *inside* the tool functions (checking `session.verified`), not because the LLM reliably followed instructions.
  - A closure-based session object (`AgentSession`, captured by each tool at build time) is a simpler way to share per-conversation state across tool calls than wiring LangGraph's own state-injection — each tool just reads/writes the same Python object, no special annotations needed.
  - Prompt instructions are still useful even when they aren't hard guarantees — adding "always call get_subscription after verify_identity" made the full required tool chain (identity → subscription → docs → action) reliably visible for the demo, even though the real enforcement is the code-level gate, not the instruction.
- What was built (files):
  - `app/tools/customers.py`, `app/tools/actions.py` (refund/plan/ticket/API-key/trial policy logic, mirroring the Phase 1 KB docs), `app/tools/tool_defs.py` (the 5 tools, each enforcing the identity gate independently)
  - `app/agent/session.py`, `app/agent/prompts.py`, `app/agent/graph.py` (hybrid LangGraph agent — see D10)
  - `scripts/demo_agent.py` — 3 scenarios: full refund chain (verify → subscription → RAG docs w/ citations → policy-validated action → confirmation), wrong-PIN refusal, and a permanently-locked account escalating via `escalate_to_human` rather than guessing
- Interview Qs + my answers:
  - Q: What stops the LLM from calling execute_action before verifying identity? A: Not the prompt — the tool itself. `execute_action`, `get_subscription`, and `fetch_tier_docs` all check `session.verified` at the start of their implementation and return a refusal if it's false, regardless of what the LLM decided to call or why. Verified this with a wrong-PIN scenario: the LLM never even got a chance to attempt the refund, because `session.verified` stayed `False`.
  - Q: What if a tool returns garbage? A: Not yet hardened — Phase 7 covers tool-failure handling (retry once, then degrade or escalate). Right now a malformed tool result would just flow into the LLM's next reasoning step as-is.
- Open questions:
  - The agent's tool-call ordering isn't fully deterministic (LLM-driven), which is fine functionally (the gate still holds) but means the demo's exact tool sequence can vary slightly run to run — mitigated with explicit prompt guidance, not eliminated.

## 2026-12-03 — Phase 5: streaming protocol and chat UI
- Concepts learned:
  - `EventSource` can't POST, so a chat endpoint that needs to send a message body has to use `fetch` + manual `ReadableStream` parsing instead — SSE itself is just a text format (`data: {...}\n\n`), not tied to any one browser API.
  - LangGraph's `.stream(stream_mode=["updates","messages"])` gives two complementary views of the same execution: `updates` yields each node's *completed* state (clean for emitting fully-formed `tool_call`/`tool_result` events), while `messages` yields token-level deltas (needed for streaming the final answer word-by-word). Using only one mode would force a trade-off between "clean tool events" and "live token streaming."
  - Next.js 16's Cache Components feature treats `Math.random()` evaluated during a Client Component's initial render as a prerendering hazard (the random value would get "baked in"), even though this app isn't actually using static prerendering in any meaningful way yet — found this directly from a dev-server error, not anticipated in advance. Fixed by generating the session ID inside a `useEffect` (client-only, post-mount) instead of a `useRef` initializer.
- What was built (files):
  - `app/events.py` — typed `Event` model (`type`, `turn_id`, `ts`, `seq`, `data`)
  - `app/chat.py` — converts LangGraph's stream output into our typed events; in-memory per-session store (Phase 9 replaces this with Postgres-backed memory)
  - `POST /chat/stream` in `app/main.py` — SSE endpoint
  - `frontend/lib/sseClient.ts` — the fetch+ReadableStream SSE parser; `frontend/lib/events.ts` — TypeScript types mirroring `events.py`
  - `frontend/components/Chat.tsx`, `StepStatus.tsx` — chat UI with live step chips, token-by-token streaming, citations, escalation banner
- Interview Qs + my answers:
  - Q: How do you handle the client disconnecting mid-stream? A: Not yet hardened — right now the backend generator keeps running server-side even if the client vanishes (FastAPI's `StreamingResponse` doesn't automatically cancel the generator on disconnect in every case). This is a real gap to revisit in Phase 7 (resilience).
- Open questions: none new — verified the backend SSE pipeline directly via curl (full event sequence in order), and the frontend builds/renders/type-checks cleanly, but the actual click-through browser test still needs to happen (handed to the user, since I can't interact with a browser directly).

## 2026-12-03 — Phase 6: observability drawer
- Concepts learned:
  - A span is one measured unit of work (one LLM call, one tool call) with a start/end time and whatever metadata matters (model, tokens, cost); a trace is the ordered collection of spans for one turn; totals (latency/tokens/cost) are then just aggregates over that collection — nothing more exotic is needed for a single-turn drawer.
  - The main agent's own LLM calls (tool-selection, reasoning) happen through LangChain's `ChatOpenAI`, which is a *separate* code path from the RAG pipeline's direct OpenAI calls (`app/llm/client.py`) — capturing both required two different mechanisms (a shared tracer module, plus a LangChain callback handler for the agent's calls specifically). Missing either one would have badly undercounted cost, since the agent's own reasoning calls turned out to be the larger share of tokens for a typical multi-tool-call turn.
  - `contextvars` are the textbook-correct tool for "current request" implicit state in async Python, but they deliberately isolate context across thread hops — which made them actively wrong here, since FastAPI dispatches a streaming sync generator's steps through a threadpool. Verified this failure directly (spans came back empty) before concluding a plain global was actually the right fix, not a hack — confirmed by testing the real execution path, not just a direct function call.
  - LangChain's streaming vs non-streaming chat calls expose token usage differently: non-streaming puts it on `response.llm_output`; streaming leaves that `None` and puts usage on the final message's `usage_metadata` instead. Found this directly by comparing `.invoke()` vs `.stream()` output side by side, not assumed.
- What was built (files):
  - `app/observability/pricing.py` — verified live pricing for all 3 models in use (not from memory)
  - `app/observability/tracer.py` — span recording + per-turn summarize()
  - `app/observability/langchain_callback.py` — captures the agent's own LLM calls specifically
  - Instrumented `app/llm/client.py` (every chat/embed call), `app/tools/tool_defs.py` (every tool call), `app/agent/graph.py` (the callback handler)
  - `trace_span` event added to the SSE protocol; `frontend/components/ObservabilityDrawer.tsx` renders it as a collapsible per-turn summary + span table
- Interview Qs + my answers:
  - Q: How accurate is your cost estimate? A: As accurate as the pricing table is current (checked live, dated in the file) and as complete as the span coverage is — every actual OpenAI call in this turn is captured (agent reasoning, rerank, draft, verify, embedding), so for this project it's a real sum, not a rough estimate. It would under-count if a future code path called the OpenAI SDK directly instead of going through `app/llm/client.py` or the traced `ChatOpenAI` instance.
- Open questions:
  - The tracer's plain-global design (see `docs/DEBUG.md`) is explicitly not safe for concurrent requests — fine for this demo's scale, but would need a real per-request-scoped store before handling simultaneous conversations reliably.

## 2026-12-04 — Phase 7 (resilience) and Phase 8/9 (voice + shared memory), compressed for the submission deadline
- Concepts learned:
  - A chaos flag that's consumed ("one-shot") the moment it's checked, rather than toggled on/off persistently, makes it trivial to prove *recovery* in a demo: trigger it, watch the system retry/fall back/escalate once, then behave normally again — no manual reset step needed.
  - Same-vendor model-size fallback (large model fails -> retry on the small model) is a legitimate resilience pattern even without a second LLM vendor — it's not as strong a guarantee as true cross-vendor failover, but it's a real, testable degraded-service path, not just a fallback that exists on paper.
  - Voice's hard constraint on testability: I can verify the entire *server-side* pipeline (STT connection, transcript accuracy, agent reasoning on a transcribed message, TTS synthesis) without a browser, by feeding Deepgram's own TTS output back into our STT as a stand-in for a microphone. What I categorically cannot verify myself is anything that happens in the browser — mic permission flows, AudioWorklet downsampling correctness, playback scheduling, and the actual *feel* of interruption latency. That split matters for what "done" can honestly mean before the user tests it live.
  - Extracting the session store into its own module (`app/sessions.py`), used identically by both the chat (SSE) and voice (WebSocket) handlers, turned "shared memory between chat and voice" (Phase 9) from a separate feature into a natural consequence of a clean refactor — the two transports were already going to need the same session/identity state either way.
- What was built (files):
  - Phase 7: `app/chaos.py`, resilience wrapped into `app/llm/client.py` and `app/agent/graph.py`, retry-then-escalate in `app/tools/tool_defs.py`'s `execute_action`, `frontend/components/ChaosPanel.tsx`
  - Phase 8/9: `app/sessions.py` (shared store), `app/voice/deepgram_stt.py`, `deepgram_tts.py`, `handler.py` (the WebSocket orchestration), `frontend/public/audio-worklets/pcm-downsampler.js`, `frontend/components/VoicePanel.tsx`, `scripts/test_voice_ws.py` (the self-test)
- Interview Qs + my answers:
  - Q: Walk me through the barge-in flow. A: While the agent's audio is playing, the client continuously samples mic volume via an `AnalyserNode`; several consecutive loud frames (not just one, to avoid a cough or noise spike) trigger an immediate local `source.stop()` (so the user never hears more than a beat of lag) and send `{"type":"interrupt"}` to the server. The server marks that turn's ID as interrupted; if the agent/TTS work for that turn hasn't finished yet, it checks that flag before sending `agent_text` or `audio` and discards the result instead of sending stale content — so the assistant's turn never gets added to conversation memory if the user never actually heard it.
  - Q: What happens if the STT connection drops? A: Not hardened yet — this is a known gap, logged as a limitation rather than silently left unaddressed.
- Open questions:
  - The full voice pipeline's browser-side behavior (mic capture, playback, actual interruption feel) is unverified by me — genuinely needs the user's own microphone and browser to confirm.
  - Session store is in-memory only, not Postgres-backed — won't survive a server restart. Acceptable for a same-day demo, not production-grade.

## 2026-12-04 — Voice, continued: real bugs from live testing, latency tracing, and streaming TTS
- Concepts learned:
  - Two "not working" reports in one session turned out to have the same underlying cause shape: a design choice that was fine in isolation became wrong once a real speaker/microphone/real user was in the loop. The acoustic feedback loop (mic hearing the agent's own voice) and the audio playback failure (a suspended `AudioContext`) were both things no amount of server-side self-testing could have caught, since the self-test feeds bytes directly, never through an actual browser's audio stack or a real room.
  - Asked to add latency instrumentation, the existing Phase 6 observability infrastructure (span + summarize()) was directly reusable for voice with almost no new code — the real gap was that voice-specific stages (STT wait, TTS synthesis) weren't wrapped in spans yet, not that a new system was needed.
  - A "latency problem" can have more than one cause stacked on top of each other: here it was ~15-17s of sequential agent tool-calling *and* ~9-11s of batch TTS synthesis, and they needed two different fixes (a spoken filler phrase for the first, switching to streaming delivery for the second) — fixing only one would have left the turn still feeling broken.
  - Asked directly to verify a claim against documentation rather than trust my own measurement or a user-supplied comparison table at face value: did so twice in this session (Flux vs Nova-3, and batch vs streaming TTS) by fetching Deepgram's actual docs/benchmarks before writing any code or making a recommendation — in both cases the docs supported the switch, but the discipline of checking first (rather than pattern-matching on "sounds plausible") is the actual lesson, not just the specific numbers.
  - Raw PCM audio streamed in chunks needs fundamentally different client-side handling than a complete audio file: `decodeAudioData` only works on self-contained container formats (mp3, wav) with a full file to parse, not partial raw samples — chunked PCM has to be manually converted to `Float32Array` and scheduled gaplessly via Web Audio's own clock (`AudioContext.currentTime` + a running cursor), not decoded.
- What was built/fixed (files):
  - `frontend/components/VoicePanel.tsx`: muted mic->server forwarding while "speaking" (fixes the feedback loop); `audioContext.resume()` + surfaced errors instead of silently swallowed ones (fixes silent audio failure); gapless PCM chunk scheduling (`playPCMChunk`, `nextPlayTimeRef`, `scheduledSourcesRef`) replacing single-blob decode for the main response
  - `app/voice/handler.py`: per-turn tracing (reusing `app/observability/tracer.py`), a spoken filler phrase fired concurrently with agent processing (not blocking it), switched the main response from batch REST TTS to streaming WebSocket TTS
  - `app/voice/deepgram_tts.py`: added `DeepgramTTSStream`, verified directly against Deepgram's actual streaming TTS protocol docs before writing it
- Interview Qs + my answers:
  - Q: Why does a filler phrase matter if you're also fixing the real latency? A: They solve different parts of the same problem. Streaming TTS fixed the *delivery* side (stop making the user wait for a complete file) but the agent's own reasoning (multiple sequential tool calls) still genuinely takes 15+ seconds — no amount of TTS optimization changes that. The filler phrase is what makes *that* wait feel intentional rather than broken, by giving audible feedback within ~1.5 seconds that the question was received and is being worked on.
  - Q: Why can't you just decode each PCM chunk with decodeAudioData like the filler phrase? A: `decodeAudioData` parses a complete, self-contained audio file (it needs to see the file's header/structure to know how to interpret the bytes) — a raw PCM chunk from a stream has no such structure, it's just samples. The fix is to interpret the bytes directly as 16-bit integers, convert to the float range Web Audio expects, and build an `AudioBuffer` by hand.
- Open questions: none new — both fixes verified as far as I can without a live browser/speaker; the user's live retest is still the real test.
