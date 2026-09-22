# 旧协作协议接通原生调用审批

本批实现协作运行的工具审批桥接，不代表原页面全部旅程、自动化导航或完整迁移验收完成。

## 行为

- 协作协调器读取当前分支的原生调用账本，将 pending approval 投影为原 `approvalRequest`。等待保留具体 Run、Call、请求摘要和原外层版本，原生调用不取消、不重建，未批准时不领取工具调用。
- `approval.decide` 验证原 interaction、expectedVersion、动作摘要和提交者身份后，交给原生账本在 Run 锁内决定。协作成员权限不等于原生调用的 owner 权限；WebSocket 仍保留会话和成员存续检查。批准不绕过派发时的撤权复验。
- 多分支审批依次投影，每个调用独立决定。旧决定重放只返回原调用的决定，不能批准随后展示的另一个调用。拒绝产生原生“工具未执行”结果并交回模型，不伪造工具成功，也不无条件取消整个协作。
- 等待与不可变交互回执写入同一个协作事务。进程在原生决定提交后、协作投影更新前失败时，恢复从原生账本继续，保持内层 Run ID 和 attempt。原生终态和其他分支失败会解除旧等待并正常收敛。
- 分支状态记录发生乐观锁冲突时重新读取，不把旧分支记录覆盖到刚生成的审批版本上。交互投影与清理也只更新读到的精确版本，不跨版本重放补丁。
- 原卡片提供工具、调用标识和实际用户参数预览；预览上限 4096 字符并标注截断，不包含运行时保留字段。卡片审批摘要仍绑定完整调用输入。
- 原 run.start / message.send / input.append 的 permissionMode 拒绝无效值并写入实际运行；计划确认把 permissionMode 保存到外层运行及原生输入；它参与请求幂等摘要，重试与恢复沿用。旧无审批模式的历史运行保留原语义，不改写历史摘要。新增 `0095_collaboration_native_approvals.sql`，未修改已应用迁移。

## 验证与边界

`tests/collaboration-native-approvals.test.ts` 使用内存及独立 PostgreSQL schema，验证精确调用、多分支、跨 owner、陈旧版本、伪造摘要、缺失 interaction、相反决定并发、取消、撤权、决定提交后故障恢复、重放和计划模式持久化。模型和工具为显式可信测试夹具，不是商业模型调用。

`tests/collaboration-ws-p06.test.ts` 补原 WebSocket 的真实 socket 审批，验证旧卡片形状、参数预览、动作摘要和原生审批落账；既有人工输入及旧手动审批兼容测试保留。此 socket 夹具是可信本地模式，认证与成员撤权由既有隔离测试和生产装配测试覆盖，不冒称经过原页面点击的联合验收。

首次测试暴露了测试夹具误用不存在的 close 方法，以及共享工作区另一个新增迁移占用 0094；已改用领域实际调用边界并将本批未应用迁移改为 0095。另一轮发现分支失败时旧等待阻断收敛，已补恢复逻辑。拒绝断言依据原生语义检查零工具副作用和模型可观察拒绝结果，而不是强制整次运行失败。

定向复验：2 文件、21 项通过，日志 `/tmp/keeco-collab-native-tests4.log`。全量检查和最终复验结果在本批结束时追加。

仍未收口：原页面实际用户点击旅程、完整自助发布和运行会话、单 Agent 计划参与者的执行选择、历史手动审批迁移、自动化结果导航、实际上下文压缩及全量数据迁移。现有 `askApproval` 人工外层暂停兼容方法仍保留，其记录没有原生调用，不能视为工具审批；当前生产没有调用该方法。

补充反例修复：原生分支取消及已记入分支状态后的重启也必须收敛；已补检测并验证零工具副作用。并发 reconcile 仍须在普通运行上完整收敛，同时禁止把分支记账重放到已发出的原生审批版本。3 文件、85 项回归通过（`/tmp/keeco-collab-native-tests6.log`）。原 socket 用例增加订阅与审批后快照更新，验证收到 ack 后原卡片确实得到解除或替换，而非只检查数据库。

原 permissionMode 入口补充后的定向复验 2 文件、24 项通过（`/tmp/keeco-collab-native-tests7.log`）。最终改动文件 ESLint、工具 TypeScript 检查、原前端 3 个契约基线只读检查均通过；对应日志为 `/tmp/keeco-collab-approval-lint-final.log`、`/tmp/keeco-collab-approval-types-final2.log`、`/tmp/keeco-collab-approval-frontend-final.log`。台账只读检查通过，仍为 536 条旧接口（440 partial、95 implemented-unverified、1 explicitly-unsupported、0 accepted），141 条 Node 路由包含共享工作区同期变化，不作为本批业务完成数量。

首轮完整检查 `/tmp/keeco-collab-approval-check.log` 退出 1：后端 2978 项通过、4 项失败、26 项跳过；失败包括取消分支收敛两种存储、普通并发 reconcile，以及检查运行期间新增的 permissionMode 入口断言。该轮开始时的编译产物不包含后续修正，保留为失败记录。上述最终行为已通过定向复验，重新运行完整检查以验证收口后的版本。

第二轮完整 `npm run check`（`/tmp/keeco-collab-approval-check-final.log`）：lint、TypeScript 和后端 270 文件 / 2982 项通过（另 2 文件 / 26 项跳过）；前端 390 文件 / 2984 项断言通过，但 `admin/components/KeyValueEditor.test.tsx` 收尾阶段出现两次 `@rc-component/util` 延迟回调访问已销毁 window 的未捕获异常，命令退出 1，后续 build/format 因串行门禁未执行。没有把断言通过数量解释成这次命令成功，也没有改冻结前端或忽略异常。

最终补充检查：未改前端的 `KeyValueEditor` 定向复验 10 项通过，无未捕获异常（`/tmp/keeco-collab-approval-client-keyvalue.log`）；随后前端完整 390 文件 / 2984 项通过，未报告未捕获异常（`/tmp/keeco-collab-approval-client-final.log`）。完整服务端/客户端构建及全库格式检查分别退出 0（`/tmp/keeco-collab-approval-build-final.log`、`/tmp/keeco-collab-approval-format-final.log`），补充检查整条命令退出 0。仍保留完整 check 首跑/第二轮失败与分阶段复验的区别，没有宣称单次完整 check 全绿。原前端源码无 diff，无提交、发布或生产数据切换；完整迁移目标继续进行。
