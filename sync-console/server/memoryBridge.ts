import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  buildMemoryOpEventKey,
  getActiveNeonProjectId,
  getNeonPostgresVersion,
  getSyncNeonReadPool,
  listMemoryOpEventsFromDb,
  syncMemoryLessonsWithDb,
  upsertMemoryLessonInDb,
  upsertMemoryOpEventsInDb,
  type MemoryLessonRecord,
} from './neonDb.ts';
import { getDbosSdkVersion } from './sessionDbos.ts';

const execFileAsync = promisify(execFile);

const ROOT_DIR = process.cwd();
const BOOTSTRAP_SCRIPT = path.join(ROOT_DIR, 'scripts', 'memory', 'bootstrap_memory.py');
const MEM_ROOT = process.env.EXONOVEL_MEMORY_ROOT || '/root/.exonovel-memory';
const RUNTIME_DIR = path.join(MEM_ROOT, 'runtime');
const STATE_FILE = path.join(RUNTIME_DIR, 'state.json');
const PROGRESS_FILE = path.join(RUNTIME_DIR, 'progress.json');
const BOOTSTRAP_LOG = path.join(MEM_ROOT, 'logs', 'bootstrap.log');
const CBM_CACHE_DIR = '/root/.cache/codebase-memory-mcp';
const CBM_ACTIVITY_DB = path.join(CBM_CACHE_DIR, 'activity.db');
const LADYBUG_PORT = Number(process.env.LADYBUG_PORT || 3177);
const LADYBUG_HOST = process.env.LADYBUG_HOST || '127.0.0.1';
const DEFAULT_EXOFACTORY_URL = 'https://exofactory.exosystems.net';
let cachedActivePoolLabel: { projectId: string; label: string | null } | null = null;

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
  'README.md',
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

export interface DecisionModelState {
  ok: boolean;
  ready: boolean;
  filesPresent?: boolean;
  authRequired?: boolean;
  model: string;
  upstream?: string;
  params?: string;
  license?: string;
  backend?: string;
  onnxruntimeVersion?: string | null;
  endpoint?: string;
  warmMs?: number | null;
  error?: string | null;
}

export interface MemoryToolBrandInfo {
  brand: string;
  version: string | null;
  detail?: string;
}

export interface MemoryToolVersions {
  docsGraph: MemoryToolBrandInfo;
  symbolGraph: MemoryToolBrandInfo;
  decisionClassifier: MemoryToolBrandInfo;
  codingCli: MemoryToolBrandInfo;
  lessonsDb: MemoryToolBrandInfo;
  dbosSdk: MemoryToolBrandInfo;
}

export interface MemoryBridgeStatus {
  bootstrapping: boolean;
  progress: MemoryProgressPayload;
  ladybugHealthy: boolean;
  ladybugHealth: Record<string, unknown> | null;
  decisionHealthy: boolean;
  decisionHealth: DecisionModelState | null;
  codebaseMemoryInstalled: boolean;
  codebaseMemoryVersion: string | null;
  opencodeInstalled: boolean;
  opencodeVersion: string | null;
  opencodeFreeModels: string[];
  modelTiers: Record<string, string>;
  upstreamModelTiers: Record<string, string>;
  modelTiersRepaired: Record<string, MemoryModelRepair>;
  toolVersions: MemoryToolVersions;
  lastState: Record<string, unknown> | null;
}

export interface MemoryCrateNode {
  name: string;
  path: string;
  layer: string;
  browserFree: boolean;
  responsibility: string;
  status: 'planned' | 'written' | 'verified';
  astFiles?: number;
  astNodes?: number;
  astEdges?: number;
}

export interface MemoryDocNode {
  path: string;
  kind: string;
  title: string;
  status: string;
  excerpt: string;
  hasImages?: boolean;
  imageCount?: number;
}

export interface MemoryGraphPayload {
  ok: boolean;
  crates: MemoryCrateNode[];
  dependsOn: Array<{ from: string; to: string }>;
  mapsFrom: Array<{ crate: string; upstream: string; summary: string }>;
  governs: Array<{ doc: string; title: string; kind: string; crate: string }>;
  referencesDoc: Array<{ from: string; to: string }>;
  lessons: MemoryLessonRecord[];
  docs: MemoryDocNode[];
  neonLessonSync?: {
    neonAvailable: boolean;
    totalCount: number;
    pushedToDb: number;
    pulledFromDb: number;
  };
  error?: string;
}

export interface McpActivityEvent {
  id: string;
  server: string;
  ts: string;
  op: string;
  target: string;
  status: string;
  durationMs: number;
  detail?: string;
  toolBrand?: string | null;
  toolVersion?: string | null;
}

export interface McpServerActivity {
  name: string;
  operationalLabel: string;
  shortLabel: string;
  brandName: string;
  brandVersion: string | null;
  hoverTooltip: string;
  status: string;
  stateLabel: string;
  role: string;
  transport: string;
  scopeLabel: string;
  scopeValue: string;
  activeOp: { id: number | string; op: string; target: string; startedAt: string } | null;
  lastEvent: McpActivityEvent | null;
  indexedRepos?: string[];
  recentEvents: McpActivityEvent[];
}

export interface CodebaseRepoStats {
  name: string;
  files: number;
  nodes: number;
  edges: number;
  vectors: number;
  nodeLabels: Array<{ label: string; count: number }>;
  edgeTypes: Array<{ type: string; count: number }>;
}

export interface ModuleCoverageItem {
  name: string;
  status: 'planned' | 'written' | 'verified';
  governsDocs: number;
  upstreamRefs: number;
  astFiles: number;
  astNodes: number;
  astEdges: number;
}

export interface RetrievalMetrics {
  totalMemoryCalls: number;
  successfulCalls: number;
  failedCalls: number;
  hitRatePct: number | null;
  decisionCalls: number;
  decisionAvgMs: number | null;
  avgLookupMs: number | null;
}

export interface MemoryActivityPayload {
  ok: boolean;
  checkedAt: string;
  servers: McpServerActivity[];
  events: McpActivityEvent[];
  codebaseStats: CodebaseRepoStats[];
  moduleCoverage: ModuleCoverageItem[];
  retrievalMetrics: RetrievalMetrics;
  decisionHealth: DecisionModelState | null;
  toolVersions: MemoryToolVersions;
}

let activeBootstrap: Promise<void> | null = null;
let queuedReason: string | null = null;
let refreshInFlight = false;
const LESSON_SYNC_THROTTLE_MS = 60_000;
let lastLessonSyncAtMs = 0;
let lastLessonSyncResult: {
  neonAvailable: boolean;
  totalCount: number;
  writtenToDisk: boolean;
  pushedToDb: number;
  pulledFromDb: number;
  lessons: MemoryLessonRecord[];
} | null = null;
let lessonSyncInFlight: Promise<{
  neonAvailable: boolean;
  totalCount: number;
  writtenToDisk: boolean;
  pushedToDb: number;
  pulledFromDb: number;
  lessons: MemoryLessonRecord[];
}> | null = null;

export function __resetLessonSyncThrottleForTests(): void {
  lastLessonSyncAtMs = 0;
  lastLessonSyncResult = null;
  lessonSyncInFlight = null;
}
let fsWatchersStarted = false;
let localChangeDebounce: NodeJS.Timeout | null = null;
const activeWatchers: fs.FSWatcher[] = [];
const progressListeners = new Set<(progress: MemoryProgressPayload) => void>();
let lastEmittedProgressSignature = '';

