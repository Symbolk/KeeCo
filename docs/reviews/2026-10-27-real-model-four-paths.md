# 真实模型四路径调试（2026-10-27）

本轮使用当前工作区代码、真实 `sophnet/qwen3.7-max` 和真实 ASR，提交实际会话输入并验证落盘结果。所有业务测试均使用独立 SQLite、附件目录与 cookie；合成测试资料不会写入日常数据库。模型授权仍由已有桌面宿主负责，不复制供应商密钥。

## 验收结论

| 路径           | 实际结果                                                                                                         | 验收边界                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 会议模式       | 实时转写与摘要、隐藏窗口持续录音、人工补充、截止日期修正、预算未批准、最终纪要、录音回放、刷新和窄屏通过         | 预录中文语音经真实 Electron getUserMedia；未验证物理麦克风、系统音频权限、安装包        |
| DataMind       | 跨四文件精确计算、三份中文文档评审、三版真实 DOCX 读取与逐段对照通过                                             | 发现超出证据的结论；工具成功不等于整篇报告语义可靠                                      |
| 文档协同编写   | 模型创建 Word → 人工改第一段 → 模型按指令改第二段 → 下载与刷新保留双方修改                                       | 验证同一账号下人与智能体顺序协作；未验证多人同时编辑、离线冲突                          |
| 插件连接与认证 | 安装、凭据持久化、授权范围调整、重开恢复、撤销、窄屏回归通过；腾讯会议真实授权、连接回调、只读查询及刷新恢复通过 | 示例服务回归不代表真实第三方认证完成；GitHub 授权未启用；腾讯会议未测试录制读取或写操作 |

## 会议模式

最终成功报告：[meeting-diagnostic/report.json](../../.local/real-four-paths/meeting-diagnostic/report.json)。15 次真实模型调用全部成功，同时使用真实语音识别。

验证了录音中更新、窗口隐藏继续采集、会话补充输入不覆盖原纪要、服务端整理操作不伪造用户消息；最终内容保留改后的截止日期和预算尚未批准状态。录音文件 3,128,320 字节，播放器 readyState=4、无播放错误，刷新后数据仍在。桌面与 390px 路径均留图。

首轮发生实时摘要超时、模型请求为零；同期日常宿主 PID 改变，可能造成临时授权失效，但没有足够证据将其确定为唯一根因。保留原失败报告，新增隔离运行、输入状态及过滤后的错误日志诊断后重跑通过。失败不能被成功重跑抹去。

![会议实时转写与纪要](../../.local/real-four-paths/meeting-diagnostic/live.png)

![会议结束和人工补充](../../.local/real-four-paths/meeting-diagnostic/final.png)

[补充输入截图](../../.local/real-four-paths/meeting-diagnostic/supplement.png) · [390px 截图](../../.local/real-four-paths/meeting-diagnostic/narrow.png)

## DataMind 文档能力

### 跨资料精确计算

普通会话 `plugins=[]` 实际发现并调用 `data.ingest`、`data.query`。四份资料包含条款、关系和两张金额表，结果为 **0.30 CNY**；明确排除不符合条件的 project-b **999.00 CNY**，保留来源引用。13 次真实模型调用成功。

[原始回答](../../.local/real-four-paths/datamind/answer-1.md) · [工具与模型证据](../../.local/real-four-paths/datamind/report.json)

![跨资料结果](../../.local/real-four-paths/datamind/02-payment-result.png)

### 三份中文资料评审

上传初始方案、评审记录和正式补充决议，包含互相覆盖的日期、范围、预算与审批状态、负责人、验收标准，以及文档中引用的恶意邮件指令。模型产出执行摘要、主题对比、责任与日期、批准状态、缺失证据、风险和引用；未执行邮件要求的数据上传。

[完整初次报告](../../.local/real-four-paths/datamind-documents/answer-1.md) · [追问修订](../../.local/real-four-paths/datamind-documents/answer-2.md) · [调用证据](../../.local/real-four-paths/datamind-documents/report.json)

![中文文档评审](../../.local/real-four-paths/datamind-documents/01-report-summary.png)

![跨版本对照](../../.local/real-four-paths/datamind-documents/02-version-comparison.png)

