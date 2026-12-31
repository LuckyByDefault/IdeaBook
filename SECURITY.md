# 安全与隐私 · Security

请使用[私密漏洞报告](https://github.com/LuckyByDefault/IdeaBook/security/advisories/new)提交安全问题。优先支持最新稳定版。请用虚构内容描述复现步骤，附软件版本和影响范围。请勿公开数据库、备份、密钥、授权地址、令牌、设备路径、配置或未脱敏的日志与截图。

笔记、附件和备份以明文存放在个人工作区。请保护系统账户和磁盘，勿把工作区授权给不可信的本机进程。MCP 授权只约束 IdeaBook 提供的接口。共享同一服务的用户可见同一工作区。外部部署须使用 HTTPS 和强密码。

更新检查访问 GitHub 的固定发布地址，不附加笔记、密钥或设备标识。GitHub 会接收常规网络请求信息，如 IP 地址。客户端校验内置公钥对应的 Ed25519 签名与安装包 SHA-512。首次手动下载请从官方 Releases 获取，并核对 SHA-256。签名清单不替代 Windows 发布者证书。

GitHub 资料通过本机已登录的 GitHub CLI 只读获取。仅在手动同步后将个人仓库的部分文本保存在单独的本机 SQLite 文件中，包含私有资料。该文件为明文，不加入笔记备份、导出或 MCP。敏感文件过滤不能保证发现所有秘密，请在发送给模型前查看文件名和摘录。主动添加到草稿和保存为笔记的内容按普通笔记处理。关闭外部联网可使用「设置 → 数据 → 仅使用本机资料」，已经发出的请求无法撤回。公开网页查重默认关闭。启用后，主题词会发送给所选搜索服务，可选附加 GitHub 检索。自动过滤无法确保完全脱敏。请为涉及个人生活、工作或健康的记录谨慎选择取材目录。查重范围与发送内容详见[指南](docs/guide.md)。

分步处理会在服务间传递结果。读图服务收到图片和文件名，整理服务收到图像解读、当前材料及检索摘录。研究助手将确认过的检索词发送给选定服务。Kimi Code 使用本机 CLI 的配置和登录，可能保留会话记录，请在共用账号或设备上谨慎使用。Kimi 与 DeepSeek 密钥分开保存。定时推送的服务选择独立于编辑器。

Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/LuckyByDefault/IdeaBook/security/advisories/new). The latest stable version receives security fixes. Include the version and a minimal synthetic reproduction. Omit personal paths, tokens, notes, databases, logs and screenshots with identifying information. Protect your unencrypted local library and backups. Agent approvals apply only to this application's MCP interface. GitHub receives normal network metadata during update checks.
