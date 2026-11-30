---
name: android-build-windows
description: 在 Windows 上为 KeeCo 配置 Android 打包环境（JDK 21、Android SDK）、构建 debug/release APK 或 AAB、并通过 adb 安装到荣耀等安卓真机。用于首次安装环境、打 APK、手机安装失败，以及 Gradle / Capacitor / adb 在 Windows 上的典型报错。不涉及 iOS、桌面端打包和 Android 功能开发。
---

# Windows 上打包 KeeCo Android

`apps/mobile` 是 Capacitor 工程。Gradle 的 `preBuild` 会自动重建共享 UI（`build:ui` + `cap copy`）和可信 bundle（`build:trusted` + `sync:native-trusted`）并校验 SHA-256，所以日常打包只是一条 Gradle 命令；真正容易出错的是一次性环境安装、新检出的首次同步，以及 Windows 上 adb 的 USB 后端。

## 先判断处在哪一步

| 情况                            | 做法                                                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 本机还没有 JDK 21 / Android SDK | 运行 `scripts/install-android-toolchain.ps1`，或按 [references/toolchain-setup.md](references/toolchain-setup.md) 手动做 |
| 首次检出，还没构建过            | 直接运行 `scripts/build-android.ps1`，它会先补 `build:ui` + `cap sync android`                                           |
| 已构建过，改代码后要新包        | `scripts/build-android.ps1`，或手敲下方 Gradle 命令                                                                      |
| 要装到手机                      | `scripts/build-android.ps1 -Install`，或按「安装到真机」操作                                                             |
| 要分发或上架                    | 看「签名与发布」                                                                                                         |
| 构建或安装报错                  | 查 [references/troubleshooting.md](references/troubleshooting.md)                                                        |

脚本用 `powershell -ExecutionPolicy Bypass -File <路径>` 运行，从仓库任意位置执行都可以；`install-android-toolchain.ps1 -DryRun` 只打印将要做的事。

## 环境约定

- 位置：`D:\Softwares\jdk-21`（Temurin 21）和 `D:\Softwares\android-sdk`。装好后 `JAVA_HOME`、`ANDROID_HOME`、`ANDROID_SDK_ROOT`、`ADB_LIBUSB=1` 和三条 PATH 写入用户级环境变量，新开终端才生效。
- 版本以仓库为准：JDK 21（`apps/mobile/android/app/build.gradle` 的 `sourceCompatibility`）、compile/target SDK 36（`variables.gradle`）、Gradle wrapper 8.14.3、AGP 8.13.0。AGP 8.13 默认用 build-tools 35.0.0；许可接受后，缺失的 SDK 组件 Gradle 会自动下载。
- Git for Windows 的 `sh.exe` 必须在 PATH：Gradle 的 `syncSharedUi` 和 `syncTrustedBundle` 都通过 `sh -lc` 调 npm。
- 代理：curl 加 `--proxy`；Android CLI 自动读系统代理；Gradle 必须在 `%USERPROFILE%\.gradle\gradle.properties` 写 `systemProp.http(s).proxyHost/Port`，Java 不读系统代理。
- 两处被 git 忽略的生成物：`apps/mobile/android/local.properties` 指向 SDK；`dist-ui/` 和 `capacitor-cordova-android-plugins/` 由 `build:ui` + `cap sync` 生成，缺后者时 Gradle 连配置阶段都过不去。

验证环境：`java -version`、`adb version`、`apps\mobile\android\gradlew.bat -p apps\mobile\android --version`。

## 打包

```powershell
# 日常：只跑这一条，Gradle 自动重建 UI 和可信 bundle
apps\mobile\android\gradlew.bat -p apps\mobile\android :app:assembleDebug

# 首次检出先补 Capacitor 生成物（只需一次；之后 Gradle preBuild 会重跑 build:ui + cap copy）
npm run build:ui -w @keeco/mobile
cd apps\mobile; npx --no-install cap sync android; cd ..\..
```

- 产物：`apps/mobile/android/app/build/outputs/apk/<variant>/app-<variant>.apk`。debug 包用 debug keystore 签名，可直接安装。
- 变体：`assembleRelease` 产出未签名包；`assembleAcceptance` 是独立包名 `ac.cn.tlaic.keeco.acceptance` 的验收包，可与日常包并存。
- 验证包信息：`aapt2 dump badging <apk>`（在 `android-sdk\build-tools\<版本>\` 下），确认包名 `ac.cn.tlaic.keeco`、versionName 和 `native-code` 含 arm64-v8a。
- 可忽略的输出：Kotlin deprecated / unused 警告，以及 "Unable to strip the following libraries"（`libquickjs.so`、`libsqliteJni.so` 是预编译库）。

## 安装到真机

```powershell
$env:ADB_LIBUSB = '1'   # platform-tools 35+ 的默认 USB 后端在部分 Windows 上枚举不到荣耀设备
adb devices              # 必须是 "device"；"unauthorized" 表示手机上还没点允许
adb install -r apps\mobile\android\app\build\outputs\apk\debug\app-debug.apk
adb shell am start -n ac.cn.tlaic.keeco/.MainActivity
adb logcat -s Capacitor/Console:* AndroidRuntime:E
```

- 荣耀 / MagicOS：开发者选项里打开「USB 调试」和「仅充电模式下允许 ADB 调试」，保持「传输文件」模式，弹出授权时勾选「始终允许」。设备管理器里的 `HDB Interface` 报错是手机助手接口，可忽略。
- 荣耀上 `adb install` 会在手机上弹「是否允许通过 USB 安装」，要保持解锁并点允许，否则报 `INSTALL_FAILED_ABORTED: User rejected permissions`。
- 看不到设备时先确认 Windows 设备管理器出现了 `ADB Interface`（WinUSB），再重启 adb：`adb kill-server; adb start-server`。

## 签名与发布

- `apps/mobile/android/app/build.gradle` 的 `release` 块没有 `signingConfig`；发布前要加签名配置，keystore 和口令放仓库外（`.gitignore` 已排除 `*.jks` / `*.keystore`）。
- 上架用 `:app:bundleRelease` 生成 AAB；仓库没有 Android 发布脚本或 CI。

## 验证边界

`assembleDebug` 成功只证明能出包。真机功能验收、instrumented 测试（需要模拟器和 acceptance 包）是另外的范围，见 `apps/mobile/README.md` 的 Android instrumentation 部分。
