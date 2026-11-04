# DeepSeek Flash 插件迁移代码审查

审查日期：2026-10-17。对象：Claude Code 会话 `0d5238f0-de90-453f-911b-bb0ecacdea42` 的插件迁移交付，模型日志为 `deepseek-flash`。

结论：需要修改，不能按“统一插件架构已完成”验收。该轮体现出批量搬迁、接口抽取与消费者更新能力，但发布路径、服务所有权及验证闭环存在缺口。适合承担边界明确、有人复核的研发子任务；目前不宜独立负责跨模块架构迁移和发布验收。此判断针对本次交付，不是对模型所有能力的泛化结论。

## 范围与归因

工作区存在大量其他会话的并行改动。本轮以该会话日志、迁移台账、新增 builtin 模块、移动后的 composition、API 装配点和新增测试相互核对；不把整个工作区 diff 归因给该会话。未修改其业务源码、未发送会话指令、未提交代码。

## 发现

### P1：新的两层插件子路径不能生成可信发布归档

位置：`packages/plugins/src/composition/trusted-code.ts:212`、`:254`；新增名称见 `composition/profiles/index.ts`。

Profile 已使用 `@keeco/plugins/builtin/knowledge`、`@keeco/plugins/builtin/office` 等名称，但 `firstPartyCodeFor` 和 `packageNameOf` 的正则仍只允许包名后最多一层子路径。因此前者直接拒绝新入口，后者无法归一到 `@keeco/plugins`。API 发布通过 `trustedApiClosureFor` 遍历 Profile 生成归档，该改名实际破坏了发布流程。

使用当前编译产物调用真实函数，两个入口均复现：

```text
packageNameOf @keeco/plugins/builtin/knowledge => @keeco/plugins/builtin/knowledge
archive ERROR No trusted first-party code source for @keeco/plugins/builtin/knowledge
packageNameOf @keeco/plugins/builtin/office => @keeco/plugins/builtin/office
archive ERROR No trusted first-party code source for @keeco/plugins/builtin/office
```

修复要求：包身份与导出子路径分别解析，贯通打包、完整依赖归档及恢复导入。`PublishedCodeRecovery.importModule` 当前也只解析包根入口，不能只放宽正则就认为子路径恢复完成。补充真实新入口的发布与恢复回归，并保持旧发布可恢复。

### P1：通讯录插件与工具使用不同服务，卸载插件不能停止工具调用

位置：`apps/api/src/app.ts:2380`、`:3661`、`:3674`；`packages/plugins/src/builtin/directory/plugin.ts:23`。

API 先单独创建 `DirectoryService`，之后 `createDirectoryPlugin` 又创建另一个服务注册到 `ctx.directory`。工具闭包捕获前一个对象，并注册到核心工具插件，而不是通讯录插件的 Fiber。工具链没有依赖 `ctx.directory` 的可用状态，也没有随通讯录插件撤回注册。

用真实 Cordis Context、真实通讯录插件和工具工厂，配以内存数据库/权限替身复现（无真实数据库访问）：

```text
tool service equals Cordis service: false
Cordis service after disposal: undefined
tool after disposal: {"items":[],"nextOffset":null,"coverage":[{"id":"tenant","name":"test"}],"audienceRestricted":false} queries: 1
```

这证明新建的 Cordis 所有者并未控制实际调用链，不代表绕过资源 ACL；具体问题是插件卸载后旧工具仍可查询。知识库也存在工具注册归核心聚合层、业务插件只拥有轮询器的问题。

修复要求：插件提供唯一业务服务，工具依赖该作用域内服务，工具注册与释放由对应插件拥有。验收覆盖卸载后的目录撤回、旧引用拒绝、重新装配，以及多安装实例选择。

### P2：新增迁移测试文件语法错误，整套新增断言无法执行

位置：`tests/plugins-builtin-modules.test.ts:331`–`:423`。

