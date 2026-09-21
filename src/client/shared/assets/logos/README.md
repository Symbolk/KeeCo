# Brand Logo Assets

Logo assets are grouped by usage:

- `communications/`: enterprise auth and communication platforms.
- `coding-agents/`: Coding Agent tools and terminal/IDE coding assistants.
- `llm/`: model providers, model vendors, inference routers, and common cloud AI suppliers.

Do not import these files directly from feature pages. Add or update entries in
`../../brandLogos.tsx`, including aliases and `sourceUrl`, then consume them through
`resolveCommunicationLogo`, `resolveCodingAgentLogo`, `resolveModelProviderLogo`, or
`BrandLogoAvatar`.

Primary sources used in this snapshot:

- Lobe Icons static SVG package: `@lobehub/icons-static-svg@1.91.0`
- Iconify API collections: TDesign, Ant Design, Logos
- Feishu app SVG from the Flathub `cn.feishu.Feishu` package

All trademarks belong to their respective owners. These assets are for product UI
identification only.
