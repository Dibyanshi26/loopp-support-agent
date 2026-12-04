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

## D7: Chunking strategy  (2026-12-02, Phase 2)
- Question: How should the 18 KB docs be split into embeddable chunks?
- Options considered: (A) Fixed-size windows, ignoring structure (B) Recursive character/paragraph splitting (C) Structure-aware — split along the docs' own Markdown `##` headings, with a recursive paragraph-split fallback only if a section exceeds the token cap (D) Semantic (model-detected) boundaries
- My initial instinct: proposed (C) directly, given the docs were deliberately written with clean headings/tables for this
- Decision: Option (C), with 500-token cap per chunk, ~50-token overlap on fallback splits, and a contextual header (`"{title} > {section_heading}"`) prepended before embedding
- Why: keeps each chunk topically coherent and never splits a table mid-row (verified directly — the `refund-policy` tier-comparison table came through as one intact chunk). Fixed-size would have risked cutting that exact table in half.
- Trade-offs accepted / what we'd revisit: the recursive fallback splits on paragraph (blank-line) boundaries, which could still cut inside an oversized table if one ever existed — not yet handled, acceptable at our current corpus size (max chunk was 172 tokens, well under the 500 cap, so the fallback never even triggered).

## D8: Reranker choice  (2026-12-02, Phase 3)
- Question: After metadata-filtered hybrid retrieval, how do we re-score the shortlist by actual relevance?
- Options considered: (A) Hosted reranker (Cohere Rerank) — a true cross-encoder API (B) Local cross-encoder model (e.g. sentence-transformers), self-hosted (C) LLM-as-reranker — reuse the existing OpenAI small model to score the shortlist
- My initial instinct: leaned toward (A) over (B) if Cohere credits existed, citing Railway deploy-image weight as the reason to avoid (B); user did not have confirmed Cohere credits
- Decision: Option (C), LLM-as-reranker, using `gpt-6-luna` with `reasoning_effort="none"`
- Why: zero new external dependency or API key (vs A), zero deployment weight added to the Railway image (vs B — `sentence-transformers`/`torch` would add hundreds of MB), and at our corpus scale (92 chunks, ~15-candidate shortlists) the accuracy gap versus a dedicated reranker is unlikely to matter, especially since metadata filtering already resolves the dominant correctness problem (superseded-doc ranking).
- Trade-offs accepted / what we'd revisit: a dedicated cross-encoder would likely be more accurate and cheaper per call at larger scale; revisit only if the corpus grows substantially or Cohere credits become available.

## D9: Confidence and escalation design  (2026-12-02, Phase 3)
- Question: What decides whether a question gets answered or escalated to a human?
- Options considered: (A) Similarity-score threshold alone (B) Groundedness check alone (secondary LLM verification of the drafted answer against its cited sources) (C) Hybrid — a cheap similarity-threshold pre-filter rejects clearly out-of-scope questions before spending an LLM call, then the groundedness check is the real gate for everything that passes
- My initial instinct: proposed (C) directly, given Phase 2's own smoke test had already proven (A) alone is unreliable (the wrong/superseded doc scored *higher* than the correct one)
- Decision: Option (C). Pre-filter threshold calibrated empirically at 0.40 cosine similarity (not guessed) against four representative queries: clearly in-scope/direct phrasing (0.686), clearly in-scope/colloquial phrasing (0.447), adjacent-but-uncovered (0.431), deliberate out-of-scope gap (0.372), totally unrelated (0.077). The groundedness check was extended beyond pure "grounded" to also check "sufficient" — an honest "the policy doesn't cover this" is grounded but not sufficient, and should still escalate rather than leave the customer stuck.
- Why: a single similarity threshold can't reliably separate the colloquial-in-scope case (0.447) from the adjacent-uncovered case (0.431) — they're too close together, a genuine precision limit of similarity-only detection. Catching the clear-cut cases cheaply and deferring the fine distinction to the groundedness/sufficiency check (which looks at the actual drafted answer, not just the query) is the only design that handles both ends correctly.
- Trade-offs accepted / what we'd revisit: the groundedness check's strictness on "sufficiency" varies somewhat run-to-run (observed directly — the same question/tier sometimes passed, sometimes escalated over an omitted eligibility detail) since it's itself an LLM judgment call, not a deterministic rule. This is a defensible conservative failure mode (false-positive escalation is safer than a confidently incomplete answer for a support agent) but isn't perfectly reproducible; Phase 7's resilience work (retries, possibly a second opinion on ambiguous verdicts) could tighten this further if time allows.

