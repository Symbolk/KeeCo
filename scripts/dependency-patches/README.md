# Reviewed npm archives

Run `python3 scripts/dependency-patches/rebuild.py` from a checkout with Git to rebuild the archives in `vendor/`. The script verifies each upstream npm tarball against its SHA-512 integrity before changing it and retains its license. The lockfile pins the resulting archive integrity.

- Zod 3.25.76 supplies the legacy API used by A2UI, the session chart contract and FlowGram. Only the v3 entry points are packaged. The ESM and CommonJS patch rejects oversized constrained arrays, fixed tuples and sets before visiting their children. Large unbounded arrays stop after the first invalid element or async batch, limiting diagnostics while preserving transformed values for valid input. Modern consumers use the registry release of Zod 4. [Upstream advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)
- The distributed JavaScript of `@svgr/plugin-svgo@8.1.0` does not import deepmerge. Its local manifest omits that unused dependency. The SVG optimizer and its license come from the upstream tarball. [Deepmerge advisory](https://github.com/advisories/GHSA-gcqx-w48m-w2h4)

The regression cases in `tests/dependency-security.test.ts` load both Zod module formats from each consumer and exercise the SVG and math renderers. Review the upstream code and these cases when updating either archive.

To update a registry package in the lockfile, for example Zod, run `python3 scripts/dependency-patches/update-lock.py zod` with Node 24 and npm 11 on your path. npm 11 can resolve a relative tarball override against its consumer during `npm update` and fail with `ENOENT`. The helper gives npm absolute paths in a temporary workspace, verifies the archive checksums, and writes repository-relative paths back to the lockfile. Review the lockfile diff and run `npm ci` after the update.
