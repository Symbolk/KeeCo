# 手机单次授权请求修复

用户真机照片显示“读取记忆”等待确认，点击后显示“请求内容无效，请刷新后重试”。

## 原因与修改

`SessionPage` 调用共享 `decideRunApproval` 时传入 `offerDigest: undefined`。Web 的 JSON 序列化会移除这个字段；移动桥接此前直接接收原始对象，`mobileControlPayloads['run.approval.decide']` 的严格对象校验因多余字段返回 400，未调用受信宿主。

共享 `apiResponse` 现在先生成 JSON 线格式，原生桥使用其解析值，HTTP 使用同一序列化结果。二进制 `rawBody` 保持原路径。授权 run/call/digest 与决策值不变；缺失摘要或带非空额外字段的单次请求仍被拒绝，不添加持续授权，也不绕过宿主校验。

构建同时暴露当前自动化 Creator 经 `types.ts` 间接引入 `node:crypto`。改为从既有 contracts 导入相同 schema，并为原生构建增加 Creator 源码映射和 Gradle 源文件依赖；保留原有自动化功能与未提交修改。

## 验证

- 客户端 4 个测试文件、106 项通过：共享 API、原生传输、授权映射与交互卡片。新增用例从实际 `decideRunApproval` 经原生传输提交批准/拒绝，包含未定义 offer 字段；缺少摘要与非空额外字段仍拒绝。
- 客户端 TypeScript 检查通过。
- portable Harness 与决策 owner：2 个文件、3 项通过；独立临时 SQLite 自动清理。
- `node scripts/acceptance/mobile-approval-ui.mjs`：真实共享卡片与请求适配器，原生宿主为显式协议夹具。1280/390/320px 下批准、拒绝、键盘、失败重试、草稿保留通过。报告 `.local/mobile-approval-debug/ui-report.json`：`passed=true`、`cleaned=true`、`errors=[]`。临时 Vite、浏览器上下文和夹具均清理，未接触日常数据。
- Android `assembleDebug` 与 `assembleDebugAndroidTest` 通过，当前工作区 UI 与受信运行时均重新构建。安装包：`apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`。
- APK SHA-256：`2d66e21910d8e3b0cd47ec7f9008670c2e48958d914c64c5ae2105bd4a9de7c9`。

## 未完成范围

本轮 ADB 只发现已有 `emulator-5580`，没有照片中的物理手机。未操作该模拟器，也未向真机安装；未批准用户真实待处理的记忆请求、未重试实际模型任务。因此不宣称真机授权后执行恢复、排队消息推进或 PPT 生成已验证。

已请用户连接手机并允许 USB 调试。后续真机应先确认设备与安装签名，保留应用数据覆盖安装；需要写入测试内容时仍使用独立宿主数据库和附件目录。