## D10: Agent graph shape  (2026-12-03, Phase 4)
- Question: How should the agent's reasoning loop be structured — free ReAct, an explicit hand-built state machine, or a hybrid?
- Options considered: (A) Free ReAct loop (LLM decides everything, including whether identity is verified) (B) Fully explicit hand-built state machine (no LLM-driven tool choice) (C) Hybrid — LangGraph's `create_react_agent` provides the LLM-driven reasoning/tool-choice loop, but business rules (identity must be verified before account tools; actions must pass policy) are enforced INSIDE the tool implementations themselves, in code, regardless of what the LLM decides to call
- My initial instinct: CLAUDE.md already recommended (C) directly; adopted without re-litigating given the day's pace constraint
- Decision: Option (C). A per-conversation `AgentSession` object (verified, customer_id, tier, contract_status) is closed over by all 5 tool functions — `get_subscription`, `execute_action`, and `fetch_tier_docs` all independently re-check `session.verified` and refuse if it's false, no matter what the LLM attempts to call or in what order.
- Why: verified directly — the LLM occasionally reordered or skipped tool calls across runs (e.g. jumping straight from `verify_identity` to `execute_action`, skipping `get_subscription`/`fetch_tier_docs`), but every test with a wrong PIN or a locked account correctly refused all account-specific actions regardless of what the LLM tried, because the gate lives in the tool, not the prompt.
- Trade-offs accepted / what we'd revisit: the LLM's choice of *which* tools to call and in what order isn't fully deterministic — added explicit prompt guidance ("always call get_subscription after verify_identity, always call fetch_tier_docs before a policy-conditioned action") to make the full required chain reliably visible for the demo, but this is a nudge, not a hard guarantee the way the identity gate is.

## D11: Streaming event protocol  (2026-12-03, Phase 5)
- Question: What transport and event shape carries agent activity to the frontend in real time?
- Options considered: (A) SSE via the browser's native `EventSource` (B) SSE via `fetch` + manual `ReadableStream` parsing (C) WebSockets for chat too
- My initial instinct: CLAUDE.md already specified SSE for chat (WS reserved for voice) and a typed event union; adopted directly given the day's pace constraint
- Decision: SSE via `fetch` + `ReadableStream` (Option B), with a typed `Event {type, turn_id, ts, seq, data}` union matching CLAUDE.md §5's proposal (`tool_call`, `tool_result`, `token`, `citation`, `escalation`, `step_start`/`step_end`, `done`, `error`)
- Why: `EventSource` can only issue GET requests with no body — we need to POST the user's message and session ID, so manual SSE parsing over `fetch` is required, not optional. Verified the full pipeline directly via curl: tool_call → tool_result → token-by-token streaming → citation → step_end → done, all in order with increasing `seq`.
- Trade-offs accepted / what we'd revisit: manual SSE parsing means handling reconnection/partial-chunk buffering ourselves (done via a simple `\n\n`-delimited buffer) rather than getting it for free from `EventSource` — acceptable since we don't need GET-only semantics anyway.

