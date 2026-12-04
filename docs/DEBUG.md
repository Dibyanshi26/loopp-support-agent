# Debug Log

A running log of real bugs hit while building, how they showed up, and how they were fixed.
Kept separate from `DECISIONS.md` (architecture choices) and `LEARNING_LOG.md` (concepts learned)
so this stays a quick, scannable "what broke and why" reference for review.

Format per entry:

```
## <date> — <short title>
- Issue:
- Symptom / how it showed up:
- Root cause:
- Fix:
- Prevention / what we'd do differently:
```

---

## 2026-12-02 — groundedness check returning empty content intermittently
- Issue: `rag/verify.py`'s groundedness check would sometimes fail to parse the model's output, causing a correct answer to be escalated for the wrong reason (a parsing failure, not an actual negative verdict).
- Symptom / how it showed up: running `scripts/demo_rag.py` repeatedly, the same query sometimes answered correctly and sometimes escalated with "Could not parse the groundedness check's output" — non-deterministic across runs with identical input.
- Root cause: the call used `reasoning_effort="low"` on `gpt-6-luna` with `max_completion_tokens=200`. "low" reasoning effort consumes a *variable* number of reasoning tokens from the same budget as the visible output — confirmed directly by inspecting `usage.completion_tokens_details`, which showed `reasoning_tokens` ranging from 0 to the full 200-token budget across otherwise-identical calls. When reasoning consumed the entire budget, `finish_reason` was `"length"` and `message.content` was empty — nothing left for the actual JSON answer.
- Fix: switched to `reasoning_effort="none"` (forces 0 reasoning tokens, confirmed reliable across repeated calls) and raised `max_completion_tokens` to 400 as a safety margin. Also added a shared `parse_json_response()` helper (`app/llm/client.py`) that strips markdown code fences and extracts the outermost JSON object/array before parsing, since models don't reliably return bare JSON even when explicitly asked to.
- Prevention / what we'd do differently: always inspect `usage.completion_tokens_details.reasoning_tokens` and `finish_reason` when a newer/unfamiliar model returns an unexpectedly empty response, rather than assuming it's a prompt problem — reasoning-token consumption against a shared budget was not something I'd have guessed without checking the raw response.

## 2026-12-03 — trace spans came back empty despite real LLM/tool calls happening
- Issue: `app/observability/tracer.py` used `contextvars.ContextVar` to hold the "current trace" list. `start_trace()` was called once at the top of `stream_chat_turn`, but the `trace_span` event at the end of the turn always showed `"spans": []`, even though the turn clearly made several LLM and tool calls.
- Symptom / how it showed up: curled `/chat/stream` directly and grepped the `trace_span` event — `span_count: 0` every time, despite `tool_call`/`tool_result` events for the same turn appearing correctly in the stream.
- Root cause: FastAPI/Starlette iterates a streaming **sync** generator's steps through a threadpool (`anyio.to_thread.run_sync` per `next()` call). Each such call runs with a **fresh copy** of the `contextvars` context taken from the calling context at that moment — so `_current_trace.set(trace)` done during one step never propagates to code invoked during a *later* step, even though it's the same generator object logically continuing. This is specific, documented `contextvars` behavior (thread-run code gets an isolated context copy), not a bug in our code's logic.
- Fix: replaced the `ContextVar` with a plain module-level `list | None` global in `tracer.py`. A plain global is shared mutable state across all threads in the same process (unlike `contextvars`, which deliberately isolates context per task/thread-hop), so it survives the threadpool hops. Documented the trade-off directly in the code: this is not safe for truly concurrent requests (one global trace at a time, process-wide) — acceptable for this project's scale, not a production design.
- Prevention / what we'd do differently: test cross-cutting implicit state (contextvars, thread-locals) against the *actual* execution path it will run under, not just a direct function call — `agent.stream()` called directly worked fine in isolation; the failure only showed up once it ran inside FastAPI's `StreamingResponse` threadpool dispatch.

