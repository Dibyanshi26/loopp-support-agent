---
title: "Data Retention and Deletion"
doc_type: policy
tiers: [free, pro, enterprise]
effective_date: 2026-04-01
version: 1
status: current
---

# Data Retention and Deletion

## Retention Periods by Tier

| Tier | Data Retention Period |
|---|---|
| Free | 30 days |
| Pro | 1 year |
| Enterprise | 7 years, or as specified in the customer's contract |

Retention period refers to how long historical data (logs, usage records, deleted-item backups)
is kept and recoverable after it would otherwise be removed from active use.

## Account Deletion

When an account is cancelled, its data enters a 30-day **soft-delete** window during which it can
be fully restored on request. After 30 days, data is permanently deleted and cannot be recovered,
regardless of tier.

## Data Export

A customer may request a full export of their data at any time while the account is active, or
during the 30-day soft-delete window after cancellation. Exports are provided in CSV or JSON format
within 5 business days of the request.

## Enterprise Data Processing Addendum

Enterprise customers with a signed Data Processing Addendum (DPA) may have custom retention and
deletion terms that override the defaults above. Where a conflict exists, the signed DPA takes
precedence over this policy.

## Related Policies

See [Cancellation Policy](cancellation-policy.md) for the cancellation process itself, and
[Security and SSO](security-and-sso.md) for how Enterprise data is protected while retained.
