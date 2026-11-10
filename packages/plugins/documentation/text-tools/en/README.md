# Text normalization

Normalizes Unicode and whitespace, trims text and applies casing through text.normalize without external network access. Input text is limited to 100000 characters. NFKC can alter compatibility characters and is unsuitable for byte-preserved evidence or signed data.

## Configuration

Installation form: form is NFC or NFKC (default NFKC); casing is preserve, lower or upper (default preserve). Calls provide only text, not per-call overrides. YAML uses these fields under the entry config.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
