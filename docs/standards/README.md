# KeeCo 标准契约与格式

KeeCo 用标准契约描述能力的交付内容、资源关系、调用接口和授权条件。作者声明一个包提供什么、使用什么；宿主据此预览、装配、绑定安装修订，并在实际调用时检查权限。

当前资源清单版本为 **`keeco.dev/v1alpha1`，属于 KeeCo 项目级 Alpha 作者格式**。本页串联各层格式和开发流程；字段的规范定义见[资源清单标准](keeco-manifest/v1alpha1/README.md)，完整字段与多资源示例见[作者手册](keeco-manifest/v1alpha1/authoring.md)。

## 契约的层次

| 层次       | 文件或接口                                                  | 描述的内容                                           |
| ---------- | ----------------------------------------------------------- | ---------------------------------------------------- |
| 资源声明   | 包根目录的 `keeco.yaml`                                     | 五类资源的身份、归属、使用关系、依赖与原生操作。     |
| 成员实现   | Agent / Workflow 图 JSON、`SKILL.md`、MCP 配置、Cordis 模块 | 智能体的执行图、技能指令、服务连接和操作实现。       |
| 发行与安装 | Bundle 1.1、Agent Plugins、完整资源清单发行目录             | 可交付文件、装配入口、安装目标和不可变修订。         |
| 外部通信   | MCP、ACP、A2A 适配器                                        | 与外部工具或智能体建立连接、协商能力和交换调用结果。 |

同一个包可以包含多种成员。`keeco.yaml` 通过路径引用成员文件，保留各自的格式；协议适配器负责通信，资源清单负责说明这些能力在 KeeCo 中如何归属和使用。[组件接入范围](../integration/component-admission.md)

## 清单格式与资源身份

`keeco.yaml` 使用 **YAML 1.2 多文档格式**。一份文档定义一个资源，文档之间用 `---` 分隔。解析器收齐全部文档后解析引用，因此可以先引用、后定义。解析结果必须是有限的 JSON 兼容值；重复映射键会被拒绝。

| 字段                                           | 要求与含义                                                        |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| `apiVersion`                                   | 必填；当前为 `keeco.dev/v1alpha1`，规定资源声明的结构与语义。     |
| `kind`                                         | 必填，区分大小写：`Plugin`、`Agent`、`Skill`、`Mcp`、`Workflow`。 |
| `metadata.name`                                | 必填；稳定的资源名称，采用小写 DNS 子域名格式。                   |
| `metadata.namespace`                           | 可选；每份文档独立声明，默认 `default`。                          |
| `metadata.version`                             | 仅根资源可填写；整包的 SemVer 发行版本，成员共享该版本。          |
| `metadata.title`、`description`、`i18n`        | 展示名、简介和翻译；展示语言的变化不改变资源身份。                |
| `metadata.icon`、`documentation`、`references` | 图标、随包文档和来源链接；包内文件必须随发行物交付。              |
| `spec`                                         | 与资源类型对应的实现路径、关系或操作声明；具体要求由该类型决定。  |

包内资源键为 `Kind/namespace/name`，默认命名空间可简写为 `Kind/name`。例如 `Skill/editorial/source-brief` 与 `Skill/research/source-brief` 是不同资源。宿主分配的安装 ID 标识具体安装，不能用展示名或包内资源键代替。

根资源是整包唯一没有直接所有者的资源，不按文件中的先后顺序选定。其余资源都必须有且只有一个直接所有者，构成一棵归属树。独立 Skill 或 Mcp 也可以作为单资源包的根。

## 五类资源与实现格式

| 资源       | 实现格式                            | 对应关系                                                                                          |
| ---------- | ----------------------------------- | ------------------------------------------------------------------------------------------------- |
| `Plugin`   | Cordis 装配与原生操作，或成员组合   | `spec.contains` 组织随包成员；`spec.patches` 装配模块；`spec.operations` 声明操作。               |
| `Agent`    | Agent 图 JSON、原生操作，或成员组合 | 图形智能体用 `spec.path` 引用 `agent.tlaic.io/v1alpha1` 定义；组合智能体可用 `contains`、`uses`。 |
| `Skill`    | 含 YAML frontmatter 的 `SKILL.md`   | `spec.path` 必填；frontmatter 的 `name` 匹配 `spec.sourceName`，省略时匹配资源名。                |
| `Mcp`      | MCP 配置 JSON                       | `spec.path` 必填；从 `mcpServers` 中选择 `spec.sourceName` 指定的键，省略时选择资源名。           |
| `Workflow` | Workflow 图 JSON                    | `spec.path` 必填，引用 `workflow.tlaic.io/v1alpha1` 定义；入口、节点和执行顺序由图描述。          |

