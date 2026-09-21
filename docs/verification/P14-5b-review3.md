# Office 12:28 终态后的独立复验

2026-09-19 12:51。ZCode 的 AX 与截图长时间停留生成状态，root 点击原任务
标题刷新后才显示 **12:28 已正常终态**；此前观察停滞不是仍执行的证据。
原范围继续由 ZCode 独占，不启动第二 Office writer。

root 包级 `tsc -b packages/office` 退出 0；15 文件定向测试 **130通过/4失败**，
日志 `/tmp/keeco-office-1228-root-types.log`、
`/tmp/keeco-office-1228-root-tests.log`，实际12:49运行，未跑PG。
12:36全仓lint中的Office13项仍没有全部修复证据，不能同时写“eslint0”与
“12项残留”。目标是完成原P14-5b及review2全部行为，不以部分进展结束。

## 四个失败的准确原因

1. create本身已通过ID/version/digest断言，第一测试失败的是随后
   `capabilities('{}')` 仍被送入需要非空documentId的transact。不要继续误查
   create的parsed.fields。capabilities应在真实授权后按无Document能力路径返回。
2. 重放冲突实际返回document_idempotency_conflict、测试期望idempotency_conflict。
   根据原工具错误合同明确映射领域错误，不能任意改期望掩盖错误语义。
3. 跨主体现在实际Office not_found，测试期望document_not_found。同样核对原
   工具合同与统一边界，保留不泄漏另一主体存在性的行为。
4. startgeneration重启fixture仍用旧构造器，缺compute和installationAuthorizer，
   直接在构造报invalid_request；修为真实当前依赖，再断言重启后的真实文档变化。

## 不能遗漏的原review2要求

- `office-invoker.ts` 仍是04:08旧版本：默认new InMemoryDocumentStore、未用
  attachments、旧5参数invoke、scope/grant as never。真实DocumentStore必填，
  对齐E01的PluginToolInvoker/InvocationContext，使用可信installation/主体。
- service deadline当前仅对借用signal.dispatchEvent('abort')，既不设置aborted
  也不构成取消所有权。必须自有controller组合caller/deadline，全计算、资产、
  锁等待、发布、提交同一总预算；不向借用signal手动伪发事件。取消后零迟到写入。
- 原review2的base CAS、原生JSON、提案部分批准/真实内容、资产当前授权、
  generation XML/压缩恢复/真实worker预算、export恢复等逐项独立反例仍需覆盖。
  不是当前4项绿了就认为全部16操作完成。重读review2和原task卡。
- tests/integration/office.test.ts必须用真实PG服务行为重写，由root执行；不能
  空测试/伪success。tools schema/digest、官方Cordis插件及资源owner close需完成。

你可以直接修改当前独占Office、原获准Document文件、office-invoker与命名测试，
不需要逐项批准。运行定向类型/lint/format/实际worker/内核回归，保留真实退出码；
不要用管道末尾grep/head的0假装编译通过。Node24，禁止PG/全仓check/根metadata/
其他writer文件/真实配置/提交。根保留runtime/index等文件，缺具体端口给清单。
请自主完成实现与修复后再最终交付，不能只给“需继续调试”的进度报告结束。
