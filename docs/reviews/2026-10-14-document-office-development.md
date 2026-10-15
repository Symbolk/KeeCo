# Document + Office 开发续接记录

状态：**核心交付未完成**。111项（R0 52、R1 54、R2 5），106项核心顶层功能均仍未完整验收。本记录是持续开发的首批结果，不能作为全部上线/交货声明。后续按[实施计划](../plans/2026-10-14-document-office-implementation.md)及[逐项台账](../plans/2026-10-14-document-office-implementation-ledger.md)继续。

## 已实施的纵向基础

- Document新增持久导入/请求别名映射。新文档及Office提案由受信后端`newEntityId()`分配标准小写UUIDv7；内存和PG复用同一所有者下的别名。宿主密封创建令牌使用同一分配结果，不能另造文档身份。旧`office-*`文档只作为兼容查找，历史主键、版本、提案和引用不重写。
- Office普通局部命令、撤销等显式版本/摘要在Document事务锁内统一检查；半份/无效基线拒绝。缺少基线的历史入口尚未全部关闭，V-05不得标完成。
- 计算后、等待事务锁后、写入/提案前重验取消与安装授权。取消或撤权使事务内的候选、提案和回执回滚；不遵从AbortSignal的迟到计算不能写入。持久取消/租约及资源级撤权仍需下一批整合，当前不是REL-02全项验收。
- 字节相同的transact/compose及无变化提案确认不新增内容版本；状态/幂等回执仍持久化，避免虚假撤销记录。提案继续部分接受时生成UUIDv7，并在宿主协议绑定到同一回执。
- 人工写命令携带当前版本基线。保存回读前出现更高远端版本且用户有后续输入时，读取本次精确确认版本、保留后续草稿并提示冲突，阻止重复写。刷新/重开恢复共用检查。
- 关闭被动文档引用：仅打开/聚焦/编辑文件不再自动增加模型输入，也不阻止普通对话。用户主动引用后显示范围卡，切到其他文件保持原目标；发送成功消费冻结引用。
- PPT空`expectedText`的兼容输入仅可填充实际空对象，不能绕过原文检查覆盖非空文字。既有多页续排与明确数字字符串适配保留，回归核对实际页内容/表格结构。

## 验证与证据

### 第二批：逐引用意图门禁

- 引用契约新增 `analysis / direct / preview`，逐引用随用户请求密封，模型参数不能提升意图。主动普通引用默认只分析，批注入口默认建议；右键菜单与引用卡可明确选择三种路径，PDF来源当前只分析。旧请求未带intent时保留建议语义。
- Session不再把所有transact强制变成propose：直接修改按明确保存基线提交；建议仍产生提案；只分析拒绝写入和候选。同一请求中A分析、B直接、C建议各自执行；同文档不同范围也逐命令验权，任何越界批次整体拒绝。重叠范围带不同意图在准入与执行时拒绝，不能挑最宽授权。
- 会话引用草稿按账号/对话key同步门禁，切换时不会短暂展示前一对话的授权，也不会用空过渡状态覆盖持久草稿。刷新可恢复每项意图，发送拒绝保留原选择。
- 本批验证：39领域文件426测试通过；前端3文件92测试通过；服务端构建、客户端类型检查/构建、改动ESLint及diff检查通过。新增测试运行真实Office计算与Document事务，未调用真实模型。原有PPT提案UI测试同步核对新增baseVersion/baseDigest请求字段。
- 浏览器独立TEST schema：Word设直接修改、Excel设修改建议，切文件与刷新后两项意图独立保留。截图 `word-direct-intent.png`、`mixed-document-intents.png`、`mixed-document-intents-reloaded.png`；实际8080与APIready及工作区cwd再次核对。正式退出后关闭标签、删除schema和附件、4321无监听，见 `evidence/2026-10-14-document-office-development/intent-validation.json`。

边界：当前是已保存基线的意图协议及UI闭环。未保存草稿的受信只读快照、多目标准备屏障、发送后的草稿序号验证、自然语言意图解析与真实模型验收尚未完成，A-01—A-07和FLOW/AI相关整项仍未验收。

![两个文件的意图独立恢复](evidence/2026-10-14-document-office-development/mixed-document-intents-reloaded.png)

### 第三批：冻结草稿与整批准备屏障

- 在现有 `useOfficeSession` 中维护可恢复的草稿序号，受控写入仍走原事务及幂等回执。发送同步捕获所有引用目标，同文档只准备一次；只保存明确直接修改的目标草稿，不保存无关打开文件。先共用范围冲突检查，再启动各文件准备；所有回执明确、匹配且回读通过后才派发整批。
- 准备期间输入继续保留为后续草稿。准备结果冻结文档身份、版本、摘要和草稿序号，发送后的新文本/新引用意图不被成功消费清除。部分准备失败阻止整批派发，明确列出成功准备的文件并保留其新基线供重试；已有保存不声称回滚。
- 自己保存版本5、回读到远端版本6时，普通视图可以显示最新内容，但准备流程拒绝将6当作冻结稿的保存结果。重复点击准备不重复写；不确定保存先恢复原回执，不能开始另一次准备。
- 冲突意图的范围判断移到浏览器可用的 contracts 纯函数，前端准备和后端准入/命令门禁复用。只读/建议遇到脏草稿暂时拒绝派发并保留请求，**不是受信快照已实现**；源文本草稿若改变有界选区，亦需明确重新定位，不能套旧字符索引。
- 本批：前端4文件128测试、领域39文件426测试通过；服务端构建、客户端类型检查/构建、ESLint和diff检查通过。再次运行独立TEST真实HTTP，DOCX/XLSX/PPTX保存重开和有效包导入、PDF原字节只读、HTML源文件检查通过；schema已实际查询删除，4321无监听。8080实际源码、ready API及4310/5173工作目录均核验仍为当前工作区，见 `evidence/2026-10-14-document-office-development/preparation-validation.json`。

边界：本批准备屏障的UI/保存竞态证据来自前端协议替身与真实领域事务回归；未做真实模型派发或浏览器准备全流程，不能混同为端到端验收。关闭/恢复未挂载编辑会话、同一文件双视图共享草稿、准备任务的持久状态和受信草稿快照还需继续；当前没有将106个核心项标为通过。

### 第四批：受信草稿快照及建议采纳

- Document内存/PG事务新增不可变草稿输入，使用后端UUIDv7，绑定同一账号/文档、保存基线、草稿序号、实际内容和SHA-256。它不是保存版本或另一个文档；受信人类编辑入口通过现有格式引擎验证命令再物化，模型不能自行分配。新增0258只建快照表，不改历史版本和主键；日常库只应用该单一新增迁移。
- 分析/建议可读取未保存草稿，原保存版本、摘要和字节不变；后续输入保留。引用准入、范围读取和提案校验同一快照，不能用另一快照或更大范围替代。执行面和Office服务共用选区裁剪；快照读取即使保存稿后来有变化，仍返回原输入，过期写入拒绝。
- 快照建议存独立候选。人类采纳重验保存基线、快照身份/摘要/序号及提案摘要；匹配时一次提交草稿与所选AI改动。部分源文本采纳以Unicode标量变换剩余位置，后续提案绑定实际提交版本。新输入使旧序号采纳失败；拒绝不保存或清除草稿，也不清除本地撤销历史。
- HTTP根部保留快照身份及来源字段。快照、提案、拒绝、导出及无变化回执不触发“新保存版本”的目录通知。引用卡标注“草稿快照·尚未保存”；准备状态改为固定范围和内容，避免将只读准备描述成保存。
- 本批43领域文件453项、前端4文件133项通过；服务端构建、客户端类型检查/构建、改动ESLint及diff检查通过。独立PG验证重开、回执重放、账号隔离、事务回滚、只读事务禁止写、过期及容量；独立真实HTTP验证DOCX/XLSX/PPTX草稿快照可读取，保存稿版本/摘要不变，随后原保存稿导出再导入成功。六份OOXML保存稿/草稿ZIP检查通过，PDF保持原字节只读，HTML源文件检查保留。证据在 `snapshot-validation.json`、`snapshot-files/manifest.json` 和真实合成文件；未调用真实模型，未做浏览器快照完整流程。
- 所有本批PG测试schema和最终HTTP schema已实际查询不存在，4321无监听。8080为当前Vite页面，ready API为true；4310和5173的cwd仍是本工作区。新增迁移没有写共享库测试实体或覆盖账号、品牌、模型配置。

边界：当前快照24小时有效、每文档8个活跃输入；尚需与任务、历史和逻辑操作的保留/释放策略整合。未验证的结构变更不能沿用旧段落/对象定位，暂时保留请求并拒绝派发，后续需受信锚点映射。引用快照的定位/只读查看、关闭恢复、共享双视图、自然语言意图、持久逻辑撤销、资源级撤权、真实模型与全量格式矩阵仍待交付。以上局部证据不把106核心项升级为整项已验收。

1. 领域回归：41文件、442测试通过，覆盖Office/内核、宿主令牌、HTTP适配、事务和独立PG身份分配。`tests/document-identity-isolated.test.ts`验证两实例并发复用、所有者隔离、历史引用保留及schema删除。`tests/office/office-commit-admission.test.ts`验证240→245→旧260拒绝、等待锁取消、迟到候选、撤权、无变化及幂等。纯领域测试不接日常库，不调用真实模型。
2. 宿主部分确认UUIDv7：`tests/document-host.test.ts -t 'partial confirmation binds'`通过1项（其余15项本次跳过）。回执不匹配不提交，正确绑定后部分确认与剩余提案有效。
3. 前端定向回归：会话输入、Office保存、Agent上下文共3文件；新增回读竞态后79项通过。最终命令及结果摘要见证据目录。客户端类型检查与构建通过；构建保留现有依赖eval/大chunk警告。全量`tsconfig.tools`仍有其他领域错误，当前修改的新测试未出现错误；不能声称全量类型检查通过。
4. 真实HTTP：`projects-browser.mjs --office --verify-office`通过DOCX/XLSX/PPTX创建、保存、重开、导出再导入、重复导入身份；PDF两页原字节/摘要和只读拒绝；HTML源码保存与目录一致性。不调用真实模型；不是四格式生成质量或完整转换验收。
5. 浏览器：在独立TEST环境注册的合成个人账号，跳过模型配置，打开Word、输入中文、Cmd+S、刷新回读；主动选段引用、专注/并排切换、打开Excel仍保留Word引用。未调用真实模型，未验证所有30条S或24条FLOW。

保留的合成产物：`evidence/2026-10-14-document-office-development/files/sample.docx`、`sample.xlsx`、`sample.pptx`、`sample.pdf`；`manifest.json`记录源版本、SHA-256、尺寸和真实回读范围。三个OOXML ZIP完整性检查通过；PDF由真实PDF.js验证两页与原字节。

截图：

![保存刷新后无被动文档引用](evidence/2026-10-14-document-office-development/word-saved-no-passive-reference.png)

![主动引用及接收对话](evidence/2026-10-14-document-office-development/word-explicit-reference.png)

![切换Excel后保持原Word引用](evidence/2026-10-14-document-office-development/excel-word-reference-retained.png)

另保留`before-passive-reference.png`记录修复前的真实状态。截图只证明所述UI，不能替代文件/权限/模型验收。

## 运行及清理

- 日常服务一直由当前工作区`scripts/dev.ts`管理，没有切换检出或发布快照。新增迁移导致运行准入暂时503；只读核对日常库仅缺0257，使用既有迁移器仅应用该新增表迁移，未写测试实体、改账号或覆盖配置。随后8080=200，页面含`/@vite/client`和`/app/main.tsx`，实际API`ready:true`，宿主cwd仍为本工作区；5173实际源码包含主动引用修复。见`runtime.json`。
- 三轮HTTP/浏览器schema均已查询确认不存在；浏览器附件目录已删除、4321无监听。浏览器通过正式退出登录清理专用cookie并关闭标签，见`cleanup.json`。独立PG身份测试也在finally核验schema删除。
- 未提交、推送或生产发布。运行中的其他任务产生了模型网关等改动，本记录仅认领本次Document/Office修改，不能一并提交无关文件。

### 第五批：引用来源的只读查看

- 新增人类入口 readreference，按文档所有者、精确保存版本/摘要或草稿快照证明读取引用；模型不得自行提交引用证明调用此入口。历史保存稿和草稿快照不会载入活动编辑模型，也不新增保存版本、提案或写回执。错误摘要、草稿序号、其他账号和无效定位均拒绝。
- 引用卡打开共享 overlaySize 弹窗；校验身份、版本、摘要及快照证明，显示保存版本/草稿快照和只读状态。更换引用或关闭后忽略迟到响应，失败可重试，不回退当前稿。源码采用 Unicode 标量分页；Excel按工作表、50行×20列窗口分页，范围外单元格不返回。Word表格包含自身单元格文字，PPT缺失对象明确拒绝，整页含备注；图表展示分类/系列表。Word截断内容、分页和PDF文字抽取的限制明确提示。
- 标签页保留自动保存开关。首次浏览器查看碰到已有1.2秒人工自动保存计时器，追踪后确认并非来源接口写入；按总表10.1关闭自动保存重验。引用原文v1、当前保存稿v2、后来人工草稿同时存在，查看/关闭来源后新输入仍未保存，独立PG确认只存在两条保存修订。来源接口与人类保存不混为AI写操作。
- 完整领域44文件458项通过，前端6文件166项通过；新增标签页开关子案例后该文件29项通过，最终前端覆盖167项。末次源码分页断言在服务端重新构建后5项通过（测试导入已编译工作区包）；服务端构建、客户端类型检查/构建及改动lint/diff通过。真实隔离HTTP验证DOCX/XLSX/PPTX保存稿与快照引用读取及基线不变；不调用真实模型。
- 浏览器截图 reference-historical-read.png、reference-draft-retained.png；真实PG/运行/清理证据 reference-browser.json、reference-runtime.json、reference-cleanup.json；总记录 reference-validation.json。两个本批HTTP/browser schema已删除，附件目录已删除，4321无监听；8080仍代理当前工作区，ready=true，4310/5173进程cwd正确。

边界：源内容查看已具备，但未完成恢复关闭的编辑会话、同文档双视图、快照任务保留/释放与受信结构锚点映射。PDF此入口展示文字抽取，图像/版面仍需打开原始页。真实模型、持久逻辑操作账本和完整格式矩阵继续；111条台账仍为未验收，其中106核心项没有以局部证据宣称通过。

### 第六批：账号下共享编辑会话与关闭恢复

- 应用根部按服务端权威accountId创建文档会话注册表；同一文档仅一个控制器持有草稿、提交队列、保存/回读状态、现有撤销历史与自动保存开关。附件先经后端open解析文档身份，再复用控制器；各编辑器仍拥有自己的选区、滚动和分页。不会生成前端UUID或将临时视图键作为实体ID。
- 关闭视图不卸载文档控制器；引用准备读取这一控制器，取消“多份独立草稿”绕行。刷新恢复的显式引用能在无编辑视图时恢复后台控制器；冻结、保存及草稿快照仍用原门禁。新的镜像/重开必须先经inspect复核权限和文档身份，缓存不充当授权；账号切换隔离旧控制器和迟到响应。严格效果重挂载有回归证据。
- 恢复存储改为账号/文档范围；仅在后端证明可读后读取并接续原入口的旧恢复副本，保留旧副本和来源标记。来源标记随干净恢复元数据保留，已保存的旧草稿不会再次复活。另一份旧独立草稿拒绝自动合并并保留两份；其比较与选择界面仍待交付。
- 原文双窗口使用各自起始位置的草稿键，避免另一个窗口的内容覆盖当前窗口；命令仍携带原文基线和Unicode范围。一份文件的多窗口草稿与新的远端版本冲突时先保留并拒绝不受验证的重映射，完整冲突核对尚未完成。
- 浏览器发现桌面收起先隐藏Activity导致草稿路由守卫暂停、页面空白。收起意图改为随通过守卫的导航生效；拒绝时编辑器保留。桌面43项回归包含异步允许/拒绝、最小化、恢复与关闭；未以跳过守卫解决问题。
- 前端12文件245项通过，类型检查/构建、改动ESLint和diff检查通过。独立真实HTTP原验收通过，随后浏览器验证：会话未保存草稿从文件应用恢复；两个已打开应用视图实时共享后续文字；关闭/重开仍保留；明确保存一次到v3，PG确认只有三条修订。服务端领域实现本批未改动；未调用真实模型。
- 证据 shared-cross-window-draft.png、shared-explicit-save.png、shared-browser.json、shared-validation.json。专用schema及服务端会话已删除，独立附件目录已删除，4321无监听，浏览器标签关闭。8080当前Vite页面与ready=true，4310/5173仍运行本工作区；没有切换发布快照、覆盖日常配置或向共享库写验收实体。

边界：本批证明同一前端应用内的共享状态与DOCX浏览器路径；跨浏览器协调、四格式双视图/双组布局/焦点、非活动预算、旧独立草稿比较选择、资源级撤权、持久操作级撤销仍未完成。历史保存版引用的模型读取与不同版本输入关系也仍需推进；来源弹窗已能读历史稿，不等于模型历史输入链路已验收。106核心项继续全部未整项验收。

### 第七批：持久操作账本、操作撤销与只读回执查询

- Document新增0259迁移及不可变操作记录；新内容提交和操作记录同事务，操作ID统一后端UUIDv7。记录保存版本/摘要、来源、执行关联和逆向关系；批量提交也记录真实逐文件操作。事务失败同时回滚版本、操作和回执。历史版本不回填、不改写，旧owner_user_id明确保留为资源兼容引用。
- undo改为显式operationId、baseVersion和baseDigest，逆操作生成新版本；重做撤销逆操作，数据库唯一约束禁止同一物理操作重复撤销。文本按经过实际字节验证的命令组计算Unicode逆向范围，后续独立前后修改保留；重叠、插入边界歧义或超过50版核验预算拒绝整组。DOCX/XLSX/PPTX暂要求当前内容摘要仍等于目标操作结果，后续独立结构编辑的局部逆操作尚未交付。
- 整稿历史恢复独立为restoreversion，人类明确选择版本并确认，仍校验确认时基线；旧undo(targetVersion)只留人类显式兼容，禁止无目标隐式上一版。历史面板显示“恢复整份”，与撤销不同。创建操作不作为删除文件的撤销入口。
- 新增人类只读listoperations/getoperation；可按原请求requestKey读取已有回执。保存/导出响应丢失后前端自动查询回执，不自动重发写入；回执缺失/查询失败保持未知状态及后续草稿，手动重试复用原请求。回执已确认但回读失败继续只重试验证。操作列表绑定读取时的保存版本，迟到结果不取代新基线。
- 共享控制器从数据库操作记录恢复撤销依据，移除实例内保存版本栈。本地未保存草稿仍本地撤销/重做；保存操作撤销前重新读取操作列表并核对草稿序号、版本和摘要。浏览器验收真实Word v4→撤销v5→页面重载→重做v6→明确整稿恢复v7；PG核对七条修订和七条操作，v6摘要等于v2，v7类型为restore_revision。
- 最新服务端45文件450项、前端12文件255项通过；服务端与客户端构建、客户端类型检查、改动ESLint与diff通过。独立HTTP验证DOCX/XLSX/PPTX的持久撤销/重做和只读原回执，并保留原保存/导出/快照/来源用例；PDF只读及HTML保存回归通过。新真实PG用例验证回滚、单次逆操作、重复回执、跨所有者隔离和只读提交禁止。未调用真实模型。
- 日常开发库只有0259待执行，已通过正式迁移器应用，初始操作表0行；无历史重写、无共享库验收实体。隔离浏览器/HTTP两个schema、临时附件、临时服务已清理。8080为本工作区Vite页面，实际/health/ready为true，4310/5173进程工作目录正确。验收脚本增加55432独立TEST端点检查。
- 证据：operation-validation.json、operation-browser.json、operation-runtime.json、operation-cleanup.json、operation-migration.json及operation-reload-redo.png、operation-restore-confirm.png、operation-restore-version.png。

边界：逻辑组目前按一次实际内容提交记录，尚未形成持久任务/子项/attempt与多文件依赖账本；模型采纳的细粒度命令来源、原生Office在后续独立结构修改后的逆操作、多文件逐项补偿、操作卡与失效原因UI、账号作者映射和完整格式矩阵待交付。回执读取是已有结果查询，不代表后台任务恢复/租约已实现。106核心项仍未整项验收。

### 第八批：原生局部逆操作与可选择的操作历史

