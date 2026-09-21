# 整体系统架构：产品版图与工程边界

日期：2026-09-17。
统一总入口：[架构升级草案 v0.3](./2026-09-17-architecture-upgrade-draft.md)。全部自研平台后端统一使用 Node.js / TypeScript，包括用户、模型网关、Document、Agent、插件管理及后台服务。本文展示目标全景；系统迁移 S1—S4 与首阶段 R0—R6 交付以总草案为准，现有 Go 服务仅在迁移期桥接。
本版交付已收敛为原生运行时核心与导入支撑；下图为长期整体架构。协作检查点回退、执行分支及核心 Monitor 契约按 [本版设计](./2026-09-17-collaboration-runtime-rewind-design.md)实施，完整控制台与端云治理后续交付。
依据：用户提供的整体系统架构图，以及已明确的 Cordis 底座、自主 Harness、DSH 插件兼容和数据保留要求。
状态：目标架构映射草案，非当前实现图。用户已确认研发范围：聚焦 Agent 与应用平台，底层模型、OS 和设备通过适配接入；不将推理引擎、AI 编译工具链、OS 内核或硬件研发纳入本次重构。

## 1. 整体结构

下面的实线表达主要能力依赖和接入关系，不表示所有请求必须逐层串行经过每个框；虚线表达治理或安装管理关系。安全、存储、模型服务都不是仅在最底层才生效。

```mermaid
flowchart TB
    subgraph Apps[应用层]
        Personal[个人助手 / 办公助手 / 终端应用]
        Enterprise[Co-Claw / Document / 协同白板 / 企业 APP]
        Scenario[设备协同 / 家庭园区 / 云场景应用]
    end

    subgraph Services[业务服务与交互层]
        Clients[Web / CLI-TUI / Desktop / 移动客户端]
        Capabilities[文本 / 语音 / 图像 / 视频 / 语义能力]
        UI[生成式 UI / 编辑器 / 预览 / 人机协作]
        Open[渠道接入 / 开放 API / 协议适配]
    end

    subgraph Platform[全平台 Node.js / TypeScript 后端]
        Control[控制面：身份 / 会话入口 / 消息路由 / 节点 / 端云调度]
        Collab[协作服务：任务 / 编排 / 输入 / 审批 / 状态投影]
        Harness[自主 Harness：Agent Loop / 上下文 / 执行状态 / 恢复]
        Resources[资源服务：工具 / 插件 / 技能 / 记忆 / 知识 / 感知 / 模型]
        Gateway[Node 模型网关：供应商 / 路由 / 流式调用 / 用量]
        Products[Node 产品服务：Document / 企业应用 / 文件与版本]
        Jobs[Node 后台服务：索引 / 定时任务 / 投递 / 计量]
        Cordis[官方 Cordis 组件底座：Context / DI / 生命周期 / 作用域 / 事件]
        Monitor[Runtime Monitor：L0-L5 分层观察 / 运行关联 / 实时诊断]
    end

    subgraph Ecosystem[生态与分发]
        Sources[SkillHub / ClawHub / 私有源 / 离线制品]
        Hubs[Skill / MCP / Plugin / Model / Agent / UI 能力目录]
        Compat[DSH 等生态兼容包]
    end

    subgraph Infra[基础设施与执行环境]
        Data[数据库 / 制品存储 / 持久化任务与事件]
        Models[外部云端或本地推理服务]
        Execution[Node 隔离执行进程 / 沙箱 / 第三方工具与浏览器]
        Nodes[端侧连接器 / OS 与设备适配]
        Telemetry[诊断存储 / 资源指标 / 可选 OTel Collector]
    end

    Trust[横向治理：组织与授权 / 凭据 / 审计 / 数据安全 / 供应链 / 可观测性]
    OS[操作系统与硬件：桌面 / 移动 / Linux 服务器 / 专用设备]

    Personal --> Clients
    Enterprise --> UI
    Scenario --> Open
    Clients --> Control
    UI --> Products
    Products --> Collab
    Products --> Data
    Products --> Execution
    Open --> Control
    Capabilities --> Resources
    Control --> Collab
    Collab --> Harness
    Harness --> Resources
    Harness --> Cordis
    Resources --> Cordis
    Collab -. 权威运行事实 .-> Monitor
    Harness -. 执行链路 .-> Monitor
    Cordis -. 组件生命周期 .-> Monitor
    Resources -. 能力调用 .-> Monitor
    Monitor --> Telemetry
    Monitor -->|受权运行视图| Clients
    Sources --> Hubs
    Hubs -. 安装与版本管理 .-> Resources
    Compat -->|实现自有公共接口| Harness
    Hubs -. 装配兼容能力 .-> Compat
    Control --> Data
    Collab --> Data
    Resources --> Gateway
    Gateway --> Models
    Gateway --> Data
    Jobs --> Data
    Jobs --> Resources
    Jobs -. 后台任务 .-> Monitor
    Resources --> Execution
    Control --> Nodes
    Execution --> OS
    Nodes --> OS
    Trust -. 强制治理 .-> Control
    Trust -. 强制治理 .-> Execution
    Trust -. 安装信任 .-> Hubs
```

