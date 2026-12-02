import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const ROOT_DIR = process.cwd();
const BOOTSTRAP_SCRIPT = path.join(ROOT_DIR, 'scripts', 'memory', 'bootstrap_memory.py');
const MEM_ROOT = process.env.EXONOVEL_MEMORY_ROOT || '/root/.exonovel-memory';
const RUNTIME_DIR = path.join(MEM_ROOT, 'runtime');
const STATE_FILE = path.join(RUNTIME_DIR, 'state.json');
const PROGRESS_FILE = path.join(RUNTIME_DIR, 'progress.json');
const BOOTSTRAP_LOG = path.join(MEM_ROOT, 'logs', 'bootstrap.log');
const LADYBUG_PORT = Number(process.env.LADYBUG_PORT || 3177);
const LADYBUG_HOST = process.env.LADYBUG_HOST || '127.0.0.1';

const WATCHED_SUBDIRS = [
  'scripts/memory',
  'crates',
  'docs',
  '.agents/skills',
  'sync-console',
  'style',
  '.github/workflows',
];
const WATCHED_ROOT_FILES = new Set([
  'Cargo.toml',
  'AGENTS.md',
  'workspace.md',
  '.gitignore',
]);

export interface MemoryProgressPayload {
  active: boolean;
  percent: number;
  phase: string;
  description: string;
  reason: string;
  updatedAt: string | null;
  error: string | null;
}

export interface MemoryModelRepair {
  requested: string;
  resolved: string;
  reason: string;
}

export interface MemoryBridgeStatus {
  bootstrapping: boolean;
  progress: MemoryProgressPayload;
  ladybugHealthy: boolean;
  ladybugHealth: Record<string, unknown> | null;
  codebaseMemoryInstalled: boolean;
  codebaseMemoryVersion: string | null;
  opencodeInstalled: boolean;
  opencodeVersion: string | null;
  opencodeFreeModels: string[];
  modelTiers: Record<string, string>;
  upstreamModelTiers: Record<string, string>;
  modelTiersRepaired: Record<string, MemoryModelRepair>;
  lastState: Record<string, unknown> | null;
}

let activeBootstrap: Promise<void> | null = null;
let queuedReason: string | null = null;
let refreshInFlight = false;
let fsWatchersStarted = false;
let localChangeDebounce: NodeJS.Timeout | null = null;
const activeWatchers: fs.FSWatcher[] = [];
const progressListeners = new Set<(progress: MemoryProgressPayload) => void>();
let lastEmittedProgressSignature = '';

function readRawProgress(): MemoryProgressPayload {
  if (fs.existsSync(PROGRESS_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8')) as Record<string, unknown>;
      return {
        active: Boolean(parsed.active) || Boolean(activeBootstrap),
        percent:
          typeof parsed.percent === 'number'
            ? Math.max(0, Math.min(100, Math.round(parsed.percent)))
            : activeBootstrap
              ? 8
              : 100,
        phase: typeof parsed.phase === 'string' ? parsed.phase : 'ready',
        description:
          typeof parsed.description === 'string'
            ? parsed.description
            : 'Memory indexes & L/M/S/D models ready',
        reason: typeof parsed.reason === 'string' ? parsed.reason : 'startup',
        updatedAt: typeof parsed.updated_at === 'string' ? parsed.updated_at : null,
        error: typeof parsed.error === 'string' ? parsed.error : null,
      };
    } catch {
      // Ignore partial read during atomic rename fallback
    }
  }

  const ready =
    fs.existsSync('/usr/local/bin/codebase-memory-mcp') &&
    fs.existsSync('/usr/local/bin/opencode') &&
    fs.existsSync(STATE_FILE);

  return {
    active: Boolean(activeBootstrap),
    percent: activeBootstrap ? 5 : ready ? 100 : 0,
    phase: activeBootstrap ? 'checking' : ready ? 'ready' : 'idle',
    description: activeBootstrap
      ? 'Checking upstream Excalidraw-rs & local changes...'
      : ready
        ? 'Memory indexes & L/M/S/D models ready'
        : 'Waiting for memory check',
    reason: 'startup',
    updatedAt: null,
    error: null,
  };
}

export function getMemoryProgress(): MemoryProgressPayload {
  return readRawProgress();
}

export function onMemoryProgress(
  listener: (progress: MemoryProgressPayload) => void
): () => void {
  progressListeners.add(listener);
  return () => {
    progressListeners.delete(listener);
  };
}

function emitProgressSnapshot(force = false): void {
  if (progressListeners.size === 0) return;
  const payload = readRawProgress();
  const signature = JSON.stringify([
    payload.active,
    payload.percent,
    payload.phase,
    payload.description,
    payload.reason,
    payload.error,
  ]);
  if (!force && signature === lastEmittedProgressSignature) return;
  lastEmittedProgressSignature = signature;
  for (const listener of progressListeners) {
    try {
      listener(payload);
    } catch {
      // Isolate listener errors
    }
  }
}

