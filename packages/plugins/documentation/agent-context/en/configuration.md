# Agent context: configuration

Platform runtime.context: strategy defaults to full; maxCharacters 65536 (256–2000000); summaryCharacters 4096 (64–32768), below maxCharacters; optional maxInputTokens 256–2000000; reservedOutputTokens defaults to 0 and must be below maxInputTokens when set; contributorTimeoutMs 10000 (1–60000 ms). Administrators save online configuration and restart the affected service. No conversation editor.

## Scope and effective configuration

Conversation configuration affects subsequent tasks in that conversation. Shared installation configuration affects subsequent executions using the installation. Platform startup configuration follows the deployment workflow. Per-call input is not permanent configuration. Running tasks retain their execution bindings; disablement, revocation and operation permissions are still checked. Check the actual effective, pending or restart-required result after saving.

## Validation

Public conversation fields appear only when the plugin declares them. The backend validates and assembles the saved configuration. Keep invalid input as a draft and correct the reported problem; undeclared fields cannot bypass validation. Use dedicated secret forms, never descriptions, messages or combination JSON.

[Back to overview](README.md)
