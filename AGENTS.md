# 前端开发默认规则（2026-10-24）

- 新增、修改、重构或审查前端页面、功能、交互和文案时，必须主动读取并应用 `product-first-frontend` Skill，无需用户再次提醒。Codex 入口：`~/.codex/skills/product-first-frontend/SKILL.md`；Claude 入口：`~/.claude/skills/product-first-frontend/SKILL.md`，两者指向同一份规则。其他机器按技能名称查找安装位置；未找到时如实说明，仍遵循本节产品原则，不声称已加载。
- 页面只组织标题、次级标题、标签与真实正文；不添加功能介绍、设计意图、AI 视角的解释性填充或重复标题。真实内容及影响决策的错误、授权范围和操作后果须保留在相关位置。
- 每次前端任务都主动审视并优化相关用户路径：入口是否直接、首屏是否呈现关键内容与操作、步骤是否必要、返回后是否保留上下文、等待和失败是否可恢复、窄屏与键盘是否可用。不能将删除文案或调整样式视为全部体验优化。
- 在本次任务相关范围内落实有证据的体验改进，优先处理阻断、误操作、状态丢失、重复操作与等待反馈，再优化视觉细节；共享问题在共享组件修复。验收对比改前/改后实际路径与结果，不虚构效率数据，不借优化扩大为无关全站重构。
- 视觉基准见 `docs/plans/2026-10-30-design-tokens-and-page-skeletons.md`：新页面先选用其中的标准页面骨架（列表、详情、设置、弹窗表单、会话、状态）；样式只引用 `--keeco-*`（字号、字重、间距、圆角、阴影、宽度）与 `--tlaic-color-*` 令牌，不新增硬编码颜色、档位外取值、`!important`、页面级 `.ant-*` 覆盖或 `--app-*`／`--admin-*`／`--aurora-*` 引用。`npm run lint` 中的 `scripts/check-style-tokens.mjs` 按基线只减不增；只在消除违规后用 `--update` 收紧基线，不得为通过检查而调高基线。
- 用户提供设计图或截图时，以其布局、层级、区域比例和组件为实现标准，不得自行删减、合并或替换其中的元素；“删除填充”只针对设计图之外新增的说明性内容。实现后在浏览器截图并与设计图逐区域对比，列出并修正差异；确实无法对齐的说明原因。
- 用户最新要求与本文件当前规则优先于旧设计稿及历史前端冻结说明；保留身份、授权、数据归属和隔离验收边界。

- 本应用内所有提供下载或连接能力的二维码（下载页、平台入口、服务连接、账号授权、企业邀请、设备连接及设备名片）统一使用 `@keeco/components/basic` 的 `QRCode`。标准为 KeeCo 中心标志、黑码白底、四模块留白、无装饰边框；页面不得自行换用原始二维码组件、修改配色或因长载荷移除标志。须保留完整载荷、权限与有效期，新增入口同时验收窄屏和图像解码。

# 本地运行约定

- 用户要求：本地环境始终运行当前工作区的最新代码，包括尚未提交的改动。
- 2026-10-18 起，日常本地环境由桌面宿主接管，使用 personal-local / SQLite，不再连接云端业务数据库或自动接入云端业务资源。当前 `config/local.yaml` 指向 `~/.keeco-dev/config.yaml`；桌面宿主负责操作系统密钥库和后端生命周期，仍由 `scripts/dev.ts` 管理工作区编译与热更新。不要恢复旧云端配置、复制云端凭据或自动导入云端数据。
- `8080` 经 Nginx 转发到工作区的 `4310` API；API 通过 `dev.ui.upstream` 代理工作区的 `5173` Vite 前端。
- 使用现有 `scripts/dev.ts` 管理 TypeScript 自动编译、后端自动重启和前端热更新。
- 不要将本地服务切换到 `.local/service-releases`、独立发布快照或其他检出目录。只有用户明确要求发布环境时才使用发布流程。
- 修改本地运行配置后，核验服务进程的工作目录、8080 的页面源码和实际 API；仅编译通过不代表正在运行的服务已更新。
- 验收、冒烟测试和浏览器联调必须使用隔离的数据存储（客户端宿主用独立 SQLite 数据目录，Web/服务端用独立测试数据库中的临时 schema）、独立附件目录及 cookie 名称，并在结束时清理；禁止向日常使用的共享库写入 `batch*`、probe、fixture 等测试实体或覆盖品牌、登录、模型配置。历史共享库验收脚本已停用，隔离入口见 `scripts/acceptance/README.md`。

# 调试模型调用约束（2026-10-28）

