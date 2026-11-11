# Issue classification

Use one native GitHub issue type: **Epic**, **Feature**, **Bug**, or **Task**.
Do not add parallel `epic`, `bug`, `enhancement`, or `type:*` labels.

- **Epic**: an outcome delivered by multiple linked sub-issues. Specify the goal,
  scope, exclusions and acceptance criteria. Add native sub-issue relationships
  after creation; references in the description alone do not establish them.
- **Feature**: a user-visible capability or improvement with acceptance criteria.
- **Bug**: unexpected behavior, with environment, reproduction steps, expected
  result and actual result.
- **Task**: a bounded engineering, documentation, investigation or maintenance
  activity with a verifiable completion condition.

## Labels

The canonical names, descriptions and colors are in [labels.json](labels.json).
Use lowercase English names and the existing prefixes. New labels should add a
distinct, reusable classification rather than an individual feature or person.

| Dimension           | Labels                                                                                                                             | Rule                                                                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Area                | `area:session`, `area:agent-runtime`, `area:model-gateway`, `area:plugins`, `area:auth`, `area:storage`, `area:ui`, `area:tooling` | At least one after triage; multiple are allowed.                                               |
| Platform            | `platform:desktop`, `platform:web`, `platform:mobile`                                                                              | Apply only when the affected environment matters.                                              |
| Follow-up           | `needs:triage`, `needs:reproduction`, `needs:info`, `needs:decision`                                                               | Remove each label when that particular need is resolved.                                       |
| Work characteristic | `documentation`, `refactor`, `performance`, `accessibility`, `regression`                                                          | Optional and independent of issue type.                                                        |
| Community           | `good first issue`, `help wanted`                                                                                                  | Maintainer-assigned; newcomers need clear scope and sufficient guidance.                       |
| Priority            | `priority:p0`, `priority:p1`, `priority:p2`, `priority:p3`                                                                         | At most one, assigned by a maintainer after triage. Missing priority means unassessed, not P3. |

Priority expresses scheduling urgency, not effort:

- **P0**: immediate response to a critical outage, ongoing data loss or similarly
  urgent incident. Report suspected vulnerabilities privately under [SECURITY.md](../SECURITY.md).
- **P1**: a core workflow is blocked or a release is blocked; address next.
- **P2**: normal planned work; schedule through ordinary prioritization.
- **P3**: low urgency; a workable alternative exists or work can wait.

Use Assignees for ownership, Milestones for target releases, native sub-issues
for decomposition and issue dependencies for blocking relationships. Use the
native issue state and, when a Project is adopted, its Status field for progress.
Do not introduce `todo`, `doing`, `done`, person or version labels. If Priority
moves to a Project field, migrate existing values before retiring priority labels;
do not maintain two authoritative priority values.

## Intake and triage

1. Choose the Epic, Feature, Bug or Task form. Forms set the native type and
   `needs:triage`, and require the information appropriate to that type.
2. Reporters select an affected area in the form; choose **Needs triage** when
   unsure. This selection records information in the body, not an automatic label.
3. A maintainer verifies the type, adds at least one area label, assesses priority
   and adds relevant platform, characteristic or follow-up labels.
4. Remove `needs:triage` once classification is complete. An issue awaiting
   reproduction, details or a decision may retain the corresponding follow-up label.
5. Before closing an Epic, verify its acceptance criteria and resolve or explicitly
   re-scope outstanding child issues. For duplicate issues, link the canonical
   issue before closing; explain other closures in the issue record.

## Enforcement boundary

GitHub forms validate required answers in the web intake flow. Blank web intake
is disabled for ordinary reporters; GitHub still offers maintainers a blank-issue
entry. API/CLI creation can also bypass the forms, and editing labels can still
violate the classification rules. Maintainers must apply the same rules to those
paths. There is no automated label-cardinality or dropdown-to-label workflow in
this configuration, and issue creation is not blocked by such a workflow.

Labels must already exist in the repository before templates can apply them.
Native issue types are managed at the organization level. Template changes take
effect from the repository's default branch. See GitHub's
[issue form syntax](https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-issue-forms)
and [label management](https://docs.github.com/en/issues/using-labels-and-milestones-to-track-work/managing-labels).
