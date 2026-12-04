# workspace.md

Working conditions for this **AI Studio ExoNovel Workspace Container** (see `AGENTS.md` for behavioral rules).

## Conditions of Work

1. **Full ExoNovel Project Scope**:
   - Work prepared in this container for `exonomyapp/exonovel` covers the **entire ExoNovel project** (all Rust crates in `crates/`, stylesheets in `style/`, assets in `assets/`, CI/CD workflows in `.github/`, and all ADRs/docs in `docs/`), limited only by the project ADRs and the owner's instructions.

2. **Preview & Testing Model**:
   - **Never preview ExoNovel in AI Studio's app preview**: AI Studio's app preview hosts only the segregated **Sync Console** (`sync-console/`) served as the root workspace UI inside AI Studio and blocked on external public hosts.
   - **All ExoNovel previews happen on the live system**: Changes are pushed/merged to `exonomyapp/exonovel`, built and deployed automatically via GitHub Actions, and verified on the deployed live system (`https://exonovel.exosystems.net`, which runs live for pre-production testing and is not yet in public production).

3. **Segregated Sync Console & Local-Only Runtime Boundaries**:
   - Keep secrets (`.env`, `.env.local`), pending commit intent notes (`.local/pending-commit.json`), local build caches (`node_modules/`, `dist/`, `target/`), external agent memory/CLI runtime storage (`/root/.exonovel-memory/`, `/root/.cache/codebase-memory-mcp/`, `/root/.config/opencode`), and local chat/runtime folders (`public/assets/aistudio/`, `.aistudio/`, `.neon/`, and `.agents/` internals outside `.agents/skills/`) strictly outside Git/Sync Console pushes. Sync `.agents/skills/`, `scripts/memory/`, `docs/memory-upstream.json`, and `docs/memory-lessons.json` across workspaces so shared skills, recorded lessons, and memory/OpenCode tooling stay aligned.
   - Persist Sync Console state in ExoNovel's Neon PostgreSQL backend under isolated `sync_console.*` tables (`sync_console.settings` for `statusPanelExpanded`, `theme`, `activeTab`, and workspace preferences; `sync_console.baselines` for durable multi-account 3-way merge baselines; and `sync_console.memory_lessons` for cross-account LadybugDB lessons, resolved via `DATABASE_URL` or `NEON_API_KEY`)—never in `.local/ui-prefs.json` or browser `localStorage`—so settings, baselines, and lessons survive container resets and account switches.
    - Maintain the segregated **Sync Console** codebase inside `sync-console/` alongside the root launcher/config files (`server.ts`, `index.html`, `package.json`, `package-lock.json`, `vite.config.ts`, `tsconfig.json`, `metadata.json`, `.env.example`, `AGENTS.md`, `workspace.md`) in `exonomyapp/exonovel` cleanly separated from the ExoNovel Rust application (`crates/`, `style/`, `assets/`), keeping any container-generated `bun.lock` gitignored and local.
    - Protect remote-managed lockfiles (`Cargo.lock`) from accidental deletion or clutter, and keep all sync actions (pulling from `main`, pushing to `main`, creating PRs with Standard Merge, and deleting superseded remote files) optional and individually or batch-selectable.
    - **Baseline & Multi-Account Sync Hygiene**: Sync Console maintains 3-way merge baselines across `.aistudio/sync-base/` and Neon `sync_console.baselines` (`push`, `pull`, `merge`, `seed`) for **Push Directly to `main`**, **Pull & Merge**, **Merge Review**, and **Merge PR** (`mergeGitHubPullRequest`), plus automatic non-overlapping stale-baseline convergence (`isRemoteAncestorIncluded`). Always sync changes between AI Studio accounts through Sync Console's diff/pull flow rather than partial single-commit file copies so baselines stay aligned with `main`, keeping ephemeral container files (`.aistudio/sync-base/`, `.local/`) out of `workspace.md`.

4. **Direct Root GitHub Sync Console & Access Setup**:
   - Serve the **Sync Console** directly at the AI Studio preview root URL (`/`) while rejecting non-AI-Studio public hosts with HTTP `403`.
   - Keep `GITHUB_PAT`, `ADMIN_PASSCODE`, and `NEON_API_KEY` strictly on the server (never exposed to browser bundles or logs).
   - Persist workspace passcode unlock via a 7-day `HttpOnly; Secure; SameSite=None; Partitioned` cookie and in-memory Bearer token with `scrypt` verification, lockout after 5 failed attempts, and `X-Requested-With` + Origin enforcement on mutations.

5. **Target Repository & Container Build Boundary**:
   - Target repository: `exonomyapp/exonovel` (`main` branch).
   - Container RAM limit (4 GB): never run `rustc` or `cargo` locally and ensure zero `target/` directories exist; verify TypeScript/Vite console changes locally (`npm run lint`, `npm run test:sync`, and `npm run build`) and inspect Rust CI/deploy builds via `GET https://api.github.com/repos/exonomyapp/exonovel/commits/main/check-runs` and live site probes (`https://exonovel.exosystems.net/` + `/api/health`).
