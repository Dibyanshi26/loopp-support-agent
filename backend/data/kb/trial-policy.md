---
title: "Trial Policy"
doc_type: policy
tiers: [pro]
effective_date: 2026-05-01
version: 1
status: current
---

# Trial Policy

Trials are available for the **Pro** tier only — Enterprise requires a sales conversation instead
of a self-service trial, and Free has no trial since it has no paid features to trial.

## Trial Length

A Pro trial lasts **14 days** from activation and includes full Pro-tier access, including the
600 requests/minute API rate limit (see [API Rate Limits](api-rate-limits.md)).

## What Happens When a Trial Ends

- If a payment method is on file, the account is automatically charged and converts to a paid Pro
  subscription on day 15.
- If no payment method is on file, the account reverts to Free-tier limits automatically — no data
  is lost, but projects or team members beyond the Free tier's limits become read-only until
  upgraded again.

## Extending a Trial

A trial can be extended by up to 14 additional days, at most once per account, typically granted
when a customer needs more time to evaluate before committing payment. This is done via the
`extend_trial` action and does not require a payment method to be added first.

## Cancelling During a Trial

A trial can be cancelled at any time with no charge, as long as it's cancelled before day 15. Once
a trial has converted to a paid subscription, the standard
[Cancellation Policy](cancellation-policy.md) applies instead.
