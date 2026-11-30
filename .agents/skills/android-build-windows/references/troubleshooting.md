# 排错

按现象查。命令都在仓库根目录执行。

## Gradle / Capacitor

| 现象                                                                                                          | 原因                                                                 | 处理                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `Could not read script '...\capacitor-cordova-android-plugins\cordova.variables.gradle' as it does not exist` | 新检出缺 Capacitor 生成物（gitignored）                              | `npm run build:ui -w @keeco/mobile`，再到 `apps\mobile` 下 `npx --no-install cap sync android`                                          |
| `build:ui` 报 `MISSING_EXPORT: "..." is not exported by "packages/<包>/dist/..."`                             | `build:ui` 消费的 `packages/*/dist` 是旧分支编出来的，或新检出还没编 | `npm run build:server`（`tsc -b` 增量）后重试；切分支、pull 之后都要重编                                                                |
| `[error] Could not find the web assets directory: .\dist-ui`                                                  | copy / update / sync 前没构建 UI                                     | 先 `build:ui`；Capacitor 8 的 `cap update` 也会先 copy                                                                                  |
| `Trusted bundle asset missing` / `does not match its manifest`                                                | `dist-trusted` 和 assets 不同步                                      | 让 Gradle 的 `syncTrustedBundle` 重跑；手动：`npm run build:trusted -w @keeco/mobile` 后 `npm run sync:native-trusted -w @keeco/mobile` |
| `syncSharedUi` 报 `sh` 不是内部或外部命令                                                                     | Git for Windows 的 `usr\bin` 不在 PATH                               | 安装 Git for Windows，把 `C:\Program Files\Git\usr\bin` 加进 PATH                                                                       |
| `JAVA_HOME is not set` / 找不到 java                                                                          | 终端没拿到变量，或 JDK 没装                                          | 新开终端；检查 `<InstallRoot>\jdk-21\bin\java.exe`                                                                                      |
| Gradle 下载发行版或依赖超时                                                                                   | Java 不走系统代理                                                    | 写 `%USERPROFILE%\.gradle\gradle.properties` 的 `systemProp.*`；代理关了就注释掉                                                        |
| `SDK location not found`                                                                                      | 缺 `local.properties` 和 `ANDROID_HOME`                              | 写 `sdk.dir=<InstallRoot>\android-sdk`（gitignored，按 Java properties 规则转义）                                                       |
| 脚本报 `Pass -InstallRoot`                                                                                    | 没给目标本地目录                                                     | 加 `-InstallRoot <目录>`；这是使用者选定的目录，不要照抄示例值                                                                          |
| `Failed to install the following Android SDK packages as some licences have not been accepted`                | 许可未接受                                                           | 用 `android.exe --sdk=... sdk install <包>` 装一次                                                                                      |
| Kotlin deprecated 警告、`Unable to strip the following libraries`                                             | 预编译库和既有代码                                                   | 忽略                                                                                                                                    |

## PowerShell 调批处理的坑

- 批处理参数在 `;` `=` `,` 处拆分：`'platforms;android-36'` 进了 `.bat` 就变成两个参数。要么保证引号原样传到 cmd（`--%`，或 `cmd /c` 外面再包一层引号），要么直接调 `android.exe` 用 `platforms/android-36`。
- `--%`（停止解析）会把同一行后面的 PowerShell 语句一起当成参数吞掉，必须让它所在的命令单独占一行，后续语句另起一行。
- `cmd /c "a.bat" "x" "y"`：cmd 会剥掉首尾引号，路径被破坏（"The filename, directory name, or volume label syntax is incorrect"）。写成 `cmd /c ""a.bat" "x" "y""`。
- PowerShell 5.1 给原生 exe 传参时不转义内嵌的 `"`，要自己替换成 `\"`。

## adb / 手机

| 现象                                                           | 原因                                                                                            | 处理                                                                                                          |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `adb devices` 为空，但设备管理器里有 `ADB Interface`（WinUSB） | platform-tools 35+ 默认 USB 后端枚举不到                                                        | `$env:ADB_LIBUSB='1'`（已是用户变量，新终端自动生效），再 `adb kill-server; adb start-server`                 |
| `adb devices` 为空，设备管理器里也没有 `ADB Interface`         | 手机没开「USB 调试」——「开发者模式」只是入口，不等于已开调试                                    | 按 SKILL.md「手机端先做完这些」第 1–4 步操作；荣耀还要开「仅充电模式下允许 ADB 调试」，USB 用途选「传输文件」 |
| `unauthorized`                                                 | 手机上还没点允许                                                                                | 勾选「始终允许」后点允许；没弹窗就把 USB 调试关一下再开                                                       |
| `offline`                                                      | 刚授权或刚唤醒                                                                                  | 等几秒，或 `adb reconnect`                                                                                    |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE`                           | 已装同包名但不同签名（如 release 包）                                                           | `adb uninstall ac.cn.tlaic.keeco` 后再装（会清数据）                                                          |
| `INSTALL_FAILED_VERSION_DOWNGRADE`                             | 要装的 versionCode 低于已装版本                                                                 | `adb install -r -d`，或先卸载                                                                                 |
| `INSTALL_FAILED_ABORTED: User rejected permissions`            | 荣耀 MagicOS 的 USB 安装保护：弹窗被拒/超时，或开发者选项里「USB 安装 / 通过 USB 安装应用」没开 | 打开该开关；保持手机解锁，弹出「是否允许通过 USB 安装」时点允许                                               |
| 设备管理器里 `HDB Interface` 带感叹号                          | 荣耀手机助手接口没驱动                                                                          | 忽略，和 adb 无关                                                                                             |
| 连着多台设备                                                   | adb 不知道用哪台                                                                                | `adb -s <serial> ...`                                                                                         |
