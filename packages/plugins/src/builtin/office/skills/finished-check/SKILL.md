---
name: finished-check
description: 渲染全部页面，检查溢出、空页、样式偏离和数字不一致，并逐项修正。
metadata:
  version: 1.0.3
---

# 成品检查

三种 Office 格式在交付前都走这一轮。未渲染、未核对不得报告完成。

## 流程

1. `render` 或 `inspect` 全部页面、节或工作表，不抽查一页代替全部。
2. 按 `references/checks.md` 列出问题。每一项对应一处修正。
3. 修正后再次检查被改动的部分。仍失败就继续改，不把失败写成完成。
4. 交付只说明查过的范围和仍然存在的限制。没有问题时直接给文件，不另写一份检查报告，除非用户要求。

确定性检查只证明结构、溢出、空页、样式和公式重算。内容是否说得准确另行查看，不能用结构通过代替。

检查既有工作簿时，先 inspect 获取实际 sheetId 和公式。公式修改命令是 `setCellFormula`（sheetId、cell、formula），不是 setFormula；保留数字输入和样式。先检查后修正，再次 inspect 查看计算值；render 对 Word/Excel 返回结构检查时，准确说明范围，不声称验证过分页或像素预览。最后 export 当前保存的同一个文档。
