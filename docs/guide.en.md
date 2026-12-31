# IdeaBook user guide

[Home](../README.en.md) · [Download for Windows x64](https://github.com/LuckyByDefault/IdeaBook/releases/latest) · [简体中文](guide.md)

## Install and use

1. Download the Windows installer from [Releases](https://github.com/LuckyByDefault/IdeaBook/releases/latest). Compare its SHA-256 using PowerShell `Get-FileHash` with `SHA256SUMS.txt`. Windows may display an unknown publisher because this build has no Authenticode certificate.
2. Open IdeaBook and enter text, paste images or drop files. Use **直接保存** for a manual draft, **AI 整理** for assistance, and **确认保存** to save. Under **设置 → 模型**, set up ChatGPT, Codex, Kimi Code, Kimi API or DeepSeek. Service availability and charges depend on your account. Optional media extraction requires FFmpeg and FFprobe on PATH.
3. **分享** exports a note to PDF, HTML, Markdown, Word or an image. **设置 → 数据** exports a full SQLite backup. **每日灵感 → 推送设置** enables a daily suggestion from excerpts of up to three notes. Automatic suggestions are off by default.
4. Close the window to keep the app in the tray. Quit via the tray to stop the local service. The default library is `%LOCALAPPDATA%\IdeaBook\data\ideabook.sqlite`. Each installation uses its own workspace. The app and a browser on the same PC can share [the same service](http://127.0.0.1:3210/).

Use the selector next to the editor to apply one provider to all supported steps. Choose **分步** to override image analysis, research, writing, revisions, knowledge Q&A or article extraction. You can change image and search choices for one request before sending it. A separate vision provider receives the images and their names. The writing provider receives the resulting text.

Kimi uses a [Moonshot API key](https://platform.moonshot.cn/console/api-keys). Kimi Code uses the [official CLI](https://github.com/MoonshotAI/kimi-code) with `kimi login`. The CLI may store session history. Select a separate provider for images or send only text. ChatGPT and Kimi Code search availability depends on the account, CLI and supported tools.

## Privacy and updates

Notes, attachments, preferences, history and backups are stored unencrypted. Protect your files and set a strong workspace password on shared computers. A self-hosted instance is one shared workspace. Keep development servers private. AI requests send the selected context to the provider. Public WeChat articles load directly from WeChat. If verification is required, paste the text or attach screenshots. Other articles use Kimi or DeepSeek. Audio transcription requires explicit opt-in and uses DeepSeek. Local MCP access is off by default. When enabled, review and approve the exact notes for each request. Other programs with direct disk access are outside this control.

Sign in to [GitHub CLI](https://cli.github.com/) and choose **GitHub → 我的全部仓库 → 同步到本机**. A manual sync updates text from your owned public and private projects on the default branch. It skips files over 256 KB, binaries, common credential files, generated output and dependencies. The separate local SQLite file is unencrypted and excluded from note backups and MCP. Use **清除副本** to remove it.

**知识库问答** searches local code, documents and notes. Review each excerpt and select up to six sources before sending to AI. A snippet you add to a draft is treated as ordinary note content. Search **他人的公开代码** separately using public keywords. Scheduled ideas can rotate through your public READMEs. **设置 → 数据 → 仅使用本机资料** pauses new online operations, including model calls, scheduled tasks, backups, sync and update checks. Requests already sent cannot be recalled.

**公开网页查重** enables optional web searches with the selected provider. You can also include public GitHub search. Both are off by default. Search terms derived by the model may reveal personal interests. Daily settings are independent. The generation model receives the selected material. The evaluation model receives the candidate, public excerpts and up to eight recent in-scope idea excerpts. Up to three attempts may incur extra charges. The app prioritizes distinct approaches, then useful improvements. It skips unsupported ideas and requires comparisons with links to at least two different sites. Searches cannot prove originality.

The desktop app checks GitHub Releases on startup and every 24 hours. Set `autoCheck` to `false` in the local `workspace.json` to opt out. Use **设置 → 数据 → 检查更新** for a manual check. The client verifies the Ed25519 manifest, asks before downloading and again before installation, checks the backup and verifies the installer SHA-512. Versions before 1.2 need a manual upgrade. Back up and quit first.

Pre-upgrade snapshots are stored under `backups` next to the database. To recover, quit the desktop and server, move the entire data directory aside, recreate the empty directory, copy the chosen snapshot into it as `ideabook.sqlite` and start a compatible version. Preserve the original folder and its WAL files separately. Keep an independent backup on another disk.

## Build from source

Use Node.js 24 and npm. From a fresh checkout run

```sh
npm ci
npm run build
npm test
npm start
```

Visit [localhost](http://127.0.0.1:3210/). Source builds default to `data/`. For development use a separate `DATA_DIR`. On Windows, `npm run package:win` builds an x64 installer in `release/windows/`. See the [contribution and release guide](../CONTRIBUTING.md).
