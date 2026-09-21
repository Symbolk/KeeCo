# C01 中途审查与必修反馈

请读取本反馈后继续原 C01 任务，不重新开始，不缩减范围。已有工作保留；Codex 暂停并恢复同一个会话以交付本轮反馈。文件所有权仍按原任务卡。

当前 `scripts/check-boundaries.mjs` 已改用 AST，但 Codex 在三个隔离临时 fixture 上复现两个漏检和一个误报，故不能按当前结果宣称浏览器边界通过：

1. `packages/contracts/src/index.ts` 执行 `export * from '../../storage/src/index.js'`，storage 引 `node:fs`：当前 violations 空数组。contracts 应拒绝越出浏览器安全闭包的相对路径及传递 Node 依赖，不能只判断 bare workspace 名。
2. `src/client/app/main.ts` 引 `../../../apps/api/src/internal.js`，后者引 `node:fs`：当前 violations 空数组。解析后的真实目标须适用同样的 backend/browser 规则，不能用相对路径绕过。
3. client manifest 依赖并源码引 `@keeco/contracts`：当前报 client-browser 与 manifest-closure 两条错误。contracts 的明确用途是浏览器安全公开契约，合法前端消费必须允许，并验证其整个闭包；不能以禁止使用 contracts 代替保证其安全。

请把这些场景写为持续回归，并覆盖 re-export、动态字面量、路径别名（读取适用 tsconfig paths，而非猜别名）、内部 helper 的传递导入、workspace 新增包。TypeScript import type 查询/import-equals 等如果未覆盖，支持范围如实记录并补适用能力，不用“every import”夸大。

当前守卫把所有 packages 都当禁止 vendor SDK 的 core，需要与架构的核心/适配器职责一致；如当前没有明确包层级元数据，不猜测新豁免，不阻止未来合法协议/存储适配器。先记录精确规则与待集成分类提案。

单个 helper 名称出现 `tests` 不足以代表它不在浏览器运行闭包；考虑浏览器入口实际可达的 source 闭包，不能用目录排除掩盖被生产代码引用的 Node helper。新增例外必须精确且可核验。

C01 原始范围全部保留：API coverage/inventory、可重复验证器、AST 边界和行为反例。继续实际实现和定向验证，不改前端/业务代码/根依赖，也不要仅登记这三处为 known violations 绕过门禁。汇报这些复现是否已消除及未覆盖范围。

# 本轮独立复验补记

2026-09-19 Codex 对更新后的 `runBoundaryCheck` 运行独占临时目录反例：contracts 相对路径转导出 storage→node:fs、client 相对路径导入 apps→node:fs、contracts 的 tsconfig paths 越界、生产代码引用 test 目录中含 node:fs 的 helper，均检出违规；client 正常消费 `@keeco/contracts` 无误报。临时目录均已清理，未改业务代码。

当前全仓守卫仍失败：M01a 新建迁移 fixture 中有 14 个 Go 源/模块文件。已通过 `M01a-review.md` 要求该任务把 fixture 内容改成非 Go 文本或运行时生成，不能增加守卫豁免。此处只关闭已复验的反例，不代表 C01 的 API 账本、定向测试及全仓门禁已完成。
