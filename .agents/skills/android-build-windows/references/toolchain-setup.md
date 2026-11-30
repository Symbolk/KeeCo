# 安装 Android 打包工具链（Windows）

目标布局：`<InstallRoot>\jdk-21`（Temurin 21，zip 免安装）和 `<InstallRoot>\android-sdk`（命令行工具 + 组件）。`<InstallRoot>` 是使用者选定的目标本地目录（见 SKILL.md），本文示例为 `D:\Softwares`。全部用 zip 和命令行完成，不用安装器、不需要管理员、不碰系统盘。`scripts/install-android-toolchain.ps1 -InstallRoot <InstallRoot>` 把第 1–5 步自动化了；下面是手动做法和每步的原因，在 PowerShell 5.1 里逐条验证过（2026-11-30，Win11，荣耀 ALT-AN00）。

各段代码共用这个变量，先换成自己的目录：

```powershell
$installRoot = 'D:\Softwares' # 示例值
```

## 0. 代理

- 系统代理在 `HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings` 的 `ProxyEnable` / `ProxyServer`（Clash 之类通常是 `127.0.0.1:7897`，也可能写成 `http=...;https=...`）。
- curl 显式传 `--proxy http://127.0.0.1:7897`，不要指望环境变量：首次靠 `HTTPS_PROXY` 下载 `dl.google.com` 时 TLS 握手失败，显式指定后一次成功。
- Android CLI（cmdline-tools 23+）自动读系统代理；`--proxy*` 和 `--licenses` 参数都已废弃，传了只会打 warning。
- Gradle 不读系统代理：Java 只认 `%USERPROFILE%\.gradle\gradle.properties` 里的 `systemProp.*`。wrapper 下载 Gradle 发行版和解析依赖都走这个文件。关掉代理后这几行会让 Gradle 连不上，要注释掉。

## 1. JDK 21

```powershell
$assets = Invoke-RestMethod 'https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jdk&os=windows&vendor=eclipse'
$package = $assets[0].binary.package # .link .checksum(sha256) .name
$zip = Join-Path $env:TEMP 'temurin21.zip'
curl.exe -L --fail --proxy http://127.0.0.1:7897 -o $zip $package.link
(Get-FileHash $zip -Algorithm SHA256).Hash -eq $package.checksum # 必须为 True（比较不区分大小写）
$extract = Join-Path $env:TEMP 'jdk-extract'
New-Item -ItemType Directory -Force $extract, $installRoot | Out-Null
tar.exe -xf $zip -C $extract
Move-Item (Get-ChildItem $extract -Directory | Select-Object -First 1).FullName (Join-Path $installRoot 'jdk-21')
& (Join-Path $installRoot 'jdk-21\bin\java.exe') -version
```

- zip 顶层目录名带版本号（如 `jdk-21.0.13.1+2`），移动时重命名为 `jdk-21`，`JAVA_HOME` 才不会随小版本变化。
- 不用 MSI / winget：它们默认装到系统盘并注册系统服务，和「统一放目标本地目录」的要求冲突。
- `java -version` 写的是 stderr，PowerShell 会把它显示成红色错误记录，不是失败。

## 2. Android 命令行工具

开发者站点的下载页是 JS 渲染的，脚本抓不到；用仓库清单 XML 拿地址和校验值：

```powershell
[xml]$repo = (Invoke-WebRequest 'https://dl.google.com/android/repository/repository2-3.xml' -UseBasicParsing).Content
$package = $repo.SelectSingleNode('//*[local-name()="remotePackage"][@path="cmdline-tools;latest"]')
$archive = $package.SelectSingleNode('./*[local-name()="archives"]/*[local-name()="archive"][*[local-name()="host-os"]="windows"]')
$complete = $archive.SelectSingleNode('./*[local-name()="complete"]')
$url = 'https://dl.google.com/android/repository/' + $complete.SelectSingleNode('./*[local-name()="url"]').InnerText
$checksum = $complete.SelectSingleNode('./*[local-name()="checksum"]') # type="sha1"
```