- 用户明确要求：所有调试过程不允许使用模拟模型。涉及模型行为的故障复现、联调、回归验证和验收必须通过实际模型调用完成；禁止用 mock、stub、脚本化模型、固定返回值或预录响应替代真实模型。
- 2026-10-29 澄清：自动化测试（含 CI）可以使用确定性模型适配器测试与模型行为无关的逻辑，如账本、权限、协议、持久化和取消；这类结果只证明被测逻辑，不得表述为模型调用已验证，也不能替代上一条要求的真实模型调试与验收。
- 真实模型调用须走现有模型网关、授权和计量链路，并遵守独立测试数据库、附件目录及数据隔离约定。不得为了调试绕过权限或覆盖日常模型配置。
- 真实模型不可用、缺少配置或调用失败时，须如实报告阻塞及未验证范围，不得静默降级为模拟模型，也不得将已有模拟模型测试结果宣称为真实调用验证通过。

# 发布流程

- 2026-10-29 用户确认：Mac 完整版统一通过 DMG 测试，iPhone/iPad 继续使用 TestFlight；iOS-on-Mac 兼容版不作为 Mac 桌面版。停止 Mac TestFlight 完整桌面对齐及额外独立宿主方案；已保留的 MAS 构建/签名代码属于实验研究，不能当作可发布渠道或能力验收通过。

- 用户于 2026-10-20 更新桌面测试版发布流程：只将完整 EXE 和 DMG 安装包发布到测试服务器 `https://testplatform.tlaic.ac.cn/downloads/desktop/v<version>/`，更新客户端下载目录与链接；不再创建或更新 Gitee Release、附件或发布链接。安装说明、已知问题、校验和及实际验收状态随版本放在测试服务器目录中，不提供需要下载后合并的分卷包。
- 新版完成隔离验收，并确认服务器文件校验、HTTPS 下载及客户端下载链接可用后，再删除旧版服务器下载目录；新版验收失败或发布不完整时保留旧版。既有 Gitee 发布记录不作变更。验收中由用户承担或尚未完成的项目须如实记录，不得把构建通过当作安装验收通过。清理仅针对旧版公开发布物，不删除源码历史、Git 标签或业务数据。具体操作见 `apps/desktop/README.md` 和 `deploy/test/README.md`。
- 测试环境验收通过后，将 `test` 分支合并到 `master` 分支并推送；生产服务器从远端拉取 `master`，在生产服务器构建后部署。不得以传输测试镜像或本地源码快照替代生产的 `master` 拉取与构建流程。
- 本地工作区继续运行当前开发分支，发布分支操作不得把日常本地服务切换到其他检出目录。

# 数据身份与密码学系统约束

- 所有 KeeCo 自有数据实体 ID 统一使用标准、无业务前缀、小写 UUID v7，由后端或受信宿主的数据所有者生成；Node 实现统一调用 `@keeco/ids` 的 `newEntityId()`，禁止另建 UUID v4、自增数字、时间戳或随机字符串实体 ID 策略。关联引用必须使用同一权威 ID。
- 前端（应用端、管理台及未来移动端 UI）禁止任何 UUID 生成策略，包括 `crypto.randomUUID()`、UUID 库、手写算法及间接封装；只能消费后端/受信宿主返回的实体 ID。离线需求也不能豁免此边界，应由受信宿主分配或使用待提交状态。
- 外部协议标识、内容摘要、业务别名、UI 临时 key 和请求幂等标记须与数据实体 ID 明确区分，不得借这些名称规避 UUID v7 约束。前端可使用现有非 UUID 请求关联/幂等工具，但不得将其写成实体 ID。UUID 不是秘密，禁止把它用作密码、API Key、会话令牌或加密密钥。
- 登录密码必须使用带独立随机盐的自适应单向密码哈希，禁止明文、可逆加密、MD5/SHA-1/裸 SHA-256。新方案优先 Argon2id；不具备成熟支持时使用经验证的 scrypt，现有 PBKDF2-HMAC-SHA256 写入不得低于 600,000 次。参数须版本化并结合资源预算验证，旧格式仅用于受控验证与成功登录后的升级，不得新增弱格式写入。
- 需要取回原文的 API Key、第三方凭据和秘密使用成熟认证加密，当前基线为 AES-256-GCM；必须使用密码学安全随机源、避免同密钥 nonce 重用、验证认证标签，并支持密钥轮换。仅需验证的高熵令牌优先只保存安全摘要。禁止自创加密算法、用 `Math.random()` 生成秘密或静默降级为弱算法。
- 主密钥与业务密文分开管理，生产使用受控密钥管理服务或操作系统密钥库；安卓使用 Android Keystore 管理保护密钥。不得将主密钥写入源码、前端包、日志或普通配置导出；确定性开发密钥不得用于真实个人/企业数据。既有弱密钥、旧 ID 和密码格式的整改必须保持引用与可恢复性，不能未经迁移直接重写历史数据或删除解密所需密钥。
- 以上是系统硬约束，不代表全量历史数据和所有实现已通过验收；实施与审计状态见 `docs/reviews/2026-10-08-data-identity-security.md`。