function runBootstrap(modeArgs: string[], reason = 'startup'): Promise<void> {
  if (activeBootstrap) {
    queuedReason = reason;
    return activeBootstrap;
  }
  if (!fs.existsSync(BOOTSTRAP_SCRIPT)) {
    return Promise.resolve();
  }

  activeBootstrap = new Promise<void>((resolve) => {
    let progressWatcher: fs.FSWatcher | null = null;
    let activeSweep: NodeJS.Timeout | null = null;
    const stopProgressWatch = () => {
      if (progressWatcher) {
        try {
          progressWatcher.close();
        } catch {
          // Ignore close error
        }
        progressWatcher = null;
      }
      if (activeSweep) {
        clearInterval(activeSweep);
        activeSweep = null;
      }
    };

    try {
      fs.mkdirSync(path.dirname(BOOTSTRAP_LOG), { recursive: true });
      fs.mkdirSync(RUNTIME_DIR, { recursive: true });

      try {
        progressWatcher = fs.watch(RUNTIME_DIR, (_eventType, filename) => {
          if (!filename || String(filename) === 'progress.json') {
            emitProgressSnapshot();
          }
        });
      } catch {
        progressWatcher = null;
      }
      // Lightweight active-only fallback while the child process runs (cleared immediately on exit).
      activeSweep = setInterval(() => {
        emitProgressSnapshot();
      }, 250);
      activeSweep.unref();

      const logFd = fs.openSync(BOOTSTRAP_LOG, 'a');
      const finalArgs = [...modeArgs];
      if (!finalArgs.includes('--reason')) {
        finalArgs.push('--reason', reason);
      }
      const child = spawn('python3', [BOOTSTRAP_SCRIPT, ...finalArgs], {
        cwd: ROOT_DIR,
        env: { ...process.env },
        stdio: ['ignore', logFd, logFd],
      });
      fs.closeSync(logFd);

      child.on('exit', () => {
        stopProgressWatch();
        resolve();
      });
      child.on('error', (err) => {
        stopProgressWatch();
        console.error('[memory-bridge] failed to launch bootstrap_memory.py:', err);
        resolve();
      });
    } catch (err) {
      stopProgressWatch();
      console.error('[memory-bridge] setup error:', err);
      resolve();
    }
  }).finally(() => {
    activeBootstrap = null;
    emitProgressSnapshot(true);
    if (queuedReason) {
      const nextReason = queuedReason;
      queuedReason = null;
      void checkMemoryIfChanged(nextReason);
    }
  });

  return activeBootstrap;
}

function shouldIgnoreLocalPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/');
  return (
    normalized.includes('node_modules/') ||
    normalized.includes('/dist/') ||
    normalized.startsWith('dist/') ||
    normalized.includes('/target/') ||
    normalized.startsWith('target/') ||
    normalized.includes('.aistudio/') ||
    normalized.includes('.local/') ||
    normalized.includes('.git/') ||
    normalized.includes('__pycache__/') ||
    normalized.endsWith('.pyc') ||
    normalized.endsWith('.tmp')
  );
}

function scheduleLocalWorkspaceCheck(changedRel: string): void {
  if (shouldIgnoreLocalPath(changedRel)) return;
  if (localChangeDebounce) {
    clearTimeout(localChangeDebounce);
  }
  localChangeDebounce = setTimeout(() => {
    localChangeDebounce = null;
    void checkMemoryIfChanged('local-file-change');
  }, 600);
  localChangeDebounce.unref();
}

function startLocalFsWatchers(): void {
  if (fsWatchersStarted) return;
  fsWatchersStarted = true;

  for (const relDir of WATCHED_SUBDIRS) {
    const absDir = path.join(ROOT_DIR, relDir);
    if (!fs.existsSync(absDir)) continue;
    try {
      const watcher = fs.watch(absDir, { recursive: true }, (_event, filename) => {
        const rel = filename ? `${relDir}/${String(filename)}` : relDir;
        scheduleLocalWorkspaceCheck(rel);
      });
      watcher.on('error', () => {
        // Keep server resilient if OS watch limit hits
      });
      activeWatchers.push(watcher);
    } catch {
      // Non-fatal if recursive watch unsupported on a folder
    }
  }

  try {
    const rootWatcher = fs.watch(ROOT_DIR, (_event, filename) => {
      if (!filename) return;
      const name = String(filename);
      if (WATCHED_ROOT_FILES.has(name)) {
        scheduleLocalWorkspaceCheck(name);
      }
    });
    rootWatcher.on('error', () => {});
    activeWatchers.push(rootWatcher);
  } catch {
    // Non-fatal
  }
}

export function checkMemoryIfChanged(reason = 'event'): Promise<void> {
  return runBootstrap(['--if-changed', '--no-block-errors'], reason);
}

