---
title: "API Authentication and Keys"
doc_type: policy
tiers: [free, pro, enterprise]
effective_date: 2026-05-01
version: 1
status: current
---

# API Authentication and Keys

## Creating a Key

API keys are created from **Settings → API Keys → New Key**. Free tier accounts may have 1 active
key at a time; Pro and Enterprise may have multiple (see
[API Rate Limits](api-rate-limits.md) — limits apply per key).

## Key Format and Storage

A key is shown in full only once, at creation time. Nimbus Cloud stores only a hashed version and
cannot retrieve a lost key — it must be revoked and a new one created.

## Resetting / Rotating a Key

A customer can reset (revoke and regenerate) a key at any time from the dashboard, or by asking
support to do it on their behalf after identity verification. Resetting a key **immediately
invalidates the old key** — any system still using it will start failing requests right away, so
customers should update all integrations before confirming a reset.

## Revoking a Key Without Replacing It

A key can be revoked permanently (no replacement) if it's no longer needed, e.g. when decommissioning
an integration.

## Suspected Key Compromise

If a customer suspects a key has leaked (e.g. committed to a public repository), it should be
reset immediately rather than waiting — Nimbus Cloud does not proactively monitor for leaked keys
outside of Enterprise accounts with a signed security addendum.

## Related Policies

See [Security and SSO](security-and-sso.md) for Enterprise audit logging of key creation and
revocation events.
