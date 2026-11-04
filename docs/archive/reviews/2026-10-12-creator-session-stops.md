# Creator 会话中断排查、生产修复与验收

日期：2026-10-12。目标会话：`01a12b95-2464-73c5-a6a9-51b65518a4d6`。

## 结论与范围

生产已于 2026-10-12 00:46:22（Asia/Shanghai）部署最终修复，DeepSeek-Flash 上下文容量已配置为 1,000,000。生产会话保持暂停，主运行仍为 8 次；未恢复演示、删除业务数据或编写演示提示词。七个技能只属于未来演示提示词的任务安排，本次没有增加平台技能数量约束。

## 已核实的问题

| 问题 | 证据与原因 | 已部署处理 |
| --- | --- | --- |
| 回答问题后执行失败 | 23:29:42 的运行输入是 automation principal，继承的 binding 仍为 http-session；工作上下文所有权校验失败 | 重新校验原绑定后，仅对同用户、同认证和授权的执行来源变化重新封装绑定；模型、技能、工具和预算保持固定 |
| 新账号回答后不续行 | 隔离 API 验证补充发现 accountAuthentication 在回答续行入口丢失 | 从已重新授权的原运行继承认证引用；分发使用预检保存的认证事实，仍校验账户和资源授权 |
| 暂停被显示成测试失败 | 父会话取消供应商请求，Creator catch 将取消写作 test_failed | 区分 test_interrupted，提示草稿已保留，可重新测试；显式取消流程仍保留原语义 |
| 未读取、未保存却通过研究测试 | 生产测试声称多次读取及重试，但 toolEvidence 为空 | Skill 方法测试明确无工具；Agent 正常研究交付必须有宿主读取成功回执，HTML 能力还必须有保存及预览回执；仅边界用例不能构成完整验收 |
| 输出容量无法解析 | Anthropic 适配器依赖上游模型详情接口，没有采用绑定中已有的输出容量 | 传递并使用已绑定的 maxOutputTokens，显式单次预算仍优先；未配置时保留上游发现路径，不猜测容量 |
| 自动优化未执行 | 生产修复记录为 creator_optimization_model_capacity_required；DeepSeek-Flash 目录和固定修订中上下文容量为空 | 发现接口保留上游明确提供的有效容量；容量缺失时给出具体原因与处理方向，不放松预算限制 |

生产八次主运行中有四次显式取消，没有终态为超时的运行。前三次取消发生在操作过程中切换需求，最后一次是用户要求暂停；不能把这些都归因于模型故障。前三次操作不应在后续演示中重复。

## 四个指令

产品提供 `/agent-creator`、`/skill-creator`、`/agent-optimize`、`/skill-optimize`。该生产会话没有显式发送这些指令，但自然语言已调用 Creator，且有一次间接 Skill optimizer 尝试，因容量缺失停止。不能说优化器完全没有调用。

增加技能、来源或工具属于创建/修订需求；优化器是在固定能力和评测集下优化指令，不能用优化命令代替能力配置。此次未强制普通对话必须使用命令。

## 验证

- 相关后端测试累计 346 项通过，覆盖绑定权限、问答续行、Creator 中断、研究证据、模型目录和适配器；创建结果卡片 13 项通过。
- 服务端构建、前端类型检查通过。
- `node scripts/acceptance/conversational-creators.mjs --creator-auto-optimize --personal-only --question-continuation`：32 次确定性协议请求，通过提问/回答/自动续行、Skill 和 Agent 自动优化复测、真人确认发布、同会话使用以及跨账号隔离。报告：`.local/conversational-creators-auto-optimization.json`。临时 TEST schema、附件和服务已清理。
- 确定性模型只验证执行机制，不证明真实 DeepSeek 生成质量。
- 全仓测试类型检查未通过，记录在 `.local/creator-fixes-typecheck.log`，涉及工作流、旧测试接口和多个现有测试；不宣称全仓检查通过。
- 默认验收脚本额外团队场景在 `/api/v1/skill` 返回 403；本次个人闭环使用明确的 `--personal-only` 范围，未削弱权限检查，也未声称团队场景通过。

## 上下文自动压缩核查

用户怀疑没有触发自动压缩，这一点成立；但目前不能将停止原因归结为上下文溢出。

