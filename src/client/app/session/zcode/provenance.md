# ZCode tool presentation adapter

Source: https://github.com/zai-org/ZCode/tree/29628c9acdb81b703bbd4080c207a0e7ce5e276e/packages/ui/src/ToolCallBlocks
License: Apache-2.0 (LICENSE included).

ToolSummaryRow.tsx adapts ToolSummaryRow's inline icon/kind/primary/status and hover disclosure, using local state and scoped CSS in place of ZCode's Radix/Tailwind/i18n dependencies. ToolResult.tsx follows renderers/mcp.tsx: compact non-JSON text of at most 160 characters, otherwise a bounded result code surface with wrap/copy controls. tool.css translates these utility layouts to scoped styles.

../RunTree.tsx maps KeeCo's immutable call/approval facts to this result-first presentation. Input parameters are secondary call details, except pending approvals where inputs remain visible. Error+partial-output facts remain available. A native KeeCo plugin is labelled as a tool rather than falsely classified as MCP. The ZCode runtime, network configuration, and all specialized renderers are not imported.

On 2026-10-02 the user requested a combined presentation using their Codex screenshots. ProcessDisclosure and timelinePresentation now separate a settled process from its final reply. ToolSummaryRow uses action-specific icons and human-readable Chinese labels without the generic kind prefix. Original technical identifiers remain in durable records; storage IDs and checksums are not display labels or ordinary call details. These are KeeCo customizations, not a claim that the whole presentation is unmodified ZCode. Elapsed time uses recorded call and run-settlement timestamps and includes approval waits.

Codex is now the primary reference: its public `CommandAction` protocol and `exec_cell/render.rs` at https://github.com/openai/codex/tree/c248f6d48b97eb4a2aa56147a0b11b7d763278b9 inform the separation of structured action/target facts from localized rendering. KeeCo derives `SessionActivity` on the authorized item-read path, captures skill names/descriptions on adoption, and preserves exact call/attempt identities for incremental updates. This is an independent implementation; it does not port Codex's Rust shell parser or claim access to the desktop UI source. ZCode remains the secondary reference for the result surface and copy/wrap interaction. DeepSeek Harness and OpenClaw were reviewed as supplementary references, not copied into this component.

On 2026-10-03 the tool/skill boundary was checked against the local official Codex checkout at `859dbe27616c593238bad63be63e13a2d80579d9`:

- `codex-rs/core-skills/src/injection.rs` reads a mentioned skill's file, includes successful reads in `SkillInjections.items`, and reports failed reads as warnings. `core/src/session/turn.rs` converts those contents into `SkillInstructions` context. This is context loading, not a tool invocation or proof that a skill's entire procedure completed.
- `codex-rs/tui/src/history_cell/mcp.rs` tracks an actual call's invocation, completion, returned content and errors. The content renders beneath the call; it is not a fabricated final assistant answer.

KeeCo now excludes `graph.sealed` and plugin execution-binding receipts from visible tool history and activity counts. Confirmed skill-context receipts render as context metadata, without tool execution controls/results, and do not count as tool calls. Actual `skill.read` calls remain actual tool calls. The generic visible “结果” heading was removed; original outputs and copy/wrap controls remain. These React adaptations are KeeCo code based on the public core/TUI semantics, not copied desktop UI source. No event, receipt, timestamp, original message or tool output is rewritten by this presentation change.
