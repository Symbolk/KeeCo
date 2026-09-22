# 图计划编译与作用域验证

本轮沿[图执行接续计划](../plans/2026-09-22-graph-execution-kernel.md)实现静态计划组件。个人、独立团队及企业工作使用同一份定义语法和编译规则。计划不包含用户权限，不读取模型凭据，不代替发布准入；生产图调度与完整个人自助执行仍待接通。

## 实现

`@keeco/agent-runtime/graph` 新增 `compileGraphPlan` 与 `verifyGraphPlan`。输入须先通过 agent-platform 的闭合定义解析器；本组件分析其语义，不另造宽松的 HTTP 定义解析入口。`keeco-graph-plan/v1` 固定完整定义、节点配置、控制边、模型／工具依赖 ID、状态槽、循环区域、汇聚区域及数据依赖。定义与计划有各自摘要，JSON 对象键顺序不影响摘要，声明数组顺序保留。返回值深度冻结且与输入脱离；持久数据读回后重新编译比较，不仅比较调用方提供的 hash。

控制流检查包括唯一 Start 入口、End 存在、全部节点可达、每个控制输出恰好一条连线、端口合法性、显式循环 continuation 之外无环、循环体禁止外部进入或逃出、Continue 指向最内层集合循环、并行分支与 Join 双向对应、分支隔离及唯一汇聚入口。`order` 是删除 continuation 边后的分析顺序，**不是实际运行顺序**；循环体可能在 End 之后完成分析，调度必须依据控制 token 与运行路径推进。

数据可见性按实际控制边传播并取交集。节点的失败出口不发布其正常输出；循环体不读取本轮尚未形成的聚合；循环结束只发布聚合结果，局部输出不能泄漏。Join all 可使用全部分支的完成值，Join any 仅暴露各路径共有值与明确合并结果。合并源必须属于标记分支并在该分支到达 Join 前完成。沿用原定义的 any/select、all/object 和每分支一个源规则。

计划分开记录普通 `dataDependencies`、迭代结束的 `completionDependencies` 与按分支的 `branchDependencies`。后两者不能作为节点启动前必须到齐的依赖，否则循环会等待尚未启动的循环体、互斥分支也会彼此等待。所记录节点 ID 仍需由持久驱动结合 Run、代际、节点及迭代路径定位，不能读取该节点任意一次历史输出。

九类表达式进行词法作用域和形状检查；可选对象属性带 null，向必填文本传递时需显式 coalesce。校验输入、Transform、文本/JSON 运算、谓词、循环聚合、Join 合并及显式 End 输出；模型、插件、Agent、Workflow、制品和状态引用必须对应声明。模型等外部响应仍须运行时按完整 schema 验证，静态通过不保证供应商返回有效数据，也不证明所需运行能力已实现。

循环与 map 局部变量按词法层次遮蔽；空集合保持合法，未运行的 item 类型用 null schema 明确表示无可取值，并不创造空字符串等结果。last 聚合对空集合产生 null，输出必须接受它。布尔 false、空输出等明确值不会被当作“尚未配置”占位符。

编译限制为源数据 2 MiB、64 层、最多 1,024 节点与 4,096 控制边、2,000,000 分析工作单位；计划限制 8 MiB。这些是编译资源边界，不复用已弃用的 maxNodeRuns。读取普通属性描述符以拒绝 getter、隐藏字段、符号、稀疏数组和非 JSON 值；不执行用户代码。

## 验证与边界

原前端工厂实际生成的普通、沙箱和可运行 Agent／Workflow 六种定义均可编译、序列化并重验。静态成功的沙箱计划不代表当前部署支持沙箱执行。新增测试覆盖互斥／并行汇聚、失败分支输出、循环与嵌套局部遮蔽、空集合、聚合类型、map、可选字段、跨分支／跨迭代引用、错误连线、依赖类型和操作权限声明、数据篡改及计算边界。

相关回归最终 6 文件、91 项通过，日志 `/tmp/keeco-graph-plan-regression-final.log`，包括图内核、定义保真及旧原生构建回归。随后补充非 JSON 对象拒绝，计划测试最终 33 项通过，日志 `/tmp/keeco-graph-plan-tests-final.log`。数值补充覆盖超出 JS 安全整数范围的十进制整数字面量，以及 fallback 的 integer 类型校验。

本次 `npm run check` 的 lint、架构守卫、类型检查和服务端构建通过；后端 286 文件通过、1 文件失败、2 文件跳过，3,273 项通过、1 项失败、26 项跳过，日志 `/tmp/keeco-graph-plan-check.log`。MCP 管理接口测试中的管理员读取预期 200，实际 403；原文件单独复验 4 项通过，不能仅据此确定原失败原因。其共享测试 schema 允许其他检查进程修改相同租户／角色数据，已将该文件改为随机独立 schema，并在所有应用关闭后删除。修改后 4 项通过；两个独立 Vitest 进程同时运行，各 4 项通过，日志 `/tmp/keeco-graph-plan-mcp-isolated.log`、`/tmp/keeco-graph-plan-mcp-parallel-a.log` 与 `/tmp/keeco-graph-plan-mcp-parallel-b.log`。没有降低权限断言或修改生产鉴权。

另行前端全量检查为 389 文件通过、1 文件失败，2,983 项通过、1 项失败：画布删除意图后，等待断言仍看到旧分支。该文件随后完整复验 50 项通过，日志 `/tmp/keeco-graph-plan-client.log` 与 `/tmp/keeco-graph-plan-canvas-recheck.log`。没有修改冻结前端或放宽其断言，也不将单次复验当作已定位全部时序问题。

统一构建与全库格式检查通过，日志 `/tmp/keeco-graph-plan-full-build.log`、`/tmp/keeco-graph-plan-format.log`。最后代码的 scoped lint、工具类型检查通过，原前端 3 个契约基线未变，迁移账本检查通过，`git diff --check` 通过。工作区存在其他并行开发及检查进程；本报告保留全库失败和后续复验的区别，不宣称取得单次 `npm run check` 全通过。

本轮没有修改 `keeco-native-declaration/v1` 的字节或解释，没有删除 `agent_graph_unsupported`，没有写入批准记录或开放图执行。后续仍需新版本构建制品与消费接线、图运行状态机、全部节点行为、每节点模型依赖封存、现有 Run／Call／Checkpoint 原子推进，以及真实执行、恢复、取消、撤权及多工作范围验收。隐式输入透传和外部节点的完整专用业务契约仍需在运行组件接续时验证，不能把这份静态计划称为完整图运行时。
