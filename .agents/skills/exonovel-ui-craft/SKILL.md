---
name: exonovel-ui-craft
description: Production UI/UX, typography, collaborative presence, inline dropdown workflows, and responsive layout standards for ExoNovel Rust/Leptos surfaces and CSS.
---

# ExoNovel UI Craft Standards

Apply these verified standards across `crates/app/` and `style/main.css` before authoring or restyling any interface surface.

## 1. Collaborative Writing & Scratchpad Ergonomics
- **External Structural Eyebrow & Clean Sheet**: Position the section eyebrow (`Scratchpad`) and multi-item switcher outside and above the paper sheet frame (`.exo-scratch-outer-head` -> `.exo-scratch-sheet`) so the writing canvas remains quiet (`var(--surface)`, hairline `1px solid var(--border)`, borderless serif title, flowing prose `line-height >= 1.65`).
- **No Unsolicited Interface Framing**: Never echo prompt instructions, engineering rationales, or verbose tooltips into the student-facing interface.
- **Quiet Activity LED Telemetry (WCAG 1.4.11 & `prefers-reduced-motion`)**: Replace static `"synced"` text labels with accessible circular sync LEDs (`.exo-sync-led`, `role="status"`, >= 3:1 contrast) that remain **muted neutral gray at rest** (`var(--text-muted)` / `var(--border)`) and illuminate green + blink (`.exo-sync-led-active`, `var(--ok-text)`) **solely when active typing produces live CRDT delta traffic**—both in the bottom-left utility row next to the language switcher and immediately to the right of active collaborators inside the expanded panel (animation disabled under `@media (prefers-reduced-motion: reduce)`).
- **Shared Document vs. Chat**: Live CRDT edits merge directly into the shared document text while preserving the local writer's cursor selection offset on remote delta imports and keeping text inputs mounted across participant state refreshes.

## 2. Progressive Disclosure, Role Iconography & Compact Peer Rows
- **Collapsible Bottom `Members` Panel & Bottom-Right `Invite...` Trigger**: Anchor the participant lists and **`Invite...`** dropdown trigger (showing `<UsersIcon />` with zero green indicator dot, anchored strictly in the **bottom-right corner** via CSS Grid) inside a collapsible bottom panel (`#exo-scratch-collabs-panel`), toggled by a **`Members`** button featuring the transparent ExoNovel symbol (`/exonovel-symbol.png`) and `<ChevronToggleIcon />`. Keep `.exo-collab-menu` upward on desktop and viewport-pinned (`position: fixed; inset-inline: 10px`) on mobile (`<= 768px`) so menus never clip off portrait screens.
- **Separate Collaborators & Avatar-Only Readers Paragraphs**: List **Collaborators** (`owner` + collaborators) in the top paragraph always displaying circular `.exo-avatar-inline` + display name across all viewports (including mobile vertical), and list **Readers** in their own distinct paragraph directly underneath always displaying **only** their circular `.exo-avatar-inline` avatars (with accessible `title`/`aria-label`) across both desktop and mobile.
- **In-Menu Contextual Expansion & Action Layout**: Render outgoing invite notes and role checkboxes **inside the opened menu directly beneath the selected candidate**. Keep `Cancel` aligned to the far left (`margin-inline-end: auto`), stacked group checkboxes (`Readers` over `Collaborators`, with `Collaborators` auto-checking and disabling `Readers`) immediately left of `Invite`, and zero orphaned external forms.
- **Icon-Only Membership Semantics & Inline Avatars**: Size shared user-list avatars to display-name height (`.exo-avatar-inline`: `20px × 20px` circular, retaining larger `.exo-avatar` / `.exo-avatar-sm` avatars strictly for the signed-in user's own identity panels). Omit `"active"` text clutter; distinguish owners/managers via `<CertificateOwnerIcon />` and pending invites via `<EnvelopeClosedIcon />` to the right of names.

## 3. Unified Documentation & Split Navigation Architecture
- **Shared Shell Parity**: Keep Profile, Preferences, Docs & ADRs, and Dear World visually unified via `ExoSplitPage`, `.exo-gh-header`, and `ExoSplitNav` / reactive `.exo-gh-layout` (`var(--surface)` full-bleed backdrop, hairline dividers, 3px `--accent` active rail, draggable `.exo-gh-resizer`). Never trap documentation or guides inside detached floating cards over a contrasting outer background.
- **Tutorial Prose Cadence**: Match GitHub Docs *Hello World* hierarchy—concise lead summary, scannable *In this guide* / *Prerequisites* orientation, clearly numbered progressive steps, and understated prev/next navigation.

## 4. Explicit Viewport, Orientation & CSS Grid Discipline (`AGENTS.md` Rule 22)
- **Structural Layout via CSS Grid (Zero Flexbox Reflow)**: Implement `.navbar-solid`, `.exo-gh-header`, `.exo-desk-header`, and `.exo-footer` strictly with `display: grid` so alignment remains invariant across widths. Keep `ExoDeskHeader` as 3 direct grid items (`h1`, DID chip, full-width `grid-column: 1 / -1` intro paragraph) so side chips never crush prose into narrow vertical columns.
- **Mobile-Only Navbar Contrast (`<= 768px`)**: Adjust light-mode `.navbar-solid` background/border (`#ffffff` / `#cbd5e1`, preserving dark `#0b0d10` across `data-appearance="dark"` and dark `system`) strictly inside `@media (max-width: 768px)` without mutating desktop navbar styling.
- **Portrait Compact Language Picker (`@media (orientation: portrait)`)**: Hide verbose language text labels and direction tags inside `.exo-scratch-lang-inline` under portrait orientation so the bottom-left picker renders cleanly as crisp SVG `<LocaleFlag />` + caret while opening full native-name upward options bounded within viewport margins.
- **Mobile Footer Grid**: Keep fixed mobile footers (`<= 920px` and landscape phones `<= 520px` height) as a rigid 3-column × 2-row CSS Grid (`~40–48px` height).
