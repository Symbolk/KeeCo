# WorkBuddy Office AI：取消、撤销、失败重试与并发实测

日期：2026-10-14。版本：WorkBuddy 5.8.2。接续[上一轮深入调研](2026-10-14-workbuddy-office-deep-research.md)。本轮使用真实应用、真实模型与虚构Office文件；Kimi进行界面操作，读取本地文件包核验结果，另读取安装包内的核心技能并通过其官方edsdk封装查询工具schema和编辑记录。

新增8张截图及结构化结果。完成前置取消、部分保存后取消、缺失文件导致部分失败及定向重试、两类人工/AI交错编辑、原生撤销与失效撤销路径。未验证所有取消竞态和网络故障，不宣称完整可靠性认证。KeeCo本轮只更新设计/台账，未改业务代码、未运行共享库验收。

## 1. 核心结论

- **取消不等于回滚**：任务取消前已保存的PPT保留；未执行的Excel不变。界面“用户已取消”没有充分表达部分成果。
- **同实例原生撤销可工作**：Excel恢复了人工值245，最近记录新增`sheet_revert_revision`的version 5；真实XLSX的值和公式缓存回到对应状态。
- **记录/实例生命周期是恢复弱点**：PPT的历史撤销未成功，模型先以直接改回补偿；独立调用原生撤销又得到底层presentation未打开错误。不能将补偿结果冒充历史撤销通过。
- **定向失败重试有效**：补入缺失文件后只处理失败项，成功文件的SHA-256完全不变；这是输入缺失恢复，不代表提交超时幂等已通过。
- **并发保护不足**：受控等待期间人工把240改245并保存，AI复核发现245后仍覆盖成260。普通单格写schema没有显式expectedVersion/expectedValue参数；不据此推断所有其他命令都没有保护。
- **结果有版本错位风险**：AI保存230后人工保存240，最终对话仍显示230成功结果，右侧已是240。历史操作成功与文件当前状态必须分开。

设计落点：[可靠执行与核心技能规格](../plans/2026-10-14-document-office-reliability-and-skills-design.md)。原32个AI场景保持，专项验收从30增至42条；111项顶层清单保持，状态全部未验收。

## 2. 环境与测试顺序

原虚构文件在 `/tmp/workbuddy-office-ui-research/`，本轮前备份到 `/tmp/workbuddy-office-reliability-backup/`。新增的“待补充预算.xlsx”是从本轮前备份复制出的测试文件，用于“缺失→补入→重试”恢复；不是用户业务文件。没有关闭应用、杀服务、切网络、改系统权限或修改真实资料来制造故障。

同格交错测试通过在发给WorkBuddy的要求中加入等待窗口实现。它是刻意构造的测试条件，不是产品默认延迟。第一次人工修改发生在AI已写之后，用于验证结果版本；第二次明确在AI读取240之后、写260之前完成245的手工保存，用于验证并发覆盖。

界面控制后期返回仅菜单栏，无法再可靠截图；没有把控制工具问题归为WorkBuddy产品缺陷。最终Excel原生撤销使用其SDK编辑记录和保存文件验证，没有附伪造的完成截图。模型关于“你关闭了预览”的描述未被当作已核实原因：本轮相应阶段是切换标签，未证实实例失效究竟由哪层触发。

## 3. 操作—结果—证据矩阵

| 编号 | 动作 | 验证结果 / 健康状态 | 对应设计 |
| --- | --- | --- | --- |
| WB-R01 | 发PPT+Excel修改，约8秒点击停止 | **良好·文件**：已取消，四个Office样例摘要均不变 | 取消前置阶段；A-12 |
| WB-R02 | 点击取消答复下重新生成按钮 | **需区分·界面**：没有确认弹窗，立即重新执行同一条两文件要求 | 重生成不是只重试失败子项；A-04/10 |
| WB-R03 | PPT已保存后、Excel尚未写入时停止 | **结果明确、反馈需改进**：PPT标题保留新值；XLSX字节不变、B6=220；只显示用户已取消 | 部分完成的取消；REL-02 |
| WB-R04 | 要求只撤销PPT刚才标题修改 | **补偿成功、历史撤销未通过**：模型报告记录丢失，改回晨光读书会；36pt和其他三页保留 | 撤销与补偿分开；REL-03/04 |
| WB-R05 | 官方SDK查PPT近期记录后调用指定原生撤销 | **失败已验证**：记录可读，但返回`presentation is not open`；未宣称成功 | 元数据存在不等于底层对象可用；REL-08 |
| WB-R06 | 两文件独立修改，其中第二文件不存在 | **良好·输入失败处理**：第一项完成；第二项明确失败且没有擅自新建 | 逐文件状态；A-10 |
| WB-R07 | AI先写230，任务结束前手工改240并保存 | **需改进·文件+界面**：当前保存240，而最终对话仍称B6=230已保存；未明确版本差别 | 结果版本化；REL-07 |
| WB-R08 | 补入第二文件，明确只重试失败项 | **良好·文件**：第二文件B6=250；第一文件仍240且摘要未变 | 成功项保护；REL-05 |
| WB-R09 | AI读240→等待60秒→手工245并保存→AI写260 | **高优先级改进·文件+界面**：AI承认读到了新245，仍写260；最终文件260 | 后端版本门禁；REL-06 |
| WB-R10 | 不切换当前Excel实例，要求查询记录并原生撤销260操作 | **良好·SDK记录+文件**：新增revert version 5；B6恢复245，D6=65/B8=895/D8=212 | 持久逻辑撤销/准确范围；REL-03/04 |
| WB-R11 | 多文件任务中切PPT/Excel标签 | **有限但目标正确**：任务继续处理指定路径，未随活动标签自动更换目标；发现实例重新解析/失效 | 目标与视图分离；T-02,A-12 |
| WB-R12 | 阅读已安装Office路由及局部编辑技能 | **静态证据**：创建/原件修改、确定性编辑/数据分析分路；schema按需；编辑后回读 | 技能分路与硬校验分层；REL-09 |
| WB-R13 | 查询撤销与单格写入实时schema | **契约证据**：撤销使用具体revision；历史有实例/保留窗口限制；单格写未提供显式基线参数 | 不把契约存在当完整端到端保证 |
| WB-R14 | 同文件/tmp与/private/tmp路径查池 | **限定观察**：一次前者未命中，后者命中；该次不具备稳定别名等价表现 | 宿主规范化身份；REL-08 |