# 产品与架构原则

- 2026-11-02 用户确认：长期个人代理对外默认称呼为 KeeCo，不再保留“考拉”并列身份及新会话旁的专属入口。新会话沿用共享原生会话；旧常驻会话进入普通历史并保留 ID、目标、深链及原授权／暂停边界。旧设置以“常驻会话”明确范围，不作为全局任务开关，查看设置和目标不创建空会话。改名不重写历史数据或重建执行权威，也不代表完整职责运行已实现。

- 2026-10-31 用户明确定位：KeeCo 承载用户在 AgentOS 中长期存在的个人代理，能够承接职责、观察变化、组织工作，并持续与用户协作。职责及工作事实独立于聊天窗口和单轮模型调用，关闭页面不撤销职责；持续运行由受信宿主、事件／时间条件、持久状态、授权和预算共同支撑，模型按需参与判断。可用执行节点缺失时准确呈现等待或暂停，不承诺无条件全天执行。
- KeeCo 在用户明确委托的职责及实际权限内主动发现和推进事项，接住后续补充、纠正与停止；无需用户逐轮重新交代。长期职责引用现有授权，具体工作复用 SessionGoal／Session／Run 和原生委派，不新增独立 WorkItem 或另一套执行权威。个人优先，客户端本机所有者与远端账号的归属边界继续有效；会议、消息、项目等是逐块验收场景，不是产品能力上限。当前依据为 `docs/plans/2026-10-25-companion-long-lived-assistant-design.md`，定位确认不代表完整职责观察与持续协作已实现。
- KeeCo 是灵玑 OS 的产品级呈现，安全管控是其自身能力。建设顺序固定为：先让 KeeCo 自身及原生智能体安全、可管控，再扩展到其他智能体。自身 API、后台、插件、模型／工具调用和原生子智能体都须纳入相应身份、授权、执行约束及审计边界，不能只管控外部接入方。
- 用户明确的最终成果是统一的运行环境、统一的安全授权、统一的记忆和数据管理方式。原生及已接入外部智能体复用 KeeCo 的任务生命周期、资源访问契约、授权及数据治理权威；不同执行引擎、协议和物理存储通过适配接入。统一不要求改造外部运行时，也不意味着全部智能体共享全部记忆／文件或将所有数据集中到云端；外部私有状态未接入时须明示边界。
- 外部智能体接入坚持非侵入与标准协议优先：优先通过 A2A 等标准化协议实现发现、认证、任务委托、状态／产物交换及对端支持的控制；不以注入代码、替换运行循环、读取私有凭据或接管既有进程作为接入前提。协议、版本和支持能力逐项协商验证；框架／应用已安装不等于可调用或已受控。
- 外部接入优先 A2A，CLI 可作为补充适配。CLI 须优先使用正式非交互接口和结构化输入输出，逐版本验证审批、恢复、取消及跨平台能力；不因协议失败而静默退回 CLI，也不能为跑通而跳过权限。使用 JSON-RPC／stdio 或在 CLI 外包装服务不自动代表 A2A 兼容。
- 2026-10-20 用户明确外部智能体接入与运行首期只在桌面端提供，云端 Web 暂不纳入，不为此建设云端外部 Agent 执行、调度或 Web 到桌面的转发通道。桌面复用共享会话组件，由受信宿主及后端能力装配决定可用性；该阶段性能力范围不产生另一套会话系统，也不改变两端自身及原生智能体的安全管控要求。
- 外部管控保证必须限定在 KeeCo 掌握的协议交互及资源执行点；对端报告、KeeCo 已观察和已强制执行的事实分别记录。撤销 KeeCo 资源访问不等于停止对端全部活动，取消请求不等于停止确认；不能以统一界面或遥测冒充对任意外部运行时的全面防护。实施顺序和验收边界见 `docs/plans/2026-10-20-agent-control-sequencing-design.md`。

