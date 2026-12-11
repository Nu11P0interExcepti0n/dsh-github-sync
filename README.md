# GitHub sync for DeepSeek Harness

Sync DeepSeek Harness settings across computers through your own private GitHub repository, and keep local backups, like Magpie's Sync & backup page.

Open **Settings › Sync & backup**.

## What is synced

Each category has its own switch under **What to sync**.

| Category | On this computer | In the repository |
|---|---|---|
| Settings and models | `~/.dsh/profiles/<profile>/cordis.patch.yml`, `compatibility.json`, `~/.dsh/cordis.patch.yml`, `~/.dsh/AGENTS.md` | `profile/`, `home/` |
| API keys | `~/.dsh/.credentials.yaml` `refs`, `~/.dsh/.env` | `secrets/secrets.enc`, encrypted |
| Skills | `~/.dsh/skills/<name>/`, not symbolic links other apps add | `home/skills/` |
| Plugins | packages installed from npm or a Git repository, and the official optional bundles that are on | `plugins/plugins.json` |

Plugins installed from a local folder (`link:`, `file:`) are not synced; install them on each computer yourself. Sessions, attachments, caches and sign-in records are not synced. `MAGPIE_GATEWAY_KEY` is left out because Magpie writes it on each computer. Without a sync passphrase, API keys stay on this computer.

Paths under your home folder are stored as `{{DSH_SYNC_HOME}}` in configuration files, so another user name still works.

## GitHub sync

**Sync now**, **Preview sync** (a dialog listing what would be uploaded, downloaded, deleted or needs a choice), **Automatic sync** every 3, 15 or 30 minutes or 1 hour, **This computer** two-way or upload only, and **Restore from GitHub**.

Each computer remembers the hashes of every item at its last sync. An item changed only here is uploaded; one changed only on GitHub is downloaded; one changed on both sides waits for **Keep all from this computer** or **Use all from GitHub**. All uploads of one sync are one commit. When a new computer connects to a repository that already holds a backup, automatic sync waits until you choose **Restore from GitHub** or **Merge**; a merge keeps the plugins of both computers.

## Local backups

- **Export** writes the chosen categories to one `.dshbackup` file. With API keys included, the whole file is encrypted with the sync passphrase; without them it is gzip-compressed JSON.
- **Import** reads such a file, shows what it holds and lets you choose categories. Settings and skills are replaced with the backup's versions; plugins and API keys are only added.
- **Automatic backup** (every hour, 6 hours, day or week), **Keep** (3, 7, 14 or 30 backups) and **Backup folder** (`~/.dsh/storages/github-sync/backups` by default).
- **Versions** lists the backups; any one can be restored by category.

A sync, restore or import that changes this computer first writes a backup of everything, listed in **Versions** as made before a sync or an import.

## Encryption

Secrets are encrypted with AES-256-GCM. The key comes from your sync passphrase through scrypt (N=32768, r=8, p=1) with a random salt. In the repository the salt sits in `dsh-sync.json` with an HMAC that tells a wrong passphrase apart, and one HMAC per secret so two computers can tell which secret changed without decrypting. The passphrase is never uploaded.

## New computer

1. Install DeepSeek Harness and this plugin (**Plugins › Add plugin**).
2. In **Settings › Sync & backup**, connect the same repository with the same passphrase.
3. Choose **Restore from GitHub**. Plugins from npm and Git repositories are installed again, and official optional plugins are turned on.

## Agent tool

`github_sync` with `action` `status`, `preview`, `sync` or `backup`.

## Development

The page is built from `client/*.js`: run `./build.sh` after editing them. Tests run without a network: `node test/sync.test.mjs`, `node test/v2.test.mjs`, and `node test/render.cjs zh` to render the page as text.