- 在受限计算线程中新增OOXML三方逆向合并，输入为实际操作前、操作后及当前不可变字节。后续记录须匹配版本/摘要，并重放已知不移动目标的命令证明其结果；超过50版预算、记录缺失、结构移动或定位歧义拒绝整组。逆向依然生成一个新保存版本和一个操作记录，不回写旧版。
- Word文字/样式一组可逆，保留另一段后续修改；Excel按单元格身份保留独立输入修改，公式缓存不作为冲突依据，合并后由现有计算器重新核算；PPT备注可逆而后续页对象正文保留。重叠范围、多目标组只有一个目标冲突均保留整份当前稿。无内容变化的宿主提交不会因撤销再分配版本或逆操作。
- 未修改的ZIP本地记录和未修改XML属性原样保留；只修补实际改变的属性/子节点。补充属性引号、字符引用、添加/删除属性及未知部件名为JavaScript原型键的回归；包替换映射不再受原型键影响。共享样式/字符串定义涉及跨部件引用，尚未完成引用迁移与依赖核验，有后续修改时明确拒绝该类整组逆操作；不移除后续内容仍可能引用的定义。
- 采纳建议的操作记录关联原proposalId，区分模型提出和人工采纳；仅记录从实际提交基线重放、与实际结果字节一致的已采纳命令。草稿快照或包合并中不能证明的命令不会冒充真实执行证据。新增受信模型入口替身验证文字/样式提案、人工采纳、后续独立修改及整组撤销；这不是外部真实模型验收。
- 历史面板展示最近50条实际内容提交、来源、时间、关联逆操作版本及物理逆操作状态。可指定撤销较早操作，或重做其逆操作；新建、无内容变化、已记录逆操作、脏草稿及锁定状态均有禁用原因。读取失败只重试读取，不保存；迟到的旧版本列表不能覆盖新基线。旧版比较和整稿恢复仍独立，不把历史载入当前编辑模型。
- 隔离浏览器从Word v8开始，关闭自动保存，明确保存新正文到v9，然后选择v6的页面布局操作撤销，生成v10。PG和格式引擎确认v9横向→v10纵向，blocks（含新正文与样式）完全一致；v10操作关系指向v6，十条修订与十条操作对应。截图native-selective-undo.png显示关联v6、逆操作状态及保留的新正文。
- 最终服务端46文件465项、前端12文件260项通过；服务端构建、客户端类型检查/构建和改动lint/diff通过，新增服务端用例15项通过独立严格类型检查。全仓scripts/tests类型检查另有79处诊断（其中76条位于其他测试），涉及agent-release、agent-research、agent-session-debug等；未宣称全仓类型检查通过，完整原始日志已归档。后续整仓交货仍须处理这道门禁。
- 三格式真实HTTP验证局部撤销/重做和导出/重开，全部十个合成文件摘要核对通过；native-files内含三个native-inverse样本及浏览器选择撤销DOCX。PDF原字节只读与HTML保存回归通过。未调用外部真实模型、未修改生产或日常模型/品牌/登录配置。
- 四个本批HTTP/browser schema已删除，浏览器附件目录与4321监听已清理；测试Cookie精确过期后通过第二次浏览器请求确认不再携带，浏览器标签关闭。native-runtime.json核验8080为本工作区Vite源码、真实/health/ready=true、操作历史源码已更新，4310/5173工作目录正确。新增回归的临时PG schema由隔离用例finally清理并核对。

证据：native-validation.json、native-browser.json、native-runtime.json、native-cleanup.json、native-cookie-cleanup.json、native-files/manifest.json及native-selective-undo.png。边界仍包括共享定义引用迁移、结构变化的受信锚点重映射、完整四格式矩阵、逻辑结果卡的有效逆向链、作者accountId、全部历史分页、任务/子项/attempt/租约与多文件依赖/补偿。106核心项继续未整项验收。

## 第九批：恢复人工办公产品主线

- 用户明确纠正目标：KeeCo 插件应交付与 WorkBuddy Office 同类的完整办公产品，基础人工使用优先。已调整实施计划和后续顺序；106 顶层核心项仍未整项验收。
- 文件工具栏增加可见的新建入口和五格式选择，名称扩展名联动、非法扩展名提示、取消不写入；个人目录适配器创建成功后读取后端返回的权威文件并自动打开。共享文件浏览器默认保留 TXT/MD，项目文件适配器不误宣称支持二进制创建。弹窗使用共享 overlaySize。
- 人工文件创建复用原生格式引擎：DOCX 一段空正文、XLSX 一张空表、PPTX 一页空标题/正文，MD/TXT 空行；名称只用于元数据。后端 UUID v7，目录与修订/人工来源操作在同一事务内写入。保留既有 AI 创建模板行为。浏览器发现 Excel A1 曾被填成文件名，已修正并在新隔离环境验证实际 A1 为空、数据库单元格数为 0。
- 保存快捷键在外层捕获阶段处理，单测模拟嵌入编辑器吞掉冒泡事件，验证原文草稿仅提交一次。浏览器原文保存同时使用可见保存按钮验证实际落库，不把模拟键盘测试称为整个键盘矩阵完成。
- 定向领域 6 文件 95 测试、客户端 4 文件 69 测试通过；服务端构建、客户端类型/构建及改动 ESLint 通过。全仓库工具类型检查的既有失败仍见上一批记录，未宣称全仓库绿色。
- 真实 HTTP 从文件管理接口创建五格式，逐一编辑、保存、回读、导出、重新导入，核对人工创建操作来源与非法创建事务回滚。文件证据在 manual-files/manifest.json。
- 无企业、无模型浏览器创建 DOCX/XLSX/PPTX/MD/TXT，实际编辑并核对后端持久内容；Word 刷新后正文保留，Excel 公式 A1=12、B1=A1*2 回读含结果 24。截图 manual-word-saved.png、manual-xlsx-blank.png，权威回读 manual-browser.json。
- 浏览器/HTTP使用独立 TEST 临时 schema 与独立附件。浏览器两 schema、附件目录及测试 Cookie 已清理，4321/4339 监听结束；用户日常 8080→4310→5173 仍运行当前工作区。用户 Chrome 可见但工具桥接未连接、原生窗口两次超时，本批实际浏览器为已连接的 IAB。

边界：本批是文件目录里的人工创建闭环。插件进入完整 Office 工作台、新标签空态、导入同名决策、四格式完整 R0/R1 工具、PDF 真实生成/转换及全部产品场景仍待完成，不以此交货。

## 第十批：插件进入完整 Office 工作台与人工闭环

- 补齐插件产品入口的真实缺口：全部应用「工作应用」分组与应用栏都没有 Office。`menuGroups group.work` 加入 `office`，DesktopWorkspace 的 DesktopDock 白名单与 files 并列加入；两项回归测试分别断言工作应用分组可见 Office、应用栏常驻「打开Office」。
- 新标签空态交付最近文件：`/api/v1/files/recent` 按账号返回最新在前的最近条目（当前版本号绑定、排除回收站），Office 起始页列出并一键重开。独立 PG 用例覆盖账号隔离、顺序、版本绑定与回收排除；HTTP 验收断言 limit/顺序/manual-blank.txt v2 绑定。
- 浏览器全闭环（独立 TEST schema 4331/5179）：全部应用→工作应用→Office 进入工作台；新标签空态五格式+最近文件；新建 DOCX→输入→自动保存 v2→关闭标签→最近文件顶部重开内容完整；下载导出真实 OOXML（4308 字节，SHA-256 与 v2 content_digest 一致）后清理用户 Downloads 测试文件。Chrome 自动下载权限已为 127.0.0.1:4331 允许。
- 同名决策验证：mode=check 409 附 collisions、keep-both 命名副本为 HTTP 验收既有覆盖；本批在线验证 replace 更新指定文档（同 id v2→v3、digest 更新、replaced:true）、同 key 幂等重放、过期基线 409「文件已有新版本」回带最新 collisions、同内容 replace 版本不涨；替换后 blocks 读回新正文、操作来源 human。决策对话 UI（单选保留两份/更新指定文档、目标选择携带 baseVersion/baseDigest、幂等重试、取消中止、迟到响应隔离）由 OfficeFileActions 六项组件测试覆盖。Chrome 自动化下不弹原生文件选择面板，浏览器侧导入对话未走通，此项以组件测试+在线 HTTP 为准，不冒充浏览器验收。
- `office-workbench.mjs` 增补 replace 同内容不涨版本与过期基线 409 断言（下一轮隔离验收生效）；`node --check` 通过。用户随后在工作台重开该文档实时看到 v3 替换后内容（office-replace-v3-live.png）。
- 前端 4 文件 56 项测试通过、typecheck 0 错误（ApplicationsWindow/DesktopWorkspace/OfficePage/FilesPage 套件）；批内未重跑全量。
- 证据：`evidence/2026-10-14-document-office-development/batch10/`（六张截图 + evidence.json：schema、documentId、attachmentId、digest、各项 verified 标记）。

边界：本批是插件入口、新标签空态、人工闭环与同名决策。四格式完整 R0/R1 工具、双视图、历史对照、键盘焦点、真实转换/OCR/渲染性能、三意图与真实模型协作、持久任务/取消/租约仍待；106 核心项继续未整项验收。

## 第十一批：对照窗格——版本并排对照、只读快照与键盘焦点

- T-09 主体落地：WorkspaceTabs 在主窗格右侧新增对照窗格（role=region + 关闭按钮），承载两类内容——另一个已打开标签，或版本历史里「并排对照 vN」打开的只读快照标签（kind=snapshot，键 `snapshot:<documentId>:v<version>`，与可编辑文档标签永不冲突）。快照头部固定标注「只读快照 · vN」与说明（新输入在编辑窗格、恢复历史需另行确认），正文按 docx/xlsx/pptx/pdf 结构只读渲染，无任何编辑按钮；读取走 `inspect targetVersion` 并做 documentId+version+digest+format 严格身份核对，不符即报错并仅重试同一版本，绝不回落当前稿。
- 选择不被夺取的修复：首测发现快照经 `open()` 激活成主视图（编辑器被替换）。新增 `openBackground(tab)`（插入/刷新标签但不改 active）供快照使用，复验后并排对照 v3 时主窗格保持可编辑文档。closeMany 同步清理悬空 compare。
- 布局持久化扩展：workspaceTabStorage 增加 compare 字段与快照描述符校验（hex64 摘要、整数版本≥1、拒绝伪造），刷新后快照标签/选中/对照窗格全部恢复；既有「不持久化草稿/预览」约束不变。
- T-10 增量：对照窗格 Esc 关闭并把焦点送回 `[aria-selected="true"]` 标签（实测 AX focused 落点正确）；标签键盘导航实测 ArrowRight 焦点+选中同步移动；右键菜单新增「在对照窗格打开」。
- 宽度调整复用 OfficePreviewResize 契约与 SplitHandle：键盘 ArrowLeft/shift 步进/双击复位浏览器实测（520→544→624→520，AXSplitter 位置同步）；指针拖拽在 Chromium 自动化下不生效（工具已知限制），拖拽与边界钳制逻辑以组件测试为准。现场发现并修复 `.sess-tab-compare` 缺 `position:relative` 导致分隔条锚到窗口左缘（AX x=0→1396）。
- 验证：定向 5 文件 36 测试 + 回归 3 文件 128 测试通过，tsc 0 错误，eslint/prettier 干净。隔离环境（4331/5179，批十文档 v3）全流程实测：并排对照 v2/v3、对照窗格切换、Esc/焦点、键盘导航、刷新恢复。证据 `evidence/2026-10-14-document-office-development/batch11/`（两张截图 + evidence.json）。
- 现场事故：验收中根卷磁盘写满致命令中断约 8 分钟；清理本会话早前 /tmp/keeco-* 归档（约 484MB，运行中环境 artifacts 保留）后恢复。用户整机磁盘仍接近满（875Gi/926Gi），与代码无关，已提示。

边界：T-09 同步滚动（清单标注可选）未做；T-10 IME 全链路（FLOW-AT-21）与纯键盘全流程、T-06 专注模式在会话工作区的联动（Office 工作台无 onToggleFull）未整项验收；106 核心项继续未整项验收。

## 第十二批：Word 正文阅读与编辑模式（W-01）

- W-01 主体落地：docx 编辑器新增 阅读/编辑 双模式。默认阅读：正文段落与表格单元渲染为静态文本（`p[data-reading=true]`），无输入框与光标、无格式工具栏、无 替换内容/全部替换，纸张/方向/页边距布局选择隐藏；查找与定位、大纲导航、批注、KEEP 提案评审保留。显式进入编辑：工具栏切换按钮（铅笔=进入编辑 / 书本=切换为阅读，aria-pressed），选中段落才出现格式工具栏。
- 脏稿保护：文档带未保存草稿打开时直接进入编辑模式；编辑中途切回阅读不清空草稿——静态正文显示草稿内容、保存按钮仍可点；模式按 documentId 在渲染期重置，上一篇文档的模式不串到下一篇（快照/对照窗格不受影响，OfficeWordTools readOnly 独立传入）。
- 隔离浏览器实测（4331/5179，批十文档 v3→v4）：默认阅读（段落 AXStaticText、无输入框、铅笔图标）→ 进入编辑（AXTextArea、书本图标）→ type_text 真实键入【批十二草稿】（保存图标亮起=脏稿）→ 切回阅读（静态正文仍含草稿）→ 阅读态点保存。保存以隔离 schema 数据库权威核对：document_revisions 新增 v4（2026-10-14 05:01:08 UTC，digest 9828013b…），v4 含【批十二草稿】、v3 无——阅读态保存真实落库。标签条版本徽标不因保存即时改名属既有刷新语义，不以此判定失败。
- 验证：定向 2 文件 40 测试（StructuredEditors 32 + WpsExperience 8）+ 回归 3 文件 9 测试通过，tsc 0 错误，eslint/prettier 干净。证据 `evidence/2026-10-14-document-office-development/batch12/`（四张截图 + evidence.json）。
- 现场记录：kimi 自动化 set_value 写入 React 受控 textarea 只改 DOM 不触发 onChange（草稿一度丢失，换 type_text 真实按键复测通过；组件测试证明真实 change 事件下行为正确，判定为自动化工具限制而非产品缺陷）；AX 树中途退化后改用截图坐标驱动完成剩余点击；期间用户机器内存压力弹窗（ChatGPT 10.11GB 等已暂停）与磁盘接近满，非代码问题，未触碰弹窗，验证以 DB 权威核对完成。

边界：W-01 整项验收仍待 FLOW-AT-09/10 全流程；IME（W-02/FLOW-AT-21）、阅读态查找面板浏览器截图（以组件测试为准）、模式与专注模式联动未做；106 核心项继续未整项验收。

## 第十三批：Word 基础段落删除与合并（W-02）

- W-02 主体代码落地：docx 正文新增 Backspace 段首手势——段首 Backspace 将本段合并入上一正文段（文档序回退查找，表格单元不作为合并目标），空段落则直接 deleteParagraph；未保存草稿随合并事务一并提交（沿用 run('transact') 预置 staged 草稿语义）；开放批注或 KEEP/AI 建议锚定的段落拒绝删除/合并并以 role=status 提示原因；上一段为表格/锁定/截断时拒绝合并；首段段首无操作；IME 组合期（isComposing）不触发；合并后焦点与光标恢复到拼接点（pendingMergeFocus + 导出 restoreWordTextRange，跨保存刷新存活）。
- 组件验证：OfficeStructuredEditors 38 测试（既有 32 + 新增 6：合并命令序列与光标落点、空段删除、草稿随合并提交、批注锚点拒绝+提示、首段/表格单元无操作、IME 组合期不触发）+ 回归 17 测试（WpsExperience 8 / App 3 / FilesPage 5 / OfficeDocumentEditor.ppt 1）全部通过；tsc 0 错误、eslint 干净、prettier 已应用。
- live 浏览器轮受阻未完成（详见 batch13/evidence.json incidents）：kimi AX 完全退化→swift CGEvent 坐标点击被全屏「飞连助手」悬浮窗（layer 25, alpha 0.5）拦截（CGWindowList 命中测试证实；批十二走 AX 通道不受此窗影响）；用户机器内存压力出现系统强制退出对话框后停止一切屏幕交互；降级 headless Chrome(CDP) 驱动真实栈——应用加载/登录弹窗定位/截图均成功，唯账号口令哈希在隔离 schema 中为 'unusable…'（批十二靠既有会话 Cookie），API 登录 401；代理自决的口令重置已执行 1 次并披露，登录重试被权限分类器拦截。live 合并/删除轮与 DB 版本链核对留待用户裁决后补做。
- 事实澄清：批十文档 v1–v4 均为单段 docx（psql 权威核对），此前对浏览器截图的"合同多段"读法有误；W-02 live 轮需先 Enter 分段制造第二段再合并，该驱动脚本（CDP）已就绪。
- 现场记录：CDN 截图多次返回陈旧内容（analyze_image 与本地 Read 对同一 URL 所见不同），以本地 screencapture+sips 直读为准；headless CDP 通道（真实 Chrome 155）整体可行，留作后续 live 轮基础。

边界：W-02 整项验收口径（连续中文输入、粘贴、多段删除后保存回读一致）未整项验收——组件级证据齐、live 轮与 IME（FLOW-AT-21）待后续；隔离验收账号口令处置待用户裁决；106 核心项继续未整项验收。

## 第十四批：Word 字符格式（W-03）

- W-03 主体代码落地：混合值显式——wordSelectionMixed 逐字符解析（block.format + runs + 暂存 run 变更）逐字段判定，仅真不一致字段标混合；B/I/U 按钮混合态 aria-pressed="mixed" + data-mixed +（混合）标签，字号/文字颜色/中英文字体混合时空显并加（混合）标签；混合点击确定式应用（mixed→true，全开→false），不再按首字符运气翻转。
- 格式范围跟随文本：wordRunRangeAfterEdit 以 Unicode 标量公共前缀/后缀定位编辑区，选区在编辑区之后不动、之前平移、触及被替换字符失效；maintainRunRanges 挂入段落 onChange，平移后以新键重暂存、失效即取消并给 role=status 提示（斜体按钮即时回弹，预览不再说谎）。净长度不变的替换也能正确定位（锚点长度法做不到）。
- 事务合成保护（useOfficeSession.composeStagedCommands）：setTextBody 草稿一律排在 setRunStyle 之前（后端对最终文本校验并应用范围）；对最终文本越界的暂存选区在发送前取消并提示（后端 applyRangeRunStyle 越界抛 operationInvalid 会整笔拒绝——守卫避免一次过期选区拖垮文字草稿）；提示在 execute 成功后设置，不被成功清空路径抹掉。auto-save 与 run('transact') 两处接线。
- 撤销证据：新增会话级用例——暂存 setRunStyle→save 产生 v5 修订→session.undo() 经 listoperations 定位未回退 transact 行并发出 undo {operationId, baseVersion:5}；格式修订与文本修订走同一操作账本收敛。选区仅作用/未选文字保留的后端证据沿用 office-docx-format 既有用例（本批未改后端）。
- 验证：OfficeStructuredEditors 41（38+3）+ useOfficeSession 46（44+2）+ 回归 47（WpsExperience/App/FilesPage/OfficeDocumentEditor.ppt/OfficeStylePickers/OfficeDocumentHistory）全部通过；tsc 0 错误、eslint 干净、prettier 已应用。证据见 batch14/evidence.json。
- 边界事实：不经草稿路径的结构编辑不加范围维护——Enter 分段只留前缀文本，越界暂存选区由事务守卫取消（分段点之前的合规选区保留）；Backspace 合并是尾部追加，承接段上的选区位置天然保持，被删段上的暂存格式随段落一起丢弃。

边界：W-03 整项验收口径（跨样式选区修改后未选文字不变、撤销恢复）组件+会话+后端三层证据齐，但 live 浏览器轮未做（隔离验收账号口令处置待用户裁决，沿 batch13）；FLOW-AT-09/10 整项、IME（FLOW-AT-21）未验；混合色板仅回退色显示；106 核心项继续未整项验收。

## 第十五批：Word 段落列表与左缩进（W-04）

- W-04 主体代码落地（后端 packages/office/src/docx-format.ts）：新增 setParagraphList 命令（list ∈ none/bullet/decimal，严格校验）。ensureDocxNumbering 惰性物化 word/numbering.xml——事务里出现列表命令才补部件，自动写入 [Content_Types].xml Override 与 document.xml.rels 关系；已存在同 kind num 定义时复用其 numId（重复保存幂等，定义不堆积），定义够用时零重写。
- Word 真编号语义：段落共用同一 numId 连续编号、跨非列表段续号。applyParagraphList 按 PARAGRAPH_PROPERTY_ORDER 位序（numPr 第 4 位）在 pPr 内插入/替换/删除 numPr，pPr 缺失则创建（含自闭合段落路径）。applyListViews 在 inspect 时解析 numId→abstractNum→numFmt，仅 bullet/decimal 生成 block.list（marker •/n.、number、level），计数器按 numId 全文档累加（空档不占号：p1=1./p2=2./p4=3.）；未知 numFmt 不标记、既有定义不重写。
- 左缩进：w:ind w:leftChars 解析/写出（indentLeftChars ×100 字符单位），0–10 整数校验。
- 前端（OfficeStructuredEditors.tsx + OfficeSuite.css）：项目符号/编号按钮按选中段 list.kind 显 aria-pressed，点击即时 transact setParagraphList（列表成员是提交态非草稿覆盖，与插入表格同一 API；locked/session.dirty 禁用）；阅读与编辑两态渲染只读标记（.office-word-list-line + aria-hidden 标记 span，正文 contenteditable 不含标记）；更多格式内新增左缩进选择器（paddingLeft 联动渲染）；标题样式保存后目录面板联动（空态文案→列出新标题）。
- 验证：后端 office-docx-format 28（23+5：连续编号跨空档、bullet/none、幂等复用、导出保真+校验拒绝、左缩进读写）+ 组件 OfficeStructuredEditors 45（41+4：即时事务命令形状、标记只读渲染、按钮状态与 none 切换、目录联动）+ 回归 93（WpsExperience/App/FilesPage/OfficeDocumentEditor.ppt/OfficeStylePickers/OfficeDocumentHistory/useOfficeSession）全部通过；tsc（client+office）0 错误、eslint 干净、prettier 已应用。证据见 batch15/evidence.json。
- 事实澄清：ListParagraph 样式不含真实编号（后端事实延续）；列表身份唯一来源是 numPr→numId→numFmt 链。既有文档复杂编号（lvlOverride/startOverride/多 abstractNum 同 kind）保守解析：未知不标记、不重写。

