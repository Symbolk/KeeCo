# PPT 执行失败根因核对

## 用户要求与范围

用户原话：“接下来就是要看看，频繁执行失败的原因？”

截图：`/Users/zhpeng/.codex/attachments/4139a83f-053f-48ee-8554-bf931d47dce7/codex-clipboard-eef56aff-a779-42e2-b0d9-575f46b5221d.png`。

本次只读核对截图对应真实会话及代码，不修改业务数据、审批、模型配置或生产逻辑，不重新执行用户任务，不使用模拟模型。验收标准是将截图中每种失败对应到实际调用参数、回执及触发代码，并区分主要缺陷与连锁错误。

## 真实记录

- 本地 SQLite 以 `readOnly:true` 打开；会话“打招呼”：`01a18c2b-9ea8-77fc-944b-a6fd7e971d73`。
- 目标运行：`01a18c2c-e7e5-702d-b0ee-7fef36d39541`。
- 北京时间 2026-10-30 17:38:35 至 18:07:19，约 28 分 43 秒。
- GLM-5.2 共 17 次模型调用，记录均 succeeded；16 次工具调用，5 次 failed。
- 8 条审批记录合计等待约 23 分 49 秒，其中首次创建等待 10 分钟超时、第二次创建等待约 7 分 48 秒、首次底层编辑等待约 5 分 1 秒。等待时间与工具执行时间不能混为模型耗时。

## 失败链

1. `office.create`：17:39:13 请求审批，17:49:13 到期并取消。审批权威记录 `status=cancelled`，`decided_by=expired`；不是模型服务失败，也不是明确的用户拒绝。通用错误将过期概括成 cancelled，缺少明确原因。
2. `agent.result`：请求 `call_mpeuoivx38qbkqirym6dawj7` 的 result；该 ID 是上一轮 `01a18c2c-3386-7030-97e5-b0f11899768b` 的 `session.question`。当前实现只在当前 run 读取工具证据，返回 `tool_result_not_found`。这是跨续行读取旧问题结果的不匹配，不能解释成文档生成丢失，也不能通过任意跨 run 放宽授权解决。
3. `office.startgeneration`：17:57:36 接受缺少 `outline.designMode`、但含 `pages[].layout` 的 10 页大纲。`validateOutline()` 只有显式 preserveTemplate 才校验模板来源；`newGenerationState()` 又把缺省模式存成 preserveTemplate。校验与默认值不一致，使启动成功的状态无法接受后续新布局。
4. 第一次 `office.generatepage` 带 `layout=cover`，因模板模式被内核拒绝。第二次模型补了 `plan.designMode=newTheme` 和 theme，但 `service.ts:1826` 用已存的 preserveTemplate 覆盖了该输入，再次返回同一错误。错误提示要求补参数，却没有指出参数必须修改在哪个权威层。
5. `office.updateoutline`：17:58:41 明确传入 `outline.designMode=newTheme` 和 theme，接口 succeeded；回执中的 generation.designMode 却仍为 preserveTemplate、completedPages=0。实现只更新 pages 和 completedPages，静默忽略模式、主题等已接收字段。模型已经按错误提示尝试修复，但修复入口没有实际生效。
6. 再次 `office.startgeneration` 指定 newTheme，因已有 generation 状态返回 `generation already started`。防止重复创建状态本身合理，但在更新入口无法修复模式时形成死路。

## 后续结果与优先级

模型最终改用 `session.office.transact` 的 `setTextBody` 和 9 条 `insertSlide`，运行终态 succeeded；这不能算逐页生成链路恢复正常。此次高频错误的主要根因是 Office 接口参数、状态和恢复语义不一致，并有审批超时及跨续行回读错误，不是 17 次模型请求频繁失败。

建议先修：启动时有效模式与校验一致；在尚未生成页面时提供受约束、真实生效的模式/主题纠正路径，禁止静默忽略；冲突提示明确既有 generation 状态及可用下一步。保持上传模板保护与授权，不把所有缺省值直接改成 newTheme，也不以无限重试或放宽权限掩盖问题。再处理审批过期的准确反馈，以及问题续行应读取的问题答案/证据契约。

现有 Office 测试覆盖从一开始正确指定 newTheme 的成功路径与已完成页不可改写，但本次真实失败链需要新增专门回归与隔离真实模型验证。本次为根因调查，尚未实施上述修复。

## 修复任务（用户继续授权）

用户原话：“直接修复这些问题，先把生成模式的校验、保存和纠正路径打通，再处理审批超时提示和跨轮结果读取，补上回归测试，用真实模型验证完整的 PPT 生成流程。”

