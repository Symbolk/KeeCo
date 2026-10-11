# Upstream presentation

The generated stylesheet is the original Infima 0.2.0-alpha.45 default CSS and Docusaurus classic 3.10.2 CodeBlock Container/Content/Layout CSS, scoped to `.resource-document`. Syntax colors come from prism-react-renderer's Dracula theme (the Docusaurus preview default). No site router, MDX evaluator or Docusaurus context is shipped to the application.

Run `node scripts/generate-resource-document-theme.mjs` from the repository root. The generator checks the installed upstream versions and fails on a version change so the visual diff can be reviewed before regeneration. `ResourceDocument.css` only contains application integration, responsive navigation and accessible controls.

The original MIT license is preserved in `LICENSE`. Sources: https://github.com/facebook/docusaurus and https://github.com/facebookincubator/infima. Runtime Markdown remains untrusted data processed by react-markdown; HTML and executable MDX are not enabled.
