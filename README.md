# GitHub sync for DeepSeek Harness

Back up DeepSeek Harness settings to your own private GitHub repository and keep several computers in sync, like Magpie's GitHub sync.

Open **Settings › Sync & backup** and choose **Connect GitHub**.

## What is synced

| Item | Where on this computer | In the repository |
|---|---|---|
| Models, providers, plugin settings | `~/.dsh/profiles/<profile>/cordis.patch.yml` | `profile/cordis.patch.yml` |
| Plugin version exemptions | `~/.dsh/profiles/<profile>/compatibility.json` | `profile/compatibility.json` |
| Global patch and instructions | `~/.dsh/cordis.patch.yml`, `~/.dsh/AGENTS.md` | `home/` |
| Your skills | `~/.dsh/skills/<name>/` (not symbolic links other apps add) | `home/skills/` |
| Installed plugins | the profile's `package.json` | `plugins/plugins.json` |
| Sources of plugins installed from a local folder | the linked folder | `plugins/local/<name>/` |
| API keys and `.env` | `~/.dsh/.credentials.yaml` `refs`, `~/.dsh/.env` | `secrets/secrets.enc`, encrypted |

Sessions, attachments, caches and sign-in records are not synced. `MAGPIE_GATEWAY_KEY` is left out by default because Magpie writes it on each computer.

Paths under your home folder are stored as `{{DSH_SYNC_HOME}}` in configuration files, so another user name still works.

## Encryption

Secrets are encrypted with AES-256-GCM. The key comes from your sync passphrase through scrypt (N=32768, r=8, p=1) with a random salt kept in `dsh-sync.json`. The passphrase is never uploaded; `dsh-sync.json` keeps only an HMAC that tells a wrong passphrase apart, and one HMAC per secret so two computers can tell which secret changed without decrypting.

## How sync decides

Each computer remembers the hashes of every item at its last sync. An item that changed only here is uploaded; one that changed only on GitHub is downloaded; one that changed on both sides is a conflict that waits for **Keep this computer's** or **Use GitHub's**. **Upload only** never downloads; **Restore from GitHub** takes GitHub's version of everything that differs. All uploads of one sync are one commit.

Before a sync overwrites or removes a local file, the file is copied to `~/.dsh/storages/github-sync/backups/<time>/`. The last 20 syncs are kept.

## New computer

1. Install DeepSeek Harness and this plugin (**Plugins › Add plugin**).
2. In **Settings › Sync & backup**, connect the same repository with the same passphrase.
3. Choose **Restore from GitHub**. Plugins from npm are installed again, local plugin folders are cloned from their Git remote and completed from the backup, then installed.

## Agent tool

`github_sync` with `action` `status`, `preview` or `sync`.

## Development

The page is built from `client/*.js`: run `./build.sh` after editing them.
