---
name: knowledge-subscription-speech
description: 视频配音配置：查看当前配音、可选模型与已记住音色，修改配音方式、语音模型和音色。
---

# 视频配音

用户在弹窗里选择「放行」，或回复“可以放行”“放行这个域名”时，不要调用本技能的任何工具。那是 `knowledge.config.get` 然后 `knowledge.config.save` 的事，和配音无关。

只有本会话工具列表里同时有 `knowledge.speech.get` 时，才处理视频配音。本轮还没有查过时才调用 `knowledge.speech.get`。没有该工具时，说明本机当前无法生成视频、视频配音不可用：可能是尚未安装 FFmpeg，也可能是已配置的 ffmpeg 或 ffprobe 文件被删除、移动或路径被清空。用户想生成视频时，直接调用 `knowledge.video`，它会返回一段已经分段的安装与配置引导。把这段 `message` **逐字、完整**地放进回复，并保留其中的空行和标题上的加粗标记（`**`）：每一段单独成段，不要并成一整段，不要去掉加粗，不要概括、改写或缩短。用户要按段阅读，并成一大段或换成“可能没装 FFmpeg，请检查配置”就等于删掉了引导。用户按引导安装并填写 ffmpeg 与 ffprobe 的绝对路径后保存即生效。不要替用户填写路径，也不要在引导之外凭空断言用户“没有配置”。

修改配音时用 `session.question`，一次只问一件事，禁止让用户在一句话里同时填写 provider、modelId 和 voice。配音方式和语音模型必须带 options，只有音色不带 options：

- 「请选择要修改的配音配置项」在同一轮修改里只能问一次。用户已经选出「配音方式」「语音模型」或「音色」后，禁止再次查看配音，也禁止再问这个问题，直接做下一项。
- 还没有任何选择时，options 用「配音方式」「语音模型」「音色」。
- 配音方式的 options 用「语音合成模型」；仅当 macSupported 为 true 时再加「Mac 原生语音」。选中后分别对应 gateway-tts、macos-speech。
- 语音模型的 options 只放 get 返回的 models 里靠前的 name，最多 5 个，不要把 modelId 交给用户填写。不超过 5 个时全部放入 options。超过 5 个时只放前 5 个，问题写明「其余模型请直接输入名称」，不要再加「其他」选项。用户输入的名称必须能对上 models 里的 name，再找回 modelId；对不上就说明没有这个模型，不要保存。
- 只有音色不传 options，问题只问这个模型的音色名称。

voices 按模型记住音色。要切换的模型已有音色时，用那条音色调用 `knowledge.speech.save`，不要再问。没有音色时，先用不带 options 的 `session.question` 询问；用户给出音色后才保存。用户跳过或没给音色时不要保存，也不要沿用其他模型的音色。voice 未知时传空字符串。
