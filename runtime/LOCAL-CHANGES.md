# 本地采用代码与上游来源记录

> 2026-09-28 重写。本文记录已有采用与回退事实，不作为整包迁入计划。
> 当前设计：研发规格（历史文档已清理：`KEECO-RUNTIME-HANDOFF.md`）；采用规则：[复用清单](ADOPTION-MAP.md)。

## 当前保留的源码

- packages/cordis、packages/cosmokit、packages/cordis-plugin-loader、packages/cordis-plugin-include、packages/schemastery。
- 旧 M02 已对这些本地包的内部标识与 manifest 作接线调整；目前尚未完成生产消费者和构建整合，不能称为可用或验证通过。
- 采用的 Cordis/Profile/Include 行为可继续本地维护，不要求故意改变其语义。未来更新逐项评估，不自动跟随原仓库。

## 已撤回的范围

原 28 包整包复制已终止，23 个 DSH 应用运行时镜像目录及旧接线脚本已移出 workspace。备份、受保护文件与原会话确认见 CORRECTION-HANDOFF.md 和 rollback-latest.json。

原逐字节复制、manifest 改写、额外编译闭包及当时的后续安排已保存在本轮文档历史快照和回退备份。它们仅用于追溯，不要求恢复这些目录、补齐原 exports 或继续编译上游完整包图。

来源清单中 plan、M01/M02 和 verification 字段记录当时来源采集/迁移事实，属于历史证据，不是当前执行计划或本轮重新验证的结果。当前执行顺序见P01—P16（历史文档已清理：`KEECO-RUNTIME-DEVELOPMENT-PLAN.md`）。

## 后续选择性吸收的记录模板

1. KeeCo 需求、实际调用者与为什么采用这段实现。
2. 原始仓库/固定提交/文件/许可证与本地文件/符号。
3. 保留的算法、接口形状、Profile/事件语义及示例。
4. 删除的 DSH 模块引用，替换为哪些本地类型、Cordis 服务或现有业务端口。
5. 必要改动与不改变的行为；语义变化时的版本和兼容处理。
6. 对应 C/B/F/V/A、静态交接状态和最终验证证据。

允许直接使用成熟实现逻辑，禁止只改包名后保留完整上游依赖。许可和来源照实保留，不把代码改写包装成从零原创。

## 2026-11-08 宿主作用域

KeeCo 在本地 Cordis 内核中增加了由宿主 Fiber 持有的服务和事件命名空间。显式导出的操作随提供方撤回，图节点、会话模块及执行代次各自释放其注册。变更涉及 `context.ts`、`fiber.ts`、`reflect.ts`、`index.ts` 和新增的 `scope.ts`。来源版本及许可证见 [upstream-lock.json](upstream-lock.json)，作用域的实现与回归分别见 [scope.ts](../packages/cordis/src/scope.ts) 和 [cordis-scope-boundaries.test.ts](../tests/cordis-scope-boundaries.test.ts)。
