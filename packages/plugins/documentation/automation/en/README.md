# Scheduled tasks

Checks due schedules and execution conditions, creates runs, records results and advances schedules from durable state. Inspect the next due time, execution history and failure or disabled state. Enabled schedules do not guarantee provider success.

## Configuration

Set time, time zone, recurrence, content and enabled state in the task form. Edits affect scheduling separately from a running task's binding. Revocation, unavailable resources and budgets may still block execution.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
