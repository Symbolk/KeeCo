# iPad 适配与 TestFlight 打包

继续使用现有 iOS 受信宿主、统一账号、SQLite 与共享会话组件。宽屏显示会话侧栏，窄分屏沿用紧凑导航；切换尺寸不改变宿主能力或资源授权。不另建 iPad 会话系统，不开放手机端原本不支持的桌面执行能力。

移除强制全屏，保留 iPad 四方向与现有单 Scene 生命周期。先验证共享页面在 iPad 竖屏、横屏、窄窗口的真实渲染、草稿保留和主要操作可达性。原生文件/分享面板已有 popover 锚点；继续使用既有安全区域与 keyboardLayoutGuide。

分发由当前工作区构建 UI 和受信 carrier，Release archive 经 App Store Connect export 签名。版本与构建号显式传入，输出目录不可复用。生成 IPA 不等于 Apple 上传校验、处理、TestFlight 分配或真机验收完成。

验收使用独立 iPad 模拟器及测试自有 SQLite、Keychain 和附件目录；不得使用日常数据或模拟模型。UI 布局与本地导航验收不发起模型调用；真实推理须另行走已授权网关。
