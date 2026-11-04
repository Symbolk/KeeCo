# 移动客户端下载入口

用户要求升级桌面两套安装包，同时开始提供 Android、iOS 扫码入口；已确认移动端先显示“准备中”。

沿用下载应用页面，保留 Windows、macOS、Linux 卡片，下方增加 Android 和 iOS 卡片。二维码由共享 QRCode 组件生成，目标固定为测试服务器 `/downloads/mobile/android/` 和 `/downloads/mobile/ios/`。提供可点击链接，方便在手机上直接进入；桌面目录加载失败不影响移动端入口。窄屏单列，链接保留键盘焦点。

发布页采用独立静态 HTML，明确尚未开放下载。将来完成验收后，在同一页面添加正式 APK、TestFlight 或 App Store 链接，无需更换二维码。当前不发布调试 APK、不伪造商店地址，也不将开发或模拟器验收当作可分发状态。

静态源位于 `deploy/test/mobile-downloads/`，发布到测试服务器公共下载挂载中的 `mobile/`。上线须验证 HTTPS、页面内容和二维码目标。桌面安装包仍遵循完整 EXE/DMG、隔离安装验收、服务器校验和及目录原子更新流程。
