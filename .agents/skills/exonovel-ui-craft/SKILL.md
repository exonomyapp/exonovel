---
name: exonovel-ui-craft
description: Production UI/UX, typography, collaborative presence, inline dropdown workflows, and responsive layout standards for ExoNovel Rust/Leptos surfaces and CSS.
---

# ExoNovel UI Craft Standards

Apply these verified standards across `crates/app/` and `style/main.css` before authoring or restyling any interface surface.

## 1. Collaborative Writing & Scratchpad Ergonomics
- **Paper-Centered Flow**: Treat the writing canvas as a calm editorial sheet (`var(--surface)`, hairline `1px solid var(--border)` frame, generous whitespace, serif/Editorial title without boxed form chrome, flowing body input `line-height >= 1.65`). Never stack grey admin control cards or boxed input rows above prose.
- **No Unsolicited UI Chrome**: Never echo prompt instructions, engineering rationales, or verbose tooltips into the student-facing interface.
- **Graduated Presence (HCI Cognitive-Load Principle)**: Keep presence quiet so peripheral motion never breaks deep writing focus. Show collaborator avatars/names in a compact header chip and a calm document footer; reveal live editing status subtly with muted transitions (`docs/adr/009-live-ui.md`) rather than flashing cursors or chat bubbles.
- **Shared Document vs. Chat**: Live CRDT edits merge directly into the shared document text while preserving the local writer's cursor selection offset on remote delta imports.

## 2. Progressive Disclosure & Inline Dropdown Workflows
- **In-Menu Contextual Expansion**: When selecting an item inside a dropdown triggers a secondary composer (such as inviting a collaborator with a note), render that form **inside the open menu directly beneath the selected item**. Never spawn orphaned forms beneath the trigger button outside the menu.
- **Clear Status Feedback in Quiet Footers**: Summarize active participants and pending states (`invited` vs active) concisely inside the section's own footer using clean micro-tags (`border-radius: 6px`), never rounded pills.

## 3. Unified Documentation & Settings Split Architecture
- **Shared Shell Parity**: Keep Profile, Preferences, and Dear World visually unified via `ExoSettingsPage`, `.exo-gh-header`, and `ExoSettingsSplit` / reactive `.exo-gh-layout` (`var(--surface)` full-bleed backdrop, hairline dividers, 3px `--accent` active rail, draggable `.exo-gh-resizer`). Never trap documentation or guides inside detached floating cards over a contrasting outer background.
- **Tutorial Prose Cadence**: Match GitHub Docs *Hello World* hierarchy—concise lead summary, scannable *In this guide* / *Prerequisites* orientation, clearly numbered progressive steps, and understated prev/next navigation.

## 4. Explicit Viewport & CSS Grid Discipline (`AGENTS.md` Rule 22)
- **Structural Chrome via CSS Grid (Zero Flexbox Reflow)**: Implement `.navbar-solid`, `.exo-gh-header`, `.exo-desk-header`, and `.exo-footer` strictly with `display: grid` rather than wrapping flexbox rows so alignment remains invariant across widths. Keep `ExoDeskHeader` as 3 direct grid items (`h1`, DID chip, full-width `grid-column: 1 / -1` intro paragraph) so side chips never crush prose into narrow vertical columns.
- **Desktop vs. Mobile**: Target layout adjustments explicitly by breakpoint. Keep fixed mobile footers (`<= 920px` and landscape phones `<= 520px` height) as a rigid 3-column × 2-row CSS Grid (`Brand` / `support@` stacked left, centered language picker spanning both rows, `Privacy` / `Terms` stacked right) with scaled `clamp(9.5px, 2.55vw, 11.5px)` type (`~40–48px` total height) and scale mobile root/heading typography cleanly under `<= 768px`.
