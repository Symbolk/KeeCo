# Browser-use / Computer-use 的 Cordis 接入评估

日期：2026-10-11。状态：源码研究与设计建议，尚未实施或完成运行验收。

后续体验提升、三类工作场景和对标指标见 [Agent 体验提升评估](2026-10-11-agent-experience-opportunities.md)。

参考优先级按用户本轮意见确定：**DeepSeek Harness 为主要实现参考，PilotDeck 为宿主、权限及驱动交付的补充参考；Codex、ZCode 只作对照。**

## 1. 结论

两项能力都适合以 KeeCo 受信 Cordis 插件提供。Cordis 管理服务依赖、工具注册与资源生命周期；现有执行平面继续拥有 Run、模型、授权、安装版本、调用记录和外部效果不确定状态。无需增加第二套 Agent 循环。

- Browser-use 首版推荐 Playwright MCP，默认创建会话隔离的 Chromium，可在现有 Web + 本机/服务器 Worker 形态落地，不依赖 Electron。
- Computer-use 首版推荐受信本地宿主管理 Cua Driver 子进程，通过私有 MCP 代理调用。控制目标是 Driver 所在机器的真实桌面；网页本身不获得访问者电脑的原生权限。
- DeepSeek Harness 已给出两项能力的 Cordis 注册与 provider 实现，但它的 npm 包不能被视为 KeeCo 的即插即用插件。`@deepseek-ai/cordis`、工具、Agent、附件与模型服务须适配到 KeeCo 的宿主单例和授权边界。
- **目前不能只安装一个 MCP 配置就宣称接入完成**：KeeCo 存在每调用连接关闭、MCP 图片仅文本投影、桌面租约/权限宿主缺失等具体缺口。

## 2. 版本与检查范围

| 项目 | 本轮核对的提交 | 获取方式 |
|---|---|---|
| KeeCo | `6f492a72bbf3e5b490c60e2c58b99f19014135c1` + 当前未提交工作区 | 读取当前源码，不覆盖已有改动 |
| PilotDeck | `6afe9c6d646d3cc13b68e7afa87a12a2759a7ba8`，2026-10-10 | 上一轮已快进更新本地 main |
| DeepSeek Harness | `d743267388641bc76f17c45ce8b4c231aed1d32c`，2026-10-09 | fetch origin/master，以 git show/diff 对照本地 `5badb15` |
| ZCode | `aac4755666d09fdcd70272fcf063c077a639015f`，2026-10-10 | fetch origin/main，以 git show 读取；未切换工作区 |
| Codex | `8c0f7011674145da7e10627769fb221c74fbf7a0`，2026-10-11 | fetch origin/main，以 git show 读取；未切换工作区 |

远端提交是本轮 fetch 观察值，后续可能变化。本轮未安装驱动、启动桌面控制、运行参考项目测试或访问业务数据库；上游测试文件和验收记录不是 KeeCo 的实测结果。

## 3. DeepSeek Harness：首要参考

### 3.1 已有实现

| 能力 | 核心服务 | 实际 provider |
|---|---|---|
| Browser-use | `ctx.browserUse`，独占具名 provider 注册 | Playwright MCP、Chrome DevTools MCP、Stagehand native |
| Computer-use | `ctx.computerUse`，独占具名 provider 注册 | 已安装 Cua Driver 的 MCP、进程内 Cua Driver 原生 SDK |

这些 provider 是需要显式启用的实验性包。共享注册服务只保留 provider 身份，不承担全部浏览器/桌面方法。公开实现见 [Browser-use 子系统](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/docs/subsystems/browser-use.zh.md)、[Computer-use 子系统](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/docs/subsystems/computer-use.zh.md)。

固定参考版本中，Playwright MCP 为 `0.0.80`，Chrome DevTools MCP 为 `1.9.0`，Stagehand 为 `4.1.0`，Cua 原生 SDK 为 `0.28.0`。这些是证据版本，不是自动选定的 KeeCo 发布版本。

### 3.2 Browser-use 值得采用的机制

