# KeeCo contributor instructions

Use Node.js 24 and npm 11. Install with `npm ci` and run `npm run check` against an isolated test database before submitting changes. See [CONTRIBUTING.md](CONTRIBUTING.md).

- Use the current branch by default for local work, including new tasks and chats. When submitting changes to the upstream repository, follow the [pull request guidelines](CONTRIBUTING.md#branches-and-pull-requests). Updates to upstream `dev`, `release` and `master` go through pull requests.
- Preserve data ownership, identity, authorization and persistent references. Entities receive lowercase UUID v7 IDs from the backend or trusted host through `@keeco/ids`. UI code consumes these IDs. Append database migrations and preserve recovery paths.
- Use shared Session components and the existing Cordis, model gateway, resource authorization and audit paths. External integrations require explicit authorization. Setup and model debugging use real configured providers. Deterministic test adapters establish only the protocol or storage behavior under test.
- Use the personal-local desktop host and SQLite for personal data. Configure Web deployments and PostgreSQL separately. Acceptance runs require isolated storage, attachments and cookies. Pass test resources explicitly.
- Follow the [shared design tokens and page skeletons](docs/plans/2026-10-30-design-tokens-and-page-skeletons.md). Choose tab, filter and choice presentations for their task and content. Preserve real content, keyboard access, actionable failures and navigation context. Use the shared QRCode for downloadable and connectable resources.
- Keep credentials, deployment-specific files, local operator records and private artifacts outside version control. Report security issues through [SECURITY.md](SECURITY.md).
