# Office 修订提案（tracked-change proposals）

## Scope and distinction

目标：让 Agent 通过 `propose` 产生的候选文档携带 **OOXML 原生修订标记**（docx 的 `w:ins` / `w:del`），人类在 Word / OnlyOffice / WPS 等任何 Office 软件里打开导出件即可按标准修订审阅（接受/拒绝），而不必依赖 KeeCo 私有提案页。这是借鉴 OnlyOffice "AI 修改即修订"语义后的自有路径优化，不引入任何第三方编辑器代码。

边界：

- 本次只覆盖 **docx**。xlsx 不存在标准 OOXML tracked changes（共享工作簿修订是另一套语义，不纳入）；pptx 内核层不动。
- `propose`/`confirm`/`reject` 的平台协议不变：`confirm` 后的 committed revision 仍是**净化后**（接受全部修订）的整包，现有合并、版本推进、ReviewScope、事件投影语义全部保留。
- 修订标记是**导出件与人工审阅**的呈现层；KeeCo 内部的权威仍是 revision 快照链，不引入操作日志模型。
- 不修改 `packages/office-kernel`（pptx 共享层）；修订语义属于 docx format 层关注点。

## 现状依据（勘察 2026-09-24）

- proposal 是整包候选字节 + metadata（含 commands 重放），存储于 `document_proposals`；confirm 走 ZIP-part 三方合并、fallback 命令重放，最终整包替换推进版本（`packages/office/src/service.ts` L1043–1338）。
- docx 引擎的文本编辑最终全部落在 `paragraphTextPatches`（docx-format.ts L1910，diff → run 级 `applyBytePatches`），结构编辑落在 `applyStructure`/`insertAt`（L1133/L1111）。
- **全仓无任何修订标记代码**；且 `editableParagraph`（L57）要求段落子节点全是 `w:r`，遇 `w:ins`/`w:del` 直接拒绝编辑；`wordText`（L46）会把修订内容当普通文本。
- kernel 的 `parseXml`（带字节偏移 AST）+ `applyBytePatches` + `OoxmlPackage.replace` 已足够做修订标记手术，无需下沉改动。

## Target（分阶段）

### T1 修订标记生成（docx apply 的修订模式）

- `paragraphTextPatches` 增加修订模式分支（新函数 `paragraphTrackedChangePatches` 并行存在，原函数不动）：replacement 区间输出为
  - 插入：`<w:ins w:id w:author w:date>` 包裹新增 run；
  - 删除：`<w:del>` 包裹原 run，内部 `w:t` 改 `w:delText`；
  - 跨 run 的删除按 run 边界拆分，每段独立 `w:del`；`w:id` 单调分配，author/date 取自调用封存的 principal/时间，**模型不可伪造 author**。
- 结构命令起步只支持段落级：`insertParagraph` 产生带 `w:ins` 的段落；`deleteParagraph` 产生 `w:del` 包裹（含段落标记删除 `w:pPr/w:rPr` 惯例）。表格/样式命令明确拒绝修订模式（operationUnsupported），不做半成品。
- 修订模式由命令批次级参数开启（`office.commands.v1` 增可选字段），`propose` 路径默认开启；`transact` 直改路径保持现状（直接编辑不产生修订）。

### T2 含修订文档的兼容编辑与 inspect

- `editableParagraph` 容器白名单放宽：接受 `w:ins`/`w:del` 子树，编辑前先做"修订净化"（接受全部）再进既有 diff 路径，或拒绝（二选一，按最小改动实现，验收注明取舍）。
- `inspect` 的 blocks 增加 `hasRevisions` 标注（段落含 `w:ins`/`w:del`），供 review UI 与 ReviewScope 可见性判断。
- `wordText` 对修订文本的统计口径修正：`w:delText` 不计入正文字数（statistics 保持真实）。

### T3 confirm 净化语义

- proposal metadata 携带 `trackedChanges: true`；`confirm` 合并完成后追加一次确定性净化步骤（接受全部修订：移除 `w:ins` 包装保留内容、移除 `w:del` 子树），committed revision 为净化整包，版本推进语义不变。
- 部分确认（partial confirm）在修订模式下暂不支持：带修订的候选走全量接受；确需部分接受的场景留 continuation proposal 但语义为净化后文档的后续提案（在文档中显式声明该限制）。
- 导出（export）**保留**修订标记：导出件携带修订供 Office 软件审阅，与 committed revision 净化互不冲突。

### T4 验收

- 单元：`tests/office/office-docx-format.test.ts` 增加修订生成用例（标记结构、w:id 单调、author 封存、UTF-8/转义边界）；含修订文档二次编辑与 inspect 标注。
- 服务：`tests/office/office-service.test.ts` 增加 propose→候选含修订→confirm→committed 净化→export 保留修订的链路用例；digest/合并/冲突路径回归。
- 兼容：生成文件在真实 Word（或 OnlyOffice/WPS）打开呈修订视图、可接受/拒绝，附截图证据（走既有浏览器现场验收模式）。
- `npm run check` 与相关 PG 集成测试通过；`npm run frontend:check` 只读核对无基线变化。

## Non-goals

- xlsx / pptx 修订标记；多人实时打字协同；格式转换（PDF 引擎另行规划）；命令日志/操作回放模型。

## Verification sequence

1. docx 修订标记生成与字节补丁正确性（单测）。
2. 含修订文档的 inspect/二次编辑兼容（单测）。
3. propose→confirm→净化→export 链路（服务单测 + PG 集成）。
4. 真实 Office 软件打开导出件的修订视图现场证据。
5. `npm run check`、聚焦测试、`npm run frontend:check`。

No ADR is created: the repository explicitly forbids ADRs.
