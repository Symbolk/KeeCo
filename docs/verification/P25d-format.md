# P25d：Agent Plugins / Agent Skills 静态格式切片

2026-09-19，Codex 原生编码智能体完成此窗口。仅修改 `packages/imports/src`、三份获准新测试与本报告；未修改 API、其他领域包、依赖、正式迁移、官方快照或前端。此切片不关闭完整 P25d。

## 标准依据

当日核对 [Agent Plugins 1.0.0 Published](https://agent-plugins.org/specification) 和 [Agent Skills specification](https://agentskills.io/specification)，并在测试中用仓库固定的 `plugin.schema-1.0.0.json`、`mcp.schema-1.0.0.json` 与既有正反样例交叉验证。运行解析器不联网取 schema。规范文字要求的错误处理优先于整份 JSON Schema 的简单失败：未知 manifest 字段报告后忽略；未实现的扩展命名空间不解释其内容；单个坏组件按各自边界处理。

## 实际实现

新增 `packages/imports/src/standard/`：

- `manifest.ts`：标准根 manifest 验证，保留原始元数据，分离已识别字段；缺省/非 SemVer 版本不拒绝、不改写。未验证的扩展命名空间使 `schemaConformant` 为 null，不伪造完整 schema 证明。
- `skill.ts`：显式 `parseAgentSkill`，验证标准 YAML frontmatter、name/父目录一致、description/compatibility 边界、字符串 metadata、实验性 allowed-tools，保留指令字节摘要与正文。工具声明不授予平台权限。
- `mcp.ts`：显式静态 MCP 解析，覆盖 stdio/streamable-http/sse、封闭变体、command/cwd、URL/loopback/HTTP header 规则；保留 args/env/占位符原文，不读或展开宿主环境，不连接或启动服务。
- `package.ts`：标准 `plugin.json`、立即子目录 `skills/*/SKILL.md`、固定 `mcp.json` 发现，格式/组件/资源/准入分层诊断；重复路径、种类冲突、深度及字节上限检查。
- `reader.ts`：实际目录读取，先读并验证根 manifest，再发现其他内容；realpath 包含性、符号链接、regular file/目录种类、文件打开前后身份检查、有界分块读取与资源关闭。MCP 声明先按原始路径经过文件系统解析，再校验包含性，避免 `symlink/../` 被提前词法归一化掩盖。
- `export.ts`：确定性 portable 文件集合与目录清单，保留技能/资产原字节，规范化 root/MCP JSON；丢弃坏技能或错误固定位置并报告差异；对目录读取中依赖内部 symlink 的 command/cwd，改写为实际复制路径并报告差异。输出再次解析验证，不写目的目录、不执行脚本。
- `adapt.ts` / `types.ts`：标准结果、诊断、内部账本身份和 handoff 契约。

现有 `adapt.ts` 的 parse/inspect 与 `handoff.ts` 的 toPluginPackageRegistration 增加显式标准重载；DSH、旧 Skill 市场和旧 MCP descriptor 的调用形状保持不变。公开入口在 `index.ts` 导出。

## 账本身份与消费者边界

`importSources` 增加 `agent-plugins`，没有假借 dsh/skill。当前 agent_import_records.source 是 text，没有该字段枚举约束；本轮未操作数据库。

标准 inspect 的 manifest.version 是仅供账本去重的 `0.0.0+sha256.<digest>`；`report.standard.ledgerIdentityVersion` 明确标注用途，原始 version（包括 null/空字符串/非 SemVer）、原始 manifest、组件、摘要、诊断、来源与准入限制单独保留。该内部身份不传给平台注册，也不冒充源包版本。

标准 `toPluginPackageRegistration` 返回 **registration=null** 的 StandardPackageHandoff，包含 tenant、原始元数据、组件、资产路径/摘要/长度及限制；trust 固定 untrusted、executable 固定 false。旧格式仍返回原注册形状。

尚缺的具体消费者接点：

1. API `/api/v1/imports/ecosystem` 的 market 请求 schema 当前仍是旧市场枚举；本轮没有改 API。组合根需选择已验证标准入口，并显式处理标准 handoff，不得把其 registration=null 当成旧注册对象。
2. PluginPlatformService.registerPackage 与安装服务还需要支持标准原始版本/内部修订身份的区分、组件级安装升级撤销、租户权限与资产引用。未做这一层适配，所以 SemVer 包也不声明可安装。
3. P13 ArtifactService 的受租户约束上传/ready/digest 绑定、技能发布与运行准入尚未接线。当前内存文件字节可导出，handoff 只有摘要，不能据此声称制品已持久存在。
4. MCP client 生命周期、stdio OS 隔离、客户端管理 PLUGIN_DATA、受控占位符展开/凭据注入、远端鉴权与重定向、工具发现/调用/取消/背压/关闭均属后续运行任务。没有从配置或 annotations 推导可信副作用、重试或权限。

## 真实目录与导出边界

纯字节包标记 `provenance=supplied-bytes`、`containment=unverified`。只有实际 reader 标记 directory-read / verified-at-read；这不是安装或运行授权。

Reader 要求调用者在整个读取窗口独占静止 staging 目录。Node 路径 API 不能构成对并发恶意重命名祖先目录的 OS 沙箱；后续安装消费者必须提供该 staging 所有权，不能读取攻击者可同时改写的目录后声称得到安全安装。资源读取后须以已取得的不可变字节/摘要交接，不能在运行时任意重新打开源路径。

允许解析到根内的链接；越界 manifest 拒绝包，越界固定位置或个别 SKILL/MCP 路径按对应组件边界拒绝。FIFO 等非普通文件不会阻塞读取。深度、数量、每文件和总字节都有上限。**没有实现归档展开，也没有声称保留文件权限/可执行位；导出交付字节集合，安装策略另行决定。**

## 实际验证

全部 Node 命令使用固定 PATH：

```sh
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH
```

- `node node_modules/typescript/bin/tsc -b packages/imports`：退出 0。
- `node node_modules/vitest/vitest.mjs run tests/agent-plugins-format.test.ts tests/agent-skills-standard.test.ts tests/agent-plugins-package-reader.test.ts tests/imports.test.ts tests/imports-formats.test.ts`：退出 0，**5 files / 71 tests passed**。最后日志 `/tmp/keeco-p25d-tests.log`，12:27:22 开始。
- `node node_modules/vitest/vitest.mjs run tests/imports-ecosystem-api.test.ts -t '^ecosystem import endpoint without a database'`：退出 0，**2 passed / 2 PostgreSQL tests 明确过滤跳过**，没有数据库访问。日志 `/tmp/keeco-p25d-api-regression.log`。
- `node node_modules/eslint/bin/eslint.js packages/imports/src tests/agent-plugins-format.test.ts tests/agent-skills-standard.test.ts tests/agent-plugins-package-reader.test.ts`：退出 0。日志 `/tmp/keeco-p25d-lint.log`。
- 定向 Prettier 写入及最终 check：退出 0，仅此窗口文件。

回归包括官方 schema/样例的正反判定、规范规定的 schema 例外加载、原始版本与 ledger identity 区分、内存导入记录持久结果、坏组件不污染好组件、标准 Skill 字段/目录限制、MCP 三种配置、占位符不展开、header/URL/path 反例、真实内外链接/FIFO/资源上限、`symlink/../` 外逸与合法内部对应、导出可移植路径与资产字节重解析、旧导入纯单元及无数据库 HTTP 回归。

没有运行 PostgreSQL、npm run check、全仓检查、真实配置读取、旧生产数据迁移、提交或发布。根智能体负责进一步独立验收与整仓集成。