管理工具的一组测试缺少外层 `describe` 开始声明，但保留了第 423 行的闭合 `});`。实际运行在转换阶段报 `PARSE_ERROR Unexpected token`，该测试文件执行 0 项断言。因此新增的迁移计数、授权边界和 Cordis 生命周期断言目前没有可用的测试证据。

修复要求：恢复正确分组并执行该测试文件；之后补足发布和真实插件卸载场景，不能只测试手工构造的工具列表与迁移状态常量。

### P2：迁移完成标准偏离用户要求，核心业务与装配仍然分散

位置：`packages/plugins/src/builtin/catalog.ts:6`、`builtin/knowledge/service.ts:2`、`builtin/knowledge/repository.ts:2`，以及 `apps/api/src/app.ts:3666`。

17 个目录模块已全部标为 migrated，台账以 146 项工具已归属宣告收口。但知识库新 service/repository 仍是旧业务类的构造封装；浏览器、电脑、Office 和创作等模块也保留大量原业务实现。API 仍手工组装贡献数组、创建和连接业务插件，核心工具聚合器继续拥有大量工具。

保留真正通用的底座或隔离驱动本身合理，但不能把模块专属业务实现普遍认定为底座，从而跳过用户明确要求的源码收拢。当前交付应标记为工具层与部分插件入口迁移，不能标记为完整插件所有权迁移。

修复要求：用服务源码归属、真实 Cordis 生命周期、工具注册归属、宿主装配归属和验证结果分别判定完成；将未满足目标的模块恢复为部分完成，继续迁移实际实现，不能仅维护计数。

## 已做验证

- `tsc -b packages/plugins --pretty false`：增量构建通过。
- `tsc -b apps/api apps/cli --pretty false`：增量构建通过。不是清理产物后的全量构建。
- `tests/plugins-builtin-modules.test.ts`：转换失败，未执行断言。
- `tests/capability-plugin-device-lifecycle.test.ts`：2 项通过。
- `tests/published-code-recovery.test.ts`、`tests/core-capability-plugins.test.ts`、`tests/office/office-cordis-plugin.test.ts`、`tests/plugin-composition.test.ts`、`tests/cordis-composition-revisions.test.ts`：5 文件、58 项通过。
- 发布归档最小复现：真实函数拒绝新两层入口，见上文。
- 通讯录生命周期最小复现：真实 Cordis 插件卸载后工具仍调用内存数据库替身，见上文。

本轮合计 60 项选定测试通过，另 1 个新增测试文件解析失败。未运行全量测试、真实数据库集成或 146 个业务操作。所选用例只使用内存替身或自行清理的临时文件，没有写日常数据库。日志：`.local/plugins-review-build.log`、`.local/plugins-review-host-build.log`、`.local/plugins-review-unit.log`、`.local/plugins-review-regressions.log`、`.local/plugins-review-lifecycle-repro.log`。

原会话未运行验证有仓库 `CLAUDE.md:23` 的阶段性规则背景，不能单凭未执行测试认定其故意隐瞒。它也明确披露了未验证；本次发现说明静态交付仍不足以承担最终验收。

## 后续研发职责建议

可承担：明确接口下的单模块实现、限定范围的目录迁移、消费者导入更新、已有模式的测试补充。其明确子路径、惰性目录、抽取依赖端口避免反向引用、浏览器/电脑释放幂等处理具有保留价值。

暂不独立承担：跨模块架构负责人、授权和插件生命周期设计负责人、发布与历史版本恢复负责人、最终验收签字。

建议以一个模块为单位闭环交付，每次同时检查源码归属、挂载、工具调用、停用、重挂载和授权撤销；涉及入口改名还必须检查发布恢复。待这些场景连续可靠通过，再逐步扩大独立任务范围。无需推倒本轮工作，但不能仅依据它的完成台账继续向上叠加功能。

## 后续修复

用户要求接手后，已修复上述问题并完成代码归属收拢；真实 API 验收另发现并修复了 13 项工具漏装配。后续结果见 接手验证记录（历史文档已清理：`2026-10-17-plugin-migration-takeover.md`）。本审查的原始发现保留作为交付当时的证据。
