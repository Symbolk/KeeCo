# UI4D 文档内置应用

任务：接通原 Office、Document、Session 文档与模板权威，从 App Store 打开共享文件工作区。用户原始完整目标仍为“App Store → 全部内置应用 → 飞书”，本块只实现文档，不表示整体完成。

依据与原话保存在 `.superpowers/sdd/2026-10-31-app-store-implementation/task-ui-4d-brief.md`；既有截图与设计标准沿用 `docs/reviews/assets/2026-10-31-app-store-design/`、设计令牌及当前索引。所有旧数据、ID、版本、权限、CAS、回执与停止意图保留。无 `/office` 新工作区，无新导航/授权账本，所有预览进程及用户数据不操作。

验收：全部27操作及真实消费者覆盖；七组权限与原人类确认/owner/企业/review scopes相交；真实原生派发、声明与提交围栏；撤销/停止/等待取消在最终持久提交前有效；模板/品牌/defaults原位原子提交及幂等；可信手机宿主拒绝内容写入；原共享页签、未保存保护、失败恢复与已知类型/lint问题。实体仅后端分配 UUIDv7。模型行为仅真实模型，确定性测试不宣称模型验收。

工程裁定：root 已批准 documents.read/create/edit/review/export/templates/defaults 初始映射；读依赖按实际内容与资产，修改/回执不绕过读取。模板原仓储须补原子提交和回执；confirmtemplate 禁止模型自确认。描述不可原地改旧版本，覆盖定稿后才发布前向版本。

状态：2026-11-01 本机实现冻结，提交独立审查；独立审查尚未开始。完整消费者与检查清单见 `.superpowers/sdd/2026-10-31-app-store-implementation/task-ui-4d-report.md`，精确 argv/exit/log SHA 见同目录 `task-ui-4d-checks.jsonl`。

当前事实：七权限与真实 Office/Document/native/Session 原证明接通；前向描述 2026.11.01.1；共享 /files?type=document、真实筛选与新建恢复；模板原仓储原子事务/receipt/CAS、冷 defaults、品牌与用途确认；本机 GenUI、files 文本预览/复制/新建、普通结构化附件 parser 和 peer 材料/continuation 真实消费者已纳入。旧版本及原存储权威保留。手机宿主拒绝内容写入。此前 session-change Web-only 说明已纠正，本机 GenUI 在本轮范围。

最新定向证据：Office 6 files/164 tests（含3项真实隔离 PG）、消费者11 files/59 tests、本机及原生2 files/4 tests、files native晚到撤销2 tests、UI5 files/28 tests通过。server/client构建、client/tools类型、scoped lint、tokens/boundaries均有 exit0；最后源码冻结后仍须按变更增量复核。未跑全后端套件/npm run check，依brief由root串行承担。

Root隔离HTTP attempt3七组通过，含原Office创建/重放/拒绝/defaults、files正文/复制/新建权限交集、普通附件两alias parser/text/retry拒绝与恢复。证据 `assets/2026-11-01-app-store-documents/http-attempt-3.json` SHA7554535129ae9ce9c99346b10e3d4a3f4d697024470a852a09dcbdec9c82a882，49647隔离进程和数据已清理。用户预览49650/49651/49652保留，49652是早前实施产物，未更新成末尾消费者版本。

末尾真实消费者回归已关闭：两个peer旧fixture按真实defaultAllowed保留原声明/授权；initial仅原ledger+sealed user纯文本接受证据兼容（19项）；原tool-context精确认证证明（7项）；委派adapter关闭隐式unbound工具扩张；同Run重复入场仅accepted/completed返回原receipt，其他状态原取消收敛（真实SQLite16项）；源端session.delegation.respond通过原人端HTTP精确审批。最终两个原peer完整协议/恢复/材料/审批/停止套件和store-agnostic twin共3files11项通过，非真实模型/PG证据。最终server build、tools type、增量lint、全部owned格式均exit0。详细时点与SHA见实施报告；较早Office/UI/HTTP未因末尾无关改动重复执行。

外部未验收：浏览器Work-disabled；真实模型网关、iOS/Android真机、Web/cloud独有authority仍属于整体目标后续验收。确定性模型适配器仅证明权限/协议/持久化，不是真实模型行为证据。UI4D未独立审查通过，整体App Store目标未完成。

