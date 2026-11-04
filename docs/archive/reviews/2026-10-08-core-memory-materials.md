# CoreMemory 结构化材料与采用前复核

对应设计文档 §2 原文及完整内容、§5 记录语义、§6 授权读取与最终采用、§11 可替换 Provider 边界。本轮补齐现有 CoreMemory 链路，不代表全部记忆生态已经实现。

## 实现

- `@keeco/memory` 新增 `ResourceMemoryProvider`、`ResourceMemoryMaterials` 中立接口。每个原文材料保留 Provider、资源类型、资源 ID、章节、版本与 SHA-256；集合绑定 tenant、读取主体和 Session，明确为资源范围的参考材料。旧租户用户文档不被视为独立账号个人数据。
- CoreMemory 提供 `readMaterials`，复用原所有者读取。私有章节按 `privateAvailableToAgents` 选择，不能使用人的 `canViewPrivate` 代替 Agent 使用权限。原文保留首尾空白，且不添加固定字符上限。
- 原 `recallCoreMemory` API 保留原指南与分层标签，但删除旧 96 Ki 字符截断。存储写入约束仍保留，和上下文选择策略不同。
- Context Contributor 升级到 v2，通过中立端口读取并序列化；边界校验格式、来源重复、内容摘要及请求范围。版本和摘要分别比较，同文不同版本也拒绝旧材料。空集合可以复核，空集合变为非空时拒绝旧组装。
- 采用前重新读取授权材料并比较完整结构。共用 ContextPack 派发与恢复链路会调用校验。v1 的已持久化引用与 v2 注册不匹配时拒绝采用，不默认为兼容。
- Session 读取结束前重新检查成员资格及参与者集合，拒绝读取期间的受众变化。PG 身份快照过滤 inactive 用户、拒绝非 active 读取者和租户，并在读取后复核。
- `memory.read` 工具现在传入密封 Run 的 Session ID，避免 Session 工具误读更宽的 self 快照。

## 验证

8 个相关文件、85 项测试通过：

- `agent-memory-context`：替换 Provider、范围替换、正文相同但版本改变、伪造内容、取消、重复来源、摘要不匹配，以及真实排队调用在恢复时因版本/权限改变而不进入模型。
- `core-memory`：超过旧截断点的正文与后续文档保留、self/单人/多人私有章节差异、读取中成员撤销和受众改变、服务关闭，以及 PostgreSQL CAS/隐私/停用主体与租户。
- `native-agent-tools`：真实执行账本中的 `memory.read` 使用密封 Session。
- 现有 ContextPack、原生身份、参考端口和 CoreMemory API 测试。

后端构建、工具 TypeScript 检查、相关文件 lint、格式与 diff 检查通过。

原共享测试 schema 存在已应用 `0204_community_model_asset_reference.sql` 与当前迁移文件不一致的问题。CoreMemory PG fixture 已改为随机隔离 schema，测试结束删除自建 schema，未修改原库的迁移记录。

运行核验：由现有 `scripts/dev.ts` watch 启动的 API PID 99351，工作目录为当前 KeeCo；8080 首页含 `/@vite/client`，`/health/live` 返回 alive。没有新增真实模型请求，不宣称 Token 节省或质量提升。浏览器登录验收仍待恢复。

## 后续边界

此接口当前覆盖资源原文，不是全部记忆类型的统一写入/迁移协议。Workbench/OpenViking 的中立适配、共享与目的地政策、全历史撤销、长期任务完整工作状态及广泛成本/质量评测仍未完成。取消检查会阻止迟到材料返回，但不保证已发出的底层 SQL 立即中止。
