# 算能 DeepSeek-Flash 上线记录

2026-10-11 22:24:54（北京时间）生产计费版本切换完成，22:25:49 新模型提交成功。

- 模型：`sophnet/DeepSeek-Flash`；上游名称 `DeepSeek-Flash`；协议 `openai.chat`。
- 模型实体：`01a12b5b-0d39-755a-ad54-45935a44db10`。使用现有算能平台供应商、密封凭据和相同租户范围；新增模型、默认路由和租户授权，均由服务端 UUID v7 分配。
- 保持原 PostgreSQL 数据库与 `keeco` schema；没有新增数据库迁移，没有改写用户、应用/Coding API Key、旧模型价格、余额或额度策略。
- 生产页面刷新后模型总数为 35，搜索 DeepSeek-Flash 可见新模型。没有改变用户默认模型或发送生产验收会话。

## 用户确认的价格

价格来源：用户已登录的算能「通明湖中心-生产」项目，DeepSeek-Flash 服务详情。用户明确选择按算能分时价格收费。

单位为人民币元 / 百万 token：

| 北京时间                 | 普通输入 | 输出 | 隐式缓存命中 |
| ------------------------ | -------: | ---: | -----------: |
| 09:00–12:00、14:00–18:00 |        2 |    8 |         0.04 |
| 其他时间                 |        1 |    4 |         0.02 |

区间左闭右开，时区为 `Asia/Shanghai`。目录内仍以元 / 千 token 保存精确十进制字符串。`pricing.timeOfDayPricing` 使用 version 1、时区和每日区间；其余时间使用基础价格。

计费入口在上游发送前选择价格，并将解析后的完整价格写入已有 `monthly_quota_reservations.pricing_snapshot`。结算只使用该持久快照，因此跨价格区间、进程重启和目录价格变更不改变已经接纳的请求费用。未接入持久月度预留的资源不能调用分时模型；未解析的分时配置不能按基础价静默结算。现有固定价逻辑不变。

## 验证范围

- 编译与相关 ESLint 检查通过。
- 8 个测试文件共 95 项通过：`usage-time-pricing`、`usage`、`usage-exact-money`、`monthly-budget-isolated.pg`、`model-native-api-isolated.pg`、`model-native-gateway`、`model-native-transport`、`model-catalog`。
- 分时单元测试覆盖四个切换边界、午夜、缓存折扣、非法区间/重叠/时区/价格拒绝和固定价格回归。
- 独立 TEST schema 覆盖高价进入低价、低价进入高价、服务重建后读取原快照、重复回执去重及用户/团队/租户账本释放预留。
- 实际 API 组装的隔离验收确认价格区间进入预留快照、用量费用和额度接口。临时 schema、附件目录、cookie 全部独立并清理。
- 现有算能凭据直接调用两次：普通文本 HTTP 200 / `OK`；流式函数调用 HTTP 200 / `echo({"text":"OK"})` / 完整 usage / `[DONE]`。来源数据库只读，结果在进程内，不写日常验收实体和账本。此项是上游协议验证，不冒充通过生产网关的收费请求。
- 新版本公共 `/health/ready` 返回 ready=true、database=ready、下列新 release；容器 healthy。生产目录解析可获取新模型的启用路由。

## 发布与证据

- 基于已部署 master `a5f2f45dbdcba073702ad539f9a2113f5d82dc33`，发布输入只增加 `packages/usage/src/pricing.ts` 和 `service.ts` 两个文件的补丁；不是未经修改的 master。
- 镜像 `keeco:time-pricing-20261011`。
- 镜像摘要 `sha256:98537948a7d3fcceaa1480e1dbd09b7f405f99af6b6eb0dc03327e248897ad4d`。
- 发布清单 `independent-execution-2a44944041d1`，4455 个构建产物；构建前后源文件摘要校验通过。
- 切换前保存当时的 Caddy 配置及 systemd 单元，暂时拒绝新请求，等待未完成 trace、reserved 计费预留和 running Agent attempt 都为零，然后重启 API，健康恢复后还原入口配置。
- 目录操作通过事务提交；第一次因历史授权状态为 `enabled` 而不是新系统的 `active` 被前置检查拒绝并回滚。核实旧授权后允许读取该历史状态，新授权正常写 `active`，没有修改旧授权。
- 操作脚本：`scripts/maintenance/2026-10-11-add-sophnet-flash.mjs`，有生产库、实际运行版本、来源范围和重复创建守卫。
- 生产私有证据目录：`/mnt/deploy/keeco-production-20261011`，包含 `time-pricing.patch`、构建日志、前后 systemd/Caddy 配置、只读上游报告 `deepseek-flash-probe.json`、目录前态 `deepseek-flash-before.json` 和提交结果 `deepseek-flash-added.json`。

若回退旧计费镜像，必须先停用该分时模型并等待其在途请求结束，不能让旧代码把分时配置当作固定基础价收费。界面暂未增加分时价格编辑器，时段配置应通过受控目录操作维护；不要用仅支持固定价的表单覆盖该定价 JSON。