- 2026-10-29 用户决定：客户端（桌面、手机、平板）不保留账号信息，只通过本机设备和连接工作。首次启动由受信宿主创建本机所有者（UUID v7），直接使用，不要求注册、登录或设备登记，也不创建本地账号或 `default` 等占位身份。统一账号只存在于 Web／云端身份权威中；客户端通过“连接”引用远端 `accountId` 使用账号能力，本地数据归属不随连接、断开或切换账号改变，连接时不静默上传本地数据。不得以 MAC 地址、硬件序列号等硬件标识作为身份或凭据；设备身份由宿主生成的随机设备密钥（保存在系统密钥库）证明。现有 `default` 账号及认领记录为待迁移的历史数据，按可恢复迁移处理，不得直接删除或改主键。设计与迁移见 `docs/plans/2026-10-29-device-owner-identity-design.md`；2026-10-31 已进入实施与隔离验收，当前进度及未完成项见 `docs/reviews/2026-10-30-client-local-owner-migration.md`，不得据此宣称全部客户端已验收通过。统一 IAM、联邦认证与 Agent 授权的目标设计见 `docs/plans/2026-10-13-iam-federation-agent-authorization-design.md`，不得把提案视为已实现能力。
- 统一账号是人的唯一应用主体，以 `identity_accounts.id` / `accountId` 为权威标识，沿用后端分配的标准小写 UUID v7；登录、绑定或解绑登录方式、加入或退出企业、个人存储重建不得重新分配账号 ID。邮箱、手机号、飞书 open_id/union_id、租户 ID 与历史 userId 均不是统一账号主键。
- 密码、验证码、飞书及其他登录方式必须经服务端验证并解析到同一个统一账号；外部身份按提供方及其实际应用/发行方作用域唯一绑定一个账号。没有外部绑定不等于没有旧账号，绑定已有账号与注册新账号必须明确区分；不得静默另建账号绕过关联，也不得仅凭姓名、企业成员关系或客户端填写的邮箱自动合并、提升个人账号权限。按用户 2026-10-14 明确要求，飞书服务端验证返回的邮箱可在唯一匹配已有账号、无绑定冲突时自动建立首次飞书绑定并登录；保留原 accountId、密码、资源和权限，不合并两个账号。返回有效邮箱且无任何已有账号匹配时，自动注册并登录，邮箱作为账号查重依据；不得为冲突邮箱或缺失邮箱创建占位别名账号。缺失邮箱、匹配歧义或已有绑定冲突仍须显式证明账号归属。
- 企业和团队只是账号的成员关系与资源授权来源。新增成员、目录同步或导入不得以创建成员记录为由隐式创建另一个人的账号。旧 userId 只用于成员及历史业务引用，兼容入口必须显式解析权威 accountId；认证证明的来源、强度和适用范围仍须校验，统一标识本身不授予权限。
- Web 端用户中心展示和复制的“账号 ID”必须来自后端权威 accountId（客户端不展示账号 ID，只在连接信息中引用远端账号），禁止用 userId、截段拼接、散列或展示别名冒充账号 ID；读取失败应显示明确状态，不得退回另一类 ID。各业务域不得自行生成账号标识或自行合并身份。
- 重复账号及历史标识整改必须先核验归属、完整列出凭据/会话/资源/权限引用，再制定可审计、可恢复的迁移；禁止只移动成员关系后留下有效空账号，或未经迁移直接改主键、删除旧账号。以上为目标硬约束，不代表现有兼容路径已完成升级；现状与验收要求见 `docs/plans/2026-10-13-unified-account-identity.md`。

- 业务命名按实际职责表达：智能体目录使用 AgentCatalog，授权使用 AgentGrant，反馈使用 Feedback；不再新增 AaaS/aaas 命名或用户文案。旧名称仅可保留于已执行的历史迁移、旧数据解析和明确标注的兼容入口，不能继续作为新业务接口、类型、表名或样式前缀。
- 2026-10-31 用户确认：对外部系统的访问统一为“外部应用”（飞书、企业微信、钉钉、微信、Telegram、腾讯会议、CalDAV、GitHub、Gitee、HTTP 服务、远程 MCP 等），与 KeeCo 自有的“内置应用”（日程、会议、会话与消息、待办、文档、文件、数据、白板、项目与代码、成员与通讯录、通知等）对等：外部应用作为内置应用的来源、送达或后端接入，只有内置应用覆盖不了的能力才是外部特有权限项；内置应用已覆盖的领域，智能体一律申请系统权限。权威不搬家：本地内容在本地，外部内容以外部为准，内置应用呈现合并视图并标明来源；修改写回原处，新建默认写本地。外部数据存放在按安装划分、独立加密的应用数据容器中。人和智能体共用权限项、授权记录与调用路径，智能体不超出发起人权限；个人层面也无隐式默认，智能体须声明会调用的权限项，按需授权，可一次确认多项；企业安装默认不开放。现有每一项领域与外部接入都须有明确去向，不得在改造中丢失。不再新增 connector／connection 作为外部系统的业务命名或用户文案，“连接”只指客户端连接远端账号；用外部平台登录属于身份层，不授予权限项。设计见 `docs/plans/2026-10-31-app-system-authorization-design.md`，不代表已实现。 2026-11-01 分类澄清：系统应用只指 KeeCo 接入 Linux、Windows、macOS、Android、iOS 原生日历、通讯录、笔记等应用，可作为内置领域来源；实际调用受受信宿主、具体设备／OS 版本适配和 OS 授权约束。商店和 KeeCo 领域权限不授予 OS 权限，原始数据权威不搬家。

