# G0 受信数据服务分发与装载决策

日期：2026-10-19。状态：已按以下受限 ABI 实现并通过隔离工程验证；不是完整插件发布准入。

## 分发与信任

复用 Agent Plugins 的 `plugin.json`、现有字节清单规范器、StandardPluginService 安装状态机和 ArtifactService。新增命名空间 `extensions["keeco.trusted-service"]`，组件类型 `trusted-service`；不改变技能和 MCP 组件含义。

v1 包精确包含 `plugin.json`、`service.js` 两个文件，不含目录。字段为 name、version、abi、entry、sourceDigest、publisher、signature；name/version 必须与包一致。ABI 固定 `keeco.trusted-service.v1`，entry 固定 `service.js`，摘要为 sha256。服务字节必须是一个自包含 JavaScript 函数体，返回具有 `invoke(input, signal)` 和 `dispose()` 的实例。第三方依赖须在发行时打入单文件；不在安装时执行 npm、下载依赖或解析外部模块。

发行者用 Ed25519 签署 UTF-8 JSON 数组 `[abi,name,version,entry,sourceDigest,publisher]`。受信宿主提供 publisher → public KeyObject 的显式映射，包不能指定自己的可信公钥。导入验证清单/摘要，启用和每次调用再次验证信任、代码字节与 ABI。G0 只在测试进程中生成临时签名密钥，没有生成或持久化正式发行私钥。

`node:vm` 用于函数包装及封闭模块解析，**不构成恶意代码安全沙箱**。仅允许明确受信的第一方代码。同步代码仍可占用宿主线程；对不受信生态的进程隔离、CPU 限制和完整依赖供应链，不在这个 ABI 下声称已解决。

## 装配和生命周期

- SQLite StandardPluginStore 复用安装、启用、升级、停用、撤销和恢复状态机。共享数据库 owner 的操作系统锁排斥第二个进程；适配器之间使用同一 owner 的安装级协调锁，异步 owner 调用期间不持有 SQLite 事务。
- 安装 acquisition 只拥有新执行准入。每个 run 的受信绑定单独持久化 releaseDigest、代码资产、配置及其摘要。升级切换安装 head 后，新 run 绑定新包；旧 run 保留原代码与配置。接口 `capabilityVersion` 仍是 `1.0.0`。
- 调用前后检查真实 run 主体/存活状态、安装当前状态、授权、发行者与字节。传给代码的扁平宿主函数端口也逐次检查安装和 run 授权；资源 owner 仍必须执行它自己的权限、版本和回执检查。
- 每个 run 的调用和 finish 串行。close 停止新准入，等待在途调用并收集 dispose 失败；不能把失败清理报告为成功。进程正常关闭不删除可恢复 run 的绑定；宿主的终态流程调用 finish。
- acquisition 和未关闭 run 的原始记录直接作为 ArtifactService 引用保护事实，没有另一套异步引用账本。源资产被逻辑删除后拒绝执行；引用保护只保证所需字节不被 GC 物理回收，不把引用当作读取授权。
- 模型工具通过既有 sessionPluginComposition → sessionCapabilities → 原生 target bridge 接入，未修改 Harness。安装平台、组合根、数据/Memory/Skills/文件 owner 是本次允许的改动位置。

## 当前接线边界

`apps/api/src/local-data-plugin.ts` 提供显式组合入口，接收受信账户解析、安装权限、真实 run 校验、发行公钥、宿主端口和带引用保护的原 ArtifactService 工厂；隔离测试通过现有 HTTP 导入/生命周期路由使用它。

本轮没有把新插件默认安装到日常桌面宿主，也没有向日常配置放入测试发行者。安装与版本试验使用两个真实签名的合成服务包；会话 ledger 是测试夹具，实际 Harness/Cordis/工具桥和 SQLite 安装/代码 owner 为生产实现。正式应用商店入口、发行密钥配置、真实 run 终态清理装配、完整产品 UI 仍在 W3/W12/W13 后续交付范围内。

这份决策关闭的是“代码能否独立分发和版本并存”的 G0 实现风险，不表示已有任意第三方代码安装能力或完整 DataMind 插件成品。
