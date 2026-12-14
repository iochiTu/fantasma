# Security Policy

## Supported Versions

Fantasmai is under active development. Security fixes are accepted for the `main` branch and current staging/production deployments.

## Reporting a Vulnerability

Please do not open a public issue with exploit details, credentials, private API keys, proof-of-concept payloads, or screenshots containing sensitive data.

Preferred reporting channels:

1. Use GitHub Private Vulnerability Reporting or a GitHub Security Advisory for this repository, if enabled.
2. Email `support@fantasmai.com` with the subject `[Fantasmai Security]`.

Please include:

- Affected app or package (`apps/api`, `apps/web`, `apps/mobile`, `apps/admin`, `packages/model-gateway`, etc.) and commit/environment.
- Clear reproduction steps.
- Security impact and attack scenario.
- Relevant logs or proof of concept with secrets redacted.

## Scope

Examples of in-scope reports:

- Authentication, authorization, OAuth 2.1, API key scope, or staff RBAC bypasses.
- Credit ledger, billing webhook (Stripe / RevenueCat), referral, or quota-enforcement flaws.
- Cross-site scripting (XSS), CSP bypasses, CSRF, clickjacking, or session/token exfiltration in Web, Mobile, or Admin.
- SSRF, remote asset fetch bypasses, presigned URL leaks, or multi-tenant data exposure across accounts.
- Unsafe FFmpeg command/filter injection or path traversal in storage/sync endpoints.

Examples that are usually out of scope:

- Vulnerabilities inside third-party AI model providers, payment processors, or hosting platforms outside this repository.
- Compromise of a user's own API key or device outside the application.
- Local-only CLI / BYOK third-party canvas plugins intentionally installed by the user.

## Disclosure

We aim to acknowledge valid security reports within 7 days and coordinate a fix before public disclosure.
