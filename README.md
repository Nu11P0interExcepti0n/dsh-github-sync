# DSH GitHub Sync · DeepSeek Harness 同步与备份插件

把 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的设置同步到你自己的私有 GitHub 仓库，换电脑时一键恢复；也能只做本机备份、导出和导入。

[English](#english)

## 功能

- **一个自动时间**：关闭 / 15 分钟 / 每小时（默认）/ 每天。到点先备份到本机，连上 GitHub 时同时同步；内容没变就跳过。本机改动约 1 分钟内也会自动上传。
- **GitHub 同步**：立即同步、预览差异、双向同步或只上传、从 GitHub 恢复。GitHub 上始终只保留最新一份。
- **按类别开关**：设置与模型、API Key、技能、插件，每类下面列出本机实际有哪些内容。
- **预览看差异**：配置文件逐行显示增删；插件清单显示安装、卸载、换版本；API Key 只说明增改删，不显示值。
- **两台电脑都改过**：自动同步跳过这些项，等你看完差异再选用哪一边。
- **本机备份**：保留 3 / 7 / 14 / 30 份（默认 14），版本列表默认收起、展开后可按类别恢复任一份；导出、导入 `.dshbackup` 文件。
- **改动前先备份**：同步、恢复或导入改动本机之前，自动备份一份，弄错了可以从“版本”里退回。
- **导入前看清楚**：导入和恢复的对话框会列出要写入的 API Key、变量名和每个插件的来源，确认后才动手。

## 功能截图

![同步与备份设置页](docs/images/page.png)

*设置 › 同步与备份：顶部是同步状态；下面依次是自动时间与保留份数、GitHub 同步、同步内容（列出本机实际有哪些内容）、本机备份和高级设置。*

![预览同步](docs/images/preview.png)

*预览同步：左边按“下载 / 上传”分组列出要变的项，右边是逐行差异；插件清单显示要安装或打开的插件，API Key 只说明改了哪个，不显示值。*

![本机备份版本](docs/images/versions.png)

*本机备份的版本列表默认收起，展开后每一份都能按类别恢复。*

![新电脑发现已有备份](docs/images/new-computer.png)

*新电脑连上已有备份时，自动同步会先暂停，等你选“从 GitHub 恢复”或“合并”。*

<details>
<summary>深色主题</summary>

![深色主题](docs/images/page-dark.png)

</details>

## 同步哪些内容

| 类别 | 本机位置 | 仓库里 |
|---|---|---|
| 设置与模型 | `~/.dsh/profiles/<profile>/cordis.patch.yml`、`compatibility.json`、`~/.dsh/cordis.patch.yml`、`~/.dsh/AGENTS.md` | `profile/`、`home/` |
| API Key | `~/.dsh/.credentials.yaml` 的 `refs`、`~/.dsh/.env` | `secrets/secrets.enc`（加密） |
| 技能 | `~/.dsh/skills/<名字>/`，其他应用链接进来的不算 | `home/skills/` |
| 插件 | 见下 | `plugins/plugins.json`，必要时 `plugins/local/` |

插件按来源处理：

- 从 npm 或 Git 仓库安装的插件、打开的官方可选插件：记下安装方式，别的电脑原样安装。
- 从本地文件夹安装、并且文件夹有 Git 远程的插件：只记录远程地址、分支和提交，**不上传代码**。别的电脑把它克隆到同一位置再安装。有没推送的提交或未提交的改动时，同步结果会提醒你，因为别的电脑拿不到。
- 从本地文件夹安装、但没有 Git 远程的插件：上传源码（遵守 `.gitignore`，跳过 `node_modules`），别的电脑写回原位置再安装。
- 本插件自己不随同步：每台电脑要先装好它才能同步，同步过程中也不会重装它自己。设置页里它显示为划掉的标签。

不同步：会话记录、附件、缓存、登录状态。`MAGPIE_GATEWAY_KEY` 默认不同步，因为 Magpie 会在每台电脑上自己写入。没有设置同步口令时，API Key 只留在本机。配置文件里的用户目录存成 `{{DSH_SYNC_HOME}}`，换了用户名也能用。

技能和插件源码里的密钥文件（`.env`、`*.pem`、`id_rsa` 等）不会上传，也不会被同步删除，始终只留在本机。

## 安装

1. 打开 DeepSeek Harness，进入 **插件**，点 **添加插件**。
2. 填入本仓库地址 `https://github.com/Nu11P0interExcepti0n/dsh-github-sync`。也可以先 clone 到本地，再填本地目录路径。
3. 安装完成后刷新页面（Cmd+R）。**设置** 里会多出 **同步与备份**。

> 用本地目录安装时，DeepSeek Harness 会直接链接这个目录，而不是复制一份。所以装好以后不要删除或移动这个目录。

## 使用

1. 在 GitHub 新建一个私有仓库，比如 `dsh-backup`，再建一个只授权这个仓库、权限为 Contents 读写的 [Fine-grained token](https://github.com/settings/personal-access-tokens/new)。想让插件自动建库，就授权 All repositories 并加 Administration 读写。
2. 打开 **设置 › 同步与备份**，点“连接 GitHub”，填令牌、仓库和同步口令。
3. 新电脑：装好 DeepSeek Harness，按上面的步骤从 GitHub 装好本插件，再连接同一个仓库、输入同一个口令。插件发现仓库里已有备份时会暂停自动同步，等你选“从 GitHub 恢复”或“合并”。

## 加密

API Key 用 AES-256-GCM 加密，密钥由同步口令经 scrypt（N=32768, r=8, p=1）加随机盐派生。仓库的 `dsh-sync.json` 只存盐和校验值，用来识别口令输错；每个 Key 另存一个 HMAC，两台电脑不用解密就能判断哪个 Key 变了。口令不会上传。在“高级 › 同步口令”里更换口令时，GitHub 上的 Key 会用新口令重新加密，其他电脑需要改用新口令。

导出时，包含 API Key 的文件一定加密；不含 Key 时也可以自己勾选加密，因为设置文件里可能写着令牌。

## 安全说明

- **仓库里的内容会在这台电脑上运行。** 插件、插件配置和 `AGENTS.md` 同步下来后会装好并生效。所以：GitHub token 只授权这一个备份仓库（Fine-grained、Contents 读写），不要给其它权限；仓库必须保持私有，一旦发现变成公开，插件会拒绝再上传。
- **不要导入来历不明的 `.dshbackup` 文件。** 未加密的备份里携带的 API Key 和 `.env` 变量会被丢弃，但插件、配置和 `AGENTS.md` 仍会照常写入并运行。
- 上传和写入都会校验路径：带 `.git`、`node_modules` 的路径、跳出用户目录的路径一律拒绝；本插件自己的目录不会被同步内容覆盖。
- 备份文件解压有大小上限，加密参数只接受本插件自己写出的取值，防止恶意文件耗尽内存。
- token 只发往 `api.github.com`，不受配置文件影响。
- Agent 调用的 `backup` 在内容没变时会跳过，不会把旧版本挤出保留列表。

## Agent 工具

会话里可以让 Agent 调用 `github_sync`：`status`（状态）、`preview`（预览）、`sync`（同步）、`backup`（本机备份）。恢复、合并、导入和处理冲突只能在设置页里操作。

## 开发

页面由 `client/*.js` 拼成，改完运行 `./build.sh`。测试不联网，用假的 GitHub 和临时目录：

```sh
node test/sync.test.mjs && node test/v2.test.mjs && node test/diff.test.mjs \
  && node test/local-plugins.test.mjs && node test/passphrase.test.mjs && node test/review.test.mjs \
  && node test/hardening.test.mjs
node test/render.cjs zh   # 把页面各状态渲染成文字检查
node test/safety.test.mjs # 数据安全与安全性回归测试
node test/hardening.test.mjs # 安全加固回归测试（路径、解压、加密参数、密钥文件、私有仓库）
```

截图用 `test/shots/` 生成：在一个临时目录里放好 npm 上的 `react@18.3.1`、`react-dom@18.3.1` 和 DSH 的主题 CSS（`design-platform.css`、`base.css` 等），然后运行 `test/shots/capture.sh <临时目录> <输出目录> connected preview versions newComputer connected:dark`。页面用的是真实的 `client.js` 和 DSH 自己的样式，数据来自 `test/shots/scenarios.js`。

---

<a id="english"></a>

## English

Sync DeepSeek Harness settings across computers through your own private GitHub repository, and keep local backups, export and import.

- **One schedule**: off, 15 min, hourly (default) or daily. Each time it backs up locally and, when connected, syncs with GitHub; unchanged content is skipped. Local changes also upload within about a minute.
- **GitHub sync**: Sync now, preview differences, two-way or upload only, restore from GitHub. GitHub keeps only the latest state.
- **Per-category switches**: settings and models, API keys, skills, plugins, each listing what this computer holds.
- **Preview** shows line differences of configuration files, plugin installs, removals and version changes, and API key changes without values.
- **Local backups**: keep 3, 7, 14 or 30 (default 14); the version list is collapsed until opened, and any version can be restored by category; export and import `.dshbackup` files. Every sync, restore or import that changes this computer backs it up first.
- **Know what an import writes**: the import and restore dialogs list the API keys, variables and plugin sources before anything changes.

Plugins installed from npm or a Git repository and official optional bundles are installed the same way elsewhere. A plugin installed from a local folder that has a Git remote syncs as a link (remote, branch, commit) and is cloned on the other computer; its code is not uploaded, and unpushed commits or uncommitted changes are reported. Only a local plugin without a remote has its source uploaded. This plugin itself is not synced: each computer installs it before it can sync.

API keys are encrypted with AES-256-GCM using a key derived from your sync passphrase with scrypt; the passphrase is never uploaded.

Key files inside skills and plugin sources (`.env`, `*.pem`, `id_rsa` and the like) are never uploaded and never deleted by a sync; they stay on this computer.

**Security.** Whatever is in the repository runs on every computer that syncs it: plugins, plugin configuration and `AGENTS.md` take effect once they arrive. Grant the GitHub token access to this one backup repository only (Fine-grained, Contents read and write), and keep the repository private — if it becomes public, the plugin refuses to upload again. Do not import a `.dshbackup` file you did not make yourself: API keys and `.env` values inside an unencrypted file are dropped, but its plugins, configuration and `AGENTS.md` are still written and run. Every path is checked (`.git` and `node_modules` segments and anything outside the home folder are refused, and this plugin's own folder is never overwritten); archives are capped in size and only this plugin's own key-derivation settings are accepted; the token goes to `api.github.com` only; and an agent's `backup` is skipped when nothing changed.

**Install:** in DeepSeek Harness, open **Plugins** › **Add plugin**, enter `https://github.com/Nu11P0interExcepti0n/dsh-github-sync` or a local clone's path, then reload the page. **Settings** gains **Sync & backup**. Agents can call `github_sync` with `status`, `preview`, `sync` or `backup`.
