# Historical behavior contracts

These tests retain assertions about retired Collaboration records and plan
semantics. They do not demonstrate the current Session product behavior.
They remain in the default test collection; moving them here does not skip them.

| Historical contract                    | Current production contract                       | Remaining boundary                                                                                                                                 |
| -------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `collaboration-implicit-id.test.ts`    | `../session-alias-idempotency.test.ts`            | Historical initial events remain legacy evidence; Session uses its own alias and membership authority.                                             |
| `collaboration-parameter-plan.test.ts` | `../execution-binding/parameter-profiles.test.ts` | The current test covers admission and dispatch using a published model; it does not claim the retired draft/confirm protocol is a current feature. |

Deterministic model adapters test bindings, parameters and authorization only.
They are not evidence of real model behavior or live provider acceptance.
