# DataMind Context for Codex

本目录为 DataMind 仓库官方随包发布的 Codex 适配层，其职责是通过 MCP 协议将 Codex 接入
当前 `datamind` v1 运行时。该适配层不内置第二套 RAG 引擎、模型客户端或存储实现——检索、
生成与持久化能力统一由既有运行时提供。

## 从 DataMind 检出安装

```bash
cd /path/to/DataMind
./scripts/install_codex_plugin.sh
```

安装脚本将注册 Codex 本地市场条目，并把当前 DataMind 发行包安装至仓库虚拟环境。首次使用
前，需配置生成的 `.env.datamind` 文件，或预先设置 `DATAMIND__LLM__*` 与
`DATAMIND__EMBEDDING__*` 环境变量。

## 插件对外暴露的能力接口

- `datamind_ask` —— 经 RetrieveAgent 执行检索并返回可溯源证据。
- `datamind_store` —— 经 StoreAgent 写入数据并返回写入回执。
- `datamind_use_folder` —— 调用知识库入库工具，摄取单个文件或目录。
- `datamind_graph_ingest` —— 由一个或多个文本文件构建图谱，并保留来源溯源信息。
- `datamind_graph_build_lineage` —— 面向工作区构建确定性的文件依赖图。
- `datamind_table_ingest` —— 将 CSV/TSV 或 Excel 工作表导入 SQL 数据面。
- `datamind_build_start` / `datamind_build_freeze` / `datamind_build_verify` / `datamind_build_export` —— 管理可复现工作区构建的完整生命周期：启动、冻结、校验与导出。
- `datamind_surface_ingest` —— 将文档、表格与血缘关系路由至各自适配的数据面。
- `datamind_raw_file_read` —— 以分页方式读取源文件或已抽取的文档证据，并附带 SHA-256 校验值。
- `datamind_build_status` —— 检查构建状态，并校验已冻结产物。
- `datamind_workspace_inspect` —— 在构建前检查工作区文件、哈希值与候选数据面。
- `datamind_rag_query` —— 执行直接的向量检索。
- `datamind_graph_query` —— 借助图谱工具回答关系型问题。
- `datamind_remember` —— 持久化长期记忆。
- `datamind_list_profiles` 与 `datamind_status` —— 检查本地运行状态。

完整教程、配置参考与部署指南，详见
[DataMind 文档站](https://opendcai.github.io/DataMind-Doc/)。


PDF 解析支持可选的 MinerU API 优先适配；未安装或解析失败时自动回退到 `pypdf`。通过 `DATAMIND_MINERU=off` 可强制只使用 `pypdf`，`DATAMIND_MINERU_API_URL` 和 `DATAMIND_MINERU_API_TIMEOUT_S` 可指定 API 地址和超时。
