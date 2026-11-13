---
name: klein-compile
description: 将当前已授权的 Plane 项目源码编译为独立 KeeCo App，并绑定现有网站标签安装。
---

使用 Klein 的三个已发现工具依次完成 inspect、compile、install。工具搜索使用完整名称 `klein.inspect`、`klein.compile`、`klein.install`；实际调用使用发现结果中的 `app.<能力 ID>`，不猜测 ID。每个工具已经对应一个固定操作，参数不添加 `operation`。inspect 当前项目传 `{}`，compile 可传 `{ "version": "0.1.0" }`。projectId 可省略以使用当前会话项目。源码未授权时引导用户用 KeeCo 项目目录选择器添加项目，不接受任意本机路径作为权限。

compile 返回 compiledAppId、工具清单和覆盖率。安装时使用该 ID 以及当前会话已有的网站 resourceId；不要打开另一浏览器，也不要传 Cookie。网站应已从源码启动或已有运行实例。

install 返回独立 App 的 installationId、appId 与能力信息。提示用户在会话中选择该 App（例如 @Plane），继续使用同一 resourceId；Klein 不伪装执行 Plane 的工具。

目前 Plane 适配发布工作区、项目列表和项目详情三个读取能力；未覆盖接口和写入不声称可执行。源码变更需要新版本重新编译。安装重试应复用同一 compiledAppId；编译输出不可覆盖。