- 插件使用必须采用明确的版本策略：固定已安装版本，或跟随当前安装的最新生效版本。版本或配置更新不得要求用户移除、重新选择插件后才能继续；新任务由后端解析版本，已启动任务保留其执行绑定，停用、撤销及操作权限仍须校验。

- 新记忆系统不再接入或兼容 `tl-memory` 及相关服务；不得恢复依赖该服务的旧桥接。记忆治理、存储与检索通过 KeeCo 自有中立端口推进。

- 用户明确的核心理念：人先是自己，然后才是员工。设计顺序是先完成个人使用体验，再通过企业成员关系扩展资源、协作和治理能力，并约束企业范围内的使用。
- 用户始终是自己，账号是基础；企业、团队成员关系只增加可用资源、能力和授权，不产生需要用户切换的个人/企业工作空间。不得依据聊天内容、当前页面或所选企业推断用户正在“个人使用”或“企业工作”。
- 加入企业不覆盖个人配置，不自动转移会话、交心、记忆或个人资源；退出企业不删除独立账号与个人资源。现有 tenantId 仅用于内部归属、隔离和历史兼容，不能作为产品要求用户切换空间的理由。
- 企业策略跟随具体资源及操作：实际使用企业工具、模型、智能体、资料和衍生结果时校验授权、成员状态及相应约束；切换会话或入口不能绕过约束，使用企业能力也不将整段会话或全部个人记忆交给企业。
- 后续功能先验收“无企业、无管理员介入”的个人使用闭环，再验收企业资源扩展、策略限制及离开企业后的行为。产品原则不等于相关能力已经实现。

# 产品与架构参考

- 2026-10-24 用户要求：应用端所有功能页面最多保留主标题和次级标题，按标准 APP 收敛信息层级；不堆叠介绍段落、重复标题、逐项解释或设计／架构说明。常规入口以名称和必要状态呈现。错误、保存结果、授权范围及操作后果只在相关状态或操作处准确说明，不删除影响用户决策的信息。手机文件仅浏览与预览，不提供内容编辑；沿用共享读取与授权契约，不另建移动端业务系统。

- 全局左侧始终承担项目／会话导航，文件浏览不得替换或隐藏项目／会话列表。项目文件树放在工作区标签页内，文件打开后与编辑器同处标签栏下方；Git 变更沿用工作区标签页，不占用全局左侧导航。
- 项目归一以相同本地文件夹为约束；仅名称相同不足以归一，没有本地文件夹依据的项目保持独立。导航归一不改变原项目、会话的权威 ID、资源归属或授权。

- 会话页面必须使用同一套共享会话系统组件；会议以插件贡献录音控制、转写、AI 记录和工作区标签，不得替换会话流程、覆盖全局导航／消息／输入框样式或隐藏既有会话操作。桌面客户端与 Web 端保持会话功能统一；平台差异限于宿主能力适配及用户明确的阶段性交付范围（当前外部智能体仅桌面端），不能发展成两套业务界面。验收须区分本机 Web 与在线 Web 后端，未接入或未验收的能力不得宣称一致。
- 不新增或保留 `personal-web` 产品模式、配置分支、工作空间或独立会话实现，也不为此预留兼容入口。在线 Web 同样属于统一账号下的一套应用；SQLite／PostgreSQL、本机／服务器只是后端存储与运行适配，不能要求用户据此切换身份或业务界面。