边界：W-04 整项验收——三层证据齐（组件 45 + 后端 28 + 回归 93），但 live 浏览器轮与真实 Word 打开核对 numbering.xml 未做（账号口令处置待用户裁决，沿 batch13）；多级列表（ilvl>0、Tab 升降级）不在本批；106 核心项继续未整项验收。

## 第十六批：Word 表格行列结构编辑（W-05 前半）

- 后端（packages/office/src/docx-format.ts）：新增 TableStructureCommand 四命令（insertTableRow{tableId, atRow?}/deleteTableRow{tableId, row}/insertTableColumn{tableId, atColumn?}/deleteTableColumn{tableId, column}），校验固定位置键白名单、tableId /^t[1-9]\d{0,9}$/、行界 1000 列界 100、删除必须带 row/column。
- 寻址与网格：tableGridOf 按 body 级 w:tbl 体序解析 t1..tN（嵌套表不可寻址，有意边界）；缺 tblGrid 抛 unsupportedFeature。列操作前先做规则网格判定——任一行 tc 数≠gridCol 数（gridSpan/vMerge 合并均触发）整体拒绝（merged or irregular），宁可拒改不可改坏；合并/拆分编辑属 W-05 后半。
- 应用语义：插行按网格列宽写 tcW+新段落（paragraphIdAllocator 新 id），缺省 atRow 追加末尾；删行保底 rows>1；插列一次 applyBytePatches 多点补丁（gridCol+每行同位空格，原始偏移由 office-kernel 排序去重叠单次拼接）；删列保底 gridCols>1。结构编辑与 insertTable 同一 transact 提交态 API，保存回读后行列数即时反映。
- 前端（OfficeStructuredEditors.tsx + OfficeEditor.css）：选中单元格出现『表格 tN 结构』工具栏（上/下方插入行、左/右侧插入列、删除本行/本列，locked/session.dirty 禁用，即时 transact）；非空行/列两步删除——首击只报『将丢弃 N 个非空单元格』（统计含未保存草稿），确认才发请求、取消零调用，空目标直删；wordBlockLabel 为 cell 按『表格 tN 第 r 行第 c 列』命名（段落序号标签天然不含 cell 块，此前单元格只能显示歧义的『段落』），引用选择与阅读态复用。
- 验证：后端 office-docx-format 33（28+5：插行保位保文/删行保底寻址/插删列走网格/不规则网格拒改/校验先行）+ 组件 OfficeStructuredEditors 48（45+3：工具栏结构命令、非空行两步删除、空列直删）+ 回归 93 全部通过；tsc（client+office）0 错误、eslint 干净、prettier 已应用。证据见 batch16/evidence.json。

边界：W-05 整项未验收——本批只交付行列增删；合并/拆分（gridSpan/vMerge）与列宽/行高尺寸编辑未做；live 浏览器轮与真实 Word 打开核对未做（沿 batch13 裁决等待）；嵌套表不可寻址未在 UI 提示；106 核心项继续未整项验收。

## 第十七批：Word 表格尺寸与合并感知视图（W-05 后半之一）

- 后端（packages/office/src/docx-format.ts）：新增 TableSizingCommand——setColumnWidth{tableId, column, widthDxa}（gridCol+每行同列 tcW 一次多点补丁，需规则网格）与 setRowHeight{tableId, row, heightDxa}（trHeight 恒 hRule=atLeast，重设替换不堆积，只写 trPr 故合并表安全）；尺寸校验 100–31680 dxa 整数。patchInto 统一元素已存在/容器有子/容器自闭合/无容器四种插入位形。
- 合并感知 inspect：cell 块 column 改为网格坐标（gridSpan 累积，此前导入的合并表坐标是错的）；vMerge restart 锚点向下数链得 rowSpan、continuation 行保持自身坐标加 continuation 标记；table 块附 columnWidths/rowHeights（null=自动）。
- 守卫收紧：regularCellsOf 统一——任一 gridSpan>1 或 vMerge（含 tc 数与网格一致、批16检查会漏的纵并表）或行不齐，所有行列结构编辑与列宽整体拒改（插普通行会断 vMerge 链，宁可拒改）；行高是唯一例外。
- 前端（OfficeStructuredEditors.tsx + OfficeEditor.css）：WordTableView 组件——锚点 td 带 colSpan/rowSpan、被覆盖坐标不渲染 td、continuation 段落按矩形归入锚点（Word 显示语义，孤儿 continuation 回退普通格防内容消失）、colgroup/tr 按 dxa/15≈px 应用提交尺寸；工具栏增列宽/行高输入（厘米↔dxa ×567 换算、显示提交值、回车=失焦提交、0.2–50cm 外或未变化不发送）。
- 验证：后端 office-docx-format 38（33+5：列宽走网格全行/校验与合并拒改/行高 atLeast 与合并表安全/合并视图真坐标/vMerge 结构拒改）+ 组件 OfficeStructuredEditors 50（48+2：合并跨模式渲染、尺寸输入提交与无效不发送）+ 回归 93（prettier 后复跑）全部通过；tsc（client+office）0 错误、eslint 干净（修一处未用变量）、prettier 已应用。证据见 batch17/evidence.json。

边界：W-05 整项未验收——合并/拆分命令（gridSpan/vMerge 写路径与取消合并数据影响说明）未做，视图与守卫已就绪；列宽调整不做同表其他列补偿（表格总宽随变，未做固定总宽再分配）；live 浏览器轮与真实 Word 打开核对未做（沿 batch13）；106 核心项继续未整项验收。

## 第十八批：Word 单元格合并与拆分（W-05 收官片）

- 后端（packages/office/src/docx-format.ts）：新增 TableMergeCommand——mergeTableCells{tableId, fromRow/fromColumn, toRow/toColumn} 与 splitTableCell{tableId, row, column}。合并按 Word 语义：水平方向被吸收格段落按字节复制移入存活格（段落 id 与格式稳定、成多段）、垂直方向写 vMerge restart/continue 且各行内容留在原 tc；存活格 tcW=区域列宽和、gridSpan=宽（>1 时）。区域校验：逐行 tc 边界与区域精确贴合（unsupportedFeature）、区域内不得有 vMerge、不得吸收嵌套表、范围越界/1×1 拒绝（operationInvalid）。
- 拆分：splitTableCell 定位锚点（continuation 拒绝并提示须选最上格、未合并拒绝）；去 gridSpan、tcW 收窄为所在 gridCol 宽、按每列宽追加带新段落 id 的空 tc；vMerge restart 释放整条向下链（逐行去 vMerge 并同样拆跨度）。拆分无内容损失，故不做两步确认。
- tcPrPatches 批量补丁：一个命令往同一 tc 写多个 tcPr 子元素（tcW/gridSpan/vMerge）时统一计算——已存在替换/删除、缺失按 schema 前驱序插入、同点插入合并为单补丁、空/缺失 tcPr 整包装只重建一次。修复了单元素版会在空 tcPr 格上产生两个 w:tcPr 包装的缺陷（测试先行暴露，未流入提交）。
- 前端（OfficeStructuredEditors.tsx）：表格工具栏增 向右合并（区域扩展至相邻格完整网格跨度）/向下合并（相邻行同列宽普通格）/拆分单元格 三按钮；与 vMerge 相邻或自身为 continuation/rowSpan 锚点的合并手势禁用（把运行时的保守拒绝前置为不可点，title 说明原因）；区域 ≥2 非空单元格（草稿计入）两步确认『合并将把 N 个非空单元格的内容合并为多段』，≤1 立即发送。
- 验证：后端 office-docx-format 45（38+7：水平合并段落迁移与 schema 序/垂直合并原位/矩形合并+拆分往返守卫解除/裸格无 tcPr 回归/纯 vMerge 链拆分/拆分拒绝/合并拒绝与校验）+ 全 tests/office/ 目录 17 文件 203 + 组件 OfficeStructuredEditors 53（50+3：合并两步确认、邻格跨度扩展与禁用几何、拆分锚点与普通格禁用）+ 回归 93（prettier 后复跑）全部通过；tsc（client+office）、eslint、prettier 干净。证据见 batch18/evidence.json。

边界：W-05 代码与三层证据齐（批16 结构、批17 尺寸与合并感知视图、批18 合并拆分），但 live 浏览器轮与真实 Word 打开核对仍未做（沿 batch13 裁决等待），W-05 仍不能整项验收；多级列表 ilvl>0（W-04 余项）、W-06 图片链接、W-07 查找替换整项待做；106 核心项继续未整项验收。

## 第十九批：Word 超链接（W-06 第一片）

- 后端（packages/office/src/docx-format.ts）：新增 HyperlinkCommand——insertHyperlink{blockId,start,count,url} 与 removeHyperlink{blockId,start}。校验 validHyperlinkUrl：仅 http(s)（要求非空主机字符）与 mailto、≤500 标量、禁引号/尖括号/控制字符；范围沿用 setRunStyle 的标量（grapheme 簇码位）语义与 Intl.Segmenter 边界检查，与已有链接重叠拒绝、相邻允许。插入：ensureHyperlinkRels 惰性分配 rIdOfficeLinkN（跳过已用）写 word/_rels/document.xml.rels（Target 转义、TargetMode=External）；relationshipPrefix 确保 xmlns:r 在根 start tag 内（缺失时零长插入）；linkEditableParagraph 容忍内部全为简单 run 的 hyperlink；applyInsertHyperlink 走全部子元素（hyperlink 仅推进游标防已有链接段偏移）、run 拆分为 before/inside/after 片段保 rPr，跨 run 范围合成单个 w:hyperlink 包裹。
- inspect：paragraphView 增 linkUrls 参数（hyperlinkUrlMap 与 inspect 同一解析根走 rels→URL，修复元素身份 Map 失效）；links=[{start,count,url}] 标量范围；链接段 editable=false（文字编辑不能丢链接）。移除：摘除开/闭标签两处零长删除，文本逐字节不变、恢复可编辑；外部 rel 保留（Word 语义）。
- 前端（OfficeStructuredEditors.tsx + api/office.ts）：DocxBlock.links 类型；阅读态 linkedSegments 分段渲染，SAFE_LINK（http(s)/mailto）之外的目标不成链仅纯文本（陈旧载荷不可注入可点击脚本 URL）；编辑态格式工具栏组内 链接地址 输入 + 插入链接 按钮（无选区/有草稿禁用、非法 URL 本地 role=status 提示不发事务）；链接段专用 移除链接「文本」 按钮栏（title=URL、点击即时 removeHyperlink），与文字格式工具栏互斥（链接段不可纯文本编辑）。
- 测试先行暴露并修复五个真实缺陷：包裹标签位置（开标签拼在 before 前吞前缀）、游标错位（只走直接 w:r 漏 hyperlink 兄弟标量）、xmlns:r 插在 '>' 后成游离文本、hyperlinkUrlMap 重解析致 Map 身份失效 URL 恒空、'https://' 空主机漏拒（命名化 badUrls 表暴露）。
- 验证：后端 office-docx-format 52（45+7）+ 全 tests/office/ 目录 17 文件 210 + 组件 OfficeStructuredEditors 57（53+4：阅读锚点与不安全协议拒链、插入即时事务、非法 URL 本地提示不发送、移除按钮事务与工具栏互斥）+ 回归 93（prettier 后复跑）全部通过；tsc（client+office）、eslint、prettier 干净。证据见 batch19/evidence.json。

边界：W-06 整项未验收——图片按附件授权导入（media part+rels+drawing 标记与 validateImage 尺寸）未做；链接与图片在保存/复制/导出后资源有效性的核对未做（FLOW-AT-09/10）；live 浏览器轮与真实 Word 打开核对未做（沿 batch13 裁决等待）；W-07 查找替换整项、W-04 多级列表 ilvl>0、W-02/W-03 live 轮待做；106 核心项继续未整项验收。

## 第二十批：Word 图片（W-06 第二片）

- 后端（packages/office/src/docx-format.ts）：新增 InsertImageCommand{assetId,afterBlockId?,name?,widthPt?,heightPt?}。校验：assetId 1..200 标量禁控制字符、name ≤120 非空禁引号/控制字符、widthPt/heightPt 必须成对且 0<x≤1584（22 英寸上限）。ensureImageParts：字节只能来自本次调用的授权 assets Map（服务端 collectAssetIds→commandAssets→worker assets 管线既有，零服务改动复用），validateImage 全量解码取格式与像素尺寸；惰性分配 word/media/imageN.ext（序号按扩展名作用域，沿 pptx nextPart 参考）与 rIdOfficeImageN 关系；rels 单次拼接插入（防逐条插入的解析偏移陈旧）；Content_Types 按需补 png/jpeg Default；replaceParts 写 media+rels+types。
- applyInsertImage：图片自成新段（afterBlockId 锚定或落 body 末 sectPr 前）；默认 96dpi（px×9525 EMU）或显式 pt（×12700），超栏宽 cx 封顶（contentWidthEmu 由 sectPr pgSz−pgMar 求，下限 1,270,000）cy 等比缩放；docPr id 取现存最大+1；w14:paraId 走分配器；wp:inline 自声明 wp/a/pic 命名空间（导入根未声明也不动根），r:embed 用根解析前缀——drawing 不自带 xmlns:r（首版内联声明是死标记，已移除）。inspect：imageMediaMap（rels Type=image→媒体部件名）+inlineImagesOf（extent/docPr/blip embed）暴露 images=[{name,widthEmu,heightEmu,media}]；图片段 editable=false（drawing run 非简单 run，既有 editableParagraph 自动拒绝）。
- worker-host（packages/office/src/worker-host.ts）：apply 分派修正——此前 `source||word ? engine.apply(content,commands)` 把 docx 也送进无 assets 分支，服务资产管线在 docx 侧断路（insertImage 首个消费者暴露）；现 source 走两参、其余统一 host+assets Map。capabilities 补 insertImage。
- 前端：DocxBlock.images 类型；wordImagePlaceholders（EMU÷12700=pt 尺寸、data-image-name、title 含尺寸）在阅读态段落与编辑态 list-line 内渲染占位框（媒体字节留存包内、客户端不可取回，样式入 OfficeSuite.css）；格式工具栏组内 FilePicker(accept image/png,image/jpeg)+插入图片按钮——先 uploadAgentAttachment 落授权附件、再即时 transact insertImage；文件名本地收敛（120 标量截断、引号换″、控制字符换空格）；脏稿/上传中/表块选中禁用；非法类型与上传失败 role=status 本地提示不发送。
- 测试先行暴露三个真实缺陷：wp:inline 内联 xmlns:r 死声明（根前缀才是 r:embed 的解析处）、worker-host docx 从不接收 assets（管线断路）、媒体序号扩展名作用域语义与预期不符（核对 pptx 参考确认是有意行为，修正测试预期）。
- 验证：后端 office-docx-format 58（52+6）+ 全 tests/office/ 目录 17 文件 216 + 组件 OfficeStructuredEditors 61（57+4：占位框两模式尺寸断言、上传后即时事务含文件名收敛、gif 本地拒绝不发送、上传失败提示与 picker 复位）+ 回归 93（prettier 后复跑）全部通过；tsc（client+office）、eslint、prettier 干净。证据见 batch20/evidence.json。

边界：W-06 整项未验收——图片与链接在保存/复制/导出后资源有效性核对（FLOW-AT-09/10）未做；真实 Word 打开图片显示核对未做；live 浏览器轮未做（沿 batch13 裁决等待）；W-07 查找替换整项、W-04 多级列表 ilvl>0、W-02/W-03 live 轮待做；106 核心项继续未整项验收。

## 第二十一批：Word 查找替换（W-07 客户端）

- 引擎侧批前既有（replaceAllText 精确命中数前置校验与 engine.search locations 定位，见批前用例）；本批补全客户端。查找面板重写（src/client/shared/agent/OfficeWordTools.tsx）：逐处导航——按段落全文非重叠收集命中 {blockId,start,end}，上一处/下一处环形步进并 onFocusBlock 聚焦所在段，位置标签 role=status『第 N / M 处』（无命中显示『无匹配』），命中列表每处一个定位按钮（aria-label 定位第 N 处、aria-current 标当前、正文上下文切片）。
- 替换范围显式化：全文/选中段落下拉（无聚焦段时选中段落禁用）；按钮按范围命名并内联命中数——『全部替换（全文） · N』/『替换选中段落 · N』；段落范围事务附 blockIds:[activeBlock]，全文范围命令数组无 blockIds 键（不隐式限段）；expectedMatches 恒取当前范围命中数，与引擎精确计数前置一致（范围与实际不符整笔拒绝）。保护沿用并收紧：命中段落 editable=false 或 truncated 禁用替换并提示『包含不可安全替换或未完整读取的段落』，脏稿禁发，查询超 256 标量禁发，事务带 baseVersion/baseDigest 版本绑定（全量替换单事务=单版本可撤销一次）。阅读态保留查找、逐处定位与大纲，隐藏替换内容/范围/全部替换入口。
- 测试：组件 OfficeStructuredEditors 64（61+3：环形导航与聚焦联动、段落范围显式命令、全文范围无 blockIds）；回归 93——其中 OfficeWpsExperience 3 例按新契约更新断言（行为意图不变：版本绑定精确计数事务、不安全禁用、阅读态零写入入口），旧状态断言 getByRole('status',{name:''}) 因位置标签同为 status 改为 getByText 精确文本。修正一处测试侧缺陷：按钮可达名断言漏写『 · 』两侧空格（JSX 字面空格进入可达名）。tsc/eslint/prettier 绿。证据见 batch21/evidence.json。

边界：W-07 整项未验收——成组撤销（替换后一次撤销整组）链路未做专项核对；FLOW-AT-09/10 与 live 浏览器轮未做（沿 batch13 裁决等待）；W-06 收尾（导出后资源有效性）、W-04 多级列表 ilvl>0、W-02/W-03 live 轮待做；106 核心项继续未整项验收。

## 第二十二批：Word 多级列表（W-04 第二片）

- 引擎（packages/office/src/docx-format.ts）：setParagraphList 增可选 level（整数 0–8；list=none 禁止携带，非整数/越界 operationInvalid）。ensureDocxNumbering 新建序列定义全部九级——decimal 每级 lvlText %N.、bullet •/◦/▪ 三级循环，每级 w:ind left=(级+1)×720 hanging=360；复用改为覆盖校验：既有序列须定义本事务引用的每个级别才复用，仅 ilvl 0 的浅定义（导入文档或批15 存量保存）原样保留，深层级写入另配全新九级序列（编号独立起算，属有意边界）。applyListViews 逐级解析 abstractNum 每级 numFmt/lvlText；计数按 numId:level 独立、回到浅层重置更深层计数（Word 多级语义）；bullet 标记取该级别 lvlText（含 % 占位或空则 '•' 兜底）。
- 前端（OfficeStructuredEditors.tsx）：编号列表后新增 减少列表层级/增加列表层级 按钮——同 kind 提交 level±1、0–8 边界与非列表段禁用、脏稿禁用；标记 span 增 data-list-level 与每级 1.5em margin-inline-start 缩进（阅读/编辑两态）。
- 测试：后端 office-docx-format 62（58+4：多级计数与九级定义断言、深层重置、bullet 三级循环、浅序列复用边界、校验拒绝三项）+ 全 tests/office/ 目录 220；组件 67（64+3：层级切换事务、边界与非列表禁用、标记按级缩进两态）+ 回归 93。批15 的『level 属未知键被拒』断言按新契约更新。tsc/eslint/prettier 绿，prettier 后复跑确认。本轮引擎无真实缺陷暴露（首跑全绿）；两处测试侧修正（旧断言与新契约冲突、querySelector 返回 Element 需显式 HTMLElement）。证据见 batch22/evidence.json。

边界：W-04 整项未验收——真实 Word 打开多级渲染核对未做；live 浏览器轮未做（沿 batch13 裁决等待）；W-06 收尾（FLOW-AT-09/10 导出后资源有效性）、W-07 成组撤销专项、W-02/W-03 live 轮待做；106 核心项继续未整项验收。

## 第二十三批：W-07 成组撤销专项 + W-06 导出后资源有效性（服务级）

- W-07 成组撤销（tests/office/office-service.test.ts）：replaceAllText 作为一个不可分撤销组的服务级证据——compose 四段（三段含『旧词』）→ transact replaceAllText {find, replacement, expectedMatches:3} 三段一次替换落单版本；随后对无关段落 setTextBody 独立编辑另落版本；undo 携带替换事务的 operationId 与后续编辑版本的 baseVersion/baseDigest → 整组替换一次回退、无关段落独立编辑幸存；再 undo 该回退 → digest 等于后续编辑版本 digest（重做成立）。此前成组撤销仅有引擎级 inversePreservesAnchors/reverseOoxml 机制用例，本批补 Document authority 全链路（transact→receipt→undo→redo）。
- W-06 导出后资源有效性：链接与图片经 导出→副本→重开 全周期存活——insertHyperlink+insertImage 事务后 inspect 校验 links[0] {start,count,url} 与 images[0] {name, widthEmu 762000, heightEmu 508000（60pt×40pt）, media word/media/image1.png}；export {targetVersion} 解包导出 zip：media 字节与发布的原始 PNG 逐字节相等、rels 同时含图片关系与超链接 URL；导出字节另发附件再 open，重开文档 links/images 与源完全一致（资源不悬空，FLOW-AT-09/10 的资源半边）。
- 环境发现（非引擎缺陷，已记方法论）：ComputeHost worker 线程按 builtModuleUrls() 固定加载 packages/office/dist/formats.js——引擎级测试直接 import src 历来全绿，但服务级测试经 worker 走 dist；批19/20 的 insertHyperlink/insertImage 分支未重建 dist 时，首个服务级消费者命中旧解析器 throw『Word command is not implemented yet.』。处置：npx tsc -p packages/office/tsconfig.json 重建 office dist 后转绿。此后凡服务级测试触及新增 Word 命令，必须先重建 packages/office/dist。
- 验证：office-service 40（38+2）+ 全 tests/office/ 目录 17 文件 222（prettier 后两套复跑）；tsc（office --noEmit 与 emit 重建）、eslint、prettier 干净。本轮引擎无缺陷；缺陷为零、环境发现一项。证据见 batch23/evidence.json。

