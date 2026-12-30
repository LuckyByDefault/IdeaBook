# IdeaBook

[Windows x64 download](https://github.com/LuckyByDefault/IdeaBook/releases/latest) · [简体中文](README.md) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT](LICENSE)

IdeaBook turns rough thoughts, screenshots, links, documents and media into editable notes. Review a draft, answer follow-up questions, and confirm before saving. Keep the first pass independent or select existing material to merge. Search, review reminders, version history and exports work with a local library. The interface is in Simplified Chinese.

## Install and use

1. Download the Windows installer from [Releases](https://github.com/LuckyByDefault/IdeaBook/releases/latest). Compare its SHA-256 using PowerShell `Get-FileHash` with `SHA256SUMS.txt`. Windows may display an unknown publisher because this build has no Authenticode certificate.
2. Open IdeaBook and enter text, paste images or drop files. Use **直接保存** for a manual draft, **AI 整理** for assistance, and **确认保存** to save. Under **设置 → 模型**, configure your own DeepSeek key, local Codex CLI or supported ChatGPT authorization. Service availability and charges depend on your account. Optional media extraction requires FFmpeg and FFprobe on PATH.
3. **分享** exports a note to PDF, HTML, Markdown, Word or an image. **设置 → 数据** exports a full SQLite backup. **每日灵感 → 推送设置** enables a daily suggestion from excerpts of up to three notes. Automatic suggestions are off by default.
4. Close the window to keep the app in the tray. Quit via the tray to stop the local service. The default library is `%LOCALAPPDATA%\IdeaBook\data\ideabook.sqlite`. Each installation uses its own workspace. The app and a browser on the same PC can share [the same service](http://127.0.0.1:3210/).

## Privacy and updates

Notes, attachments, preferences, history and backups are stored unencrypted. Protect your files and set a strong workspace password on shared computers. A self-hosted instance is one shared workspace. Keep development servers private. AI requests send the selected context to the provider. URL extraction, web research and transcription use DeepSeek. Local MCP access is off by default. When enabled, review and approve the exact notes for each request. Other programs with direct disk access are outside this control.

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

Visit [localhost](http://127.0.0.1:3210/). Source builds default to `data/`. For development use a separate `DATA_DIR`. On Windows, `npm run package:win` builds an x64 installer in `release/windows/`. See the [contribution and release guide](CONTRIBUTING.md).