export function startMemoryBridge(): Promise<void> {
  startLocalFsWatchers();
  return checkMemoryIfChanged('startup');
}

export async function triggerMemoryRefresh(reason = 'workspace-update'): Promise<{
  ok: boolean;
  reason: string;
  ladybugSynced: boolean;
  codeIndexed: boolean;
}> {
  if (activeBootstrap) {
    await activeBootstrap;
  }
  if (refreshInFlight) {
    return { ok: true, reason, ladybugSynced: false, codeIndexed: false };
  }
  refreshInFlight = true;
  let ladybugSynced = false;
  let codeIndexed = false;
  try {
    await runBootstrap(['--if-changed', '--no-block-errors'], reason);

    try {
      const res = await fetch(`http://${LADYBUG_HOST}:${LADYBUG_PORT}/sync`, {
        method: 'POST',
        signal: AbortSignal.timeout(8000),
      });
      ladybugSynced = res.ok;
    } catch {
      ladybugSynced = false;
    }

    if (fs.existsSync('/usr/local/bin/codebase-memory-mcp')) {
      try {
        await execFileAsync(
          '/usr/local/bin/codebase-memory-mcp',
          ['cli', 'index_repository', JSON.stringify({ repo_path: ROOT_DIR, mode: 'fast' })],
          { cwd: ROOT_DIR, timeout: 60_000 }
        );
        codeIndexed = true;
      } catch {
        codeIndexed = false;
      }
    }

    emitProgressSnapshot(true);
    return { ok: true, reason, ladybugSynced, codeIndexed };
  } finally {
    refreshInFlight = false;
  }
}

export async function getMemoryBridgeStatus(): Promise<MemoryBridgeStatus> {
  let ladybugHealthy = false;
  let ladybugHealth: Record<string, unknown> | null = null;
  try {
    const res = await fetch(`http://${LADYBUG_HOST}:${LADYBUG_PORT}/health`, {
      signal: AbortSignal.timeout(1500),
    });
    if (res.ok) {
      ladybugHealthy = true;
      ladybugHealth = (await res.json()) as Record<string, unknown>;
    }
  } catch {
    ladybugHealthy = false;
  }

  let codebaseMemoryInstalled = false;
  let codebaseMemoryVersion: string | null = null;
  if (fs.existsSync('/usr/local/bin/codebase-memory-mcp')) {
    codebaseMemoryInstalled = true;
    try {
      const { stdout } = await execFileAsync(
        '/usr/local/bin/codebase-memory-mcp',
        ['--version'],
        { timeout: 3000 }
      );
      codebaseMemoryVersion = stdout.trim() || null;
    } catch {
      codebaseMemoryVersion = null;
    }
  }

  let opencodeInstalled = false;
  let opencodeVersion: string | null = null;
  if (fs.existsSync('/usr/local/bin/opencode')) {
    opencodeInstalled = true;
    try {
      const { stdout } = await execFileAsync('/usr/local/bin/opencode', ['--version'], {
        timeout: 3000,
      });
      opencodeVersion = stdout.trim() || null;
    } catch {
      opencodeVersion = null;
    }
  }

  let lastState: Record<string, unknown> | null = null;
  let opencodeFreeModels: string[] = [];
  let modelTiers: Record<string, string> = {};
  let upstreamModelTiers: Record<string, string> = {};
  let modelTiersRepaired: Record<string, MemoryModelRepair> = {};
  if (fs.existsSync(STATE_FILE)) {
    try {
      lastState = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as Record<string, unknown>;
      if (Array.isArray(lastState.opencode_free_models)) {
        opencodeFreeModels = lastState.opencode_free_models.filter(
          (m): m is string => typeof m === 'string'
        );
      }
      if (lastState.model_tiers && typeof lastState.model_tiers === 'object') {
        modelTiers = lastState.model_tiers as Record<string, string>;
      }
      if (
        lastState.upstream_model_tiers &&
        typeof lastState.upstream_model_tiers === 'object'
      ) {
        upstreamModelTiers = lastState.upstream_model_tiers as Record<string, string>;
      }
      if (
        lastState.model_tiers_repaired &&
        typeof lastState.model_tiers_repaired === 'object'
      ) {
        modelTiersRepaired = lastState.model_tiers_repaired as Record<
          string,
          MemoryModelRepair
        >;
      }
    } catch {
      lastState = null;
    }
  }

  return {
    bootstrapping: Boolean(activeBootstrap),
    progress: readRawProgress(),
    ladybugHealthy,
    ladybugHealth,
    codebaseMemoryInstalled,
    codebaseMemoryVersion,
    opencodeInstalled,
    opencodeVersion,
    opencodeFreeModels,
    modelTiers,
    upstreamModelTiers,
    modelTiersRepaired,
    lastState,
  };
}