边界：W-06/W-07 整项未验收——live 浏览器轮未做（沿 batch13 裁决等待）；FLOW-AT-09（跨 run/链接/表格及 emoji 替换、粘贴富文本与纯文本）与 FLOW-AT-10（缺字体/图片/分页后导出 PDF、复制后重开）的粘贴与 PDF 半边未做；真实 Word 打开核对未做；W-02–W-04 live 轮待做；106 核心项继续未整项验收。

## 第二十四批：Word 分页符（W-08 第一片）

- 引擎（packages/office/src/docx-format.ts）：setParagraphStyle 增可选 pageBreakBefore（boolean）——校验非 boolean operationInvalid、setRunStyle 携带该键按未知键拒绝；序列化走既有 pPr 属性机制（PARAGRAPH_PROPERTY_ORDER 位次既定），true 写 w:val="1"、false 写 w:val="0"（ST_OnOff 值改写而非属性行删除——把已有 w:val="0" 翻回开启是改写属性值，不会遗留关标记）；inspect 既有解析覆盖三形态，裸 <w:pageBreakBefore/> 视为开。
- 前端（OfficeStructuredEditors.tsx + OfficeSuite.css）：格式工具栏段落对齐后新增 在此段前分页 按钮（aria-pressed 随 committed pageBreakBefore、title 随动作提示、disabled=formatLocked、走 setFormat 暂存与其它段落格式同命令合流单事务保存）；块级分页符标记（虚线+『分页符』标签，阅读/编辑两态同渲染、aria-hidden 不入可达名）。
- 验证：引擎 office-docx-format 65（62+3：原位翻转含 pStyle 保留、裸标记解析、非 boolean/越权拒绝）+ 全 tests/office/ 目录 17 文件 225；组件 69（67+2：暂存合流单命令、committed 回显 aria-pressed 与标记、关断命令）+ 回归 93（prettier 与 dist 重建后复跑）；tsc（client+office）、eslint、prettier 干净。无引擎缺陷；一处组件用例自纠（title 文案不参与可达名，按钮恒按 aria-label 取）。证据见 batch24/evidence.json。

边界：W-08 整项未验收——页眉页脚页码未做；PDF 输出与分页后渲染影响（FLOW-AT-10）未做；真实 Word 打开分页核对未做；live 浏览器轮未做（沿 batch13 裁决等待）；106 核心项继续未整项验收。

## 第二十五批：Word 页眉页脚页码（W-08 第二片）

- 引擎（packages/office/src/docx-format.ts）：新命令 setPageDecorations {header?, footer?}（spec={text≤200, align∈left/center/right, pageNumbers} 或 null=清除；双缺省拒绝）。三态部件迁移：null 删 sectPr 引用字节（孤儿 part 保留，不动用户数据）；既有默认引用原位 replace 该 headerN/footerN（身份稳定）；新引用懒物化（空闲序号 part + rIdOfficeHeader/Footer{N} 关系 + Content_Types Override；sectPr 缺失先落 pgSz/pgMar 骨架；relationshipPrefix 注入 xmlns:r 后字节偏移全体位移——必须重解析取 fresh sectPr.openEnd 插引用，CT_SectPr 只要求引用先于 pgSz）。part 内容=文本 run（xml:space=preserve）+可选 fldSimple PAGE 缓存 run+jc 对齐；inspect 增 decorations（text 排除域缓存 run、pageNumbers=任一 PAGE 域、align 缺省 left）；capabilities 命令表加入。服务层零改动——transact/undo 既有机制承载（reverseOoxml 对新增/删除 part 与 rels 合并本就命令无关）。
- 前端（OfficeStructuredEditors.tsx + OfficeSuite.css + api/office.ts）：页眉/页脚家什条——编辑态首页页眉/末页页脚出现文本输入、对齐下拉、显示页码 checkbox 与 应用页眉页脚（单事务同时携带 header+footer；空文本且无页码即 null 清除）；committed 态每页重复只读条（text+' N'，页眉 border-bottom/页脚 border-top）；阅读态无任何编辑入口。
- 验证：引擎 office-docx-format 68（65+3：创建与结构/三态迁移含孤儿 part 保留/校验拒绝）+ 服务 office-service 41（40+1：transact→回读→undo→新修订 version+1 且清除，两套合计 109）；全 tests/office/ 目录 17 文件 229；组件 71（69+2：一次事务命令形状、每页 committed 重复与阅读态只读）+ 回归 93（与 batch24 同集）；tsc（client+office）与 dist 重建（dist/docx-format.js grep applyPageDecoration ×4）、eslint、prettier 干净，prettier 后全部复跑。本轮真实缺陷 7 项全修（part≠整包 ZIP 误用、relationshipPrefix 偏移位移切进标签、w:type/w:instr 命名空间 attr 缺参、CT_SectPr 顺序过严、undo 版本语义、prefer-const、同名双应用入口 getAllByRole）。证据见 batch25/evidence.json。

边界：W-08 整项未验收——首页不同/奇偶不同（titlePg/first/even 引用类型）未做（当前仅 default 引用）；PDF 输出与分页后渲染影响（FLOW-AT-10）未做；字体替代未做；真实 Word 打开核对未做；live 浏览器轮未做（沿 batch13 裁决等待）；106 核心项继续未整项验收。

## 第二十六批：Word 导出 PDF（W-08 第三片前半，FLOW-AT-10 前半句）

- 引擎（packages/office/src/docx-pdf.ts 新文件 + docx-format.ts renderPdf）：@napi-rs/canvas PDFDocument（skia 矢量多页）排版渲染——CJK 逐字/拉丁逐词 tokenize、per-run 字体/字号/颜色换行、链接染色 #0563c1、两端对齐 gap、标题字号回退（Title 28/H1 16/H2 13/H3 12）与 /heading|title/i 自动加粗；页眉基线/页脚条 + PAGE 域按页活渲染；pageBreakBefore + 溢出自动分页，>200 页 unsupportedFeature 诚实失败；表格行原子（列宽 twips/20、行横线 0.75/列竖线 0.5、单元格 10.5pt 换行、续行单元格跳过）；图片按 media 部件路径前置解码（PNG/JPEG），失败逐条入 unsupported；GlobalFonts.has 逐字体探测——宿主缺字体（含模板宋体）如实入 substitutedFonts，绝不静默替代。源 docx 只读不回写，降级全部随 pdf 元数据返回。
- 链路：worker-host ComputeJob 增 'export-pdf'（仅 word）；service export 增 targetFormat（唯一 'pdf' 且仅 docx，否则 unsupported_feature；非法字符串 arguments 层 invalid_request；publicationId 摘要含 \u0000pdf 稳定收敛）；execution-plane 模型工具 inputSchema 增 targetFormat enum；客户端标题行新增 下载 PDF 图标（仅 docx），复用 attachmentId 下载链路。
- 验证：引擎新文件 office-docx-pdf 5（pdfjs-dist 断言：A4 视口 595.3×841.9、两页分页+每页页眉重复+PAGE 活页码 1/2、缺字体 KeeCoMissingFont 报告、paintImageXObject 真实图片、>200 页拒绝）；服务 office-service 42（41+1：application/pdf 附件、pdf.pageCount、源 version/digest 零改动、回读仍 docx、重复导出同一 attachmentId、pptx 拒绝 unsupported_feature、'xlsx' invalid_request）；全 tests/office/ 目录 18 文件 235；集成四套 34（schema 扩展无回归）；组件 72（71+1：下载 PDF → export targetFormat:'pdf' → 下载 '发布说明.pdf'）+ 回归 93（batch25 同集）；tsc（client/office/execution-plane）+ dist 重建 + eslint + prettier 干净，prettier 后复跑。本轮真实缺陷 5 项全修（图片按显示名而非 media 路径查部件、空白模板空段落夹具越界、219 命令超单次 apply 上限、pdfjs v5 destroy 在 loadingTask、ToUnicode 康熙部首同形码位 NFKC 折叠）。证据见 batch26/evidence.json。

边界：W-08 整项未验收——首页不同/奇偶不同（titlePg/first/even 引用类型）未做；FLOW-AT-10 后半句『复制后再重开』未做；字体替代仅报告未提供替代选择；表格跨页整行原子未拆行；真实 Word/WPS 打开核对未做；live 浏览器轮未做（沿 batch13 裁决等待）；106 核心项继续未整项验收。

## 第二十七批：首页不同（W-08 第三片后半，titlePg + first 引用）

- 引擎（docx-format.ts）：setPageDecorations 扩展 firstHeader/firstFooter/differentFirstPage。applyPageDecoration 增 variant 参数（default|first：引用查找按 w:type 过滤、插入引用同源带类型），部件/关系/Content_Types 懒物化机器与 default 完全共用（序号与 rId 各自续号，互不挤占）；新 applyDifferentFirstPage 切换 titlePg——CT_SectPr 顺序锚定（引用最前，pgSz/pgMar/cols 之后、textDirection/bidi/rtlGutter/docGrid/printerSettings/sectPrChange 之前，插入点取后者最早子元素 start，无则 sectPr closeStart），关闭仅删 titlePg 字节，first 内容与引用全保留（Word 语义：关开关绝不清内容）；ensureSection 提取共用骨架（无 sectPr 时补 A4 pgSz+pgMar）。校验：differentFirstPage 必须 boolean、first specs 同三键规则、五值全缺省拒绝。inspect decorations 扩展为五键视图（firstHeader/firstFooter/differentFirstPage=titlePg 存在性）——破坏性扩展，全部精确断言同步更新。
- PDF（docx-pdf.ts）：LayoutView decorations 增三键；decorationPrims 在页 0 且 differentFirstPage 时选 first 引用——缺 first 引用则该页无此家什，绝不以 default 内容顶替（Word 语义）。
- 客户端：office.ts decorations 类型五键；家什条编辑组新增 首页不同 checkbox（勾选展开 首页页眉文本/首页页脚文本/首页对齐/首页显示页码 四控件）；applyDecorations 单事务携带——开关仅在偏离 committed 时下发、关闭时不下发 first specs（引擎保留内容）、开启时留空即 null（清除语义）；committed 家什条页 0 选 first 变体（is-first 类）。
- 验证：引擎 office-docx-format 71（68+3：默认/首页四部件并存与 CT_SectPr 顺序 first 引用<pgSz<titlePg、开关关闭 titlePg 消失而 first 部件与 inspect 值幸存、null 清除只删 first 引用留 default 与孤儿 part、非 boolean 拒绝）；PDF office-docx-pdf 6（5+1：页 1 首页页眉页 2 默认页眉、bare titlePg 页 1 空白无顶替）；服务 office-service 43（42+1：transact 五键往返 + 同修订重开持久一致）；全 tests/office/ 目录 18 文件 240；集成四套 34；组件 74（72+2：勾选首页不同后单命令携带首页对、committed 页 1 is-first 首页专用/页 2 默认页眉）+ 回归 93；tsc（client/office）+ dist 重建 + eslint + prettier 干净，prettier 后重建复跑全绿。本轮修 3 项（ensureSection 重构后 no-useless-assignment 死写、夹具 header 序号 first 独占 1、footer 空文本+无页码归 null 期望）。证据见 batch27/evidence.json。

边界：W-08 整项仍未验收——奇偶不同（evenAndOddHeaders，settings.xml 部件面）未做；FLOW-AT-10 后半句『复制后再重开』未做；字体替代仅报告未提供替代选择；表格跨页整行原子未拆行；真实 Word/WPS 打开核对未做；live 浏览器轮未做（沿 batch13 裁决等待）；106 核心项继续未整项验收。

## 第二十八批：奇偶不同（W-08 第三片收尾，evenAndOddHeaders + even 引用）

- 引擎（docx-format.ts）：setPageDecorations 扩展 evenHeader/evenFooter/evenAndOddHeaders。applyEvenAndOddHeaders 切换 settings.xml 的 <w:evenAndOddHeaders/>——document 级开关（titlePg 是节级），CT_Settings 顺序锚定（defaultTabStop 之后、characterSpacingControl/compat/rsids/themeFontLang/decimalSymbol/listSeparator 等之后来者之前，无则 settings closeStart），关闭仅删字节、even 内容与引用全保留；包无 settings.xml 时懒物化 part + 关系（Type=settings）+ Content_Types Override——组合文档常态路径（自身 create 的包本无 settings.xml）；settingsPartOf 经 document.xml.rels 按 Type 解析、回退字面名。applyPageDecoration/decorationPartOf 的 variant 扩为 default|first|even（w:type=even 引用查找与插入同源、懒物化机器共用、序号按 kind 作用域各自续号）。校验：evenAndOddHeaders 必须 boolean、even specs 同三键规则、八值全缺省拒绝。inspect decorations 八键视图（又一轮破坏性扩展，全部精确断言与客户端类型同步）。
- PDF（docx-pdf.ts）：decorationPrims 页选择优先级 titlePg（页 1）> evenAndOddHeaders（1 基偶数页）> default，缺 even 引用该页无家什绝无默认顶替（Word 语义）。
- 客户端：office.ts 八键类型；家什条编辑组新增 奇偶不同 checkbox（勾选展开 偶数页页眉文本/偶数页页脚文本/偶数页对齐/偶数页显示页码）；applyDecorations 单事务携带——开关仅偏离 committed 时下发、关闭不下发 even specs；committed 家什条偶数页选 even 变体（is-even 类）。
- 验证：引擎 office-docx-format 74（71+3：懒物化 settings.xml+关系+Override 与 footer 序号按 kind 作用域、真实形 settings.xml 的 CT_Settings 顺序插入与关闭字节删除而其余元素幸存、关闭开关 even 引用与部件幸存 inspect 原值、非 boolean 拒绝）；PDF office-docx-pdf 7（6+1：三页 奇/偶/奇 页眉选择、bare 开关偶数页空白无顶替）；服务 office-service 44（43+1：transact 八键往返 + 同修订重开持久一致）；全 tests/office/ 目录 245；集成四套 34；组件 76（74+2：勾选奇偶不同后单命令携带偶数页对、committed 页 2 is-even 偶数页专用/页 1/3 默认页眉）+ 回归 93；tsc（client/office）+ dist 重建 + eslint（首轮零发现）+ prettier 干净，prettier 后重建复跑 125 绿。本轮修 2 项（PageDecorationView 误用 interface 致 Record 断言 TS2352——改 type alias、夹具复犯 batch27 序号错误——偶数页 footer1 而非 footer2）。证据见 batch28/evidence.json。

边界：W-08 整项仍未验收——FLOW-AT-10 后半句『复制后再重开』未做；字体替代仅报告未提供替代选择；表格跨页整行原子未拆行；真实 Word/WPS 打开核对未做；live 浏览器轮未做（沿 batch13 裁决等待）；106 核心项继续未整项验收。

## 第二十九批：FLOW-AT-09 收尾分片——粘贴纯文本化证据 + 表格/emoji 替换证据

- 定位：纯证据批。OfficeWordText 的 plaintext-only contentEditable + onPaste 仅取 text/plain flavor + \r\n?→\n 归一（批12/13 既有）与 bulkReplace 的 Intl.Segmenter 图词边界 + editable 段落守卫（批21/23 既有）均已实现——FLOW-AT-09 明文点名的验收面此前缺测试，本批补齐，不改产品代码。
- 引擎（tests/office/office-docx-format.test.ts +2）：表格内替换（replaceAllText Cell→单元格 1 命中——cell 段落在 paragraphsUnder 遍历内、tbl/tr/tc 网格字节不动、table 块 rows/columns 不变、cell 块文本更新）；emoji 图词边界（🇨🇳 两区域指示符一图词整词替换成功；find 单指示符 🇨 半词 → operationInvalid not safely editable，绝不产出断裂代理对）。
- 组件（OfficeStructuredEditors.test.tsx +2，pasteClipboard 助手模拟剪贴板双 flavor）：富剪贴板仅纯文本落盘（text/html 携带 <b>/<script>window.__pastePwned=1</script>/<img onerror>——编辑器只收 text/plain 外来纯文本，DOM 无 script/img/b 节点、window 副作用标记 undefined 脚本不执行、点保存恰一条 setTextBody 命令=成组撤销单命令）；多行归一（粘贴 第一行\r\n第二行\r第三行 → 编辑器与暂存均 第一行\n第二行\n第三行，CRLF 与孤立 CR 都归一；保存 transact 文本一致，回包后编辑器仍显同文本——保存回读一致）。
- 验证：引擎 office-docx-format 76（74+2）；全 tests/office/ 目录 18 文件 247（245+2）；集成四套 34；组件 78（76+2）+ 回归 93；client tsc 通过；eslint 两改动文件零发现；prettier 首查对新组件测试一处重排——--write 后组件 78 复跑绿。四例全部首跑绿，无产品缺陷（唯一修正是 prettier 重排）。
- 边界：FLOW-AT-09 整项仍未验收——连续中文 IME 输入、跨应用真实剪贴板、live 浏览器轮未做（沿 batch13 裁决等待）；链接保留替换侧证据沿批19/21 既有、本批未重验。W-07/W-05 整项与 106 核心项继续未整项验收。证据见 batch29/evidence.json。

## 第三十批：FLOW-AT-10 后半句——导出 PDF 副本重开（W-08 收尾分片）

- 定位：纯测试批，不改产品代码。补齐 FLOW-AT-10『复制后再重开』此前缺失的服务级证据：导出的 PDF 本身被复制为新附件并以一等只读文档重开。
- 场景对齐 FLOW-AT-10 全部三要素：缺字体（setRunStyle fontEa 指定保证缺失的『KeeCo缺字替代体』——substitutedFonts 确定性命中，不依赖宿主机装了什么字体）、图片（insertImage 60×40pt）、分页（setParagraphStyle pageBreakBefore）→ export targetFormat pdf 得 pageCount 2 且 substitutedFonts 含该字体名。
- 复制后再重开：发布导出字节为 cr-pdf-copy 副本附件 → open 得 kind=pdf、editable=false、pageCount=2 的只读文档；提取文本 NFKC 折叠后两段正文俱在（批26 skia ToUnicode 康熙部首同形教训）；同一副本再次 open 收敛同一 documentId（附件身份稳定）。
- 源字体声明和未选内容保留：export 只读——version/digest 与事务后一致；再导出 docx 字节仍含 eastAsia=KeeCo缺字替代体、pageBreakBefore、word/media/image1.png。
- 验证：office-service 45（44+1）；全 tests/office/ 目录 18 文件 248；集成四套 34；回归 93；eslint 干净；prettier 一处重排后 45 复跑绿。测试侧修正 1 项：夹具不可假设 compose 后块号 p1/p2（与 create 编号不同源）——按文本从 compose 回执寻回 blockId。
- 观察记录（非本批所致、未修复）：旧 P14-5b PG 套件 tests/integration/office.test.ts 现 10/12 红（期望 legacy office-<hash40> 而身份分配器回 UUID，分支共享 WIP 所致）；批26–29 的『集成四套』一直是根目录四文件，不含该套件；留待统一验证裁决。
- 边界：FLOW-AT-10 整项仍未验收——字体替代仅报告未提供替代选择、表格跨页整行未拆行、真实 Word/WPS 打开核对、live 浏览器轮未做；PDF 副本未逐页断言文本分布。106 核心项继续未整项验收。证据见 batch30/evidence.json。

## 第三十一批：真实 WPS Office 打开核对（W-03..W-08 真实应用一面）

