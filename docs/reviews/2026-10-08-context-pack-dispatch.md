# ContextPack 清单与派发前来源复核

接续[个人记忆运行时](./2026-10-08-personal-memory-runtime.md)，本次把参考资料采用检查延伸到模型派发边界，并增加首版中立输入清单。整体设计仍未全部实现。

## 已实现范围

- `ContextPackManifest` 记录策略版本、规范化输入 digest、UTF-8 JSON 字节归因、消息/指令/工具数量，以及参考来源的身份、版本、内容与 digest。对象键顺序规范化，兼容 PostgreSQL JSONB 重排。摘要针对 Runtime 模型输入，不是供应商最终协议请求字节。
- 普通 Run 和 Graph Agent 在追加实际 Session/节点指令后生成清单，保存到模型调用账本。恢复调度使用保存的材料与当前来源检查器，不把旧清单当作持续授权。
- 原生 Harness 为每次组装携带独立采用凭据与复核函数；函数只存在进程内。桥接层映射为同一清单，检查真实执行主体与 Run。检索超时信号不被误用于之后的派发复核。
- 普通/原生路径在进入 ModelClient 前检查，HTTP 适配器在实际 POST 前再次检查，空完成恢复重试也重新检查。缺少必要凭据/检查器、材料不一致、来源撤销或取消均拒绝派发。
- 自定义参考 Composer 若没有专用复核端口，重新组装并比对当前材料。个人记忆的专用检查器继续按选中 ID 精确读取。已撤销注册与已释放 Composer 不能借旧组装继续通过。
- 会话自动命名等 ad-hoc 调用生成 `ad-hoc-full-v1` 清单；不获得虚构的 Run 身份或个人记忆权限。trace 保存清单版本、输入 digest、数量与来源摘要，不额外复制参考正文。

模型适配器只消费中立输入和复核回调，不导入 Memory Store；Harness 不直接访问个人记忆数据库。授权与当前记录复核仍由相应来源实现。

## 验证

联合回归覆盖 `context-pack`、`personal-memory-context`、`production-execution-wiring`、`reference-context-port`、`native-context-identity`、`context-strategies`、`workflow-agent-step`、`provider-stream-deadlines`、`agent-driver-provider`、`v35-v60-tools-models-context-agent`、`v43-v50-model-provider-local-http`。

关键断言：

1. 清单序列化、键重排后可验证；输入改写、参考删除和 Run 不一致均拒绝。
2. 第一服务保存待执行调用，第二服务恢复时来源已撤销，ModelClient 调用次数为零。
3. 原生组装后遗忘记忆，随后派发不触达模型。
4. 本地 HTTP 测试服务器验证首次拒绝零 POST；首个请求后撤销来源，恢复尝试不产生第二个 POST。
5. 缺少检查器、挂起后取消、替换 Composer 材料变化、复核期间来源卸载均失败。
6. 真实 API/worker 装配中的模型请求与 usage/trace 对账，trace 均包含 ContextPack，包括会话命名调用。

最终联合回归 **11 文件、90 项通过**。后端构建、工具/测试 TypeScript、涉及文件 ESLint 和架构边界检查通过；架构检查保留既有 plugin-loader YAML/env 基线项。测试使用固定响应模型，不证明真实模型质量或费用改善。

## 边界与下一步

这是 ContextPack 的输入清单与采用检查，不是完整任务工作集。`coverage` 目前只统计条目数量，不证明约束、证据和未决事项完整覆盖。模型能力/tokenizer 预算、选择与排除原因、跨 Run 工作状态、经验候选及派生依赖仍需实现。

字节归因不是 token 计量。清单在账本中保留参考正文，存在存储重复；不能宣称本次改动节省存储或模型输入。后续可移至具有同等版本与授权保证的证据存储。

复核不是数据库到供应商的原子事务；只能保证每次请求发出前完成当前检查。它不撤回已发送、已生成或已进入历史记录的内容。旧待执行调用若有参考贡献却没有采用清单，明确失败，需要重新组装。

本轮没有新增迁移或变更本地运行配置。8080 再次检查仍返回 502；0204 共享数据库迁移的远端服务维护授权仍待处理，尚未完成运行页面验收。未绕过运行锁或停止远端测试服务。