## 2. 原图与重构模块的对应关系

Monitor 的观察层次为：L0 应用任务、L1 协作编排、L2 Agent 执行、L3 能力调用、L4 运行时组件、L5 节点平台。终端设备的 Web/桌面/移动视图、CLI/TUI 与企业控制台共用受权查询和实时订阅契约；支持从任务下钻调用，也支持从异常节点反查任务。分层、采集深度和权限是独立维度，端云离线汇聚按发行阶段交付。详见 [分层观察设计](./2026-09-17-runtime-monitor-design.md#6-分层观察与多端产品)。

| 原图区域 | 工程映射 | 所有权及边界 |
| --- | --- | --- |
| 系统设备、终端、家庭园区、企业与云场景应用 | 基于同一 SDK 的不同应用包/发行配置 | 不要求每个场景重新实现 Agent 运行时 |
| 文本、语音、图像、视频服务 | 版本化能力 Provider 和业务 API | 可自研或接入外部服务，统一权限、用量、制品与错误语义 |
| 生成式 UI | 受约束的视图协议、组件目录与 UI 运行环境 | 页面渲染不自动授予后端调用权限；模型生成内容与可执行插件分开管理 |
| 能力转化引擎 | 各协议/包格式适配器与能力描述转换 | 编译、协议转换、语义匹配不能混为一个万能模块；MCP/其他协议逐项验证 |
| 交互客户端 | Web、CLI/TUI、桌面、控制台和配置入口 | 共用产品契约；视图可不同，任务身份和运行事实一致 |
| 语义服务 | 可替换的知识/检索/业务对象服务 | 业务对象的授权和最终状态由业务服务维护 |
| 开放互联服务 | 开放 API、服务身份、外部 Agent 和渠道适配 | 外部身份显式绑定；每次调用校验范围，不信任传入租户 ID |
| 智能体控制器 | 受信控制面与端云调度服务 | 管理连接、路由、运行位置；不复制 Agent Loop |
| 智能体运行时 | 自主 Harness + 自有协作服务 | 保留协作机制，运行状态和执行所有权清晰 |
| 底层运行追踪（本次新增） | Runtime Monitor + 受权查询与可选 OTel 导出 | 关联 Agent/Worker/模型/工具/插件/Document；诊断数据不替代权威任务状态与操作账本 |
| 智能体热插拔框架 | Cordis 生命周期 + 安装代次和排空机制 | Cordis 提供组件机制；升级在途任务、持久化迁移与回滚仍需平台实现 |
| 智能体资源管理 | 工具、插件、技能、记忆、知识、感知、模型 Provider | 自有契约优先；资源服务可进程内或外部部署 |
| 智能体自进化 | 建议生成、离线评测、版本发布与回滚能力 | 候选与正式版本分离；不能绕过授权、直接自改运行代码或删除历史证据 |
| 模型服务与模型网关 | 模型接入和路由服务，保留现有数据 | 模型下载/推理部署与按请求路由分别建模 |
| AI 编译工具链、推理引擎、OS 增强 | 外部基础设施能力 | 本次只实现必要的接入、能力描述与生命周期管理，不研发这些底层引擎或 OS 能力 |
| 企业基础设施、基础安全和运维 | 共享受信基础设施与横向治理 | 从首版贯穿各层，不能等运行时开发结束才附加 |
| OS 与硬件 | 受限节点接口与设备适配 | Cordis 不是操作系统、设备驱动或硬件隔离机制 |
| 右侧 AIOS 生态 | 统一发现/安装治理 + 各类能力契约 | 目录、软件包、协议、模型制品和设备不能统一成一种可执行插件 |

原图中的 UCP、DAP、GenUI 及具体引擎名称按用户图示保留为待细化对象，不在未核实定义前视为已实现或已采用的标准。

## 3. 核心边界

系统迁移完成时全面移除项目 Go 技术栈，覆盖源码、SDK、依赖、开发工具链、CI、构建制品和运行部署。完成标准见 [总草案](./2026-09-17-architecture-upgrade-draft.md)第 2.2 节；只有 Node 入口而仍依赖旧 Go 服务或工具的状态属于过渡阶段。

1. 直接使用官方 Cordis 的底层组件机制，不自研替代内核；薄集成负责装配和观察接入，自主 Harness 定义 Agent 执行语义。DSH 是兼容层目标，不是默认宿主或自有启动依赖。
2. DSH 兼容包依赖自有公共接口；自主 Harness 不反向导入 DSH 核心。兼容覆盖按服务、事件、生命周期、数据与 UI 分开验收。
3. Cordis 进程内事件不代替跨节点消息系统。需要恢复的命令/事件由持久化机制承载，业务提交与事件发布有一致性边界。
4. 一个任务可以跨多 Agent 协作，但每个 Agent 执行具有唯一所有者；控制面、协作编排和循环实现不能重复接管同一工作。
5. 平台 API、运行时 Worker、不可信插件/工具拥有不同故障和权限边界；Node.js 主栈不等于单进程部署。
6. 全部自研平台后端使用 Node.js / TypeScript；现有 React/TS 前端保持不变，由 Node Gateway 统一托管，使用同源接口。自研 Document 后端属于迁移范围；外部推理、编译器、OS/驱动和第三方工具保留各自实现。不能将旧 Go 领域服务改称外部引擎而绕过迁移。
7. Monitor 的底层采集契约为平台基础能力；存储/导出实现可替换，不能由租户插件关闭或篡改可信关联。采集失效可降级，业务事实与审计仍按自身可靠性契约提交。详见 [Runtime Monitor 设计](./2026-09-17-runtime-monitor-design.md)。

## 4. 数据与核心能力保留

| 对象 | 已明确原则 |
| --- | --- |
| 用户、组织/租户与关联授权 | 保留现有数据及有效关系；实现和表结构可变 |
| 模型网关及相关模型、供应商、凭据和记录 | 按资产清单保留与对账，最终由 Node 网关实现接管 |
| 协作、Agent 配置、插件和技能资产 | 按必要性保留、转换、归档或重建；不要求全部旧格式兼容 |
| 协作运行机制 | 保留现有经验证的控制、编排、输入、恢复与展示语义 |
| Document | 保留完整应用能力、文档内容与必要引用关系；自研 Go 后端先桥接，随后迁入 Node 并退役旧服务 |

数据保留与能力保留是不同验收维度。旧协作资产允许调整，不影响新产品必须提供恢复、审批和幂等；旧运行表不必成为新执行模型。

## 5. 研发范围（用户已确认）

本次聚焦 Agent 与应用平台，底层模型、OS 和设备通过适配接入。

| 范围 | 系统迁移责任（按阶段交付） |
| --- | --- |
| 平台核心 | Cordis 集成、自主 Harness、Runtime Monitor、协作机制、Document、应用/插件/技能/渠道契约与 SDK |
| 产品与部署 | Web/终端等客户端、个人与企业部署、租户治理、任务调度、资源隔离、审计与可观测性；各终端按阶段交付 |
| 生态兼容 | DSH 插件兼容包、SkillHub/ClawHub 等来源管理、MCP 与其他必要协议适配 |
| 模型接入 | 保留模型网关相关数据，实现供应商/推理服务接入、路由、流式调用、取消、用量与错误映射 |
| OS 与设备接入 | 按场景提供连接器和能力接口，管理身份、连接状态、权限、任务控制与结果回传 |
| 外部底层能力 | 模型训练/推理引擎、算子/编译工具链、OS 内核与设备驱动、硬件由外部实现提供 |

外部能力仍保留在整体产品版图中。平台对其适配质量、授权、故障传播与可观测性负责，不把底层研发列为首版交付前提；Cordis / Harness / 兼容层的关系保持不变。

详细兼容矩阵、保留基线和交付步骤见 [产品级重构方案](./2026-09-17-product-refoundation-design.md)。
