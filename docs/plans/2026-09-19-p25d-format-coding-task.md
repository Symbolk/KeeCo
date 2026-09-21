# P25d 格式实现：Agent Plugins / Agent Skills 与现有导入交接

2026-09-19 12:12 分派 Codex 原生编码智能体。来源是总计划 P25d 的 P11 格式职责；MCP Client、安装升级撤销、实际调用及互操作仍是完整 P25d 的后续交付，不以本切片关闭整项。

root 当日重新打开官方 [Agent Plugins 规范](https://agent-plugins.org/specification)（仍为 1.0.0 Published）及 [Agent Skills 规范](https://agentskills.io/specification)。固定 schema、来源和版本见 `tests/fixtures/protocols/sources.lock.json`；实现同时核对规范文字与本地 schema，加载包时不在线取 schema。

## 单写入窗口

允许 `packages/imports/src/**`（现有文件保留旧格式兼容）、
`tests/agent-plugins-format.test.ts`、`tests/agent-skills-standard.test.ts`、
`tests/agent-plugins-package-reader.test.ts`、新 `tests/fixtures/agent-plugins/**`，
`docs/verification/P25d-format.md`。

不改 runtime、skills（E01）、identity（P01b）、protocol-a2a、protocol-acp、
Office、model-gateway、plugin-platform、API/CLI、根 metadata/依赖或现有官方
协议快照。现有 tests/imports*.test.ts 可运行但未经协调不改。没有 PG/真实配置
读取/全仓检查/生产数据迁移/提交发布。Node24固定路径，严格TS。

## 实现要求

1. 在已有 imports 领域内实现标准 Agent Plugins root manifest、组件发现、
   Agent Skills 和 MCP 配置静态解析；不能用旧 DSH/MCP 描述或宽松的旧 Skill
   市场 parser 冒充标准。保留原格式入口，新增显式标准入口和公开导出。
   逐项遵循官方加载、错误处理和扩展规则；非标准元数据不得变成平台执行权限。
2. 区分规范符合性、组件可用性、平台准入与运行能力。未知顶层字段和损坏组件
   的处理边界按规范；非 SemVer、缺省 version 原意保留。现有 ImportManifest
   和 PluginPlatform 有 SemVer 限制，应显式报告 admission gap，不伪造标准版本、
   不更改原始元数据迁就平台。为导入账本选择内部身份时与原始 version 分开记录。
3. 提供实际包读取及纯解析可测试边界：文件类型、真实路径包含性、符号链接、
   重复路径、大小/数量/总量上限可验证。解析器不得执行包代码/脚本、读取包中
   声明的外部任意文件、联网取资源或读取环境变量。原始字节数组本身不证明
   filesystem containment，须明示输入来源和实际读取验证。归档展开若未实现，
   不宣称已经具备；目录读取要有真实临时文件/链接测试。
4. 静态 MCP 配置保留 transport、参数及规范允许的占位符，不擅自展开宿主环境。
   标准路径字段与普通参数区别处理；运行展开/凭据注入归后续受控运行端口。
   不因解析成功启动服务器，也不把 annotations 推导为可信副作用/重试授权。
5. 接入现有 parse/inspect/handoff 的标准分支并保持旧行为。交接结构包含原始
   元数据、组件身份、原字节摘要、诊断、准入限制，trust 始终为 untrusted。
   不为避开类型或存储限制偷偷改叫 dsh/skill，缺消费者接口时给明确待接点。
6. 实现可移植组件导出：确定性输出 root manifest、合法 skills/MCP 配置与所需
   文件字节，保留可保留的原始元数据；平台特有能力与不支持项输出差异报告。
   实测导出后重新解析行为及字节/路径一致，不只返回字符串模板。

## 验证与交付

- 使用官方 schema 固定档案和自有合法/非法 fixture；官方档案不可改。
- 覆盖最小/完整包、可选组件缺失、坏 manifest、扩展及未知字段、部分组件失效、
  缺省/非 SemVer、标准 SKILL.md 字段及目录匹配、静态 MCP 各合法 transport、
  路径/文件种类/链接边界、资源上限及导出往返。不能只测试自有 schema 接受。
- 测试语义要能反驳错误行为：一个组件失败不一定整个包失败，格式有效也不等于
  平台可安装/可执行；标准与平台诊断分开断言。
- 执行包级类型、定向 lint/format、新测试和原有纯 imports 回归；PG/全仓检查
  仅 root。依赖新增先报告，现有 yaml/zod/Node API 优先，不自行安装。
- 报告列实际命令/退出码、实现和接线、尚缺的 MCP runtime/平台安装/资产关系，
  不用静态格式通过声明完整互操作。完成代码，不停在设计。
