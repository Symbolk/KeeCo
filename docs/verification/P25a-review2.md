# P25a 第二轮独立审查

Codex 已独立复跑 16 项测试和 182 checks / 65 schema validations 通过，但以下新反例仍被接受。官方原件不改，继续原 P25a 所有权，修复并补充语义反例后再交付，不把原有通过结果当验收。

1. **AJV 数值 format 未执行。** addFormat(name, function) 默认 string；数字格式应显式 `{ type: 'number', validate }` 并检查整数宽度。临时样例 samples/acp/client-initialize-request.json 的 id=1e30，重算 sha256/bytes 后仍 exit 0，官方 RequestId 数字分支是 int64。另 strict:false 会忽略未来未知 format，需实际遍历 schema 的 format 门禁或修改配置；不要只写报告声称 fail closed。
2. **A2A 标量/响应信封假阳性。** samples/a2a/message-send-request.json 的 params.configuration.historyLength 分别设 [1] 和 1.5（proto int32），重算摘要均通过；samples/a2a/tasks-get-response.json 的 id={bad:true} 同样通过。禁止 String(item) 把数组等强转数字；按所支持的 protobuf JSON 类型/宽度/数值语法验证。响应 id 限定 JSON-RPC 合法类型并校验 result/error 互斥。这不属于报告已排除的 map/default-emission 范围。
3. **Agent Plugins package 服务器集合比较漏判。** 临时锁中 valid-plugin checks[0].expect.mcpServers 增 ghost:'valid'（实际不存在）仍 exit 0；escape-plugin 同字段设 {}，实际 escaping-server 有 containment 错误却被统计 valid。两端 key 集合严格对齐，缺失或未声明服务器拒绝。复用普通 mcp-server-entries 判定逻辑，避免两套分叉。锁改动无需更新样例摘要。
4. **realpath 越界报错后仍读外部。** 将临时 fixture official/acp/meta-v1.json 换为 symlink，指向 fixture 根外、同样独占临时创建的 meta 原件副本。preload 包装 fs.readFileSync 记录目标，虽然最终 exit 1，却先读了该外部文件六次。tree/containment 只记录 failure，没有挡住硬编码 readJson。每次读取/遍历先验证声明、文件类型、realpath 闭包；固定 schema/meta/proto 和 package manifest/mcp 路径也适用。测试必须证明拒绝且零外部读取，不能只测退出非零，不访问真实秘密。
5. **定向 ESLint 9 错误。** Codex 命令 `node node_modules/eslint/bin/eslint.js scripts/protocols tests/protocol-snapshots.test.ts` exit 1：collect 中未使用 what，fetch/AbortSignal/Buffer globals 未声明；validator 未使用 label、Buffer globals；test 第 65 行 explicit any。按仓库现有 Node 脚本约定修正，不改根 eslint 规则或用全局禁用掩盖。日志 /tmp/keeco-p25a-eslint.log。

只跑定向 lint/type/format 与自身 fixture。完善报告中实际覆盖范围、命令、残留；仍然只是静态规范基线，不声称运行时互操作。
