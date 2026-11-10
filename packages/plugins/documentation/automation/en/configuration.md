# Scheduled tasks: configuration

Set time, time zone, recurrence, content and enabled state in the task form. Edits affect scheduling separately from a running task's binding. Revocation, unavailable resources and budgets may still block execution.

## Scope and effective configuration

Conversation configuration affects subsequent tasks in that conversation. Shared installation configuration affects subsequent executions using the installation. Platform startup configuration follows the deployment workflow. Per-call input is not permanent configuration. Running tasks retain their execution bindings; disablement, revocation and operation permissions are still checked. Check the actual effective, pending or restart-required result after saving.

## Validation

Public conversation fields appear only when the plugin declares them. The backend validates and assembles the saved configuration. Keep invalid input as a draft and correct the reported problem; undeclared fields cannot bypass validation. Use dedicated secret forms, never descriptions, messages or combination JSON.

[Back to overview](README.md)