function readRawProgress(): MemoryProgressPayload {
  if (fs.existsSync(PROGRESS_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8')) as Record<string, unknown>;
      const phase = typeof parsed.phase === 'string' ? parsed.phase : 'ready';
      const percent =
        typeof parsed.percent === 'number'
          ? Math.max(0, Math.min(100, Math.round(parsed.percent)))
          : 100;
      const parsedActive =
        Boolean(parsed.active) && phase !== 'ready' && phase !== 'idle' && percent < 100;
      return {
        active: parsedActive,
        percent,
        phase,
        description:
          typeof parsed.description === 'string'
            ? parsed.description
            : 'Docs Graph, Symbol Graph, Assistant Tiers & Decision Classifier ready',
        reason: typeof parsed.reason === 'string' ? parsed.reason : 'startup',
        updatedAt: typeof parsed.updated_at === 'string' ? parsed.updated_at : null,
        error: typeof parsed.error === 'string' ? parsed.error : null,
      };
    } catch {
      // Ignore partial read during atomic rename
    }
  }

  const ready =
    fs.existsSync('/usr/local/bin/codebase-memory-mcp') &&
    fs.existsSync('/usr/local/bin/opencode') &&
    fs.existsSync(STATE_FILE);

  return {
    active: false,
    percent: ready ? 100 : 0,
    phase: ready ? 'ready' : 'idle',
    description: ready
      ? 'Docs Graph, Symbol Graph, Assistant Tiers & Decision Classifier ready'
      : 'Waiting for runtime verification',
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

export async function reconcileMemoryLessons(triggerLadybugSync = false): Promise<{
  neonAvailable: boolean;
  totalCount: number;
  writtenToDisk: boolean;
  pushedToDb: number;
  pulledFromDb: number;
  lessons: MemoryLessonRecord[];
}> {
  if (
    !triggerLadybugSync &&
    lastLessonSyncResult &&
    lastLessonSyncResult.neonAvailable &&
    Date.now() - lastLessonSyncAtMs < LESSON_SYNC_THROTTLE_MS
  ) {
    return {
      ...lastLessonSyncResult,
      writtenToDisk: false,
      pushedToDb: 0,
      pulledFromDb: 0,
    };
  }
  if (lessonSyncInFlight) {
    return lessonSyncInFlight;
  }
  lessonSyncInFlight = (async () => {
    const result = await syncMemoryLessonsWithDb(ROOT_DIR);
    lastLessonSyncAtMs = Date.now();
    lastLessonSyncResult = result;
    if (
      result.writtenToDisk ||
      result.pulledFromDb > 0 ||
      result.pushedToDb > 0 ||
      triggerLadybugSync
    ) {
      try {
        await fetch(`http://${LADYBUG_HOST}:${LADYBUG_PORT}/sync`, {
          method: 'POST',
          signal: AbortSignal.timeout(6000),
        });
      } catch {
        // LadybugDB might still be warming during initial startup
      }
    }
    return result;
  })().finally(() => {
    lessonSyncInFlight = null;
  });
  return lessonSyncInFlight;
}

export async function addOrUpdateMemoryLesson(input: {
  id: string;
  category: string;
  summary: string;
  status?: string;
}): Promise<{
  ok: boolean;
  lesson: MemoryLessonRecord;
  neonAvailable: boolean;
  totalCount: number;
  ladybugSynced: boolean;
}> {
  const cleanId = input.id
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  const cleanCategory = input.category.trim().toLowerCase().slice(0, 40) || 'general';
  const cleanSummary = input.summary.trim();
  const cleanStatus = (input.status || 'verified').trim().toLowerCase().slice(0, 32) || 'verified';

  if (!cleanId) {
    throw new Error('Lesson ID is required (lowercase letters, numbers, hyphens).');
  }
  if (!cleanSummary) {
    throw new Error('Lesson summary is required.');
  }

  const nowIso = new Date().toISOString();
  const lesson: MemoryLessonRecord = {
    id: cleanId,
    category: cleanCategory,
    summary: cleanSummary,
    status: cleanStatus,
    created_at: nowIso.slice(0, 10),
    updated_at: nowIso,
  };

  await upsertMemoryLessonInDb(lesson).catch((err) => {
    console.warn('[memory-bridge] failed writing lesson to Neon:', err);
  });

  // Update local JSON directly so offline mode & Git stay current too
  lastLessonSyncAtMs = 0;
  const syncState = await syncMemoryLessonsWithDb(ROOT_DIR);
  lastLessonSyncAtMs = Date.now();
  lastLessonSyncResult = syncState;
  const existsInMerged = syncState.lessons.some((l) => l.id === cleanId);
  if (!existsInMerged) {
    const lessonsPath = path.join(ROOT_DIR, 'docs', 'memory-lessons.json');
    let arr: MemoryLessonRecord[] = [];
    if (fs.existsSync(lessonsPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(lessonsPath, 'utf8'));
        if (Array.isArray(parsed)) arr = parsed as MemoryLessonRecord[];
      } catch {
        arr = [];
      }
    }
    arr.push(lesson);
    fs.mkdirSync(path.dirname(lessonsPath), { recursive: true });
    fs.writeFileSync(lessonsPath, `${JSON.stringify(arr, null, 2)}\n`, 'utf8');
  }

  let ladybugSynced = false;
  try {
    const res = await fetch(`http://${LADYBUG_HOST}:${LADYBUG_PORT}/sync`, {
      method: 'POST',
      signal: AbortSignal.timeout(6000),
    });
    ladybugSynced = res.ok;
  } catch {
    ladybugSynced = false;
  }

  return {
    ok: true,
    lesson,
    neonAvailable: syncState.neonAvailable,
    totalCount: existsInMerged ? syncState.totalCount : syncState.totalCount + 1,
    ladybugSynced,
  };
}

function runBootstrap(modeArgs: string[], reason = 'startup'): Promise<void> {
  if (activeBootstrap) {
    if (queuedReason !== reason) {
      queuedReason = reason;
    }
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
      activeSweep = setInterval(() => {
        emitProgressSnapshot();
      }, 400);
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
    emitProgressSnapshot(false);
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
    normalized.includes('test-results/') ||
    normalized.includes('playwright-report/') ||
    normalized.includes('.vite/') ||
    normalized.includes('.aistudio/') ||
    normalized.includes('.local/') ||
    normalized.includes('.git/') ||
    normalized.includes('__pycache__/') ||
    normalized.endsWith('.pyc') ||
    normalized.endsWith('.tmp') ||
    normalized.endsWith('.swp') ||
    normalized.endsWith('~')
  );
}

function scheduleLocalWorkspaceCheck(changedRel: string): void {
  if (shouldIgnoreLocalPath(changedRel)) return;
  if (localChangeDebounce) {
    clearTimeout(localChangeDebounce);
  }
  const normalized = changedRel.replace(/\\/g, '/');
  localChangeDebounce = setTimeout(() => {
    localChangeDebounce = null;
    if (normalized.endsWith('memory-lessons.json')) {
      void reconcileMemoryLessons(true).catch(() => {});
    }
    void checkMemoryIfChanged('local-file-change');
  }, 2500);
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
      // Non-fatal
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

const OPENCODE_SYNC_SCRIPT = path.join(ROOT_DIR, 'scripts', 'memory', 'opencode_sqlite_sync.py');

export function ensureAndFlushOpencodeSync(): void {
  if (!fs.existsSync(OPENCODE_SYNC_SCRIPT)) return;
  const child = spawn('python3', [OPENCODE_SYNC_SCRIPT, 'ensure-and-flush', '--quiet'], {
    cwd: ROOT_DIR,
    env: { ...process.env },
    stdio: 'ignore',
    detached: false,
  });
  child.on('error', () => {
    // Non-fatal startup sync failure
  });
}

export function checkMemoryIfChanged(reason = 'event'): Promise<void> {
  return runBootstrap(['--if-changed', '--no-block-errors'], reason);
}

export function startMemoryBridge(): Promise<void> {
  startLocalFsWatchers();
  void reconcileMemoryLessons(false).catch(() => {});
  ensureAndFlushOpencodeSync();
  return checkMemoryIfChanged('startup');
}

export async function triggerMemoryRefresh(reason = 'workspace-update'): Promise<{
  ok: boolean;
  reason: string;
  ladybugSynced: boolean;
  codeIndexed: boolean;
  lessonsSynced: number;
}> {
  if (activeBootstrap) {
    await activeBootstrap;
  }
  if (refreshInFlight) {
    return { ok: true, reason, ladybugSynced: false, codeIndexed: false, lessonsSynced: 0 };
  }
  refreshInFlight = true;
  let ladybugSynced = false;
  let codeIndexed = false;
  let lessonsSynced = 0;
  try {
    const lessonMerge = await reconcileMemoryLessons(false).catch(() => ({
      totalCount: 0,
    }));
    lessonsSynced = lessonMerge.totalCount;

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
    return { ok: true, reason, ladybugSynced, codeIndexed, lessonsSynced };
  } finally {
    refreshInFlight = false;
  }
}

export function getDecisionGatewayBaseUrl(): string {
  const raw = (process.env.EXOFACTORY_URL || DEFAULT_EXOFACTORY_URL).trim();
  return (raw || DEFAULT_EXOFACTORY_URL).replace(/\/+$/, '');
}

export function getDecisionInferenceToken(): string {
  return (process.env.EXOFACTORY_INFERENCE_TOKEN || '').trim();
}

function buildDecisionGatewayHeaders(includeJsonContentType = false): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const token = getDecisionInferenceToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function formatGatewayHostLabel(baseUrl: string): string {
  try {
    return new URL(baseUrl).host || baseUrl;
  } catch {
    return baseUrl;
  }
}

export async function fetchDecisionHealth(): Promise<DecisionModelState> {
  const baseUrl = getDecisionGatewayBaseUrl();
  const baseFallback: DecisionModelState = {
    ok: false,
    ready: false,
    model: 'remote/julia-1-onnx',
    upstream: 'SupersonicLabs/Julia-1-ONNX',
    params: '144.3M',
    license: 'Apache-2.0',
    backend: 'onnxruntime-cpu',
    endpoint: baseUrl,
  };
  try {
    const res = await fetch(`${baseUrl}/api/decision/health`, {
      headers: buildDecisionGatewayHeaders(false),
      signal: AbortSignal.timeout(3500),
    });
    if (res.status === 401 || res.status === 403) {
      return {
        ...baseFallback,
        authRequired: true,
        error: getDecisionInferenceToken()
          ? 'ExoFactory inference token rejected'
          : 'ExoFactory inference token required',
      };
    }
    if (res.ok) {
      const payload = (await res.json()) as Partial<DecisionModelState>;
      return {
        ...baseFallback,
        ...payload,
        endpoint: baseUrl,
      };
    }
    return {
      ...baseFallback,
      error: `Gateway returned HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ...baseFallback,
      error: err instanceof Error ? err.message : 'Remote decision gateway unreachable',
    };
  }
}

function readInstalledVenvPackageVersion(venvDir: string, packageName: string): string | null {
  try {
    const libDir = path.join(venvDir, 'lib');
    if (!fs.existsSync(libDir)) return null;
    const pyDirs = fs.readdirSync(libDir).filter((d) => d.startsWith('python'));
    const normalizedPkg = packageName.toLowerCase().replace(/-/g, '_');
    for (const pyDir of pyDirs) {
      const siteDir = path.join(libDir, pyDir, 'site-packages');
      if (!fs.existsSync(siteDir)) continue;
      for (const entry of fs.readdirSync(siteDir)) {
        const lower = entry.toLowerCase();
        if (lower.startsWith(`${normalizedPkg}-`) && lower.endsWith('.dist-info')) {
          const metaPath = path.join(siteDir, entry, 'METADATA');
          if (fs.existsSync(metaPath)) {
            const raw = fs.readFileSync(metaPath, 'utf8');
            const m = raw.match(/^Version:\s*([^\r\n]+)/m);
            if (m?.[1]) return m[1].trim();
          }
        }
      }
    }
  } catch {
    // Non-fatal fallback
  }
  return null;
}

function normalizeSemverLabel(raw: string | null | undefined, binaryPrefix?: string): string | null {
  if (!raw) return null;
  let cleaned = raw.trim();
  if (binaryPrefix) {
    cleaned = cleaned.replace(new RegExp(`^${binaryPrefix}\\s*`, 'i'), '').trim();
  }
  if (!cleaned) return null;
  return cleaned.startsWith('v') ? cleaned : `v${cleaned}`;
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

  const decisionHealth = await fetchDecisionHealth();
  const decisionHealthy = Boolean(decisionHealth?.ok && decisionHealth?.ready);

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

  const ladybugPkgVersion = readInstalledVenvPackageVersion(path.join(MEM_ROOT, 'ladybug-venv'), 'ladybug');
  const pgPkgVersion = (() => {
    try {
      const pkgPath = path.join(ROOT_DIR, 'node_modules', 'pg', 'package.json');
      if (fs.existsSync(pkgPath)) {
        const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
        return parsed.version ? `v${parsed.version}` : null;
      }
    } catch {
      // Ignore
    }
    return null;
  })();

  const pgServerInfo = await getNeonPostgresVersion();
  const pgServerVersionShort = pgServerInfo?.serverVersion
    ? `v${pgServerInfo.serverVersion.trim().split(/\s+/)[0]}`
    : null;

  const remoteOrtVersion = normalizeSemverLabel(decisionHealth?.onnxruntimeVersion || null);
  const toolVersions: MemoryToolVersions = {
    docsGraph: {
      brand: 'LadybugDB',
      version: normalizeSemverLabel(ladybugPkgVersion),
      detail: 'Embedded Cypher & BM25 graph database',
    },
    symbolGraph: {
      brand: 'codebase-memory-mcp',
      version: normalizeSemverLabel(codebaseMemoryVersion, 'codebase-memory-mcp'),
      detail: 'AST & call-graph index binary',
    },
    decisionClassifier: {
      brand: decisionHealth?.upstream || 'SupersonicLabs/Julia-1-ONNX',
      version: remoteOrtVersion,
      detail: `${decisionHealth?.params || '144.3M'} remote classifier · Model Worker via ExoFactory Gateway`,
    },
    codingCli: {
      brand: 'OpenCode',
      version: normalizeSemverLabel(opencodeVersion, 'opencode'),
      detail: 'Free-tier coding assistant runner',
    },
    lessonsDb: await (async () => {
      const activeProj = getActiveNeonProjectId();
      let poolLabel: string | null = null;
      if (activeProj && pgServerVersionShort) {
        if (cachedActivePoolLabel?.projectId === activeProj) {
          poolLabel = cachedActivePoolLabel.label;
        } else {
          try {
            const rPool = await getSyncNeonReadPool();
            if (rPool) {
              const lblRes = await rPool.query<{ label: string }>(
                `SELECT label FROM sync_console.provider_pool WHERE metadata->>'projectId' = $1 LIMIT 1`,
                [activeProj]
              );
              poolLabel = lblRes.rows[0]?.label?.trim() || null;
              cachedActivePoolLabel = { projectId: activeProj, label: poolLabel };
            }
          } catch {
            poolLabel = null;
          }
        }
      }
      const brandLabel = poolLabel
        ? poolLabel
        : activeProj
          ? activeProj
          : pgServerVersionShort
            ? 'PostgreSQL'
            : 'Not connected';
      return {
        brand: brandLabel,
        version: pgServerVersionShort,
        detail: [
          activeProj ? `Project ${activeProj}` : null,
          pgPkgVersion ? `pg connector ${pgPkgVersion}` : null,
          'sync_console.memory_lessons',
        ]
          .filter(Boolean)
          .join(' · '),
      };
    })(),
    dbosSdk: {
      brand: 'DBOS SDK',
      version: normalizeSemverLabel(getDbosSdkVersion()),
      detail: 'Durable workflow runtime (dbos.workflow_status)',
    },
  };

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
    decisionHealthy,
    decisionHealth,
    codebaseMemoryInstalled,
    codebaseMemoryVersion,
    opencodeInstalled,
    opencodeVersion,
    opencodeFreeModels,
    modelTiers,
    upstreamModelTiers,
    modelTiersRepaired,
    toolVersions,
    lastState,
  };
}

function findPrimaryCodebaseDb(): string | null {
  if (!fs.existsSync(CBM_CACHE_DIR)) return null;
  try {
    const candidates = fs
      .readdirSync(CBM_CACHE_DIR)
      .filter(
        (name) =>
          name.endsWith('.db') &&
          name !== 'activity.db' &&
          name !== '_config.db' &&
          fs.statSync(path.join(CBM_CACHE_DIR, name)).isFile()
      )
      .sort((a, b) => {
        if (a === 'app-applet.db') return -1;
        if (b === 'app-applet.db') return 1;
        return a.localeCompare(b);
      });
    return candidates[0] ? path.join(CBM_CACHE_DIR, candidates[0]) : null;
  } catch {
    return null;
  }
}

export type MemoryTimeWindowKey = '1h' | '24h' | '7d' | '30d' | 'all';

export function resolveTimeWindowSinceIso(
  windowKey?: string | null,
  nowMs: number = Date.now()
): string | null {
  switch (windowKey) {
    case '1h':
      return new Date(nowMs - 60 * 60 * 1000).toISOString();
    case '24h':
      return new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();
    case '7d':
      return new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();
    case '30d':
      return new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString();
    case 'all':
    default:
      return null;
  }
}

function eventWithinSinceIso(ts: string | null | undefined, sinceIso: string | null): boolean {
  if (!sinceIso) return true;
  if (!ts) return false;
  const evMs = Date.parse(ts);
  const sinceMs = Date.parse(sinceIso);
  if (Number.isNaN(evMs) || Number.isNaN(sinceMs)) {
    return ts >= sinceIso;
  }
  return evMs >= sinceMs;
}

const HEALTHY_OP_STATUSES = new Set([
  'ok',
  'indexed',
  'success',
  'succeeded',
  'ready',
  'healthy',
  'pass',
  'passed',
  'completed',
  'done',
  'cached',
]);

const FAILED_OP_STATUSES = new Set([
  'error',
  'err',
  'fail',
  'failed',
  'failure',
  'timeout',
  'timed_out',
  'denied',
  'rejected',
  'fatal',
  'critical',
  'crash',
  'crashed',
  'unavailable',
  'aborted',
]);

export function isHealthyOpStatus(status?: string | null): boolean {
  return HEALTHY_OP_STATUSES.has((status || '').trim().toLowerCase());
}

export function isFailedOpStatus(status?: string | null): boolean {
  const normalized = (status || '').trim().toLowerCase();
  if (!normalized) return false;
  return FAILED_OP_STATUSES.has(normalized) || (!isHealthyOpStatus(normalized) && normalized.includes('err'));
}

function parseLogfmtFields(raw: string): Record<string, string> {
  const fields: Record<string, string> = {};
  const tokenRe = /([A-Za-z0-9_.-]+)=("([^"]*)"|[^\s]+)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(raw)) !== null) {
    fields[match[1]] = match[3] !== undefined ? match[3] : match[2];
  }
  return fields;
}

export function formatCodebaseMemoryDetail(
  rawDetail?: string | null,
  fallbackOp?: string | null,
  fallbackTarget?: string | null
): string {
  const text = (rawDetail || '').trim();
  if (!text) return '';

  // Leave already formatted plain-English strings untouched
  const looksLikeRawSlog =
    /\blevel=[^\s]+/.test(text) ||
    /^(daemon\.index\.result|mcp\.request|daemon\.start|watcher\.start|index\.repo|cli\.command):/.test(
      text
    );
  if (!looksLikeRawSlog) {
    return text;
  }

  const colonIdx = text.indexOf(':');
  const sourcePrefix = colonIdx > 0 && !text.slice(0, colonIdx).includes('=')
    ? text.slice(0, colonIdx).trim()
    : '';
  const body = sourcePrefix ? text.slice(colonIdx + 1).trim() : text;
  const fields = parseLogfmtFields(body);
  const source = sourcePrefix || fields.msg || (fallbackOp || '').trim();
  const project = fields.project || (fallbackTarget || '').trim() || 'workspace';
  const wsPath = fields.path || '';
  const status = (fields.status || '').trim().toLowerCase();
  const durMs = fields.duration_ms;

  if (source === 'daemon.index.result' || source === 'index.repo' || source === 'index_repository') {
    const pathPart = wsPath ? ` (${wsPath})` : '';
    const metrics: string[] = [];
    if (fields.files) metrics.push(`${fields.files} files`);
    if (fields.nodes) metrics.push(`${fields.nodes} nodes`);
    if (fields.edges) metrics.push(`${fields.edges} edges`);
    const statsPart = metrics.length > 0 ? ` — ${metrics.join(', ')}` : '';
    if (!status || status === 'indexed' || status === 'ok' || status === 'success' || status === 'completed') {
      return `Indexed workspace source graph for ${project}${pathPart}${statsPart}`;
    }
    if (isFailedOpStatus(status) || fields.error) {
      const errDetail = fields.error ? `: ${fields.error}` : ` (status: ${status})`;
      return `Source graph indexing failed for ${project}${pathPart}${errDetail}`;
    }
    return `Source graph index status '${status}' for ${project}${pathPart}${statsPart}`;
  }

  if (source === 'mcp.request') {
    const method = fields.method || fallbackOp || 'request';
    const toolName = fields.tool;
    const subject = toolName ? `Tool ${toolName}` : `MCP ${method}`;
    const outcomeVerb =
      fields.timed_out === 'true'
        ? 'timed out'
        : fields.cancelled === 'true'
          ? 'was cancelled'
          : isFailedOpStatus(status)
            ? 'failed'
            : 'completed';
    const durSuffix = durMs !== undefined ? ` in ${durMs}ms` : '';
    return `${subject} ${outcomeVerb}${durSuffix} (JSON-RPC ${method})`;
  }

  if (source === 'daemon.start') {
    const details: string[] = [];
    if (fields.version) details.push(`v${fields.version}`);
    if (fields.pid) details.push(`PID ${fields.pid}`);
    if (fields.memory_budget_bytes && Number.isFinite(Number(fields.memory_budget_bytes))) {
      const mb = Math.round(Number(fields.memory_budget_bytes) / (1024 * 1024));
      if (mb > 0) details.push(`${mb} MB budget`);
    }
    return `Started symbol graph daemon${details.length ? ` (${details.join(', ')})` : ''}`;
  }

  if (source === 'watcher.start') {
    const interval = fields.interval_ms ? ` (${fields.interval_ms} polling)` : '';
    return `Started workspace file watcher${interval}`;
  }

  const remaining = Object.entries(fields)
    .filter(([k]) => k !== 'level' && k !== 'msg')
    .map(([k, v]) => `${k}=${v}`);
  if (remaining.length > 0) {
    return `${source || 'event'}: ${remaining.join(', ')}`;
  }
  return text;
}

function normalizeActivityEvent(ev: McpActivityEvent): McpActivityEvent {
  if (ev.server !== 'codebase-memory') return ev;
  const formattedDetail = formatCodebaseMemoryDetail(ev.detail, ev.op, ev.target);
  return formattedDetail && formattedDetail !== ev.detail
    ? { ...ev, detail: formattedDetail }
    : ev;
}

export function resolveToolProvenanceForServer(
  server: string,
  tv?: MemoryToolVersions | null
): { toolBrand: string | null; toolVersion: string | null } {
  if (!tv) return { toolBrand: null, toolVersion: null };
  if (server === 'ladybug-memory') {
    return { toolBrand: tv.docsGraph.brand || null, toolVersion: tv.docsGraph.version || null };
  }
  if (server === 'codebase-memory') {
    return { toolBrand: tv.symbolGraph.brand || null, toolVersion: tv.symbolGraph.version || null };
  }
  if (server === 'decision-model') {
    return {
      toolBrand: tv.decisionClassifier.brand || null,
      toolVersion: tv.decisionClassifier.version
        ? `ONNX Runtime ${tv.decisionClassifier.version}`
        : null,
    };
  }
  if (server === 'opencode') {
    return { toolBrand: tv.codingCli.brand || null, toolVersion: tv.codingCli.version || null };
  }
  return { toolBrand: null, toolVersion: null };
}

function attachToolProvenance(ev: McpActivityEvent, tv?: MemoryToolVersions | null): McpActivityEvent {
  if (ev.toolBrand && ev.toolVersion) return ev;
  const fallback = resolveToolProvenanceForServer(ev.server, tv);
  return {
    ...ev,
    toolBrand: ev.toolBrand ?? fallback.toolBrand,
    toolVersion: ev.toolVersion ?? fallback.toolVersion,
  };
}

export function collapseLegacyMirrorPairs(events: McpActivityEvent[]): McpActivityEvent[] {
  const dropIndices = new Set<number>();
  for (let i = 0; i < events.length; i++) {
    if (dropIndices.has(i)) continue;
    const a = events[i];
    const tsA = Date.parse(a.ts || '');
    if (Number.isNaN(tsA)) continue;

    for (let j = i + 1; j < events.length; j++) {
      if (dropIndices.has(j)) continue;
      const b = events[j];
      const tsB = Date.parse(b.ts || '');
      if (Number.isNaN(tsB) || Math.abs(tsA - tsB) > 250) {
        if (!Number.isNaN(tsB) && tsA - tsB > 250) break;
        continue;
      }
      if (a.server !== b.server) continue;

      // Pair 1: legacy decision-model client "decide" + server "http:/decide" ("1 result(s)")
      if (a.server === 'decision-model') {
        const isClientA = a.op === 'decide' && a.target !== '1 result(s)' && !/^\d+\s+result\(s\)$/i.test(a.target);
        const isServerB = b.op === 'http:/decide' && /^\d+\s+result\(s\)$/i.test((b.target || '').trim());
        const isClientB = b.op === 'decide' && b.target !== '1 result(s)' && !/^\d+\s+result\(s\)$/i.test(b.target);
        const isServerA = a.op === 'http:/decide' && /^\d+\s+result\(s\)$/i.test((a.target || '').trim());
        if ((isClientA && isServerB) || (isClientB && isServerA)) {
          const client = isClientA ? a : b;
          const server = isClientA ? b : a;
          const dropIdx = isClientA ? j : i;
          const keepIdx = isClientA ? i : j;
          const serverDetail =
            server.detail && server.detail !== 'local/julia-1-onnx' ? server.detail : undefined;
          events[keepIdx] = {
            ...client,
            detail: client.detail || serverDetail,
            toolBrand: client.toolBrand ?? server.toolBrand ?? 'SupersonicLabs/Julia-1-ONNX',
            toolVersion: client.toolVersion ?? server.toolVersion ?? null,
          };
          dropIndices.add(dropIdx);
          if (dropIdx === i) break;
          continue;
        }
      }

      // Pair 2: identical server + op + target client/server pair within 250ms where one lacks detail
      if (a.op === b.op && a.target === b.target && a.status === b.status) {
        const detailA = (a.detail || '').trim();
        const detailB = (b.detail || '').trim();
        if (detailA && !detailB) {
          events[i] = {
            ...a,
            toolBrand: a.toolBrand ?? b.toolBrand,
            toolVersion: a.toolVersion ?? b.toolVersion,
          };
          dropIndices.add(j);
        } else if (detailB && !detailA) {
          events[j] = {
            ...b,
            toolBrand: b.toolBrand ?? a.toolBrand,
            toolVersion: b.toolVersion ?? a.toolVersion,
          };
          dropIndices.add(i);
          break;
        }
      }
    }
  }
  return events.filter((_, idx) => !dropIndices.has(idx));
}

async function readCodebaseMemoryActivity(sinceIso?: string | null): Promise<McpActivityEvent[]> {
  if (!fs.existsSync(CBM_ACTIVITY_DB)) return [];
  const pyScript = `
import json, re, sqlite3, sys
since_iso = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] else ""
try:
    con = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True, timeout=1.0)
    if since_iso:
        rows = con.execute(
            "SELECT id, ts, source, message, project FROM daemon_logs WHERE ts >= ? ORDER BY id DESC LIMIT 2000",
            (since_iso,),
        ).fetchall()
    else:
        rows = con.execute(
            "SELECT id, ts, source, message, project FROM daemon_logs ORDER BY id DESC LIMIT 2000"
        ).fetchall()
    out = []
    for row_id, ts, source, msg, proj in rows:
        if source not in ("mcp.request", "daemon.start", "watcher.start", "index.repo", "cli.command", "daemon.index.result"):
            continue
        method_m = re.search(r"method=([^\\s]+)", msg or "")
        tool_m = re.search(r"tool=([^\\s]+)", msg or "")
        status_m = re.search(r"status=([^\\s]+)", msg or "")
        dur_m = re.search(r"duration_ms=([0-9]+)", msg or "")
        raw_method = method_m.group(1) if method_m else ("index_repository" if source == "daemon.index.result" else source)
        op = tool_m.group(1) if (raw_method == "tools/call" and tool_m) else raw_method
        if op == "server/discover":
            continue
        status = status_m.group(1) if status_m else "ok"
        dur = int(dur_m.group(1)) if dur_m else 0
        target = proj or "app-applet"
        out.append({
            "id": f"cbm-{row_id}",
            "server": "codebase-memory",
            "ts": ts,
            "op": op,
            "target": target,
            "status": status,
            "durationMs": dur,
            "detail": f"{source}: {msg}" if msg else source,
        })
    print(json.dumps(out))
except Exception:
    print("[]")
`;
  try {
    const { stdout } = await execFileAsync(
      'python3',
      ['-c', pyScript, CBM_ACTIVITY_DB, sinceIso || ''],
      { timeout: 2500 }
    );
    const rawEvents = JSON.parse(stdout || '[]') as McpActivityEvent[];
    return rawEvents.map((ev) => normalizeActivityEvent(ev));
  } catch {
    return [];
  }
}

async function readCodebaseRepoAndModuleStats(): Promise<{
  repos: CodebaseRepoStats[];
  perCrate: Record<string, { files: number; nodes: number; edges: number }>;
}> {
  const dbPath = findPrimaryCodebaseDb();
  if (!dbPath) {
    return { repos: [], perCrate: {} };
  }
  const pyScript = `
import json, os, sqlite3, sys
db_path = sys.argv[1]
repos = []
per = {}
cargo_names = {}
try:
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=1.5)
    files = con.execute("SELECT COUNT(*) FROM file_hashes").fetchone()[0]
    nodes = con.execute("SELECT COUNT(*) FROM nodes").fetchone()[0]
    edges = con.execute("SELECT COUNT(*) FROM edges").fetchone()[0]
    vectors = con.execute("SELECT COUNT(*) FROM node_vectors").fetchone()[0]
    node_labels = [
        {"label": r[0] or "Other", "count": int(r[1])}
        for r in con.execute("SELECT label, COUNT(*) c FROM nodes GROUP BY label ORDER BY c DESC LIMIT 6").fetchall()
    ]
    edge_types = [
        {"type": r[0] or "OTHER", "count": int(r[1])}
        for r in con.execute("SELECT type, COUNT(*) c FROM edges GROUP BY type ORDER BY c DESC LIMIT 6").fetchall()
    ]
    ws_name = os.path.basename(os.getcwd()) or "workspace"
    repos.append({
        "name": f"{ws_name} ({os.getcwd()})",
        "files": int(files),
        "nodes": int(nodes),
        "edges": int(edges),
        "vectors": int(vectors),
        "nodeLabels": node_labels,
        "edgeTypes": edge_types,
    })

    def bucket(rel_path):
        if rel_path.startswith("crates/"):
            parts = rel_path.split("/")
            if len(parts) >= 2:
                dir_name = parts[1]
                if dir_name not in cargo_names:
                    pkg_name = dir_name
                    cargo_toml = os.path.join("crates", dir_name, "Cargo.toml")
                    try:
                        with open(cargo_toml, "r", encoding="utf-8") as f:
                            in_pkg = False
                            for raw_line in f:
                                s = raw_line.strip()
                                if s.startswith("["):
                                    in_pkg = (s == "[package]")
                                elif in_pkg and s.startswith("name"):
                                    k, _, v = s.partition("=")
                                    if k.strip() == "name":
                                        pkg_name = v.strip().strip('"').strip("'")
                                        break
                    except Exception:
                        pass
                    cargo_names[dir_name] = pkg_name
                return cargo_names[dir_name]
        elif rel_path.startswith("sync-console/"):
            return "sync-console"
        return None

    for rel_path, in con.execute("SELECT rel_path FROM file_hashes"):
        b = bucket(rel_path or "")
        if b:
            per.setdefault(b, {"files": 0, "nodes": 0, "edges": 0})
            per[b]["files"] += 1
    for fp, cnt in con.execute("SELECT file_path, COUNT(*) FROM nodes GROUP BY file_path"):
        b = bucket(fp or "")
        if b:
            per.setdefault(b, {"files": 0, "nodes": 0, "edges": 0})
            per[b]["nodes"] += int(cnt)
    for fp, cnt in con.execute("SELECT n.file_path, COUNT(*) FROM edges e JOIN nodes n ON e.source_id = n.id GROUP BY n.file_path"):
        b = bucket(fp or "")
        if b:
            per.setdefault(b, {"files": 0, "nodes": 0, "edges": 0})
            per[b]["edges"] += int(cnt)
except Exception:
    pass
print(json.dumps({"repos": repos, "perCrate": per}))
`;
  try {
    const { stdout } = await execFileAsync('python3', ['-c', pyScript, dbPath], {
      timeout: 3000,
    });
    const parsed = JSON.parse(stdout || '{}') as {
      repos?: CodebaseRepoStats[];
      perCrate?: Record<string, { files: number; nodes: number; edges: number }>;
    };
    return {
      repos: parsed.repos || [],
      perCrate: parsed.perCrate || {},
    };
  } catch {
    return { repos: [], perCrate: {} };
  }
}

export function detectDocEmbeddedImages(
  relPath: string,
  baseDir: string = ROOT_DIR
): {
  hasImages: boolean;
  imageCount: number;
} {
  try {
    const clean = relPath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean || clean.includes('..') || clean.includes('\0')) {
      return { hasImages: false, imageCount: 0 };
    }
    if (!clean.endsWith('.md') && !clean.endsWith('.mdx')) {
      return { hasImages: false, imageCount: 0 };
    }
    const resolvedRoot = path.resolve(baseDir);
    const resolvedTarget = path.resolve(resolvedRoot, clean);
    if (
      resolvedTarget !== resolvedRoot &&
      !resolvedTarget.startsWith(resolvedRoot + path.sep)
    ) {
      return { hasImages: false, imageCount: 0 };
    }
    if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isFile()) {
      return { hasImages: false, imageCount: 0 };
    }
    const raw = fs.readFileSync(resolvedTarget, 'utf8');
    // Ignore fenced code blocks and inline backticks so syntax examples do not count as images
    const withoutCode = raw
      .replace(/```[\s\S]*?```/g, '')
      .replace(/~~~[\s\S]*?~~~/g, '')
      .replace(/`[^`\n]+`/g, '');
    const mdImages = withoutCode.match(/!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)/g) || [];
    const htmlImages = withoutCode.match(/<img\b[^>]*\bsrc\s*=\s*['"][^'"]+['"][^>]*>/gi) || [];
    const imageCount = mdImages.length + htmlImages.length;
    return { hasImages: imageCount > 0, imageCount };
  } catch {
    return { hasImages: false, imageCount: 0 };
  }
}