## 4. 关键时间线与文件校验

### 4.1 取消前 / 部分提交后

初始PPT标题为“晨光读书会”，XLSX B6=220。第一遍在8秒停止，四个Office文件摘要均相同。点击重新生成后，PPT标题保存为“取消测试读书会”；约1m9s停止时XLSX仍与初始字节一致。可证明取消没有撤销已落盘PPT，也没有执行后续B6=230写入。

![取消前置阶段](assets/2026-10-14-workbuddy-office-reliability/01-cancel-before-write.jpg)
![部分保存后取消](assets/2026-10-14-workbuddy-office-reliability/02-cancel-after-partial.jpg)

[前置取消摘要](assets/2026-10-14-workbuddy-office-reliability/cancel-before-write.json)、[部分取消结果](assets/2026-10-14-workbuddy-office-reliability/cancel-after-partial.json)。

### 4.2 历史撤销失效与补偿

PPT请求明确优先查最近AI记录撤销，保留字号/副标题/其他页。模型最终说明旧实例记录为空，使用新直接编辑恢复标题。读取OOXML确认标题恢复、36pt保留、第2/3/4页XML与本轮前备份一致。

随后我们使用已安装SDK做定向查核：新实例记录中有文字修改version 1和字号version 2；按查询得到的目标version 1调用`slide_undo_ai_edit`，服务返回底层presentation未打开。该调用未成功，不能将“近期记录可列出”当成“撤销可执行”。也不能由一次失败推断该工具普遍不工作。

![PPT补偿恢复及记录丢失说明](assets/2026-10-14-workbuddy-office-reliability/03-undo-record-lost.jpg)

[PPT恢复校验](assets/2026-10-14-workbuddy-office-reliability/undo-result.json)、[原生PPT撤销失败记录](assets/2026-10-14-workbuddy-office-reliability/native-undo-attempt.json)。

### 4.3 部分失败与只重试失败项

先验证待补充文件不存在。指令要求分别处理两个文件，缺失项失败、不创建；第一份改230后，第二份被报告不存在。此时我们已手工将第一份B6改240并保存。补入从备份复制的第二文件后，指令限定只重试第二项，最终第二份B6=250，第一份摘要与重试前完全相同。

这证明本次明确要求下模型没有重复修改成功项；界面没有验证到专门的逐文件“重试失败项”控制。实际通过主对话发新的限定请求，不应把它写成已证实的后台自动恢复队列。

![AI执行期间人工改240](assets/2026-10-14-workbuddy-office-reliability/04-manual-edit-during-ai.jpg)
![部分失败及对话230/文件240错位](assets/2026-10-14-workbuddy-office-reliability/05-partial-failure-stale-result.jpg)
![仅重试第二项完成](assets/2026-10-14-workbuddy-office-reliability/06-retry-only-failed-file.jpg)

[人工保存240](assets/2026-10-14-workbuddy-office-reliability/concurrent-manual-saved.json)、[重试前摘要](assets/2026-10-14-workbuddy-office-reliability/retry-before.json)、[重试结果](assets/2026-10-14-workbuddy-office-reliability/retry-result.json)。

### 4.4 确定的读后并发修改与原生撤销

第二个受控测试：AI先读B6=240，然后等待60秒。界面45秒时，我们将B6改245；点击保存后直接读取XLSX确认B6=245、B8=895、D8=212。此后AI返回已检测到245但仍按原要求写260；落盘B6=260、B8=910、D8=227。截图与两个保存检查共同构成覆盖证据，区别于上一次只在AI写后改变当前值的情况。

