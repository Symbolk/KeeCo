# P25a 第三轮：A2A 1.0 wire 方法名版本混用

ZCode 已完成上一轮静态修复并转入 Office。Codex 独立通过 26 测试、195 检查、67 schema 校验，但这些测试共同采用错误的方法映射，不能证明 A2A 1.0 wire 合格。P25a 文件写入权现交回原 Claude session；ZCode 只继续 Office，禁止两边同时修改。

## 已核实的固定来源

- [A2A 1.0 规范 §9.1/9.4](https://a2a-protocol.org/v1.0.0/specification/#9-json-rpc-protocol-binding) 明确 JSON-RPC 方法使用 PascalCase；[1.0 变更说明](https://a2a-protocol.org/latest/whats-new-v1/) 明确从旧 slash 名称重命名。
- [SDK v1.2.0 客户端](https://raw.githubusercontent.com/a2aproject/a2a-js/v1.2.0/src/client/transports/json_rpc_transport.ts) 实际将 SendMessage/GetTask/CancelTask 作为 wire `method`，并非仅内部 facade 方法。
- [SDK v1.2.0 服务端](https://raw.githubusercontent.com/a2aproject/a2a-js/v1.2.0/src/server/transports/jsonrpc/jsonrpc_transport_handler.ts) switch 接受同样的名字；旧名字落入 MethodNotFound。
- [显式 0.3 translator](https://raw.githubusercontent.com/a2aproject/a2a-js/v1.2.0/src/compat/v0_3/translate/requests.ts) 另行转换方法及数据结构。两代不能混用。
- 本仓锁定的规范 commit `173695755607e884aa9acf8ce4feed90e32727a1` 的 docs/specification.md §5.3 与 §9.4 也一致。文档中残留的通用 category/action 或 0.3 示例不能覆盖明确方法表。

## 任务

1. 修正 validator 的 A2A_METHOD_MAP 与所有 canonical A2A 1.0 样本及 sources.lock 摘要/描述：当前 map 把 message/send、message/stream、tasks/get/list/cancel 映射到新 proto，这是 0.3 方法配 1.0 body 的混合协议。1.0 仅接受其明确规定的方法，不做透明旧版别名。
2. 添加 PascalCase 正例、slash 负例，重算摘要后仍拒绝旧名；测试结果必须是协议语义拒绝，不能被 checksum 掩盖。核对请求/响应/流事件样本是否还有旧字段混入，不破坏此前的数值、oneof、路径读取反例。
3. 更正 protocol-support-matrix 中“入站服务端远期”的缩范围措辞：用户总目标是 A2A 双角色，按 P25b 本轮迁移交付，当前均未实现；可分先后，不能移出目标。
4. 用独占临时目录的官方 SDK v1.2.0 做无密钥、无模型、无 PG 的方法级 wire/handler 探针，至少证明同一原生 handler 接受 SendMessage 并拒绝 message/send。官方 npm 精确版本、ignore-scripts、独立 lock，不改本仓依赖或执行任意插件。报告把该 SDK wire 探针与生产运行/独立实现互操作明确区分。先核对包 metadata/integrity 与已存 sources.lock。
5. 更新 P25a 报告，明确撤回上一轮对错误方法样本的合格推断；记录命令、实际计数和残留，不把重新测试包装成生产协议完成。

保持原任务卡全部七组文件所有权；不改 apps/业务 packages/根配置/前端/其他任务。只定向 lint/type/format/test，禁止共享 PG、真实模型/远程 Agent。本任务继续实际编码，不停在计划。