export function isWorkspaceCrateName(crateName: string): boolean {
  return crateName !== 'sync-console';
}

function resolveWorkspaceCrateStatus(
  _crateName: string,
  cratePath: string,
  mainCiGreen?: boolean
): 'planned' | 'written' | 'verified' {
  const absDir = path.join(ROOT_DIR, cratePath);
  const srcDir = path.join(absDir, 'src');
  const hasCode = fs.existsSync(srcDir);
  if (!hasCode) return 'planned';
  if (mainCiGreen) return 'verified';
  return 'written';
}

export async function getMemoryGraphPayload(mainCiGreen?: boolean): Promise<MemoryGraphPayload> {
  const neonSync = await reconcileMemoryLessons(false).catch(() => ({
    neonAvailable: false,
    totalCount: 0,
    writtenToDisk: false,
    pushedToDb: 0,
    pulledFromDb: 0,
    lessons: [] as MemoryLessonRecord[],
  }));

  try {
    const [graphRes, astStats] = await Promise.all([
      fetch(`http://${LADYBUG_HOST}:${LADYBUG_PORT}/graph`, {
        signal: AbortSignal.timeout(3000),
      }),
      readCodebaseRepoAndModuleStats(),
    ]);
    if (!graphRes.ok) {
      throw new Error(`LadybugDB /graph returned HTTP ${graphRes.status}`);
    }
    const raw = (await graphRes.json()) as {
      crates?: Array<{
        name: string;
        path: string;
        layer: string;
        browserFree: boolean;
        responsibility: string;
      }>;
      dependsOn?: Array<{ from: string; to: string }>;
      mapsFrom?: Array<{ crate: string; upstream: string; summary: string }>;
      governs?: Array<{ doc: string; title: string; kind: string; crate: string }>;
      referencesDoc?: Array<{ from: string; to: string }>;
      lessons?: MemoryLessonRecord[];
      docs?: MemoryDocNode[];
    };

    const crates: MemoryCrateNode[] = (raw.crates || [])
      .filter((c) => isWorkspaceCrateName(c.name))
      .map((c) => {
        const ast = astStats.perCrate[c.name] || { files: 0, nodes: 0, edges: 0 };
        return {
          ...c,
          status: resolveWorkspaceCrateStatus(c.name, c.path, mainCiGreen),
          astFiles: ast.files,
          astNodes: ast.nodes,
          astEdges: ast.edges,
        };
      });

    const docsWithImages: MemoryDocNode[] = (raw.docs || []).map((doc) => {
      const imgInfo = detectDocEmbeddedImages(doc.path);
      return {
        ...doc,
        hasImages: imgInfo.hasImages,
        imageCount: imgInfo.imageCount,
      };
    });

    return {
      ok: true,
      crates,
      dependsOn: (raw.dependsOn || []).filter(
        (d) => isWorkspaceCrateName(d.from) && isWorkspaceCrateName(d.to)
      ),
      mapsFrom: (raw.mapsFrom || []).filter((m) => isWorkspaceCrateName(m.crate)),
      governs: (raw.governs || []).filter((g) => isWorkspaceCrateName(g.crate)),
      referencesDoc: raw.referencesDoc || [],
      lessons: neonSync.lessons.length > 0 ? neonSync.lessons : raw.lessons || [],
      docs: docsWithImages,
      neonLessonSync: {
        neonAvailable: neonSync.neonAvailable,
        totalCount: neonSync.totalCount || (raw.lessons?.length ?? 0),
        pushedToDb: neonSync.pushedToDb,
        pulledFromDb: neonSync.pulledFromDb,
      },
    };
  } catch (err) {
    return {
      ok: false,
      crates: [],
      dependsOn: [],
      mapsFrom: [],
      governs: [],
      referencesDoc: [],
      lessons: neonSync.lessons,
      docs: [],
      error: err instanceof Error ? err.message : 'LadybugDB graph unavailable',
    };
  }
}

