# Code execution environment

Creates isolated work directories for authorized debugging and execution, returns exit codes, output and artifacts, and cleans up by lifecycle. Unavailable environments reject execution. A lost workspace cannot be replaced with an empty directory and called recovered.

## Configuration

Platform sandbox configuration owns endpoints, credentials, images, concurrency and timeouts. Tasks supply commands and files. Ordinary conversations cannot change host Docker privileges or assume unrestricted network access.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