- 设置中的可用选项必须具备完整的保存、加载和实际消费路径；重新打开或重启后恢复已保存值，修改后由对应功能使用，不得仅维护展示状态。会话显式覆盖与全局默认值须区分；存储或接口失败不能宣称保存成功，模型不支持的选项须说明实际生效边界。
- UI 按钮层级（2026-10-30 更新，取代"应用端操作一律文字按钮、保存用透明主题色文字"）：按钮样式按它在当前视图中的角色选择，不再强制文字样式。每个视图区域（页面头部、弹窗、独立表单、空态）最多一个实心主按钮，用于要完成的那个动作；与之并列的独立命令用描边；行内、工具栏、列表行、复制、导出、切换、取消等轻操作用文字或图标；危险确认用实心危险色。不为简洁把主要动作降为文字，也不为醒目把普通操作升级。保留悬停、键盘焦点、禁用状态及足够的点击区域。层级表与组件对应关系见 `docs/plans/2026-10-30-design-tokens-and-page-skeletons.md` 第 2.10 节，由共享组件实现。
- 桌面客户端与 Web 前端的页签／视图切换激活态统一为文字下方与可见标签文字等宽的直横线（2026-10-22 更新，不再固定为短线）；图标与关闭按钮不计入文字横线宽度；禁止圆角框、胶囊色块、描边或跟随按钮圆角弯曲的内阴影底线。规则由共享组件负责，文件标签、设置、商店、办公编辑器与动态界面同样遵守；保留键盘焦点、禁用状态及足够点击区域。
- 弹窗与抽屉通过 `@keeco/components/basic`（组合表单通过 `advanced`）的 `overlaySize` 选择容量；宽度、移动断点、滚动和安全区域由共享组件管理。应用侧禁止传入固定宽度、自行计算视口比例或覆盖弹窗内部样式。

- 应用商店（App Store）重做为目录、版本与安装的唯一权威，承担市场、管理、授权与可观测；商店不授予权限。打开商店默认落到内置应用。2026-11-02 更新：应用为发现和管理主体，顶部保留“全部、内置应用、系统应用、外部应用”快捷视图；智能体、技能、工作流、模型、插件按真实直接组成形成多标签展示，不再并列成互斥分类。独立自建/第三方应用在“全部”及原应用搜索中可达，不强塞进内置或外部平台；部件多应用复用，组成、依赖、领域与资源使用分开，标签不赋权。无企业时不隐藏内置应用（含成员与通讯录），插件组成及原管理入口对个人可达。现有 plugin-market、多套安装表与平行目录是待迁移历史，迁入后关闭旧写入。装配、导入与来源治理放在管理入口，不铺在浏览目录中。列表与详情统一对齐技能页面，整行进入详情，不再增加重复的“查看详情”按钮。分类切换保持同一应用商店窗口。设计见 `docs/plans/2026-10-31-app-store-system-design.md`，不代表已实现。 历史 kind=system-app、manifest.systemApp 仍为内置领域兼容键，不得重解释为 OS 或改写同 revision 的不可变描述／摘要／证明；浏览用 builtin-app／os-app 分开，旧 system-app 深链保留内置语义。OS 来源须使用明确的存储 kind 与前向安全迁移，实际可用性以宿主及验收为准。应用组成架构见 `docs/plans/2026-11-02-app-composition-design.md`；复用商店条目/版本/安装及原授权/执行权威，不能把设计确认当作组合安装已实现。

- 2026-11-02 用户确认：先完成应用体系可视化。Harness 只使用本机已安装且生效的确定版本；新版只在对应应用行或详情中提示和提供更新操作，并在左侧菜单标徽标；不添加全局更新按钮、组成筛选或发布者搜索。Harness、固定绑定、生效修订等内部运行概念不作为产品面板展示，解耦只作为实现与验收约束。商店页面、发布目录、更新检查/下载/扫描及版本比较不能成为 Harness 开始、继续或调用工具的同步依赖。运行固定原版本/配置绑定，成功更新仅供后续新运行；不支持新旧并存时延迟激活，不能为更新中断或阻塞原有效版本的运行。复用既有安装记录，由受信宿主中立端口提供本机运行描述，不另建目录/安装权威；显式停用、安全撤销与资源权限仍走原控制链，不能与普通新版提示或撤下发布混同。此为目标约束，原型/设计不代表运行解耦已实现。

- 2026-11-02 用户确认：商店不保留“浏览应用／已安装”切换，安装状态使用原筛选。HTTP 等通用协议能力不作为普通应用展示；具名外部服务接入仍按实际用途和提供方边界判断，已有 HTTP 历史记录、授权和执行路径保留，不因目录收敛删除。

- 2026-11-01 用户更新：内置应用不需要用户安装，随产品由受信宿主完成真实准备并直接打开；内置应用不提供安装、启用、卸载步骤，不以目录存在冒充可用。“谁可使用”合并进“权限声明”，同一列表管理实际权限，暂不区分智能体，按当前所有者＋应用＋权限项及范围生效。复用现有授权权威；保留真实发起人、声明、派发、资源与撤销校验，不把旧逐智能体授权静默扩大为应用通用授权。系统／外部应用及其他类型的安装、OS／平台授权要求保持。此规则优先于本文件及旧设计中的相冲突描述，实施状态以代码与验收为准。