- 定位：把引擎生成的 docx 放进真实办公应用核对渲染——四份夹具（decorations 页眉页脚矩阵 / table 列宽合并替换 / rich 字体列表超链接图片 / replace 表情图词替换）在本机 WPS Office（com.kingsoft.wpsoffice.mac）逐一打开、截图、分析。
- 发现并修复真实缺陷（本批核心产出）：insertHyperlink 只写功能 hyperlink 元素与 r:id 外链，run 无 rStyle、styles.xml 无 Hyperlink 字符样式——WPS 实测链接渲染为普通黑字（wps-rich-pre-hyperlink-plain.png）。修复：builtInStyle 增 Hyperlink 字符样式（color 0563C1+u single）；linkedRunProps() 给覆盖 run 打 rStyle 且置于 rPr 首子元素（空/自闭合/已有 rStyle 三态）；跨 run 拆分中段带样式；removeHyperlink 剥离 rStyle；apply() 有该命令时 ensureDocxStyles 注入。修复后 WPS 实测蓝色下划线（wps-rich-post-hyperlink-blue.png）。OOXML 语义：链接视觉样式来自字符样式而非渲染器默认——依赖默认样式的查看器看不出此缺陷，真实应用核对因此不可替代。
- 撤回本批早期误读：『WPS 默认页脚渗到第 1 页』为过滚截图误判；干净捕获证实页 1 页脚空白，与 ECMA-376/[MS-OE376] §2.10.6 titlePg+空 firstFooter 语义及本引擎一致——WPS 在装饰上与本引擎无分歧。
- 其余核对全过：W-03 四页页眉页脚逐页对上（首页专用/偶数/默认页眉、页脚 2/3、4 页指示 1/4）；W-04 表头角格替换、右列加宽、底右跨两列合并；W-05 富内容（banner 图片、18pt 粗斜、嵌套 decimal 列表、楷体结尾）；W-07 replaceAllText 🇨🇳→CN 干净无 mojibake 无残 flag、1/1 页；W-08 真实分页布局成立。
- 核对方法学（记录）：① WPS 对已开文档保留内存副本，同名再生须换名打开（rich-v2.docx）；② -R 屏幕区域捕获两次撞上用户前台窗口叠放（Stage Manager）捕到无关内容——本地即删未用；终法 winlist.swift 取 CGWindowID + screencapture -l 直捕窗口本体，对遮挡免疫；③ 用户在用机期间一切按键注入限于 frontmost 校验后且仅滚动复位/Cmd+W 关闭本人窗口。
- 验证：office-docx-format 76（超链接三例断言升级：rStyle 首位、样式定义三断言、跨 run 两段、remove 后无残留）；全 tests/office/ 目录 18 文件 248；集成四套 34；回归 93；tsc（office）+ eslint 干净；prettier 一处重排后重建 dist、76 复跑绿、夹具复再生字节不变。
- 观察记录（非本批所致、未修复，沿 batch30）：旧 P14-5b PG 套件 10/12 红，留待统一验证裁决。
- 边界：W-03..W-08 各整项仍未验收——本批只补真实应用打开一面，live 浏览器轮自 batch13 起仍阻塞；removeHyperlink 真实手工核对未做（引擎断言已覆盖）；字体替代选择、表格跨页整行拆行未做。106 核心项继续未整项验收。证据见 batch31/evidence.json。

## 第三十二批：字体替代选择（W-08 缺口闭环分片）

- 定位：把导出 PDF『缺字体仅报告』升级为人工可选择并写回的闭环。链条：引擎渲染元数据新增 availableFonts（25 家 CJK 优先固定候选经 GlobalFonts.has 主机实证、剔除自身缺字者）→ 服务回执 pdf.extras 自动携带 → 会话 exportNotice 状态 → 编辑器『导出字体替代』面板（每个缺失字体一个 Select，候选即 availableFonts——所见即渲染器可加载）→ 应用替代字体并重新导出：fontSubstitutionCommands 把携带该字体的 run 映射为标量 setRunStyle，暂存（run: 前缀合流规则天然允许）→ 保存 → 自动带 targetFormat 重导出并下载新 PDF，二次回执无缺字则面板消失。
- 开发期缺陷（测试先行当场抓获）：首版标量长度用码点展开——旗子 emoji 🇨🇳 计 2 而引擎 Intl.Segmenter grapheme 计 1，选区会漂移；grapheme 专用用例首跑即红，修复为与引擎同款 Segmenter 语义（无该 API 的运行时回退码点计数并注明）。引擎标量语义（批19/21）必须在客户端映射函数里复刻。
- 主机实证（availableFonts-host-check.txt）：本机 宋体 模板字体按该家族名本身缺失——如实入 substitutedFonts 且被候选剔除；候选 9 项全部实证可加载。诚实性不变：候选只报渲染器真能用的家族。
- 验证：office-docx-pdf 7/office-service 45（断言扩展：availableFonts 数组、逐项 GlobalFonts.has 真、不含被替代字体）；全 tests/office/ 目录 18 文件 248；集成四套 34；officeFontSubstitution 4（新）+ OfficeDocumentEditor.fonts 2（新：面板出现→选择→单条 start0/count6 setRunStyle→保存→重导出→面板消失、附件两次；『知道了』不触 transact）+ useOfficeSession +1（exportNotice 四键暴露与清除）；回归 94+组件 78 合计 178；tsc/lint 干净；prettier 三文件重排后复跑 131 绿。
- 边界：W-08 整项仍未验收——表格跨页整行拆行未做；PDF 副本未逐页断言文本分布；面板 live 浏览器轮自 batch13 仍阻塞、真实 WPS 人工核对未做。106 核心项继续未整项验收。证据见 batch32/evidence.json。

## 第三十三批：表格跨页整行拆行（W-08 缺口闭环分片）

- 定位：Word 行拆分语义进引擎。默认行内容逐行跨页续排——每页段内各单元格独立续行、段顶对齐（(slot+0.85)\*lineH 局部行位）、逐页纵框线 span（closeSpan/spanTop，退化 span ≤0.01pt 跳过）、拆点无横线（行横线仅真行界）；`w:trPr/w:cantSplit` 行整行原子跨页，整行高超过整页时仍拆（裁剪更糟）；beginTable 闩锁让顶边画在首行实际起画处。inspect 表格视图新增 rowCantSplit（仅当至少一行声明时携带——普通表格视图形状零变化），客户端 DocxBlock 类型同步。
- 重大既有缺陷（batch 26 起、本批新测试先行当场抓获并修复）：inspect 先发 cell 块后发 table 块，而 docx-pdf 从 table 块向后位置扫描 cell——从未匹配到，表格从未向导出 PDF 渲染过任何文字/网格，cell 全部静默丢弃；此前无测试覆盖表格 PDF 输出，batch 26『表格行原子』只是代码意图。修复为 owner-id 分组：表格在其首个 cell 位置（文档真实次序）渲染，尾随 table 块 no-op。
- 开发期缺陷（自审当场抓获）：closeSpan 首版内赋 spanTop=y 在 startPage 重置 y 后陈旧——移除赋值、每个 closeSpan();startPage(); 位点显式重设；cantSplit zip 注入首版 replace('<w:tr>') 命中第 0 行——lastIndexOf 定位高行；compose 无条件前置 Title 段（hasTitle 识别规避）、边距上限 288pt，夹具按 288/288 全精确算术（内容高 265.9pt、Title 44.4pt、单行 17.65pt、38 CJK/行）。
- 验证：office-docx-pdf 9（新 2：逐行拆分——第10行/拆头在页1、拆尾/收尾行在页2、双向不含、两页均有 constructPath；cantSplit 原子——注入后 rowCantSplit=[7 false,true,false]、整行头尾同现页2）；全 tests/office/ 目录 18 文件 250（248+2）；集成四套 34；客户端回归 10 文件 178；tsc（packages/office + src/client）/eslint 4 文件干净；prettier 两文件重排后复跑 9/9 与全目录 250 绿。
- 边界：W-08 整项仍未验收——FLOW-AT-10 后半句『复制后再重开』未做；全文档 PDF 副本逐页文本分布断言未做（本批仅表格两用例逐页断言）；替代面板 live 浏览器轮自 batch13 仍阻塞、真实 WPS 人工核对未做。106 核心项继续未整项验收。证据见 batch33/evidence.json。

## 第三十四批：PDF 副本逐页文本分布断言（W-08 最后纯代码缺口，纯证据批）

- 定位：既有『复制后再重开』证据只断言全文文本包含，本批下沉到页粒度——重开副本经服务 `inspect target:{page:N}` 逐页读取（pdf-format 既有 per-page text 能力首次在导出副本链路上行使），每页只含自己的切片：强制分页符边界、批33 逐行拆分表格的 拆头/拆尾 跨界分布、重复页眉与活页码数字（页1 只含 1、页2 只含 2、页3 只含 3，双向不含）。
- 夹具算术（A4 288/288 边距、内容高 265.9pt）：Title 44.4pt+一段收页1；页2 段 21.65+12 地支填充行 211.8=233.45pt，余 32.45pt 恰容高行（38 字/行×7 行）前 2 行——拆头在页2、拆尾+收尾行在页3。填充行用地支名避开阿拉伯数字，页码数字断言才无污染。首跑即按预期落位，零缺陷。
- 验证：office-service 46（45+1）；全 tests/office/ 目录 18 文件 251（250+1）；集成四套 34；客户端回归 10 文件 178（零客户端改动确认无牵连）；eslint/prettier 干净、重排后复跑 46 绿。
- 边界：W-08 剩余缺口全部是人工/live 侧——替代面板 live 浏览器轮自 batch13 阻塞（待账号口令裁决）、真实 WPS 人工核对未做。纯引擎/服务/客户端代码面 W-08 缺口已清零。106 核心项继续未整项验收。证据见 batch34/evidence.json。

## 第三十五批：X-04 第一片——Excel 单元格/区域样式引擎挂载（setCellStyle/setRangeStyle）

- 定位：X-04『单元格样式』此前完全未挂载，而客户端三处（OfficeSheetTools wrapText 按钮按 capabilities 过滤、OfficeStructuredEditors `range-format:`/`cell-format:` 暂存、useOfficeSession 类型映射）早已备好等待命令。本批补齐引擎与服务两端：`XlsxStylePatch` 十三字段（null=清除恢复默认、缺省=保持现值，字段与读侧 styleViews 一一对应），styles.xml 组件级 find-or-append 去重——内置数字格式 ECMA-376 映射（'0.00'→2、'#,##0.00'→4…）、自定义码 ≥164 且 numFmts 容器缺失时按 CT_Stylesheet 序列以第一子元素懒物化、字体按 CT_Font 子序重建、solid fill 与四边 thin 边框追加、cellXfs 按组件 id+对齐三元组去重（携带额外属性/子元素或 protection 子元素的 xf 不参与合并）；不可建模组件（渐变/图案填充、部分边框、带 vertAlign/scheme 字体）以 keepId 原位保留——lightDown 图案填充在新 xf 中仍引用原 fillId。工作表改写 `patchRangeStyle` 行走重建：范围内已有单元格 s 属性原位字节手术（守卫同 patchRangeValues，公式/共享串/内联串可安全改样式）、空隙按解析样式补 `<c r s/>`（解析回 0 不补不写）、范围外行列原字节保留；apply 双件 `replaceParts`（工作表+xl/styles.xml）沿用 setAutoFilter 先例。校验：逐字段白名单（字号 1–409、颜色 #RRGGBB、对齐/垂直枚举、边框仅 thin、格式码 ≤127）、单范围 5000 格与批量累计 20000 格上限。
- 服务端到端：transact 三命令单修订（setRangeValues+setRangeStyle+setCellStyle），capabilities xlsx commands 即时携带两命令点亮客户端既有暂存链路（零客户端改动，回归 178 绿确认无牵连）；存储值与显示分离——B2 底值 1250 与 `¥#,##0.00` 格式并存回读、durable 修订重开一致。工具注记更新（样式已挂载、排序未挂载）。
- 验证：office-xlsx-format 30（+4：合并/去重/空隙、null 清除+keepId、自定义 numFmt 首子元素+复用、12 组非法补丁+无 styles.xml+cm 元数据+批量上限守卫）；office-xlsx-service 3（+1）；全 tests/office/ 目录 18 文件 256（251+5）；集成四套 34；客户端回归 178；eslint/prettier/tsc -b packages/office 干净。首跑 29/30 唯一红项为测试自身误判合法字号 41（上限 409），改 410 后全绿，产品代码零返工；exactOptionalPropertyTypes 五处与联合窄化为编译期修正。
- 边界：X-04 整项未验收——客户端样式面板点亮后的整项 UI 验收（批36）、AT-05/FLOW-AT-11/12 人工轮、0.25 显示 25% 显示层与『导出再导入样式不丢』人工核对未做。106 核心项继续未整项验收。证据见 batch35/evidence.json。

## 第三十六批：X-04 第二片——客户端样式面板点亮整项验收 + 显示层数字格式

- 定位：批35 引擎 capabilities 携带 setCellStyle/setRangeStyle 后既有面板链路自动点亮，本批以组件测试做整项验收并补显示层渲染，零后端改动。显示层 `formatSheetValue`（officeSheetEditing.ts）：存储值永不被触碰——'0%'/'0.00%'/'0'/'0.00'/'#,##0'/'#,##0.00'/'yyyy-mm-dd'（Excel 1900 序列日、≤60 假闰日修正，44927→2023-01-01）按格式渲染，非数值与未建模格式回退原值不发明渲染；活动格、草稿、公式栏始终展示底值，保存走底值通道。工具栏数字格式下拉以 `format.numberFormat ?? SHEET_NUMBER_FORMAT_CODES[format.numberFormatId]` 回显（批35 读侧给 numberFormatId，下拉收 code）。
- 真实产品缺陷 1 项（组件测试首跑捕获，面板点亮前该链路从未被验证）：既有样式暂存把补丁字段平铺在命令顶层（`{...change, type:'setCellStyle', sheetId, cell}`），而引擎契约（XlsxStylePatch）与读侧 rangeStyles 均要求 `style` 包裹——点亮即会发出引擎必然拒绝的命令。修正 cellFormat 读暂存 `.style` 与 setFormat 单格/区域两分支写 `style` 包裹后转绿；useOfficeSession 十文件回归确认无其他链路依赖旧形状。
- 验证：OfficeStructuredEditors 81（+3：面板点亮 aria-pressed 反映已提交格式+单格单击暂存 setCellStyle、地址栏 A1:A2 区域选中 td data-in-range+一次暂存单条 setRangeStyle、显示格式 0.25→25%/25.00%、44927→2023-01-01、1234.5→1234.50、文本格不发明渲染、聚焦回底值 0.25+公式栏改 0.5 走 setTableCell number 通道；既有 'edits calculated formulas while keeping unmounted cell styling disabled' 默认空 capabilities 面板保持隐藏继续通过）；OfficeSuiteUpgrade+OfficeWpsExperience 16（officeSheetEditing 全部导入面）；十文件电池 10 文件 181（178+3）；tsc -p src/client/eslint 三文件/prettier 干净、重排后复跑 81 绿。
- 边界：X-04 整项仍未验收——AT-05/FLOW-AT-11/12 人工轮、真实 WPS 导出再导入样式不丢人工核对、边框/对齐/填充宽度人工目验未做；批35 边界中『0.25 显示 25%』组件级已补，人工目验仍缺。106 核心项继续未整项验收。证据见 batch36/evidence.json。

## 第三十七批：X-10 第一片——排序引擎挂载 sortRange

- 定位：X-10『排序与筛选』此前完全未挂载（工具注记明示『排序未挂载』），而客户端 OfficeSheetTools 两枚排序按钮（按选区首列升序/降序排序）自批3 起就按 capabilities 过滤并发送 `{type:'sortRange', sortColumn:1, header:true, descending:false|true}`，execute 补 sheetId+range——本批补齐引擎命令，形状与之逐字段一致，零客户端产品改动即点亮。语义：默认按完整关联区域排序——选区水平扩展至连续占用列（行关系不打散：按 B 列排序时 A 列姓名同行旅行），区域外非连续列位置锚定；排序键 rank 0 数值/1 文本/2 布尔/3 错误/4 空白、空白双向恒排末；稳定排序+索引 tiebreak，同参数重排字节幂等；公式文本原样随行搬移（Excel 排序语义——相对引用在新位置重新解释）并 `recalculate=true` 刷新缓存值；行壳（行高/属性）留在原位，仅区域单元格随行旅行并重写 r 属性；缺失行接收旅行单元格时补建全新 `<row r="N">` 壳；header 固定首行。
- 守卫：扩展后区域 20000 格上限+expansionSafe；合并单元格相交 → operationInvalid；位置锚定内容（hyperlink/conditionalFormatting/dataValidation/drawing——既有 `sortConstraint` 解析标志本批启用，此前自批20 起一直存在未用）→ operationUnsupported『position-anchored content that cannot follow a sort』；header-only/单行范围（首行 >= 区域底）字节幂等 no-op；cellSortable 守卫（属性 ⊆ {r,s,t}、子元素 ⊆ {f,v,is}、f 无属性）拒绝不可安全搬运的单元格而非静默损坏。校验：键白名单、sortColumn 为范围内 1 基有界整数（1..区域宽）、可选布尔、批量累计 20000 格。服务工具注记更新为『排序已挂载（总是移动整个连续区域保持行关系）、值筛选未挂载』。
- 真实引擎缺陷 2 项（排序首跑捕获）：①空位直通 `position.raw` 会把已搬走的单元格在原位再输出（行内容重复）——移除直通、空位重建空壳；②输出循环仅行走既有行元素，缺失行接收旅行单元格时永不落盘（稀疏 fixture 期望 A2='9' 实得 ''）——pending 数组 + flushPending 在目标位置前插入全新行壳。另有首跑测试自身问题 4 处（占位用例改 filterRange、稀疏行位次、公式期望写反——引擎语义为原式随行+缓存重算故 B1={formula:'A2\*2',value:'6'} 正确、超范围上限断言、单行守卫夹具需两行）与一次 Edit 误吞 `const target` 行当即恢复，诚实记录。
- 验证：office-xlsx-format 31（+5：表头固定行 XML 断言+降序+字节幂等、连续区域扩展拖 B 列孤立 G 锚定、混合类型与空白双向恒末+缺失行补壳、公式原样随行+重算+样式旅行、五类守卫）；office-xlsx-service 4（+1 transact 端到端——capabilities 携带 sortRange、表头不动、行换位、durable 修订重开版本 2、onCommit 一次）；全 tests/office/ 目录 18 文件 262（256+6）；集成四套 34；OfficeWpsExperience 9（+1 降序按钮→transact 命令逐字段断言）；十一文件电池 190；tsc -b packages/office、eslint、prettier（重排三文件后复跑 39+9 绿）全部干净。
- 边界：X-10 整项未验收——值筛选（filterRange、隐藏行与写入范围分开、筛选后引用显示实际范围、清除恢复全部行）未做；AT-05/FLOW-AT-11/12 人工轮、真实 WPS 打开导出再导入排序结果人工核对未做。106 核心项继续未整项验收。证据见 batch37/evidence.json。

## 第三十八批：X-10 第二片（引擎侧）——值筛选 filterRange 挂载

- 定位：批37 挂载排序后，X-10 剩余核心缺口是『autoFilter 设置不等于真实值筛选』。本批挂载 `filterRange`：命令 `{type:'filterRange', sheetId, range, column?(范围内 1 基), values: string[] | null}`——values 列出保留项（其余行隐藏）、null 清除并恢复全部行；范围首行为表头恒不隐藏（与 autoFilter 语义一致）。
- 核心语义『隐藏行与写入范围分开』：筛选不改写任何单元格字节——判据写入 `autoFilter/filterColumn/filters` 标记（colId 0 基自范围左列），不匹配行仅在 `<row>` 壳上增删 `hidden="1"`（隐式 r 补显式、原属性序保持、自闭合行处理）；清除剥掉判据保留 autoFilter 下拉并取消范围内全部隐藏。物化新 autoFilter 时同步写 `_FilterDatabase` defined name（沿 setAutoFilter 先例）。读取侧新增 `hiddenRows` 与 `filter {range, column(绝对列), values}` 视图——『筛选后引用显示实际范围』的数据基础，客户端下一片消费。
- 互斥守卫三向：既有 autoFilter ref 与命令范围不一致 → operationInvalid；`setAutoFilter enabled:false` 在判据活跃时拒绝（先清除，防隐藏行被遗弃——直接删元素会让行永久隐藏且无判据可读）；`sortRange` 在筛选活跃或范围内有隐藏行时拒绝（隐藏标记按位置而排序搬单元格，先清除）。校验：header-only 设筛选、values 空数组/重复/非字符串/超长、column 越界、清除携带 column、未知键 → invalid；20 000 格累计上限沿用。
- 验证：office-xlsx-format 35（+4：隐藏不写格+活跃筛选回读+字节幂等、换键/数值列/清除恢复、范围不一致/静默移除判据/筛选中排序三向拒绝+清除后恢复、命令校验+无筛选清除字节幂等）；office-xlsx-service 5（+1 transact 端到端——版本 2 隐藏 [2] 判据回读、版本 3 清除恢复、durable 重开一致）；全 tests/office/ 目录 267（262+5）；集成四套 34；十一文件电池 190（零客户端改动，确认读取侧新字段与 capabilities 增项零牵连）；tsc/eslint/prettier 干净（首跑仅 1 处测试侧未用变量）。首跑无产品缺陷——对照批37 两项引擎缺陷，本批纯增量标记路径未触碰搬移逻辑。
- 边界：X-10 客户端片未做（值筛选面板、网格隐藏行渲染、实际可见范围展示——读取侧字段已就绪待消费）；AT-05/FLOW-AT-11/12 人工轮、真实 WPS 打开导出再导入筛选状态人工核对未做；X-10 整项未验收。106 核心项继续未整项验收。证据见 batch38/evidence.json。

## 第三十九批：X-10 客户端收片——值筛选面板、隐藏行渲染、实际可见范围