## 2026-12-03 — agent's own LLM calls showed `model: "unknown"`, 0 tokens, $0 cost
- Issue: the LangChain callback handler (`app/observability/langchain_callback.py`) correctly fired and added spans for the main agent's LLM calls, but every one showed zero tokens and an unknown model — only the RAG-internal calls (which go through `app/llm/client.py` directly) had real numbers.
- Symptom / how it showed up: inspecting the `trace_span` event's spans directly — `agent_llm_call` entries all had `tokens_in: 0, tokens_out: 0, model: "unknown"`.
- Root cause: verified directly with a small script comparing `model.invoke(...)` vs `model.stream(...)` — non-streaming calls populate `response.llm_output["token_usage"]`/`["model_name"]`, but **streaming** calls (what `create_react_agent` actually uses) leave `llm_output` as `None` entirely; usage and model name instead live on the final aggregated message's `usage_metadata` and `response_metadata` attributes. These are genuinely two different response shapes, not one consistent API.
- Fix: `on_llm_end` now falls back to reading `usage_metadata`/`response_metadata` off `response.generations[...][...].message` when `llm_output` doesn't have token data.
- Prevention / what we'd do differently: when integrating with a framework's (here, LangChain's) callback/observability hooks, test against the actual call mode the app uses (streaming) rather than the simpler non-streaming call — the two can have meaningfully different response shapes even for the "same" API.

## 2026-12-04 — openai.APITimeoutError(request=None) crashes internally
- Issue: simulating a chaos "LLM timeout" by raising `openai.APITimeoutError(request=None)` crashed with `AttributeError: 'NoneType' object has no attribute 'headers'` instead of behaving like a normal timeout error.
- Root cause: the exception class's `__init__` calls an internal `_error_request(request)` helper that assumes `request` has a `.headers` attribute — `None` isn't a valid value even though the parameter is typed as optional-looking.
- Fix: construct a minimal real `httpx.Request("POST", "https://api.openai.com")` and pass that instead of `None`.
- Prevention: when an SDK's exception class takes a "context" object as a constructor argument, don't assume `None` is a safe placeholder — check what the constructor actually does with it, or just test the exact call before relying on it.

## 2026-12-04 — Deepgram STT socket timed out mid-test ("did not receive audio data... within the timeout window")
- Issue: a self-test script (`scripts/test_voice_ws.py`) that feeds pre-recorded PCM audio through the real voice WebSocket got a `ConnectionClosedError` from Deepgram partway through — after the agent had already produced a correct `agent_text` response.
- Symptom / how it showed up: full server log showed the STT websocket raised `1011 internal error: Deepgram did not receive audio data or a text message within the timeout window` right as the agent was finishing a long multi-tool-call turn.
- Root cause: the test script stops sending audio frames shortly after the spoken utterance ends (plus a short silence tail) — it doesn't continuously stream like a real open microphone would. Meanwhile the agent pipeline (verify_identity -> get_subscription -> fetch_tier_docs's several nested LLM calls -> execute_action) can easily take 15-20+ seconds. Deepgram's STT socket has its own idle timeout and closes if nothing arrives for a while — which the test script's silence triggered, not a bug in the server's own logic.
- Fix: none needed in the server code — `pump_client_to_stt` already forwards every audio byte it receives unconditionally, regardless of agent state. The real requirement this surfaces: the **browser client must keep the mic stream continuously flowing** for the whole voice session (including while "thinking"/"speaking"), not pause it — which is the natural behavior of a persistent `getUserMedia` + `AudioWorklet` pipeline anyway, so no special client-side logic was added to "pause" capture.
- Prevention / what we'd do differently: this is a good example of a test artifact masquerading as a server bug — worth remembering that a toy test script's simplifications (like not streaming continuously) can trigger failures a real client wouldn't hit, and the fix is sometimes "the test isn't representative," not "the code is broken."

