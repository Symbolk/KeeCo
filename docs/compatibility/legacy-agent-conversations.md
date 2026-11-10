# Legacy agent conversation API

New conversations use the shared Session authority. The historical
`/api/self/v1/agent/conversations` surface is read-only:

- `POST .../list` and `GET .../detail` retain original IDs, ownership and messages.
  Both accept a nonnegative `offset`; `nextOffset` is null at the end.
- Create, update, message append and delete return HTTP 410 with
  `legacy_conversation_read_only`. The old runtime-config projection also returns 410.
- Authentication and owner isolation remain required. A missing history record returns 404;
  a database failure is not converted into an empty result.

The historical tables and applied migrations remain intact. This does not migrate
records into Session or claim that old histories are available in current product navigation.
The compatibility behavior is covered by `tests/api-agent-conversations.test.ts`.