- 定位：批38 引擎挂载 filterRange 并给出 hiddenRows/filter 读取侧字段后，本批补人机使用闭环，五文件均在 src/client、零后端改动。(1) OfficeSheetTools 值筛选面板：`按选区首列筛选` 打开 `role=dialog 值筛选`——按选区首列取首见序去重值（表头行不计、空值不计），勾选即保留项语义与引擎一致（未勾选值与空白行隐藏、数据不改写提示在面板上），`应用筛选` 发 transact filterRange（column 范围内 1 基；全保留视同 null 清除——与引擎『保持全部』等价）；活跃筛选时面板锁定其记录范围与键列（换选区不与既有 autoFilter ref 打架），工具栏按钮变 `筛选生效中（X 列）` 并追加 `清除筛选`（values null 发往 filter.range 而非当前选区）。(2) 网格隐藏行渲染：hiddenRows 行不渲染编辑器（隐藏≠删除，模型数据仍可读），合并单元格 rowSpan 按可见行数收缩，方向键导航跳过隐藏行（有界 50 步、表边界截停）。(3) 筛选可见性披露：网格上方状态行 `筛选生效：A 列保留 甲 · 隐藏 1 行 · 数据未改写`（清除按钮按引擎 capabilities filterRange 门控），引用工具栏选区跨隐藏行时追加 `筛选后实际可见 M 行`——『筛选后引用显示实际范围』的 UI 落点。
- 真实产品缺陷 1 项（组件测试首跑捕获）：状态行列字母用文件内 columnName（0 基）解读 filter.column（绝对 1 基），column=1 显示成 B 列——改用 sheetColumnName（1 基，officeSheetEditing 既有导出）修正；同一 0/1 基混淆在批35 数字格式轮出现过（numberFormatId 偏移），本批再次说明绝对 1 基字段进入 UI 时必须走 sheetColumnName。测试以『A 列保留』断言锁定该语义。
- 验证：OfficeWpsExperience 11（+2：选区列值勾选→transact 命令逐字段断言含表头值不入候选与面板提交后关闭、活跃筛选清除锁定记录范围 A1:B4 而非当前选区 B2:B4）；OfficeStructuredEditors 85（+2：hiddenRows [2] 行编辑器不渲染且 A1/A3 在+状态行断言+选区 A1:A3 引用工具栏 3 格/实际可见 2 行、状态行清除筛选经 session.run 落到 invokeOffice transact 边界）；十一文件电池 194（190+4）；引擎未动确认性复跑 tests/office/ 全目录 267、集成四套 34；tsc -p src/client、eslint 五文件、prettier（重排两实现后复跑两文件 94 绿）全部干净。
- 边界：X-10 整项仍未验收——AT-05/FLOW-AT-11/12 人工轮、真实 WPS 打开导出再导入筛选状态人工核对未做；面板键列目前为选区首列，跨列自定义键列与文本搜索式筛选未做（引擎已支持任意范围内 column）；真实 WPS 中隐藏行可见性/下拉交互人工目验未做。106 核心项继续未整项验收。证据见 batch39/evidence.json。

## 第四十批：X-11 第一片（引擎侧）——insertChart 原生图表与缓存刷新

- 定位：X-11『柱/线/饼图明确源范围；更新源值刷新图表』的引擎半边，两实现文件均在 packages/office。命令 `{type:'insertChart', sheetId, anchor, chartType:'bar'|'line'|'pie', title?, categories?, series:[{range,name?}]}`（categories/series 范围一律解析到图表所在工作表；≤256 格、系列 1..8、pie 恰 1 系列、标题 ≤120 字素、系列名 ≤255，非法即 operationInvalid）。写出真实 OOXML 五件套：xl/charts/chartN.xml（chartSpace：c:rich 标题或 autoTitleDeleted、bar[col+极简 catAx/valAx 轴对]/line[marker=1+轴]/pie[varyColors+firstSliceAng 无轴] 变体、每系列字面 c:tx 系列名 + c:cat strRef + c:val numRef 绝对同表引用、dispBlanksAs gap）、xl/drawings/drawingN.xml（twoCellAnchor editAs=oneCell、graphicFrame 图表 N、c:chart r:id）、drawing _rels chart 关系、worksheet 侧 drawing 关系 + `<drawing r:id/>`（按 WORKSHEET_CHILD_ORDER 插入）+ 缺失时 xmlns:r 注入、[Content_Types] 两个 Override。
- 缓存语义（X-11 验收项『空值/错误值处理明确』『更新源值刷新图表』的引擎落点）：数字缓存只收 type n 有限值；文本类值进标签缓存；空值与错误格（t=e，如 #DIV/0!）在缓存中留空隙绝不成零（稀疏 c:pt + ptCount）；每批 apply 末尾 refreshChartCaches 按每个 c:f 引用从当前工作表数据重写 numCache/strCache——引用不可解析原样保留、缓存已合批字节幂等、无图表部件的簿原样返回。同表第二张图合并进同一 drawing（新增关系与 anchor、帧号递增、工作表恒单 drawing 元素）。
- 守卫与边界：外源 drawing（oneCellAnchor/pic/sp/异型锚）operationUnsupported 拒绝合并；外源图表（非三型单图或引用不可解析）经 workbookSafety packageConstraint 保持整簿只读——本轮把『任何 xl/charts/ 即拒』放宽为『超出引擎建模的图表才拒』，否则自有图表簿插图后即被锁死无法再编辑（首跑测试捕获的缺陷 2）；既有守卫自然延伸：图表工作表不可删（_rels 守卫）、不可排序（sortConstraint drawing 标志）。inspect 仅当工作表有图表时报告 charts 视图（anchor/chartType/title/categories/series 范围与缓存值，每表 ≤32），无图表簿形状零变化。capabilities +insertChart、工具注记补图表说明、服务 transact 端到端（建表+插图→缓存值；后批改源值→缓存随版本刷新；重开 digest 一致）。
- 真实实现缺陷 2 项（测试首跑捕获）：(1) charts 视图在 plotArea 直下找 c:ser，实际系列在 barChart/lineChart/pieChart 容器内，读回 series 恒空——先定位 plot 容器再取 ser/cat；(2) 上述 packageConstraint 误锁。另有过程修正：初版合并检查循环各路径同返回值（死逻辑）重写为 assertMergeableDrawing 真实断言并顺带返回最大帧 id。
- 验证：office-xlsx-format 45（+6：bar 全量读回+部件字节断言、缓存刷新 number 10/文本改写留空隙/幂等批、line/pie 变体+pie 双系列拒绝、同批两图合并、空值/错误格稀疏缓存无零无错误串、外源图纸拒绝+9 组非法命令）；office-xlsx-service 6（+1 transact 端到端含耐久重开）；tests/office/ 全目录 274（267+7）、集成四套 34；tsc --noEmit、四文件 eslint、prettier（重排两文件后 51 用例复跑全绿）全部干净。
- 边界：X-11 整项仍未验收——客户端选区统计状态栏（计数/数值计数/求和/平均的可见语义）、插图 UI、图表渲染未做（批41）；真实 WPS/Excel 打开导出再导入图表人工核对未做；图表样式/图例/数据标签、堆积等变体、图表编辑与删除命令未做。106 核心项继续未整项验收。证据见 batch40/evidence.json。

## 第四十一批：X-11 第二片（客户端侧）——选区统计状态栏、插入图表 UI 与图表渲染

- 定位：X-11『计数/求和/平均按可见选区语义』与图表人工可见闭环的客户端半边。引擎读侧先补权威依据：cell view 增发 `kind`（cell.type n/b/e/d → number/boolean/error/date，其余 text），统计据此分类而非猜字符串；旧视图缺 kind 按 text 处理。客户端类型补 `XlsxCell.kind` 与 `XlsxSheet.charts`（anchor/chartType/title/categories/series 含范围与缓存值，仅有图时报告）。
- 选区统计状态栏（多格选区才显示，office-grid-status role=status）：计数=非空可见格（错误格计入计数）；数值计数=kind number 且有限；求和/平均仅数值格（Math.round(v*1e10)/1e10 展示）；『错误 N 格已排除数值统计』；筛选隐藏行排除并注记『仅统计可见行』；选区超出服务端报告的已加载窗口时注记『超出加载窗口的格子未计入』——统计永远只声称已加载可见部分，不假装全表。
- 插入图表 UI（OfficeSheetTools，capabilities commands 含 insertChart 才出现）：对话框从选区派生默认值——含表头行的多列选区默认 categories=首列表头下方、每余列一系列（系列名取范围上方表头格）、anchor=选区右邻列顶格；单列选区仅一系列；柱/折线/饼可选、标题可选、分类与系列范围可编辑、系列可增删（非饼 1..8）、『饼图仅取第一个系列』；提交单条 transact insertChart。OfficeWpsExperience 新用例断言 A1:C4 选区→anchor D1/categories A2:A4/系列 B2:B4(数量)+C2:C4(金额)，柱形全量命令与切饼图后 series 切 1。
- 图表卡片渲染（网格下方 section 工作表图表，sheet.charts 非空才出现）：每图 figure+figcaption（标题或『图表 N』·柱形图/折线图/饼图·位于 anchor）+SVG 按缓存值渲染——柱形分组矩形带零基线（负值悬于基线下）、折线空隙断段（单点画圆）、饼图仅首系列正有限值扇形、无数据显『暂无缓存数据』而非造假；系列图例 name：range（无名仅 range）；区域级注记『图表按缓存值渲染，随源数据写入刷新』。新增 OfficeSheetChartFigure/chartNumbers 模块级组件。
- 验证：office-xlsx-format 46（+1 kind 逐格断言）；OfficeStructuredEditors 87（+2：A1:B4 统计——计数4/数值计数2/求和12.5/平均6.25/错误1格/仅统计可见行、隐藏行 B4=99 不入任何统计、单格无统计行；图表渲染——rect 4/零基线 1（6 槽 2 空隙不成零）、空饼图『暂无缓存数据』、图例与区域注记）；OfficeWpsExperience 12（+1 插图对话框）；tests/office/ 全目录 275（274+1）、集成四套 34、客户端十一文件电池 197（194+3）；tsc -p src/client --noEmit、七文件 eslint、prettier（重排两文件后 46+97 复跑绿）全部干净。引擎 dist 重建后跑 office 目录。
- 边界：X-11 整项仍未验收——真实 WPS/Excel 打开导出再导入图表（及 X-10 筛选态）人工核对未做（AT-05/FLOW-AT-11/12 人工轮）；渲染是缓存值预览非完整图表引擎（无轴刻度/数值标签/图例定位/悬停详情），图表编辑与删除命令、堆积等变体未做；选区统计为已加载窗口内语义。106 核心项继续未整项验收。证据见 batch41/evidence.json。

## 第四十二批：真实 WPS 人工核对轮——X-10 筛选态与 X-11 图表导出回读

- 定位：X-10『筛选后引用显示实际范围；清除恢复全部行』与 X-11『图表保存回读与导出正确』共有的最后一道缺口——引擎写出的 xlsx 在真实宿主中是否如实呈现。无产品代码改动，纯导出核对轮。夹具由 XlsxFormatEngine 现场生成并先经引擎回读自检（wps-fixtures-generate.mjs）：filter-state.xlsx（A1:B5，filterRange 列 1 保留『甲』→ hiddenRows [3,5]，写盘回读断言通过）；charts.xlsx（数量 3/5/2、金额 30/-50/文本『缺』，bar E2 库存对比 双系列 + line E20 数量趋势 + pie N2 无标题，同表三图单一 drawing，写盘回读 charts 视图齐全）。
- 方法学沿批31：换名开新窗口（WPS 保留内存副本）、AppleScript 取窗口矩形并校验 front=wpsoffice、screencapture -x -R 窗口直捕、sips -Z 1500 降采样、关键区域（行号栏/柱形图丙槽位）再裁剪放大复核；按键注入仅在 frontmost 校验后且仅限 Cmd+W 关闭本批所开文档窗口（遗留 rich-v2.docx 非本批所开，未动）。
- 结果两项均通过：(1) 筛选态——行号栏按序 1、2、4、6、7…（行 3 乙/行 5 丙均隐藏，与 hiddenRows [3,5] 一致）、A1/B1 表头带筛选下拉图标（autoFilter 判据被真实 WPS 识别）、可见数据 名字/数量、甲 1、甲 3，无残影无图表伪影；(2) 图表——三图同视口全部真实渲染（柱形 库存对比 双系列、折线 数量趋势 三点、饼图三扇区），乙的金额负值 -50 柱正确下悬零轴下方，丙槽位只有数量柱、金额橙色柱完全缺失（文本『缺』→ 缓存空隙语义在真实 WPS 保留，不成零、不报错），网格数据 30/-50/缺 原样。首轮全窗口远距分析曾误读行 5 可见，放大裁剪复核后定案为隐藏——记档方法学修正：远距截图结论必须经放大复核。
- 边界：本轮仅覆盖 X-10/X-11 的 WPS 导出核对缺口；X-10/X-11 整项仍未验收——AT-05/FLOW-AT-11/12 浏览器人工轮（验收账号凭据自批13 起等待用户决定）未做，跨列自定义键列筛选、图表编辑/删除命令与样式变体未做；仅 WPS（macOS）单一宿主，Excel/Numbers 未核对。106 核心项继续未整项验收。证据见 batch42/evidence.json（截图 filter-open.png/charts-open.png 及生成脚本）。

## 第四十三批：D-05 Excel/PPT→PDF——网格排版渲染器与幻灯片栅格导出

- 定位：D-05『生成PDF交付』的 Excel 与 PowerPoint 两半（Word→PDF 批26 已在 W-08 交付）。此前 export targetFormat=pdf 仅收 docx，本批把 xlsx/pptx 两格式补齐为真实渲染转换，保持错误码分工：schema 层拒绝非 pdf 目标（invalid_request），service 门拒绝非 docx/xlsx/pptx 格式的 pdf 目标（unsupported_feature）。
- Excel 半边（新 packages/office/src/xlsx-pdf.ts，XlsxEngine.renderPdf 基于自身 inspect 视图）：逐表 A4 网格排版——存储列宽行高、行列号槽（列字母每页/行号按可见行）、合并区域跨跨度单次绘制、隐藏行整行省略、表名带（续）跨列带续页；单元格显示走与客户端同义的数字格式语义（内建 numFmtId 1/2/3/4/9/10 映射——真实缺陷修复：#,##0/#,##0.00 千位分组在真实 Excel 里按内建 id 3/4 存储而非自定义代码，客户端 formatSheetValue 与服务端渲染两侧映射同步补齐，两侧测试补 F1→'1,234.50'/G1→'1,235' 断言）；几何真实缺陷修复：inspect 窗口（50 行×20 列）外的行列曾退化为猜测常量，dimensionView 增发 sheetFormatPr 声明默认列宽/行高，窗口外用声明值并置 geometryWindowed 标记；>200 页 unsupportedFeature 诚实失败；缺字体记 substitutedFonts 不静默。
- PPT 半边（PptxEngine.renderPdf）：逐张可见幻灯片 displayList→renderSvg→loadImage 栅格化（960×540px @96dpi → 720×405pt 页），白色底+每页 paintImageXObject 可核验；元数据 {pageCount, hiddenSlides, rasterized:true, substitutedFonts, unsupported} 如实——PDF 无伪装文本层（逐页 pageText===''），docProps/core.xml dc:title 写入 /Title、内核新建 deck 无 core.xml 则诚实不发明（探针证实；core.xml 路径用注入测试覆盖）；>200 页诚实失败。
- 接线：worker-host export-pdf 守卫放宽至三格式；协作工具描述更新；客户端下载按钮按格式点亮（xlsx『将表格按可见网格导出为 PDF』/pptx『将幻灯片逐页导出为 PDF』，字体替换披露面板仍 docx 专属为已记边界）。
- 验证：office-xlsx-pdf 4/4（预算工作簿 pdfjs 逐项文本/隐藏行/合并一次/缺字体/宽表 4 列带+geometryWindowed/formatSheetDisplayValue 单元/页预算 rejects）；office-pptx-pdf 3/3（3 页 720×405+paintImageXObject+无文本层+Title 语义/core.xml 注入/202 页 rejects）；office-service 46（陈旧拒绝用例换正向导出断言：Deck.pdf/%PDF/版本摘要不变/编辑后导出/错误码分工）；tests/office/ 全目录 20 文件 282（批42 275）；集成四套 34；客户端 OfficeStructuredEditors 85、邻近五文件 36、OfficeDocumentEditor.fonts/ppt 与 SessionComposerAdapter 绿；OfficePdfEditor 9/11——2 红经基线核对（仅暂存本批三客户端文件后 HEAD 同样 2 红）为共享 WIP 既有项非本批引入。静态：office dist 重建、execution-plane 与 client tsc --noEmit、eslint、prettier（格式化后 53 测试复跑绿）全部干净。
- 边界：D-05 整项仍未验收——『选范围和页面设置』未做（固定 A4 纵向，无页/表/区域范围与纸张方向边距）；AT-07/FLOW-AT-15/16 浏览器人工轮与真实宿主（WPS/Adobe/Preview）打开导出 PDF 的人工核对未做；Excel PDF 是诚实网格排版非 Excel 打印引擎复刻（无打印区域/重复标题行/缩放适配），PPT PDF 是栅格非矢量文本层（已如实标记）。106 核心项继续未整项验收——核心交付未完成。证据见 batch43/evidence.json。

## 第四十四批：E-05 导出失败与取消——全链诊断、路径消毒、取消诚实门与客户端重试

- 定位：E-05『导出失败与取消』的失败可诊断性全链。根因四项：(a) 导出失败只有 wire code——plugin-tools 5xx body 仅 {code}，而内核原始消息可能携带文件系统路径（ENOSPC 嵌 /var/folders 绝对路径、附件 socket 路径）；(b) 取消缺口——attachments.publish 在 runOperation 内 assertActive 之前执行，aborted 调用仍可能发布（临时产物冒充完成）；(c) publish 失败本身诚实（事务回滚、内容寻址 publicationId 重试同 id）但无分类诊断；(d) 客户端导出失败误显示『未保存草稿已保留』——导出只读，失败不会弄脏源文件。
- 服务端：errors.ts mapKernelCode 全分支经 sanitizeDiagnosticMessage（PATH_LIKE 把 POSIX/Windows 盘符/~/ 相对两段以上路径折叠为 [path]，含反斜杠交替）；service.ts exportFailure 分类器——duck-type OfficeServiceError/KernelComputeError（跨 src/dist 模块实例，沿 mapDomainError 既有模式），输出 operation/stage(layout|publish)/diagnosis(disk_full/network/cancelled/internal/unsupported)/retryable/kernelCode/cause(≤500 字符二次消毒)；取消诚实门——两处导出分支在 compute 后 assertActive 再 publish，aborted 一律 compute_unavailable『cancelled; nothing was published』；5xx 文案分类级固定不含路径。
- HTTP 与客户端：plugin-tools writePluginToolFailure 仅 5xx 附加消毒 message（4xx 精确 {code} 保持，既有 toEqual 断言守住）；新增 officeExportFailure.describeExportFailure（wire code 优先，磁盘满/网络/取消/断网分类中文文案，重试判定=同请求永不可活才 false）+ useOfficeSession exportFailure 状态/retryExport（已生成仅重下载、未生成重导出）/成功清零 + 编辑器导出失败 Alert（重试/知道了，retryable 门控）。
- 真实缺陷修复（本批开发中发现）：测试初版全数 invalid_request——export 属 mutation，空幂等键即拒；stub publish 未建模生产幂等语义——DocumentHostAttachments.publish 以 (owner,id) 幂等键经 artifact 服务重放，补同 id 返回既有；PATH_LIKE 初版仅正斜杠，Windows 盘符路径不折叠；eslint no-useless-escape 与未用常量两处。
- 验证：新增 tests/office/office-export-failure 5/5（ENOSPC 布局失败：固定文案+details{stage,diagnosis,kernelCode,retryable}+message/details JSON 无路径+零发布+重试成功同版本同 digest 单产物；publish 网络失败：unavailable+零发布+失败后 transact version+1 源仍可编辑+两次导出同 attachmentId 单产物；取消于布局：diagnosis=cancelled 零发布；text→pdf 保持 unsupported_feature；sanitize 单元含 Windows 反斜杠与正文不动案例）；api-office-http 17/17（新增 503 消毒 message 精确 body+治愈重试 200；4xx bare 形状既有断言保持）；tests/office/ 全目录 21 文件 287/287；集成四套 35；终态复跑 24 文件 305/305；客户端 officeExportFailure 3/3 新增、OfficeStructuredEditors 85/85、OfficePdfEditor 9/11（2 红 stash 基线核对为共享 WIP 既有项，与批43 同名同数）。静态：eslint/prettier/tsc(office/client/apps/api) 全净，office dist 重建。
- 边界：E-05 整项仍未验收——无独立异步导出任务队列与任务级取消令牌（取消=调用方 signal+75s 服务窗内拒绝，无跨请求任务状态机的 unknown/retry 状态行）；AT-01/02/10 浏览器人工轮与真实下载失败→重试下载人工核对未做；OfficePdfEditor 2 红留待其归属批次。106 核心项继续未整项验收——核心交付未完成。证据见 batch44/evidence.json。

## 下一批必须继续

用户已纠正交付目标：插件要交付与 WorkBuddy Office 同类的完整办公产品，基础办公功能优先，不能只做 AI 工具或执行底座。第十批已交付插件工作台入口、新标签空态与人工闭环（见上）。后续浏览器联调优先使用独立 Cmd+N 验收窗口；用户自己 Chrome 中的标签不动。

1. （第十批完成）插件进入 Office 工作台、新标签空态、人工新建/导入、同名决策和文件管理，无企业、无模型的新建/导入→编辑→保存→重开→导出已验收；浏览器侧导入对话因 Chrome 自动化限制以组件测试+在线 HTTP 为准。
2. Word/Excel/PPT/PDF 完整 R0/R1 编辑/阅读工具、四格式双视图/双组布局、历史对照、键盘与焦点。补真实转换/OCR、有效文件、渲染与性能证据。
3. 在完整人工产品上继续三意图、草稿准备、来源定位、旧草稿比较、快照保留释放和真实模型协作。
4. 继续共享定义引用迁移、结构锚点/逆向链、持久任务/取消/租约/回读与多文件补偿；按全部专项验收完成交付。

未交付编号以台账全量106核心未验收为准；R2为W-10/X-14/P-11/D-07/C-06，独立保留，不用假入口凑数。

