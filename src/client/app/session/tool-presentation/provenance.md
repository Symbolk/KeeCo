# Third-party attribution

Source: https://github.com/zai-org/ZCode/tree/29628c9acdb81b703bbd4080c207a0e7ce5e276e/packages/ui/src/ToolCallBlocks

License: Apache-2.0; the full license is retained in LICENSE.

Remaining modified derivatives: ToolResult.tsx and tool.css. ToolSummaryRow.tsx was removed when Chat switched to the DSH DisclosureRow source port. KeeCo adapts the presentation to React local state, scoped styles, localized action labels, authorized file previews and immutable execution receipts. These files are modified derivatives, not unmodified upstream distributions.

2026-10-19: renamed the presentation directory and CSS prefix; retained license and source attribution.

The Session tool header, input/output card, field grid, reasoning row and image tile use the MIT-licensed DeepSeek Harness sources at [477b4f4](https://github.com/deepseek-ai/deepseek-harness/tree/477b4f420553e8a52c2fbccc464d7561b239c443/packages/client). The source components are ui-tool ToolRow and ToolDetails, ui-chat ReasoningRow and ChatGroupSeat, and ui-attachment MessageImage. KeeCo binds its localized receipt fields, disclosure state, theme tokens and authorized attachments. The [DSH license](../../../components/advanced/conversation/dsh/LICENSE) accompanies the shared views.
