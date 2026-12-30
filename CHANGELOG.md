# IdeaBook 更新记录

## 1.3.0

- 「文章链接」可直接读取微信公众号公开文章的文字，无需 DeepSeek 密钥。遇到微信验证时可粘贴正文或截图。
- 新增 GitHub 资料入口。通过本机 GitHub CLI 预览自己的公开仓库、搜索公开项目和代码片段，确认后再保存到笔记。
- 「每日灵感 → 推送设置」可选择仓库和公开网页查重。最多构思三次，优先新方向，也可提供实用改进。查重结果附对比链接、具体差异和验证方法。联网查重默认关闭。

Read public WeChat articles directly, import public GitHub sources and optionally check daily ideas against existing work on the web. Reviewed ideas include comparisons and links.

## 1.2.1

- 更新 PDF 解析、版本比较和构建依赖，修复 GitHub 依赖扫描报告的安全问题。
- 工作区和数据库格式保持不变。1.2.0 用户可在「设置 → 数据 → 检查更新」查看并确认升级。

Security update for PDF processing, version comparison and build dependencies. No database format changes.

## 1.2.0

- 首次开源发布 Windows x64 客户端。支持图文、网页、文档和音视频笔记，AI 整理后由你确认保存。
- 每日灵感可定时生成。本机智能体只能通过授权接口取得当次勾选笔记的标题和正文。
- 新增托盘和设置中的更新检查，支持签名验证、下载确认、安装前数据库备份和较新数据库保护。
- 旧版用户请先在「设置 → 数据」下载完整备份，再从托盘退出并安装此版本。

First open-source release. Includes multimedia notes, AI-assisted drafts, opt-in daily ideas, per-request local agent access and verified updates with pre-upgrade backups.
