# Security reporting and runtime boundaries

[简体中文](SECURITY.md) · [Privacy](PRIVACY.en.md) · [Ordinary issues](CONTRIBUTING.en.md)

## Report privately

If you observe unexpected file access, network use, training, disclosure or access across profiles, stop the affected operation. Keep a minimal local record. Do not put incident details in a public issue, pull request, recording or build log.

1. Use **Security → Report a vulnerability** when enabled. See [GitHub’s private reporting guide](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately).
2. Otherwise use a private contact method published by the maintainers. If none is available, request a private channel without sharing details. This repository specifies no fixed response time or supported release matrix.
3. Describe the commit, OS, entry point, consent state, expected boundary and observed impact using invented inputs. State whether a fresh profile reproduces the problem. Omit credentials, account names, real queries, full logs, databases, private hosts, adapters and model files.
4. If a credential may have been exposed, revoke and replace it with the provider and review access records. Removing the post does not recall copies.

## Verify scope before use

| Surface | Behavior and limits |
| --- | --- |
| Window and host | [The main window](electron/main.cjs) enables sandboxing and context isolation and disables Node integration. [Host binding](electron/localServer.cjs) checks the active document. Development and local file entries have different capabilities |
| Profiles and network | [Consent revisions](src/lib/networkConsent.ts) and [private mode](src/platform/PlatformRoot.tsx) control workspace access. Review discovery, context, model and feedback permissions separately |
| Prepared work | [Preparation](src/lib/service/cycle/precompute.ts) does not grant later authority to write, send or switch models. [Desktop approval](electron/companion.cjs) depends on the current session |
| Cancellation | **Ctrl + Shift + X** in the personal workspace requests a stop. [Wait limits](src/lib/service/cycle/limits.ts) reject late replies. Verify external state before repeating an operation with an unknown outcome |
| Models | Check the selected provider, authorized data, evaluation and rollback before using a candidate. [Training](electron/trainingLifecycle.cjs) and activation are distinct |
| Optional server | Review [the HTTP boundary](server/lib/httpBoundary.mjs) and [server configuration](server/README.en.md) before exposing a listener beyond loopback |

## Before submitting a fix

Use synthetic fixtures. Cover both permitted and denied cases, including cancellation and stale revisions. Record the checks you ran and remaining gaps. The [source checker](scripts/check-source.cjs) checks filenames and selected content from the working tree. It skips the contents of designated media and cannot certify commits, archives, dependency code or private stores. Review actual staged changes and attribution separately.
