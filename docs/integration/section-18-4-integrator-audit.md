# KeeCo Runtime 入口整合清单

> 2026-09-28 重写。本表是待关闭的生产契约，不是重新判定所有入口都有同一个旧缺陷。
> 主规格（历史文档已清理：`KEECO-RUNTIME-HANDOFF.md`） / 状态（历史文档已清理：`KEECO-RUNTIME-STATUS.md`） / [契约](../../runtime/KEECO-CONTRACTS.md)。

## 1. 共同责任

每条可执行入口都完成：可信主体/输入 → 固定绑定/publication → 持久执行准入 → 对应模式的单一驱动/持久状态 → 受控工具/模型服务 → receipt → 业务输出/失败/取消 → 释放/恢复。对话 Run 使用原子领取和默认 PG Session；纯图 Run 使用既有图 checkpoint，不伪造聊天 Session；独立 Session 的日志租约与执行授权分别校验。

本地服务可以吸收成熟代码，保持有用接口；生产链不依赖 DSH 模块。不允许用通用 helper 已存在证明全部入口完成。

## 2. 逐入口签收

| 入口            | 定位                                                 | 必须提交的证明                                                                   | 对应范围    |
| --------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------- | ----------- |
| 普通 API        | apps/api/src/app.ts、runs.ts                         | 初始/追加输入、领取、流/终态、取消、断线/重启、真实后端                          | B01/B04/C10 |
| 发布 Worker     | apps/cli/src/worker.ts、published-worker.ts          | 独立产物恢复、角色 readiness、与 API 排他、相同 pin、关闭与重启                  | B01/C11     |
| 自动化          | automation、worker 路由                              | 触发幂等、后台主体/预算、同一执行权威、业务结果与重试                            | B08         |
| 协作            | collaboration、inner Run 路由                        | 父子绑定与授权、状态/输出回传、失败/取消/父子恢复                                | B08         |
| 工作流          | apps/api/src/workflows.ts、app.ts、实际图执行服务    | 已发布图、节点/effects/signals/等待审批、幂等/终态与恢复，不能只 tracked-pending | B08/F06     |
| ACP/A2A/CLI     | apps/cli/src/acp-runtime.ts、协议包、apps/api/a2a.ts | 协议输入→真实模型/工具→协议输出，取消/断开/恢复，无直接工厂旁路                  | B01/B08     |
| 市场与配置      | plugin-platform/harness-port.ts、plugin API          | 元数据导入不执行、prepare→commit→retire、失败保旧、真实 effective                | B02/C02/C05 |
| Office/文件     | office、document、native-tool-bridge                 | 实际 holder、共享资源不误释放、部分成功/失败与清理分离                           | B05         |
| MCP/Skills/记忆 | mcp-sync、skills、context                            | 动态贡献注册/撤回、权限、版本 pin、scope/进程恢复                                | B06/B07     |
| dev/--once      | 明确开发模式的入口                                   | 内存/legacy 范围显式隔离，不能计作生产持久验收                                   | B01/F08     |

## 3. 当前事实与剩余工作

F01 已有生产持久 adapter 注入与恢复接点，F02—F04 有领取、fence、流/回执修复；新契约下仍需整合验证。不能沿用旧表把它们写成“完全未实现”。

候选保旧、工作流贯通及清理全路径尚未签收；真实状态见总账。重构应优先保留这些已正确逻辑，只改变必要依赖与耦合。

## 4. 每行关闭记录

文件/符号、主体及 pin 来源、领取事务、默认 Session adapter、实际本地服务、输入接纳/Session 持久接收/驱动处理的分别证明、receipt、输出/终态、取消/unknown、释放、恢复、有效用例和规格编号。

记录源码/产物身份及未验证边界，全面开发后统一执行。Memory 后端、路由字符串断言或旧循环单测不能替代上述整链证据。