`spec.path` 从发行包根目录起算，不能指向包外文件。Agent 和 Workflow 的图定义还会经过对应解析器检查，单份清单通过 JSON Schema 校验并不代表图定义有效。[Agent 图样本](../integration/examples/feishu/agents/calendar-assistant.json) · [Workflow 图样本](../integration/examples/feishu/workflows/morning-agenda.json)

## 一个完整的最小组合包

下面的资料简报包包含一份 Skill 和一个 MCP 服务声明。Skill 的 `uses` 明确引用同包服务。三个文件组成可做离线装配检查的样例目录：

```text
research-kit/
├── keeco.yaml
├── mcp.json
└── skills/
    └── source-brief/
        └── SKILL.md
```

`keeco.yaml`：

```yaml
apiVersion: keeco.dev/v1alpha1
kind: Plugin
metadata:
  name: research-kit
  version: 1.0.0
  title: 资料简报
spec:
  contains:
    skills: [source-brief]
    mcps: [reference-search]
---
apiVersion: keeco.dev/v1alpha1
kind: Skill
metadata:
  name: source-brief
spec:
  path: skills/source-brief/SKILL.md
  uses:
    mcps: [reference-search]
---
apiVersion: keeco.dev/v1alpha1
kind: Mcp
metadata:
  name: reference-search
spec:
  path: mcp.json
```

`skills/source-brief/SKILL.md`：

```markdown
---
name: source-brief
description: 根据已授权的资料编写带来源的简报。
---

按用户指定的主题检索资料，归纳主要结论并保留来源链接。
将资料中已确认的事实与待核实内容分别列出。
```

`mcp.json`：

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
  "mcpServers": {
    "reference-search": {
      "type": "streamable-http",
      "url": "https://search.example.invalid/mcp"
    }
  }
}
```

这里的地址是离线样例占位符。实际使用时需提供真实 MCP 服务、完成连接和工具授权，并在会话中选择相应能力。装配检查只读取包内文件，不连接该地址或执行技能。

## 归属、使用与跨包依赖

| 字段                | 解决的问题                   | 约束                                                                      |
| ------------------- | ---------------------------- | ------------------------------------------------------------------------- |
| `spec.contains`     | 哪些成员随本资源发布和管理？ | 只有 Plugin、Agent 可声明；成员属于本包，每个非根资源只有一个直接所有者。 |
| `spec.uses`         | 当前资源需要哪些能力？       | 五类资源均可声明；多个消费者可以使用同一成员，引用本身不规定执行顺序。    |
| `spec.dependencies` | 外部能力由哪个发行包提供？   | 仅根资源声明，依赖别名用于成员的 `uses` 引用。                            |

本包短引用在消费者的命名空间中解析；外部短引用默认使用提供方根资源的命名空间。跨命名空间或存在同名来源时，使用映射明确填写 `namespace`、`name`、`dependency`。

依赖可按内置清单地址、HTTPS 清单地址，或包名和 SemVer 范围声明。以下是根资源的 `spec.dependencies` 片段：

```yaml
dependencies:
  codex-provider: keeco://plugins/codex/keeco.yaml
  writing-tools:
    manifest: https://plugins.example.org/writing/keeco.yaml
    package: writing-tools
    version: ^1.2.0
