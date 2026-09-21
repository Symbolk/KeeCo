# 重构模块契约与依赖边界

状态：设计契约，尚未实现。总入口与本版范围见 [架构升级草案 v0.3](./2026-09-17-architecture-upgrade-draft.md)。完整产品保留基线见 [背景材料](./2026-09-17-product-refoundation-design.md)。

本版实施范围以 [原生协作运行时与导入支撑](./2026-09-17-collaboration-runtime-rewind-design.md)为准。下列全平台模块边界保留为总体设计，不要求本版全部实现。

## 1. 模块划分

以下自研后端模块最终全部由 Node.js / TypeScript 实现，包括 identity、model-gateway、document、渠道和后台任务；不是只迁移 harness。它们是代码包边界，不要求每个包部署为微服务。平台、运行时 Worker 和不可信扩展应具有独立运行边界。浏览器 SDK 使用 TS，外部引擎和生态脚本通过适配接入。

| 模块 | 拥有的事实/职责 | 对外契约 | 不得拥有 |
| --- | --- | --- | --- |
| identity | 用户、租户、角色、授权、认证主体 | authenticate / authorize / resolvePrincipal | 插件自报的可信身份 |
| model-gateway | 供应商、模型、路由、凭据使用、调用与用量事实 | listModels / infer / cancel / getUsage | 协作 Run 或 Agent Loop 状态 |
| collaboration | 会话、输入、任务图、审批、Run 产品状态 | start / appendInput / control / decideApproval / get / follow | 另一套隐藏的模型—工具循环 |
| execution | 任务调度、租约、检查点、结果提交 | claim / renew / checkpoint / settle | 改写模型正文、重做未知结果的副作用 |
| harness | 能力契约、Agent 生命周期、上下文、调用管线 | createAgent / runTurn / steer / interrupt / snapshot | 身份存储、市场实现、具体产品名分支 |
| cordis-runtime | 官方 Cordis 薄集成：装配、身份/取消映射与观察接入 | 使用官方服务/生命周期 API，提供必要的产品装配端口 | 自研 Context/DI/Fiber/事件/effect 内核；分布式队列或数据库事务 |
| monitor | 可信运行关联、生命周期采集、诊断与受权查询 | scope / observe / link / query / follow；可选 OTel 导出 | 任务状态机、自动重试权威、用采样数据计费或第二份文档账本 |
| extensions | 发布、安装、依赖锁、配置、版本与激活记录 | inspect / planInstall / install / activate / retire | 默认信任市场来源或插件权限声明 |
| sources | 来源查询、包定位、下载与来源证据 | search / resolve / fetch | 激活插件、签发授权 |
| compat-dsh | DSH 包、服务、事件与 UI 接口适配 | 安装自有公共契约的 Provider；输出兼容报告 | 主平台启动、核心状态和发布权威 |
| skills | 技能包、索引、依赖与按需加载 | discover / read / resolveRequirements | 因技能文本而扩大工具权限 |
| channels | 外部账号绑定、接收去重、投递与回执 | receive / deliver / acknowledge / capabilities | 单独的 Agent Loop 或凭空确定的租户身份 |
| document | 文档、版本、提案、回执与格式操作 | inspect / propose / confirm / transact / export 等 | 全平台文件权限或第二个文档写入权威 |
| app-sdk / ui-sdk | 应用贡献、路由/界面扩展及客户端协议 | registerContribution / invoke / subscribe | 浏览器密钥和客户端自主授权 |

依赖方向：客户端 → 公共协议 → 平台服务；协作服务 → 执行端口 → Harness；Harness → 自有能力契约 + Cordis 集成。具体 Provider、DSH 兼容包和平台桥接实现公共端口，由组合根装配。

硬约束：Harness 和自有 SDK 不导入 compat-dsh、DSH 产品核心、identity 存储、Document 具体引擎或市场实现。DSH 兼容包可以依赖自有公共 SDK；不能反向迫使自有核心暴露上游内部对象。

Cordis 实现来源固定为官方 `cordiverse/cordis`。当前 Go 内核接口只用于核对业务不变量，不构成 Node 重写任务；框架生命周期沿用官方语义，协作检查点、执行所有权和回退由自有模块实现。

