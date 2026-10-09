# Memory 包收敛验证

日期：2026-10-08。

## 实现

旧 `@keeco/memory-workbench` 收敛到 Memory 包，进一步按职责分层：

- `packages/memory/src/catalog`：材料模型、内存/PG 存储、检索端口、归档、
  可信存储间迁移、导入校验/适配器和可见材料图谱，从 `@keeco/memory` 导出。
- `packages/memory/src/workbench`：管理用例、可选连接端口及生命周期装配，
  从 `@keeco/memory/workbench` 导出，不再导出底层存储与检索实现。

用户指出命名应按实际职责而非沿袭旧结构；不保留 `imported-memory` 入口。
领域层不依赖工作台或 Cordis 装配，后台任务可直接复用相同的导入校验、
存储、检索和归档能力。工作台复用 Memory 的关闭排空机制。
导入校验先复制调用方输入，避免规范化、清除外部推送元数据或排序修改原对象。

API、插件注册与配置清单、测试全部改用新入口；更新 workspace 依赖、
TypeScript project references 与锁文件，删除旧包清单和构建残留。
样本及生成脚本迁入 `packages/memory`，字节一致性测试继续执行。
旧包已不能被 Node 解析；新入口解析到当前工作区的编译产物。

工作台仍是产品管理入口。保持现有 API 路径、Cordis 实例身份
`KeeCoMem.workbench`、表名、记录 ID、版本、检索来源 ID 与归档格式，
没有改写共享数据库数据或执行新的数据库迁移。页面不再提示用户配置
已不存在的记忆服务连接配置入口。

## 边界

- 包合并不把导入原始材料变成可信个人记忆或已审核经验；原始资源范围与
  独立账号归属保持区分。
- 保留各自存储/检索端口，Memory 不接管 Context 组装、Harness 循环或
  模型调用。未引入 `tl-memory` 或 OpenViking 服务。
- 这是领域代码所有权收敛。导入材料的独立个人账号归属、统一跨层生命周期、
  候选晋升与运行时采用仍需后续实现，不能将包迁移视为整体设计完成。

## 验证

职责细分后重新验证：后端原 11 文件 124 项通过、1 项跳过；新增
`tests/memory-catalog.test.ts` 的 3 项通过，合计 12 文件 127 项通过。
新增用例直接从 Memory 根入口调用领域能力，验证不装载工作台也能完成
导入/完整原文检索/归档，外部推送元数据不被采信，调用方对象不被修改，
图谱只包含已提供的可见记录。

```sh
npx vitest run tests/memory-workbench.test.ts tests/memory-workbench-archive.test.ts tests/memory-workbench-migration.test.ts tests/memory-workbench-retrieval.test.ts tests/memory-plugin.test.ts tests/memory-service-retirement.test.ts tests/api-memory-workbench.test.ts tests/cordis-plugin-catalog.pg.test.ts tests/bundled-plugin-catalog.test.ts tests/memory-records.test.ts tests/memory-experiences.test.ts
npx vitest run tests/memory-catalog.test.ts
```

覆盖导入/归档原文、身份与版本、历史推送记录、不重放副作用、跨归属隔离、
权限复核、检索完整性、服务关闭排空、实际 API 和 Cordis 装配。
PG 用例使用隔离 schema；个人记录与经验用例同时验证原入口继续工作。

前端 3 文件 16 项通过：MemoryWorkbenchPage、MemoryPluginPanel、
MemoryRetrievalPanel。存在既有 jsdom 伪元素 computedStyle 提示。

后端构建、工具/测试 TypeScript、改动代码 ESLint、Prettier 与
`git diff --check` 通过。全仓架构检查未通过：既有
`packages/websearch/src/proxy-policy.ts` 读取 `process.env.no_proxy/NO_PROXY`，
违反 YAML 配置边界。本次没有修改该文件或新增豁免；不能声称全仓检查通过。

本地运行验证：`scripts/dev.ts` 的 watch 进程继续管理当前工作区，
4310 API PID 98934 的 cwd 为当前 KeeCo 目录；8080 `/health/live`
返回 alive、`/health/ready` 返回 ready/development，页面源码包含
`/@vite/client`。编译后的 API 和插件配置均引用新包入口。

已登录 Chrome 的 `/memory/personal?section=archive` 页面正常，显示
KeeCoMem 和记忆工作台均已装载。通过页面执行关键词“迁移验证”的只读
检索，返回“0 条结果 · 已展示全部匹配记录”，与当前 0 条记录一致。
没有向用户账号导入测试数据，也没有调用真实模型；数据写入、迁移与
归档内容验证由上述内存/隔离 PG 测试完成。