export type OpIntentBucket = 'reads' | 'writes' | 'decisions' | 'discovery';

export function classifyOpIntent(ev: Pick<McpActivityEvent, 'server' | 'op'>): OpIntentBucket {
  const op = (ev.op || '').toLowerCase();
  if (op.includes('decide')) {
    return 'decisions';
  }
  if (op.includes('record') || op.includes('index') || op.includes('sync')) {
    return 'writes';
  }
  if (op === 'tools/list' || op === 'prompts/list' || op === 'initialize') {
    return 'discovery';
  }
  if (
    op.includes('search') ||
    op.includes('get_') ||
    op.includes('query') ||
    op.includes('trace') ||
    op.includes('impact') ||
    op.includes('list') ||
    op.includes('read')
  ) {
    return 'reads';
  }
  return 'discovery';
}

export function computeRetrievalMetrics(events: McpActivityEvent[]): RetrievalMetrics {
  const memoryCalls = events.filter(
    (e) => e.server === 'ladybug-memory' || e.server === 'codebase-memory'
  );
  const successfulCalls = memoryCalls.filter((e) => !isFailedOpStatus(e.status)).length;
  const failedCalls = memoryCalls.length - successfulCalls;
  const decisionCallsList = events.filter((e) =>
    (e.op || '').toLowerCase().includes('decide')
  );

  return {
    totalMemoryCalls: memoryCalls.length,
    successfulCalls,
    failedCalls,
    hitRatePct:
      memoryCalls.length > 0 ? Math.round((successfulCalls / memoryCalls.length) * 100) : null,
    decisionCalls: decisionCallsList.length,
    decisionAvgMs:
      decisionCallsList.length > 0
        ? Math.round(
            decisionCallsList.reduce((s, e) => s + (e.durationMs || 0), 0) /
              decisionCallsList.length
          )
        : null,
    avgLookupMs:
      memoryCalls.length > 0
        ? Math.round(
            memoryCalls.reduce((s, e) => s + (e.durationMs || 0), 0) / memoryCalls.length
          )
        : null,
  };
}

