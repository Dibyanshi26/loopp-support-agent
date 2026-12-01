---
title: "Payment Methods and Failed Payments"
doc_type: policy
tiers: [pro, enterprise]
effective_date: 2026-05-01
version: 1
status: current
---

# Payment Methods and Failed Payments

This policy applies to Pro and Enterprise tiers, since Free accounts are never charged.

## Accepted Payment Methods

- Credit or debit card (Pro and Enterprise)
- ACH bank transfer or invoiced payment terms (Enterprise only, by contract)

## What Happens When a Payment Fails

1. **Day 0** — the charge fails; the account is marked **past_due**. Core functionality remains
   available for a grace period.
2. **Day 1–7** — up to 3 automatic retry attempts are made, spaced several days apart. The customer
   is emailed after each failed attempt.
3. **Day 7** — if payment still hasn't succeeded, write access is restricted (read-only mode); API
   requests that create or modify data are rejected.
4. **Day 14** — if still unresolved, the account is suspended. Enterprise accounts under a signed
   contract follow the grace period specified in that contract instead of this default schedule.

## Updating a Payment Method

A customer can update their card at any time from **Settings → Billing → Payment Method**. Once
updated, the next scheduled retry (or an immediate manual retry) is attempted automatically.

## Refunds on Past-Due Accounts

See the "Past-Due Accounts" section of the [Refund Policy](refund-policy.md) — a refund settles
the originally disputed charge, not the current outstanding balance.

## Related Policies

See [Billing and Invoices](billing-and-invoices.md) for the regular billing cycle, and
[Cancellation Policy](cancellation-policy.md) for what happens if a past-due account is never
resolved.
