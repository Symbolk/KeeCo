# Unified Desktop Applications Implementation Plan

> Execute the approved design in the current workspace, preserving existing business components and concurrent changes.

**Goal:** Ship the approved grouped application launcher and a shared production window lifecycle for work, system, console, platform and personal applications.

**Architecture:** DesktopWorkspace owns application windows, foreground selection, stacking, resize geometry, minimization and restoration. Existing routes and React Activity preserve each application's content and guards. Desktop cards reference these actual windows; their restore and close actions operate on the same instance. Mobile retains one foreground application. Different tenant contexts suspend background windows while the API relies on global tenant scope.

**Tech Stack:** React 19, React Router, TanStack Query, shared SystemCard/WindowControls, existing five-platform appearance tokens and Vitest.

**First-batch status (2026-09-30):** Implemented in the production host. Nine related test files / 169 cases pass; the final card-order change was rechecked with 71 window/desktop cases. Modified frontend files pass ESLint, and the final full-client TypeScript check passes. Browser checks cover concurrent visible windows, resize, titlebar drag, display-width changes, maximize/restore, minimized cards, and restoring the management exchange-rate subroute. The local browser is signed out, so actual account grants and protected business operations are not verified.

**Next batches:** per-page container layouts and actual business previews; missing management APIs; explicit per-window request context; persisted workspace restoration; five-platform device acceptance. Keep the approved design as the reference.

**Signed-in debugging (2026-09-30–2026-10-01):** The first browser session belonged to a different member account. After the owner signed into the original administrator, `/me` still lacked the platform role. Read-only reconciliation of the two explicit legacy migration mappings confirmed that an active `system_admin` identity had been deduplicated into the same migrated user as the enterprise `tenant_admin`, but its role had been omitted. A targeted, default-dry-run SQL repair now restores only that verified grant, checks both source identities and expected current bindings, rejects intervening role changes, updates the role projection atomically, and records an audit entry. Apply and idempotent rerun were verified. Ordinary identity-migration reruns remain unchanged and do not resurrect revoked roles.

**Verified result:** The actual administrator sees eight console and eight platform applications at `http://localhost:8080/applications`. Protected platform tenant data and console usage/member pages load. Search opens the correct application subroute; maximize/restore, resizing to approximately 799 px, multi-window minimization cards and subpage restoration work. Fixed table cells now use an opaque theme surface; tables cancel sticky columns in content areas at or below 640 px so mobile records remain reachable through internal scrolling. A 390×844 browser check has no window horizontal overflow or desktop resize controls. Restored platform/personal routes no longer receive console tenant parameters. Account settings show real account-owned work identities. Two concurrent compilation blockers were corrected narrowly (missing cached-upload presence check and a duplicate test-mock property). Nine relevant frontend test files pass (140 cases), and the final full-client TypeScript check passes. Enterprise pending pages, persisted workspace restoration and native-device acceptance remain outstanding.

## 1. Promote window resizing to production

- Move geometry and eight-edge pointer/keyboard resize from app/ux into app/workspace/WindowResize and windowGeometry.
- Keep UX compatibility exports; production has no dependency on UX implementation.
- Preserve dimensions through maximize/restore and minimize/restore. Disable resize in compact/iOS/Android layouts.
- Verify opposite-edge anchoring, minimum dimensions, viewport bounds and preserved editor identity.

## 2. Shared window lifecycle and multiple visible applications

- Add explicit minimized state; route activation restores and raises the existing application.
- Keep multiple desktop windows visible. Foreground alone owns window navigation and tenant scope. Maximize temporarily hides other windows without destroying them.
- Minimize/close selects another visible application, falling back to desktop. Showing desktop minimizes remaining windows.
- Suspend backgrounds with a different tenant context. Keep ordinary same-workspace applications available together.
- Validate drafts, per-window routes, focus/stacking, maximize, close confirmation and tenant-boundary behavior.

## 3. Desktop cards from minimized windows

- Add shared MinimizedApplicationCard, using existing SystemCard, ApplicationGlyph and WindowControls.
- DesktopHome receives minimized cards and hides duplicate starter widgets for these applications.
- Cards show the actual application's current page and unsaved state; restore and close target the same window instance.
- Include management, personal and system applications as well as work applications.

## 4. Delivery and verification

- Keep approved uniform application tiles and permission-filtered production menus. UX may preview the static catalog, but never grants business access.
- Existing implemented pages reuse real business components. The 19 pending management capabilities remain explicitly pending; window standardization does not implement their missing APIs.
- Run scoped window, routing, menu, desktop and geometry tests; TypeScript and ESLint.
- Browser-check production entry, resize, multiple windows, minimized cards, current-page restoration, search and narrow layout. Save an actual screenshot.
- Record any remaining limits truthfully. Do not commit or publish unrelated workspace changes.
