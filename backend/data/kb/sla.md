---
title: "Service Level Agreement (SLA)"
doc_type: policy
tiers: [free, pro, enterprise]
effective_date: 2026-06-01
version: 1
status: current
---

# Service Level Agreement

This SLA describes the uptime commitment and support response targets for each Nimbus Cloud tier.

## Uptime Commitment by Tier

| Tier | Monthly Uptime Target | Service Credit if Breached |
|---|---|---|
| Free | Best-effort — no formal guarantee | None |
| Pro | 99.5% | 10% of monthly fee credited per 1% below target, up to 50% |
| Enterprise | 99.95% | 25% of monthly fee credited per 0.1% below target, up to 100% |

Uptime is measured as the percentage of total minutes in a calendar month during which the core
API and dashboard were available, excluding scheduled maintenance windows announced at least 48
hours in advance.

## Support Response Times by Tier

| Tier | Channel | First Response Target |
|---|---|---|
| Free | Community forum | Best-effort, no target |
| Pro | Email | Within 1 business day |
| Enterprise | Email and phone | Within 4 hours; 24/7 coverage for Severity 1 incidents |

## Severity Definitions

- **Severity 1** — complete service outage affecting all users of an account.
- **Severity 2** — major functionality degraded for some users, no workaround available.
- **Severity 3** — minor issue or question, workaround available.

Enterprise's 24/7 Severity 1 coverage applies only to Severity 1 incidents; Severity 2 and 3
requests follow the standard 4-hour business-day target.

## Requesting a Service Credit

Service credits are not applied automatically. A customer must submit a claim within 30 days of
the incident, referencing the affected dates. Credits are applied to the next invoice and cannot
be redeemed as cash.

## Exclusions

This SLA does not cover outages caused by: factors outside Nimbus Cloud's infrastructure (e.g. the
customer's own network), use of the service in violation of the
[Acceptable Use Policy](acceptable-use-policy.md), or force majeure events.

## Related Policies

See [Outage and Status Policy](outage-and-status-policy.md) for how incidents are communicated in
real time.
