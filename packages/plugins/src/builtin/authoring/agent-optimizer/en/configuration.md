# Optimization settings

The plugin has no independent installation parameters. Set the target, requirements, model, examples and evaluation scope through the task flow. Candidate counts, call budgets and time limits belong to optimization settings. Resource authorization and task budgets remain enforced. A saved draft is not approval to publish or adopt it. Changes require revalidation.

## Scope and effective configuration

Conversation configuration affects subsequent tasks in that conversation. Shared installation configuration affects subsequent executions using the installation. Platform startup configuration follows the deployment workflow. Per-call input is not permanent configuration. Running tasks retain their execution bindings; disablement, revocation and operation permissions are still checked. Check the actual effective, pending or restart-required result after saving.

## Validation

Public conversation fields appear only when the plugin declares them. The backend validates and assembles the saved configuration. Keep invalid input as a draft and correct the reported problem; undeclared fields cannot bypass validation. Use dedicated secret forms, never descriptions, messages or combination JSON.

[Back to overview](README.md)
