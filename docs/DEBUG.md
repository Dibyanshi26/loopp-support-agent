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
