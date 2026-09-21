# 模型能力与多类型推理网关实施计划

状态：基础实现、回归及测试环境部署完成；真实媒体供应商接入与全量外部验收待完成。范围由用户确认：向量、重排、图像、语音；视频后续接入。

**目标：** 平台模型资产管理模型原生能力，租户配置管理使用策略，供应商管理接入和路由。所有已支持的推理接口经过同一授权、配额、路由、结算和审计链路。

**架构：** ModelHub 在读取和授权解析时合成有效模型，避免创建时复制的能力长期失效。原生能力参数按接口适配，不能按供应商名称分支。Gateway 保留原生请求和响应，增加受控的 multipart 与二进制载荷；非语言接口不参与语言协议互转。计量按实际单位记录，不能把文件字节数当作 Token。

**技术栈：** Go / PostgreSQL / React / TypeScript；继续使用现有 ModelHub、Gateway 和 usage 模块，不增加 Harness 合同。

## 设计决策

1. `model_specs.protocol_capabilities` 是原生能力配置的权威来源。同一资产下的租户模型在每次解析时继承最新配置。租户的联网开关独立保存，供应商切换不会重置模型能力。
2. 模型支持、租户启用、接口可达、实际调用结果分别表达。资产声明不等于已完成搜索；搜索证据来自上游原始回执。
3. 搜索支持 Responses、Anthropic、Gemini、Chat 扩展参数和 GLM Chat 内建工具。保留函数工具及用户选择，避免重复注入；平台生成请求才注入能力，外部 MaaS 请求仍按其原始协议处理。
4. 第一批非语言 HTTP 接口：Embeddings、Rerank、Images generation/edit/variation、Audio speech/transcription/translation。视频任务和实时语音 WebSocket 不在本批范围。
5. 原生接口只沿同协议路由。上传文件保留字段、文件名和内容；响应保留 JSON、音频、文本及字幕的原始类型。没有实现的流式模式在发出上游请求前拒绝。
6. 非 Token 计价需要明确的单位、费率、币种和预留量；真实计量缺失进入待结算，不能按零费用成功入账。沿用租户费用上限，不提高已有授权上限。
7. 不增加隐式重试。失败测试覆盖首次调用、取消、权限拒绝、配额拒绝、上游错误、计量缺失和非幂等请求。

## 实施步骤与验证

- [x] 模型资产能力字段、前向迁移、CRUD 与校验；租户联网策略；有效能力的读取和运行时继承。
  - 文件：`modelhub/domain/model_spec.go`、`service/model_assets.go`、`service/services.go`、`repository/postgres/{model_spec,catalog,grant}.go`、HTTP DTO、模型资产和租户模型页面。
  - 验证：同一模型绑定两个供应商得到相同原生能力；资产更新立即反映；租户开关独立；无效协议拒绝。
- [x] 搜索适配与证据：GLM 原生工具、幂等注入、准确的接口选择。
  - 文件：`sharedkernel/nativeinference/web_search*.go`、规划模型选择和请求构造。
  - 验证：混合函数工具、已有搜索声明、无证据、上游失败，真实回执归一化。
- [x] 非语言协议注册、路由、请求解析、受控 multipart 和原样响应。
  - 文件：Gateway domain、protocol、provider bridge、outbound、HTTP、bootstrap router；ModelHub 协议资产与路由图。
  - 验证：各接口的首次请求从 HTTP 到模拟上游的完整路径；上传内容一致；音频与字幕保持原样；无授权及不支持模式不调用上游。
- [x] 分类计量、定价、费用预留、结算与使用记录；管理端配置和 OpenAPI。
  - 验证：图片数量、字符、请求、重排搜索单位、音频时长与上游 Token；未知计量不记零；失败不收成功请求费用；费用上限仍有效。
- [x] 后端测试 / vet / build；前端测试 / lint / typecheck / build。并行插件启动失败及串行全量通过分别记录，不覆盖失败证据。
- [x] 真实 Qwen Chat、Responses 原生搜索；修正版浏览器新会话首轮成功。资产能力变更不再重排默认对话协议；外部编排入口统一编译能力。
- [ ] 向量、重排、图像、语音的真实供应商调用与费用核对；待供应商、接口和价格配置。GLM 缺开放路由，DeepSeek 本批尚未真实调用。
- [x] 架构、OpenAPI、配置示例与[验收记录](../testing/2026-09-09-model-inference-acceptance.md)；提交并推送 `test`，部署 `tlaic-dev`，不备份数据库。当前后端 `80d791bd4`，前端 `755241eb9`。

## 主要依据

- [Qwen 原生搜索](https://help.aliyun.com/zh/model-studio/web-search/)
- [DeepSeek Responses](https://api-docs.deepseek.com/guides/responses_api/)
- [GLM 对话 API](https://docs.bigmodel.cn/api-reference/模型-api/对话补全)
- [OpenAI Images](https://developers.openai.com/api/reference/resources/images)
- [OpenAI Speech](https://developers.openai.com/api/reference/resources/audio/subresources/speech/methods/create)
- [OpenAI Transcriptions](https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create)
- [Cohere Rerank](https://docs.cohere.com/v2/reference/rerank)

验收以固定输入的独立首次调用和失败边界为准；一次偶然成功不能作为修复完成证据。
