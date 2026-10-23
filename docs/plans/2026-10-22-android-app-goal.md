# Goal：实现 KeeCo Android 手机／平板应用及移动共享基础

## 目标

基于统一平台蓝图和最新代码，指导 Claude Code 使用 `zai/glm-5.3` 实现可构建、可安装、可验证的 KeeCo Android 应用：复用共享 React 会话和 KeeCo 业务核心，以 Capacitor 为首选容器，完成受信本地账号／存储／密钥／任务运行与 Android 系统能力适配，保持 Web／桌面兼容，为 iOS 提供同一套中立接口。完整验收及真实阻塞遵循共用交接，不能以空壳、远程页面或仅适配器源码宣称达成。

先完整执行 `2026-10-22-mobile-goals-handoff.md`；在本任务创建上述 Goal，不设任意 token budget。

2026-10-23 用户补充小米、鸿蒙及其他平板范围：本 Goal 明确包括 Android 手机和平板，小米／REDMI 等 Android 型号按具体系统和设备独立验收。实施[平板平台覆盖](2026-10-23-tablet-platform-coverage.md)中的 Android 平板要求，并完成原生鸿蒙可行性与共享端口缺口评估。原生鸿蒙是独立宿主，不能把 Android APK 或兼容容器运行作为原生鸿蒙完成证据；本轮不自动增设第三个任务。

## 实施里程碑

1. 读取代码、蓝图与当前约束，在专用工作树建立基线；记录 Node 24／npm 11、Java／Android SDK／Gradle／设备条件。用指定模型启动第一轮实际实现，记录 session 和 modelUsage。
2. 优先冻结最小共享能力契约，明确 UI 请求 → 校验授权 → 受信业务核心 → 平台端口 → 持久回执链路；处理 Node 依赖闭包与同步 SQLite／异步桥的矛盾。必要的中立入口在已有包中实现，不创建万能运行时或并行账本。向 iOS 发布可采用的共享提交。
3. 在 `apps/mobile` 创建真实 Capacitor 工程及 Android 平台目录，使用本地打包共享 UI；适配可信 transport、认证与 SSE、键盘／返回键／安全区／触控。不要配置生产 `server.url` 来冒充完整安装应用，不为移动端改写整套会话。
4. 完成受信本地默认账号、UUID v7、原生 SQLite、私有文件和 Keystore 密钥保护。复用已有 M1/M2、身份及任务端口；补齐实际移动执行域所需实现，不能在 UI 内拼装整个 Node 后端或交付仅向 PC 转发的版本。
5. 完成原生 Agent 的模型／工具执行、审批、取消、事件恢复及前后台生命周期。优先相机／文件选择／分享等明确能力，再实现一个平台及发行渠道允许的代表性跨应用集成；如无障碍自主操作不符合渠道要求，明确受限并保留合法公开接口，不绕过系统权限。
6. 与 iOS 对齐真实接口需求和依赖，保持两个平台共享同一业务与配置语义。为各里程碑完成静态交接后统一验证，修复失败后再发布可采用版本。

## 重点文件与所有权

- 共享所有者：`apps/mobile/src/**`、`apps/mobile/host/**`、`apps/mobile/package.json`、共享 Capacitor 配置；`src/client/shared/api/client.ts`、`src/client/app/session/sessionApi.ts`、`src/client/shared/host/**` 和必要共享组件；`packages/storage`、`identity`、`agent-runtime`、`harness`、模型／记忆端口中确有必要的中立改动；根锁文件和构建规则。
- Android 独占：`apps/mobile/android/**`、Android 专用测试与脚本、`docs/reviews/2026-10-22-android-app-implementation.md`。
- 不修改 `apps/mobile/ios/**`。范围说明不授权修改所有列出的文件；逐项基于依赖分析采用最小改动。

## 交付与完成判据

交付源码、共享基础独立提交、Android 提交、可重现构建／安装说明、实际生成的 APK（签名与用途注明）、应用闭环和失败路径证据、性能基线、共享接口版本、尚未完成的设备／发行验收。验证正常聊天与流式恢复、个人本地重启持久化、密钥撤销／失效、权限撤销、任务中断及重复回执；Web／桌面针对性回归不可省略。

签名、工具链或真机不足时报告具体缺失并继续其余工作，不伪造产物或验收，不提前完成 Goal。系统不允许的通用跨应用操作应记录为平台边界，不能把规避限制当成目标。
