# AOHP 对 KeeCo 手机架构的参考价值

日期：2026-10-02。性质：公开资料与选定源码的静态架构对照；没有构建 AOHP、启动模拟器、执行其脚本或复现基准。本报告提出建议，不修改既有设计的状态或授权新实施范围。

**结论：值得借鉴其界面观察、事件、成果和敏感数据的接口设计；KeeCo 继续以普通 Android App 为首期宿主。AOHP 的系统改造不能作为官网安装 App 自带的能力。**

## 1. 核对对象与部署差异

确认项目是 [aohp-os/aohp](https://github.com/aohp-os/aohp)，即 Android Open Harness Project。项目声明自己是早期研究原型，演示来自编译后的 AOSP 系统镜像。

本次读取的固定提交：

| 仓库                     | 提交                                       | 读取范围                                                                 |
| ------------------------ | ------------------------------------------ | ------------------------------------------------------------------------ |
| aohp                     | `b8ab9e98a2bd51f7fbd01a95d3b45dca078c5884` | CLI 协议、感知/动作/事件/文件/沙箱/生成应用的说明，UDAGen 模型与生成管线 |
| platform_frameworks_base | `a2d4a80ba16211ac73eee4baf6e73d6c7ba669fe` | 虚拟显示、事件、文件、Vault、敏感字段、数据来源与审计等系统服务          |
| AOHPAgentDriver          | `16d0d8d88b8fafc52f52f34d51728e17a74796c7` | 系统打包声明、权限、占位入口、rootfs 说明                                |

[系统清单](https://github.com/aohp-os/local_manifests/blob/main/aohp.xml)替换了 Android framework、system core、SELinux policy、Launcher 等仓库。[驱动构建声明][driver]使用平台证书和 privileged 安装；[权限文件][permissions]包含自定义虚拟显示管理权限及事件注入等权限。它不是一个只依赖普通用户授权的 APK 方案。

KeeCo 当前目标是个人手机上的国内渠道/官网安装 App。普通 App、企业受管应用、OEM/定制系统应作为能力不同的宿主；受管设备身份不自动获得 AOHP 的系统权限。以后有厂商合作时，可在同一能力端口下增加系统实现，首期不依赖它。

## 2. 值得采用的六个方向

### A1：把界面观察做成紧凑、版本化的语义对象

AOHP 的[感知接口][perception]提供紧凑 UI 树及节点/区域截图；[动作接口][actions]支持针对节点的动作，并要求界面变化后重新读取。

KeeCo 草案已有“节点优先、必要时截图”的原则，宜补成具体观察契约：来源应用、显示区域、窗口、观察版本、节点引用、可用动作、必要文本、截图引用及完整性状态。节点引用只在对应观察范围内有效；动作前复验目标，不能把过期节点 ID 当永久地址。对模型只提供当前任务需要的子树与变化，降低上下文开销。

这是公共协议加 Android 适配的扩展，不需要第二套界面执行引擎。普通 App 只能规范化实际获准取得的数据，不能继承 AOHP 的系统级可见范围。

### A2：增加任务范围内的短暂事件订阅

AOHP 的[事件接口][events]采用注册、读取、注销；其[系统实现][event-code]有序号、容量、过期时间和丢失计数，可补充瞬间消失的界面反馈。

KeeCo 当前草案主要描述动作后重新观察，尚未明确 Android 观察事件流。建议在操作前订阅相关事件，按来源应用、任务、时间范围筛选，结束即注销；输出缺口、权限撤销和失效状态。普通 App 的具体事件来源及覆盖率需要真机验证，不能承诺系统全量通知或 Toast 捕获。

观察事件缓冲与 Run 的持久事实日志分开。被用来判断任务结果的证据按保留政策关联到已有 Call/Attempt；一条“成功”提示也需要核对来源和操作对象，不能单独证明业务成功。不新增全局事件总线或独立任务状态权威。

### A3：动作回执直接携带成果引用

AOHP 的[文件接口][files]可在 GUI 操作后报告生成文件，并将文件交给分享流程。[文件实现][file-code]包含前后快照差异与候选结果；候选存在不等于已经证明该文件由本次动作产生。

KeeCo 可以把“导出后找文件”改成显式成果交接：回执关联既有 Artifact/资源 ID、来源 Call、文件类型、可读范围和内容版本。跨设备传递授权资源，手机保留 URI 授权；不把设备本地路径当全局资源地址。并发文件变化时核验来源，无法确认则保留候选状态。

已有 Artifact、文件端口和来源规则可以复用；缺的是安卓动作到这些领域的明确映射。

### A4：敏感数据尽量通过受控引用使用

AOHP 的[UI 清洗实现][sanitizer]可把声明或规则识别的敏感文本换成 Vault 引用，[Vault][vault]和[来源跟踪][taint]保留对应值与元数据。其识别覆盖与持久化还有限，不能据此宣称全面防泄露。

KeeCo 建议首先覆盖自身管理的凭据、联系人字段、选定文件中的明确敏感字段和已适配应用字段。模型取得“某地址/某字段”的引用，执行端在已批准的目标位置解析使用；引用绑定主体、工作空间、用途、目标、期限及撤销状态。发送给云模型、日志、生成页面、成果导出都消费同一数据策略。

这比仅在工具调用时检查权限更完整，但也不是自动获得整个 Android 系统的信息流控制。派生摘要和截图可能再次携带敏感内容，仍需对应的边界处理与验证。

### A5：将常用任务保存为专用应用入口

AOHP 的 [UDAGen 数据模型][uda-model]描述页面、数据绑定、动作和导航；[生成管线][uda-pipeline]消费需求/设计规格并生成应用文件。

KeeCo 可以先做可保存的任务表单与结果页面，例如“行程整理”“会议待办”，由已声明的输入 schema、精确能力绑定和结果视图组成。入口使用现有应用目录与权限贡献机制，执行仍进入 Session/Run，避免再建一套“小应用后端”。

首期采用受约束的声明式页面比任意生成可执行代码更容易保持授权边界。该方向属于后续产品扩展，不是首个安卓动作闭环的前置条件。

### A6：一个业务能力允许多种执行路径

AOHP 的论文提出 API、CLI、结构化 UI、视觉 UI 的统一交互方向。[论文系统设计](https://arxiv.org/html/2606.23449v1#S3)

KeeCo 已有能力及执行目标契约，宜增加路径选择与降级规则：在已授权条件下优先选择有明确业务回执的接口，其次使用系统入口或结构化界面；视觉路径需要独立可用性检查。CLI 只属于具备相应授权与隔离的宿主，不成为普通手机的默认能力。

不同路径若效果、数据去向或权限需求不同，应作为不同能力变体固定。不能因 API 失败就自动扩大到屏幕抓取或更高权限路径。此项是现有能力契约的细化，不需要新的插件注册表。

## 3. 不宜直接移植的实现与需要保留的 KeeCo 约束

| 源码或资料中的事实                                                                              | 对 KeeCo 的影响                                                                                                 |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [虚拟显示服务][display]依赖系统服务及自定义权限                                                 | 普通 App 首期继续对活动界面执行排他调度；后台多显示执行留给未来系统宿主，不能承诺任意手机边用边自动操作其他应用 |
| [沙箱说明][sandbox]使用设备上的 Linux chroot；[rootfs][rootfs]包含 Alpine、Python 和 pip        | 不纳入轻量手机默认包；代码执行优先由明确选择的 PC/服务器承接，未来本地执行环境单独评估隔离与成本                |
| [CLI 请求][rpc-schema]主要是 id、method、params；[客户端][rpc-client]是 WebSocket 请求/超时处理 | 不替代 KeeCo 的命令幂等、授权绑定、lease/fence、回执与未知结果恢复；RPC 超时不能直接判定外部动作失败            |
| [Vault][vault]和[来源跟踪][taint]使用内存 Map；[审计实现][audit]是默认最多 512 条的内存环形缓冲 | 可借鉴接口，持久数据与企业审计继续进入 KeeCo 的既有存储、保留和恢复体系                                         |
| [批准缓存][approval]按应用、资源 ID、动作种类缓存十分钟                                         | KeeCo 继续绑定具体请求、参数摘要、目标和政策修订；不直接移植成同控件重复操作的宽泛授权                          |
| [生成管线][uda-pipeline]在缺少结构化输入时可以先生成 mock 接口材料                              | 生成页面完成不等于真实能力接通。展示、接口绑定、权限与业务结果分别验收，不能用 mock 宣布完成                    |

上述属于适配边界和选定代码的观察，不是完整安全审计结论。特别是部分权限检查、清洗和系统钩子跨多个仓库，本文没有穷尽其调用路径。

## 4. 评测结果如何使用

[论文评测](https://arxiv.org/html/2606.23449v1#S7)使用 30 个自建移动任务：检查点加权完成率从 54.44% 到 75.56%，AOHP 完整解决 20/30 个任务。Token 降低 51.55% 来自两组都完整解决的 11 个任务。安全案例基于专门标注的支付测试应用。

这些是作者报告的特定环境结果，本次未复现。它们支持“改善接口可能减少交互步骤和上下文开销”的研究方向，不能作为 KeeCo 普通手机的成功率、成本或企业安全承诺。

KeeCo 验收应对相同任务、模型、应用版本和设备条件比较：结构化观察与视觉观察的步骤数、时延、Token、错误目标操作、人工接管、恢复和结果未知比例。遇到缺失事件、错配文件、失效观察、权限撤销和进程终止时，也必须有清楚结果。

## 5. 对当前草案的增量建议

对照[手机与 Android 草案](../plans/2026-10-02-mobile-app-android-capabilities-design.md)与[执行契约](../../runtime/HARNESS-EXECUTION-CONTRACTS.md)：

1. **优先补契约**：版本化界面观察、任务范围事件订阅、动作成果引用。它们直接影响执行准确性与恢复证据。
2. **同步补数据边界**：敏感值引用及出口检查，先覆盖明确可控的数据源；审批继续绑定具体动作内容。
3. **保留宿主扩展点**：普通 Android 与未来 OEM 系统实现共用端口，各自声明实际能力；企业管理不冒充系统权限。
4. **后续产品增强**：将成熟任务保存为声明式应用入口，通过现有应用目录、Session 和执行体系运行。
5. **维持既有底座**：本地 Cordis 的装配归属、单一 Session/Run 权威、持久回执和移动 SQLite 适配继续成立；AOHP 不替代这些设计。

本轮只新增此对照报告，没有向产品引入 AOHP 依赖或移植源码，也未修改移动草案及其交付范围。

[driver]: https://github.com/aohp-os/AOHPAgentDriver/blob/16d0d8d88b8fafc52f52f34d51728e17a74796c7/Android.bp#L17
[permissions]: https://github.com/aohp-os/AOHPAgentDriver/blob/16d0d8d88b8fafc52f52f34d51728e17a74796c7/privapp-permissions-aohp.xml
[rootfs]: https://github.com/aohp-os/AOHPAgentDriver/blob/16d0d8d88b8fafc52f52f34d51728e17a74796c7/rootfs/README.md
[perception]: https://github.com/aohp-os/aohp/blob/b8ab9e98a2bd51f7fbd01a95d3b45dca078c5884/skills/aohp-perception/SKILL.md
[actions]: https://github.com/aohp-os/aohp/blob/b8ab9e98a2bd51f7fbd01a95d3b45dca078c5884/skills/aohp-ui-actions/SKILL.md
[events]: https://github.com/aohp-os/aohp/blob/b8ab9e98a2bd51f7fbd01a95d3b45dca078c5884/skills/aohp-event-stream/SKILL.md
[files]: https://github.com/aohp-os/aohp/blob/b8ab9e98a2bd51f7fbd01a95d3b45dca078c5884/skills/aohp-file/SKILL.md
[sandbox]: https://github.com/aohp-os/aohp/blob/b8ab9e98a2bd51f7fbd01a95d3b45dca078c5884/skills/aohp-sandbox/SKILL.md
[rpc-client]: https://github.com/aohp-os/aohp/blob/b8ab9e98a2bd51f7fbd01a95d3b45dca078c5884/cli/aohp/src/client.ts
[rpc-schema]: https://github.com/aohp-os/aohp/blob/b8ab9e98a2bd51f7fbd01a95d3b45dca078c5884/cli/aohp/src/schema.ts
[uda-model]: https://github.com/aohp-os/aohp/blob/b8ab9e98a2bd51f7fbd01a95d3b45dca078c5884/udagen/models.py
[uda-pipeline]: https://github.com/aohp-os/aohp/blob/b8ab9e98a2bd51f7fbd01a95d3b45dca078c5884/udagen/pipeline.py
[event-code]: https://github.com/aohp-os/platform_frameworks_base/blob/a2d4a80ba16211ac73eee4baf6e73d6c7ba669fe/services/core/java/com/android/server/aohp/AohpEventStreamService.java#L47
[file-code]: https://github.com/aohp-os/platform_frameworks_base/blob/a2d4a80ba16211ac73eee4baf6e73d6c7ba669fe/services/core/java/com/android/server/aohp/AohpFileBridgeService.java#L348
[sanitizer]: https://github.com/aohp-os/platform_frameworks_base/blob/a2d4a80ba16211ac73eee4baf6e73d6c7ba669fe/services/core/java/com/android/server/aohp/AohpUiTreeSanitizer.java
[vault]: https://github.com/aohp-os/platform_frameworks_base/blob/a2d4a80ba16211ac73eee4baf6e73d6c7ba669fe/services/core/java/com/android/server/aohp/AohpVaultService.java
[taint]: https://github.com/aohp-os/platform_frameworks_base/blob/a2d4a80ba16211ac73eee4baf6e73d6c7ba669fe/services/core/java/com/android/server/aohp/AohpTaintTrackerService.java
[audit]: https://github.com/aohp-os/platform_frameworks_base/blob/a2d4a80ba16211ac73eee4baf6e73d6c7ba669fe/services/core/java/com/android/server/aohp/AohpSecurityAuditLog.java
[approval]: https://github.com/aohp-os/platform_frameworks_base/blob/a2d4a80ba16211ac73eee4baf6e73d6c7ba669fe/services/core/java/com/android/server/aohp/AohpSecurityBridgeService.java#L65
[display]: https://github.com/aohp-os/platform_frameworks_base/blob/a2d4a80ba16211ac73eee4baf6e73d6c7ba669fe/services/core/java/com/android/server/aohp/AohpVirtualDisplayService.java#L116