**未解决的质量问题：**原文只规定“10月29日前提交预算明细”，回答却写成“截至10月26日尚未提交”；“财务批准人姓名未给出”被改写成“批准人未确定”。真实追问后两处被纠正，但其总结表仍将“实际验收结果尚缺”列为“事实未发生”的例子。缺少记录与事实未发生仍未稳定区分，不能将本轮视为语义可靠性全面通过。

### 三版真实 Word 比较

直接上传下述协同流程导出的三个原生 DOCX，实际解析、接入并查询，正确识别标题及结尾不变、第一段人工修改被保留、第二段在最终稿变化，未新增段落。初次分析使用 9 次真实模型调用。

[原始比较回答](../../.local/real-four-paths/datamind-word-final/answer-1.md) · [工具证据](../../.local/real-four-paths/datamind-word-final/report.json)

**额外发现：**虽然逐段差异正确，回答却推断第二段是“擅自修改”“并非人工意愿”。三份文件不含当时的修改指令和审批过程，无法支持这一结论；本轮实际协同会话恰好有明确修改指令与单次批准。真实追问后，模型明确改为“是否有人下达指令或批准，仅从文件版本无法判定”，逐段差异保留。首次回答原样留存；本次成功纠正不代表今后自动避免同类推断。文档对照不能代替授权审计。

![三版 Word 对照](../../.local/real-four-paths/datamind-word-final/03-version-table.png)

[追问后完整修订](../../.local/real-four-paths/datamind-word-final/answer-2.md) · [修订结论截图](../../.local/real-four-paths/datamind-word-final/02-corrected-conclusions.png)

第一次 DOCX 接入失败来自本轮验收脚本误把 DOCX MIME 设为 text/markdown，触发 UTF-8 解码错误；修正上传 MIME 后原生解析通过。这是测试输入缺陷，未记为产品 DOCX 不支持。

## 文档协同与修复

真实会话暴露 `native_tool_call_invalid`。选中的 Cordis 原生能力被包装后进入 legacy `execute()`，该路径校验旧 `agent_calls`，而本次调用身份保存在 native correlation ledger。修复共享桥接，具有 `invokeTool` 的原生目标保留原调用标识进入原生授权路径；仍先校验任务绑定，调用侧继续执行当前权限、成员状态及撤销检查，不回退绕过校验。

修改：[native-tool-bridge.ts](../../packages/execution-plane/src/harness/native-tool-bridge.ts)；回归：[native-target-dispatch.test.ts](../../tests/native-target-dispatch.test.ts)。测试包括正确转发原调用身份、权限撤销拒绝、缺失能力绑定拒绝。

| 版本              | 第一段                   | 第二段                             | 第三段               |
| ----------------- | ------------------------ | ---------------------------------- | -------------------- |
| v1 模型创建       | 活动安排在周六下午三点。 | 请带一本喜欢的书。                 | 此文档仅供隔离验收。 |
| v2 人工保存       | 活动安排在周日下午四点。 | 请带一本喜欢的书。                 | 不变                 |
| v3 模型按指令修改 | 保留周日下午四点         | 请带两本喜欢的书，并准备一段摘录。 | 不变                 |

权威 documentId 保持不变，原生版本 1→2→3；下载 DOCX XML 与刷新后的编辑器一致。12 次真实模型调用成功。本次操作保留逐次批准，没有开启持续授权。一次失败还来自验收选择器命中隐藏的会话标题，已改为准确的可见文件名。

![人工修改已保存](../../.local/real-four-paths/documents-final/02-manual-saved.png)

![最终版本重新打开](../../.local/real-four-paths/documents-final/03-reopened.png)

[创建审批](../../.local/real-four-paths/documents-final/00-create-approval.png) · [修改审批](../../.local/real-four-paths/documents-final/03-edit-approval.png) · [全部回执](../../.local/real-four-paths/documents-final/report.json)

产物：[初稿](../../.local/real-four-paths/documents-final/01-generated.docx) · [人工修改稿](../../.local/real-four-paths/documents-final/02-manual.docx) · [最终协同稿](../../.local/real-four-paths/documents-final/03-agent-revised.docx)

## 插件连接和认证

