# Memory 检索职责分离

用户允许替换既有结构，`@keeco/memory/workbench` 不是必须保留的架构边界。

检查后保留管理子入口：它仍承担 API 管理操作、请求接纳与关闭排空，以及导入、归档和可信存储复制的编排。直接删除会把这些职责分散到 API 或重复实现；只改名则无法改善替换能力。本轮将仍混在其中的通用检索流程移入 Memory 核心。

## 实现

- 新增根入口导出的 `MemoryMaterialRetrievalService`，依赖 `MemoryMaterialRetriever` 和独立的 `MemoryMaterialRetrievalAuthority`。调用方提供检索器解析函数，无须实现健康检查、文件浏览、推送等工作台插件方法。
- 检索前后复核当前资源权限，检查取消、能力模式、返回范围、来源身份、摘要和引用信任等级。调用时复制并冻结请求，避免异步授权期间调用方修改范围。
- Workbench 的检索方法保留管理请求接纳与排空，委托核心服务执行相同检查；没有并存两套检索规则。
- 核心检索服务不拥有后台任务或客户端生命周期，也不决定材料能否发给模型。Context 的采用授权仍是独立职责。
- API 错误码和来源 ID 沿用已有数据协议；没有更改表结构、搬迁实际数据或连接外部记忆服务。

## 验证

6 个测试文件、31 项测试通过：

```sh
npx vitest run tests/memory-material-retrieval.test.ts tests/memory-workbench-retrieval.test.ts tests/memory-service-retirement.test.ts tests/memory-catalog.test.ts tests/memory-plugin.test.ts tests/api-memory-workbench.test.ts
```

新增 5 项覆盖不装载 Workbench 的检索器替换及完整原文读取、搜索和读取期间权限撤销、调用方在授权期间修改请求，以及缺少权限、来源 ID 不匹配和不支持模式时拒绝调用检索器。既有测试覆盖返回完整性、取消、API 身份隔离和关闭排空。

后端构建、工具/测试 TypeScript 和改动代码 ESLint 通过。本地 API PID 12166 由现有 watch 55730 管理，工作目录为当前 KeeCo；编译产物包含新服务调用，8080 live/ready 正常、首页包含 Vite 客户端。本轮未修改运行配置或 UI，没有进行新的浏览器交互验收。

这次调整解除的是受控检索对 Workbench 的依赖。归档/迁移管理仍在现有门面中；完整记忆生命周期、运行时采用和跨层治理不能由此次分离推定已完成。