下载后用 `Get-FileHash -Algorithm SHA1` 核对，再解压。zip 顶层是 `cmdline-tools/`，必须落到 `<InstallRoot>\android-sdk\cmdline-tools\latest\`——目录名 `latest` 是它推导 SDK 根目录的依据，放错位置会报 "Could not determine SDK root"。

## 3. SDK 组件

```powershell
$sdk = Join-Path $installRoot 'android-sdk'
$android = Join-Path $sdk 'cmdline-tools\latest\bin\android.exe'
& $android "--sdk=$sdk" sdk install platform-tools platforms/android-36 build-tools/35.0.0
```

- 包名用斜杠。不要走 `sdkmanager.bat`：它只是转发壳，批处理解析参数时会在 `;` 处拆开，`platforms;android-36` 变成 `platforms` 和 `android-36` 两个不存在的包。
- build-tools 35.0.0 是 AGP 8.13 的默认版本（本机构建时 Gradle 自动补装了它，显式装的 36.0.0 并非必需）。Gradle 构建时缺别的组件也会自己下载，前提是许可已接受。
- 不需要模拟器和系统镜像，只有跑 instrumented 测试才要。

## 4. 环境变量（用户级）

```powershell
[Environment]::SetEnvironmentVariable('JAVA_HOME', (Join-Path $installRoot 'jdk-21'), 'User')
[Environment]::SetEnvironmentVariable('ANDROID_HOME', $sdk, 'User')
[Environment]::SetEnvironmentVariable('ANDROID_SDK_ROOT', $sdk, 'User')
[Environment]::SetEnvironmentVariable('ADB_LIBUSB', '1', 'User')
# PATH 追加：<InstallRoot>\jdk-21\bin、<InstallRoot>\android-sdk\platform-tools、<InstallRoot>\android-sdk\cmdline-tools\latest\bin
```

- 用 `[Environment]::SetEnvironmentVariable`，不要 `setx`：后者会把超过 1024 字符的 PATH 截断。
- 改 PATH 前先确认用户 PATH 里没有 `%VAR%` 引用（`REG_EXPAND_SZ`）；有的话用注册表接口保留类型，否则引用会失效。
- `ADB_LIBUSB=1`：platform-tools 35+ 默认的 USB 后端在这台 Win11 上枚举不到荣耀 ALT-AN00，libusb 后端正常。设成用户变量后新终端自动生效。
- 已打开的终端拿不到新变量，必须新开。

## 5. 项目侧

- `apps/mobile/android/local.properties`（gitignored）：`sdk.dir=<InstallRoot>\android-sdk`，按 Java properties 规则转义后形如 `sdk.dir=D\:\\Softwares\\android-sdk`。
- `%USERPROFILE%\.gradle\gradle.properties`：

```properties
systemProp.http.proxyHost=127.0.0.1
systemProp.http.proxyPort=7897
systemProp.https.proxyHost=127.0.0.1
systemProp.https.proxyPort=7897
systemProp.http.nonProxyHosts=localhost|127.0.0.1
```

- 首次检出：先 `npm run build:server`（`build:ui` 通过 export maps 消费 `packages/*/dist`，切分支或 pull 后也要重编，否则 `MISSING_EXPORT`），再 `npm run build:ui -w @keeco/mobile`，然后在 `apps\mobile` 下 `npx --no-install cap sync android`。这会生成 gitignored 的 `dist-ui/` 和 `capacitor-cordova-android-plugins/`，缺后者时 Gradle 在配置阶段就失败。Capacitor 8 的 `cap update` 也会先 copy，所以没有 `dist-ui` 时它同样失败。

## 6. 验证

- `java -version` 为 21；`adb version`；`apps\mobile\android\gradlew.bat -p apps\mobile\android --version` 会下载 Gradle 8.14.3（约 230 MB）并显示 Launcher JVM；再跑 `:app:help -q` 确认配置阶段通过。
- 磁盘：JDK 约 330 MB，SDK 约 430 MB，首次构建后 `~/.gradle` 约 900 MB。

## 脚本参数

`scripts/install-android-toolchain.ps1`：`-InstallRoot <目录>`（必填，目标本地目录）、`-Proxy`（默认读系统代理）、`-SdkPackages`（默认上面三个）、`-Force`（重装已存在组件）、`-DryRun`。版本和哈希都从官方 API / XML 现取，不写死 URL，也不内置任何本机路径。