## 2. 三种身份必须分开

- 传输请求 ID：用于关联一次 HTTP/RPC 请求与响应。
- 业务命令 ID：用于去重和结果重放，断线重试保持不变。
- 运行/操作 ID：标识任务及副作用操作；跨执行尝试或恢复保持必要连续性。

租户和用户身份由受信入口解析；请求中的 workspace、collaboration 或 document ID 只是资源选择器，不是授权。运行时传递短期能力凭据或受信内部上下文，不能以插件传入的 actor 对象建立信任。

同一命令 ID、同一主体和同一规范化输入返回同一回执；同一键不同输入返回冲突。随机生成新的 RPC ID 不得消除业务幂等约束。

Monitor 另有 traceId/spanId 和每次 executionId/attemptId；这些不替代上述业务身份。异步投递、跨 Worker 与恢复传播经过校验的关联上下文，不能把 trace context 当作身份授权。长任务可包含多个执行 trace；并行/汇合/恢复使用 links，详见 [Monitor 契约设计](./2026-09-17-runtime-monitor-design.md)。

Monitor 查询契约支持 L0—L5 概览、运行图、时间线、调用详情和节点健康，终端设备/CLI 与企业控制台共用。采集档位、显示深度和授权范围分开；结果携带更新时间与完整性/缺口信息。follow 具备一致快照、恢复游标、去重、有界背压和撤权处理。跨节点事件只有来源内序号及因果关联，不宣称全局时序。可选端云汇聚验证节点身份、批次确认及重传去重；观测只读接口不授予暂停/重试权限。

## 3. 命令、结果和事件

公共格式采用有版本的 schema，生成 TS 类型并在入口执行运行时校验。schema 是跨进程契约；Cordis 服务对象不直接序列化为协议。现有 plugins/sdk/typescript 的发布/展示 schema 可映射复用，但不能当成已经具备运行时调用 SDK。

```typescript
// 目标 wire 形状；执行身份由入口另行验证，不来自这些字段。
export interface StartRunCommand {
  schemaVersion: 'tlaic.collaboration.start/v1';
  commandId: string;
  collaborationId: string;
  text: string;
  attachmentIds: string[];
  compositionRevision: string;
}

export interface AcceptedRun {
  commandId: string;
  runId: string;
  accepted: true;
  created: boolean;
}

export interface DurableEvent<T = unknown> {
  schemaVersion: 'tlaic.event/v1';
  eventId: string;
  collaborationId: string;
  runId: string;
  sequence: string; // 十进制字符串，避免 JS number 对大整数失真。
  type: string;
  occurredAt: string;
  payload: T;
}
```

新格式不是要求旧 ID、摘要或签名直接改写。若字段/规范化规则变化，通过版本化解码与兼容映射迁移；数字型历史游标转换必须验证合法性。

启动回执只表示持久化受理，不能表示模型已完成。follow 使用已提交事件游标；重复事件可去重，过期游标显式返回快照和新恢复起点。快照与事件切换必须具有一致边界。

瞬时 token 增量与持久事件分开：允许合并瞬时增量；终态和最终内容必须可恢复。审计中区分 accepted、running、waiting、paused、succeeded、failed、cancelled 等状态；具体迁移表须与现有协作基线逐项比对，不直接用这份枚举覆盖全部旧状态。

## 4. 执行与持久化契约

| 契约 | 必须成立的条件 |
| --- | --- |
| claim / renew | 只有当前所有者和有效代次可续租，租约过期不等于业务任务超时 |
| checkpoint | 原子保存恢复所需状态与已提交进度，包含 composition revision 和未决操作身份 |
| settle | 校验当前代次；陈旧 Worker 的输出不能覆盖新执行者 |
| operation ledger | prepared / dispatched / succeeded / failed / uncertain 可区分；未知外部结果先核对 |
| outbox | 业务状态与待发布事件在同一事务中记录；重复发布可由事件 ID 去重 |
| approval | 决定绑定具体资源、版本和权限；任务/文档变化后不得套用旧授权 |

自动重试按逻辑操作统一记账；下层重试不能乘法放大。暂停、取消和恢复的语义由平台决定，兼容层只做显式映射。执行没有默认隐式生命期上限，有限队列和心跳机制独立存在。