冻结清单：`.superpowers/sdd/2026-10-31-app-store-implementation/task-ui-4d-owned-inventory.json`；精确argv/exit/logSHA索引仍为task-ui-4d-checks.jsonl。本任务代码门待独立审查，外部验收与完整目标均未关闭。

## 独立审查1后的修复轮1（进行中）

原冻结审查结论为 C0/I3/M1，规格未通过，不能沿用上文“末尾消费者已关闭”为本轮完成证据。I1 Peer读取后prepare/chunk未持有文档guard；I2 Session导出available/receipt发布及恢复未受完整guard覆盖；I3已解析附件后续模型输入未重验documents.read。逐字要求与复现见task-ui-4d-fix-1-brief.md、task-ui-4d-review-1.md。原96路径基线由root review1 frozen snapshots保留；本轮每次编辑前快照ui4d-fix-1-before，检查索引task-ui-4d-fix-1-checks.jsonl。

已复现实际SQLite transfer/artifact生命周期3项RED；I1整次document remote action scope后chunk两项GREEN。I2 scope+原retire策略后拒绝available且reconcile不晋升；同key显式retry另RED，已按root裁定增加原ArtifactService terminal-retired同ID/key重试、原容量检查，未知writer不接管，自动recovery不重试。原Session/成员/manifest/source固定版本SQL guard正在补实际提交与receipt测试。I3真实DOCX parser fixture首轮失败是ZIP XML字节构造错误，不能记作权限RED；已修正fixture重新运行。普通text/native媒体边界保留。尚未冻结，三个问题未关闭。

root已保存HTTP attempt4七组通过但不覆盖本轮异步窗口；标准npm run lint因scratch旧快照和原browser脚本9errors/5warnings失败，非本轮全局lint通过。M1 Fastify废弃告警独立留账，当前不扩大修复。全部预览仍保持，root负责外部HTTP/浏览器/模型生命周期。

Fix1 进一步检查点：I1 source后/verified SQL/chunk返回围栏、I2实际Session/成员/两文档available与receipt SQL及恢复、I3实际DOCX初始/后续/prompt-only原生缓存权限均已实施。prompt-only真实RED后新增原private Run provenance持久接缝，原prompt和业务幂等摘要不变；历史缺结构化解析证明明确拒绝，原native/plain边界保留。material-tests 28项、lifecycle-complete13项、expanded-guards30项为重叠检查点，不相加。final build/scoped lint/tools类型exit0。15文件final-focused正在执行，原peer-sync/continuation/complete出现失败，尚未归因/冻结；详见task-ui-4d-fix-1-report.md与本轮独立检查索引。M1及外部验收继续保留。

Fix1现已冻结交root限定复审，未自称I1–I3关闭。原lifecycle及真实SQLite重开、PG退休同key重试、DOCX原生初始/后续/prompt-only与legacy/Graph/空材料边界有证据；最后增量类型/lint/build/format均exit0。原peer-native/sync/完整委派通过；默认continuation经原HTTP人类确认、本机owner修复后，仍在原seal capabilities.max256失败，未到目标材料消费；保留原测试RED，按root裁定单独容量任务排在下一内置应用前，不能用本轮复审关闭。最终分项真实计数与SHA见task-ui-4d-fix-1-report.md，混合日志不声称全部通过。Root HTTP attempt5七组通过仅对应前一个稳定build，不覆盖末尾空材料/continuation-owner增量及浏览器/模型。

Fix2进行中：独立fix1复审已确认I1/I2/I3原授权缺口ADDRESSED，新增N1 Important：原collectable GC持旧failed快照，可覆盖同ID/key显式重试后的available并删除新字节。仅修原GC record→blob协调/实时重读和直接artifact回归；不处理默认continuation容量、其他builtin或全局lint。基线为fix1-review frozen afters；fix1证据不改，fix2单独report/inventory/checks。全部预览及日常数据保持。

Fix2冻结交限定复审：N1实际原put提交丢响应→GC/同ID重试交错先RED（2失败/1通过），原collectable GC现以同record→blob锁序和实时行状态清理。最终真实SQLite/PG、原reference及导出生命周期6files/21PASS；build/tools类型/四文件scoped lint/format均exit0。原ID/key/digest/retire及共享字节保留，原unknown/deleted/容量/guard不变。完整证据task-ui-4d-fix-2-report.md与独立fix2清单/日志；非独立审查批准。默认continuation容量、M1/全局lint和外部验收仍未关闭，fix1证据及全部预览保持。