export async function getMemoryActivityPayload(
  mainCiGreen?: boolean,
  timeWindow: string = 'all'
): Promise<MemoryActivityPayload & { timeWindow: MemoryTimeWindowKey; sinceIso: string | null }> {
  const normalizedWindow: MemoryTimeWindowKey =
    timeWindow === '1h' || timeWindow === '24h' || timeWindow === '7d' || timeWindow === '30d'
      ? timeWindow
      : 'all';
  const sinceIso = resolveTimeWindowSinceIso(normalizedWindow);

  const decisionGatewayBase = getDecisionGatewayBaseUrl();
  const decisionGatewayHost = formatGatewayHostLabel(decisionGatewayBase);

  const [lbAct, cbmEvents, decAct, decisionState, astStats, graphPayload, bridgeStatus] =
    await Promise.all([
      fetch(`http://${LADYBUG_HOST}:${LADYBUG_PORT}/activity`, {
        signal: AbortSignal.timeout(1800),
      })
        .then(async (r) =>
          r.ok
            ? ((await r.json()) as {
                ok: boolean;
                activeOp: McpServerActivity['activeOp'];
                events: McpActivityEvent[];
              })
            : { ok: false, activeOp: null, events: [] }
        )
        .catch(() => ({ ok: false, activeOp: null, events: [] as McpActivityEvent[] })),
      readCodebaseMemoryActivity(sinceIso),
      fetch(`${decisionGatewayBase}/api/decision/activity`, {
        headers: buildDecisionGatewayHeaders(false),
        signal: AbortSignal.timeout(3500),
      })
        .then(async (r) =>
          r.ok
            ? ((await r.json()) as {
                ok: boolean;
                activeOp: McpServerActivity['activeOp'];
                events: McpActivityEvent[];
              })
            : { ok: false, activeOp: null, events: [] }
        )
        .catch(() => ({ ok: false, activeOp: null, events: [] as McpActivityEvent[] })),
      fetchDecisionHealth(),
      readCodebaseRepoAndModuleStats(),
      getMemoryGraphPayload(mainCiGreen),
      getMemoryBridgeStatus(),
    ]);

  const tv = bridgeStatus.toolVersions;
  const rawLiveEvents: McpActivityEvent[] = [
    ...(lbAct.events || []),
    ...(cbmEvents || []),
    ...(decAct.events || []),
  ].map((ev) => attachToolProvenance(ev, tv));
  if (rawLiveEvents.length > 0) {
    await upsertMemoryOpEventsInDb(rawLiveEvents).catch(() => 0);
  }
  const dbEvents = await listMemoryOpEventsFromDb(sinceIso, 2000).catch(
    () => [] as McpActivityEvent[]
  );

  const dedupedByKey = new Map<string, McpActivityEvent>();
  for (const rawEv of [...rawLiveEvents.filter((e) => eventWithinSinceIso(e.ts, sinceIso)), ...dbEvents]) {
    const ev = normalizeActivityEvent(rawEv);
    const key = buildMemoryOpEventKey({
      server: ev.server,
      ts: ev.ts,
      op: ev.op,
      target: ev.target,
    });
    const existing = dedupedByKey.get(key);
    if (!existing) {
      dedupedByKey.set(key, { ...ev, id: ev.id || key });
    } else {
      const nextDetail =
        (!existing.detail && ev.detail) || ((ev.detail?.length || 0) > (existing.detail?.length || 0))
          ? ev.detail
          : existing.detail;
      dedupedByKey.set(key, {
        ...existing,
        detail: nextDetail,
        toolBrand: existing.toolBrand ?? ev.toolBrand,
        toolVersion: existing.toolVersion ?? ev.toolVersion,
      });
    }
  }

  const mergedEvents = collapseLegacyMirrorPairs(
    Array.from(dedupedByKey.values()).sort((a, b) =>
      (b.ts || '').localeCompare(a.ts || '')
    )
  );

  const lbWindowEvents = mergedEvents.filter((e) => e.server === 'ladybug-memory');
  const cbmWindowEvents = mergedEvents.filter((e) => e.server === 'codebase-memory');
  const decWindowEvents = mergedEvents.filter((e) => e.server === 'decision-model');

  const lbHealthy = Boolean(bridgeStatus.ladybugHealthy);
  const cbmReady = bridgeStatus.codebaseMemoryInstalled && astStats.repos.length > 0;
  const decReady = Boolean(decisionState?.ready);

  const docsGraphTooltip = `${tv.docsGraph.brand}${tv.docsGraph.version ? ` ${tv.docsGraph.version}` : ''}`;
  const symbolGraphTooltip = `${tv.symbolGraph.brand}${tv.symbolGraph.version ? ` ${tv.symbolGraph.version}` : ''}`;
  const decisionTooltip = `${tv.decisionClassifier.brand}${tv.decisionClassifier.version ? ` · ONNX Runtime ${tv.decisionClassifier.version}` : ''}`;

  const servers: McpServerActivity[] = [
    {
      name: 'ladybug-memory',
      operationalLabel: 'Architecture & Docs Graph',
      shortLabel: 'docs-graph',
      brandName: tv.docsGraph.brand,
      brandVersion: tv.docsGraph.version,
      hoverTooltip: docsGraphTooltip,
      status: lbHealthy ? 'connected' : 'starting',
      stateLabel: lbAct.activeOp
        ? `Running ${lbAct.activeOp.op} (${lbAct.activeOp.target})`
        : lbHealthy
          ? `Listening on :${LADYBUG_PORT} (/mcp & /sse)`
          : 'Starting daemon',
      role: 'Embedded relationship graph and full-text search index tracking workspace crates, architecture decisions, end-user guides, skills, and cross-account lessons.',
      transport: `Streamable HTTP (/mcp/) & SSE (/sse) on 127.0.0.1:${LADYBUG_PORT}`,
      scopeLabel: 'Indexed Knowledge Scope',
      scopeValue: `${graphPayload.crates.length} modules · ${graphPayload.docs.length} docs · ${graphPayload.lessons.length} cross-account lessons`,
      activeOp: lbAct.activeOp,
      lastEvent: lbWindowEvents[0] ?? (normalizedWindow === 'all' ? lbAct.events[0] ?? null : null),
      recentEvents: lbWindowEvents,
    },
    {
      name: 'codebase-memory',
      operationalLabel: 'Source Symbol Graph',
      shortLabel: 'symbol-graph',
      brandName: tv.symbolGraph.brand,
      brandVersion: tv.symbolGraph.version,
      hoverTooltip: symbolGraphTooltip,
      status: cbmReady ? 'connected' : bridgeStatus.codebaseMemoryInstalled ? 'warming' : 'starting',
      stateLabel: cbmReady
        ? `Indexed ${astStats.repos[0].nodes.toLocaleString()} AST nodes & ${astStats.repos[0].edges.toLocaleString()} call edges`
        : 'Indexing repository symbols',
      role: 'Structural syntax-tree and call-graph indexer providing fast symbol lookup, dependency impact tracing, and navigation across Rust crates and Sync Console.',
      transport: 'Local stdio tool bridge',
      scopeLabel: 'Indexed Source Workspace',
      scopeValue: astStats.repos.length
        ? `${astStats.repos[0].name} (${astStats.repos[0].files} files)`
        : 'Awaiting initial index',
      activeOp: null,
      lastEvent: cbmWindowEvents[0] ?? (normalizedWindow === 'all' ? cbmEvents[0] ?? null : null),
      indexedRepos: astStats.repos.map((r) => r.name),
      recentEvents: cbmWindowEvents,
    },
    {
      name: 'decision-model',
      operationalLabel: 'Decision Classifier',
      shortLabel: 'decision',
      brandName: tv.decisionClassifier.brand,
      brandVersion: tv.decisionClassifier.version,
      hoverTooltip: decisionTooltip,
      status: decReady
        ? 'connected'
        : decAct.ok || decisionState?.authRequired
          ? 'warming'
          : 'starting',
      stateLabel: decAct.activeOp
        ? `Running ${decAct.activeOp.op} (${decAct.activeOp.target})`
        : decReady
          ? `Remote classifier ready (${decisionGatewayHost})`
          : decisionState?.authRequired
            ? 'Awaiting ExoFactory inference token'
            : decAct.ok
              ? `Warming remote classifier (${decisionGatewayHost})`
              : `Remote classifier standby (${decisionState?.error || decisionGatewayHost})`,
      role: 'Remote non-generative System-1 classifier evaluating yes/no checks, candidate choices, and rubric scores on CPU via persistent Model Worker infrastructure.',
      transport: `HTTPS (/api/decision/*) via ExoFactory Gateway (${decisionGatewayHost})`,
      scopeLabel: 'Remote Classifier Endpoint',
      scopeValue: `${decisionState?.params || '144.3M'} remote classifier · Model Worker via ExoFactory TLS${decisionState?.warmMs ? ` (warmed in ${decisionState.warmMs}ms)` : ''}`,
      activeOp: decAct.activeOp,
      lastEvent: decWindowEvents[0] ?? (normalizedWindow === 'all' ? decAct.events[0] ?? null : null),
      recentEvents: decWindowEvents,
    },
  ];

  const governsCountByCrate = new Map<string, number>();
  for (const g of graphPayload.governs || []) {
    governsCountByCrate.set(g.crate, (governsCountByCrate.get(g.crate) || 0) + 1);
  }
  const upstreamCountByCrate = new Map<string, number>();
  for (const m of graphPayload.mapsFrom || []) {
    upstreamCountByCrate.set(m.crate, (upstreamCountByCrate.get(m.crate) || 0) + 1);
  }

  const moduleCoverage: ModuleCoverageItem[] = (graphPayload.crates || []).map((c) => {
    const ast = astStats.perCrate[c.name] || {
      files: c.astFiles || 0,
      nodes: c.astNodes || 0,
      edges: c.astEdges || 0,
    };
    return {
      name: c.name,
      status: c.status,
      governsDocs: governsCountByCrate.get(c.name) || 0,
      upstreamRefs: upstreamCountByCrate.get(c.name) || 0,
      astFiles: ast.files,
      astNodes: ast.nodes,
      astEdges: ast.edges,
    };
  });

  const retrievalMetrics: RetrievalMetrics = computeRetrievalMetrics(mergedEvents);

  return {
    ok: true,
    checkedAt: new Date().toISOString(),
    timeWindow: normalizedWindow,
    sinceIso,
    servers,
    events: mergedEvents,
    codebaseStats: astStats.repos,
    moduleCoverage,
    retrievalMetrics,
    decisionHealth: decisionState,
    toolVersions: tv,
  };
}

