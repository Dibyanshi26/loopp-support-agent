---
title: "Account Recovery"
doc_type: policy
tiers: [free, pro, enterprise]
effective_date: 2026-02-01
version: 1
status: current
---

# Account Recovery

## Forgotten Password

A customer can reset their password from the login page via **Forgot Password**, which emails a
reset link valid for 1 hour to the address on file.

## Lost Access to Email on File

If a customer no longer has access to the email address on their account, identity must be
verified through an alternate method before the email can be changed. Support will ask for:

1. The account's PIN (set at signup), **and**
2. Confirmation of the account's current subscription tier and approximate signup date.

If the PIN cannot be provided, the request is escalated to a human agent for manual identity
verification — this cannot be completed by self-service or by the automated support agent.

## Suspicious Activity

If a customer reports suspicious login activity, all active sessions can be revoked immediately
from **Settings → Security → Active Sessions**, which forces re-authentication everywhere.

## Enterprise SSO Accounts

For Enterprise accounts with SSO enforced, account recovery is managed through the customer's own
identity provider, not through Nimbus Cloud's password reset flow — see
[Security and SSO](security-and-sso.md).

## Related Policies

See [Billing and Invoices](billing-and-invoices.md) for recovering access to invoice history
specifically, which does not require a full account recovery.
