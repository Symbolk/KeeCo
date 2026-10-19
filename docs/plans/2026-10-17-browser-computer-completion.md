# Browser Use / Computer Use completion

The user authorized completion in this session on 2026-10-17. Work stays in the current `test` checkout and preserves concurrent changes. This checklist is implementation work, not evidence of completion.

- [x] Unify enterprise endpoint and remote-device authorization across agent, human, view, file and diagnostics boundaries; verify revocation without harming personal resources.
- [x] Preserve remote action identity through transport, reconcile node evidence into business operations, and refuse uncertain replay/reassignment after control-plane or node crashes.
- [x] Encrypt node credential files with the existing authenticated secret store; migrate legacy files atomically without changing node identity or losing keys.
- [x] Bridge remote attachment transfer with authoritative ownership and bounded authenticated transport.
- [x] Finish Computer Use configuration, observation/control presentation and real desktop acceptance; report actual OS permission/signing/platform requirements separately.
- [x] Run isolated main-checkout browser, enterprise-revocation, remote-restart and desktop acceptance; update supported capabilities, known limitations and benchmark evidence.

Verification uses disposable TEST schemas, attachment roots and cookies. No fixtures are written to the daily database. Node or OS access alone never proves the desktop action succeeded. Unknown effects must remain unknown until authoritative evidence resolves them, never be reported as no effect or replayed automatically.

用户追加并确认的标签页两个入口已实现；2026-10-17 UI 反馈后的精简界面及逐项证据见 [收尾与标签页验收](../reviews/2026-10-17-interaction-completion-and-tabs.md)。勾选表示本轮列明平台／provider 范围内完成，不表示所有操作系统与未来远程桌面能力均已支持。