export async function evaluateDecisionModel(body: {
  state?: string;
  question?: string;
  options?: string[];
  type?: string;
}): Promise<Record<string, unknown>> {
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  const state = typeof body.state === 'string' ? body.state : '';
  const options = Array.isArray(body.options)
    ? body.options.map((o) => String(o).trim()).filter(Boolean)
    : [];
  const type =
    body.type === 'noul' || body.type === 'score' || body.type === 'choice'
      ? body.type
      : 'choice';

  if (!question) {
    throw new Error('Decision question is required.');
  }
  if (options.length < 2 || options.length > 20) {
    throw new Error('Decision evaluation requires 2 to 20 non-empty options.');
  }

  const token = getDecisionInferenceToken();
  if (!token) {
    throw new Error(
      'Remote decision classifier requires EXOFACTORY_INFERENCE_TOKEN in .env.local.'
    );
  }

  const baseUrl = getDecisionGatewayBaseUrl();
  const res = await fetch(`${baseUrl}/api/decision/eval`, {
    method: 'POST',
    headers: buildDecisionGatewayHeaders(true),
    body: JSON.stringify({ state, question, options, type }),
    signal: AbortSignal.timeout(15_000),
  });
  let payload: Record<string, unknown> = {};
  try {
    payload = (await res.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      typeof payload.error === 'string'
        ? payload.error
        : 'Remote decision classifier rejected EXOFACTORY_INFERENCE_TOKEN.'
    );
  }
  if (!res.ok) {
    throw new Error(
      typeof payload.error === 'string'
        ? payload.error
        : `Decision gateway returned HTTP ${res.status}`
    );
  }
  return payload;
}

