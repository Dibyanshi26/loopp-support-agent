---
title: "Outage and Status Policy"
doc_type: policy
tiers: [free, pro, enterprise]
effective_date: 2026-04-01
version: 1
status: current
---

# Outage and Status Policy

## Status Page

Real-time system status is published at status.nimbus.cloud, independent of the main application,
so it remains reachable during an outage of the core product.

## Incident Communication

| Severity | Status Page Update | Direct Customer Notification |
|---|---|---|
| Sev-1 (full outage) | Within 15 minutes of detection | Email to all affected accounts within 30 minutes |
| Sev-2 (partial degradation) | Within 30 minutes | Email to Enterprise accounts only |
| Sev-3 (minor issue) | Posted at resolution | None |

## Post-Incident Reports

For any Sev-1 incident, a public post-incident report is published to the status page within 5
business days, covering root cause, impact, and remediation steps.

## Scheduled Maintenance

Scheduled maintenance that may cause downtime is announced at least 48 hours in advance via the
status page and email, and does not count against the uptime targets in the
[SLA](sla.md).

## Service Credits for Outages

See [SLA](sla.md) for how to claim a service credit for an outage that breached the uptime
commitment for your tier.
