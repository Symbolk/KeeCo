# 保留原前端，后端统一交付

用户已明确：只重构后端，原前端页面、交互、组件保持不变；同时采用类似 OpenClaw Gateway 的同端口统一应用交付。

原前端源码已从相邻 `TongminLAIC-AI-Platform/frontend` 迁入本工程 `src/client`（app / admin / shared 三个界面树连同就近测试、`public/` 静态资源、`vendor/` 本地插件依赖包、`docs/site/` 文档站源码），迁移时只修正目录引用，不新增 React 页面、不改交互与组件。客户端构建产物由 Node 同时提供 UI 和 API；无需第二个前端服务，也无需为了换后端改前端请求格式。

## 已核查的传输边界

| 原前端依据（迁移后位置）                        | 需要由新后端保持的行为                                                                                                                                           |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/client/shared/api/client.ts`               | 同源 URL；读取使用 GET，命令使用 POST；列表和单对象响应形状由各端点定义；HttpOnly Cookie、客户端身份和租户上下文；错误/请求 ID                                   |
| `src/client/shared/api/collaborationChannel.ts` | `/api/self/v1/collaboration-channel` WebSocket；子协议 `tlaic.collaboration-channel.v1`；`collaborationId`、`tid`、`afterSequence`；安全整数序号、重连同步与去重 |
| `src/client/apiProxyTarget.ts`                  | 既有开发代理与 Cookie 行为；最终统一部署直接同源访问，无需独立代理进程                                                                                           |

只读文件摘要见 [frontend-baseline.json](compatibility/frontend-baseline.json)。这是三个传输文件的基线，不是完整 API 盘点。新后端内部可以采用十进制字符串游标，但旧前端仍需安全整数的端点必须显式适配、检测溢出，不能直接改变 wire 类型。

新的 `/api/v1/monitor/stream` 是基础诊断 SSE，不代替既有协作 WS。后端认证、租户隔离、业务字段、错误和断流语义需要逐域建立契约测试，再切换真实流量。本切片没有宣称原有业务页面已能完整运行。

## 源内构建与单服务启动

```sh
npm ci
npm run setup
npm run build   # 服务端 + 客户端（src/client → dist/client）
npm start
# http://127.0.0.1:4310 同时提供原界面与新 Node API
```

客户端由 `@keeco/client` workspace 用原前端工具链（Vite 8、TypeScript 6、Vitest 4）构建与测试，输出到 `dist/client`，网关托管该目录；`public/` 是静态资源源目录。`npm run frontend:import` 保留为向 `public/ui` 原样导入外部构建产物的遗留工具（校验入口资源、拒绝符号链接与隐藏文件、保存逐文件摘要），网关不再读取该目录。原前端没有重新设计或重编写。

开发也可单端口：在服务 YAML 中启用 `dev.ui`（见 config/example.yaml 注释）后，一条 `npm run dev` 同时启动 Vite 并把页面、模块与 HMR WebSocket 代理到网关端口；API/健康检查等服务路径仍由网关自身处理，未实现的原业务路由返回网关的 404 契约（不会漏给 Vite）。未启用 `dev.ui` 时保持 `npm run dev:client` 双端口开发。

## 后续切换验收

1. 逐条整理原前端所用端点，保留路径、方法、字段、Cookie、授权及错误响应。
2. 在 Node 直接实现相应领域服务与既有接口契约；不接入旧 Go 服务，不设置临时或永久代理、RPC 桥接或请求回退，也不伪造成功数据。
3. 使用原页面验证登录、模型、协作、Document 和插件管理，比较用户可见行为。
4. 验证同源 WS、SSE、文件下载、SPA 刷新、权限撤销和失效会话。
5. 完成数据切换与能力对账后，按系统目标退役全部 Go 源码及工具链。