- 产品文案、设计文档、源码目录与样式名称使用 KeeCo 自有职责表达，不写外部项目的借鉴、对标或参考说明；参考调研在项目外维护。实际依赖、协议兼容标识及依法保留的许可证和来源声明不改写。
- 个人优先与统一模型网关的场景、现状和改进建议见 `docs/plans/2026-10-07-personal-first-model-gateway-design.md`；该文档为设计提案，不能视为能力已实现。

# 文档权威与长任务

- 当前事实以代码、测试和本文件为准。设计依据只看 `docs/plans/README.md` 索引中列为"当前依据"的文档及用户本次指定的文档；索引之外的 plans、`docs/reviews` 审查记录和 `docs/archive/` 均为历史证据，不得当作待执行计划或完成状态。回答"是否已实现"先查代码和测试。新增或取代设计文档时同步更新索引，被取代的移入 `docs/archive/plans/`。历史阶段代号（K01、C01–C12、P01–P16、F01–F08、US01–US14、M06）、DSH 命名文档和 2026-10-19 删除的根目录 KEECO 台账只作导航，不要恢复。
- 跨多个模块或需要多轮上下文压缩的任务（包括 `/goal`）：开始时把用户原话要求、设计图路径、验收标准和不做范围写入对应的 `docs/reviews/` 记录（已有则追加），每完成一块就更新进度和未完成项；上下文压缩或恢复后先重读该记录再继续，不凭摘要回忆裁剪需求。按可独立验收的块推进并逐块报告，部分完成不得表述为整体完成。
- 其他智能体（包括被委派的 CLI 智能体）可能同时修改本工作区：编辑前重读目标文件，遇到非本次产生的改动时保留并在其基础上修改，不回退、不覆盖。

# 工程上下文

## Runtime and architecture rules

- Plugin system means Cordis plugins. User-facing plugin lists come from real Cordis Profile/Loader declarations, sealed native entries and current-process Fibers — not tool offers, MCP connection records or market packages. Discovery grants neither Agent execution bindings nor rights to unload infrastructure. Keep business capability ports separate under the same Cordis ownership.
- Use the local Cordis kernel and KeeCo-owned contracts. Upstream source, logic, interface shapes and Profile/Include semantics may be reused with attribution, but never import, re-export, alias or dynamically load DSH application runtime modules, restore the 23 removed mirror workspaces, or copy upstream packages to satisfy their dependency graph. Never mix upstream services with the local kernel. Behavior contracts: `runtime/KEECO-CONTRACTS.md`; reuse map: `runtime/ADOPTION-MAP.md`.
- Session is the single product conversation identity (builtin sessions plugin, `packages/plugins/src/builtin/sessions`). Assistant and Collaboration are retired as product/business concepts: no AssistantSessionService, assistant_* business writers, Collaboration aggregate/mode/root ID, outer-run authority, dual membership mirrors or `@keeco/collaboration` dependency. `role="assistant"` stays valid at model protocol/history boundaries — do not globally replace it. Independent WorkItem tracking is retired (`runtime/WORK-ITEM-RETIREMENT.md`). Retire duplicate authorities instead of adding another engine; preserve the execution ledger, input evidence, fences and receipts.
- Retain correct ledger, persistence and stream logic; avoid unnecessary large rewrites. Physical DB names and persisted keys/values change only through new migrations; applied migrations are immutable.
- KeeCo replaced an older Go backend and is still migrating: serving static assets does not mean the business API exists. Never fake login or Agent execution; never add Go code, proxies, RPC bridges or fallback to the Go backend.

## Commands

Node 24 / npm 11 only (`.nvmrc`, `engine-strict=true`). ESM TypeScript, strict, project references (`tsc -b`). npm workspaces: `apps/*`, `packages/*`, `src/client`.

```sh
npm ci                  # install (single lockfile)
npm run setup           # create config/local.yaml if missing
npm run infra:up        # local PostgreSQL (docker, port 55432)
npm run dev             # tsc --watch + API on 127.0.0.1:4310
npm run dev:client      # Vite 5173, /api proxied
npm run build           # build:server (tsc -b) + build:client
npm run lint            # includes scripts/check-boundaries.mjs
npm run check           # lint + typecheck + server/client tests + build + format
npm run cli -- doctor   # also: monitor | runs | users | db migrate | acp | secrets
```