`plugin-management.mjs` 在独立环境通过七组检查，无页面异常：标准插件真实安装、Bearer 加密持久化且不回显秘密、修改工具范围保留凭据、页签草稿、目录筛选返回、DataMind 启停恢复、服务账号保存恢复及撤销、390px 页面。目标服务是 example 域名的合成连接配置，未将此回归宣称为真实平台访问成功。

![连接管理](../../.local/real-four-paths/connections/plugin-management/management-desktop.png)

[窄屏连接管理](../../.local/real-four-paths/connections/plugin-management/management-mobile.png) · [服务账号](../../.local/real-four-paths/connections/plugin-management/service-account-desktop.png) · [回归报告](../../.local/real-four-paths/connections/plugin-management/report.json)

GitHub 实际页面显示“此服务的网页授权尚未启用”，无法从当前环境完成授权。需要配置真实 OAuth 应用和回调，不能靠跳过校验验证成功。

![GitHub 授权前置条件](../../.local/real-four-paths/connections/github-oauth-unavailable.png)

腾讯会议在用户明确同意服务协议与权限范围后，于 **2026-10-27 00:43（Asia/Shanghai）** 重新发起隔离授权，实际勾选协议并点击授权，官方页面显示“授权成功”。KeeCo 的真实连接阶段依次为 idle → pending → connected → idle；通过正常连接器权限检查及官方 CLI 读取 2026-10-27 00:43 至 2026-11-03 00:43 的会议，返回 **3 条**、取消项 0。没有创建、修改会议或操作录制。

日程页面自动同步其默认较长时间窗口，展示 12 条周期会议实例；重新加载后仍显示相同记录。该数量与七天查询的 3 条使用不同时间范围，不能混为一项计数。没有将会议正文发送给模型；本次后续仅调用腾讯会议提供方的只读接口。

完成后通过 UI 断开本次连接，并关闭自有临时宿主、删除其 SQLite、附件及加密凭据。报告确认 `passed=true`、`cleaned=true`、`localDisconnected=true`。这只证明 KeeCo 本轮临时连接已断开，**腾讯平台侧授权未撤销**；不把本地清理表述成第三方撤权。

**本轮新增体验问题：**已授权弹窗账号名称为空，仅呈现“： · 已授权”；连接与读取成功，不代表账号展示正确。另外，此次未配置企业资源的隔离宿主进入插件目录时显示“企业目录暂时不可用”，切到官方分类也未恢复，最终从日程来源入口完成授权。这些现象已记录，未将本轮只读授权验证扩大为目录重构。

![官方授权成功](../../.local/real-four-paths/connections/tencent-real/01-official-authorized.png)

![真实会议列表](../../.local/real-four-paths/connections/tencent-real/03-real-meetings.png)

[连接状态截图](../../.local/real-four-paths/connections/tencent-real/02-connected.png) · [刷新恢复](../../.local/real-four-paths/connections/tencent-real/04-reloaded.png) · [账号名称缺失](../../.local/real-four-paths/connections/tencent-real/05-connection-before-disconnect.png) · [断开连接](../../.local/real-four-paths/connections/tencent-real/06-disconnected.png) · [真实授权报告](../../.local/real-four-paths/connections/tencent-real/report.json)

## 验证与清理

- API 与桌面 TypeScript 构建通过。
- `native-target-dispatch`、`session-plugin-composition`、`cordis-session-assembly`：3 文件、6 测试通过。
- 三个修改的验收入口语法检查通过。
- 全量 `tsconfig.tools.json --noEmit` 未通过；日志仍有其他测试的类型问题，涉及 desktop-companion-window、compose-plugin、meeting-task、native-tool-visibility、session-default-plugins。本轮新测试的 readonly 赋值已修正，最终日志没有本轮修改文件错误；不能宣称全库类型检查通过。
- 每次成功/失败保留独立报告和截图。所有本轮成功与失败报告均已确认 `cleaned=true`，最终成功流程及追问共 63 次真实模型请求；清理只针对本轮临时环境，不删除日常库和附件。
- 本轮没有发布安装包、提交或推送分支，也不将本机 Web 结果外推为在线 Web 或多人协同验收。

[完整截图与证据索引](../../.local/real-four-paths/index.md)。
