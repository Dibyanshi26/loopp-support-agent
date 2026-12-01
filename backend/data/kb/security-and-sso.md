---
title: "Security and SSO (Enterprise)"
doc_type: policy
tiers: [enterprise]
effective_date: 2026-03-01
version: 1
status: current
---

# Security and SSO

This policy applies to **Enterprise** accounts only. Free and Pro accounts use email/password or
social login and do not have access to SSO.

## Single Sign-On

Enterprise accounts can configure SSO using either:

- **SAML 2.0**, compatible with Okta, Azure AD, OneLogin, and most standard identity providers.
- **OIDC** (OpenID Connect), for identity providers that support it instead of SAML.

SSO setup requires an account administrator to provide the identity provider's metadata URL or
XML file via **Settings → Security → SSO**. Nimbus Cloud's support team can assist with setup but
cannot configure the customer's identity-provider side.

## Enforcing SSO

Once SSO is configured, an administrator may enforce it account-wide, which disables
email/password login for all members of that account. At least one SSO-authenticated administrator
must be able to log in before enforcement is enabled, to avoid lockout.

## Multi-Factor Authentication

MFA is available but not required on Free and Pro tiers. On Enterprise accounts with SSO enforced,
MFA policy is managed entirely by the customer's own identity provider.

## Audit Logs

Enterprise accounts include access to audit logs covering login events, permission changes, and
API key creation/revocation, retained per the
[Data Retention and Deletion](data-retention-and-deletion.md) policy.

## Security Incident Reporting

Suspected security incidents should be reported immediately via the Enterprise support channel
(see [SLA](sla.md) for response times) rather than the general support queue.