协作回退契约区分 resume、retry、rewind 和 compensate。rewind 从版本化检查点创建新逻辑分支及新 execution，保留原分支事实；按因果依赖失效后继节点，复用结果须校验版本/权限/外部状态。回退请求绑定 commandId、expectedRunVersion、targetCheckpointId 和影响计划；冻结调度、核对在途操作、清理受影响 Cordis 作用域、提交新活动分支后才能继续。旧执行迟到结果不可提交到新分支；副作用、账单和文档版本不随上下文恢复自动倒退。回退流程自身持久化、幂等且可恢复，具体状态与验收见本版设计。

## 5. 能力与应用契约

平台安装单元是可包含多种贡献的应用/扩展包；运行单元是经过准入并绑定具体版本的能力实例。来源包、发布版本、安装记录、配置版本、激活代次与 Agent 选择分开建模。

完整原生能力目录：model、tool、skill、memory、knowledge、loop、orchestrator、channel、artifact、interaction、presentation、sandbox。本版先实现原生循环、协作、调用、上下文、检查点与导入所需的最小接口；不要求全部目录都实现 Provider。已有合同逐项决定沿用、版本化或转换，不为缩小本版交付而静默删除后续扩展点。

发布契约可以复用当前 SDK 中 packageRef、制品摘要和来源身份的设计。运行时 SDK 单独提供 Provider、调用上下文、取消、结果、事件与作用域接口。浏览器 SDK 不包含服务端运行时、数据库驱动或凭据实现。

## 6. DSH 兼容层的分解与首批证明

| 子层 | 需要验证的内容 |
| --- | --- |
| package | 入口、依赖、发布版本与实际 Node 模块解析身份 |
| services | ctx 服务名、方法签名、返回行为及缺失服务处理 |
| lifecycle | 注入等待、激活失败回滚、资源清理、卸载与重载 |
| events | 注册顺序、waterfall/serial 等语义、取消与错误传播 |
| session | 事件/上下文映射、恢复边界与上游所需历史视图 |
| ui | 客户端 SDK、资源包、界面贡献与权限桥，独立于后端验证 |

2026-09-17 的上游 vendor 文档记录：DSH 把 Cordis 改为 @deepseek-ai 作用域发布，底座记录为 Cordis 4.0.0-rc.7、源提交 56b3d4f725681cf4556c1a8695a709cc3b6eed74。此为文档快照，不是本项目已选定或安装的版本。

不能仅做 npm 包名 alias 就宣布兼容；应验证类/服务身份、依赖单例与实际生命周期。原生底座版本选择与 DSH 兼容版本选择各有锁定记录；自主产品无需 DSH 主程序即可启动。

声明 DSH 执行兼容前，必须验证至少一个真实、版本固定、实际执行的 DSH 插件。本版可先交付原生导入管线与适配端口，未运行真实 DSH 样本时明确列为未验证。自写测试插件不能替代生态样本；复杂会话/循环和 UI 插件分别扩大矩阵，不从简单工具插件成功推导全部兼容。

## 7. Document 与模型网关接口

Document 保留附件与文档句柄的区分，操作绑定 baseVersion/baseDigest、读写范围和幂等键。版本、提案和回执在一次写入事务中提交。重启后的 confirm 重放返回原回执；不重复创建版本。

模型网关接入必须保持模型/供应商/路由、认证和用量语义。内部 model Provider 只接收受限引用，不接触全量平台密钥。流式结束、取消、上游拒绝和用量未知分别表示，不能把断流拼接为成功回答。

过渡适配器可调用现有 Go 服务，但最终由 Node 领域实现接管并退役旧服务，不能长期仅以 Node 包装旧服务。每个适配器登记目标模块、唯一写入权、在途工作归属、数据对账及退役条件。基础平台迁移与自主 Agent 核心验证分阶段推进，系统级目标保持一致。

参考：[Cordis 上游](https://github.com/cordiverse/cordis)、[DSH vendor 清单](https://github.com/deepseek-ai/deepseek-harness/blob/master/vendor/README.md)。本文件未验证任何上游包的实际执行兼容性。
