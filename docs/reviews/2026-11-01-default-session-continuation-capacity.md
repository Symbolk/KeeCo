# 默认 Session 跨设备续接容量 UI4D-C

## 要求与边界

用户任务原文：解决原普通 Session 完整绑定超过 sealed continuation 256 项上限的真实失败，保留完整原 Run／历史／回执和授权边界；不截断能力或以有界 Agent 替代默认路径。核验 32KiB 控制消息、32MiB 材料、目标授权上限及旧版本兼容，旧 sealed 历史／摘要不可改写。原默认 peer-run-continuation-native 测试必须通过，保留精确人端确认、停止／封存、附件与图片、分块中断恢复、原目标空工具上限。

完整需求：`.superpowers/sdd/2026-10-31-app-store-implementation/task-ui-4dc-brief.md`。无设计图；无前端变化。本块不是全部 App Store 目标完成。禁止另建执行／授权／传输权威、替换绑定、删除或跳过原测试。只修改当前 dirty 工作区；逐路径保留改前字节，不操作 Git 分支／提交／推送；不碰日常库、配置、凭据及用户预览。全部运行使用独立存储及 finally 清理。

## 已核实事实与方案检查点

- 原 `task-ui-4d-fix-1-continuation-owner-green.log`：原可信 owner 与人端确认通过后，seal capabilities max256 失败。
- 默认 Session 的 nativeTools 是实际完整绑定，initialTools 只控制可见性。
- source SQLite 封存器在原 runLock 下核验终态、排空、未知调用、历史回执和预算；预算原本取 source 剩余与 target 上限较小值。
- ref/body 的 capabilities 所有消费者只作本次续接上限：sender 交集 destination／caller／predecessor，receiver 再验 predecessor／current target grant；原 source Run 完整绑定独立留在原 ledger。
- 当前目标 grant 和请求 capabilities 都最多 32 项、每项 1..120；v1 封存读上限 256，控制 32768 bytes、材料 32MiB。
- 方案（已获 root 明确批准）：seal input 必填显式目标 capabilities，封存器求 source actual binding 与 target 的精确交集。本次 transfer ceiling 不代表完整源清单；不改变 v1 wire／hello／上限，旧封存优先返回且不重封，旧消费者对收窄集合保持 fail-closed。

## 进度及未完成

2026-11-01：完成 brief、原失败日志、producer／consumer／authority 接缝核实，方案已提交 root，尚未修改产品代码。待裁定、实施、定向隔离回归、构建／类型／lint／格式、冻结与独立审查。协议确定性 fixture 结果不等于真实模型验收；真实模型验收仍单独待完成。

架构检查点已确认：原消费者将 snapshot.capabilities 用作指定目标的本次续接执行上限，完整源 Run 的 binding、历史和回执仍在原账本保留。新封存增加受信目标能力输入，按现有目标授权最多32项验证，并在原 runLock 内与完整源能力求精确交集。无需扩大v1协议或消息大小，不任意截断源绑定。已有封存优先按原字节/摘要返回，不回填或重封；新封存的范围不会随后来扩大目标授权而扩大，旧v1事实仍保留并在消费时交集当前授权。原默认源能力超过256的集成测试、目标0/32/33边界、旧256封存兼容、实际消息大小与来源权威不变将分别验证。目前方案已确认，尚未实现或通过验收。

## 实施检查点

Root 已复读 source/consumer 后批准最小 v1 兼容方案。新输入 `targetCapabilities` 必填，由已验证 target.execution.capabilities 提供，无 capabilities 即空数组；原 runLock 内复用 `PeerTaskLimitsSchema` 验证最多 32 项、每项 1..120，再按完整源绑定顺序求精确交集。只生成本次指定 targetScope 的可续接执行上限；不改写源绑定、历史、回执或预算，不添加执行或授权权威。

原 prior checkpoint 分支先于新目标输入校验，沿用原坐标核验并原样返回旧封存。已有 v1 上限 256、版本、摘要、hello 声明和 32768 bytes 控制限制均保持；既有旧封存仍是原事实并在消费时交集当前授权，新交集封存不能随目标扩权而扩大。

新增隔离 SQLite 协议测试覆盖 256／257／512 源能力、从尾部选取 32 项精确交集、目标空／未知／重复／33 项／非法字符串、源 binding 与工作事实前后相等、重试不可扩权、历史 v1 256 项封存不可变、未知版本／摘要篡改拒绝及 32MiB 材料边界。原默认 native 集成只追加断言，未修改装配、未换 Agent、未削减源工具或目标原空工具授权；新增实际控制包 32768 bytes 上限及真实 transport 超限拒绝断言。

本轮 baseline 原测试再次失败于 capabilities max256。构建、12 项协议／持久化单测、工具／测试类型、scoped ESLint、格式及架构边界检查已通过。首次新增参数表测试错误及修正后的格式检查失败保留在 journal，均已修正。原默认续接／停止／完整委派终态待正在运行的集成结果；完成后补记并冻结。

## 最终实施终态（独立审查前冻结）

- 原 `peer-run-continuation-native`、`peer-run-continuation-stop`、`peer-delegation-complete-native`：3 文件 3 测试通过，130.86 秒。原 source 完整默认 binding >256、前后 binding／工作事实不变，target 原空工具、精确人端确认、停止／排空封存、附件／图片、分块中断恢复、历史不重放均保留通过。实际发送的续接控制包在 32768 bytes 内；真实 transport 拒绝超限包。
- 容量／持久化／goal/owner 定向单测：3 文件 12 测试通过。旧 v1 256 项封存精确字节及摘要重读／重试保持；新目标无能力不增加授权；无前向 wire 版本或 hello 改动。
- 既有 peer-lan hello 定向测试通过，v1 requestBytes=32768、未知 version=2 拒绝；其余 19 项由显式 `-t` 筛选未运行，未修改或删除测试。原默认续接测试完整运行。
- `npm run build:server`、`npx tsc -p tsconfig.tools.json --noEmit`、受影响 6 个 TS 文件 ESLint／Prettier、`scripts/check-boundaries.mjs` 均通过。没有重复无关全套检查。
- 日志／精确 argv、cwd、exit、SHA 见本块 `task-ui-4dc-checks.jsonl`；改前字节与最终字节见 `task-ui-4dc-owned-inventory.json`；完整实施报告见 `task-ui-4dc-report.md`。

未完成：root 将安排独立审查；本轮实施者自测不替代独立审查。确定性原生协议 fixture 不证明真实模型行为，真实模型验收仍单独待完成。既有 FSTDEP022 warning 未隐藏，保留到最终广审 M1；架构 guard 既有 yaml-config baseline warning 未扩大。没有用户预览、日常数据／配置／凭据、Git 操作或额外 Agent 装配路径变更。App Store → 全内置应用 → 飞书总体目标仍未完成。
