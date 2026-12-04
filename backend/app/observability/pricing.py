# Verified live against platform.openai.com/docs/pricing — not from memory,
# since model lineups and prices change. Prices are $ per 1,000,000 tokens.
#
# Last verified: 2026-12-03 (Phase 6)
PRICING = {
    "gpt-6.2-sol": {"input": 2.00, "output": 10.00},
    "gpt-6-luna": {"input": 0.10, "output": 0.50},
    "text-embedding-3-small": {"input": 0.02, "output": 0.0},
}


def estimate_cost(model: str, tokens_in: int, tokens_out: int = 0) -> float:
    rates = PRICING.get(model, {"input": 0.0, "output": 0.0})
    return (tokens_in / 1_000_000) * rates["input"] + (tokens_out / 1_000_000) * rates["output"]
