# Decisions

## D1: Backend language and orchestration  (2026-11-29, Phase 0)
- Question: What language/framework runs the backend, and what drives the agent's reasoning loop?
- Options considered: (A) Python + FastAPI + LangGraph (B) Node.js + a JS agent framework (e.g. Mastra) (C) Python + a custom hand-rolled state machine, no LangGraph
- My initial instinct: (decided before this session started, pre-locked in CLAUDE.md)
- Decision: Python, FastAPI, LangGraph
- Why: Python is the standard for AI engineering roles; LangGraph is explicitly named in the assessment brief and gives an explicit, inspectable state machine (good for tracing and for enforcing business rules in code); FastAPI has first-class async, SSE and WebSocket support.
- Trade-offs accepted / what we'd revisit: LangGraph adds a learning curve and some framework overhead vs a hand-rolled state machine; accepted because explicit state/edges pay off for tracing and for the identity-gate business rule.

## D2: Voice architecture  (2026-11-29, Phase 0)
- Question: How should real-time voice be built — a speech-to-speech model, or a cascaded pipeline?
- Options considered: (A) Cascaded pipeline (STT → our LangGraph agent → TTS), with our own interruption handling (B) A speech-to-speech model (one black-box model handles audio in, audio out) (C) A hosted voice-agent platform that manages the pipeline for us
- My initial instinct: (decided before this session started, pre-locked in CLAUDE.md)
- Decision: Cascaded pipeline — streaming STT (Deepgram), our own LangGraph agent, streaming TTS, our own barge-in handling
- Why: "One brain" — chat and voice share the same agent, tools, RAG, memory and traces, which demonstrates real engineering rather than relying on an opaque end-to-end model. It also lets interruption handling, memory truncation and observability be built and shown explicitly, which is the point of the assessment.
- Trade-offs accepted / what we'd revisit: higher end-to-end latency than a true speech-to-speech model, so the pipeline has to be engineered carefully for latency (sentence-level TTS chunking, filler phrases, parallel stages). Detailed voice design is deferred to Phase 8 (§7 of CLAUDE.md).

## D-FE: Frontend framework  (2026-11-29, Phase 0)
- Question: What framework renders the chat/voice UI?
- Options considered: (A) Next.js (App Router), TypeScript, Tailwind (B) Plain React + Vite (C) Another meta-framework (Remix, SvelteKit)
- My initial instinct: (decided before this session started, pre-locked in CLAUDE.md)
- Decision: Next.js (App Router), TypeScript, Tailwind
- Why: The assessment brief explicitly requires React/Next.js.
- Trade-offs accepted / what we'd revisit: none significant; this was a brief requirement, not an open trade-off.

## D3: LLM provider  (2026-11-30, Phase 0)
- Question: Which provider(s) power the agent's reasoning/tool-calling, and do we need a second provider for fallback?
- Options considered: (A) Single provider, two model sizes within it (large for reasoning, small for cheap steps) (B) Two providers, Anthropic primary + OpenAI fallback (C) Two providers, OpenAI primary + Anthropic fallback
- My initial instinct: proposed (B) in CLAUDE.md, pending account/credit check
- Decision: Option (A) — OpenAI only, two model tiers (large for the main agent loop/tool calling, small/cheap for guardrail classification, groundedness checks, and summarization)
- Why: practical constraint — Anthropic console was inaccessible at decision time, and OpenAI already had a usable (if small, $4.55) credit balance. A single-provider design still satisfies the resilience requirement: retry-with-backoff plus step-down to the cheap model on timeout/rate-limit simulates graceful fallback without needing a second vendor. The LLM gateway will still be written behind a provider-agnostic interface so Anthropic can be added later as a true second vendor with minimal rework.
- Trade-offs accepted / what we'd revisit: the chaos-panel "provider fallback" demo is same-vendor model-downgrade rather than a genuine cross-vendor failover. Revisit if Anthropic account access is restored and there's time before submission — adding Anthropic as a real second vendor would strengthen the resilience story.

## D3b: Embeddings provider  (2026-11-30, Phase 0)
- Question: What generates embeddings for RAG chunks?
- Options considered: (A) OpenAI's current small embedding model (B) Voyage AI (C) A local model (e.g. bge-small)
- My initial instinct: proposed (A) in CLAUDE.md
- Decision: OpenAI embeddings (exact current model ID/pricing to be verified against OpenAI's docs before hardcoding, per CLAUDE.md §0.3)
- Why: falls out naturally from D3 — already OpenAI-only, no new account or key needed; OpenAI's small embedding model is cheap and good enough for this corpus size.
- Trade-offs accepted / what we'd revisit: none significant at this scale.

## D4: Vector DB host  (2026-11-30, Phase 0)
- Question: Who hosts the Postgres + pgvector database?
- Options considered: (A) Neon (serverless Postgres, scales to zero, branching) (B) Supabase (hosted Postgres + pgvector, bundled auth/storage we don't need)
- My initial instinct: user confirmed Neon directly
- Decision: Neon
- Why: true serverless with fast cold-start wake, no risk of the project pausing after inactivity (Supabase free-tier projects pause after ~1 week idle and need a manual un-pause) — important because the live demo URL must reliably work whenever a reviewer opens it, possibly days after active development stopped. Checked the original assessment email: it only names Pinecone/Qdrant/pgvector as example vector DB *technologies*, no hosting provider constraint — so this choice is unconstrained by the brief.
- Trade-offs accepted / what we'd revisit: none significant; Supabase's extra tooling (auth/storage/table UI) isn't needed here anyway.

## D5: Hosting (frontend/backend)  (2026-11-30, Phase 0)
- Question: Where do the frontend and backend deploy?
- Options considered: (A) Vercel (frontend) + Railway (backend, Docker) (B) Vercel (frontend) + Fly.io (backend, Docker)
- My initial instinct: proposed (A) in CLAUDE.md
- Decision: Vercel (frontend) + Railway (backend)
- Why: the backend needs long-lived WebSocket (voice) and SSE (chat) connections — serverless function hosts kill these after short timeouts, so the backend needs a persistent container host. Railway is simpler to get running than Fly.io (less config) within the 7-day timeline. Vercel is purpose-built for Next.js and won't cold-start-sleep.
- Trade-offs accepted / what we'd revisit: Fly.io might have more reliable free-tier uptime; could switch if Railway's free tier proves unreliable during testing.

## D6: Fictional company  (2026-11-30, Phase 0)
- Question: What fictional company does the demo agent represent, so as not to impersonate Loopp or a real company?
- Options considered: (A) "Nimbus Cloud", a B2B SaaS with Free/Pro/Enterprise tiers (B) A different fictional name/industry
- My initial instinct: proposed (A) in CLAUDE.md
- Decision: Nimbus Cloud
- Why: generic enough to support realistic policy docs (billing, SLAs, API limits, tiered plans) without resembling any real company. Separately confirmed that naming the GitHub repo itself after Loopp (`loopp-support-agent`) is not in conflict with this — the repo name is just submission metadata, while the in-app persona (Nimbus Cloud) is what avoids impersonating Loopp.
- Trade-offs accepted / what we'd revisit: none.
