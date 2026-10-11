# 单条资源详情的文档渲染评估与替换

## 结论与落地

适合统一替换。采用 Docusaurus classic 3.10.2 / Infima 0.2.0-alpha.45 的官方正文与代码块样式，保留已有 react-markdown + remark-gfm 动态渲染。应用没有引入 Docusaurus 路由、第二套 React 根、iframe、MDX 编译器或整站构建依赖。首次加载的主题与代码由多个详情共享，切换记录只处理当前正文。

已覆盖应用商店智能体、技能、插件详情，技能 Markdown 文件预览及版本抽屉，并统一工作流介绍。能力信息采用同一正文样式，安装、使用、权限、版本绑定与文件授权逻辑保持原样。已在外层展示的同名一级标题不再重复。

## 包体实测

同一工作区，前后分别执行客户端正式构建，对 `dist/client/assets` 中各 JS/CSS 文件独立 gzip 后求和。数字是整个产物集合的增量，不是首屏下载或某个路由的网络请求量。未增加运行时 npm 依赖。

| 产物       |                gzip 增量 |   未压缩增量 |
| ---------- | -----------------------: | -----------: |
| JavaScript |              2,589 bytes |  4,221 bytes |
| CSS        |             11,525 bytes | 68,571 bytes |
| 合计       | 14,114 bytes（13.8 KiB） | 72,792 bytes |

前一轮独立 Docusaurus 预览站所有 JS 合计 577,315 bytes / gzip 187,250 bytes，CSS 为 78,008 / gzip 15,539 bytes。它包含整站运行环境及所有示例，不应当作单个嵌入组件的成本。

## 浏览器渲染实测

本机 Codex 浏览器，生产构建，合成中文 Markdown 含标题、列表、表格和 JSON 代码块；新旧实现交替顺序，两轮预热、八轮采样。测量解析、React 挂载与同步布局，不包含网络、图片、异步绘制；未测低端移动设备及内存峰值。

| 文档 UTF-8 大小 | 原实现中位数 | 新实现中位数 | 新实现最大值 |
| --------------- | -----------: | -----------: | -----------: |
| 5,037 bytes     |       4.5 ms |       7.2 ms |       8.1 ms |
| 25,097 bytes    |      15.8 ms |      22.0 ms |      23.8 ms |
| 100,027 bytes   |      63.0 ms |      91.8 ms |      96.7 ms |

样例的表格与代码块密度较高，不能据此推导所有文档的速度。一般单条介绍成本可接受；100 KB 的密集长文已有明显主线程成本，更大的手册应另做分段/按需展示，不能声称任意长文都没有卡顿。

组件和 Markdown 元素已缓存，目录状态更新不会重新解析正文。单个代码块超过 20,000 字符时保留完整文本及复制，跳过语法高亮。语法 token 通过 React 文本节点输出，不注入 HTML。

复现入口：`scripts/acceptance/resource-document/README.md`，纯前端合成内容，不连接业务 API 或数据库。

## 维护与内容边界

