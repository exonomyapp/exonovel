# 005-001. Markdown Reader & Statefully Collapsible/Resizable Left Nav

Date: 2026-11-28
Status: Accepted (Aligned with `002-004` PostgreSQL invisible preferences & unified split-nav rules)
Parent: [005-docs-ui](../005-docs-ui.md)

## Decision

1. **Left-Nav Docs Explorer (Modular Split Shell & Strictly English LTR)**:
   - Renders inside the shared `ExoSplitPage` / `ExoSplitAsideShell` / `ExoSplitContentShell` split shell (`ltr_only=true`, `lang="en" dir="ltr"`) displaying `docs/` hierarchy (parent ADRs paired with sub-ADR folders) and `AGENTS.md`.
   - **English-Only Isolation**: Both Docs & ADRs content and all surrounding framing UI, buttons, and navigation links remain strictly English LTR regardless of the user's active UI locale (`AGENTS.md` Rule 18, [007-i18n](../../007-i18n.md)).
   - **Statefully Collapsible**: Desktop header/rail icon toggle collapses the left sidebar to `0` (`docs_nav_collapsed`) and restores it seamlessly, persisted in PostgreSQL `user_profiles` (`002-004`, zero `localStorage`).
   - **Statefully Resizable**: Pointer drag handle and keyboard arrows (`ArrowLeft`/`ArrowRight`) bounded up to half (`50%`) of the layout page width (`docs_nav_width`) persist cleanly in PostgreSQL `user_profiles` (`002-004`).
   - Folder expand/collapse states and live filtering by file name, title, and Markdown headings keep navigation focused across large ADR trees.
2. **Markdown Content Area**:
   - Full-width content area reaching the right edge of the viewport without artificial horizontal caps or empty right-side margins.
   - Full GitHub Flavored Markdown (tables, task checklists, blockquotes, fenced code blocks with copy, internal `.md` navigation, heading anchors).
   - Live polling/editing against `/api/docs`, `/api/doc`, and `/api/cms/adrs?locale=en`.
3. **Google Docs & Drive Workspace**:
   - Inside **Preferences -> Connected Apps & Google Docs** (accessible to all signed-in accounts) and in the **Docs & ADRs** toolbar (for Docs-authorized users), ExoNovel separates optional Google Docs/Drive authorization (`drive.file` + `userinfo.email` with automatic `login_hint` from Neon Auth) from primary identity sign-in (`openid email profile`).
   - Users can connect or revoke Google tokens anytime (`/api/oauth/google/start`, `/api/oauth/google/callback`, `/api/oauth/google/revoke`), create editable native Google Docs (`application/vnd.google-apps.document`) converted from Markdown, browse/search/preview/rename/trash/restore/delete Drive files, save individual ADRs to Google Docs or `.md`, and run a full **`ExoNovel Docs`** folder archive backup preserving the `docs/` hierarchy.
   - All destructive or disconnect actions use inline confirmation UI controls (`window.alert` / `window.confirm` forbidden).
