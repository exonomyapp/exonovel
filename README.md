# ExoNovel

**ExoNovel** is a collaborative literary authoring platform and distributed creator publishing system built in Rust (`axum`, `leptos 0.8` SSR + WebAssembly hydration) and backed by PostgreSQL and `loro` CRDT document state.

Live deployment: [`https://exonovel.exosystems.net`](https://exonovel.exosystems.net)

---

## Architecture & Repository Layout

```text
crates/
  app/          Leptos 0.8 shared UI & WASM views (Desk, Scratchpad, Profile, Preferences, Dear World, Docs & ADRs)
  frontend/     WASM client hydration entrypoint
  server/       Axum SSR server, auth/DID verification, Loro CRDT sync, SSE live patch bus, Fluent i18n, Postgres pool
style/
  main.css      Application design system, CSS Grid layouts, RTL & responsive orientation rules
assets/         Public raster/vector brand marks & favicons served directly by the Rust binary
docs/
  adr/          Architecture Decision Records (`NNN-short.md` and granular sub-ADRs)
  guides/       "Dear World" beginner storytelling chapters (`en`, plus synchronized `de`, `fa`, `pl`, `ru`, `uk` editions under `docs/i18n/`)
  session.md    Per-author session handoff log across collaborator workspaces
.github/
  workflows/    CI build (`audit.py`, `npm run test:sync`, Playwright Chromium tests, `cargo check`, `cargo test`, `cargo leptos build --release`) and production deployment
.agents/skills/ Project engineering audit, memory workflow & UI craft skills (`exonovel-rust-audit`, `exonovel-memory`, `exonovel-ui-craft`)
scripts/memory/ Event-triggered dual memory (`LadybugDB`, `codebase-memory-mcp`), CPU ONNX decision model (`local/julia-1-onnx`), and OpenCode CLI orchestration
sync-console/   Segregated AI Studio development workspace synchronization & Dual-Memory (`Memory Tooling`) console (not deployed to production)
```

---

## Key Capabilities

- **Self-Sovereign Identities & Personas (`did:peer`)**: Signed-in writers manage multiple authoring personas, remembered device accounts, presence statuses, and custom groups (`Collaborators`, `Readers`, and custom groups) under a unified split-navigation **Profile** and **Preferences** shell.
- **Live Loro CRDT Scratchpad (`loro 1.18`)**: Distraction-free paper workspace supporting real-time multi-author character diffs, live SSE synchronization, actionable collaborator/reader invitations, muted/active per-participant typing indicators, and promotion of agreed drafts into shared **Works**.
- **30-Locale Interface & Bi-Directional Text**: Full Project Fluent (`.ftl`) localization (`crates/server/src/i18n.rs`), independent UI output vs. composer input language selection, RTL layout mirroring (including Arabic, Urdu, Hebrew, and Persian `fa`), and clean typography.
- **Public "Dear World" Guides & Gated Docs/ADRs**: Markdown documentation reader with synchronized PostgreSQL storage, interactive table of contents, and collaborator allowlist gating for internal specs and ADRs.

---

## Build, Verification & Deployment

- **Container Boundary (`AGENTS.md` Rule 12)**: In constrained 4 GB development containers, Rust compilation is performed exclusively via GitHub Actions rather than running `rustc` or `cargo` locally. Run the static pre-push audit before syncing:
  ```bash
  python3 .agents/skills/exonovel-rust-audit/scripts/audit.py
  ```
- **CI & Automated Release**: Pushes or merges to `main` touching application crates, styles, assets, or docs trigger `.github/workflows/deploy.yml`, which compiles `cargo check`, runs `cargo test`, packages `cargo leptos build --release`, deploys to the production server, and verifies live health at `https://exonovel.exosystems.net/api/health`.
- **Environment Configuration**: Reference `.env.example` for server environment variable names (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DID_KEY_ENCRYPTION_SECRET`, `BREVO_API_KEY`, OAuth credentials, and `GEMINI_API_KEY`). Secrets never live in git.

---

## Documentation Policy

- Product and architectural decisions are recorded as standard ADRs under [`docs/adr/`](docs/adr/).
- Multi-account engineering progress is tracked by author email in [`docs/session.md`](docs/session.md).
- Workspace behavioral rules live in [`AGENTS.md`](AGENTS.md); workspace environment notes live in [`workspace.md`](workspace.md).
