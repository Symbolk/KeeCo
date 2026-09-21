# C01 第二轮独立审查

Codex 已独立通过两个测试文件 / 25 项，第一轮闭包守卫反例已修复。交付仍未验收：独立审查又复现以下账本缺陷。继续原 C01 文件范围修正、加定向回归、重新生成账本及报告。不改根配置、业务代码或前端，不跑 PG/全量测试。

1. **未经批准的 unsupported 种子。** check-api-coverage 的 agent-session-channel 依据旧清单“无前端调用点、不迁移”就写 explicitly-unsupported；/docs 只是部署归属也写该状态。这不是退役批准。改为 pending-migration，分别加 legacy-disposition-required / deployment-served 的 review/gap，旧结论留为待核历史。/healthz 的非调用候选须与产品不支持状态区分。未来 unsupported 要有可审阅决定来源和批准范围，不是任意 reason。同步既有 manualEntries：只改 seed 不会覆盖已合并记录。
2. **删除路由仍能 accepted。** 临时 fixture 生成 app.get('/api/v1/first/detail', ...) 的匹配 ledger；设 accepted 并指向存在的文档，再把路由替换为 const unused='/api/v1/first/detail'。fresh node.routes=[]，validate errors=[]。即使 gaps=['Missing authentication and end-to-end test'] 仍通过。每次校验需对照新发现的 method/path/transport/locator；消失/改变不得依靠残留 anchor 保持通过。accepted 必须无未关闭 gaps，结构化验收至少含实际命令/结果/证据及所验源码摘要或版本；文件存在不能证明行为。保留人工结论的历史，但源码变化须使其显式失效待复验。
3. **同名局部变量会静默遗漏端点。** 同文件两个函数 a/b 分别 const root='/api/v1/first' 和 '/api/v1/second'，各 apiQuery(`${root}/detail`)。当前两个都记 second/detail，unresolved=[]，first/detail 丢失。foldContext 全文件最后同名 initializer 覆盖导致。按词法引用解析；不能可靠解析时保留 unresolved，不猜最后一个。加同名遮蔽回归。此次未证明真实 536 条具体漏了哪条，报告勿扩大结论。
4. **来源说明有误。** retainedIdentitySurface 声称 OAuth/OTP/org sync/service-account 无前端调用，但 endpoints.ts:307–351、368、639/654、783 明确存在，ledger 也已收录。改成已发现、待逐端点验收。旧仓 /Users/zhpeng/workspace/projects/code/company/TongminLAIC-AI-Platform 可只读核对；说明本扫描只覆盖前端消费面、尚未进行旧服务行为对照，勿写“旧源码不可得”。旧禁用公告不构成退役批准。
5. frontendCallers.line 当前未赋值而从 JSON 消失。记录真实一基行号，保留内容锚点用于行漂移复核。

Codex 已独立补齐 API/CLI/model-gateway 构建 references 及 API 三个依赖；根 tsc -b --force 不再报模块缺失，当前仅 E01 runs.ts 两处 refused 分支类型错误。你的报告里的历史 90 项 tools 类型错误应标明当时快照，勿据此推断当前全部仍在。