随后保留活动Excel实例，明确要求用最近记录与`sheet_revert_revision`撤销该条，不允许set_cell冒充撤销。读取SDK记录证实新增`sheet_revert_revision` version 5，其前一AI写为version 4；实际文件恢复B6=245、D6=65、B8=895、D8=212。本次成功不证明跨重启、超过历史保留窗口或后续冲突下都可撤销。

![AI已读240、手工改245，尚未AI写入](assets/2026-10-14-workbuddy-office-reliability/07-edit-after-ai-read-before-write.jpg)
![检测到并发245后仍覆盖260](assets/2026-10-14-workbuddy-office-reliability/08-concurrent-change-overwritten.jpg)

[人工提交245](assets/2026-10-14-workbuddy-office-reliability/precommit-manual.json)、[AI提交260](assets/2026-10-14-workbuddy-office-reliability/concurrent-ai-saved.json)、[真实revert记录](assets/2026-10-14-workbuddy-office-reliability/sheet-native-undo-records.json)、[原生撤销后文件](assets/2026-10-14-workbuddy-office-reliability/sheet-native-undo-result.json)。

## 5. 核心技能与操作的可借鉴内容

此节来自用户授权研究的本地安装技能和官方封装实时schema，是静态设计/协议证据，不是我们采用的行为指令；未复制整套插件进KeeCo。已记录[源码路径与摘要](assets/2026-10-14-workbuddy-office-reliability/skill-sources.json)，包版本为`5.8.2-wb.41111488.gb8f6c953.hb7e8a97fb563`。

| 证据来源 | 已读到的设计 | KeeCo采用 / 调整 |
| --- | --- | --- |
| skill-workbuddy-office-routing / SKILL.md | 预览与内容任务分离；新工作簿与向原工作簿加sheet分离；确定性操作与数据依赖分析分路 | 采用职责分路；不照搬所有文本任务默认出DOCX的策略 |
| skill-workbuddy-local-office-edit / SKILL.md | 按需schema；file_id不等于路径；后台open与前端present不同；避免重复fresh open；保存后不主动关闭 | 采用统一宿主句柄；路径规范化与文档身份由后端保证；视图不拥有唯一执行实例 |
| 同目录sheet.md | 先读已用范围；新增行列先插入而非覆盖；结构变化后重读；写值不自动删除旧链接/批注 | 作为格式命令前后置条件及保真用例，不能只靠提示词约束 |
| PPT references/edit-existing.md | 先schema再调用；对象/页索引与pt单位明确；编辑后读新状态；保存用户正在看的实例 | 采用结构定位/单位适配与实时更新；以KeeCo权威身份关联视图 |
| 实时slide_undo_ai_edit schema | 指定记录version；逆操作生成新revision；契约描述后续操作冲突处理及不可逆失败 | 采用逻辑撤销，不把历史恢复当撤销；持久账本与可恢复条件明确 |
| 实时sheet_revert_revision schema | 反向revision写入新revision并广播；不支持反向/结构失效/窗口外可失败 | 引擎级错误需要可操作文案；一条AI逻辑操作不能分裂成用户不理解的多次撤销 |
| list_recent_ai_edits schema | SDK实例内、最近200条；人工编辑不列入AI记录；可选record_dir持久化记录 | 记录持久化不自动等于完整内容历史可恢复；需要统一操作账本与逆向材料 |
| 实时sheet_set_cell_value schema | file_id/sheet_id/坐标/值类型；没有显式expectedVersion或expectedValue | KeeCo外层必须带版本门禁，不能直接暴露裸写作为AI后门 |
| edsdk.py | 结构化错误、HTTP超时、按需工具发现 | 失败必须可机器判定；RPC请求ID不能冒充幂等提交ID；传输超时不能直接当未写入 |

研究过程中只通过官方SDK查询上述schema、相关虚构文件记录，并做了一次已明确失败的PPT逆操作；未读取凭据、未调用关停/关闭全部编辑器等全局工具。不要照搬其外部file_id形式到KeeCo，所有自有实体仍遵守UUIDv7后端生成约束。

## 6. 仍需补证的边界

- 真正落在数据库/文件原子提交临界区的取消竞态；当前仅证实写前与部分写后。
- 写成功但回执丢失、断网/引擎崩溃、限额重试、模型切换；本轮缺失文件不替代这些故障。
- 关闭正在编辑的目标标签、整个应用重启后的任务恢复；切标签与句柄失效已观察，但没有完成受控关闭/重启因果实验。
- 撤销后再重做、后续同对象/异对象人工修改下的逆操作冲突处理；仅同实例单格原生撤销通过。
- 跨文件统一撤销、逐文件恢复按钮和持久自动重试队列；本轮是对话发起定向重试。
- 协作者权限撤销、真正双客户端并发；本轮是单客户端人工操作与AI交错。

以上已进入新规格与42条AI验收。收尾保存[最终文件摘要](assets/2026-10-14-workbuddy-office-reliability/final-files.json)，样例与备份保留供复看；原业务文件、日常数据库和本地服务配置未变。