## 2026-12-04 — fresh Neon database crashed on first connection ("vector type not found")
- Issue: connecting to a brand-new Neon database (created during deployment) crashed immediately with `psycopg.ProgrammingError: vector type not found in the database`.
- Symptom: a simple connectivity test script failed inside `register_vector(conn)`, before any of our own schema/ingestion code even ran.
- Root cause: `app/db.py`'s `get_connection()` unconditionally calls `register_vector(conn)` on every connection, which requires the Postgres `vector` type to already exist — but `CREATE EXTENSION vector` only happens later, inside `scripts/ingest.py`'s `ensure_schema()`. This bug existed from Phase 2 onward but was invisible locally, because our docker-compose database had the extension created manually during an early verification step (`docker compose exec db psql ... -c "CREATE EXTENSION IF NOT EXISTS vector;"`) — a genuinely fresh database never got that manual step and hit the real ordering bug immediately.
- Fix: `get_connection()` now runs `CREATE EXTENSION IF NOT EXISTS vector;` itself, before registering the type — idempotent, safe on every call, no separate bootstrap step needed.
- Prevention / what we'd do differently: a manual one-off command run during early testing (to unblock debugging at the time) silently fixed a latent bug's symptom without fixing the actual bug — worth remembering that "it works on my already-set-up environment" can hide an ordering/bootstrap assumption that only breaks on a genuinely fresh environment, which deployment always is.

## 2026-12-04 — filler phrase cut into the middle of a fast real answer
- Issue: reported directly by the user — on a simple "Hi", the agent started saying "Hi, how can I", then the filler ("One moment, looking into that now") played, then it continued "...help you with Nimbus Cloud today" — the filler had cut into the middle of the real answer instead of playing before it or not at all.
- Root cause: a genuine timing race, not random flakiness. The delayed-filler logic (waits up to 1.5s, skips if the agent already answered) only checked an `asyncio.Event` once, via `asyncio.wait_for`. If the agent finished a hair *after* the 1.5s deadline, the filler would start synthesizing — but the filler's own TTS call is batch REST (~1s to complete), while the real response uses streaming TTS (~350-400ms to first chunk). So a filler that "lost" the race by only a few hundred milliseconds could still have its audio arrive at the client *after* the real answer had already started streaming and playing, landing in the middle of it.
- Fix: track every filler/narration task (the initial one and each per-tool-call narration) in a list, and explicitly `.cancel()` all of them the instant the agent's processing completes — not just set a flag and hope the race resolves favorably. This guarantees a filler that's already mid-synthesis gets forcibly aborted and can never send its audio, regardless of how close the timing was.
- Prevention / what we'd do differently: when two concurrent operations with *different latencies* (batch TTS ~1s vs streaming TTS ~350ms) are both gated by the same deadline, checking a flag once at that deadline isn't enough — the faster operation can still be overtaken if it starts close enough to when the slower one is cancelled. An explicit cancel at the moment of transition is more robust than a timing-based "should be done by now" assumption.

## 2026-12-04 — voice agent appeared to "repeat the answer" and never respond to real interruptions
- Issue: live user testing (laptop speakers, no headphones) found the agent would keep talking/repeating instead of stopping when interrupted.
- Symptom: reported directly by the user — interrupting mid-speech didn't stop playback or let a new question through; the agent just kept going.
- Root cause: `VoicePanel.tsx` forwarded mic audio to the server continuously, including while the agent's own audio was playing through the speakers. Without headphones, the mic picks up the agent's own voice, which gets transcribed by Deepgram STT as a new "user" utterance and sent right back through the agent — a self-feedback loop, not a broken interrupt button. This is exactly the failure mode CLAUDE.md's voice design notes flagged in advance ("echo cancellation matters for barge-in, otherwise the agent hears itself"), but it wasn't caught by the server-side self-test since that test never had a live speaker+mic to feed back into each other.
- Fix: stop forwarding mic audio to the server while state is "speaking" (barge-in detection still works — it's a separate, purely local check on the mic's `AnalyserNode`, not dependent on sending audio anywhere). Also added a client-side `suppressResponseRef` flag set on interrupt and cleared when the next turn starts, so any `agent_text`/`audio` message that was already in flight before the interrupt reached the server gets discarded instead of played.
- Prevention / what we'd do differently: this class of bug (acoustic feedback) is fundamentally untestable without a real speaker and microphone in the same room — no amount of server-side self-testing with synthetic audio could have caught it, since the self-test feeds audio directly as bytes, never through an actual speaker-to-mic acoustic path. Flagging this honestly: live user testing found a real architectural gap that careful code review alone would not have surfaced.
