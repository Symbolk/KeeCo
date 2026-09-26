# Cordis Office XLSX：Chrome 协作现场验收（2026-09-24）

本记录来自已登录 Chrome、原协作 `01a0d004-7769-750e-8621-2efb67a7fedb` 中的实际操作。插件是协作运行时按需装载的 Cordis `keeco-office`，不是 Codex 插件、Agent 插件或 LibreOffice。组件测试只作补充，不替代下面的页面调用与真实 Document 回执。

## 创建、编辑和持久化

- 更新服务端后，协作页面实际调用 `collaboration.office/capabilities`（`01a0d053-d93c-7339-b661-792f0a046cff`），确认 XLSX 可创建/可编辑；随后 `create`（`01a0d054-baf2-74ac-ada6-25120e18fc2b`）创建《Cordis Office 表格现场验收 2026-09-24.xlsx》，真实 Document ID `office-4f9711447bdd4eec4e50f8133b28b0e968bcfc9c`。首次 `inspect`（`01a0d055-1d3f-74b9-b025-996be59cc49f`）返回 v1、工作表 `s1`/「数据」，A1 为标题。
- 从协作「成果」打开上述 XLSX，在 Chrome 网格直接填写 A2:D2「项目、数量、单价、小计」，A3:C3「演示文稿、2、50」，D3 写入 `=B3*C3`。每次编辑后页面回到「已保存」。关闭并从「成果」重开，成果为 v9，八格均保留；v9 digest 为 `690fddf48adbcc2dcc48d1d18f00640224acf19175e857372917320aace2682d`。
- 公式被持久化，但 D3 显示「待重算」；服务端回执为 `formula=B3*C3`、`calculation=deferred`、无计算值。当前不能声称已有公式计算能力，亦不能把 2×50 或后来的 3×50 当作服务端结果。

## 协作选区读写与版本边界

- 初次在页面选中 A2:D3，旧 UI 将其拆成八个单元格引用，导致八次 `inspect` 和八次逐项授权。八次调用均成功、只返回各自选中单元格，未泄露 A1；这证明权限投影有效，但体验不合格。
- 在 Chrome 只引用 B3/v9，先 `inspect`（`01a0d05d-66a3-704b-aaa5-d1a844b8362d`）核对 2，再经页面审查参数后执行 `transact`（`01a0d05d-d250-7778-92ce-a2ccf9d55e0d`）：唯一命令 `setTableCell(sheetId=s1, cell=B3, number=3)`。写入成功，Document 到 v10，digest `794171415090cbbab07c71885ca5a9201a353ea0051532c908e2e600e460e3de`；Chrome 网格立即显示 B3=3。
- 同一模型轮次沿用 v9 密封引用的写后 `inspect`（`01a0d05e-58c6-7004-aaab-1abd4475bb9f`）被 `review_scope_denied`。这是预期的版本绑定，不代表写入回滚。重新在 Chrome 选择 B3，引用卡显示 v10，再发起 `inspect`（`01a0d05f-bd78-76eb-b074-db863221d22c`）成功，回执只含 B3=3，与 v10 digest 一致。
- 根据实测，把多格选区改为单一 `range` 引用，单格仍用 `cell`。Chrome 热更新后重新选择 A2:D3，输入区只显示 **1 个引用**、v10；一次 `inspect`（`01a0d063-2386-76ad-9b41-3bd879145ff5`）成功返回八格，未返回 A1，D3 仍 `deferred`。协作页保留调用 ID、状态、Document 回执和 Cordis 插件装载/释放证据。

## 能力边界

- 这次打通了 XLSX 创建、窗口/选区 inspect、单元格和公式存储、网格自动保存、复开持久化、选区限定模型读写；没有证明完整 Excel 兼容。
- 初次验收时公式不重算；06:40 后增加受限的数字算式计算，06:48 后的编辑事务也会将支持的结果写入 XLSX 数值缓存（详见下节），但仍非完整 Excel 计算。样式和排序命令未装载，前端相应控件已禁用并提示原因；受保护、含复杂 OOXML 特性的工作簿只读或拒绝编辑。PDF 仍不可用。不能仅凭 `available=true` 宣称 Document + Office 已完整。

## 06:40 后续现场：简单公式与插件显式装载

