# Contributing to DongBean

[简体中文](CONTRIBUTING.md) · [Run from source](README.en.md) · [Security](SECURITY.en.md)

Make the change easy to reproduce in a fresh test profile. Describe the user's task, the result they saw, and the smallest change that fixes it.

## Report or propose a change

When Issues are enabled, use **Issues → New issue**. The [forms](.github/ISSUE_TEMPLATE) cover defects, documentation discrepancies, feature proposals, and offers to reproduce or implement a fix. For a documentation error, include the file, heading, claim and current evidence. For a defect, give a short commit ID, run mode, synthetic input, expected and observed results, and how often it occurs.

Keep private information out of public discussion. Use invented data. Omit full logs, usernames, paths, real account URLs, work documents, conversations, model weights and credentials. For sensitive failures use the [private reporting process](SECURITY.en.md).

## Make a focused change

Use Node.js 24 and npm. Start in a clean worktree. Check the status before switching branches.

```sh
git status --short
git switch -c fix/list-order
npm ci
npm run demo:cycle
```

Use `npm run dev` for the web UI and `npm run start:electron` on Windows for the full desktop host. See [build prerequisites](BUILDING.zh-CN.md). Reproduce the old behavior first. Add the smallest example that demonstrates the fix and a relevant boundary such as cancellation, a stale result, or a denied permission.

Follow the TypeScript or CommonJS style of the surrounding module. Keep authorization and validation in the host. Preserve the user's choice when requests are interrupted or inputs change. Never relax acceptance criteria to make tests pass. Use synthetic fixtures and controlled services.

| Area | Checks to start with |
| --- | --- |
| Service graph, scheduling or workspace | `npm run test:cycle` and `npm run test:architecture` |
| Desktop resources or settings | `npm run build:desktop`, then `npm run test:task-resources` and `npm run test:settings` |
| Local training and feedback | `npm run test:auto-review` and `npm run test:feedback`. Record actual model runs separately |
| Browser and server | `npm run check:web` |
| Documentation | Preview headings, links, images and tables on GitHub. Run `npm run verify:evidence` when changing the architecture index |

Update both entry guides if user-facing steps change.

## Commits and pull requests

Use a short Chinese or English title explaining scope and outcome. Prefixes such as `fix(list)` and `docs(training)` are optional. Keep each commit reviewable. Check the local author identity with `git var GIT_AUTHOR_IDENT` without copying it into an issue. Stage only the intended files.

```sh
git diff --cached --stat
git diff --cached --check
npm run check:source
npm run check:git
```

Review the actual staged diff. The scans read working files, using either the source directory or the list of tracked paths. They cannot certify the history or the contents of media assets. Retain third-party notices and provide origins and distribution details for assets and dependencies. Project code uses [GPL-2.0-only](LICENSE). No additional contributor agreement is specified here.

Use the [pull request template](.github/PULL_REQUEST_TEMPLATE.md). Document tests, missing coverage, data migration and rollback where applicable. The [workflow](.github/workflows/ci.yml) runs the web job on Ubuntu and the desktop job on Windows. Neither job establishes performance on a specific device, external provider, installer, or local GPU model.