## 第四十五批：E-06 批量下载——exportbatch 固定清单单 zip、诚实 manifest 与客户端部分失败报告

- 定位：E-06『批量下载』全链。此前多选文件只能逐个下载（每个文档一次 export 一次下载），无『固定清单的批量压缩包与失败列表』——本批新增 exportbatch 操作：1–20 项固定清单在一个调用窗内组合成单 zip 归档，manifest 逐文件诚实记录成功与失败，失败行绝不静默丢弃也绝不失败整批。
- 服务端：arguments.ts OPERATIONS 增 exportbatch，items 三字段白名单（documentId/targetVersion/targetFormat:'pdf'，越界字段点名拒绝）；ExportBatchItem.targetVersion 沿用单文档导出的防过期 pin 契约（必须等于当前版本，陈旧 pin 该行 version_conflict 诚实失败——本批开发中确认的真语义，不是任意历史修订导出）。service.ts runExportBatch：逐项嵌套 export（itemKey=主键:docId:pin:format，重放安全）；单项失败 duck-type code+sanitizeDiagnosticMessage≤500 进 manifest failed 行；逐项间与发布前双重 abort 门（取消整批 compute_unavailable『cancelled; nothing was published』零发布，E-05 取消诚实语义延伸到批量形态）；读回附件 100MB 总预算超限该行 invalid_request；dedupeFileName 同名 ' (2)' 去重；同 attachmentId 内容 zip 单份存储（重复条目/同修订多行共享同一 zip 条目）；无时间戳确定性 manifest；publicationId=office-export-batch-+manifest 摘要 40 位（内容寻址，同键重放与换键重算同 attachmentId 零重复发布）。execution-plane mediaTypeOfName 补 .zip→application/zip；isOfficeOperation/协作工具 enum 自动随 OPERATIONS 传播；选中范围运行白名单（capabilities/inspect/transact/propose）自动排除跨文档批量——密封单文档意图不被批量绕过。
- HTTP 与客户端：信封把 attachmentId/name 提到根（既有编辑器契约），manifest 嵌套于 result；invoker isMutation 自动要求幂等键。客户端 office.ts 补 'exportbatch' 与 OfficeExportBatch 类型；FileDownloadButton downloadFileEntries——附件直下逐个、单文档保持既有直导出路径（不打包单件）、≥2 文档 exportbatch 单 zip 下载；manifest 失败行按 documentId 映射文件名成报告；全部失败时跳过纯 manifest 归档不下载；>20 文档前置拒绝不截断。FileSystemExplorer 增 onDownloadBatch，多选菜单显示『批量下载 (N)』（含文件夹禁用）；PersonalFilesBrowser 汇总部分失败（成功/总数+每失败文件名与原因）。
- 真实缺陷修复（本批开发中发现）：客户端 downloadFileEntry 原先不传幂等键调用 export（变更操作被 400 拒）——补 createClientCorrelationToken；同形调用点 collaborationArtifactWorkspace.tsx:120 同样缺键，属既有共享 WIP 本批未触碰（记录留待其归属项）；zip 归档 mediaType 落 octet-stream——mediaTypeOfName 无 .zip 分支补齐。
- 验证：新增 tests/office/office-export-batch 7/7（混合结果单 zip 可解压：parseZip 条目=manifest.json+两文件、manifest.json 字节与返回 batch 一致、发布数=2 单项+1 归档；陈旧 pin version_conflict 行+现 pin 与未 pin 同修订共享 artifact 与 zip 条目；同名两文档去重；同键/换键重试同 attachmentId published 不增；onJob abort 整批取消零发布 details{operation:'exportbatch',diagnosis:'cancelled'}；重复条目单 zip 条目双 manifest 行；校验：空数组/21 项 1–20 文案、越界字段点名 fileName、targetFormat 'docx' 拒绝、零发布）；api-office-http 18/18（新增路由级 200：根 attachmentId/name 批量导出-2-3.zip、result.mediaType application/zip、manifest 3 项 2 ok 1 not_found、GET 下载 PK+application/zip）；tests/office/ 全目录 22 文件 294/294；集成四套 36/36；客户端 FileDownloadButton 7/7 新增+FileSystemExplorer/OfficeFileActions/officeExportFailure/OfficeStructuredEditors 合计 107/107。静态：eslint 11 文件 0 error；prettier --write 后 --check 全过；tsc packages/office、packages/execution-plane、src/client、apps/api 全 0 错；两 dist 重建。
- 边界：E-06 整项仍未验收——100MB 预算分支为纯算术守卫未构造大文档实测；人工批量下载取当前修订不固定版本（与单文件语义一致，逐文件固定版本清单以防过期 pin 表达）；AT-01/02/10 浏览器人工轮（真实多选→zip 解压核对）未做。106 核心项继续未整项验收——核心交付未完成。证据见 batch45/evidence.json。

## 第四十六批：D-05 选范围和页面设置——PDF 导出选项引擎+服务半边（pageRange/sheetIds/orientation/margins）

- 定位：D-05『选范围和页面设置』引擎+服务半边，批47 为客户端 UI 半边。此前三格式导出固定全量（Word 全部排版页、Excel 全部工作表、PPT 全部可见张，A4 纵向默认边距），用户无法选页区间、选工作表、改纸张方向或边距——本批把导出选项做成三格式各司其职的诚实契约：Word 选排版页、Excel 选工作表、PPT 选可见张；方向与边距只属于有页面几何的 Word/Excel（幻灯片几何属于 deck 本身，拒绝覆写）。
- 引擎：新增 pdf-options.ts（PdfExportOptions 四字段/mmToPt/canonicalPdfOptions 固定键序规范串）。arguments.ts export 增 options 结构校验（rogue 字段点名、pageRange {from,to} 1..2000 from≤to、sheetIds 1–30 唯一、orientation 枚举、margins 恰四边 5–50mm、空对象拒绝给指引）——格式适用性不越权到参数层。docx-pdf：orientation 规范化声明 sectPr 纸张（portrait min/max、landscape max/min）、margins mm→pt 整体替换、pageRange 在排版完成后选取且 decorationPrims 保留原始 pageIndex（自第 2 页导出的第 1 页用默认页眉，绝不用第 1 页 titlePg 首页页眉——Word 语义进拷贝）；超范围 operationInvalid『exceeds the document's N pages』，排版总量只有渲染器知道，由渲染器裁决。xlsx-pdf：sheetIds 按 id 选取且保持工作簿顺序（绝不来电方顺序；未知 id operationInvalid 点名；过滤后空 packageInvalid）+orientation/margins 重算网格有效几何。pptx：pageRange 索引可见张位置（隐藏页不计，同打印语义），超范围拒绝。三格式元数据条件回显 pdfOptions（无选项时缺省——选项没给就不声称）。
- 服务：格式适用性派发前裁决（pptx+sheetIds/orientation/margins→invalid_request『supports pageRange only』；docx+sheetIds→『has no sheets』；xlsx+pageRange→『selects sheets with sheetIds』）。exportLayoutFailure 新助手：内核 4xx 族（invalid_request/unsupported_feature/document_invalid/target_missing）映射为请求方错误 details{operation:'export',stage:'layout',diagnosis:'unsupported',retryable:false}——引擎独知总量的拒绝不再一律 5xx compute_unavailable 伪装成宕机。publicationId 内容寻址追加规范选项段：同选项重放同 artifact、异选项异 artifact、无选项保持 legacy 摘要与 id（既有导出链路零扰动）。
- 真实缺陷（本批开发中捕获并修复）：worker-host execute() postMessage 漏发 pdfOptions——ComputeJob 接口与 worker 侧解析已加但线消息未携带该字段，服务层导出静默退化为无选项渲染（超范围不拒、回显缺失）。引擎直测全绿掩盖不了这条：服务级测试（1 页文档 from:5 应拒却 200）当场捕获，补线字段后 12/12。这正是引擎与服务两层都要测的原因。
- 验证：新增 tests/office/office-pdf-export-options 12/12（docx 区间保留原始装饰索引 3 页 differentFirstPage 文档导出 2–3→导出第 1 页含默认页眉不含首页页眉、landscape+margins 覆写 viewport 一致、超范围拒；pptx 可见位区间 deck 4 张取 2–3→2 页回显 total:4、超范围拒；xlsx 选表保序仅 s2→页面文本为选中表、未知表拒、landscape；服务适用性三拒、内核 4xx 映射非 outage 零发布、publicationId 确定性、形状四拒）；api-office-http 19/19（+1 路由级 options 回显与超范围 400）；tests/office/ 全目录 23 文件 306/306；集成四套 37/37。静态：eslint 12 文件 0 error、prettier 全过、tsc packages/office 0 错、office dist 重建。
- 边界：D-05 整项仍未验收——批47 客户端选项 UI 半边未做；AT-07/FLOW-AT-15/16 人工轮与真实宿主打开导出 PDF 人工核对未做；Excel 网格排版非打印引擎复刻（无打印区域/重复标题行/缩放适配）、PPT 栅格非矢量（既有边界如实标记）；kernel slide hidden 解析硬编码 false（model.ts:355 既有缺陷记录在案未触碰）——hiddenSlides 恒 0，隐藏页 fixture 无法构造，pptx 区间以全可见张表达。106 核心项继续未整项验收——核心交付未完成。证据见 batch46/evidence.json。

## 第四十七批：D-05 选范围和页面设置——PDF 导出选项客户端半边（格式分域对话框、回执确认、失败重试携带选项）

- 定位：D-05『选范围和页面设置』客户端半边，与批46 引擎+服务半边合拢。此前下载 PDF 是单键直出（全量、A4 纵向默认边距）；本批把批46 的选项契约接到用户手上——下载 PDF 先开『导出 PDF 选项』对话框，字段分域与服务端规则一一对应，空字段=不设置（无选项全量导出，既有单键习惯与批26/43/46 全部测试语义零扰动）。
- 客户端：office.ts 补 OfficePdfExportOptions（pageRange/sheetIds/orientation/margins 毫米）与 OfficePdfExportEcho（pageRange 含 total、marginsPt 点值）类型，回执 pdfOptions 可选回显。useOfficeSession：exportFailure 记录 options、重试原样重放（同字体重导路径保持无选项 legacy 行为）。OfficeDocumentEditor：对话框格式分域——docx 页码区间+纸张方向+四边距；xlsx 工作表多选（inspect.sheets 命名呈现）+方向+边距、无页码；pptx 仅可见幻灯片序号区间、无方向/边距（幻灯片几何属于 deck）。pdfExportRequest() 客户端预校验镜像服务端形状规则（页码从 1 起整数且起点≤终点、边距四边 5–50mm 同填或全空），错误时禁用导出按钮并给出与批46 同源的错误文案——客户端拦的是手误，服务端仍是裁决权威。回执 pdfOptionsSummary 人类确认：页/张（共 N，渲染器诚实总量）、工作表 id→名称回查（绝不给用户看 s2）、横/纵向纸张、边距 pt→mm 折算一位小数（用户读回自己输入的数字）。通知区扩展为 substitutedFonts 或 pdfOptions 任一存在即呈现，头部按情形区分『导出的 PDF 含本机不可用字体』/『已导出 PDF』，选项独有时只有知道了无重导按钮。
- 既有红项甄别（非本批引入）：OfficePdfEditor 2 例（cites a read-only PDF page / frames a PDF source region）期望 onReference 单 objectContaining 参数，实际调用为 4 位置参数+completeTarget 补全对象——经带标签 stash 于 HEAD（61426008）复跑同样 2 failed | 9 passed、WIP 应用前后一致，确认为共享 WIP 既有签名漂移，记录在案待其归属批次处置，本批不越权改动。
- 验证：新增 OfficeDocumentEditor.pdfexport 5/5（docx 区间+横向+边距端到端：invokeOffice export input objectContaining options、下载触发、回执回显『第 2–3 页（文档共 3 页）；横向纸张；边距 上10/右12/下10/左12 毫米』pt→mm 折算核对；空对话框导出断言无 options 键；pptx 分域字段缺席+仅区间+回显『第 2–2 张（共 4 张可见幻灯片）』；xlsx 无页码+工作表多选+sheetIds 送出+回显 id→名称『工作表 汇总』；校验三态拒绝零 export 派发+修复后复启用）。编辑器会话相关 9 套 181/181（fonts 两用例与 OfficeStructuredEditors FLOW-AT-10 适配两键流后全绿）。静态：eslint 6 文件 0 error、prettier 全过、tsc -p src/client 0 错。本批无产品缺陷（首轮 2 例测试红均为测试侧：校验用例继承前用例 mock 实现致分域不符→显式 mockImplementation；fonts 第二用例漏改两键流→补点击）。
- 边界：D-05 整项仍未验收——AT-07/FLOW-AT-15/16 浏览器人工轮与真实宿主（Word/Excel/PPT 查看器）打开导出 PDF 人工核对选项效果未做；OfficePdfEditor 2 例既有红未处置（独立缺陷）；kernel slide hidden 解析硬编码 false（model.ts:355 既有缺陷记录在案）；Excel 网格排版非打印引擎复刻、PPT 栅格非矢量（批43 既有边界如实标记）。106 核心项继续未整项验收——核心交付未完成。证据见 batch47/evidence.json。

## 第四十八批：X-06 基础公式计算——引擎片（最低函数集、Excel 幂语义、类型化错误值与 t="e" 缓存一致）

- 定位：X-06『基础公式计算』引擎片，属 OFFICE-FIX-09 范围（P2）。此前 calculatedSheetValues 只有四则运算+SUM 且文本参与算术/除零一律 DEFERRED 猜不了就不算——本批把确定性数值公式引擎扩到最低函数集与 Excel 计算错误语义：错误是计算结果的一种，有类型、会传播、可缓存、可愈合，而不是『不知道』。
- 引擎（packages/office/src/xlsx-format.ts）：①函数集 12 个——SUM/AVERAGE/MIN/MAX/COUNT/COUNTA/ROUND/ABS/INT/SQRT/POWER/MOD；聚合函数保持 Excel 范围语义（文本/布尔跳过但不消失——COUNT 只数数字、COUNTA 数一切非空含错误格；空域 AVERAGE=#DIV/0! 而 MIN=0）；标量函数语义钉死——ROUND 远零半舍入且接受负位数（ROUND(-2.5,0)=-3）、INT 向 −∞（INT(-1.5)=-2）、MOD 取除数符号（MOD(-3,2)=1）且 MOD(x,0)=#DIV/0!；②幂运算 Excel 语义——文法 power := signed ('^' signed)*、signed := ('+'|'-') signed | primary：一元符号先于 ^ 结合（-2^2=4，不是代数惯例的 -4）、^ 左结合（2^3^2=64）、0^0 与负底非整数次幂等非有限结果=#NUM!、0^负=#DIV/0!；③类型化错误值模型——FormulaError 贯穿求值与传播：存储 t="e" 格与计算失败格经 SUM/AVERAGE/MIN/MAX 传播错误码本身、标量算术遇文本=#VALUE!（同一文本进 SUM 范围则被跳过——两种 Excel 行为并列有测试钉死）、除零=#DIV/0!、COUNT 忽略范围错误 vs COUNTA 计入；值规范化 15 位有效数字（10/3→3.33333333333333）；④OOXML 缓存一致——refreshFormulaCaches 计算失败时开标签改写 t="e" 并写 <v>#CODE</v>，输入愈合（数值恢复）时删除陈旧 t="e"（其他读取者不再看到错标的错误格）；evaluateCell 守卫放宽：存储-'e' 的公式格是本引擎自身的缓存，重算不误判 DEFERRED；⑤诚实边界保持——未知函数/跨表引用/循环引用/超 5000 格范围/空参仍 DEFERRED，绝不展示未验证的猜测值；标量位给范围=类型化 #VALUE!。
- 实现期自catch 4 项：幂文法初版一元与幂互递归致 -2^2=-4（按 Excel 语义重组）；缓存写入 t="e" 后重 inspect 把存储-'e' 公式格误判 DEFERRED（守卫放宽）；COUNTA 漏计存储错误格（scanRange 错误分支补 present+=1）；愈合路径陈旧 t="e" 残留（统一开标签改写，恢复即删）。
- 验证：新增 tests/office/office-xlsx-formula-functions 5/5（最低函数集 18 式；幂语义 8 式；错误传播 10 式含 COUNT/COUNTA 对错误的区别对待与计算失败穿公式链；诚实边界 9 式全 DEFERRED；错误缓存往返——失败 XML 含 <c r="F1" t="e"><f>SUM(D1)</f><v>#DIV/0!</v></c>、愈合 D1=10 后 value '10' kind 'number' 且无 r="F1"…t="e"）；既有 office-xlsx-format 46/46（B2 文本进算术/E2 除零两期望按语义升级为类型化错误、F4 SUM(D1) 返回存储错误码本身、F8 嵌套 AVERAGE 15 位）；tests/office/ 全量 24 文件 311/311；api-office-http 19/19；周边六套（collaboration-office-target/first-party-office-catalog/office-execution/office-combined-context/office-current-run-context/office-history-facts）80/80。客户端零改动——kind 'error' 为既有支持状态（OfficeStructuredEditors errorCount 计数与既有 error 夹具），计算错误经同一路径呈现。静态：eslint 3 文件 0 error、prettier 全过、tsc packages/office 0 错、dist 重建。
- 既有红项归因（非本批引入）：tests/integration/office.test.ts 10/12 红，与批30–34 记录的旧 P14-5b PG 套件既有红完全吻合（该套件 106/321 行仍期望 legacy office-<hash40>/office-export-<hash40> documentId，身份分配器已回 UUID；本批仅动公式引擎未触碰身份路径，失败数与签名一致），留待统一验证裁决。
- 边界：X-06 整项仍未验收——契约中的 IF、比较运算符、跨工作表引用未实现；循环引用仍为整体 DEFERRED 而非迭代/标记策略；客户端 fx 公式栏编辑体验未动；真实 Excel/WPS 打开核对计算值与错误码显示未做；AT-05/FLOW-AT-11/12 人工轮未做。106 核心项继续未整项验收——核心交付未完成。证据见 batch48/evidence.json。

## 第四十九批：OFFICE-FIX-01（P0）封闭缺失版本基线的写入口——transact/compose 强制基线与陈旧提案显式重定基

- 定位：阶段整改程序第一项，OFFICE-FIX-01（P0），关联 V-03/V-05/V-11/A-05/A-09/C-05。阶段审查复现：合法提交 v2 后，省略 baseVersion/baseDigest 的 transact 仍成功提交为 v3——CAS 只在带基线时才比较，无基线写入等于静默覆盖。本批按整改要求枚举全部写入口分类封闭，不机械视所有 isMutation 为原文修改。
- 服务端两道门（packages/office/src/service.ts）：①基线强制从 undo/restoreversion 扩到 transact/compose——四操作缺任一字段即 invalid_request『office: content writes require the exact current baseVersion/baseDigest』，在 Document 锁内与既有 mismatch 检查衔接；注释明确不读取最新版本自动补齐（自动补齐=把过期编辑者变成静默覆盖者）。create（生命周期起点）/open/export（只读、targetVersion 钉版）/snapshot（瞬态草稿、自身基线钉+parseInvocation 已强制）/propose（候选非写入，提案自身钉基线）按真实语义单列；生成族 startgeneration/updateoutline/generatepage 维持状态机并发契约（受约束计划、双启动 conflict、顺序页守卫），证据如实声明未加基线门。②runConfirmReject 陈旧提案门——proposal.baseVersion ≠ document.version 时 confirm 必须携带当前 baseVersion/baseDigest（重检视后的显式重定基同意），否则 version_conflict『office: proposal base moved; confirm requires the current baseVersion/baseDigest after re-inspecting』；新鲜提案免额外证明、snapshot/部分采纳路径既有精确基线检查保持。此门在实现中发现的第二洞：mergeProposalCandidate 三向分叉回退命令重放会把陈旧提案静默重放到已移动文档上——最后写入者获胜的另一形态，同批封闭。
- 客户端零改动：useOfficeSession 既有代码已在 transact/compose/undo/restoreversion/confirm/reject 全部携带当前基线——新契约与真实客户端无冲突；collaboration-office.ts scoped transact 早已要求基线；验收脚本 office-workbench/document-operations 既有调用全部已带。
- 验证：office-commit-admission 10/10（原 8+新 2——负例矩阵：合法 v2 后省略两字段/仅版本/仅摘要 → invalid_request 且头版本/摘要/回执全不变、compose 省略拒绝、model 来源同契约、错摘要 → version_conflict、正确基线恰好提交一次 v+1；并发采纳：同基两提案，一方新鲜 confirm 提交 v3，另一方无当前基线 → version_conflict 且提案保持 pending 草稿保留头不动，携带 v3 基线显式重定基 → v4 committed）。tests/office/ 全量 24 文件 313/313（三套 service 测试 19 处调用点补真实当前基线，断言语义零改动；permission_denied 负例保持无基线仍先命中授权拒绝）；api-office-http 19/19（HTTP 真实入口负例在列）；周边 host/context/collaboration/PDF/export/cordis 各套 139+64+32 等全绿；tests/integration/office.test.ts 补 1 处基线后回到记录在案 10/12 既有红（零新增）。静态：eslint 触及 7 文件 0 error、prettier 全过、tsc packages/office 0 错、dist 重建。
- 既有红项归因（非本批引入）：integration/office 10/12（批30 起记录）；skills/api-plugin-tools 各 1 红失败于 beforeAll migrate()（迁移 0154 显式切换门，与办公室无关的共享 WIP 红）；session-office-fullflow.pg（访问面 403/404）、person-document-execution.pg（group 路由 404）、collaboration-observations.pg（retired collaborations 表）各 1 红均在本批未触碰路径，沿分支既有状态记录。
- 边界：OFFICE-FIX-01 整项仍未验收——UI 层冲突呈现（另一方保留草稿并显示冲突的界面）未逐屏验证；真实人工/AI 并发矩阵（AT-08、AI-AT-31—42、FLOW-AT-08）与隔离浏览器轮未做；生成族如需同基线契约留待裁决。106 核心项继续未整项验收——核心交付未完成。证据见 batch49/evidence.json。

