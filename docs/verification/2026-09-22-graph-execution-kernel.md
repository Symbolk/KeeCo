# 图表达式与节点数据内核

本阶段完成图运行需要的值域、全表达式求值和首批纯数据节点，为后续持久驱动提供可直接使用的运行组件。**尚未将完整图接入 AgentRunService 的生产调度，图准入仍拒绝；没有宣称页面已经可发布运行。** 全范围计划继续按[定义与执行接续](../plans/2026-09-22-agent-definition-fidelity.md)推进。

## 当前实现

图语法类型从 agent-platform 移到 `@keeco/contracts/graph-definition`，原路径薄重导出。只有常量和类型进入 browser-safe contracts；闭合解析、摘要和修订仍由 authoring 领域负责。运行包的 `@keeco/agent-runtime/graph` 子路径提供实现，不依赖平台管理服务、客户端、旧后端、Cordis 或外部网络。Node 24 是既有运行要求。

值域以带类型的普通数据树表示，数值保存原始十进制 token。JSON 读取使用 Node 24 的 reviver source，写出不经过 Number；检查点可直接保存为 jsonb，不丢失大整数、小数或指数。比较以十进制位数和指数排序，既不浮点舍入，也不分配巨大幂整数。字符串按 UTF-8 顺序比较；数组有序，对象等价不依赖键顺序。

实现原有九种表达式：literal、ref、object、array、select、coalesce、compare、boolean、map。引用只读取本次执行作用域提供的节点输出及词法局部变量，缺失节点／端口为错误；对象可选属性缺失返回 null，再继续穿越非对象则失败。coalesce 只跳过 null，不能吞掉来源失败；布尔严格类型且短路；map 局部绑定和 index 不影响外层。

求值器不执行 JS 文本、模板代码或任意函数。共享预算同时限制深度、工作量和 UTF-8 字节，重复引用／嵌套映射也计入。默认上限为 64 层、100,000 工作单位和 2 MiB，可向下收紧；数值 token 限 1,024 字符、指数绝对值不超过 1,000,000。它们是计算与数据边界，不复用前端已经弃用的 maxNodeRuns 执行字段。恢复值只读取自有数据属性，getter 不执行，原型式键作为普通数据处理。

节点输入按表达式逐项物化并校验 schema，输出必须包含所有声明端口，不能用原始供应商响应代替端口封装。支持闭合对象、数组、nullability、enum、精确 integer 以及 date-time／duration／uri 格式。普通单输入节点接收其值，工具和企业操作保留命名输入信封。Start／Input／Output 生成实际端口值，End 使用明确绑定或在没有绑定时透传输入，Transform 求值，Condition／Router 按 firstMatch 决定控制端口。模型、工具和状态节点在纯数据执行入口明确拒绝，不返回假的完成结果。

## 验证范围

- 使用未修改的原前端工厂生成 Agent 和 Workflow 可运行模板，实际执行 Start、输入表达式、类型检查、Output 和 End。模型回执由测试明确提供，仅验证其数据契约，不冒充供应商调用。
- 覆盖所有表达式类型、词法遮蔽、短路、不同类型拒绝、可选字段／缺失端口差别、精确数字、Unicode 排序、重复字段、恶意键、getter、环形值、稀疏大数组及资源预算。
- 内存和隔离 PostgreSQL 的现有 Run checkpoint 保存带版本的值，再由新连接读取并继续精确比较，验证持久值格式。没有新增第二套运行存储；这不构成图调度或外部副作用恢复验收。
- 旧定义兼容、真实个人 authoring 流程和架构守卫同时回归；类型移动不重算任何历史摘要。

首轮最终回归 5 文件、57 项通过，记录 `/tmp/keeco-graph-regression-final.log`；其中图组件新增 30 项，其余为已有定义与边界回归。测试开发中纠正了检查点期望对象键顺序，以及一个企业节点夹具缺失 setupMode 的类型错误。

`npm run check` 已执行，日志 `/tmp/keeco-graph-check-final.log`：lint、架构守卫、类型检查和服务端构建通过；后端 282 文件通过、1 文件失败、2 文件跳过，3,221 项通过、1 项失败、26 项跳过。唯一失败是协作源码变动后 API 账本的 4 处行号漂移；本轮仅同步这些 locator，没有提升兼容状态或重写验收证据。修正后账本与三个图组件测试共 4 文件、62 项通过，日志 `/tmp/keeco-graph-postcheck-regression.log`。不将分段复验称为单次全库检查通过。

原前端契约基线检查确认 3 个文件未改变，客户端源码没有修改。另行完成全量前端测试：390 文件、2,984 项通过，日志 `/tmp/keeco-graph-client-final.log`；统一构建通过，日志 `/tmp/keeco-graph-build-final.log`。全库格式检查失败于 7 个其他正在开发的文件（collaboration-defaults、collaboration-ws、runtime authority、model parameters、runtime service、collaboration defaults/service），日志 `/tmp/keeco-graph-format-final.log`；本轮不批量改写这些并行文件。本轮新增图实现、测试和文档单独格式检查以及 `git diff --check` 通过。当前工作区仍未取得一次完整检查全通过，不宣称整库或完整迁移已交付。

## 仍需接续的事实

原默认工厂虽然注释写 Start → End 透传，但实际 End 仍带 `{answer: ''}` 字面量绑定。实测运行组件正确遵守显式绑定；不能擅自把用户明确设置的空输出改写成透传，也不能仅依据注释宣称默认图已是透传。原前端保持不变，默认模板意图与实际定义的差异需在完整产品接续中解决。

后续仍需完整图计划编译、依赖／类型／控制流闭包、并行和循环路径、状态槽与故障策略，以及 Run／Call／Checkpoint 原子推进、节点模型与工具封存、撤权／取消／未知结果恢复。安全套件、发布准入和个人／组织连续真实执行验收必须在这些能力落地后开放。本阶段没有扩大执行授权。