- 服务端增加受限的只读数字算式求值后，在同一已登录 Chrome 协作、同一 XLSX v10 中刷新文档预览，D3 网格从「待重算」变为 `150`，`title` 仍为 `=B3*C3`；B3=`3`、C3=`50`。这次读取并未修改文档字节或版本。
- 第一次只引用 D3 并要求 `inspect`，模型**未调用插件**，却复述历史的 `deferred`。协作页面的「Office 回执核验」明确提示本轮没有对应插件回执。此轮不能计为成功。
- 检查本次协作插件面板：`KeeCo Office` 在可用目录中，但手动选择为 0。将其添加到当前协作（不是 Codex/Agent 插件），重新引用 `s1/D3` v10，重新要求真实 `inspect`。页面出现调用 `01a0d070-a019-774b-8657-2d3357a3f0af`；批准前展开确认操作为 `inspect`、参数仅含该 `documentId` 与 `sheetId=s1, cell=D3`，只批准这一次读操作。调用轨迹从 `intended`→`dispatched`→`succeeded`，尝试 1 次，耗时 0.5 秒。
- 新回执：v10，digest `794171415090cbbab07c71885ca5a9201a353ea0051532c908e2e600e460e3de`，`partial=true`，D3 `formula=B3*C3`、`value=150`、`rawValue=""`、`calculation=calculated`，`cordisScope.loaded=true/plugin=keeco-office/release=confirmed`。与旧回执的 `deferred` 差异来自新读取逻辑，而非文件版本变化。
- 协作智能体随后写了「已生成并保存」，这不准确：`rawValue` 为空、版本仍为 10，证明数值只在 `inspect` 时计算展示，尚未写进 XLSX 的 `<v>` 缓存。不能把这种读取期计算描述为已持久化重算。

## 06:48 后续现场：编辑后缓存落盘与授权参数复核

- 后端在数值/公式编辑事务后，对受支持的同表数字四则公式写入 `<v>` 缓存；不支持或无法安全计算的公式清空旧缓存，并保留 workbook 自动重算标记。浏览器中的原 v10 文档没有被静默修改。
- Chrome 直接把 B3 从 `3` 改为 `4`，D3 从 `150` 更新为 `200`，自动保存完成到 v11。关闭预览，从协作「成果」重新打开，v11 仍显示 B3=`4`、D3=`200`。
- 重新仅引用 `s1/D3` v11，第一次模型拟发起的 `inspect`（`01a0d077-1c98-7329-88d4-b6cd4b51cd93`）参数只有 `documentId`，未含显式 `target`；在页面批准前展开参数并保守拒绝，轨迹为 `failed`。事后复查 `xlsxReadTarget` 及现有回归，确认后端会把无显式目标的读取自动收窄到封存的 D3 选区。因此这次拒绝不能作为“差点越界读取”的证据。模型随后重试 `01a0d078-01fe-74d0-a6cd-ad49b546eb32`，参数明确为 `target:{sheetId:"s1",cell:"D3"}`，仅批准这次读取，轨迹 `succeeded`。
- v11 真实 Cordis Office `inspect` 回执：digest `523e867794bbcf06faf216f567ea7c7e0875a284c55843730ba39f400f96cd00`、`partial=true`、D3 `formula=B3*C3`、`value=200`、`rawValue=200`、`calculation=calculated`。此处才有证据称数值缓存随编辑事务持久化。
- 测试后在 Chrome 将 B3 恢复为 `3`，自动保存到 v12；刷新文档仍显示 B3=`3`、D3=`150`，状态「已保存」。v11 的 `200` 是测试中间版本，不是当前值。
- 针对性的 XLSX 24 例与 Office HTTP 集成共 35 例通过，TypeScript 构建和本轮修改文件 ESLint 通过。本次重新启动 `npm run check`，lint/typecheck 通过，但全量测试再次出现 AAAS residual 契约用例失败；见到该非 Office 失败后中止本次全量运行，不视为全量通过。上轮完整运行已记录 3,597 通过、1 失败、32 跳过。

## 本轮代码检查

- `npm run typecheck`、`npm run build`、Office 相关 Vitest 4 文件/42 用例、前端结构化编辑器 21 用例通过；`git diff --check` 通过。
- 已执行 `npm run check`：全量测试 3,597 通过、1 失败、32 跳过。失败项是 `tests/api-batch30-residual-contracts.test.ts` 的 AAAS `/api/self/v1/aaas/requests` 状态码断言（预期 503、实际 400），不属于本次 Office 链路；因此不能报告全量检查通过。
- `npm run format:check` 仍报告 `docs/migration/api-coverage.json`、`pnpm-lock.yaml`、`tests/reconcile-model-catalog.test.ts` 三处格式差异，均非本轮 Office 修改目标，未替用户改写。Office 本轮修改文件已单独 Prettier 检查并格式化。
