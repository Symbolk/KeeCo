# Account identity

Verifies login requests, establishes or revokes sessions, and resolves the current account. Enterprise membership does not replace the personal account, and authentication does not replace resource authorization.

## Configuration

Use account settings for profile and password. Session duration, cookies and login defenses are deployment settings. Passwords and master keys are not conversation plugin fields.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
