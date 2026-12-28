# Source, data and redistribution

[简体中文](LEGAL.md) · [License](LICENSE) · [Third-party inventory](THIRD_PARTY_NOTICES.en.md) · [Privacy](PRIVACY.en.md)

This page describes the source tree and the materials to review before redistribution. Applicable license texts govern. Evaluate any additional components and deployment obligations for your particular use.

## What you ship

The [manifest](package.json) identifies the project code as [GPL-2.0-only](https://spdx.org/licenses/GPL-2.0-only.html). Preserve the [license](LICENSE) and existing copyright notices. Review sections 1–3 for copying, modification and distribution, including changed-file notices and the corresponding source for distributed executables.

| Deliverable | Review |
| --- | --- |
| Source archive | Include the original notices, source for bundled code, lockfiles, build scripts and relevant documentation |
| Browser build, installer or portable application | Inspect the actual files, components, media provenance, required notices and corresponding source for each target in the [build configuration](package.json) |
| Optional runtime or model | Review the [Python inventory](scripts/requirements-python23.txt), [runtime notices](scripts/python23-notices.txt), weights, adapters and individual provider terms. Keep machine-specific directories out of source releases |

## What a task processes

- Use files you may process. Check metadata, generated material and sharing rights before publishing an example.
- [Task resources](src/space/TaskResources.tsx) can open third-party sites. The [optional server](server/README.en.md) can discover and store site information. Review each site's access, indexing, caching and redistribution terms.
- Check the selected model provider, what will be sent and how it may be retained. Local models and training material have their own terms.
- [Review groups](docs/AUTOMATIC-REVIEW.md) support local evaluation. Permission to learn locally does not establish permission to publish feedback, evaluation records or adapters.

Follow the [contribution guide](CONTRIBUTING.en.md) when adding material. Clearly identify forks and their maintainers. Avoid suggesting endorsement by the project or third parties. Use [private reporting](SECURITY.en.md) if a report could reveal personal information.
