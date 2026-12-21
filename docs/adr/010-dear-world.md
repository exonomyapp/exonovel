---
status: accepted
date: 2026-11-27
decision-makers: ExoNovel Architecture
status-note: "PostgreSQL + `willow_*` coordinate store active now; `willow25` peer replication deferred until native device client rollout"
---

# 010. "Dear World" User Guides, PostgreSQL Seed Store & Public Onboarding

## Context and Problem Statement

ExoNovel introduces new High School and University writers to a genuinely different way of writing together: story building blocks (`Characters`, `Plots`, `Timelines`, `Themes`), multiple `Personas`, permissioned remixing, and seamless collaboration between web browsers and offline native apps. Inspired by GitHub Docs' **"Hello World"** tutorial (`https://docs.github.com/en/get-started/using-github/hello-world`), ExoNovel needs a dedicated, welcoming **User Guides** series—distinct from internal architectural decision records—without requiring sign-in before someone can read how ExoNovel works.

At the same time, direct `willow25` (`v0.7.11`) peer replication is intentionally deferred on the hosted server until the native desktop and mobile client rollout begins, so guides need live PostgreSQL storage today while remaining immediately portable to `willow25` tomorrow.

## Decision Drivers

* Satisfy ExoNovel functional, security, and cross-platform architecture requirements.
* Preserve vendor neutrality, factual clarity, and maintainability across implementations.

## Considered Options

* **Adopted architecture** (detailed under Decision Outcome).
* **Status quo / ad-hoc implementation** (rejected for failing consistency or operational requirements).

## Decision Outcome

1. **"Dear World" Editorial Concept & Scope**:
   - Name the public user guide series **"Dear World"** and address readers in the warm, encouraging voice of a seasoned author mentoring budding writers.
   - Focus strictly on **how to use ExoNovel to write in a new way** (starting on the Desk, reusing story building blocks, inventing Personas, inviting classmates/friends across web and device apps, and choosing what stays public vs. behind a paywall)—never generic creative-writing craft lectures.
   - Structure the initial series as 4 focused chapters across English (`docs/guides/`), German (`docs/i18n/de/guides/`), and Polish (`docs/i18n/pl/guides/`):
     - `01-dear-world` — Your Writing Desk & First Hello
     - `02-first-story-and-blocks` — Your First Story & Building Blocks
     - `03-personas-groups-and-ownership` — Personas, Writing Circles & Keeping What You Make
     - `04-web-device-and-sharing` — Writing Anywhere, Collaborating & Sharing

2. **Public Access & Single Navigation Entry Point (Top Nav Bar Only)**:
   - Expose **Dear World** publicly at `/dear-world` (and `/dear-world/{slug}`) via public SSR + JSON APIs (`GET /api/guides` and `GET /api/guides/{slug}`), accessible **without signing in**.
   - Place **`Dear World`** in **one location only**: directly in the top navigation bar (and its mobile navigation menu) for both unauthenticated visitors and signed-in writers (paired with **`Desk`** once signed in; zero `"Home"` buttons anywhere in the navbar). Never duplicate `Dear World` launch links inside the signed-in **Desk**, page footers, or sub-pages rendered beneath the same top navigation bar.

3. **PostgreSQL Data Model with Deferred `willow25` Coordinates (`crates/server/src/guides.rs`)**:
   - Store canonical metadata and localized Markdown/HTML editions in PostgreSQL:
     - `dear_world_guides` (`slug PRIMARY KEY`, `chapter_order`, `audience`, `willow_namespace`, `willow_subspace`, `willow_path`, `willow_timestamp_us`, timestamps).
     - `dear_world_guide_translations` (`PRIMARY KEY (slug, locale)`, `title`, `summary`, `raw_markdown`, `html`, `headings_json`, `reading_minutes`, `word_count`, plus matching `willow_namespace = 'exonovel'`, `willow_subspace = 'public/dear-world'`, `willow_path = '/dear-world/{slug}'`, `willow_timestamp_us`).
   - Seed disk Markdown chapters idempotently on server startup (`seed_guides_from_disk`), sanitize rendered GFM HTML with `comrak` + `ammonia`, and fall back cleanly to English (`translationStatus: "en-fallback"`) for locales awaiting dedicated translation.
   - Because every guide record carries deterministic `willow_*` coordinates, the entire **"Dear World"** guide library will sync directly into ExoNovel's public read-only `willow25` namespace for offline device installs once `willow25` synchronization ships—without schema migration.

4. **Unified Modular Split Layout, Cross-Switch Persistence & GitHub Hello World Parity (`crates/app/src/lib.rs` :: `DearWorldGuidesView`)**:
   - Render **Dear World** inside the exact same single modular split-page shell (`ExoSplitPage` + `.exo-gh-header` + unified collapsible/resizable `.exo-gh-layout` module in `crates/app/src/ui.rs`) shared across **Profile**, **Preferences**, and upcoming split-navigation pages.
   - Include the standard left-nav **collapse-to-zero icon toggle** and dynamic **half-page (`50%`) maximum rail width** on desktop viewports, persisting **Dear World**'s rail width (`guides_nav_width`) and collapsed state (`guides_nav_collapsed`) as invisible preferences in PostgreSQL `user_profiles` (`002-004`) when signed in (with session-free memory for guests).
   - **Persistent Root-Shell Guide Cache (`001-005`, `006-stack`)**: Because **Dear World** is public non-tenant onboarding content, hold its loaded guide list and active chapter cache in the persistent root `<App/>` shell (guarded with RAII `OwnerScope` `on_cleanup` + `AbortController` + `.try_*` WASM microtask safety) above the `<Show>` / `<For each=active_tenant_slot>` tenant `Owner` boundary so switching remembered accounts (`A <-> B`) disposes only the old tenant child `Owner` tree cleanly and never blanks prose back to `"Opening your Dear World guide..."` or drops the left split navigation.
   - Align Chapter 1 (`01-dear-world`) progression and scannability directly with GitHub Docs' **"Hello World"** structure (`Introduction`, `Prerequisites`, numbered progressive `Step 1`..`Step 5` walkthrough, and `Next steps`).

### Consequences

- Prospective High School and University writers can explore **Dear World** before creating an account and jump straight from reading into signing in or opening their **Desk**.
- Sharing one modular collapsible/resizable split component eliminates visual and behavioral drift across **Dear World**, **Profile**, **Preferences**, and future split-rail sections, and keeps **Dear World** stable across multi-account transitions.
- Deferring `willow25` avoids blocking public documentation on pre-1.0 crate wiring while guaranteeing zero-friction future federation into ExoNovel's public Willow store.

### Confirmation

Confirmed through repository specifications, code review, and automated CI checks on `exonomyapp/exonovel`.
