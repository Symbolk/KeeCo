# Messaging Channel Ingress v1

Messaging Channel Ingress v1 defines how Feishu and future WeCom/DingTalk
adapters admit an external user message into the existing Collaboration Runtime.
It is an incremental delivery contract: v1 closes authenticated Feishu p2p text
ingress; group conversations, rich media, and outbound delivery remain separate
increments.

## Goal contract

- A verified Feishu p2p text event from an already-bound active user creates one
  durable Collaboration Run.
- Retrying the same Feishu `event_id` returns the existing admission and never
  starts a duplicate Run.
- Different messages in the same external p2p chat reuse the same Collaboration.
- The Feishu sender resolves through Identity's governed `tenant_key` and
  `open_id` bindings. Message ingress never performs JIT user provisioning.
- Invalid token, app identity, signature, or ciphertext fails before Identity or
  Collaboration mutation.

## Ownership

```text
Feishu callback
  -> Feishu adapter (signature, decryption, protocol normalization)
  -> Messaging inbound service (provider-neutral event identity)
  -> Identity ChannelAccess (tenant + bound active user)
  -> Collaboration Runtime (durable admission + command idempotency)
  -> existing orchestration ingress/projection workers
```

- Identity continues to own OAuth login, `tenant_key` admission, external user
  binding, and encrypted host-scoped Feishu configuration.
- Messaging owns callback protocol handling and provider-neutral inbound routing.
- Orchestration owns Collaboration/Run state, command idempotency, execution,
  and event projection.
- Observability notification channels are one-way alert delivery and are not
  reused as conversational channel bindings.

## Feishu security and configuration

The host-scoped platform OAuth settings accept two optional write-only values:

- `eventVerificationToken`
- `eventEncryptKey`

Both are encrypted through the platform Secrets boundary before persistence.
Reads expose only configured flags and masked previews. Omitting a value preserves
the stored secret; sending an empty value clears it.

When an Encrypt Key is configured, the adapter requires `X-Lark-Signature`,
calculates the signature over the original body, and decrypts the callback before
parsing it. The Verification Token and v2 `header.app_id` are then checked for
both encrypted and plaintext callbacks. URL verification challenges pass through
the same credential validation.

Inbound messaging has an independent `messagingEnabled` switch. It shares the
Host/provider App ID with OAuth but does not depend on the OAuth login switch.
For backward compatibility, an older configuration with a stored Verification
Token and no explicit messaging switch remains enabled. The settings response
also exposes `messagingReady`, which requires the switch, App ID, and
Verification Token; it does not claim that Feishu has delivered a live event.

## Identity and Collaboration mapping

The provider adapter emits a normalized message with:

- `provider`
- `accountId` (Feishu App ID)
- `providerTenantId` (Feishu Tenant Key)
- `providerEventId` (Feishu `event_id`)
- `providerConversation` (Feishu `chat_id`)
- `providerUserId` (Feishu `open_id`)
- text

Identity resolves `(provider, providerTenantId, providerUserId)` to the active
platform `(tenantId, userId)`. Unknown, cross-tenant, suspended, or unbound users
are acknowledged as ignored; they are not auto-created from an unauthenticated
message surface.

Messaging derives:

- a command ID from `(provider, accountId, providerEventId)`;
- a Collaboration ID from `(provider, accountId, providerTenantId,
providerConversation, tenantId, userId)`.

Both are SHA-256-derived bounded identifiers. The command is admitted with
`triggerKind=event`; the Collaboration command table is the durable deduplication
record. This avoids a second inbox whose transaction could diverge from Run
admission.

## v1 support matrix

| Capability                         | Feishu v1 |                          Future adapters |
| ---------------------------------- | --------: | ---------------------------------------: |
| Verified URL challenge             |       Yes |          Provider adapter responsibility |
| Signed/encrypted callback          |       Yes |          Provider adapter responsibility |
| Bound-user p2p text ingress        |       Yes |         Same normalized inbound contract |
| Duplicate event admission          |       Yes |      Same stable provider event identity |
| Group conversations                |   Ignored | Requires explicit group ownership policy |
| Rich media                         |   Ignored |     Requires attachment/DataRef contract |
| Outbound Agent reply               |   Not yet | Durable outbox + provider sender adapter |
| Multiple app bindings per provider |   Not yet |   Account-scoped binding/identity tables |

## Evidence contract

| Goal signal or risk            | Cheapest credible evidence                       | Pass condition                                               | Persistence |
| ------------------------------ | ------------------------------------------------ | ------------------------------------------------------------ | ----------- |
| Protocol authentication        | Feishu adapter unit tests                        | wrong token/signature fail; encrypted event decrypts         | regression  |
| Stable multi-delivery identity | Messaging service unit tests                     | duplicate event keeps command; same chat keeps Collaboration | regression  |
| User admission isolation       | Identity service unit tests                      | only active binding in matched tenant resolves               | regression  |
| Existing login authentication  | focused Identity, Messaging, API bootstrap tests | all pass                                                     | regression  |
