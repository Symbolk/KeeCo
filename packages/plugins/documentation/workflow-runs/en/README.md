# Workflow runtime

Validates workflow graphs and inputs, executes available nodes, persists progress and waits for approvals or external input. Inspect node results and the final run status separately; one successful node is not a successful workflow. Recovery retains bindings and checks revocation.

## Configuration

Edit graphs, node parameters and inputs in the workflow editor and run form. Platform execution configuration owns concurrency. No conversation loading form.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
