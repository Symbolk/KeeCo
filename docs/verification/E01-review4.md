# E01 第四轮：生产接线不得留下默认放行

当前生产接线仍在实施；以下是 Codex 在 03:15 读取新 execution-binding.ts/app.ts 发现的剩余验收条件，不是要求停在当前半成品。继续完成原 E01 全部范围，保持原所有权。

1. `modelFact` 在 catalogStore/modelPolicy 缺失时返回成功的 null，`modelDriftRefusal` 又放行 null。这与认证生产模式缺权威拒绝及禁止 Echo 伪造 Agent 成功的规则冲突。生产授权插件须拒绝缺少模型权威；开发替身只留明确测试/开发入口，不能靠有身份且缺配置自动降级。补缺 catalog/policy/credentials 的真实提交及零模型调用反例。
2. `resolveForSubmission` 当前固定 `skills: []`，toolFacts 固定 `plugin: null, operations: []`，app 接 `skills: null`。这些只是待完成的接线，不能作为完整 E01 交付。按安装 pin 的 canonicalSpec 加载真实工具/插件操作与技能 v1/v2 内容，撤销与字节校验实际控制调用；模型选择也须来自该发布配置而非一律主体默认模型。缺必要能力就拒绝，不忽略配置。
3. 当前 revalidator 解析模型并核对摘要，之后 databaseModelClient 又调用 resolveAuthorizedModel，但后一次结果没有与已封存摘要比较。两次之间改 route/default/grant 会产生检查的模型与实际模型不同的竞争窗口。派发调用、配额和计量需消费同一份已核对解析结果，或在最终调用解析处核对绑定全部语义并据该结果统一执行；写真实交错测试证明更改后零错误模型请求。不要用“inner 不二次解析”的注释掩盖 revalidator 与 outer 的两次解析。
4. inherited `existing` 当前只验证旧 binding，没有把输入 principal/scope/agent 与继承绑定主体和 pin 互证。即使当前调用方由服务端生成，也应在授权边界拒绝跨主体/跨作用域的继承，补反例。
5. execution-binding 当前是官方 Cordis Service，方向正确；领域编译/准入逻辑应归可被 HTTP/WS/worker 共同消费的业务插件包，API 保留主体提取、错误映射和装配，不让执行权威只存在于 apps/api。可使用原所有权内的领域包；若必须增加跨包依赖，给 Codex 精确 manifest/reference 增量，由其处理根配置。

同时修复已有 SubmitRunResult refused 分支调用方类型收窄，保留测试意图，不增加 any/as 或删测试。共享 PG 仍交 Codex 串行运行；自身只跑内存/回环定向测试。