## D12: Tracing — self-built vs Langfuse/LangSmith  (2026-12-03, Phase 6)
- Question: How do we capture per-turn traces (latency, tokens, cost) for the observability drawer?
- Options considered: (A) A small self-built tracer (plain spans, no external service) (B) Langfuse or LangSmith (hosted observability platforms built for LLM apps) (C) Both — self-built spans for the drawer, also forwarding to a hosted platform
- My initial instinct: CLAUDE.md already recommended (A) directly, optionally alongside (B); adopted (A) alone given the day's pace constraint
- Decision: Option (A). `app/observability/tracer.py` (a span list + summarize()) plus a LangChain callback handler to also capture the main agent's own LLM calls (which bypass our own `app/llm/client.py` chokepoint since they go through LangChain's `ChatOpenAI`).
- Why: no new account/API key needed, and the drawer only needs to show what we already compute (latency, tokens, cost per call) — a hosted platform would add real value for *cross-session* analytics, which isn't this assessment's focus.
- Trade-offs accepted / what we'd revisit: hit two real bugs building this (both logged in `docs/DEBUG.md`) — `contextvars` silently failed to propagate across FastAPI's threadpool-dispatched streaming generator (fixed with a plain global, which trades away true request concurrency-safety — acceptable at this project's scale), and LangChain's streaming vs non-streaming calls expose token usage in two different places on the response object. If traffic or concurrency needs ever grew, this tracer would need a real per-request-scoped store (e.g. keyed by turn_id in a thread-safe structure) instead of one global.

## D13: Resilience policies  (2026-12-04, Phase 7)
- Decision, made quickly given the submission deadline: timeout (20s) + retry with exponential backoff (2 retries) on every direct OpenAI call (`app/llm/client.py`), same-vendor fallback from the large to the small model if the large model still fails after retries, and the same timeout/retry applied to the top-level agent's `ChatOpenAI` instance (`max_retries=2`). Tool-failure simulation/recovery (retry-once-then-escalate) implemented on `execute_action` specifically (the most "external system"-feeling tool), not all 5 tools, as a deliberate scope cut for time.
- Verified directly: a chaos-injected rate-limit error was consumed and retried successfully within budget (confirmed via a live chat turn, no crash); a persistent failure forced through the fallback path correctly degraded from the large to the small model (confirmed via a mocked test, 2 calls made, second one on the small model).
- Found and fixed a real bug: `openai.APITimeoutError(request=None)` crashes internally (its exception class needs a real request-like object) — fixed by constructing a minimal fake `httpx.Request`.
- What we'd revisit with more time: instrument all 5 tools for failure/retry, not just `execute_action`; the chaos panel only exposes 3 of CLAUDE.md's 4 suggested toggles (no "slow tool" simulation).

## D14-D18: Voice design — decided directly, not via the full Socratic process  (2026-12-04, Phase 8)
Given the submission deadline, these were decided directly rather than walking through CLAUDE.md §7's full guided process. Logged together for the record; each is a real trade-off, not a default assumed without thought.
- **Transport:** WebSocket, browser <-> our FastAPI server <-> Deepgram (server-proxied, not direct browser-to-Deepgram) — keeps the API key server-side and keeps our server in the loop for observability/session state, at the cost of one more network hop.
- **STT/TTS integration:** raw WebSocket/REST calls to Deepgram directly (`app/voice/deepgram_stt.py`, `deepgram_tts.py`), not the official `deepgram-sdk` Python package — that package turned out to be a very large generated client (hundreds of types) and learning its exact current call pattern under this time constraint was a worse trade than using Deepgram's stable, well-documented raw protocol. Verified both work live before building on them (STT: connected + got a Metadata event back without error; TTS: got real playable mp3 bytes back).
- **TTS granularity:** one REST call for the *entire* agent response, not sentence-level streaming pipelining. CLAUDE.md's own suggested build order lists "sentence pipelining for latency" as a later refinement step (after the basic pipeline works), so this is deferred, not skipped by accident — it directly trades away lower latency-to-first-audio for much simpler, more reliable code under time pressure.
- **Barge-in:** client-side only (volume threshold on the mic's `AnalyserNode` while state is "speaking", a few consecutive loud frames required to avoid a single noise spike triggering it) — not combined with server-side detection via new STT events during speaking. Server-side interrupt handling exists (an `interrupted_turns` set checked before sending `agent_text`/`audio`), but the *detection* itself is client-only.
- **Shared memory (Phase 9):** folded into Phase 8 rather than built separately — extracted the session store into `app/sessions.py`, used by both `chat.py` and `voice/handler.py`, so the same `session_id` carries identity/tier/history across transports. In-memory only (not Postgres-backed), an explicit simplification given the deadline.
- Found and used a clever self-test to validate the server side without a browser: generated raw PCM16 audio via Deepgram's own TTS (asking it to say a realistic customer message, spoken PIN included), fed that into our own STT->agent->TTS pipeline through a test WebSocket client (`scripts/test_voice_ws.py`). Confirmed directly: live interim/final transcripts worked, the agent correctly converted a *spoken* PIN ("four thousand eight hundred and twenty one") back into the digit string "4821" and called `verify_identity` successfully, and produced a grounded, cited answer. This is strong evidence the pipeline works, but the actual browser-side mic capture, playback, and interruption **have not been tested in a real browser** — that requires the user's own microphone.
- What we'd revisit with more time: instrument all 5 tools' resilience (not just `execute_action`), add server-side barge-in detection as a second signal, move to sentence-level TTS streaming, persist sessions to Postgres.

## D19: STT model — Nova-3 vs Flux  (2026-12-04, Phase 8, post-launch revision)
- Question: after live testing surfaced a barge-in/echo bug (fixed separately, see `docs/DEBUG.md`), the user independently researched Deepgram's STT model lineup and asked whether `flux-general-en` would be a better fit than `nova-3`.
- Options considered: (A) Keep Nova-3, silence-timer endpointing (`endpointing`/`utterance_end_ms`) (B) Switch to Flux, native semantic end-of-turn detection purpose-built for voice agents
- Decision: Option (B). Verified directly against Deepgram's own docs (quickstart + the official Nova-3-to-Flux migration guide) before switching, rather than trusting the user's research table blindly — confirmed Flux is real, confirmed the exact endpoint (`/v2/listen` vs `/v1/listen`) and event model differ entirely (`TurnInfo`/`StartOfTurn`/`Update`/`EagerEndOfTurn`/`EndOfTurn`/`TurnResumed` vs Nova-3's `Results`/`UtteranceEnd`), and rewrote `app/voice/deepgram_stt.py` + `app/voice/handler.py`'s event parsing accordingly.
- Why: Flux's native end-of-turn judgment (is the sentence semantically complete?) is a better fit than Nova-3's pure silence-timer for our actual utterance shape — identity verification involves spelling out an email and reading back a PIN, both of which have natural mid-sentence pauses that a silence-timer could mistake for "done talking." Re-verified via the same self-test harness used throughout Phase 8 (`scripts/test_voice_ws.py`): the full utterance (with its pauses) came through as one complete turn, not cut short.
- Trade-offs accepted / what we'd revisit: deliberately did not implement Flux's full state machine — only `Update` (interim display) and `EndOfTurn` (trigger processing) are handled; `StartOfTurn` (native barge-in signal) and `EagerEndOfTurn`/`TurnResumed` (early-response optimization) are part of Flux's design but unused here, a scope cut for time. Flux's native `StartOfTurn` could eventually replace or supplement our client-side volume-threshold barge-in detection, but that's deferred.
- Important: this swap does **not** fix the acoustic-echo bug from the same session — that's a physical mic/speaker issue, unrelated to STT model quality, and is handled separately (mute mic->server audio while "speaking").

## D20: TTS delivery — batch REST vs streaming WebSocket  (2026-12-04, Phase 8, post-launch revision)
- Question: live testing (and a user-requested latency audit) found voice turns taking ~26-29 seconds total, with no visibility into why. Added per-turn tracing first (see below), which pinpointed TTS synthesis itself taking ~9-11 seconds — the user then specifically asked me to verify this against Deepgram's actual documentation before touching any model or making a recommendation, rather than accepting my own measurement as sufficient justification.
- What I verified before deciding: Deepgram's documented streaming (WebSocket) TTS time-to-first-byte is ~115-200ms (their own benchmarks, `developers.deepgram.com/docs/text-to-speech-latency`); our batch REST call (`POST /v1/speak`, used because it returns a complete, easy-to-decode mp3 file) was measured directly at ~9-10s for a response-length paragraph across 3 repeated runs — not a one-off fluke. The gap (50-100x) is explained by Deepgram's own latency model (`total_latency = network + ttfb + audio_synthesis`): streaming lets playback start after the first chunk; batch waits for the entire file.
- Decision: switch the main response's TTS to Deepgram's streaming WebSocket (`wss://api.deepgram.com/v1/speak`, verified protocol: send `{"type":"Speak","text":...}` then `{"type":"Flush"}`, receive raw PCM16 binary chunks progressively, a `{"type":"Flushed"}` message signals completion). Verified directly before building on it: a standalone test measured 124ms to first chunk, matching Deepgram's documented numbers almost exactly.
- This changes playback fundamentally: raw PCM chunks (no container format) can't be decoded with `decodeAudioData` (which needs a complete file) — the frontend now converts each chunk to a `Float32Array` and schedules it gaplessly via Web Audio (`source.start(startAt)` chained off a running `nextPlayTimeRef` cursor), rather than decoding one blob. The short filler phrase still uses the batch REST call (`synthesize()`) since its latency was never the problem (~1-1.5s, already fine) and changing it added no value — a deliberate, scoped decision to touch only what needed fixing.
- Verified end to end via the Phase 8 self-test harness: real turn showed `time_to_first_chunk_ms: 500.2` (vs ~11,000ms+ before), confirmed via 894 chunks arriving progressively, not one blob.
- Trade-offs accepted / what we'd revisit: interrupt handling for the streaming path checks `turn_id in interrupted_turns` once per chunk in the forwarding loop (coarser than ideal — a very long single chunk couldn't be interrupted mid-chunk, though chunks are small, ~80ms of audio each, so this is a non-issue in practice). The remaining dominant latency (~15-17s) is the agent's own sequential tool-calling (5 LLM calls), a separate and much larger problem than TTS delivery — not addressed here; the filler phrase (see learning log) is what covers that gap for the user, not a fix to the underlying sequential-call latency itself.

## D21: Progressive tool-call narration  (2026-12-04, Phase 8, post-launch revision)
- Question: the user reported that after the initial filler phrase, voice turns go silent again for the rest of the agent's ~15-17s multi-tool-call processing, and that this "doesn't look nice" — a direct restatement of what CLAUDE.md's own voice design calls for ("tool progress is spoken briefly").
- Decision: switched the agent invocation inside `process_turn` from `.invoke()` to `.stream(stream_mode="updates")`, and fire a short spoken phrase (`TOOL_NARRATIONS`, keyed by tool name) via `asyncio.run_coroutine_threadsafe` each time a tool call is detected mid-stream — not waiting for the whole turn to finish. Verified the exact `stream_mode="updates"` shape directly (single string, not a list, yields bare `{node_name: node_output}` dicts, not `(mode, payload)` tuples) before writing code against it, rather than assuming from the dual-mode pattern already used in `chat.py`.
- Why run the LangGraph iteration in a thread with `run_coroutine_threadsafe` for narration, rather than just awaiting an async stream directly: `agent.stream()` is a synchronous generator (LangGraph, not asyncio-native), so it has to run via `asyncio.to_thread` the same way `.invoke()` did before — but now that loop needs to *also* schedule async TTS+send work (`speak_filler`) back onto the main event loop from inside that worker thread, which is exactly what `run_coroutine_threadsafe` is for.
- A side effect worth noting: since multiple narration phrases can now fire within one turn (not just one filler at the start), unified the frontend's two playback paths (`playAudio` for mp3-decoded filler/narration clips, `playPCMChunk` for the streamed response's raw PCM) onto one shared gapless scheduling queue (`scheduleBuffer`) — without this, two narration phrases arriving close together would have overlapped instead of playing back-to-back.
- Verified via the Phase 8 self-test harness: a real turn showed 4 spoken updates ("Let me check that for you" → "Verifying your identity..." → "Checking your subscription..." → "Searching our policies...") spread across the full ~16s thinking phase, each traced as its own `narration_tts` span.
- Trade-offs accepted: this doesn't make the agent faster — it makes the wait feel like progress instead of a stall, which is a UX fix, not a latency fix. The two are genuinely different problems; conflating them would have meant chasing the wrong thing.

## D22: Mic downsampling anti-aliasing filter  (2026-12-04, Phase 8, post-launch revision)
- Question: two separate live-test transcription errors ("Alice Chen" → "Alistairn"; "What's my refund window" → "Watch my refund window", which then caused the agent to answer a different, reasonable-but-wrong question) were enough of a pattern to treat as a real audio-quality problem, not STT imperfection alone.
- Decision: added a one-pole low-pass filter to `pcm-downsampler.js`, applied to the full-rate mic signal before decimation (cutoff ~7.5kHz, alpha derived from the actual AudioWorklet sample rate rather than assuming 48kHz). The existing downsampler picked every Nth sample with no filtering first — textbook aliasing risk, where frequency content above the target rate's Nyquist limit folds back into the audible range as distortion.
- Why a simple one-pole IIR rather than a proper multi-tap FIR filter: a FIR filter would reject aliased frequencies more cleanly, but is meaningfully more complex to implement and verify correctly without being able to test audio by ear myself — a contained, well-understood, low-risk filter was the right trade given the time constraint, even though it's a gentler rolloff.
- Not independently verified by me (this fix only affects real microphone input through the browser — our server-side self-test feeds pre-recorded PCM directly over the WebSocket, bypassing the worklet entirely, so it cannot exercise this change at all). Needs the user's live retest to confirm any actual improvement.