const ALLOWED_DOC_PREFIXES = ['docs/', '.agents/skills/'];
const ALLOWED_EXACT_DOCS = new Set([
  'AGENTS.md',
  'workspace.md',
  'README.md',
  'sync-console/README.md',
]);

function resolveIndexedDocTarget(relPathRaw: string): {
  clean: string;
  resolvedTarget: string;
} {
  const clean = relPathRaw.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\0')) {
    throw new Error('Invalid document path.');
  }
  const allowed =
    ALLOWED_EXACT_DOCS.has(clean) ||
    (ALLOWED_DOC_PREFIXES.some((prefix) => clean.startsWith(prefix)) &&
      (clean.endsWith('.md') || clean.endsWith('.json')));
  if (!allowed) {
    throw new Error('Document path is outside indexed documentation boundaries.');
  }
  const resolvedRoot = path.resolve(ROOT_DIR);
  const resolvedTarget = path.resolve(resolvedRoot, clean);
  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(resolvedRoot + path.sep)
  ) {
    throw new Error('Resolved path escapes workspace root.');
  }
  return { clean, resolvedTarget };
}

export function readIndexedDocContent(relPathRaw: string): {
  path: string;
  content: string;
  sizeBytes: number;
} {
  const { clean, resolvedTarget } = resolveIndexedDocTarget(relPathRaw);
  if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isFile()) {
    throw new Error('Indexed document not found.');
  }
  const raw = fs.readFileSync(resolvedTarget, 'utf8');
  return {
    path: clean,
    content: raw,
    sizeBytes: Buffer.byteLength(raw, 'utf8'),
  };
}