验收：默认模式与校验一致；未生成页面时可以显式纠正模式和主题并持久化，已生成页/上传模板不被静默改写；重启可恢复；审批超时与拒绝/取消明确区分；跨轮读取只沿后端确认的同会话续行关系并重新校验授权，不允许任意 run 读取；真实模型通过现有授权与计量链路完成大纲、逐页生成、检查、导出 PPTX，核对页数/内容和附件归属，使用独立 SQLite/附件/cookie，结束清理。

不做范围：不改日常数据与模型配置、不扩大资源权限、不跳过审批、不用底层插页冒充逐页生成验收、不提交或发布。保留其他智能体未提交改动。

进度：开始实施；待完成生成状态、审批反馈、续行读取、回归与真实模型验收。

### 实施进展

- 已修复默认 preserveTemplate 与启动校验不一致、主题/版式取值校验、未生成页面时模式/主题/replaceExisting 的真实保存与恢复、generatepage 冲突参数的纠正提示。
- 更新未完成页时保留已完成页的状态、slideId 和 version，禁止删除或改写已完成页、禁止生成后切换设计。
- 回归发现额外根因：PptxEngine.compose 未传递现有幻灯片 ID，导致 replaceExisting 不生效且模板来源无法正确消费。已修复共享计算入口，测试实际两页输出及导出。
- 审批过期已贯穿 Bridge、工具错误码和持久化重读；不再与用户拒绝/主动取消混为一谈，过期操作不执行，提示重新申请。
- agent.result 增加只在服务端封存会话历史中查找原始调用的回读；继续使用 Session 权限、阅读下界、原始回执及领域授权复查，index/failure/完成凭据仍限定本轮。
- 第一轮隔离真实模型 `.local/office-generation-real-1/report.json`：跨轮 agent.result 已成功，但随后模型输入保护仍按当前 run 查来源，报 core_memory_input_copy_unavailable；未计为验收通过，临时数据已清理。已修复输入保护和历史复制校验，复用同一原始来源及分页结果重建逻辑，没有跳过保护。
- 第二轮隔离真实模型进行中；126 项定向边界测试通过。完整验收和最终检查尚未完成。

### 最终验收

- 12 个相关测试文件、227 项全部通过，无跳过：Office 服务及原生参数契约、模板内核、审批 Bridge/实际工具流水线、SQLite 和 PostgreSQL 持久化、跨轮原始回执、下一次模型输入保护、历史复制与权限拒绝。PostgreSQL 使用测试数据库内独立临时 schema 并清理；没有模型替代物参与行为验收。
- `npm run build:server`、本次修改文件的 ESLint、Prettier 与 `git diff --check` 通过。`npm run check` 在全仓 lint 停止（218 errors、5 warnings）；独立 tools typecheck 仍有连接、发布等其他工作区文件的错误，本次文件无诊断。不能声明全仓检查通过。
- 第二轮真实模型报告：`.local/office-generation-real-2/report.json`，DeepSeek-V4-Flash，15 次模型调用，每次 1 条计量回执；`passed=true/cleaned=true/realModel=true/isolated=true`、`pageErrors=[]`。
- 实际完成：上一轮 session.question 原始回执回读、模板模式启动、updateoutline 改为 newTheme/tech、4 次 generatepage、inspect、export、用户完成确认。未走 compose/transact 绕路。导出 `release-review.pptx` 为 26,987 字节、恰好 4 页；下载 HTTP 200、匿名 HTTP 401。
- 独立打开导出 ZIP 再核验：generation.designMode=newTheme、theme=tech、replaceExisting=true、completedPages=4、status=completed；所有页保留 slideId 和 completed 状态，见 `pptx-verification.json`。这项断言也已加入后续 --generation 入口。
- 用实际 Office 内核渲染导出文稿四页，逐页覆盖无 missing 项；浏览器截图 `pptx-pages.png` 已人工视觉核对，标题和正文完整可读，无裁切或重复初始封面。
- 本轮仍有一次 agent.capabilities 请求未开放的工具而失败，真实模型随后恢复；已保留在 failed-tool-calls.json。模式纠正、跨轮读取和四次逐页生成全部成功，不宣称所有模型永不选错工具。
- 审批超时由实际审批持久化及工具流水线回归验证；本次真实模型 PPT 流程使用正常批准，没有人为等待 10 分钟或把它说成真实超时验收。GLM-5.2 的原始失败链已取证，但本轮完整生成验证使用上述 DeepSeek；未验收原始 10 页任务、在线 Web、原生安装包或 Microsoft PowerPoint 排版。
- 隔离运行已关闭并清理临时数据库/附件/cookie 环境；只保留合成验收产物和报告。日常数据库及模型配置未修改，未提交或发布。
