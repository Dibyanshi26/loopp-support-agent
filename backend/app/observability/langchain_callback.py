import time

from langchain_core.callbacks.base import BaseCallbackHandler

from app.observability.pricing import estimate_cost
from app.observability.tracer import record_span


class TracingCallbackHandler(BaseCallbackHandler):
    """Feeds the main agent's own LLM calls (via LangChain's ChatOpenAI) into
    the same tracer used by app/llm/client.py — without this, the drawer would
    only see the RAG pipeline's internal calls (rerank/draft/verify) and miss
    the agent's own reasoning/tool-selection calls, which are the larger share
    of tokens for a typical multi-tool-call turn.
    """

    def __init__(self):
        self._starts: dict = {}

    def on_llm_start(self, serialized, prompts, *, run_id, **kwargs):
        self._starts[run_id] = time.time()

    def on_chat_model_start(self, serialized, messages, *, run_id, **kwargs):
        self._starts[run_id] = time.time()

    def on_llm_end(self, response, *, run_id, **kwargs):
        start = self._starts.pop(run_id, time.time())
        end = time.time()

        # Non-streaming calls carry usage in response.llm_output; streaming
        # calls leave llm_output as None and instead put usage on the final
        # aggregated message itself (verified directly — the two code paths
        # genuinely differ, this isn't a single consistent shape).
        usage = (response.llm_output or {}).get("token_usage", {})
        model = (response.llm_output or {}).get("model_name", "unknown")
        tokens_in = usage.get("prompt_tokens", 0)
        tokens_out = usage.get("completion_tokens", 0)

        if not tokens_in and not tokens_out:
            for gen_list in response.generations:
                for gen in gen_list:
                    msg = getattr(gen, "message", None)
                    usage_metadata = getattr(msg, "usage_metadata", None)
                    if usage_metadata:
                        tokens_in = usage_metadata.get("input_tokens", 0)
                        tokens_out = usage_metadata.get("output_tokens", 0)
                    response_metadata = getattr(msg, "response_metadata", None) or {}
                    if response_metadata.get("model_name"):
                        model = response_metadata["model_name"]

        record_span(
            {
                "name": "agent_llm_call",
                "model": model,
                "start": start,
                "end": end,
                "duration_ms": round((end - start) * 1000, 1),
                "tokens_in": tokens_in,
                "tokens_out": tokens_out,
                "cost": estimate_cost(model, tokens_in, tokens_out),
            }
        )