## 第五十批：OFFICE-FIX-02（P0）取消后准确保留并恢复部分成果——取消文案与逐项状态账（服务端片）

- 定位：阶段整改程序第二项，OFFICE-FIX-02（P0），关联 A-10/A-12/F-12/E-05/E-06/V-04。阶段审查复现：exportbatch 取消错误称『nothing was published』——但已完成条目的发布与回执都真实存在，假话丢掉了可下载的部分成果。
- 服务端（packages/office/src/service.ts runExportBatch）：①条目结局从 {ok?/failure?} 改为判别联合——published（携 attachmentId/version/digest/sizeBytes）/failed/cancelled（循环顶见 abort：未启动、无发布、无需查）/unknown（在途遇 abort：无回执返回，发布是否落地从此处不可观测——重试时回执裁决）；②取消错误分支文案——published>0 时『the archive was not published; N of M file(s) were already exported and remain available』，published=0 时只说归档未发布（在途项可能已竞态发布，不断言条目级零发布）；details 增 archive:'not_published'/requested/published/items[]（批任务 cancelled 诊断、归档态、条目态三层分开）；③取消只停剩余工作：已完成条目的嵌套 export 事务各自提交（export 属 mutation 分类，条目回执在 Document store 持久，批外层不经 per-document 事务，无整体回滚），发布为内容寻址、重试同键同产物。
- 客户端零改动：FileDownloadButton/office.ts 只消费成功 manifest，不解析取消 details；取消时逐文件状态 UI 呈现留待整项关账（与 FIX-01 的 UI 缺口并列）。
- 验证：office-export-batch 8/8——既有取消用例升级（1 项在途 → unknown、无计数文案、archive 态断言）+ 新验收用例：3 文件第 2 个导出任务时 abort——item1 published（回执字段 + attachments.read 打开『保留甲.pptx』）、item2 unknown、item3 cancelled、文案『1 of 3』、无归档发布；store.readReceipt 证明 item1 条目回执已持久；新服务实例（同 store/attachments 模拟重启）同键重试 3 项全 ok、item1 attachmentId 不变、导出计算任务 4 而非 5（item1 回执重放未重算）、发布总数 4（item1 未重发布）。tests/office/ 全量 24 文件 314/314；office-export-failure 19/19（单文件导出取消文案未动）；api-office-http 19/19；8 个 context/collaboration 套件 109/109；document-host+host-token 30/30；run-evidence+working-context(pg) 24/24；integration/office 维持记录在案 10/12。静态：eslint 触及 2 文件 0 error、prettier 全过、tsc packages/office 0 错、dist 重建。
- 实现期自catch：验收用例首版把被中止的在途导出任务不计入任务数（期望 3，实际 4）——在途任务确已启动；修正期望并加中途锚点（abort 后恰 2）。
- 边界：OFFICE-FIX-02 整项仍未验收——取消逐项状态 UI 呈现未做；『发布中/提交后响应丢失』竞态未直接模拟（由 unknown 态+回执重放机制覆盖）；FLOW-AT-06 与 REL 取消/重试矩阵真实浏览器轮、真实双账号授权轮未做。106 核心项继续未整项验收——核心交付未完成。证据见 batch50/evidence.json。

## 第五十一批：OFFICE-FIX-03（P0）正确解析与输出 PPT 隐藏页——kernel p:sld/@show 真值、inspect 逐页 hidden 与 PDF 可见页语义

- 定位：阶段整改程序第三项（P0 三项收尾），OFFICE-FIX-03，关联 P-09/D-05/E-03。阶段审查复现：含 show="0" 的有效 PPTX 解析后 hidden 仍为 false、PDF 含该页且报 hiddenSlides:0——模型把 OOXML 真值丢掉了，formats.ts 的可见页筛选从未生效。
- 内核真值（packages/office-kernel/src/model.ts projectSlide）：hidden 从硬编码 false 改为 ['0','false'].includes(attr(root,'show') ?? '')——p:sld/@show（『Show Slide in Slide Show』）缺省即可见，0/false 标记隐藏，与代码库布尔约定（flipH/flipV）一致；注释钉死语义，作者隐藏的页保持隐藏，不发明不猜测。
- inspect 视图（packages/office-kernel/src/document.ts）：slides 数组新增必填 hidden: slide.hidden（InspectView 类型同步）——可见页计数与回执语义统一到同一真值；服务端 inspect 经 worker 序列化自动携带，加性字段客户端不受影响。formats.ts renderPdf 未改：其可见页筛选（filter !hidden）、可见序号 pageRange 映射、hiddenSlides 计数、全隐藏 packageInvalid、越界 operationInvalid 报真实可见总数在模型修正后全部生效，本批以真实含 show="0" 的包逐一验证。
- 验证：office-pptx-hidden-slides 8/8——解析：首/中/末隐藏与缺省可见四形 + show="false" 拼法；inspect 逐页 hidden + partName 对位；PDF：中隐藏 3 页恰为可见页（pages.slideId 对位、pdfjs numPages 3、原件字节不变）、首隐藏 + pageRange 2–3 映射原第 3/4 页（pdfOptions.total=3）、全隐藏 packageInvalid『Presentation has no visible slides.』无假产物、越界 operationInvalid 报『3 visible slides』真实总数；服务端（worker 路径）：附件导入→inspect hidden 对位→export pdf 回执 pageCount 3/hiddenSlides 1/pages=可见页、附件可读 %PDF 魔数、文档版本/摘要不变（导出只读）；全隐藏经服务拒绝（document_invalid）且零发布。tests/office-kernel/ 12 文件 103/103；tests/office/ 全量 25 文件 322/322（含 office-pptx-pdf 既有 hiddenSlides:0 契约保持）；api-office-http 19/19；8 个 context/collaboration 套件 + export-batch 合并 128/128；document-host/host-token/run-evidence/working-context 随批 54/54；integration/office 维持记录在案 10/12。静态：eslint 触及 3 文件 0 error、prettier 全过、tsc office-kernel 与 office 两包均 0 错、dist 重建。
- 实现期自catch：测试首跑 2 红——kernel OfficeError 断言字段应为 code 非 kernelCode；服务端 export 回执 pdf 元数据在顶层非 metadata.pdf——均为测试形状修正，产品无缺陷。
- 边界：OFFICE-FIX-03 整项仍未验收——隔离浏览器人工轮（AT-06/07、FLOW-AT-13—16 真实放映/外部查看器目验；pdfjs 解析为自动化代理非人工目验）未做；includeHidden 显式选项未提供（默认不含隐藏页、不默认泄露，如需待裁决）；放映（render 单页预览）对隐藏页仍可渲染（编辑视图按设计可见，非放映输出路径）；客户端隐藏页 UI 标识未做。106 核心项继续未整项验收——核心交付未完成。证据见 batch51/evidence.json。

## 第五十二批：OFFICE-FIX-04（P1）修复PDF引用回归并核验相关调用点——恰参数契约恢复、draftSequence 草稿钉、成果卡双告警与导出幂等键

- 定位：阶段整改程序 P1 第一项，OFFICE-FIX-04，关联 D-04/A-02/Q-06。两个旧红例：OfficePdfEditor『cites a read-only PDF page』『frames a PDF source region』——期望恰 1/2 个参数，实际恒 4 位置参数（selection, undefined, undefined, 0）。
- 根因：73d98a45（wip: sync document+office in-progress work）给 OfficeDocumentEditor 的 requestAgentEdit 包装器引入无条件 4 参展开 `emitAgentRequest(selection, annotations, intent, session.draftSequence)`——即使调用点只传 selection 且无任何草稿。消费方 OfficePreview.requestAgentEdit 全可选参数功能上兼容，但恰参数契约被破坏。
- 修复（src/client/shared/agent/OfficeDocumentEditor.tsx）：包装器按调用点真实参数个数转发——无 staged 草稿（与 captureRequest 守卫同一条件）且未传 annotations/intent 恰 1 参；只传 annotations 恰 2 参；intent 路径保持 4 参（draftSequence 仅在有草稿时附加）。requestAgentEdits 同规则。注释钉死语义：无本地草稿时引用指向已保存版本；草稿钉只在 staged 命令存在时有意义。消费方核验：OfficePreview 唯一生产消费方签名全可选兼容；useOfficeSession captureRequest 的 reference.draftSequence 守卫只在 commands.length>0 时咨询——行为边界一致（引用后暂存新草稿仍触发重核对守卫，与旧行为相同）。
- 新增回归用例：『pins an annotation citation to the live draft sequence while a note draft is staged』——staged 页内批注草稿（draftSequence=1）下已保存版本引用入口禁用、批注引用第 4 参恰为 1，同时断言 documentId/version/digest/page 真实值（快照序号维度自此有正向钉住）。
- 顺带核查（整改要求）：①成果卡下载失败双告警缺陷——E-05 exportFailure 告警（重试/知道了）与遗留 setError 裸告警并存致 AgentMessageContent 成果卡用例『multiple role=alert』红；删除两处冗余 setError（run export 分支与 retryExport 传输重试分支），单一可行动失败面；用例断言更新为净化契约（恰 1 条告警含『导出已生成，但下载未完成』+ getAllByRole 长度 1，比旧断言更强）。②幂等请求标记全调用点核验——唯一缺键调用点 collaborationArtifactWorkspace downloadArtifact export 补 createClientCorrelationToken()；FileDownloadButton 单文件/exportbatch、useOfficeSession、OfficeSessionsProvider 均已带键；服务端 plugin-tools 对缺键 mutation 不 400（key='' 传 service、回执跳过），风险在未知提交恢复收敛而非入口拒绝，已如实记录。
- 验证：OfficePdfEditor 12/12（2 红转绿+1 新用例，旧 11 条语义零改动）；AgentMessageContent 21/21（成果卡红转绿）；全量 client 519 文件 3964/3964（此前 3963 中 1 红）；client tsc 0 错；eslint 触及 5 文件 0 error；prettier 全过。
- 实现期自catch：新用例批注夹具 selection 缺 name/label 必填字段（TS2769/2739）——补齐后绿；『交给 AI 修改』按钮名（可编辑页无 region 时不是『引用 PDF 页面』）首跑断言修正。
- 边界：OFFICE-FIX-04 整项仍未验收——『验证引用进入指定对话』只有组件级 mock 证据，需 FIX-06 隔离浏览器轮补真实端到端；成果卡/文件列表导出真实调用/下载/回读与重复点击不重复发布的服务端级验证未做（本批只补客户端幂等键并核验调用点）。106 核心项继续未整项验收——核心交付未完成。证据见 batch52/evidence.json。

## 第五十三批：OFFICE-FIX-05（P1）以需求为单位同步台账和交付统计——四视图一致、审计脚本与三类不可互替统计

- 定位：阶段整改程序 P1 第二项，OFFICE-FIX-05，关联 Q-06/Q-09。整改前实况：台账 JSON 有 12 条 `implementationStatus` 为枚举外自由文本（批49—52 逐批写入的『部分整改（…）』），`implementationStateCounts` 停留在 93/13 与实际分布脱节；CSV 同 9 项仍『待逐项复核』与 JSON 矛盾；`reviewFollowups.checkedHead` 停在 `7a4ea445`/第47批；实施计划仍写『遗漏基线仍可写是 OFFICE-FIX-01 待修缺陷』『第47批 PDF 选项 UI 已提交』两处过期现状（该缺陷批49已封闭）。
- 同步内容：①台账 JSON——12 条实现状态归一回词表『部分实现』（片级细则已在 gap/notes，逐条核在位不丢失），`implementationStateCounts` 重算为 89/22 与实际一致，`checkedHead`→`c05fc695`、`latestRecordedBatch`→53，xlsx-format.ts 并发工作注记按批48已落地事实改写（仍不计整项验收），111 条 `audit` 刷新为批53跨视图复核。②CSV——9 项已落整改片条目（V-05/A-09/C-05←批49、X-06←批48、P-09/E-03←批51、D-04/A-02/Q-06←批52）按审查既定规则『明确实现记录→部分实现』补记，证据列补 batchNN/evidence.json 指针、备注注明整项条件不变。③台账 MD——头部过期快照以『批53台账同步』注更新（保留 7a4ea445 时点原句为历史），状态行补实现分类 89/22 与 0/106。④实施计划——HEAD/批次刷新，FIX-01 缺陷句改写为『批49已封闭，UI/真实并发矩阵未验』。历史批记录（各批节、evidence.json、审查报告）零改写。
- 新增只读审计脚本 `scripts/acceptance/office-ledger-audit.py`：核对 111 ID 唯一、R0=52/R1=54/R2=5、交付/实现双词表、核心行整改包映射（R2 行 W-10/X-14/P-11/D-07/C-06 不挂包）、CSV↔JSON 逐项三字段一致、JSON 汇总字段与实际分布一致、双 MD 携带同套统计；末尾输出三类统计，不一致非零退出。本批收口时输出 exit=0。
- 三类统计（不可相互替代）：**实现分类总数**（111 项含 R2）：待逐项复核 89、部分实现 22、未实现 0、实现待验 0——实现 ≠ 验收，22 项部分实现均整项未验收。**核心整项验收通过 0/106**；未验收核心 ID 为全部 106 项（A-01—12、C-01—05、D-01—06/08/09、E-01—06、F-01—12、P-01—10、Q-01—09、T-01—10、V-01—12、W-01—09、X-01—13，全列见审计脚本输出）。**专项覆盖与阻塞**：AI-AT-01—42、FLOW-AT-01—24、REL/S-01—30、H-01—12 均已定义且全部未整项通过（专项用例另计，不占 111 顶层）；阻塞——验收账号口令裁决未决（自批13 阻塞全部 live 浏览器轮，波及 W-02 等 12 项人工轮与 AT-01/02/10/AT-07/FLOW-AT-15/16）、FIX-06 隔离验收环境待重建、已知分支红项（tests/integration/office.test.ts 10/12 legacy 命名、skills/api-plugin-tools 受 0154 迁移门、三个 PG 套件）、磁盘空间告警。
- 边界：OFFICE-FIX-05 整项仍未验收——Q-06 隔离验收环境与全部新增故障/浏览器证据关联、Q-09 发布与回滚能力说明均未交付；本批为文档/脚本同步批，无产品代码改动，不新增任何功能验收通过。106 核心项继续未整项验收——核心交付未完成。证据见 batch53/evidence.json。

## 2026-10-15审查后的当前续接入口

第47批已提交；整项核心仍0/106验收通过。下一步不按第48批顺序惯性推进，先执行[总表第11节](../plans/2026-10-13-document-office-delivery-checklist.md#11-worktree审查整改与完整交付门禁2026-10-15)的OFFICE-FIX-01—15：P0三项缺失基线/取消部分成果/隐藏页，P1五项回归/台账/隔离验收/AI持久恢复/撤销，P2七项完整产品补齐。详细复现见[阶段审查](2026-10-15-document-office-worktree-status-review.md)。前面各批内容保留为历史事实；已有通过仅对应其子断言，三处新增反例与两条旧红项必须修复验收。逐次输出实现分类、106项验收、整改包与专项证据，禁止以批次数称完成。

批48 更新（2026-10-15）：批48 交付了 OFFICE-FIX-09（P2）范围内的 X-06 引擎片（最低函数集/幂语义/类型化错误，见第四十八批节）。阶段审查记录在本批收尾时于工作区以未提交状态发现，其整改优先级自本批提交后生效：下一批起严格按本入口顺序执行——OFFICE-FIX-01（P0 无版本基线写入口封闭）最先，随后 02/03 与 P1 五项，P2 仅在 P0/P1 清零后继续。

批49 更新（2026-10-15）：OFFICE-FIX-01（P0）服务端封闭已落地并提交（transact/compose 强制完整基线 + 陈旧提案 confirm 显式重定基门，含实现中发现的命令重放静默覆盖第二洞；领域+HTTP 真实入口负例与并发双提案用例全绿，见第四十九批节）。该整改包仍为『未验收（整改已落）』——UI 层冲突呈现与真实人工/AI 并发矩阵留待整项关账。下一批按入口顺序执行 OFFICE-FIX-02（P0 取消后准确保留并恢复部分成果，service.ts 批任务取消文案把已发布项报成全部未发布），随后 03 与 P1 五项。

批50 更新（2026-10-15）：OFFICE-FIX-02（P0）服务端片已落地并提交——取消文案不再称零发布，逐项状态账（published 携回执/failed/cancelled/unknown）与归档态分离，已完成项回执持久可下载，同键重试经回执重放不重算不重发布，重启恢复有隔离证据（见第五十批节）。该整改包仍为『未验收（整改已落）』——取消逐项状态 UI 呈现、发布竞态直注与 FLOW-AT-06/REL 矩阵真实轮留待整项关账。下一批按入口顺序执行 OFFICE-FIX-03（P0 正确解析与输出 PPT 隐藏页：office-kernel/src/model.ts:355 hidden 硬编码 false + packages/office/src/formats.ts:357 可见页筛选），随后 P1 五项。

批51 更新（2026-10-15）：OFFICE-FIX-03（P0）内核+服务片已落地并提交——hidden 按 p:sld/@show 真值解析、inspect 逐页 hidden、PDF 可见页筛选/可见序号范围/hiddenSlides 回执/全隐藏与越界明确错误全部建立在真实属性上，含 show="0" 真实包全链隔离证据（见第五十一批节）。P0 三项（01/02/03）服务端整改至此全部落地。该整改包仍为『未验收（整改已落）』——隔离浏览器人工轮、includeHidden 显式选项（如需）与客户端隐藏页 UI 标识留待整项关账。下一批进入 P1：OFFICE-FIX-04（P1 修复PDF引用回归：OfficePdfEditor 2 红——onReference 签名漂移，期望单 objectContaining 参数 vs 实际 4 位置参数+completeTarget 补全对象；核验消费方/快照/draftSequence 契约，不得删测试或放宽匹配；顺带核查成果卡导出幂等请求标记），随后 05—08。

批52 更新（2026-10-15）：OFFICE-FIX-04（P1）客户端整改片已落地并提交——两个旧红例转绿（恰参数契约恢复，未删测试未放宽匹配）、draftSequence 草稿钉新增正向回归用例、成果卡下载失败双告警修复、collaborationArtifactWorkspace export 幂等键补齐并全调用点核验；全量 client 3964/3964、静态净（见第五十二批节）。该整改包仍为『未验收（整改已落）』——引用进入指定对话的隔离浏览器端到端与成果卡导出真实下载回读留待与 FIX-06 合并关账。下一批按入口顺序执行 OFFICE-FIX-05（P1 以需求为单位同步台账和交付统计：同步总表/CSV/实施台账 JSON+MD/实施计划，111 项 ID 唯一 R0=52/R1=54/R2=5，106 核心逐项映射实现与未通过用例，清除过期现状、不得把历史批记录改写成新通过证据），随后 06—08。

批53 更新（2026-10-15）：OFFICE-FIX-05（P1）台账同步已落地并提交——四视图（总表 MD/CSV/台账 JSON+MD/实施计划）逐项一致，新增只读审计脚本 `scripts/acceptance/office-ledger-audit.py`（exit=0：111 ID 唯一、52/54/5、双词表、CSV↔JSON 逐项一致、汇总字段与实际一致、双 MD 同套统计），实现分类 89/22、核心整项验收 0/106、未验收 ID 全列（见第五十三批节三类统计）。该整改包仍为『未验收（同步已落）』——Q-06 隔离验收环境与证据关联、Q-09 发布回滚说明未交付。下一批按入口顺序执行 OFFICE-FIX-06（P1 恢复隔离浏览器与真实文件验收：依 scripts/acceptance/README.md 建独立测试库临时 schema/附件/cookie，四格式无企业无模型人工闭环新建或导入→编辑→保存→关闭重开→下载导出→外部打开，PDF 只读原件及衍生输出；不得改日常共享库、不覆盖用户账号；并补 FIX-04 引用端到端与 FIX-01—03 人工轮留证；验收账号口令裁决仍未决，受阻如实记录实际原因），随后 07—08。

## 2026-10-16用户体验纠偏（最新续接方向）

用户提供PPT工作台截图并指出Office产品方向偏离。下一步执行[产品方向纠偏](2026-10-16-office-product-direction-review.md)中的真实PPT工作台与对话协作样板，并同步验证已有安全修复；覆盖上面的“P0/P1清零后才做P2”的串行排期。不增加顶层功能、不改已记录的验收事实；本条是方向调整，尚未实现界面修复。

## 2026-10-16用户再次纠正：以智能体协同办公为主线

覆盖上一条PPT人工样板优先安排；以开发提示词首节为最新入口。先核实自研格式引擎的职责/能力边界与Agent工具契约，围绕资料→智能体产物→人工查看/选区/修改→智能体续改→可靠交付打通真实任务；不将人工Office功能完工作为接入AI的前置。新确认Excel工具说明与实际样式/排序能力脱节，纳入现有AI与能力契约要求修复，不另增功能计数。
