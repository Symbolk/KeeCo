/**
 * COMPATIBILITY RE-EXPORT ONLY (phase 5a verification round, 2026-10-23).
 *
 * The platform-neutral native bridge contract — protocol constants, envelope
 * validators, failure taxonomy, carrier reader and the browser-safe client
 * adapter — now lives ONCE in `@keeco/contracts`
 * (`@keeco/contracts/mobile-native-bridge`) so the shared web client
 * (`src/client/shared/api/mobileNativeTransport.ts`) and this workspace use
 * the SAME validator and client, not two parallel implementations. This file
 * keeps the historical `./native-bridge.js` import path working for the
 * mobile barrel, the host seam (`host/native-bridge-host.ts`) and existing
 * tests; it deliberately contains no logic of its own. There is no second
 * protocol definition anywhere — a change here is a change in the shared
 * contract module or it is nothing.
 */

export * from '@keeco/contracts/mobile-native-bridge';
