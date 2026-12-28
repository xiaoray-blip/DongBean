# Working on English UI and regional content

Both builds start at [main.tsx](../main.tsx) and render [PlatformRoot](../platform/PlatformRoot.tsx). The English variant shares the island, canvas and desktop code. It does not translate arbitrary interface strings, generated text or service responses. Expect some Chinese UI even with an English build.

## Choose a build

Run these scripts from the repository root after `npm ci`. Each row lists alternatives.

| Target | Default | English |
| --- | --- | --- |
| Web development | `npm run dev -- --host 127.0.0.1` | `npm run dev:en -- --host 127.0.0.1` |
| Web production | `npm run build` | `npm run build:en` |
| Electron with the Vite server | `npm run dev:electron` | `npm run dev:electron:en` |
| Local desktop files and engine | `npm run build:desktop` | `npm run build:desktop:en` |
| Windows electron-builder targets | `npm run build:electron` | `npm run build:electron:en` |

All production builds write to `dist/`. To test the English local desktop build on Windows, run `npm run build:desktop:en` followed by `& .\node_modules\.bin\electron.cmd .` in PowerShell. The `start:electron` script would run the default desktop build again. The Vite server path skips the local companion binding in [main.cjs](../../electron/main.cjs). See the [build guide](../../BUILDING.zh-CN.md) for prerequisites and isolated profiles.

## Trace a language mismatch

1. **Build variant.** The English scripts set `VITE_APP_LOCALE=en-US`. [Vite](../../vite.config.ts) uses the flag for web manifest metadata and activates the [regional resolver](../../vite.englishRegion.plugin.ts). The entry point also sets the initial document language to `en`.
2. **Import resolution.** Only relative imports targeting `homeBrowseSitePoolData`, `homeBrowseThemes`, `catalog` and `onboarding` directly inside `src/lib` are eligible for replacement with `.en.ts` files. Imports from `.en.ts` modules and [regionBundle.ts](../lib/regionBundle.ts) are exempt so they can access both variants. Adding a file alone will not add an alias.
3. **Runtime state.** [appLocale.ts](../lib/appLocale.ts) starts in `zh-CN`. When [usePersistentState](../lib/usePersistentState.ts) initializes it, a valid locked user setting wins over the build default. To change this value on desktop, open 小岛设置 → 隐私与安全 → 隐私、资源与联网. The [Settings language selector](../components/settings/PrivacySettings.tsx) is disabled in private mode. [WorkspaceSettings](../components/WorkspaceSettings.tsx) saves the choice. Initial HTML language and current UI state can differ. [tr(zh, en)](tr.ts) reads the active value when called. Use the locale subscription for views that need to rerender on changes.
4. **Content selection.** Runtime helpers in [regionBundle.ts](../lib/regionBundle.ts) select the catalog, themes, embedded sites and provider presets. [homeBrowseSitePool.ts](../lib/homeBrowseSitePool.ts) resolves an asset URL for the [default manifest](../../public/browse-sites/manifest.json) or [English manifest](../../public/browse-sites-en/manifest.json). A normal locale change resets registered data caches. It cannot undo Vite's static import choices.

When changing content, check both builds with `npm run check:web`, then verify the actual screen with a fresh profile and again with a saved language choice. Inspect labels, site batches and navigation independently. A successful build checks compilation and bundling only.