1. **浏览器属于实时 Session 激活。** `SessionResources` 以实际 Agent 对象为所有者，检查它仍是注册表里的当前实例；恢复出的同一持久 Session ID 不会继承旧运行实例的句柄。
2. **一个 Session 跨轮保留浏览器，操作串行；不同隔离 Session 可并行。** 一次工具调用结束不销毁浏览器。取消一次调用也不等价于卸载 Session。
3. **launch / attach 分开。** Playwright launch 带 `--isolated`；attach 使用受信配置的 CDP endpoint，并在该 provider 实例内独占。attach 关闭只断开，不杀掉用户的外部浏览器。
4. **首个模型请求前完成 MCP 发现。** `agent/created` 等待连接与工具目录就绪；工具和初始化指导必须属于同一 Session。被占用的 attach 不应继承别人的工具。
5. **清理完成前保留所有权。** 关闭失败拒绝释放，避免资源仍活着时让新实例接管。该机制不提供跨进程全局锁。
6. **不盲目恢复动作。** 浏览器 MCP provider 关闭自动重连；恢复后重新观察。取消不能撤销已提交到网页的操作。

主要源码：[SessionResources](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/experimental/browser-use-runtime/src/index.ts)、[Session MCP 装配](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/experimental/browser-use-runtime/src/mcp.ts)、[Playwright provider](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/experimental/browser-use-playwright-mcp/src/index.ts)。

Stagehand 的 `act/observe/extract` 会调用单独配置的模型。KeeCo 首版无需引入这条额外模型链路；将来接入时必须经统一模型网关计量、授权和路由，不能让插件自行保存供应商密钥并绕过网关。

### 3.3 Computer-use 值得采用和补强的机制

MCP provider 先占用 `computerUse` 注册，再启动 MCP 子插件；卸载时先关闭子插件，再释放注册。Native provider 动态导入 `@trycua/cua-driver`，以 `CuaDriver.create()` 获取工具目录，复用 MCP 结果适配器，卸载时撤下工具、中断调用、等待 pending、shutdown 并销毁 native handle。

Native 方案无需独立 CLI，但原生崩溃可能终止宿主进程，且权限归启动应用。DSH 明确：provider 注册独占不等于为 Session 预留桌面，调用方仍须协调完整观察—操作—验证流程。KeeCo 必须补充设备桌面租约，不能直接把这项限制带入多 Run 执行。

源码：[MCP provider](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/experimental/computer-use-cua-driver-mcp/src/index.ts)、[native provider](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/experimental/computer-use-cua-driver-native/src/index.ts)。

截图通过 MCP adapter 校验后写入持久附件，再投影给声明支持图片的模型；不是把 Base64 当普通文本发给模型。应采用这种结果接纳思路，并接到 KeeCo 自己的附件所有权和模型网关。[图片适配源码](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/mcp/mcp-client/src/tools.ts)

## 4. PilotDeck：补充宿主与交付实现

PilotDeck 的 Electron 主进程直接拥有 `cua-driver serve --embedded`，MCP proxy 经私有 socket / Windows named pipe 连到该进程。固定 Cua Driver `0.34.1`，下载校验、包外二进制、嵌套签名、权限身份检测和退出清理由宿主负责。

macOS 桌面发行版将辅助功能和录屏权限归属 PilotDeck；独立网页后端使用自己的 `PilotDeck Computer Use.app` 原生宿主。两种方式均说明：**Electron 是一种宿主选择，不是 computer-use 的必要条件。**

适合 KeeCo 参考的部分：权限状态页、缺权限时不发布工具、启动时验证 Driver 版本与真实权限身份、关闭开关撤销连接、父进程消失时终止 Driver、崩溃后人工重连且不重放未知动作。PilotDeck 仍共用真实桌面、缺少跨 Session 桌面锁，不能把它当作并发隔离实现。

