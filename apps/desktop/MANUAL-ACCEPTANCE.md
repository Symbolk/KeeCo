# Desktop manual acceptance checklist

Run against a disposable installation, independent SQLite data root, attachments,
cookies, browser profile and keychain service. Do not use daily personal or shared
business data. Store actual commands, environment details, screenshots and outcomes
under `.local/`; this checklist does not claim any platform has passed.

| Area                      | Required observation                                                                                                   |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Installation              | Verify installer signature, checksum, launch, shutdown and restart from the installed binary.                          |
| Runtime closure           | Start without a development backend or workspace symlink; confirm required runtime assets are present.                 |
| Identity and data         | Preserve local owner IDs and data across restart; remote connection changes do not reassign ownership.                 |
| Key recovery              | Missing keys produce an explicit recoverable state; do not fabricate decryption or regenerate keys over existing data. |
| Backup                    | Display the actual restore point; same-disk copies do not count as independent backup.                                 |
| Resource sources          | Identify local and remote resources and enforce the corresponding authorization.                                       |
| Operation outcomes        | Distinguish save, synchronization and execution; HTTP success does not imply task completion.                          |
| Connection failure        | Expired credentials affect only their connection; never forward global cookies to another origin.                      |
| Capability readiness      | Distinguish unsupported host, unavailable plugin and missing permission.                                               |
| Identity federation       | Test unique verified email matches, conflicts and missing email without silently creating duplicate accounts.          |
| Protected plugins         | Reject unauthorized unload of identity and storage infrastructure.                                                     |
| Capacity and cancellation | Bound disk/queue/relay failures, retain user edits, and verify cancellation receipts.                                  |
| Offline continuation      | Preserve the Session authority and surface pending delivery without duplicate execution.                               |
| Updates                   | Verify signature, version binding, failure recovery, data retention and explicit restart.                              |
| OS integration            | Exercise actual permissions, files, calendar, microphone, keyboard and window recovery on each claimed platform.       |

Use the generic build and installer instructions in [README.md](README.md).
Model behavior requires actual authorized model calls through the normal gateway;
logic-only deterministic tests cannot replace that evidence. Record untested and
blocked items explicitly. Remove disposable data and only the test keychain items.
