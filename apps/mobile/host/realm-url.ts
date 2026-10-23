/**
 * WHATWG URL standard for the trusted realm (phase 5d enterprise lane,
 * 2026-10-23).
 *
 * The enterprise owners the lane reuses — `authorizationOrigin`'s origin
 * validation (local-account-connection) and LocalConnectedModels' canonical
 * `href` comparisons plus its websocket upgrade — consume REAL WHATWG
 * semantics: canonical href equality is what decides a credential base-URL
 * mismatch, so a hand-rolled parser could drift into a wrong security
 * verdict. whatwg-url@16 is disqualified for the bare realm outright: its
 * module load dereferences `SharedArrayBuffer.prototype` (lib/utils.js:125,
 * and again in webidl-conversions), which QuickJS does not provide. core-js's
 * spec implementation is pure ECMAScript and installs `URL`/`URLSearchParams`
 * on the realm global as a module side effect — so this installer evaluates
 * the module LAZILY, at the realm-standard install point (initialize), never
 * at bundle load: a realm whose host omits the standard facilities is still
 * born without the web platform. Platform parity is proven in
 * tests/trusted-engine-vm.test.ts over exactly the consumed surface.
 */
/// <reference path="./core-js-modules.d.ts" />
export async function installRealmUrlStandard(): Promise<void> {
  await import('core-js/modules/web.url.js');
}
