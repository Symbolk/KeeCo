/**
 * Ambient declaration for the core-js internals module realm-url.ts imports.
 * The module installs `URL`/`URLSearchParams` on the realm global as its SIDE
 * EFFECT and exports no pure constructor, so the import is deliberately
 * side-effect-only — hence an untyped shorthand rather than a fabricated
 * shape.
 */
declare module 'core-js/modules/web.url.js';
declare module 'core-js/modules/web.url.can-parse.js';
declare module 'core-js/modules/web.url.parse.js';