export async function writeIndexedDocContent(
  relPathRaw: string,
  content: string
): Promise<{
  ok: true;
  path: string;
  sizeBytes: number;
  ladybugSynced: boolean;
  docsIndexed: number | null;
  codeIndexed: boolean;
  updatedAt: string;
}> {
  const { clean, resolvedTarget } = resolveIndexedDocTarget(relPathRaw);
  if (clean.endsWith('.json')) {
    JSON.parse(content);
  }
  fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true });
  fs.writeFileSync(resolvedTarget, content, 'utf8');

  if (clean === 'docs/memory-lessons.json') {
    await reconcileMemoryLessons(true).catch(() => {});
  }

  let ladybugSynced = false;
  let docsIndexed: number | null = null;
  let codeIndexed = false;

  const [lbSyncRes, cbmRes] = await Promise.all([
    fetch(`http://${LADYBUG_HOST}:${LADYBUG_PORT}/sync`, {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
    })
      .then(async (r) => {
        if (!r.ok) return null;
        return (await r.json()) as { ok?: boolean; docs?: number };
      })
      .catch(() => null),
    fs.existsSync('/usr/local/bin/codebase-memory-mcp')
      ? execFileAsync(
          '/usr/local/bin/codebase-memory-mcp',
          ['cli', 'index_repository', JSON.stringify({ repo_path: ROOT_DIR, mode: 'fast' })],
          { cwd: ROOT_DIR, timeout: 45_000 }
        )
          .then(() => true)
          .catch(() => false)
      : Promise.resolve(false),
  ]);

  if (lbSyncRes?.ok) {
    ladybugSynced = true;
    docsIndexed = typeof lbSyncRes.docs === 'number' ? lbSyncRes.docs : null;
  }
  codeIndexed = Boolean(cbmRes);

  void checkMemoryIfChanged('doc-edit');

  return {
    ok: true,
    path: clean,
    sizeBytes: Buffer.byteLength(content, 'utf8'),
    ladybugSynced,
    docsIndexed,
    codeIndexed,
    updatedAt: new Date().toISOString(),
  };
}

const DOC_ASSET_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
};

export function readIndexedDocAsset(relPathRaw: string): {
  data: Buffer;
  contentType: string;
} {
  const clean = relPathRaw.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\0')) {
    throw new Error('Invalid asset path.');
  }
  const ext = path.extname(clean).toLowerCase();
  const contentType = DOC_ASSET_MIME[ext];
  if (!contentType) {
    throw new Error('Unsupported document image type.');
  }
  const resolvedRoot = path.resolve(ROOT_DIR);
  const candidates: string[] = [];
  if (clean.startsWith('docs/') || clean.startsWith('assets/') || clean.startsWith('public/')) {
    candidates.push(clean);
  } else {
    candidates.push(path.posix.join('assets', clean));
    candidates.push(path.posix.join('docs', clean));
    candidates.push(path.posix.join('public', clean));
  }
  // If relative resolution produced docs/diagrams/*.svg while SVGs live in assets/diagrams/*.svg
  if (clean.startsWith('docs/')) {
    candidates.push(path.posix.join('assets', clean.slice('docs/'.length)));
  }

  for (const candidate of candidates) {
    const resolvedTarget = path.resolve(resolvedRoot, candidate);
    if (
      resolvedTarget.startsWith(resolvedRoot + path.sep) &&
      (candidate.startsWith('docs/') ||
        candidate.startsWith('assets/') ||
        candidate.startsWith('public/')) &&
      fs.existsSync(resolvedTarget) &&
      fs.statSync(resolvedTarget).isFile()
    ) {
      return {
        data: fs.readFileSync(resolvedTarget),
        contentType,
      };
    }
  }
  throw new Error('Document asset not found.');
}

export async function recordDirectMemoryOpEvent(input: {
  server: string;
  op: string;
  target: string;
  status?: string;
  durationMs?: number;
  detail?: string;
  ts?: string;
  toolBrand?: string | null;
  toolVersion?: string | null;
}): Promise<void> {
  const ts = input.ts || new Date().toISOString();
  let toolBrand = input.toolBrand ?? null;
  let toolVersion = input.toolVersion ?? null;
  if (!toolBrand || !toolVersion) {
    try {
      const bridgeStatus = await getMemoryBridgeStatus();
      const resolved = resolveToolProvenanceForServer(input.server, bridgeStatus.toolVersions);
      toolBrand = toolBrand ?? resolved.toolBrand;
      toolVersion = toolVersion ?? resolved.toolVersion;
    } catch {
      // keep provided provenance if status check is unavailable
    }
  }
  const ev: McpActivityEvent = {
    id: buildMemoryOpEventKey({
      server: input.server,
      ts,
      op: input.op,
      target: input.target,
    }),
    server: input.server,
    ts,
    op: input.op,
    target: input.target,
    status: input.status || 'ok',
    durationMs: Math.max(0, Math.round(Number(input.durationMs) || 0)),
    ...(input.detail ? { detail: input.detail } : {}),
    ...(toolBrand ? { toolBrand } : {}),
    ...(toolVersion ? { toolVersion } : {}),
  };
  await upsertMemoryOpEventsInDb([ev]).catch(() => 0);
}

export async function runReadOnlyMemoryQuery(
  engine: 'code' | 'docs',
  query: string
): Promise<unknown> {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new Error('Search query is required.');
  }
  const startedAt = Date.now();
  if (engine === 'code') {
    if (!fs.existsSync('/usr/local/bin/codebase-memory-mcp')) {
      throw new Error('codebase-memory-mcp is not installed yet.');
    }
    try {
      const { stdout } = await execFileAsync(
        '/usr/local/bin/codebase-memory-mcp',
        [
          'cli',
          '--json',
          'search_graph',
          JSON.stringify({ project: 'app-applet', name_pattern: trimmed, limit: 25 }),
        ],
        { cwd: ROOT_DIR, timeout: 12_000 }
      );
      void recordDirectMemoryOpEvent({
        server: 'codebase-memory',
        op: 'search_graph',
        target: trimmed,
        status: 'ok',
        durationMs: Date.now() - startedAt,
        detail: 'live-bench',
      });
      const trimmedOut = stdout.trim();
      if (!trimmedOut) return {};
      try {
        const parsed = JSON.parse(trimmedOut) as {
          content?: Array<{ text?: string }>;
        };
        const innerText = parsed?.content?.[0]?.text;
        if (innerText) {
          try {
            return JSON.parse(innerText);
          } catch {
            return { text: innerText };
          }
        }
        return parsed;
      } catch {
        return { text: trimmedOut };
      }
    } catch (err) {
      void recordDirectMemoryOpEvent({
        server: 'codebase-memory',
        op: 'search_graph',
        target: trimmed,
        status: 'error',
        durationMs: Date.now() - startedAt,
        detail: 'live-bench',
      });
      throw err;
    }
  }

  const res = await fetch(`http://${LADYBUG_HOST}:${LADYBUG_PORT}/mcp/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'search_docs',
        arguments: { query: trimmed, limit: 12 },
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const rawText = await res.text();
  for (const line of rawText.split(/\r?\n/)) {
    if (line.startsWith('data: ')) {
      const parsed = JSON.parse(line.slice(6)) as {
        result?: { content?: Array<{ text?: string }> };
      };
      const txt = parsed.result?.content?.[0]?.text;
      if (txt) {
        try {
          return JSON.parse(txt);
        } catch {
          return { text: txt };
        }
      }
      return parsed;
    }
  }
  const parsed = JSON.parse(rawText) as {
    result?: { content?: Array<{ text?: string }> };
  };
  const txt = parsed.result?.content?.[0]?.text;
  if (txt) {
    try {
      return JSON.parse(txt);
    } catch {
      return { text: txt };
    }
  }
  return parsed;
}