- 官方 CSS 自动生成并限制在 `.resource-document` 内，主题随应用深浅色切换。保留 MIT 许可，生成脚本检查上游版本，升级需重新生成并做视觉回归。日常不手改 2,798 行生成样式。
- 应用适配包括正文目录、命名空间内的标题定位、复制按钮、重复标题处理和响应式溢出；没有重新设计字体、标题尺寸、段落间距和代码块外观。
- 业务说明仍是普通 Markdown/GFM，不执行 JSX、import 或 MDX 表达式，也不承诺支持 Docusaurus 特有的 MDX 组件及 `:::` 扩展。完整静态主题预览与动态内容渲染应明确区分。
- 插件仍只在随包声明的文档内解析相对链接，并保留原有图片限制；未知本地路径不会变成业务路由或文件请求。
- [Docusaurus 架构](https://docusaurus.io/docs/advanced/architecture)说明了主题、路由和构建上下文的依赖；[MDX evaluate 文档](https://mdxjs.com/packages/mdx/#evaluatefile-options)明确提示执行 JavaScript，因此未将上传说明接入运行时 MDX 执行。

## 验证

- 前端类型检查及正式构建通过；原有大 chunk 提示仍存在。
- 6 个相关测试文件、48 项测试通过，覆盖详情操作、插件文件跳转、恶意 HTML/URL、重复标题与跨实例定位、内容切换、复制成功与失败。
- 所改 JS/TS 文件 ESLint 通过。
- 实际插件详情在 `market-standard-browser.ts` 的独立 TEST 临时 schema、附件目录及独立 cookie 中验证。没有写入日常共享库。
- 浏览器已退出测试账号；测试服务正常退出并执行 schema/附件清理，随后查询确认临时 schema 不存在。纯前端性能测试服务也已停止。
- 工作区的 8080 页面仍加载 Vite；5173 和 4310 进程工作目录仍在当前工作区；`/health/live` 返回 alive。

## 测试环境部署

- 功能提交：`321ef88fa48ce9a697329873fd82be45d0e52d2d`，已推送 `origin/test`。
- 测试地址：<https://testplatform.tlaic.ac.cn>。
- 镜像：`keeco:test-321ef88f`，镜像 ID：`sha256:58dbf5192711617aee672c92d5d7d1d594edfb8fb6a7e83560384d9db56aa18f`。
- Release：`independent-execution-dae9b9993d10`。服务器从该提交的 `git archive` 干净构建，服务端与前端均通过；构建及裁剪前后源码摘要一致，镜像包含 4,206 项构建产物记录。
- 已与旧镜像 `keeco:test-d6ff987b` 比较，数据库迁移历史及项目沙箱镜像输入未变化，无需迁移。切换前测试执行 authority 没有 pending/running/canceling 任务。
- 旧版本源码与镜像保留；部署元数据、私有配置、数据库归档及附件备份位于服务器 `backups/test-321ef88f`。数据库归档目录和全量读取验证通过，未做数据库还原演练。仅替换测试 API，现有 Caddy、OpenSandbox 及基础设施保持运行。
- 公网 `/health/live`、`/health/ready` 通过，返回上述 release；以浏览器 HTML Accept 请求插件详情路由返回正式 SPA。页面引用的 59 项 JS/CSS 资源均可读取，SHA-256 与镜像清单一致。未登录的 sessions/projects API 均返回 401。
- 业务交互沿用本轮独立 TEST 临时 schema 中的验收结果；部署后只做只读 HTTP/资源核验，没有向共享业务库写入测试实体。
- 本次核验发现本地 API 此前因运行时数据库准入连接丢失而退出，已通过原有 `com.keeco.api` LaunchAgent 重启工作区 `scripts/dev.ts`。8080 的 Vite 页面、live/ready 均恢复正常，API/Vite 工作目录分别为当前仓库和 `src/client`。

## 手机端补充适配

上一轮只有基础响应式规则，没有单独完成手机视口验收。实际检查发现：来源信息和多个文档入口占据首屏，文件正文保留桌面留白，复制按钮在触屏上可能覆盖代码。

本轮补齐：智能体/插件/工作流共用详情与技能详情的来源信息在手机按需展开，桌面常显；手机插件文档使用原生选择框，和正文相对链接、桌面文件导航保持同一选择状态。减小文件正文留白、限制文件树高度、允许长标题断行，目录与复制目标至少 44 px，复制按钮独占一行，宽表格和长代码保留局部滚动。

浏览器验证：实际插件页在独立 TEST schema 中验证；纯前端样例覆盖共用详情和技能文件正文。320/375/390/430/768/1280 px 下页面 scrollWidth 均等于视口宽度。320 px 样例中表格内容 561 px、代码内容 2,891 px，均限制在 292 px 阅读区域；已验证来源展开、文件选择与相对链接回跳、目录定位和复制反馈，以及桌面来源信息恢复常显。未做 iOS/Android 真机和移动浏览器引擎验收。

客户端正式构建、ESLint、6 文件 49 项测试通过。截图：`assets/2026-10-11-resource-document-mobile.png`。窄屏复现入口见 `scripts/acceptance/resource-document/README.md`。

手机修正提交 `3c5ee6a0` 已推送并部署到测试环境；镜像 `keeco:test-3c5ee6a0`，release `independent-execution-f73fabe89792`。公网 live/ready 与登录鉴权检查通过，59 项入口资源和另外 8 项详情/正文延迟加载资源均与新镜像清单 SHA-256 一致。旧版本、数据库/附件及配置备份保留在服务器 `backups/test-3c5ee6a0`；没有数据库迁移。临时测试账号已退出，测试服务停止后查询确认 `market_browser_1d60a35d858bb72c` schema 已清理，附件由验收入口同步清理，视口已重置。本地 8080 仍提供当前工作区 Vite 页面和正常 API。