源码：[ComputerUseController](https://github.com/OpenBMB/PilotDeck/blob/6afe9c6d646d3cc13b68e7afa87a12a2759a7ba8/apps/desktop/src/computerUse.ts)、[固定驱动清单](https://github.com/OpenBMB/PilotDeck/blob/6afe9c6d646d3cc13b68e7afa87a12a2759a7ba8/scripts/computer-use/cua-driver.json)、[权限与验收边界](https://github.com/OpenBMB/PilotDeck/blob/6afe9c6d646d3cc13b68e7afa87a12a2759a7ba8/docs/cua-driver-mcp.zh.md)。

## 5. ZCode / Codex 对照结论

| 项目 | Browser-use 的可见实现 | Computer-use 的可见实现 | 对 KeeCo 的用途 |
|---|---|---|---|
| ZCode | 官方 browser-use 插件、共享 `node_repl` 的 `js` 工具、BrowserControl/broker；桌面 IAB 与显式启用的 CLI headless CDP；DOM snapshot → locator → action | 有 bridge、权限面板和 Helper 架构；**公开底层包是不可用占位实现** | 参考浏览器交互、能力发现、标签页所有权和原生 broker 边界，不把它作为可运行 CUA 驱动 |
| Codex | 开源配置包括 origin 访问、下载、上传、full CDP；通用 MCP/dynamic tools 与 REPL 确认策略传递 | 包含 macOS bundle ID、Windows AUMID/签名产品身份的策略及宿主接入契约；本轮未找到完整原生桌面控制引擎 | 参考资源级权限与宿主工具契约，不将 Codex 桌面产品功能等同于该开源仓库的可复用实现 |

ZCode 的重要证据：[占位包 README](https://github.com/zai-org/ZCode/blob/aac4755666d09fdcd70272fcf063c077a639015f/packages/zcode-cua/README.md)、[runtime 返回 unavailable](https://github.com/zai-org/ZCode/blob/aac4755666d09fdcd70272fcf063c077a639015f/packages/zcode-cua/index.js)、[构建时区分私有 producer 与公开占位包](https://github.com/zai-org/ZCode/blob/aac4755666d09fdcd70272fcf063c077a639015f/packages/desktop/scripts/computer-use-producer.mjs)。仓库内 Helper 设计文档不能覆盖这些实际交付边界。

ZCode Browser-use 证据：[插件说明](https://github.com/zai-org/ZCode/blob/aac4755666d09fdcd70272fcf063c077a639015f/apps/zcode-cli/packages/browser-use-plugin/README.md)、[headless 完整调用链测试源码，未在本轮运行](https://github.com/zai-org/ZCode/blob/aac4755666d09fdcd70272fcf063c077a639015f/apps/zcode-cli/packages/browser-use-plugin/test/headless-browser.e2e.test.ts)。

Codex 证据：[浏览器配置](https://github.com/openai/codex/blob/8c0f7011674145da7e10627769fb221c74fbf7a0/codex-rs/config/src/browser_use.rs)、[应用配置](https://github.com/openai/codex/blob/8c0f7011674145da7e10627769fb221c74fbf7a0/codex-rs/config/src/computer_use.rs)、[更细的策略契约](https://github.com/openai/codex/blob/8c0f7011674145da7e10627769fb221c74fbf7a0/codex-rs/config/src/browser_computer_use_requirements.rs)、[MCP 确认策略传递](https://github.com/openai/codex/blob/8c0f7011674145da7e10627769fb221c74fbf7a0/codex-rs/core/src/mcp_tool_call.rs)。这里只确认源码存在及接入位置，不推定每个客户端都实现所有策略。

## 6. KeeCo 现有基础与具体缺口

| 当前代码 | 已有基础 | 接入所需变化 |
|---|---|---|
| `packages/plugins/src/mount.ts`、`packages/harness/src/packages.ts` | 受信插件装配、固定依赖闭包、宿主单例 | 新增 KeeCo namespace 的 provider；不能带入第二份 DSH/Cordis 宿主 |
| `packages/protocol-mcp/src/plugin.ts`、`process-host.ts` | Cordis 生命周期、受认可执行文件、受限环境与进程退出确认 | 浏览器资源归 Session；桌面 Driver 归原生宿主，MCP proxy 与 Driver 生命周期分开 |
| `packages/protocol-mcp/src/service.ts` | 每次调用校验授权、意图持久化、失败/未知状态 | 当前 call 开头 open，finally close；stdio 会启动并关闭子进程。需提供有状态会话租约，不能直接将默认启动式 Playwright MCP 放入每调用路径 |
| `packages/protocol-mcp/src/executor.ts`、`installed.ts` | 安装绑定、工具 allow-list、版本/摘要复核、未知外部效果 | 复用这些检查；长期连接绝不缓存“永久授权”，每次调用和结果发布仍复核 |
| `packages/execution-plane/src/harness/mcp-sync.ts` | 动态工具目录同步到现有 Agent | 当前 output.render 仅 `safeText(value)`；需接入受信的 MCP 图片转换和 owned media 输出 |
| `packages/execution-plane/src/harness/tool-media.ts`、`models.ts`、`packages/agent-protocol/src/tool-media.ts` | 已支持自有附件形式的模型内容 | 将 MCP image 解码、校验并存储为 Run 授权的附件，生成 `modelContentParts`，避免把原始 JSON 图片当文本 |
| `packages/protocol-mcp/src/types.ts` | 有帧、结果、超时、连接上限 | 默认帧和结果均 1 MiB；截图 Base64 可能超限，须有界缩放/编码、结果预算和持久化策略，不能无限放大 |
| 本轮检索 `packages` / `apps` | 未发现已装配的 Browser-use / Computer-use 服务 | 原生授权宿主、桌面租约、紧急停止、真实目标身份与状态 UI 均须新增并验收 |

这次检查发现的通用 MCP 每调用生命周期不适合浏览器状态连续性；独立持久 Driver + 短命 proxy 可以保持桌面状态，但仍必须由受信宿主管理 Driver，不应让通用 MCP 进程主持有整机权限。

多模态基础以本轮当前代码为准：旧研究文档曾记录的文本化缺口已有部分改善，不能据旧文档认定整个 KeeCo 都不支持图片；这里明确缺失的是动态 MCP 图片进入已有链路的转换。

## 7. 建议架构与决策记录

以下模块名是建议，尚未创建。

```mermaid
flowchart TD
    Run[KeeCo Run / 工具授权 / 固定执行绑定] --> Browser[Cordis browser-use 服务]
    Run --> Computer[Cordis computer-use 服务]
    Browser --> Session[Session 资源与操作队列]
    Session --> PW[Playwright MCP / 隔离 Chromium]
    Computer --> Lease[设备桌面租约 / 目标应用权限]
    Lease --> Host[受信本地宿主 / Driver 生命周期]
    Host --> Cua[Cua Driver / 私有 MCP 代理]
    PW --> Media[观察结果 / 附件存储 / 多模态投影]
    Cua --> Media
    Media --> Run
```

### ADR-1：Cordis 插件 + 既有 KeeCo 执行平面（建议采用）

受信服务可分为 `@keeco/browser-use`、`@keeco/browser-use-playwright`、`@keeco/computer-use`、`@keeco/computer-use-cua`。共享结果适配复用协议/附件层；首版不建立通用 JS REPL 执行面。

应用商店的启用/安装项与宿主可执行代码分开：应用商店描述 capability、版本、配置和授权，受信部署安装运行代码与原生依赖。个人用户不应手工注册可执行文件或找管理员配 JSON，产品安装/启用流程应完成受信资源准备。关闭插件停止能力并回收资源。

权衡：比裸 MCP 配置多一层状态管理，但保住已有授权、版本和审计。直接加载完整 DSH provider 会带入不同服务身份及工具注册路径，须进行明确适配后才能采用其代码。

### ADR-2：有状态浏览器连接，逐次授权（建议采用）

采用 DSH SessionResources 的机制，资源身份至少关联账号资源主体、执行节点、实际运行 Session 激活代、安装执行版本；由后端封装绑定，模型只能选择被授予的资源句柄。生命周期与单次 Run 取消分开，不以聊天内容或当前企业推断资源归属。

首版 launch + isolated；后续 attach 已登录浏览器时显式授权 profile/endpoint，并实行独占。持有资源期间每个动作仍进入现有 invocation/intent/授权检查。凭据轮换、撤销、设备断线或权限失效时停止新动作并清理，不借长期连接绕过即时策略。

权衡：要新增会话资源 owner 或显式 opt-in 的 MCP lease 模式；不宜把现有全部 MCP 都改为长连接，也不以共享全局 Chromium 减少改造。

### ADR-3：Cua 使用宿主拥有的子进程（建议采用）

借鉴 DSH provider 的注册、工具目录和卸载顺序，补充 PilotDeck 的固定驱动、私有端点、健康检查、权限身份及父进程存活契约。首版 macOS 本地单设备验证后再扩大平台承诺；无图形桌面的服务器只启用 Browser-use。

暂不采用把 native SDK 直接加载进共享 API/Worker 进程的方案，避免原生崩溃与系统权限扩大到公共服务。Electron 可以是宿主；独立签名原生 Helper 同样可行，宿主选择无需阻塞 Browser-use。

桌面租约应按真实设备与桌面会话串行化整个观察—操作—验证片段，并携带 generation/fencing；仅串行单个 click 不足以防止两个 Run 交替使用过期截图。取消、人工接管或断线后先检查实际状态，已发送输入不能视为已回滚。

### ADR-4：版本、个人资源和图像边界沿用 KeeCo（既有约束）

- 安装可选固定版本或跟随当前安装的生效版本；新 Run 由后端解析，已启动 Run 固定版本与资源代际。升级不要求用户移除重选，必要的原生重启可见地等待空闲或明确停止。
- 个人账号可独立启用；企业授权只约束实际企业浏览器/profile、设备、工具及衍生结果。不得因使用企业能力把个人桌面截图或整段个人会话自动交给企业。
- 桌面/网页内容是不受信观察，不得成为提升权限、改 endpoint 或换执行文件的指令。按 origin/app、上传下载和高影响操作实行具体校验；Cordis 本身不提供 OS 沙箱或安全隔离。
- 新持久资源实体由后端/受信宿主调用 `@keeco/ids` 生成 UUID v7；上游 tab ID、element_token、MCP request ID 为外部协议标识，不替代 KeeCo 实体 ID。原生 broker 令牌必须是独立高熵秘密。
- 截图按当前授权持久化和投影；缺图片能力的模型明确诊断。DOM/AX 文本可支持部分任务，但不能声称模型看到了未投影的截图。

## 8. 实施顺序与验收条件

1. **补齐共享基础。** 有状态资源 owner、调用期间权限复核、MCP 图片转附件、观察结果预算与模型能力检查；验证固定版本的 MCP 协议协商及工具 schema。保留旧通用 MCP 行为。
2. **Browser-use 首版。** Playwright MCP + 隔离 Chromium；个人用户完成打开页面、观察、填表、点击、下载、截图验证；两个 Session 保持不同浏览器状态，跨轮连续操作正常，释放无遗留进程。
3. **Computer-use 首版。** 受信宿主 + 固定 Cua Driver；真实授权、窗口观察、输入、再次观察、紧急停止；两个 Run 不能争用同一桌面，断线/超时结果未知时不重复输入。
4. **资源扩展。** 企业资源限制与离开企业后的撤销、已有浏览器 attach、远程个人节点、Windows/Linux 各自安装与权限验收。已有设备互联设计不是已可用的远程执行能力。

必要的失败用例：provider 启动中取消、卸载失败保留占用、旧 Session 句柄失效、运行中撤销权限、截图超限/无图像模型、连接丢失后外部效果未知、升级保留在途绑定、页面跳转后权限重新判断、原生驱动缺失/签名或权限身份不符。

所有 KeeCo 验收使用 `scripts/acceptance/README.md` 定义的独立测试数据库临时 schema、独立附件目录与 cookie，并清理资源。真实电脑操控只在明确选定的测试应用和授权桌面执行；本轮尚未进行这些测试。
