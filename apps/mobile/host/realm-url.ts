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
 * on the realm global before shared JSON Schema modules evaluate. URL parsing
 * is a pure standard operation; fetch, sockets and timers still require native
 * facilities at initialize. Loading schemas must not require network authority.
 * Platform parity is verified in tests/trusted-engine-vm.test.ts.
 */
import 'core-js/modules/web.url.js';
import 'core-js/modules/web.url.can-parse.js';
import 'core-js/modules/web.url.parse.js';
