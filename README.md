# Nimbus Cloud Support Agent

A fullstack customer support AI agent — streaming chat **and** live voice, sharing one brain —
built for Loopp's AI Engineer take-home assessment.

**Live demo:** https://frontend-mu-sooty-70vyl753dc.vercel.app
**Backend API:** https://loopp-support-agent-production.up.railway.app

The product inside the demo, **Nimbus Cloud**, is a fictional B2B SaaS company (Free / Pro /
Enterprise tiers) — a stand-in so the agent isn't role-playing as Loopp or any real company.

Try it with one of the seeded mock customers, e.g. **alice.chen@example.com**, PIN **4821**
(Pro, active). See [Mock data](#mock-data--test-scenarios) below for the rest.

---

## Table of contents

- [Architecture](#architecture)
- [How chat and voice share one brain](#how-chat-and-voice-share-one-brain)
- [RAG and chunking](#rag-and-chunking)
- [Grounding and escalation](#grounding-and-escalation)
- [Agent graph and tools](#agent-graph-and-tools)
- [Streaming protocol](#streaming-protocol)
- [Voice pipeline and interruption](#voice-pipeline-and-interruption)
- [Resilience](#resilience)
- [Observability](#observability)
- [Memory](#memory)
- [Mock data / test scenarios](#mock-data--test-scenarios)
- [Key trade-offs and what I'd do with more time](#key-trade-offs-and-what-id-do-with-more-time)
- [Local setup](#local-setup)
- [Environment variables](#environment-variables)
- [Project structure](#project-structure)

---

## Architecture

```
┌──────────────────────── Next.js (Vercel) ────────────────────────┐
│  Chat panel ──SSE (POST /chat/stream)──┐                         │
│  Voice mode ─WebSocket (/voice/ws)─────┤   Observability drawer  │
│  (mic → AudioWorklet → PCM16, waveform,│   (per-turn trace,      │
│   transcripts, barge-in)               │    latency, tokens, $)  │
└────────────────────────────────────────┼─────────────────────────┘
                                         ▼
┌──────────────────────── FastAPI (Railway) ───────────────────────┐
│  Session store (session_id shared by chat and voice)             │
│                                                                   │
│  LangGraph agent (ONE brain for both modes) — create_react_agent │
│   tools freely chosen by the LLM; business rules (identity gate, │
│   policy checks) enforced INSIDE the tools, not just the prompt  │
│                                                                   │
│  Tools: verify_identity · get_subscription · fetch_tier_docs ·   │
│         execute_action · escalate_to_human                        │
│  RAG: hybrid search (pgvector + Postgres FTS, RRF) → LLM rerank → │
│       draft → groundedness/sufficiency check → answer | escalate │
│  LLM client: timeouts · retries w/ backoff · same-vendor fallback │
│              · token/cost accounting                              │
│  Voice: Deepgram Flux STT → agent → Deepgram Aura-2 TTS (stream)  │
│  Chaos flags: simulate LLM timeout / 429 / tool failure            │
└───────────────────────────────┬───────────────────────────────────┘
                                ▼
              Postgres + pgvector (Neon): documents, chunks
```

**Core principle:** chat and voice are two *transports* into the same LangGraph agent — same
tools, same RAG pipeline, same identity gate, same session store. Chat renders the agent's
output as streamed text plus step chips; voice speaks it and shows live transcripts.

## How chat and voice share one brain

`app/sessions.py` keys a single in-memory store by `session_id`. The first time a session is
touched (by either `/chat/stream` or `/voice/ws`), it builds one `AgentSession` (identity/tier
state) and one LangGraph agent instance, and both transports read/write the same `messages`
list from then on. The frontend passes the *same* `session_id` to both — so verifying identity
in chat, then switching to voice, answers "what plan am I on?" without re-verifying.

## RAG and chunking

**Strategy: structure-aware, not fixed-size.** `app/rag/chunking.py` splits each policy doc
along its own `## ` headings — one chunk per section, each chunk's `section_heading` carried as
metadata for citations. A section only gets further split (recursively, on paragraph boundaries,
with ~50-token overlap) if it exceeds **500 tokens** (counted with `tiktoken`'s `cl100k_base`
encoding, matching the actual embedding model's tokenizer).

**Why structure-aware over fixed-size:** these are short, well-organized policy docs (refund
windows, SLA tables, rate limits). A fixed 500-token sliding window would frequently cut a
policy's conditions away from its heading, or split a table mid-row. Chunking on `##`
boundaries keeps each chunk a complete, self-contained thought — the 500-token cap only exists
as a safety net for the rare oversized section.

**The numbers** (from the live production database):

| Metric | Value |
|---|---|
| Source documents | 18 |
| Total chunks | 92 |
| Avg tokens/chunk | 53 |
| Min / max tokens | 14 / 172 |
| Current vs. superseded chunks | 89 current, 3 superseded |

Most chunks land well under the 500-token cap — confirms the corpus is small/well-structured
enough that section-based splitting rarely needs to recurse further.

**Deliberate edge cases in the corpus:**
- `refund-policy-v1-superseded.md` — an outdated doc, its chunks marked `status='superseded'`
  and excluded from retrieval (`WHERE status = 'current'`) — tests metadata filtering, not just
  similarity.
- Tier-gated docs (e.g. `security-and-sso.md`, Enterprise-only) — each chunk carries a `tiers`
  array; retrieval filters with `%(tier)s = ANY(tiers)` so a Free customer never sees an
  Enterprise-only answer even if it's the closest semantic match.
- A genuinely uncovered topic — exercises the escalation path (see below).

**Retrieval:** `app/rag/retrieve.py` runs vector similarity (pgvector, HNSW index,
`vector_cosine_ops`) and Postgres full-text search (GIN index on a `tsvector` column) in
parallel, fused with **Reciprocal Rank Fusion** (`RRF_K=60`) rather than trusting either
signal alone — a colloquial phrasing ("get my money back") can rank low on pure vector
similarity but high on a keyword match, and vice versa.

**Reranking:** the fused top-15 candidates are re-scored by `app/rag/rerank.py` using the
small/cheap model as an LLM-as-reranker (0–100 relevance score per excerpt), since bi-encoder
similarity alone can't reliably tell "about the same topic" apart from "actually answers this
specific question."

## Grounding and escalation

Two-layer design, cheap filter first:

1. **Scope pre-filter** (`app/guardrails/scope.py`) — if the *best* vector similarity across
   retrieved candidates is below **0.40**, reject immediately without spending an LLM call on
   reranking/drafting. This threshold was calibrated empirically against the real corpus:
   clearly in-scope colloquial questions scored as low as 0.447, while a deliberately
   uncovered topic scored 0.431 — too close for perfect separation by similarity alone. 0.40
   is set low enough to admit real in-scope questions, deliberately letting a few borderline
   cases through to the next layer rather than false-rejecting them here.
2. **Groundedness + sufficiency check** (`app/rag/verify.py`) — a second LLM call checks the
   *drafted answer* (not just the retrieved chunks) against its own cited sources, for two
   separate things: is every claim actually supported (no invented specifics), and does the
   answer actually resolve the question (an honest "the policy doesn't cover this" is grounded
   but **not sufficient** — it still escalates).

Failing either layer routes to `escalate_to_human`, which creates a mock ticket and tells the
customer, rather than guessing. This two-layer design trades a small amount of latency (one
extra LLM call) for catching the cases pure retrieval-similarity can't: an answer that
overreaches its sources even when the right chunk was retrieved.

## Agent graph and tools

**Graph shape: hybrid**, not a free-form ReAct loop with no guardrails, and not a rigid fixed
pipeline either. `langgraph.prebuilt.create_react_agent` gives the LLM full freedom to decide
which tools to call and in what order — but the business rules that must *always* hold are
enforced **inside the tool implementations** (`app/tools/tool_defs.py`), not left to the system
prompt. Concretely: `get_subscription`, `fetch_tier_docs`, and `execute_action` each check
`session.verified` themselves and refuse if identity hasn't been confirmed — the LLM can *try*
to call them first, but the tool call fails deterministically regardless of what the prompt
says or how the model reasons. This was validated directly: see `docs/DEBUG.md`'s
"investigated an adjacent, scarier-looking symptom" entry, where live voice testing produced a
confusing transcript but the actual tool-call log confirmed the gate held.

**The 5 tools** (`app/tools/tool_defs.py`, mock data backed by `data/seed/customers.json`):

| Tool | Gate | Does |
|---|---|---|
| `verify_identity(email, pin)` | none | Looks up the customer, checks PIN, sets `session.verified`/`customer_id`/`tier` |
| `get_subscription(customer_id)` | verified | Tier, contract status, renewal date, past-due amount — only the *caller's own* record |
| `fetch_tier_docs(query)` | verified | Runs the full RAG pipeline, tier-filtered |
| `execute_action(action, …)` | verified | `issue_refund` / `change_plan` / `create_support_ticket` / `reset_api_key` / `extend_trial` — validated against policy (e.g. refund window, tier eligibility) before executing; retries once on failure |
| `escalate_to_human(reason, summary)` | none — this *is* the fallback for the unverifiable case | Creates a mock ticket |

## Streaming protocol

`app/events.py` defines one typed `Event` (pydantic) shared across every turn:
`type ∈ {session, step_start, step_end, tool_call, tool_result, token, citation, escalation,
trace_span, error, done}`, each carrying `turn_id`, `ts`, a monotonic `seq`, and a `data` payload.

**Chat uses SSE** (`POST /chat/stream`), not `EventSource` — `EventSource` can only issue GET
requests, and the turn needs a JSON body (`session_id`, `message`). The frontend instead does a
`fetch()` with a `ReadableStream` parser that splits on blank lines per the `data: ...\n\n` SSE
framing. **Voice uses a WebSocket** (`/voice/ws`) since it's inherently bidirectional (audio in,
audio out, interrupt messages, state transitions) — SSE's one-way nature doesn't fit.

## Voice pipeline and interruption

**Cascaded, not speech-to-speech:** Deepgram Flux STT → the same LangGraph agent → Deepgram
Aura-2 TTS, with our own barge-in handling — chosen so voice and chat share one brain (tools,
RAG, memory, traces) instead of a black-box model. Trade-off accepted: higher latency than a
native speech-to-speech model, engineered for below with sentence-level TTS streaming and
tool-progress updates.

- **STT:** Deepgram Flux (`flux-general-en`, 16kHz mono PCM16), using its own semantic
  end-of-turn judgment (`eot_threshold=0.8`, `eager_eot_threshold=0.6`, `eot_timeout_ms=5000`)
  rather than a fixed silence timer.
- **TTS:** Deepgram Aura-2 (`aura-2-thalia-en`), streamed over its own WebSocket as raw PCM16 —
  the agent's text is spoken as it's finalized, not after a round-trip to a REST endpoint.
- **Playback:** the browser schedules each arriving PCM chunk back-to-back via Web Audio
  (`AudioBufferSourceNode.start(startAt)`, tracking `nextPlayTime`) rather than waiting for the
  whole response — gapless streaming playback.
- **Tool progress:** as each tool fires mid-turn, a short status update is sent and shown in the
  transcript (e.g. "Verifying your identity…"). Originally spoken aloud via TTS per the tool
  call — live testing found that genuinely annoying in practice (see `docs/DECISIONS.md` D27),
  so it's text-only now: no extra TTS latency/cost, still satisfies "tool progress streamed
  live to the UI."
- **Barge-in:** a local `AnalyserNode` on the raw mic stream watches volume while the agent is
  speaking (no server round-trip needed to *detect* an interruption). Crossing a threshold for
  a few consecutive frames (debounced against coughs/mic blips) triggers `interrupt()`: every
  scheduled audio source is `.stop()`'d immediately, an `interrupt` message goes to the server,
  which marks the in-flight turn as interrupted so the agent/TTS loops bail out at their next
  checkpoint, and a `suppressResponseRef` flag discards any response for that turn still in
  flight. Mic audio is deliberately **not forwarded to the server while the agent is speaking**
  — without headphones, the mic otherwise picks up the agent's own voice and creates a
  self-feedback loop (confirmed directly during live testing, see `docs/DEBUG.md`).

## Resilience

`app/llm/client.py` is the single choke point every LLM call goes through (RAG's reranker,
groundedness check, and embeddings) — not the SDK directly — so retry/fallback/cost logic lives
in one place:

- **Timeouts + retries:** every call has a 20s timeout; `openai.APITimeoutError`,
  `RateLimitError`, and `APIConnectionError` are retried up to twice with exponential backoff
  plus jitter (`2**attempt + random(0, 0.5)`).
- **Same-vendor fallback:** if the large model (`gpt-6.2-sol`) still fails after retries, the
  call degrades once to the small/cheap model (`gpt-6-luna`) rather than failing the whole
  turn — traced honestly (`rec["fallback"] = True`) so it's visible, not silent.
- **Tool failures:** `execute_action` retries its dispatch once on any exception; a second
  failure returns `{"error": ..., "escalate": True}` instead of crashing the turn.
- **Chaos panel:** `app/chaos.py` exposes one-shot flags (`llm_timeout`, `llm_rate_limit`,
  `tool_failure`) toggled from the UI, consumed by the exact same code path a real failure
  would hit — so the demo proves the *actual* resilience code runs, not a separate mocked
  "pretend this failed" branch.

## Observability

A self-built tracer (`app/observability/tracer.py`) wraps spans (`with span("llm_call", ...)`)
around every LLM call, tool call, and TTS/STT step, recording model, tokens in/out, cost, and
duration. Cost is estimated from a pricing table (`app/observability/pricing.py`) with an
explicit **"last verified" date** against the real OpenAI pricing page, rather than a hardcoded
guess that silently goes stale. Every chat turn's `trace_span` event, and every voice turn's
latency log line, shows the full per-span breakdown plus totals — visible in the UI's
collapsible observability drawer, and in the backend's own structured logs for voice (since
there's no visible "drawer" equivalent mid-call for voice; the terminal log serves that role
during development).

## Memory

`app/sessions.py`'s session store is **in-memory**, keyed by `session_id`, shared by both
transports. This is a deliberate, documented simplification given the deadline — Phase 9's full
scope would persist this to Postgres so history survives a server restart; at this project's
scale (a single demo backend, not a production multi-instance deployment) the trade-off is
acceptable and called out explicitly rather than silently glossed over.

## Mock data / test scenarios

8 seeded customers (`data/seed/customers.json`) covering every identity/tier/contract-status
path the assignment asks for:

| Name | Email | PIN | Tier | Status |
|---|---|---|---|---|
| Alice Chen | alice.chen@example.com | 4821 | Pro | active |
| Bruno Osei | bruno.osei@acmecorp.example | 7734 | Enterprise | active |
| Priya Nair | priya.nair@example.com | 1190 | Free | active |
| Marcus Webb | marcus.webb@example.com | 5563 | Pro | **past_due** |
| Diego Fernandez | diego.fernandez@example.com | 2208 | Pro | **expired** |
| Helena Vogt | helena.vogt@globexintl.example | 9042 | Enterprise | **cancelled** |
| Jamal Price | jamal.price@example.com | 3315 | Pro | **trial** |
| Sophie Turner | sophie.turner@example.com | (any) | Pro | **verification locked** — identity check always fails regardless of PIN |

## Key trade-offs and what I'd do with more time

- **Evaluation harness (Phase 11) was not built.** Given the deadline, the chaos panel and
  live-tested resilience were prioritized over a `golden.yaml` + metrics runner. With more
  time: ~30 golden cases (in-scope, tier-specific, out-of-scope, injection attempts), measuring
  retrieval hit@k, groundedness rate, escalation precision/recall, and p50/p95 latency.
- **Session memory is in-memory, not Postgres-backed** — a server restart loses all active
  conversations. Acceptable for a demo; not for production.
- **No guardrails against prompt injection** beyond the natural effect of enforcing the identity
  gate and policy checks in tool code. A dedicated injection-detection pass (Phase 11 item 3)
  didn't make the cut.
- **Barge-in sensitivity was tuned, not fully validated live** — the interrupt plumbing
  (client-side volume VAD → stop playback → server-side turn cancellation) was traced
  end-to-end and is architecturally sound, but the right volume threshold for a given
  mic/speaker setup is inherently hard to get perfect without the exact hardware in front of
  you; it's configurable in one place (`VoicePanel.tsx`) and logs live levels to the browser
  console for further tuning.
- **Single OpenAI vendor**, not multi-vendor (Anthropic + OpenAI) as originally proposed in
  `docs/DECISIONS.md` D3 — switched early due to account access constraints on the day of
  building. The fallback that exists is same-vendor (large → small model), which is a real but
  narrower resilience story than a genuine cross-vendor outage simulation would be.
- **Chunking is structure-aware with a token-count safety net**, not semantic chunking (e.g.
  embedding-similarity-based split points). For short, well-headed policy docs this was the
  right call — would reconsider for a corpus of long, loosely-structured prose.

## Local setup

```bash
# 1. Start Postgres+pgvector locally
docker compose up -d

# 2. Backend
cd backend
cp ../.env.example ../.env   # fill in OPENAI_API_KEY, DEEPGRAM_API_KEY
uv sync
uv run python scripts/ingest.py   # loads data/kb/ into Postgres
uv run uvicorn app.main:app --reload

# 3. Frontend (separate terminal)
cd frontend
npm install
npm run dev
```

Visit `http://localhost:3000`. Chat works with just `OPENAI_API_KEY` set; voice additionally
needs `DEEPGRAM_API_KEY`.

## Environment variables

See [`.env.example`](.env.example) for the full annotated list — app config (`PORT`,
`CORS_ORIGINS`), database (`DATABASE_URL`), LLM provider (`OPENAI_API_KEY`,
`LLM_MODEL_LARGE`/`LLM_MODEL_SMALL`/`EMBEDDING_MODEL` — model IDs verified live against
OpenAI's docs, not from memory), voice (`DEEPGRAM_API_KEY`), and frontend
(`NEXT_PUBLIC_API_URL`).

## Project structure

```
backend/
  app/
    main.py            FastAPI app, routes, CORS, health
    config.py           Settings from env (pydantic-settings)
    db.py                Postgres connection (bootstraps the vector extension)
    events.py            Shared typed event protocol
    agent/               LangGraph state, graph, prompts, session
    rag/                 Chunking, ingest, retrieve, rerank, verify
    tools/               Mock tools + mock data access
    guardrails/          Scope detection
    voice/               STT/TTS clients, WebSocket handler
    observability/       Tracer, LangChain callback, pricing table
    llm/                 Resilient LLM client (retry/fallback/cost)
    chaos.py             Failure-injection flags
  data/
    kb/                  18 Nimbus Cloud policy docs (Markdown + frontmatter)
    seed/                8 mock customers
  scripts/
    ingest.py             Idempotent, hash-based re-ingestion
    schema.sql            Tables + HNSW/GIN indexes
    test_voice_ws.py       Voice pipeline self-test harness
frontend/
  app/                   Next.js App Router
  components/            Chat, VoicePanel, StepStatus, ObservabilityDrawer, ChaosPanel
  lib/                   SSE client, trace types
  public/audio-worklets/ PCM downsampler (mic → 16kHz mono)
docs/
  DECISIONS.md           Append-only architecture decision log (26 entries, D1-D28)
  LEARNING_LOG.md        What was learned at each phase
  DEBUG.md               Real bugs hit, root-caused, and fixed
```
