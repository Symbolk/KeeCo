# P25d 安装目标：标准包到持久组件与撤销

2026-09-19，交已完成格式实现及 E01 独立审查的 Codex 智能体接续。
目标是把 Agent Plugins / Agent Skills 静态标准包接进现有插件平台，形成真实
受租户约束的注册、安装、升级、组件资产绑定与撤销行为。原有格式测试 root
已独立 71/71；本任务不能用 registration=null 或安装接口 stub 结束。

## 唯一写入窗口

允许 `packages/plugin-platform/src/**`、`packages/imports/src/**`、新
`apps/api/src/standard-plugin-import.ts` 薄适配、新
`tests/agent-plugins-install.test.ts`、`tests/agent-plugins-install-pg.test.ts`、
`tests/agent-plugins-install-api.test.ts`、此前三份标准格式测试与其 fixtures，
`docs/verification/P25d-install.md` 和候选 `P25d-install-schema.sql`。

不改 skills/artifacts/runtime/contracts/identity/model-gateway/protocol-*、
app.ts/其他API、根metadata/依赖/历史SQL/前端。跨域直接消费已存在公开端口，
缺口给精确声明，由 root 协调原 owner；不能偷偷改另一个 writer 的类型。
新增依赖先给 root，优先结构端口，不让 imports 与 plugin-platform 相互依赖。

## 结果要求

- 读取 README、architecture、AGENTS、现有平台/导入/Artifact 服务及
  P25d-format.md。保持原格式和原插件生命周期兼容，底层仍官方 Cordis。
- 标准原始 version 可缺省/非 SemVer；持久源版本与内部内容修订身份明确
  分开。不得伪造源 SemVer，也不能放宽整个旧插件版本校验使旧语义漂移。
  同内容导入/安装幂等，同 key 不同内容冲突可审阅；无 latest 静默替换。
- 成分为 skill / mcp-server / 资产的持久映射，引用必须指向同租户实际 ready
  Artifact 且 digest/字节数一致。资产从独占 staging 获取的不可变字节上传，
  不能仅凭 handoff 摘要宣布存在，也不在运行时重开不可信原目录。
- 不受信组件不进入 API 进程执行；安装不会运行脚本/启动 MCP/伪造工具成功。
  激活消费明确的外部运行/技能发布授权端口；当前主体、安装 revision、
  controlVersion、授权与资产状态必须复验，不相信包声明的 trust/permissions。
- 安装/升级/禁用/撤销与组件映射一致；故障、中途上传/提交失败、重复投递、
  CAS冲突不留下可执行半状态，不删除别的租户/已共享制品。旧修订和审计可追溯。
  资源释放由实际 owner 确认，Monitor/desired state 不能代替实际已关闭。
- 薄 API 仅适配已认证可信上下文和标准输入，独立于 app.ts 组合；禁止请求
  body 自带 actor/tenant 权威、无数据库自动内存成功或默认管理员。给明确
  生产注册接点。标准包供应/字节限制沿用已验收 parser/reader。
- 内存领域 + 真实 ArtifactService（可用临时FsBlobStore）集成测试验证：
  最小包、非SemVer、双组件包、导入不执行、跨租户/未ready/摘要漂移拒绝、
  安装幂等及冲突、升级中断/CAS、撤销后组件不可执行、真实资源close失败。
  编写 PG 持久/重开/原子性测试给 root 执行，不能只覆盖接口形状。
- 报告真实可用组件链、未接运行端口及生产组合所需项，不据安装通过宣称
  完整 MCP/ACP/独立对端互操作。原标准/旧imports与plugin-platform纯回归保持。

在目标内自主实现、验证、修复到交付，不逐步等批准。Node24 固定 PATH。
禁止 PG、全仓check、真实配置/密钥、生产数据操作、提交发布；root 统一迁移
编号/metadata/最终生产装配。具体标准以仓库固定官方快照及已读官方规范为准，
有新规范疑点再查原始官方来源；不改官方快照迁就实现。
