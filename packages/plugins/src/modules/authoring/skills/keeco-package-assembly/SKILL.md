---
name: keeco-package-assembly
description: 为 KeeCo 组合插件生成完整的多文档清单并检查成员引用。
---

# KeeCo 包组装

- 根 Plugin 声明发行版本，每个包内 Plugin、Skill、Agent、Workflow 各用一个 YAML 文档。spec.contains 声明唯一归属，spec.uses 声明实际引用，不为了看起来完整添加多余成员。
- contains/uses 按 plugins、skills、agents、workflows 分组引用名称；每个成员名称和 kind 都有对应文档，spec.path 指向真实文件，不能形成循环或多重归属。
- dependencies 是别名到 {package,version} 的对象映射；无外部依赖则省略。permissions 与 operations 同样是对象映射。依赖的实际安装身份和授权只能来自宿主提供的资源。
- 包内智能体和工作流仍遵守各自定义语法及真实模型引用。只有声明 uses 不等于已在执行图接通调用，实际调用也必须有有效绑定。
- 原生入口沿用 Cordis 注册接口。宿主负责生成 keeco.v1alpha1.generated.patch.json 等组装文件，不手写这些派生文件。
- 局部改进保留其他成员和共享文件。审阅内容包括源文件、宿主组装的发行包、依赖和权限；生成不能替代安装授权。
