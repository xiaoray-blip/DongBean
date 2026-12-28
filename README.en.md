# DongBean

[简体中文](README.md) · [User guide](docs/HAVEN.md) · [Technical report](docs/SERVICE-CYCLE.md) · [Documentation](docs/README.md) · [Contributing](CONTRIBUTING.en.md)

**Tell DongBean what you want to make.** Describe any goal in your own words. With the tools available and the permissions you grant, DongBean can help you create a table of changes, a schedule or a tool you can use again.

## How it works

1. **Describe the result.** In the Chinese desktop interface, ask “帮我做一个去重、排序并编号的清单工具” to create a tool that removes duplicates, sorts rows and numbers them.
2. **Check the steps.** Adjust the proposed rules if needed, paste your rows and click “整理并核对” to run the tool.
3. **Keep what you need.** Export the cleaned list or save the tool to use its rules on another list.

| Start on the island | Make a reusable list tool |
| --- | --- |
| [![Desktop island with file, conversation and exploration controls](docs/images/island.png)](docs/images/island.png) | [![Three sample rows reduced to two distinct items](docs/images/list-tool.png)](docs/images/list-tool.png) |

## Quick start

Use Windows x64, Node.js 24 and npm. Open PowerShell in the project root. The first installation downloads dependencies. The desktop build also uses the Windows .NET Framework tools listed in the [build guide](BUILDING.zh-CN.md).

```powershell
npm ci
npm run start:electron
```

**Try the example above.** Enter `B`, `A` and `B` on separate lines. The result should read `1. A` and `2. B`. Drag the saved tool card back onto the island and enter `V`, `U` and `U` to get `1. U` and `2. V`. The card keeps the rules without the original list.

No model weights or online provider are required for this task. After installation, `npm run demo:cycle` runs a separate [synthetic example](scripts/demo-cycle.cjs) covering preparation, adoption and undo. The screenshots show the Chinese interface. See [language support](src/en/README.md) for the English build.

## Guides

- [Island and tools](docs/HAVEN.md) · [Task resources](docs/RESOURCES.md) · [Workspace and workflows](docs/M36.md)
- [Model configuration](docs/MODELS.md) · [Feedback controls](docs/FEEDBACK.md) · [Training and independent evaluation](docs/AUTOMATIC-REVIEW.md)
- [Architecture](docs/ARCHITECTURE.md) · [Timing](docs/TIME-LOGIC.md) · [Source map](WORKSPACE.md) · [Verification](docs/SERVICE-ACCEPTANCE.md)

The detailed guides are in Chinese. The [technical report](docs/SERVICE-CYCLE.md) illustrates how DongBean turns a request into a usable result.

## Development

| Command | Scope |
| --- | --- |
| `npm run dev -- --host 127.0.0.1` | Browser preview without desktop-only tools |
| `npm run dev:electron` | Desktop UI development. Use `npm run start:electron` to exercise the full local-file engine bindings |
| `npm run check:web` | Web checks and both language builds |
| `npm run check:desktop` | Windows desktop build, service and UI checks |
| `npm run verify:evidence` | Architecture references and their tests |

See the [manifest](package.json) for version and engine requirements. The optional [site pool](server/README.en.md) runs independently.

## Data and contributions

The source archive excludes model weights, personal adapters, private profiles and access credentials. Review [privacy settings](PRIVACY.en.md) before enabling online discovery, memory or training. Use the [contribution guide](CONTRIBUTING.en.md) for issues and pull requests and the [private reporting process](SECURITY.en.md) for sensitive incidents.

Project code uses [GPL-2.0-only](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.en.md) and [distribution notes](LEGAL.en.md).
