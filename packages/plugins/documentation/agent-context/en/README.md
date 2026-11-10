# Agent context

Assembles current input, history, attachments and authorized references before a model call. Contributors and policies determine the actual working set. Context material grants no additional permissions; historical character settings do not imply unconditional truncation.

## Configuration

Platform runtime.context: strategy defaults to full; maxCharacters 65536 (256–2000000); summaryCharacters 4096 (64–32768), below maxCharacters; optional maxInputTokens 256–2000000; reservedOutputTokens defaults to 0 and must be below maxInputTokens when set; contributorTimeoutMs 10000 (1–60000 ms). Administrators save online configuration and restart the affected service. No conversation editor.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
