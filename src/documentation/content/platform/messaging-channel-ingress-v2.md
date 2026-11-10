# Messaging Channel Ingress v2

Messaging Channel Ingress v2 closes the channel loop on top of
[v1](messaging-channel-ingress-v1.md): a verified inbound event is not only
admitted — it is executed by the agent runtime and the reply is durably
delivered back to the originating chat. It also defines the pluggable channel
boundary that future channel plugins take over without touching the HTTP
surface or the inbound service.

## Goal contract

- One verified inbound event from a bound active user creates one durable
  Collaboration Run, exactly one processing acknowledgment (optional), and at
  most one final reply. The outbox delivery key guarantees the reply can never
  duplicate, even across event redelivery, execution replay, or restart.
- The admitted run is executed without a browser connection. Duplicate
  admission (provider redelivery) re-launches only runs still in the
  `received` state — redelivery is the crash/overload recovery path.
- Group conversations follow the "human is the authority" ownership policy: a
  bound sender explicitly @-mentioning the bot admits the run; there is no
  group whitelist. Replies go back to the same chat.
- Reply text is sealed with the platform secrets boundary (AAD-bound to the
  outbox row) and never persists in plaintext.
- Cancelled or interrupted runs stay silent; runs suspended on user input get
  one bounded deferral notice pointing to the workbench.

## Closed-loop flow

```text
Feishu callback
  -> Channel registry dispatch (/integrations/{provider}/events, dedicated
     /integrations/feishu/events kept)
  -> Provider adapter (signature, decryption, group @bot strip, normalize)
  -> Messaging inbound service (admission identity + idempotency)
  -> Collaboration Runtime (durable admission, triggerKind=event)
  -> [Created] status notice enqueued (optional, MESSAGING_STATUS_NOTICE_ENABLED)
  -> Channel run driver (received-state check, execution coordinator slot,
     CollaborationRunExecutor.Execute, terminal outcome + answer projection)
  -> Outbox completion (final_reply | failure_notice | deferral, sealed)
  -> Outbound dispatcher (due-claim, lease, bounded retry, dead-letter)
  -> Feishu sender adapter (tenant_access_token, im/v1/messages -> chat_id)
```

## Event sources

The same admission policy serves two Feishu ingress transports:

- **Webhook** (`/integrations/feishu/events`, generic route): public callback
  URL, verification token, optional encrypt key; required for store apps.
- **Long connection** (`MESSAGING_FEISHU_STREAM_ENABLED`, default on): the
  official SDK keeps one WebSocket client per enabled app — no public URL,
  token, or encrypt key; the SDK authenticates with the app credentials and
  redelivers on handler errors (15s/5m/1h/6h, four attempts). The stream
  manager reconciles clients against the enabled configuration every
  `MESSAGING_FEISHU_STREAM_REFRESH` and only custom apps are supported.

The two transports may run in parallel: Feishu delivers each event through
the configured subscription mode, and any accidental overlap collapses onto
the same stable command identity. Stream admission errors are classified —
transient infrastructure faults request redelivery, permanent channel states
(identity unbound, malformed events) are acknowledged to stop the loop.

## Ownership

- Identity owns app-scoped credentials: event verification (v1) and the
  outbound app secret (`FeishuMessagingCredentialsByApp`), both gated on
  `messagingEnabled`. Outbound lookup is by app identity so delivery stays
  correct across login hosts; ambiguous app bindings stay unresolved.
- Messaging owns the provider-neutral loop: channel registry, inbound
  admission, run launch port, outbox state machine, dispatcher.
- Orchestration owns run execution. `CollaborationChannelDriver` is the
  server-side twin of the WebSocket `run.start` trigger: it never discovers
  work, launches only runs still in `received`, and reports one outcome per
  driven run.

## Outbox contract

`channel_outbound_messages` (migration 0252) is provider-neutral:

- Delivery key = SHA-256 over `(provider, accountId, providerConversation,
runId, kind)` — one durable message per run and kind (`status_notice`,
  `final_reply`, `failure_notice`).
- State machine `pending -> delivering -> sent`, with `dead` after
  `max_attempts`. Claims use `FOR UPDATE SKIP LOCKED` plus a stale-lease
  reclaim on `updated_at`, so concurrent dispatchers and restarts are safe.
- Backoff is exponential from `MESSAGING_OUTBOUND_BACKOFF`; failure codes are
  a bounded `[a-z0-9_.-]` taxonomy (adapter errors sanitize to
  `delivery_failed`), never provider or model free text.
- The dispatcher is the only polling worker in the messaging boundary; run
  execution remains command-driven.

## Crash and recovery semantics

- Webhook admits durably before launching; a crash between admission and
  launch leaves the run `received` (same as the browser path) and Feishu
  redelivery re-launches it.
- Outbox rows survive crashes; in-flight `delivering` rows are reclaimed after
  the lease. A missing sender for a provider is a retryable failure that
  eventually dead-letters with `sender_unavailable`.
- Runs suspended on user input (`waiting_input` / `waiting_approval`) produce
  one deferral notice; continuing them on the channel is a future increment.

## v2 support matrix

| Capability                                          |          Feishu v2 | Future adapters                        |
| --------------------------------------------------- | -----------------: | -------------------------------------- |
| Verified p2p text ingress + execution + final reply |                Yes | Register adapter in channel registry   |
| Processing acknowledgment (status notice)           | Yes (configurable) | Same outbox contract                   |
| Group @bot text (human-is-authority policy)         |                Yes | Provider adapter resolves bot identity |
| Duplicate event / reply protection                  |                Yes | Same stable identities + delivery key  |
| Rich media outbound                                 |          Text only | Outbox kinds extend per contract       |
| Interactive rounds (questions/approvals) on channel |    Deferral notice | Requires channel interaction contract  |
| Multiple app bindings per provider                  |            Not yet | Account-scoped binding tables          |

## Evidence contract

| Goal signal or risk                        | Cheapest credible evidence   | Pass condition                                                            | Persistence |
| ------------------------------------------ | ---------------------------- | ------------------------------------------------------------------------- | ----------- |
| Reply never duplicates                     | Outbox service unit tests    | same run+kind enqueues once; delivery key stable                          | regression  |
| Redelivery recovers, never double-executes | Driver unit tests            | non-`received` runs no-op; `received` dispatches once                     | regression  |
| Group policy enforced                      | Feishu decoder unit tests    | only bot mention admits; text stripped; unresolvable bot identity ignores | regression  |
| Outbound credential gate                   | Identity service tests       | disabled/ambiguous/secretless apps reject resolution                      | regression  |
| Provider protocol conformance              | Feishu sender httptest suite | token cache, stale refresh, rejection codes bounded                       | regression  |
| Channel pluggability                       | Registry + handler tests     | unregistered provider 404 before decode                                   | regression  |
