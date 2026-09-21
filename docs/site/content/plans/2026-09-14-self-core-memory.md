# Personal Core Memory Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Show and manually edit the authenticated user's `memory.text` and `memory.private`, while ensuring those persisted values are used by the existing conversation planning path.

**Architecture:** Add owner-scoped read/update operations to the existing orchestration `CoreMemoryService`; they reuse Identity's `CoreMemoryRepository`, revision CAS, and the current private-memory contract. Expose those operations under `/api/self/v1/core-memory`, consume them through shared React Query hooks, and render two editors above the import workbench. Conversation use continues through `RecallCoreMemory`, which reads the same repository for every eligible collaboration plan; no automatic settlement or conversation-triggered write is added.

**Tech Stack:** Go 1.26, chi, PostgreSQL JSONB, React 19, TypeScript, TanStack Query, TipTap, Vitest.

---

## Requirements and boundaries

- An authenticated user can read only their own `text` and `private` sections.
- An authenticated user can manually replace either section with revision CAS protection.
- The two sections share the document revision returned by the database.
- `private` never appears in another user's response and remains unavailable to agents in multi-human collaborations.
- The page does not automatically derive or write memory from conversations.
- The existing planner injects current core memory before producing the next conversation plan.
- A failed save keeps the editor recoverable and refreshes stale revisions.

## Data flow

```text
Memory page -> self core-memory HTTP -> CoreMemoryService -> Identity CoreMemoryRepository
                                                            |
Next collaboration message -> planner -> RecallCoreMemory ---+
```

### Task 1: Add owner-scoped service operations

**Files:**
- Modify: `backend/internal/modules/orchestration/service/core_memory.go`
- Test: `backend/internal/modules/orchestration/service/core_memory_test.go`

**Steps:**
1. Add failing tests proving a self snapshot returns the actor's `text/private` and no other user.
2. Add a failing test proving updates always target `EntityUser` plus the authenticated actor ID and preserve CAS revision.
3. Implement `SelfMemory` and `UpdateSelfMemory` using `IdentityStore.Snapshot` and `IdentityStore.Update`.
4. Run `go -C backend test ./internal/modules/orchestration/service -run 'TestCoreMemory(Self|UpdateSelf)'` and expect PASS.

### Task 2: Expose the self API contract

**Files:**
- Modify: `backend/internal/modules/orchestration/transport/http/core_memory.go`
- Modify: `backend/internal/modules/orchestration/transport/http/core_memory_test.go`
- Modify: `backend/internal/bootstrap/apihttp/router.go`
- Modify: `backend/internal/bootstrap/apihttp/router_test.go`
- Modify: `backend/openapi/openapi.yaml`

**Steps:**
1. Add handler tests for GET and section-scoped POST requests.
2. Implement `GetSelfMemory` and `UpdateSelfMemory`; the POST DTO contains only `section`, `text`, and `expectedRevision`.
3. Register authenticated routes `/api/self/v1/core-memory` and `/api/self/v1/core-memory/update` without tenant-wide management permissions.
4. Document both routes and the self-update schema in OpenAPI.
5. Run the focused transport and router tests and expect PASS.

### Task 3: Add shared frontend data access

**Files:**
- Modify: `frontend/shared/src/api/types.ts`
- Modify: `frontend/shared/src/api/endpoints.ts`
- Modify: `frontend/shared/src/hooks/queryKeys.ts`
- Modify: `frontend/shared/src/hooks/index.ts`

**Steps:**
1. Define `SelfCoreMemoryView` and `UpdateSelfCoreMemoryRequest` from the stable core-memory fields.
2. Add `selfCoreMemoryApi.get` and `.update`.
3. Add `useSelfCoreMemory` and `useUpdateSelfCoreMemory`; update the query cache with each returned document so the shared revision advances immediately.
4. Run TypeScript typechecking and expect PASS.

### Task 4: Render and edit both sections

**Files:**
- Modify: `frontend/app/src/pages/memory/MemoryWorkbenchPage.tsx`
- Modify: `frontend/app/src/pages/memory/MemoryWorkbench.css`
- Modify: `frontend/app/src/pages/memory/MemoryWorkbenchPage.test.tsx`

**Steps:**
1. Add failing tests asserting both `text` and `private` content are visible.
2. Add a failing test that edits `private` and sends the current shared revision.
3. Render a restrained two-panel core-memory section above the import workbench, using `MemoryRichTextEditor` and explicit field labels.
4. Save Markdown converted from TipTap HTML; on a conflict, refresh the query and show actionable copy.
5. Keep import, file tree, graph, and plugin tools in a visually secondary workbench section.
6. Run the focused Vitest suite and expect PASS.

### Task 5: Prove conversation usage and verify the change

**Files:**
- Modify only if coverage is missing: `backend/internal/modules/orchestration/service/core_memory_test.go`
- Modify only if coverage is missing: `backend/internal/modules/orchestration/service/planner_test.go`

**Steps:**
1. Assert `RecallCoreMemory` includes the actor's latest `text` and includes `private` only for a single-human collaboration.
2. Assert the planner combines that result into the model planning context.
3. Run focused Go tests, frontend tests, lint, typecheck, and production build.
4. Visually verify `/memory/personal` at desktop width, including loading, populated, and empty editor states.
5. Confirm `git diff --check` passes and commit the cohesive change on `test`.
