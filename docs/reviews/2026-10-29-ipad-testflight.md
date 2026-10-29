# iPad 与 TestFlight 验收（2026-10-29）

## 交付范围

- 移除 iOS `UIRequiresFullScreen`；iPad 保留四方向、单 Scene 与共享导航/会话系统。
- 宽屏和紧凑导航消费同一入口来源。工作区并行更新的“会话、资料、能力、自动化、授权”分组原样保留，未另建 iPad 业务页面或改变资源授权。
- 增加 `apps/mobile/ios/package-testflight.mjs`：从当前工作区准备 UI/carrier，Release archive，再以 `app-store-connect` 导出。版本与构建号显式指定，拒绝覆盖原输出目录。
- 增加应用级 `PrivacyInfo.xcprivacy`，覆盖本地文件属性检查和限流计时；SDK 保留各自隐私清单。依据 [Apple required reason API](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api)。这不代表商店数据披露或所有配置服务的隐私审查完成。

## 已执行

| 验证                                       | 结果                                                                                |
| ------------------------------------------ | ----------------------------------------------------------------------------------- |
| 共享 UI/carrier 从当前源码构建             | 通过，833 个受信模块，未引入 Node/pg/模块加载器                                     |
| 前端导航与响应式 hook                      | 2 文件、11 项通过                                                                   |
| 前端 TypeScript                            | 通过                                                                                |
| iPad 原生隔离窗口验收                      | 通过，真实 UIKit/WKWebView 与本地受信桥接                                           |
| 窗口尺寸                                   | 834×1194、1194×834、600×800、390×740、834×400、834×600                              |
| 行为                                       | 无横向溢出、输入框可见、跨断点草稿保留、导航目标一致                                |
| 测试清理                                   | 运行时确认关闭、SQLite/附件/Keychain 自有测试资源清理通过                           |
| 正常 Debug 产品启动                        | 在独立 iPad 模拟器安装启动，显示实际共享应用及首次设置；未使用 NativeTests 启动路径 |
| Release archive / App Store Connect export | 0.0.17 (18) 通过                                                                    |
| IPA 签名                                   | `codesign --verify --deep --strict` 通过；Apple Distribution / TW5Z6F3T53           |
| 描述文件                                   | iOS Team Store Provisioning Profile；`get-task-allow=false`                         |

隔离模拟器 `KeeCo-iPad-acceptance-20261029` 已停止并删除，未操作日常库、日常账号、真实模型配置或其他模拟器。

本轮没有发送模型请求，没有使用模拟模型。真实推理、物理键盘/浮动键盘、实际 Split View 手势、iPad 真机安装升级、完整文件/会议业务与外部测试审核不在已通过范围。窗口尺寸检查不能替代真机多任务验收。

## 产物与证据

- IPA：`.local/ios-testflight-0.0.17-18/Export/App.ipa`
- SHA-256：`6f094c5ed799da66c60636024d1fef0dce7f4477d6a98318932d71df22ec618a`
- Archive：`.local/ios-testflight-0.0.17-18/KeeCo.xcarchive`
- XCTest：`.local/ipad-acceptance-verified-20261029.xcresult`
- 六种窗口截图和正常启动截图：`.local/ipad-screenshots-verified-20261029/`
- 构建/导出/上传日志：`/tmp/keeco-ipad-archive18.log`、`/tmp/keeco-ipad-export18.log`、`/tmp/keeco-ipad-upload18.log`

初次构建因磁盘不足失败；清理可重建编译缓存后重试。最初的原生测试另暴露插件清理空列表时的生命周期循环；工作区同步进入的 `packages/cordis/src/fiber.ts` 异步边界修复重新构建后，关闭及数据清理已通过。旧 build 17 仅保留为过程证据，不应分发。临时诊断 hook 已移除，最终 carrier 无诊断注入。

## App Store Connect

2026-10-29 00:40（Asia/Shanghai），build 18 上传成功。Xcode 返回 `Uploaded package is processing`、`Upload succeeded`、`Uploaded App` 和 `EXPORT SUCCEEDED`。Apple 已接收并开始处理该包。

尚未确认处理完成、测试组分配或 TestFlight 可安装；未发出测试邀请，也未提交外部测试审核。上传成功不能替代上述状态或真机安装验收。

上传后尝试通过 App Store Connect 网页核验，页面要求重新登录 Apple 账户，当前浏览器无有效登录会话；因此未取得构建处理完成的后台证据。

### 后续后台核验

同日通过用户已登录的 Chrome 核验：`0.0.17 (18)` 二进制状态为“已验证”，已分配 `KeeCo Internal`，状态“正在测试”。构建元数据的设备系列明确为“iPhone、iPad”，最低系统版本 15.0，架构 arm64。内部组唯一测试员的状态为“已安装 0.0.17 (18)”，设备为 iPhone 15 Plus。此记录确认 Apple 处理和内部测试分发已完成，但不代表 iPad 已安装或通过真机验收。

用户报告 iPad 的 TestFlight 完全没有 KeeCo，并确认与 iPhone 使用同一账户；已请用户在 iPad 打开原测试邀请以检查设备端关联状态，尚未取得其结果。未删除测试员、重置邀请或更改测试组权限。
