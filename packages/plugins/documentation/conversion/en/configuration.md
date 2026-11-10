# Skill conversion: configuration

Platform composition config: sweepIntervalMs 2000 (100–60000 ms); leaseTtlMs 30000 (1000–600000 ms); sweepBatch 8 (1–64); observationTimeoutMs 1800000 (60000–86400000 ms). Administrators save online configuration and restart. No conversation editor.

## Scope and effective configuration

Conversation configuration affects subsequent tasks in that conversation. Shared installation configuration affects subsequent executions using the installation. Platform startup configuration follows the deployment workflow. Per-call input is not permanent configuration. Running tasks retain their execution bindings; disablement, revocation and operation permissions are still checked. Check the actual effective, pending or restart-required result after saving.

## Validation

Public conversation fields appear only when the plugin declares them. The backend validates and assembles the saved configuration. Keep invalid input as a draft and correct the reported problem; undeclared fields cannot bypass validation. Use dedicated secret forms, never descriptions, messages or combination JSON.

[Back to overview](README.md)
