# Entry plan execution and selected publications

Continue the full migration goal; this increment closes selected-Agent execution and revision continuity rather than declaring all plan fields implemented.

1. Support one through eight unique selected Agents in native collaboration contracts and the original WS agentId/agentIds inputs. Omitted selections retain free execution; one Agent must execute its published prompt, tools and binding through the same branch machinery.
2. Confirm a plan against its exact participant revision IDs and canonical digests. Reject stale/unprovable selection before creating a Run. Persist the resolved installation/release facts on the existing branch JSON.
3. Pass server-private expected publication facts to the native submission authority. Compare the resolved and inherited bindings before admission, closing the race between collaboration resolution and native sealing. Actual authorization remains current at dispatch.
4. Add exact scoped request-key lookup to collaboration stores. Replays recover the original accepted run without resolving a new publication; changed semantics conflict. Recover failed plan-to-run acknowledgment and keep confirmation tied to its submitting owner.
5. Verify memory and isolated PostgreSQL stores, original WebSocket shapes, production authenticated model/Skill execution, publication changes at both admission stages, restart, replay and zero effects on refusal. Frozen frontend is read only.
6. Run relevant regression checks, npm run check and frontend baseline/ledger checks; record exact results and unresolved broader migration requirements. No commits, publishing or production cutover.

Plans currently store more selections than execution consumes (plugins, references, model preferences and other entry semantics). Do not claim this increment implements all those fields, full native construction, runtime sessions, semantic memory or data migration.

Read-only legacy comparison additionally requires a following transactional increment: public run.start/message.send must reject client-supplied planRef; only reviewed plan confirmation may admit it. Confirmation must serialize with draft edits, prove the current head, create the outer run and persist its receipt atomically before native execution. Preserve replay of an already accepted historical revision. Current Node tests incorrectly expect old unconfirmed revisions to launch independently; replace that expectation with stale-head, concurrent edit/confirm, rollback and restart behavior evidence. Do not change applied migration 0068 to retrofit these semantics.
