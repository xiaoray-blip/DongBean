# Privacy controls and stored data

[简体中文](PRIVACY.md) · [Home](README.en.md) · [Report privately](SECURITY.en.md) · [Optional server](server/README.en.md)

Start from the island’s privacy and resource settings. A desktop lookup, a remembered task preference, a web article stored for learning and a model training run have independent conditions.

## Pick the right control

| Goal | Control and effect |
| --- | --- |
| Pause the personal workspace | Save temporary work first. Private mode ends the current personal session. Previously granted features can resume when you leave it |
| Stop online lookups | Turn off online resource discovery. Existing indexes remain. A web proxy also pauses this discovery path. Opening an external site still contacts that site |
| Stop context readings | Disable **both** foreground app inference and context in local preferences. Either can request the active app and title. The main process also requires `DONGBEAN_FOREGROUND_CAPTURE=1` and checks its runtime state |
| Control task preferences | Review the feedback and resource-memory switches separately in the workspace. A suggestion can be used without authorizing model training |
| Control external model use | Check the selected provider and the displayed scope. A configured remote service may receive task data and retain its own logs |
| Manage training | Inspect the plan, permitted examples, evaluation records and active adapter separately. See [training](docs/V4-TRAINING.md) |

Read [the settings](src/components/settings/PrivacySettings.tsx), [consent revisions](src/lib/networkConsent.ts) and [the desktop gates](electron/main.cjs). Old grants do not override a newer revocation.

## Where information lives

- Browsers use origin storage for preferences and drafts. [Web service settings](src/lib/serverConfig.ts) can include a management credential in `localStorage`. Avoid saving one in a shared browser.
- The [desktop connection settings](electron/desktopServices.cjs) use `safeStorage` for `server-config.enc` and refuse to save if encryption is unavailable. The [password-protected workspace](electron/vaultV3.cjs) encrypts a checkpoint in `profile-v3.sqlite`. Keep exported files, project material and backups protected separately.
- New article collection in the separate [learning vault](electron/learningVault.cjs) is a preview for an unpackaged desktop process with `DONGBEAN_LEARNING_PREVIEW=1`, available storage and explicit permission. The packaged build does not enable new collection through this feature. [Withdrawal](electron/learningController.cjs) can keep existing material. Remove a domain or clear the data separately.
- Model directories, local adapters, saved projects, backups and any independent server have separate lifecycles. A settings reset cannot certify removal from these locations or from third parties.

## Clear data or report a problem

[Reset](src/components/WorkspaceSettings.tsx) replaces the current profile revision and requests cleanup of local personal data, context memory, resource history and learning data. This operation is irreversible. If partial cleanup is reported, reopen the app and recheck the affected stores. Private mode alone does not erase existing material.

Reproduce issues with invented inputs. Remove names, file paths, queries, account details, identifiers, screenshots containing private information and all credentials. For unexpected access or disclosure, use the [private reporting process](SECURITY.en.md).