## Tests

- All backend tests live in root `tests/`. `npm test` = `build:server` + `vitest run`; tests import packages from `dist`, so build first when running `npx vitest run tests/foo.test.ts` directly. Single file: `npm test -- tests/foo.test.ts`. Frontend: `npm run test:client`.
- `fileParallelism: false` — files share one integration DB and TRUNCATE each other; don't circumvent.
- `api-*.test.ts` = route suites; `*.pg.test.ts` = real Postgres; `tests/integration/` = A2A/ACP/MCP interop; `tests/helpers/p21a-pg.ts` = throwaway-schema PG harness.
- PG-backed tests **skip silently** without `.local/test-database.yaml` (`database.connectionString: postgresql://keeco:keeco_dev_only@127.0.0.1:55432/keeco`, `maxConnections: 3`). A green run without it proves nothing about PG paths.
- During development run targeted tests, typecheck and lint; before delivery run `npm run check` plus relevant integration checks. Test behavior, shutdown and failure boundaries, not just interfaces.

## Code map

- `apps/api` — Fastify gateway. `src/index.ts` → `buildApp` in `src/app.ts` (Web/server composition root: `Pg*` stores with `InMemory*` fallbacks, `register*Routes`). Client hosts use the personal-local SQLite composition in `src/local-entry.ts`. Feature modules `src/<feature>.ts`: validate → map errors → call service. Cordis assembly: `src/runtime.ts`.
- `apps/cli` — operator CLI and standalone worker (`src/worker.ts`, `worker` profile). `HarnessBootstrap` is created first and closed last in both entrypoints.
- `packages/plugins` — ordered versioned bundles → profiles (`api`/`worker`/`office`) → local Cordis loader. Only pre-registered trusted modules load; code replacement requires a verified `sha256:` publication. Don't build a parallel runtime or another plugin registry (`cordis-runtime` is forbidden).
- Run/call/attempt/checkpoint state lives only in the database ledger; in-process state is never authoritative and restart recovery replays the ledger.
- Packages: `contracts` (browser-safe Zod only, enforced), `agent-runtime` (authority ledger, submit→step→dispatch→receipt, leases, cancellation, budgets), `execution-plane` (integration hub: execution targets/receipts, isolated subprocess host, ModelClient adapters, `AgentRunOrchestrator`), `harness` (host/runtime contracts; no DSH modules, business implementations or apps), `model-gateway` (DB-authoritative catalog/credentials), `identity`, `document`/`office`/`office-kernel`, `plugin-platform`, `protocol-a2a`/`-acp`/`-mcp`, `skills`, `imports` (imported ≠ executable), `monitor` (diagnostics only), `storage`, `config`.
- `src/client` — shared React 19 + AntD v6 + Vite frontend for Web, desktop and mobile; shared components in `@keeco/components` / `@keeco/shared`; may only reach browser-safe code, `@keeco/contracts` and vendored plugin packages. `npm run frontend:check` reporting `PENDING` is not an acceptance signal.

## Config, HTTP, database, boundaries

- Services read validated YAML only (`config/local.yaml`, `--config`). Never read `process.env`/`.env` in `apps/` or `packages/`. Model providers, credentials, routes and grants live in the database, never YAML. Never commit `config/local.yaml` or secrets.
- New endpoints go under `/api/v1/*`; scoping comes from the authenticated principal. `/api/self/v1/*` and `/api/center/v1/*` are thin legacy aliases — never add new self/center branches.
- Client hosts use per-installation SQLite owned by each domain store; Web/server uses PostgreSQL schema `keeco`. Migrations: hand-written `migrations/NNNN_snake_name.sql`, transactional, advisory-locked, checksummed; never insert before applied ones; `0113_*`/`0114_*` UUID rewrites are flag-gated. `npm run db:migrate` (`--through NNNN` for a prefix). New migrations usually need a `*.pg.test.ts`. Keep PG pools ≥ 2 connections with the standard plugin lifecycle.
- Boundary guard (`scripts/check-boundaries.mjs`): no Go; YAML-only config; `packages/**` never imports `apps/**`; `contracts` browser-safe; no desktop-shell/cloud SDKs in packages; client code can't reach Node/Cordis/backend. Don't weaken without tier metadata (TIER NOTE).
- Untrusted plugins/tools never run in the API process; Cordis Context and worker threads are not tenant security boundaries.
- Style: two spaces, single quotes, semicolons, Prettier (`npm run format`); backend relative imports use `.js`; Cordis typings need `moduleResolution: Bundler`. Don't commit or publish unless the task requires it.
