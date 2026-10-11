# 资源信息页签与右侧章节目录

按用户要求，将来源、版本、发布者及状态从右栏移到“信息”页签。智能体、插件、技能及共用布局的工作流和模型详情保持一致；使用、安装等操作位于页签上方，切换到信息页仍可操作。保留原有权限、版本选择和安装确认行为。

ResourceDocument 沿用已集成的官方 Infima/Docusaurus 目录样式，正文可用宽度达到 800 px 时显示右侧章节导航；窄屏保留顶部折叠导航。有文件列表时形成左侧文件树、中间正文、右侧章节目录。至少两个标题才展示目录，三级标题缩进；附加说明标题也参与导航，点击后滚动并将键盘焦点移到对应标题。不引入完整 Docusaurus 站点运行时或 MDX 执行。

## 验证

- 客户端类型检查和正式构建通过；原有大 chunk 提示仍存在。目标文件 ESLint 通过。
- 原有 7 文件 51 项测试通过；补充章节目录用例后 ResourceDocument 5 项测试通过，合计 52 项相关用例。
- 独立 TEST 临时 schema 中验证真实内置插件：信息页签、右侧章节定位、手机折叠目录。320/390/768/1280/1440 px 下无整页横向溢出，1280/1440 px 展示右侧目录，其余宽度为折叠导航。
- 纯前端样例验证 320 px 下长版本号、信息页签和顶部安装按钮；没有向共享库写入测试数据。未做 iOS/Android 真机验收。
- 临时账号已退出，验收服务已停止，浏览器视口已重置；查询确认 `market_browser_2ef7b277441b8829` schema 已删除，附件由隔离入口同步清理。

![桌面正文与右侧目录](assets/2026-10-11-resource-info-toc-desktop.png)

![独立信息页签](assets/2026-10-11-resource-information-tab.png)

![手机章节目录](assets/2026-10-11-resource-info-toc-mobile.png)

## 测试环境部署

- 功能提交 `d3153e0a` 已推送 `origin/test`，从该提交干净 archive 构建，未包含其他未提交工作。
- 地址：<https://testplatform.tlaic.ac.cn>。镜像 `keeco:test-d3153e0a`，release `independent-execution-450f96b71d0e`，镜像 ID `sha256:4810c333673e1de3503437593444c680075bad75674724ac0217fbe5ecc32542`。
- 与前版比较，迁移及项目沙箱输入未变。切换前测试 authority 无执行中任务；配置、数据库和附件已备份至服务器 `backups/test-d3153e0a`，数据库归档全量读取校验通过，未做还原演练。旧镜像 `keeco:test-1a30087d` 保留。
- 公网 live/ready、容器 healthy、详情 SPA 通过；68 项入口及详情 JS/CSS 的 SHA-256 与新镜像清单一致，未登录 sessions/projects API 均为 401。部署后只读核验，没有写入共享测试实体。
- 本地 8080 仍提供当前工作区 Vite 页面与正常 API；API/Vite 进程工作目录分别为当前仓库及其 `src/client`。
