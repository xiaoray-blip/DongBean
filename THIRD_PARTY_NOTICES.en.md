# Third-party components and notices

[简体中文](THIRD_PARTY_NOTICES.md) · [Project license](LICENSE) · [Distribution](LEGAL.en.md)

Check the lockfiles and the actual contents of each build. Preserve the original notices in the source tree.

## Included in source

| Material | Location and attribution |
| --- | --- |
| Inherited Dongni code | Keep the [original MIT notice](LICENSES/legacy-dongni-MIT.txt) with the applicable portions |
| 3D island | The [prebuilt module](src/platform/islandCore.js) includes Three.js 0.170.0. Keep the [MIT notice](LICENSES/three-MIT.txt), [scene source and build instructions](tools/island-scene/README.md) and [scene lockfile](tools/island-scene/package-lock.json) |
| Project media | Six PNGs, four WAV files and `intro.webm` under `src/platform`, plus the [site icon](public/favicon.svg). Some art was made with generative assistance. Preserve provenance and document replacement assets |
| Project screenshots | The [island](docs/images/island.png) and [list tool](docs/images/list-tool.png) were captured from the desktop build using a temporary profile and sample data. They appear in the documentation and are excluded from the default desktop package. |
| Technical diagrams | The five figures in the [technical report](docs/SERVICE-CYCLE.md) illustrate the project’s architecture and implementation. They are used only in documentation and excluded from the default desktop package. |
| Sites and tools | Links in the [static site directory](public/browse-sites/) and product descriptions refer to third-party names, sites and software. Review rights separately before redistributing external content |

## Installed or built separately

The [manifest](package.json) and [npm lockfile](package-lock.json) identify React, React DOM, Electron, Vite and other dependencies. Inspect the Chromium and runtime notices included with the actual desktop distribution.

Review the [Python version lock](scripts/python23-lock.json), [package list](scripts/requirements-python23.txt) and [component notes](scripts/python23-notices.txt) for CPython, PyTorch, CUDA libraries, document readers and PyMuPDF’s AGPL or commercial terms. The source archive does not include an installed runtime, model or voice weights, personal adapters or model downloads.

The desktop `build.extraResources` configuration copies the project license as `LICENSE.dongbean.txt`, the `LICENSES` directory and the Chinese inventory. Check each actual output and its upstream notices. Record terms and versions for any added runtime, model, native tool or media.
