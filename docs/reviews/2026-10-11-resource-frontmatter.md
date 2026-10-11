# 技能元数据阅读样式

插件文档中的 YAML frontmatter 改为结构化摘要：名称与版本并列、描述单独成段、兼容要求按字段对齐。摘要与正文用细分隔线区分，原始内容通过无边框“查看 YAML”入口展开，沿用文档代码高亮和复制组件。未知字段完整保留在原文，不执行 HTML 或 Markdown。

解析复用已安装的 `yaml`，仅在文档包含 frontmatter 时动态加载，当前本地构建该模块约 30.72 KB gzip，CSS 约 0.63 KB gzip，不计其他共享依赖。采用 failsafe schema，禁止别名展开，20,000 字符以上或格式错误时只提供原文入口，避免解析失败影响正文。

验证：客户端类型检查、正式构建、目标 ESLint 和 diff 检查通过；元数据及插件文档 2 文件 6 项测试通过，覆盖多行描述、原文保留、格式错误、别名和 HTML 不执行。独立 TEST 临时 schema 中验证实际 SKILL.md，摘要默认不显示代码、原文展开与收起可用，390 px 手机视口无整页横向溢出。未做手机真机验收。

![桌面技能信息](assets/2026-10-11-resource-frontmatter-desktop.png)

![手机技能信息](assets/2026-10-11-resource-frontmatter-mobile.png)

## 测试环境发布回执

功能提交 `1e25edca` 已推送并从该提交的独立源码归档构建、发布到 https://testplatform.tlaic.ac.cn 。镜像 `keeco:test-1e25edca`，镜像 ID `sha256:cea01da278d7f623c68a4fddde8c4f44ffe8e06869af980d2b2d4a4121821653`，发布标识 `independent-execution-42d9ff1d7d7c`。

服务器正式构建通过，容器 healthy，公网 live/ready 正常；71 个入口及相关详情模块静态资源的 SHA-256 与镜像清单一致，未登录业务接口保持 401。本地 8080 仍连接当前工作区 Vite 和可用 API。发布前备份位于服务器 `backups/test-1e25edca`，数据库归档完成读取校验，旧镜像保留。

浏览器验收临时 schema `market_browser_7eb7b894a6e872a2` 已删除，独立附件目录和验收进程已清理，临时账号已退出。
