---
status: accepted
date: 2026-12-23
decision-makers: ExoNovel Architecture
parent: ../014-agent-memory.md
related:
  - 004-telemetry-provenance.md
  - 006-handoff-continuity.md
  - ../../ops/pool-operations.md
---

# 014-010. Remote-Only Model Inference Behind Gateway Tunnel

## Context and Problem Statement

Self-hosted System-1 decision classification (`SupersonicLabs/Julia-1-ONNX`, `144.3M` parameters, `611 MB` model weights) previously downloaded Hugging Face weight files, created an isolated Python `onnxruntime` virtual environment (`decision-venv`), and launched a local loopback daemon (`127.0.0.1:3178`) inside every ephemeral workspace container. Repeating multi-hundred-megabyte weight downloads and running ONNX workers inside short-lived development containers wastes bandwidth, disk space, and memory while competing with workspace services. Pre-release environments must converge cleanly on a single canonical inference path with zero legacy local-download or dual-mode fallbacks across both existing and newly provisioned workspaces.

## Decision Drivers

* Eliminate all local ML model weight downloads, Python ONNX virtualenvs, and loopback model daemons from workspace containers.
* Place persistent model execution on long-lived host infrastructure without displacing PostgreSQL coordinator capacity, wake-relay port `443` traffic, or the production application host's RAM budget.
* Enforce constant-time **`EXOFACT_ADMIN`** bearer authentication on headless remote inference traffic (with GitHub sign-in sessions for human operators) and zero retired inference tokens.
* Converge both existing containers and fresh clones onto one uniform execution path by actively pruning retired local caches.

## Considered Options

* **Expose direct public HTTPS on the dedicated coordinator/model worker host** (rejected: requires issuing TLS infrastructure on port `443` where host iptables NAT routes wake traffic to PostgreSQL `5432`, and requires separate DNS/certificate maintenance).
* **Run ONNX inference directly on the production web/gateway host** (rejected: shares a `2 GB` RAM ceiling with the production Rust/Leptos server, gateway Node process, and knowledge graph services, creating avoidable memory contention).
* **Dedicated loopback model worker on the coordinator/model worker host behind an encrypted gateway SSH tunnel** (chosen).

## Decision Outcome

Chosen option: **Dedicated loopback model worker on the coordinator/model worker host behind an encrypted gateway SSH tunnel**, providing one canonical remote HTTPS inference API across all ExoNovel workspaces with zero local fallback.

### 1. Host Placement & Memory Protection

* **Dedicated Model Worker (`pg-alibaba-01`, `127.0.0.1:3178`)**:
  * Runs `exosystems-decision.service` from `/opt/exosystems-models` (`decision_mcp.py` + `SupersonicLabs/Julia-1-ONNX`) bound strictly to loopback `127.0.0.1:3178`.
  * Preserves priority-100 `/dev/zram0` swap and adds a secondary `2 GB` disk `/swapfile` (`pri=10`) as an overflow safety net protecting `postgresql-18`, `exosystems-pool-coordinator`, and `exosystems-wake-relay`.
  * Configures lazy loading (`DECISION_LAZY_LOAD=1`), idle weight unloading (`DECISION_IDLE_UNLOAD_SEC=300`), disabled ONNX CPU arena caching (`enable_cpu_mem_arena = False`), and systemd cgroup caps (`MemoryHigh=520M`, `MemoryMax=760M`).
* **Production Gateway Host (`exofactory.exosystems.net`)**:
  * Terminates public HTTPS (`443`) and proxies `/api/decision/health`, `/api/decision/activity`, and `/api/decision/eval` to `DECISION_UPSTREAM_URL` (set to `http://127.0.0.1:3179`, forwarded through `exosystems-pool-tunnel.service` to model worker `127.0.0.1:3178`), allowing the gateway host to disable its local ONNX daemon and reclaim up to `760 MB` peak RAM.

### 2. Unified Option B Authentication (`EXOFACT_ADMIN`)

* Human users authenticate to `/api/decision/health`, `/api/decision/activity`, and `/api/decision/eval` through GitHub sign-in sessions with no extra token required.
* Trusted headless server-to-server calls authenticate with **`EXOFACT_ADMIN`** verified via `crypto.timingSafeEqual` against the gateway environment (`exosystemsnet/exofactory@0be3096`).
* Retired tokens (`EXOFACT_INFERENCE`, `EXOFACTORY_INFERENCE_TOKEN`, `EXOFACT_A2A`, `EXOFACTORY_A2A_TOKEN`, and `FACTORY_REMOTE_TOKEN`) are permanently removed with zero legacy fallback.
* Workspace bootstrap allowlists (`ALLOWED_BOOTSTRAP_ENV_KEYS` in `sync-console/server/index.ts`) accept `EXOFACT_ADMIN` cleanly into mode-`0600` `.env.local` when provisioned.

### 3. Single Canonical Cutover & Existing-Workspace Pruning

* `sync-console/server/memoryBridge.ts` and `scripts/memory/mem.py` communicate solely with `${EXOFACTORY_URL}/api/decision/{health,activity,eval}` (`https://exofactory.exosystems.net` by default) over HTTPS.
* `scripts/memory/bootstrap_memory.py` removes all local `decision-venv`, Hugging Face range-download, `run_decision_server.py`, and local `:3178` daemon management, and actively deletes any residual `/root/.exonovel-memory/decision-venv`, `/root/.exonovel-memory/decision-model`, `/root/.exonovel-memory/runtime/decision_mcp.py`, and `/root/.exonovel-memory/runtime/run_decision_server.py` directories/scripts from existing containers on startup so every workspace runs identically.
* Missing or unconfigured `EXOFACT_ADMIN` surfaces as a crisp operational status message (`Awaiting EXOFACT_ADMIN token`) rather than local download progress or silent fallback.

## Consequences

* Good, because fresh and existing ExoNovel workspaces drop ~`611 MB` of weights plus Python ML wheels and boot without slow Hugging Face downloads.
* Good, because production web hosting frees up to `760 MB` RAM while persistent ONNX weights reside on the underutilized coordinator host behind an existing encrypted SSH tunnel and TLS gateway.
* Good, because one unified `EXOFACT_ADMIN` headless token and GitHub browser sessions replace redundant per-endpoint tokens.
* Bad, because headless `decide` classification requires reachability to `EXOFACTORY_URL` with `EXOFACT_ADMIN` configured (offline fallback inference is intentionally omitted per zero-legacy design).

## Confirmation

Verified via dedicated model worker health/inference checks on `pg-alibaba-01` (`127.0.0.1:3178`), ExoFactory gateway route tests and PR submission, `syncBaseline.test.ts` assertions covering single-path remote client behavior, and full container artifact cleanup across restarts.
