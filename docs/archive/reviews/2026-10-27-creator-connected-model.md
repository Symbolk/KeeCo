# 本机会话模型用于技能测试

用户报告：本机桌面／localhost:8080 的会话已使用 DeepSeek-Flash-1017，但技能创建目录返回空模型列表，测试报 `Model not found`。

## 原因与修改

普通对话的受信宿主已经支持 `connected/…` 资源引用。创建器却仅查询本机模型目录，并把会话选中的连接引用交给本机模型发布修订解析器；该引用不是本机模型实体，解析必然失败。

- 技能测试复用当前会话所选模型；未显式选择时保留现有默认策略，不因连接失效静默换模型。
- 已连接模型通过既有连接所有者、设备授权和模型客户端执行，不复制企业模型行、密钥或业务数据。
- 候选测试固定连接资源语义及容量摘要，执行前重新检查。重连、撤销、资源或容量变化不沿用旧绑定。
- 辅助调用保留原任务来源，复用任务预算与实际用量结算；显式测试预算及调用前校验仍然有效。
- 技能与业务技能目录展示可测试的连接模型。原生 Agent 的模型发布依赖仍使用已有发布修订契约，不将连接推理能力冒充可部署依赖。
- 目录接口说明无参数调用应传 `{}`，仍严格拒绝多余的 `input`。未取消能力授权或发布确认。

## 验证

新增 `tests/creator-connected-model.test.ts` 使用独立 SQLite、附件目录、cookie 和模拟设备连接。覆盖本机模型目录为空、发现已连接模型、保存私有草稿、关闭并重启宿主后测试原草稿、模型容量变化、其他账号访问及撤销。结束清理自有临时数据。

`tests/local-connected-models.test.ts` 新增验证辅助技能调用使用原任务预算，额度耗尽时不发出第三次推理请求；缺失／不匹配来源、模型指纹变化及调用前篡改预算均拒绝；目录列举只进行一次远端目录读取。

API TypeScript 构建、相关 ESLint、修改文件格式及 diff 空白检查通过。最终定向回归 7 个文件、101 项全部通过：`creator-connected-model`、`local-connected-models`、`creator-candidate-tests`、`conversational-creators`、`creator-worker-binding`、`creator-skill-domain`、`creator-automatic-optimization`。

扩大回归时，`local-creator-harness.test.ts` 的技能分支在最终重启遇到 `input_reconciliation_required`（未完成输入恢复检查）；该轮其余 101 项通过。该结果不算全仓回归通过，未改动工作区既有运行恢复修改。

架构边界检查仍报告 5 项：Cordis loader 与 external-agents 的环境变量读取、memory 客户端到后端的依赖链，以及一条失配的历史豁免。这些不在本次修改文件内，未扩大修复或新增豁免。

## 真实模型与边界

通过现有受信宿主读取已配置连接，日常身份库只读；只向真实模型发送临时复述样例。没有向日常库写测试实体，也没有修改或发布用户原技能。

- `sophnet/DeepSeek-Flash-1017` 确实存在于已连接目录。但目录未提供上下文容量，现有真实验收工具报 `acceptance_model_context_unknown`，未发起该模型推理，也未替用户改配置。
- `sophnet/qwen3.7-max` 首轮评测调用遇到 502。再次验证时样例执行与评测两次请求均成功，用量分别为 1816、972 tokens；技能样例最终判定不通过。模型通道可调用不等于技能质量通过。
- `.local/creator-connected-model/report.json` 保存真实调用状态与用量；`passed=false`、`cleaned=true` 如实保留，不能把这份业务样例验收称为通过。
- 真实调用的目录／会话编排使用隔离夹具，候选执行与评测由真实模型完成。没有操作用户截图中的原会话。

本机 4310 进程工作目录为当前 KeeCo 工作区，8080 `/health/ready` 返回 `ready=true`、`database=sqlite`，页面包含 Vite 开发入口。没有切换检出目录、改写本地配置或部署线上服务器。