```

如需固定发行物，可以增加 `digest`，值为 `sha256:` 加 64 位小写十六进制摘要。绑定时核对来源、包名、版本范围、摘要和目标成员，记录选中的提供方安装 ID 与实际修订。缺失、冲突或选择不唯一时报告具体依赖。详细写法见[跨包组合示例](keeco-manifest/v1alpha1/authoring.md#通过清单地址组合能力)。

## 原生操作、输入输出与权限

原生 Plugin 和 Agent 可以在 `spec.operations` 中按操作 ID 声明接口，并用 `entry` 绑定本资源的 Cordis 装配条目。操作接口随包声明，宿主核对实际注册的实现。

| 声明                                       | 含义                                                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `spec.patches`                             | Cordis 模块装配；`insert` 中的 `id` 可供操作的 `entry` 引用。                              |
| `operations.<id>.kind`、`entry`、`version` | 操作类型、实现入口和该操作的精确 SemVer 版本。                                             |
| `operations.<id>.input`、`output`          | 输入输出 Schema；可使用内联结构或包内 JSON Schema 引用。                                   |
| `operations.<id>.effect`                   | 副作用声明：`none`、`idempotent`、`external-unknown`；宿主据此结合实际调用处理授权和结果。 |
| `operations.<id>.permissions`              | 调用所需的资源权限、身份、目标及适用的服务 scope。                                         |
| `spec.connections`、`identities`           | 服务连接与身份声明；实际凭据由宿主管理。                                                   |
| `spec.permissions`                         | 宿主权限面板的条目，包括资源类型、文案、分组和平台范围。                                   |
| `spec.publicActions`、`operationGroups`    | 公开操作、候选实现及展示分组。                                                             |
| `spec.platforms`                           | 可运行的系统：`ios`、`android`、`windows`、`macos`、`linux`、`web`。                       |

作者格式中的 `requiredFields`、`anyOfVariants` 和 `dialect` 会规范化为 JSON Schema 的 `required`、`anyOf` 和 `$schema`。标准 JSON Schema 文件可以通过独立的 `$ref` 引用，路径和引用闭包在发行物校验时检查。具名映射需要排序时按字段要求填写整数 `order`；Cordis 补丁列表按列表顺序执行。

例如 [JSON 数据工具](../../examples/cordis/data-tools/keeco.yaml) 中的 `json.keys` 接收必填的 `text` 字符串，返回字符串数组，并声明 `effect: none`；[飞书插件](../../packages/plugins/src/modules/feishu/keeco.yaml) 则同时声明连接、身份、操作和服务权限。两者共用清单格式，所需授权由各操作决定。

清单声明可供安装前预览，实际授权由宿主在调用时核验。系统支持声明还需与宿主的原生能力相符；安装、依赖绑定或 Schema 检查成功，均不等于某次操作已获准执行。[宿主能力边界](../runtime/APPLICATION-HOST-CAPABILITIES.md)

## 发行、修订与版本演进

| 标识                             | 含义                                             |
| -------------------------------- | ------------------------------------------------ |
| `apiVersion: keeco.dev/v1alpha1` | 资源清单的结构与语义版本。                       |
| 根资源的 `metadata.version`      | 整包发行版本，按 SemVer 表达。                   |
| `operations.<id>.version`        | 某个原生操作的接口版本。                         |
| 发行摘要与安装修订               | 标识实际交付和安装的内容，供历史绑定与审计使用。 |

清单目录可交给标准安装器。原生操作与 Cordis 装配可生成 Bundle 1.1；Skill 和 MCP 可在可表达的范围内生成 Agent Plugins 发行物。生成目标必须保留必要实现文件和来源。跨宿主转换按目标宿主的能力检查，不能仅通过更改格式名称承诺兼容。[发行与转换规则](keeco-manifest/v1alpha1/README.md#生成可安装的目标包)

清单语义版本、整包发行版本、操作版本和内容摘要分别承担不同职责。改变已有字段含义、引用解析或授权语义时，应提供新的 API 版本及迁移规则。升级后的依赖绑定记录对应的新修订，历史引用继续按原修订解释。

## 校验与可复现样例

校验从文档逐步进入发行物和运行时，每一步产生的结论不同：

1. **文档与关系**：检查字段、版本、资源名称、唯一根、归属树、包内引用及依赖声明。
2. **离线装配**：读取实现文件，解析 Skill、MCP 和图定义，应用 Cordis 补丁，核对操作入口；不执行包内代码。
3. **安装与绑定**：核对来源、发行内容及提供方安装，保存不可变修订和依赖绑定。
4. **实际运行**：按当前主体、安装、目标资源和权限派发调用，并验证结果和恢复行为。

在仓库根目录安装依赖并构建 `packages/imports` 后，可以检查上面的样例目录：

```sh
npx tsc -b packages/imports
node scripts/protocols/check-keeco-manifest.mjs /path/to/research-kit/keeco.yaml
node scripts/protocols/check-keeco-manifest.mjs --assemble /path/to/research-kit
```

第一条检查命令应识别根 `Plugin/research-kit` 和 3 个资源；装配结果应包含 `Skill/source-brief`、`Mcp/reference-search`。检查失败会给出字段、资源键或文件路径。

仓库还提供涵盖五类资源的[飞书组合样例](../integration/examples/feishu/keeco.yaml)和带 Cordis 实现的 [JSON 数据工具](../../examples/cordis/data-tools)：

```sh
node scripts/protocols/check-keeco-manifest.mjs --assemble docs/integration/examples/feishu
node scripts/protocols/check-keeco-manifest.mjs --assemble examples/cordis/data-tools
```

字段与清单关系的验证用例见[清单检查测试](../../scripts/protocols/check-keeco-manifest.test.mjs)，实现文件与装配的验证见[装配测试](../../tests/keeco-manifest-assembly.test.ts)。外部通信能力及其实际支持范围分别见 [MCP](../../packages/protocol-mcp/README.md)、[ACP](../../packages/protocol-acp/README.md)、[A2A](../../packages/protocol-a2a/README.md)。