- 生产 `runtime.context.strategy` 为 `full`，配置中有 `maxCharacters: 65536`、`summaryCharacters: 4096`，不能据此认为已启用 token 阈值自动摘要。`compactAgentContext()` 目前保留完整 transcript；函数名称不代表自动压缩能力。
- 目标会话没有 `context.compacted` 事件，25 次主运行模型调用中，promptTokens 从 29,887 增长到最高 173,553；没有观察到上下文超限错误，最高约占已确认 100 万窗口的 17.36%。
- 长上下文可能影响延迟和成本，但四次显式取消及已确认的绑定校验失败有各自证据，不能用压缩缺失替代诊断。
- 本次没有实现或开启自动压缩。这是独立能力缺口，需要保留任务约束、工具调用配对及来源证据的设计与测试；不能声称补齐模型容量就解决了它。

## 生产发布与最终容量

- 最终镜像：`keeco:creator-fixes-final-20261012`。
- 最终 release：`independent-execution-620d5fd7777f`。
- 镜像摘要：`sha256:3c261340ce5038b884050284bd6e325790a6b9b28b4b06049bf56b42ae812086`。
- 以生产正在运行的 companion-answer 发布源码为基线，仅叠加本次运行时修复，保留已有时段价格及会话显示修复；未覆盖其他工作区改动。
- 发布时短暂维护、排空活动请求/预留/尝试，更新 systemd 镜像并核验 readiness 后恢复入口；保留旧镜像、原 unit 与 Caddy 配置供回滚。最终公网 `/health/ready` 返回上述 release，容器 running/healthy。
- 官方来源：[Sophnet 模型元数据](https://www.sophnet.com/api/public/model-external-info) 对 DeepSeek-Flash 声明 `contextWindow: 1000k`，配置为 1,000,000。认证 `/models` 未返回容量。
- `max_tokens` 的 `[1, 48000]` 是试验场参数范围，不能证实包含推理 token 的最大输出容量。首次部署短暂设为 48,000，最终已撤回为 null。撤回时发现 PostgreSQL 的 COALESCE 更新忽略显式 null，补充修复为“省略不改、null 清空”，并通过实际 API 与独立 PostgreSQL 回归测试。
- 最大输出容量仍待供应商可信确认；自动优化在未知时沿用完整已知上下文（1,000,000）保守预留，未放松预算保护。
- 只修改容量字段；价格哈希保持 `a9c4e51813c3dce112cde9b00fea6723f551f527a897d850b4ee1e60d9220c44`，原两份修订完整保留。新修订为 `sha256:9f4643032743ad73ec04146790f31056f31b6b8c79ac8f1712ee4d9d2258447e`，既有任务绑定未被静默重写。

## 最终镜像验证

- 容量补充修复后，模型目录与目录 API 单元测试 49 项通过、服务端构建通过。此数与上述 346 项有重叠，不应相加。
- 最终镜像、独立临时 PostgreSQL：自动优化 + 个人闭环 + 问答续行通过，共 32 次确定性请求；包含容量显式清空/恢复的实际 API 回归。
- 最终镜像暂停验收通过，共 6 次确定性请求：上游连接被取消、状态 test_interrupted、两份草稿保留、零发布。
- 两轮临时 schema/附件均清理；核验临时 schema 数为 0 后删除独立数据库容器和临时凭据。
- 生产授权模型经 `createBoundModelClient` 执行两次有界请求：文本返回 OK，工具调用返回 echo({text: OK})。每次请求输出预算 512、保守输出预留 1,000,000、超时 60 秒。实际分别使用 34/12 和 302/63 输入/输出 token。数据库只读，无会话或其他业务数据写入；这证明最终配置及文本/工具协议可用，不代表完整真实模型 Creator 质量或生产计费链路验收。
- 原生产会话 `dispatch_paused=true`，主运行数仍 8。未验证自动压缩，也未恢复原有固定修订的候选执行。
- 管理台浏览器可加载；关键词/分页 URL 未在观察中改变列表内容，因此容量最终值以领域服务读回和数据库核验为准，不声称 UI 搜索分页验收通过。

## 证据与剩余边界

本地证据目录：`.local/creator-deploy-20261012/`，包括 `capacity-corrected.json`、`public-readiness-final.json`、`real-model-final-proof.json`、两份最终隔离验收报告及 `deployed-final-at`。生产详细证据目录：`/mnt/deploy/keeco-creator-fixes-20261012/`，含分阶段部署日志、镜像构建记录及回滚快照；私有配置快照不进入版本库。

尚未完成的能力/验证：自动上下文压缩、供应商最大总输出容量确认、默认团队附加场景 403 问题及完整真实模型研究报告质量验收。上述边界不能包装为“所有问题均已修好”。
