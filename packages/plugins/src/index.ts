/**
 * Package-root compatibility entry for existing hosts.
 *
 * New code depends on an explicit subpath instead:
 * - `@keeco/plugins/composition` — composition, publication and Profile assembly
 * - `@keeco/plugins/builtin` — builtin module catalogue and lazy resolution
 * - `@keeco/plugins/builtin/<module>` — one builtin module
 *
 * The root re-exports composition only. Composition may reference the builtin
 * modules it assembles (that is its job); business code still reaches a module
 * through its own subpath, and `@keeco/plugins/builtin` keeps the catalogue's
 * module loaders lazy.
 */
export * from './composition/index.js';
