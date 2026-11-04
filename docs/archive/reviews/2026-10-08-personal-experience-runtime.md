# 已审核经验的 Context 召回与采用

接续[经验管理入口](./2026-10-08-memory-experience-ui.md)，本轮接通个人任务的经验召回。独立账号审核并明确授权后，经验可经共同参考资料端口进入普通执行与原生 Harness；API 和独立 worker 均已装配。经验保持派生建议，不提升为系统指令、Skill 或资源授权。

## 分层与采用边界

- Memory 新增可替换的 `ExperienceRetriever`，只提出 ID 和 revision。`ExperienceService.recall` 从权威存储重读记录，检查当前 owner、active 状态、审核人、复用范围、来源版本与结果，不能依靠检索命中取得权限。
- 默认检索器按显式主题匹配，使用 NFKC/大小写归一化；空主题表示用户授权所有个人任务。正文里的适用条件由 Agent 继续判断，主题匹配不证明步骤适用。candidate、manual、已更正未重审和 revoked 均不能采用。
- `personal-task-context.ts` 提取偏好与经验共用的身份、运行代次和查询复核。查询只含当前任务文本及已采纳补充；待采纳补充、历史和工具正文不会变成检索查询。
- `personal-experience-context.ts` 注册独立参考来源，保留记录 ID/revision、结构化建议及来源引用/结果。失败仍是失败，取消来源仍为 unknown；成功 Run 也不证明建议正确。插值文字原样保留。
- 当前授权仅面向本人在个人空间的浏览器任务，排除企业、多人、委派与旧 Collaboration 场景。历史来源沿用精确证据 Authority；目标任务范围和来源范围分别检查。

## 读取成本与选择策略

内存和 PostgreSQL Store 增加可选的 `listRecallCandidates` 元数据端口，只返回候选 ID、revision、usage；PG 在查询中排除未审核/未授权记录，不向进程传输全部经验正文或来源引用。缺少该端口的替换 Store 仍可使用 catalog 基线，再由服务作权威校验。

检索器当前逐页扫描候选元数据，不具备语义索引，也没有大规模性能结论。只有准备采用的记录才读取完整正文和核验来源。默认最多选择 10 条完整记录，装配端可用 `maxRecords` 调整（1–100）；输出显式包含 `selectionLimit` 和 `hasMoreCandidates`，后者表示仍有未核验候选，不声称剩余候选均有权限。没有按字符截断单条正文，也没有把记录条数当 token 预算。

组装后以及模型派发前，复核原先选择的精确 ID/revision、查询 digest 和当前来源，不重新扫描目录。新增经验等下一次组装，已更正、遗忘或失权的旧材料使当前派发失败。来源服务故障传播错误，不伪装成没有经验。停止装配时撤下来源并关闭/排空服务。

这仍不是 Memory、权限存储和网络派发之间的全局事务；沿用共同 ContextPack 的派发前复核边界。

## 验证

后端联合回归 **7 文件、49 项通过**：`personal-experience-context`、`personal-memory-context`、`memory-experiences`、`production-execution-wiring`、`personal-memory-experiences.pg`、`context-pack`、`reference-context-port`。

- 内存和真实 PG 契约验证可替换检索器返回的过期 revision、其他账号、非匹配主题和失权来源不能采用，并验证元数据读取不含正文。
- 经验 Context 验证已采纳与待采纳输入分离、字面插值、失败结果保留、更正/遗忘/来源撤销、读取取消及故障传播。验证默认 10 条完整记录及复核不重扫目录。
- 普通与原生组装产生相同参考材料；来源撤销后，原生模型适配器拒绝派发且未调用模型函数。
- 生产装配测试从注册个人账号开始，先执行模拟模型任务，再经真实账号 API 从该 Run 创建并审核经验；后续 API 和独立 worker 的模型 HTTP 请求均包含授权经验 canary，排除未审核 canary。模拟 Provider 验证接线和请求内容，不代表真实模型质量或成本评测。

前端 **3 文件、48 项通过**，更新经验页的复用说明。后端构建、工具/测试 TypeScript、前端类型检查、涉及代码 ESLint、架构边界检查通过；架构检查保留既有 plugin-loader YAML/env 基线项。

## 剩余范围

当前真实证据仍只覆盖 Run 状态。工具/资源精确证据、自动事件抽取、异步巩固、可重建检索索引、跨任务工作状态以及企业/共享派生失效仍需继续实现。真实 tokenizer 和整体质量/成本评测尚未完成。

本轮没有新增迁移或改变本地运行配置。共享数据库 0204/0205 迁移与真实运行页面验收仍待维护窗口；当前实现已通过隔离测试，不宣称部署完成。
