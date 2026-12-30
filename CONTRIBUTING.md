# 参与开发 · Contributing

欢迎提出问题、提交改动或 Fork 后独立开发。请使用虚构数据复现问题，遵循 [MIT 许可](LICENSE) 以及依赖各自的许可。漏洞请使用[私密渠道](SECURITY.md)。

## 开发

1. Fork 仓库，克隆自己的副本，从 `main` 创建主题分支。提交前在 GitHub 邮箱设置中查看自己的 noreply 地址，核对 `git config --local user.name` 和 `git config --local user.email`。
2. 安装 Node.js 24，运行 `npm ci`、`npm run build` 和 `npm test`。开发使用临时的 `DATA_DIR` 和独立端口。请勿复制个人数据库或认证配置。`src` 包含界面，`server` 包含本地服务，`desktop` 包含 Windows 外壳和更新逻辑。
3. 通过 `npm run test:browser` 在 Chrome 或 Edge 中验证界面。Windows x64 上依次运行 `npm run package:win` 和 `npm run test:desktop`。测试默认使用虚构数据，无需模型密钥。
4. 仅暂存计划发布的文件。运行 `git diff --cached`、`git diff --cached --check` 和 `npm run privacy`。若新增文件类型，请在 `scripts/privacy.mjs` 中精确限定其位置。不要将真实数据放入合法源码或测试文件。提交 Pull Request 时说明验证方式和兼容性影响。

Fork and branch from main. Use Node 24 and synthetic fixtures. Run the checks above, inspect the staged diff and submit a pull request describing the change and its privacy impact. Never include real notes, private paths or credentials.

## 维护者发布流程

版本号使用 `主版本.次版本.修订号`。修复增加修订号，兼容的新功能增加次版本，不兼容的改动增加主版本。

1. 在发布分支运行 `npm version patch --no-git-tag-version`，按需要将 `patch` 换为 `minor` 或 `major`。同步 `server/mcp.mjs` 的版本，并在 `CHANGELOG.md` 顶部新增格式为 `## 1.2.1` 的独立版本段，写好中英文更新摘要。涉及数据迁移时补上旧库恢复测试，变更 SQLite 结构时同步更新兼容版本检查。
2. 合并到 `main`，等待 Windows 检查通过。拉取已验证的提交。核对 `git status`、`git log -1` 和 `npm run privacy`。例如版本号为 1.2.1 时，在对应提交执行以下命令。

```sh
git tag -a v1.2.1 -m "IdeaBook 1.2.1"
git push origin v1.2.1
```

3. [Actions](https://github.com/LuckyByDefault/IdeaBook/actions) 会从干净的检出目录构建、测试、检查并传递单个安装包。独立发布任务确认标签指向主分支历史、版本与标签一致，生成签名清单、SHA-256 和说明，再将草稿发布到 [Releases](https://github.com/LuckyByDefault/IdeaBook/releases)。常规提交和 PR 不发布。发布后在测试工作区验证旧版升级。发布过的版本保留原标签和安装包，修复另发新版本。
4. 出现严重问题先撤下有问题的发行版，把最近稳定版设为 Latest。客户端不自动降级。按[使用指南中的恢复步骤](docs/guide.md#更新与恢复)保留现有工作区，并使用匹配版本的快照验证恢复，尽快发布修复版。

## 独立发行

复用代码时请更换应用标识、产品名、数据目录、凭据命名空间、更新缓存、默认端口和更新来源，避免覆盖官方安装。请同步修改 `desktop/manifest.mjs` 的仓库和公钥、工作流的仓库限制及文档链接。独立生成 Ed25519 密钥，公钥使用 SPKI DER 的 Base64，私钥使用 PKCS8 DER 的 Base64。只把私钥放入受保护的 Actions secret `IDEABOOK_UPDATE_KEY` 并安全离线备份。禁止在提交、构建输出或日志中暴露私钥。丢失签名密钥时，旧客户端无法验证新密钥发布的版本，需要可信的手动升级。

Independent distributions must use a separate app identity, workspace, credential namespace, update cache, repository and signing key. The official publishing job is restricted to the upstream repository. Review any change to the release workflow or signing script before merging.
