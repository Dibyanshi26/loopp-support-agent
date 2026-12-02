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
