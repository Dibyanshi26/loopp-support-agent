---
title: "API Rate Limits"
doc_type: policy
tiers: [free, pro, enterprise]
effective_date: 2026-05-01
version: 1
status: current
---

# API Rate Limits

## Limits by Tier

| Tier | Requests per Minute | Burst Allowance | Overage Behavior |
|---|---|---|---|
| Free | 60 | None | Requests beyond the limit are rejected with HTTP 429 |
| Pro | 600 | Up to 900 for 10 seconds | Requests beyond the limit are rejected with HTTP 429 |
| Enterprise | 5,000 (custom limits available by contract) | Up to 7,500 for 30 seconds | Overage billed per the contract, or rejected with HTTP 429 if no overage terms exist |

Rate limits are applied per API key, not per account — an account with multiple API keys has the
limit applied to each key independently.

## Checking Current Usage

Current rate-limit usage is visible in **Settings → API Keys → Usage**, and every API response
includes `X-RateLimit-Remaining` and `X-RateLimit-Reset` headers.

## Requesting a Limit Increase

Pro customers may request a temporary increase for a specific event (e.g. a product launch) by
contacting support at least 3 business days in advance. Enterprise customers can negotiate
permanent custom limits as part of their contract.

## Related Policies

See [API Authentication and Keys](api-authentication-and-keys.md) for how keys are created,
rotated, and revoked.
