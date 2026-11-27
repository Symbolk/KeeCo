# DSH Conversation view source port

Source: deepseek-ai/deepseek-harness, MIT (LICENSE beside this file).
The reusable views live under shared Components.
ChatProcessGroup ports ui-chat's ChatGroupSeat header, activity icons, retained disclosure, stable live title and capped scrolling. Its CSS and scrolling hooks come from the same upstream source. KeeCo supplies authorized group members and localized labels; generic DisclosureRow no longer replaces the Chat group seat. Host dependencies use Lucide icons and React 19 nullable refs.
DisclosureRow, TextShimmer, UserMessageBubble, QuestionReplyBubble, planSummary and QuestionComposer (including CSS/locales) are source
ports of packages/client/ui-primitives and ui-user-questions. QuestionFlow retains
upstream navigation, selection, composition handling, scroll, draft, busy/error
and minimization behavior. KeeCo does not run a second question controller.

Host adaptations: shared KeeCo button, markdown and Lucide icons; structural UI
contract in contract.ts; semantic token bridge in host.css; generic-question
entry only (KeeCo has no DSH plan-review intent). React 19 uses boolean inert.
`app/session/dsh/HostQuestionComposer` maps persisted questions to this flow and submits through
KeeCo's existing authorized answer route. No DSH runtime/credential/authorization
implementation is copied. Tooltip wrappers retain the controls' aria labels.
e8f7b93a344964de3dca1ace9e72b6e4d6de87cb

Additional host adaptations: attachment option previews still use the authorized
KeeCo attachment reader; labels and typography use shared tokens. Settled cards
lock until the durable projection removes them. Disclosure rows accept accessible
labels, controls and failure hints. Question replies omit time when the retained
host item has no timestamp, rather than inventing one. The plan checklist expands
from DSH's summary row. Generic tool result bodies and resource links remain host
content, outside DSH's interaction and grouping decisions.

Upstream file paths are documented above; the commit matches the pinned DSH core.

Clipboard writes use KeeCo’s shared copyText helper. Host adapters stay outside this component library; they cannot be imported by the shared views.

`ChatTurnProcess` ports `TurnProcessNodeView` and its CSS; the host maps durable settlement to the standard successful-turn folding policy. Failed and stopped turns remain open.

Two additions follow ZCode's summary groups rather than DSH's (source: `app/session/tool-presentation/provenance.md`): a collapsed `ChatProcessGroup` title may list the files a change-only group touched, and a `DisclosureRow` can drop its leading glyph and trail a chevron instead, for rows that hang from a group's guide line. The DSH seat keeps the title, the disclosure and the capped scrolling.
