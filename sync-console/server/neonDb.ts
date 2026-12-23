import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Client, Pool } from 'pg';
import {
  getSyncBaseSnapshot,
  getSyncRootDir,
  saveSyncBaseSnapshot,
  type SyncBaseSource,
} from './syncMerge.ts';
import {
  decryptPoolSecret,
  ensureSeededProviderPool,
  listProviderPoolEntries,
  probeExpiredPoolRecoveries,
  reportPoolEntryOutcome,
  resetProviderPoolCache,
} from './providerPool.ts';

function resolveRepoScopeFromGit(): string {
  const envScope = process.env.SYNC_CONSOLE_SETTINGS_SCOPE?.trim();
  if (envScope) return envScope;
  try {
    const gitConfigPath = path.join(getSyncRootDir(), '.git', 'config');
    if (fs.existsSync(gitConfigPath)) {
      const raw = fs.readFileSync(gitConfigPath, 'utf8');
      const m = raw.match(/github\.com[:/]([^/\s]+)\/([^/\s.]+?)(?:\.git)?\s*$/m);
      if (m?.[1] && m?.[2]) {
        return `${m[1]}/${m[2]}`;
      }
    }
  } catch {
    // Fallback below
  }
  return 'exonomyapp/exonovel';
}

const DEFAULT_NEON_PROJECT_ID = process.env.NEON_PROJECT_ID?.trim() || 'curly-pine-66858617';
const DEFAULT_NEON_BRANCH_NAME = process.env.NEON_BRANCH_NAME?.trim() || 'production';
const DEFAULT_NEON_DATABASE_NAME = process.env.NEON_DATABASE_NAME?.trim() || 'exonovel';
const DEFAULT_NEON_ROLE_NAME = process.env.NEON_ROLE_NAME?.trim() || 'exonovel_owner';
const DEFAULT_SETTINGS_SCOPE = resolveRepoScopeFromGit();

export type SyncConsoleTheme = 'light' | 'dark';
export type SyncConsoleTopTab = 'sync' | 'memory' | 'pool';
export type SyncConsoleMemorySubTab = 'activity' | 'architecture' | 'docs' | 'lessons' | 'sessions';
export type SyncConsoleTimeWindow = '1h' | '24h' | '7d' | '30d' | 'all';
export const TIME_WINDOW_BLOCK_KEYS = [
  'services',
  'latency',
  'recentOps',
  'toolProposals',
  'sessionEvents',
] as const;
export type SyncConsoleTimeWindowBlock = (typeof TIME_WINDOW_BLOCK_KEYS)[number];
export type SyncConsoleTimeWindowsMap = Record<SyncConsoleTimeWindowBlock, SyncConsoleTimeWindow>;
export type SyncConsoleDocMode = 'rendered' | 'raw' | 'edit';

export const DEFAULT_TIME_WINDOWS: SyncConsoleTimeWindowsMap = {
  services: 'all',
  latency: 'all',
  recentOps: 'all',
  toolProposals: 'all',
  sessionEvents: 'all',
};

export interface SyncConsoleUiPrefs {
  statusPanelExpanded: boolean;
  theme: SyncConsoleTheme;
  activeTab: SyncConsoleTopTab;
  memSubTab: SyncConsoleMemorySubTab;
  memTimeWindows: SyncConsoleTimeWindowsMap;
  memExpandedServers: Record<string, boolean>;
  memExpandedSessionEvents: Record<string, boolean>;
  indexedDocPath: string | null;
  indexedDocSearch: string;
  indexedDocKind: string;
  indexedDocPaneOpen: boolean;
  indexedDocListCollapsed: boolean;
  indexedDocSplitPct: number;
  indexedDocMode: SyncConsoleDocMode;
  memSelectedCrate: string;
  ghExpandedCheckId?: number | null;
  memQueryOpen: boolean;
  memQueryEngine: 'code' | 'docs';
  memQueryInput: string;
  memQueryResultText: string | null;
  collapsedPanels: Record<string, boolean>;
  openHelpPanels: Record<string, boolean>;
  poolServiceFilter: string;
  poolStatsRefreshMinutes: number;
}

export interface MemoryLessonRecord {
  id: string;
  category: string;
  summary: string;
  status: string;
  created_at: string;
  updated_at?: string;
}

const DEFAULT_UI_PREFS: SyncConsoleUiPrefs = {
  statusPanelExpanded: false,
  theme: 'light',
  activeTab: 'sync',
  memSubTab: 'activity',
  memTimeWindows: { ...DEFAULT_TIME_WINDOWS },
  memExpandedServers: {},
  memExpandedSessionEvents: {},
  indexedDocPath: null,
  indexedDocSearch: '',
  indexedDocKind: 'all',
  indexedDocPaneOpen: true,
  indexedDocListCollapsed: false,
  indexedDocSplitPct: 50,
  indexedDocMode: 'rendered',
  memSelectedCrate: '',
  memQueryOpen: false,
  memQueryEngine: 'code',
  memQueryInput: '.*Sync.*',
  memQueryResultText: null,
  collapsedPanels: {},
  openHelpPanels: {},
  poolServiceFilter: 'all',
  poolStatsRefreshMinutes: 60,
};

export type NeonNodeRole = 'primary' | 'backup';
export type NeonReadStrategy = 'balanced' | 'writer-first';

export interface NeonNodeConfig {
  role: NeonNodeRole;
  configured: boolean;
  apiKey: string | null;
  explicitProjectId: string | null;
  branchName: string;
  databaseName: string;
  roleNameOverride: string | null;
  explicitPooledUrl: string | null;
  explicitUnpooledUrl: string | null;
}

export interface NeonNodeStatus {
  role: NeonNodeRole;
  configured: boolean;
  projectId: string | null;
  projectName: string | null;
  orgId: string | null;
  host: string | null;
  database: string | null;
  source: string;
  endpointState: string | null;
  computeTimeSeconds: number;
  activeTimeSeconds: number;
  dataTransferBytes: number;
  computeHoursUsed: number;
  computeHoursCap: number;
  computeUsageRatio: number;
  dataTransferGbUsed: number;
  dataTransferGbCap: number;
  dataTransferUsageRatio: number;
  withinBudget: boolean;
  reachable: boolean;
  eligible: boolean;
  consumptionPeriodStart: string | null;
  consumptionPeriodEnd: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
}

export interface DualNeonRoutingDecision {
  activeWriter: NeonNodeRole;
  readNodes: NeonNodeRole[];
  readStrategy: NeonReadStrategy;
  watermarkRatio: number;
  failedOver: boolean;
  reason: string;
}

export interface DualNeonDiagnostics {
  activeWriter: NeonNodeRole;
  readStrategy: NeonReadStrategy;
  readNodes: NeonNodeRole[];
  watermarkRatio: number;
  failedOver: boolean;
  reason: string;
  lastPulseAt: string | null;
  lastPulseStatus: string | null;
  primary: NeonNodeStatus;
  backup: NeonNodeStatus;
}

export interface NeonPulseDbResult {
  database: string;
  subscriptions: string[];
  lagBytesBefore: number | null;
  lagBytesAfter: number | null;
  sequencesSynced: number;
  skipped: boolean;
  skipReason?: string;
  error?: string;
}

export interface NeonPulseSyncReport {
  ok: boolean;
  executedAt: string;
  activeWriter: NeonNodeRole;
  skipped: boolean;
  reason: string;
  databases: NeonPulseDbResult[];
}

interface NodePoolBundle {
  pooledUrl: string | null;
  unpooledUrl: string | null;
  source: NeonConnectionDiagnostics['source'];
  pooledPool: Pool | null;
  unpooledPool: Pool | null;
  lastStatus: NeonNodeStatus | null;
}

const nodeBundles: Record<NeonNodeRole, NodePoolBundle> = {
  primary: {
    pooledUrl: null,
    unpooledUrl: null,
    source: 'none',
    pooledPool: null,
    unpooledPool: null,
    lastStatus: null,
  },
  backup: {
    pooledUrl: null,
    unpooledUrl: null,
    source: 'none',
    pooledPool: null,
    unpooledPool: null,
    lastStatus: null,
  },
};

let currentActiveWriter: NeonNodeRole = 'backup';
let currentReadStrategy: NeonReadStrategy = 'writer-first';
let currentReadNodes: NeonNodeRole[] = ['backup'];
let readRobinCounter = 0;
let coordinatorHasInitialized = false;
let coordinatorRefreshPromise: Promise<DualNeonDiagnostics> | null = null;
let coordinatorCachedDiagnostics: DualNeonDiagnostics | null = null;
let coordinatorCacheExpiresAtMs = 0;
let lastPulseAtIso: string | null = null;
let lastPulseStatusMsg: string | null = null;
let pulseSchedulerTimer: ReturnType<typeof setInterval> | null = null;
let pulseInFlightPromise: Promise<NeonPulseSyncReport> | null = null;
const failoverListeners = new Set<(nextRole: NeonNodeRole, prevRole: NeonNodeRole, reason: string) => void>();

let resolvedPoolPromise: Promise<Pool | null> | null = null;
let cachedPool: Pool | null = null;
let testPoolOverride: Pool | null = null;
let testNodeSqlProbeOverride: ((role: NeonNodeRole) => Promise<void>) | null = null;
let resolvedUnpooledUrlPromise: Promise<string | null> | null = null;
let cachedUnpooledUrl: string | null = null;
let resolvedUnpooledPoolPromise: Promise<Pool | null> | null = null;
let cachedUnpooledPool: Pool | null = null;
let testUnpooledPoolOverride: Pool | null = null;
let settingsSchemaReady = false;
let baselinesSchemaReady = false;
let workspaceHeadsSchemaReady = false;
let memoryLessonsSchemaReady = false;
let toolUpgradesSchemaReady = false;
let memoryOpEventsSchemaReady = false;
let opencodeCaptureSchemaReady = false;

function invalidateSchemaCachesOnSwitch(): void {
  cachedPool = null;
  resolvedPoolPromise = null;
  cachedUnpooledPool = null;
  resolvedUnpooledPoolPromise = null;
  cachedUnpooledUrl = null;
  resolvedUnpooledUrlPromise = null;
  cachedPgVersion = null;
  settingsSchemaReady = false;
  baselinesSchemaReady = false;
  workspaceHeadsSchemaReady = false;
  memoryLessonsSchemaReady = false;
  toolUpgradesSchemaReady = false;
  memoryOpEventsSchemaReady = false;
  opencodeCaptureSchemaReady = false;
}

export async function resetSyncNeonAfterEnvChange(): Promise<void> {
  stopPeerReplListener();
  const toClose: Array<Promise<unknown>> = [];
  if (cachedPool) toClose.push(cachedPool.end().catch(() => {}));
  if (cachedUnpooledPool) toClose.push(cachedUnpooledPool.end().catch(() => {}));
  for (const role of ['primary', 'backup'] as const) {
    if (nodeBundles[role].pooledPool) {
      toClose.push(nodeBundles[role].pooledPool!.end().catch(() => {}));
    }
    if (nodeBundles[role].unpooledPool) {
      toClose.push(nodeBundles[role].unpooledPool!.end().catch(() => {}));
    }
    nodeBundles[role] = {
      pooledUrl: null,
      unpooledUrl: null,
      source: 'none',
      pooledPool: null,
      unpooledPool: null,
      lastStatus: null,
    };
  }
  await Promise.all(toClose);
  invalidateSchemaCachesOnSwitch();
  coordinatorHasInitialized = false;
  coordinatorRefreshPromise = null;
  coordinatorCachedDiagnostics = null;
  coordinatorCacheExpiresAtMs = 0;
  resetProviderPoolCache();
}

export function onDualNeonWriterFailover(
  listener: (nextRole: NeonNodeRole, prevRole: NeonNodeRole, reason: string) => void
): () => void {
  failoverListeners.add(listener);
  return () => {
    failoverListeners.delete(listener);
  };
}

export function resolveWorkspaceId(rootDir?: string): string {
  const explicit = process.env.SYNC_CONSOLE_WORKSPACE_ID?.trim();
  if (explicit) return explicit.slice(0, 64);

  const defaultRoot = path.resolve(getSyncRootDir());
  const targetRoot = path.resolve(rootDir || defaultRoot);

  if (targetRoot !== defaultRoot) {
    return `ws-${crypto.createHash('sha1').update(targetRoot).digest('hex').slice(0, 12)}`;
  }

  const appletId = process.env.APPLET_ID?.trim();
  if (appletId) return appletId.slice(0, 64);

  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      const host = new URL(appUrl).hostname.trim();
      if (host) return host.slice(0, 64);
    } catch {
      // Fall through to root path hash
    }
  }

  return `ws-${crypto.createHash('sha1').update(targetRoot).digest('hex').slice(0, 12)}`;
}

export function hasSyncTestPoolOverrides(): boolean {
  return Boolean(testPoolOverride || testUnpooledPoolOverride);
}

export function __setSyncNeonPoolForTests(pool: Pool | null): void {
  testPoolOverride = pool;
  if (!pool) {
    testUnpooledPoolOverride = null;
  }
  baselinesSchemaReady = false;
  workspaceHeadsSchemaReady = false;
  settingsSchemaReady = false;
  memoryLessonsSchemaReady = false;
  toolUpgradesSchemaReady = false;
  memoryOpEventsSchemaReady = false;
  opencodeCaptureSchemaReady = false;
}

export function __setSyncNeonUnpooledPoolForTests(pool: Pool | null): void {
  testUnpooledPoolOverride = pool;
}

export function __setDualNeonNodeSqlProbeForTests(
  probeFn: ((role: NeonNodeRole) => Promise<void>) | null
): void {
  testNodeSqlProbeOverride = probeFn;
}

export function __resetSyncBaselineTestState(): void {
  testPoolOverride = null;
  testUnpooledPoolOverride = null;
  testNodeSqlProbeOverride = null;
  cachedPool = null;
  resolvedPoolPromise = null;
  cachedUnpooledPool = null;
  resolvedUnpooledPoolPromise = null;
  cachedUnpooledUrl = null;
  resolvedUnpooledUrlPromise = null;
  cachedPgVersion = null;
  currentActiveWriter = 'backup';
  currentReadStrategy = 'writer-first';
  currentReadNodes = ['backup'];
  readRobinCounter = 0;
  coordinatorHasInitialized = false;
  coordinatorRefreshPromise = null;
  coordinatorCachedDiagnostics = null;
  coordinatorCacheExpiresAtMs = 0;
  lastPulseAtIso = null;
  lastPulseStatusMsg = null;
  for (const role of ['primary', 'backup'] as const) {
    nodeBundles[role] = {
      pooledUrl: null,
      unpooledUrl: null,
      source: 'none',
      pooledPool: null,
      unpooledPool: null,
      lastStatus: null,
    };
  }
  baselinesSchemaReady = false;
  workspaceHeadsSchemaReady = false;
  settingsSchemaReady = false;
  memoryLessonsSchemaReady = false;
  toolUpgradesSchemaReady = false;
  memoryOpEventsSchemaReady = false;
  opencodeCaptureSchemaReady = false;
}

export function parseNeonQuotaAndUsage(
  projectJson: Record<string, unknown> | null | undefined,
  defaultCuCapHours = 100,
  defaultTransferCapGb = 5
): {
  computeTimeSeconds: number;
  activeTimeSeconds: number;
  dataTransferBytes: number;
  computeHoursUsed: number;
  computeHoursCap: number;
  computeUsageRatio: number;
  dataTransferGbUsed: number;
  dataTransferGbCap: number;
  dataTransferUsageRatio: number;
  consumptionPeriodStart: string | null;
  consumptionPeriodEnd: string | null;
} {
  const proj =
    projectJson && typeof projectJson.project === 'object' && projectJson.project
      ? (projectJson.project as Record<string, unknown>)
      : projectJson || {};

  const computeTimeSeconds = Math.max(0, Number(proj.compute_time_seconds ?? 0) || 0);
  const activeTimeSeconds = Math.max(0, Number(proj.active_time_seconds ?? 0) || 0);
  const dataTransferBytes = Math.max(0, Number(proj.data_transfer_bytes ?? 0) || 0);

  const settings =
    proj.settings && typeof proj.settings === 'object'
      ? (proj.settings as Record<string, unknown>)
      : null;
  const quota =
    settings?.quota && typeof settings.quota === 'object'
      ? (settings.quota as Record<string, unknown>)
      : null;

  const quotaComputeSecs = Number(quota?.compute_time_seconds ?? 0);
  const computeHoursCap =
    Number.isFinite(quotaComputeSecs) && quotaComputeSecs > 0
      ? Math.min(defaultCuCapHours, quotaComputeSecs / 3600)
      : defaultCuCapHours;
  const quotaTransferBytes = Number(quota?.data_transfer_bytes ?? 0);
  const dataTransferGbCap =
    Number.isFinite(quotaTransferBytes) && quotaTransferBytes > 0
      ? Math.min(defaultTransferCapGb, quotaTransferBytes / (1024 ** 3))
      : defaultTransferCapGb;

  const computeHoursUsed = computeTimeSeconds / 3600;
  const dataTransferGbUsed = dataTransferBytes / (1024 ** 3);

  return {
    computeTimeSeconds,
    activeTimeSeconds,
    dataTransferBytes,
    computeHoursUsed,
    computeHoursCap,
    computeUsageRatio: computeHoursCap > 0 ? computeHoursUsed / computeHoursCap : 0,
    dataTransferGbUsed,
    dataTransferGbCap,
    dataTransferUsageRatio: dataTransferGbCap > 0 ? dataTransferGbUsed / dataTransferGbCap : 0,
    consumptionPeriodStart:
      typeof proj.consumption_period_start === 'string' ? proj.consumption_period_start : null,
    consumptionPeriodEnd:
      typeof proj.consumption_period_end === 'string' ? proj.consumption_period_end : null,
  };
}

export function selectDualNeonRouting(params: {
  primary: NeonNodeStatus;
  backup: NeonNodeStatus;
  currentWriter: NeonNodeRole;
  watermarkRatio?: number;
  readStrategy?: NeonReadStrategy;
  pinOverride?: NeonNodeRole | null;
  priorities?: {
    primary?: number | null;
    backup?: number | null;
  };
}): DualNeonRoutingDecision {
  const watermarkRatio = 1;
  const readStrategy: NeonReadStrategy =
    params.readStrategy === 'balanced' ? 'balanced' : 'writer-first';

  const statusMap: Record<NeonNodeRole, NeonNodeStatus> = {
    primary: params.primary,
    backup: params.backup,
  };

  const isHealthy = (s: NeonNodeStatus): boolean => s.configured && s.reachable && s.withinBudget;
  const primaryPri =
    typeof params.priorities?.primary === 'number' && Number.isFinite(params.priorities.primary)
      ? params.priorities.primary
      : null;
  const backupPri =
    typeof params.priorities?.backup === 'number' && Number.isFinite(params.priorities.backup)
      ? params.priorities.backup
      : null;
  const hasExplicitPriorities = primaryPri !== null && backupPri !== null;

  let activeWriter: NeonNodeRole = params.backup.configured ? 'backup' : 'primary';
  let failedOver = false;
  let reason = 'neon-eu-02 active as writer';

  if (params.pinOverride === 'primary' && statusMap.primary.configured && statusMap.primary.reachable) {
    activeWriter = 'primary';
    failedOver = false;
    reason = 'Pinned override selected (primary)';
  } else if (hasExplicitPriorities && isHealthy(params.primary) && isHealthy(params.backup)) {
    if (primaryPri < backupPri) {
      activeWriter = 'primary';
      failedOver = false;
      reason = `Priority-elected primary (P${primaryPri} < P${backupPri}, ${(params.primary.computeUsageRatio * 100).toFixed(1)}% compute used)`;
    } else {
      activeWriter = 'backup';
      failedOver = true;
      reason = `Priority-elected backup (P${backupPri} <= P${primaryPri}, ${(params.backup.computeUsageRatio * 100).toFixed(1)}% compute used)`;
    }
  } else if (isHealthy(params.backup)) {
    activeWriter = 'backup';
    failedOver = true;
    reason = `Backup active (${(params.backup.computeUsageRatio * 100).toFixed(1)}% compute used)`;
  } else if (params.backup.configured && params.backup.reachable) {
    activeWriter = 'backup';
    failedOver = true;
    reason = 'Backup active (reachable)';
  } else if (isHealthy(params.primary) || (params.primary.configured && params.primary.reachable)) {
    activeWriter = 'primary';
    failedOver = false;
    reason = params.backup.configured
      ? 'Fallback to reachable primary (backup unreachable)'
      : `Primary active (${(params.primary.computeUsageRatio * 100).toFixed(1)}% compute used)`;
  } else {
    activeWriter = params.backup.configured ? 'backup' : 'primary';
    failedOver = activeWriter === 'backup';
    reason = `Fallback to configured node ${activeWriter}`;
  }

  // When Backup is active, route 100% of reads strictly to Backup so retiring Primary is never queried or woken.
  let readNodes: NeonNodeRole[];
  if (activeWriter === 'backup' || readStrategy === 'writer-first') {
    readNodes = [activeWriter];
  } else {
    const healthyNodes = (['backup', 'primary'] as const).filter((r) => isHealthy(statusMap[r]));
    if (healthyNodes.length > 0) {
      readNodes = healthyNodes;
    } else {
      const reachableNodes = (['backup', 'primary'] as const).filter(
        (r) => statusMap[r].configured && statusMap[r].reachable
      );
      readNodes = reachableNodes.length > 0 ? reachableNodes : [activeWriter];
    }
  }

  return {
    activeWriter,
    readNodes,
    readStrategy,
    watermarkRatio,
    failedOver,
    reason,
  };
}

function getConfiguredCuCapHours(): number {
  const raw = Number(process.env.NEON_MONTHLY_CU_CAP);
  return Number.isFinite(raw) && raw > 0 ? raw : 100;
}

function getConfiguredTransferCapGb(): number {
  const raw = Number(process.env.NEON_TRANSFER_GB_CAP);
  return Number.isFinite(raw) && raw > 0 ? raw : 5;
}

function getConfiguredReadStrategy(): NeonReadStrategy {
  const raw = process.env.EXONOVEL_DB_READ_STRATEGY?.trim().toLowerCase();
  return raw === 'balanced' ? 'balanced' : 'writer-first';
}

function getNodeConfig(role: NeonNodeRole): NeonNodeConfig {
  if (role === 'primary') {
    const apiKey = process.env.NEON_API_KEY?.trim() || null;
    const explicitProjectId = process.env.NEON_PROJECT_ID?.trim() || null;
    const branchName = process.env.NEON_BRANCH_NAME?.trim() || DEFAULT_NEON_BRANCH_NAME;
    const databaseName = process.env.NEON_DATABASE_NAME?.trim() || DEFAULT_NEON_DATABASE_NAME;
    const roleNameOverride = process.env.NEON_ROLE_NAME?.trim() || null;
    const explicitPooledUrl = process.env.DATABASE_URL?.trim() || null;
    const explicitUnpooledUrl =
      process.env.DBOS_SYSTEM_DATABASE_URL?.trim() ||
      process.env.DATABASE_URL_UNPOOLED?.trim() ||
      null;
    return {
      role,
      configured: Boolean(apiKey || explicitPooledUrl || explicitUnpooledUrl),
      apiKey,
      explicitProjectId,
      branchName,
      databaseName,
      roleNameOverride,
      explicitPooledUrl,
      explicitUnpooledUrl,
    };
  }

  const apiKey = process.env.NEON_API_KEY_BACKUP?.trim() || null;
  const explicitProjectId = process.env.NEON_PROJECT_ID_BACKUP?.trim() || null;
  const branchName = process.env.NEON_BRANCH_NAME_BACKUP?.trim() || 'main';
  const databaseName =
    process.env.NEON_DATABASE_NAME_BACKUP?.trim() ||
    process.env.NEON_DATABASE_NAME?.trim() ||
    DEFAULT_NEON_DATABASE_NAME;
  const roleNameOverride = process.env.NEON_ROLE_NAME_BACKUP?.trim() || null;
  const explicitPooledUrl = process.env.DATABASE_URL_BACKUP?.trim() || null;
  const explicitUnpooledUrl =
    process.env.DBOS_SYSTEM_DATABASE_URL_BACKUP?.trim() ||
    process.env.DATABASE_URL_BACKUP_UNPOOLED?.trim() ||
    null;
  return {
    role,
    configured: Boolean(apiKey || explicitPooledUrl || explicitUnpooledUrl),
    apiKey,
    explicitProjectId,
    branchName,
    databaseName,
    roleNameOverride,
    explicitPooledUrl,
    explicitUnpooledUrl,
  };
}

function makeEmptyNodeStatus(role: NeonNodeRole, configured: boolean): NeonNodeStatus {
  const cuCap = getConfiguredCuCapHours();
  const transferCap = getConfiguredTransferCapGb();
  return {
    role,
    configured,
    projectId: null,
    projectName: null,
    orgId: null,
    host: null,
    database: null,
    source: 'none',
    endpointState: null,
    computeTimeSeconds: 0,
    activeTimeSeconds: 0,
    dataTransferBytes: 0,
    computeHoursUsed: 0,
    computeHoursCap: cuCap,
    computeUsageRatio: 0,
    dataTransferGbUsed: 0,
    dataTransferGbCap: transferCap,
    dataTransferUsageRatio: 0,
    withinBudget: configured,
    reachable: configured,
    eligible: configured,
    consumptionPeriodStart: null,
    consumptionPeriodEnd: null,
    lastCheckedAt: null,
    lastError: null,
  };
}

async function neonApiGetJson(
  url: string,
  apiKey: string
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  const signal =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(5000)
      : undefined;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    },
    ...(signal ? { signal } : {}),
  });
  let data: Record<string, unknown> | null = null;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data };
}

async function resolveProjectFromNeonApi(
  cfg: NeonNodeConfig
): Promise<{
  project: Record<string, unknown> | null;
  orgId: string | null;
  error?: string;
}> {
  if (!cfg.apiKey) return { project: null, orgId: null };

  if (cfg.explicitProjectId) {
    const detailRes = await neonApiGetJson(
      `https://console.neon.tech/api/v2/projects/${encodeURIComponent(cfg.explicitProjectId)}`,
      cfg.apiKey
    );
    if (detailRes.ok && detailRes.data?.project && typeof detailRes.data.project === 'object') {
      const proj = detailRes.data.project as Record<string, unknown>;
      return {
        project: proj,
        orgId: typeof proj.org_id === 'string' ? proj.org_id : null,
      };
    }
  }

  // Try org-key-friendly direct /projects first; fall back to /users/me/organizations + ?org_id=...
  let projectsRes = await neonApiGetJson('https://console.neon.tech/api/v2/projects', cfg.apiKey);
  let orgId: string | null = null;

  if (!projectsRes.ok && projectsRes.status === 400) {
    const orgsRes = await neonApiGetJson(
      'https://console.neon.tech/api/v2/users/me/organizations',
      cfg.apiKey
    );
    const orgs = Array.isArray(orgsRes.data?.organizations)
      ? (orgsRes.data.organizations as Array<Record<string, unknown>>)
      : [];
    const firstOrgId = typeof orgs[0]?.id === 'string' ? orgs[0].id : null;
    if (firstOrgId) {
      orgId = firstOrgId;
      projectsRes = await neonApiGetJson(
        `https://console.neon.tech/api/v2/projects?org_id=${encodeURIComponent(firstOrgId)}`,
        cfg.apiKey
      );
    }
  }

  if (!projectsRes.ok) {
    const fallbackProjectId = cfg.role === 'primary' ? DEFAULT_NEON_PROJECT_ID : null;
    if (fallbackProjectId) {
      const detailRes = await neonApiGetJson(
        `https://console.neon.tech/api/v2/projects/${encodeURIComponent(fallbackProjectId)}`,
        cfg.apiKey
      );
      if (detailRes.ok && detailRes.data?.project && typeof detailRes.data.project === 'object') {
        const proj = detailRes.data.project as Record<string, unknown>;
        return {
          project: proj,
          orgId: typeof proj.org_id === 'string' ? proj.org_id : orgId,
        };
      }
    }
    return {
      project: null,
      orgId,
      error: `Neon projects API HTTP ${projectsRes.status}`,
    };
  }

  const list = Array.isArray(projectsRes.data?.projects)
    ? (projectsRes.data.projects as Array<Record<string, unknown>>)
    : [];
  const preferredName = (process.env.NEON_PROJECT_NAME?.trim() || 'ExoNovel').toLowerCase();
  const picked =
    (cfg.role === 'primary'
      ? list.find((p) => p.id === DEFAULT_NEON_PROJECT_ID)
      : undefined) ||
    list.find((p) => typeof p.name === 'string' && p.name.trim().toLowerCase() === preferredName) ||
    list[0] ||
    null;
  if (!picked || typeof picked.id !== 'string') {
    return { project: null, orgId, error: 'No Neon projects found for API key' };
  }

  const detailRes = await neonApiGetJson(
    `https://console.neon.tech/api/v2/projects/${encodeURIComponent(picked.id)}`,
    cfg.apiKey
  );
  const fullProj =
    detailRes.ok && detailRes.data?.project && typeof detailRes.data.project === 'object'
      ? (detailRes.data.project as Record<string, unknown>)
      : picked;
  return {
    project: fullProj,
    orgId: typeof fullProj.org_id === 'string' ? fullProj.org_id : orgId,
  };
}

async function resolveConnectionUriForProject(
  cfg: NeonNodeConfig,
  projectId: string,
  pooled: boolean
): Promise<{
  uri: string | null;
  branchId: string | null;
  roleName: string | null;
  endpointState: string | null;
}> {
  if (!cfg.apiKey) {
    return { uri: null, branchId: null, roleName: null, endpointState: null };
  }

  const [branchesRes, endpointsRes] = await Promise.all([
    neonApiGetJson(
      `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/branches`,
      cfg.apiKey
    ),
    neonApiGetJson(
      `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/endpoints`,
      cfg.apiKey
    ),
  ]);

  const branches = Array.isArray(branchesRes.data?.branches)
    ? (branchesRes.data.branches as Array<{ id: string; name: string; primary?: boolean; default?: boolean }>)
    : [];
  const targetBranch =
    branches.find((b) => b.name === cfg.branchName) ||
    branches.find((b) => b.primary) ||
    branches.find((b) => b.default) ||
    branches[0];
  if (!targetBranch?.id) {
    return { uri: null, branchId: null, roleName: null, endpointState: null };
  }

  const endpoints = Array.isArray(endpointsRes.data?.endpoints)
    ? (endpointsRes.data.endpoints as Array<Record<string, unknown>>)
    : [];
  const matchingEndpoint =
    endpoints.find((e) => e.branch_id === targetBranch.id) || endpoints[0] || null;
  const endpointState =
    typeof matchingEndpoint?.current_state === 'string' ? matchingEndpoint.current_state : null;

  let roleName = cfg.roleNameOverride;
  if (!roleName) {
    const rolesRes = await neonApiGetJson(
      `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(targetBranch.id)}/roles`,
      cfg.apiKey
    );
    const roles = Array.isArray(rolesRes.data?.roles)
      ? (rolesRes.data.roles as Array<{ name?: string; protected?: boolean }>)
      : [];
    const roleNames = roles.map((r) => String(r.name || '')).filter(Boolean);
    roleName =
      roleNames.find((n) => n === DEFAULT_NEON_ROLE_NAME) ||
      roleNames.find((n) => n === 'neondb_owner') ||
      roles.find((r) => !r.protected && r.name)?.name ||
      roleNames[0] ||
      DEFAULT_NEON_ROLE_NAME;
  }

  const params = new URLSearchParams({
    branch_id: targetBranch.id,
    database_name: cfg.databaseName,
    role_name: roleName,
    pooled: pooled ? 'true' : 'false',
  });
  const uriRes = await neonApiGetJson(
    `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/connection_uri?${params.toString()}`,
    cfg.apiKey
  );
  const rawUri = typeof uriRes.data?.uri === 'string' ? uriRes.data.uri.trim() : '';
  return {
    uri: rawUri || null,
    branchId: targetBranch.id,
    roleName,
    endpointState,
  };
}

async function resolveConnectionStringFromNeonApi(
  pooled = true,
  role: NeonNodeRole = 'primary'
): Promise<string | null> {
  const cfg = getNodeConfig(role);
  if (!cfg.apiKey) return null;
  try {
    const { project } = await resolveProjectFromNeonApi(cfg);
    const projectId =
      typeof project?.id === 'string'
        ? project.id
        : cfg.explicitProjectId || (role === 'primary' ? DEFAULT_NEON_PROJECT_ID : null);
    if (!projectId) return null;
    const resolved = await resolveConnectionUriForProject(cfg, projectId, pooled);
    return resolved.uri;
  } catch (err) {
    console.error(`Failed to resolve Neon ${role} connection URI for Sync Console:`, err);
    return null;
  }
}

export function isNeonFailoverTriggerError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('compute time quota') ||
    msg.includes('quota') ||
    msg.includes('endpoint is disabled') ||
    msg.includes('endpoint is suspended') ||
    msg.includes('econnrefused') ||
    msg.includes('etimedout') ||
    msg.includes('enotfound') ||
    msg.includes('connection terminated') ||
    msg.includes('57p01') ||
    msg.includes('53300') ||
    msg.includes('08006')
  );
}

export function reportNeonQueryError(err: unknown): void {
  if (isNeonFailoverTriggerError(err)) {
    coordinatorCacheExpiresAtMs = 0;
    coordinatorCachedDiagnostics = null;
  }
}

interface EvaluatedNodeMeta {
  status: NeonNodeStatus;
  cfg: NeonNodeConfig;
  metadataVerified: boolean;
  suspendedByApi: boolean;
}

function isApiQuotaOrSuspensionMessage(msg: string | null | undefined): boolean {
  if (!msg) return false;
  const lower = msg.toLowerCase();
  return (
    lower.includes('423') ||
    lower.includes('locked') ||
    lower.includes('quota') ||
    lower.includes('suspended') ||
    lower.includes('disabled')
  );
}

async function evaluateNodeMetadata(role: NeonNodeRole): Promise<EvaluatedNodeMeta> {
  const cfg = getNodeConfig(role);
  const status = makeEmptyNodeStatus(role, cfg.configured);
  if (!cfg.configured) {
    return { status, cfg, metadataVerified: true, suspendedByApi: false };
  }

  const bundle = nodeBundles[role];
  const cuCap = getConfiguredCuCapHours();
  const transferCap = getConfiguredTransferCapGb();

  let projectId: string | null = cfg.explicitProjectId;
  let endpointState: string | null = null;
  let metadataVerified = !cfg.apiKey;

  if (cfg.apiKey) {
    try {
      const { project, orgId, error } = await resolveProjectFromNeonApi(cfg);
      if (project) {
        metadataVerified = true;
        projectId = typeof project.id === 'string' ? project.id : projectId;
        status.projectId = projectId;
        status.projectName = typeof project.name === 'string' ? project.name : null;
        status.orgId = orgId;
        const usage = parseNeonQuotaAndUsage(project, cuCap, transferCap);
        status.computeTimeSeconds = usage.computeTimeSeconds;
        status.activeTimeSeconds = usage.activeTimeSeconds;
        status.dataTransferBytes = usage.dataTransferBytes;
        status.computeHoursUsed = usage.computeHoursUsed;
        status.computeHoursCap = usage.computeHoursCap;
        status.computeUsageRatio = usage.computeUsageRatio;
        status.dataTransferGbUsed = usage.dataTransferGbUsed;
        status.dataTransferGbCap = usage.dataTransferGbCap;
        status.dataTransferUsageRatio = usage.dataTransferUsageRatio;
        status.consumptionPeriodStart = usage.consumptionPeriodStart;
        status.consumptionPeriodEnd = usage.consumptionPeriodEnd;
      } else if (error) {
        status.lastError = error;
      }
    } catch (err) {
      status.lastError = err instanceof Error ? err.message : String(err);
    }
  }

  const quotaOrLockError = cfg.apiKey !== null && isApiQuotaOrSuspensionMessage(status.lastError);

  // Ensure connection URLs for this node are populated without triggering any SQL wakeups
  if (!bundle.pooledUrl) {
    if (cfg.explicitPooledUrl) {
      bundle.pooledUrl = cfg.explicitPooledUrl;
      bundle.source = 'dbos_env';
    } else if (cfg.apiKey && projectId && !quotaOrLockError) {
      const resolved = await resolveConnectionUriForProject(cfg, projectId, true).catch(() => null);
      if (resolved?.uri) {
        bundle.pooledUrl = resolved.uri;
        bundle.source = 'neon_api';
        endpointState = resolved.endpointState;
      }
    } else if (cfg.explicitUnpooledUrl) {
      bundle.pooledUrl = cfg.explicitUnpooledUrl;
      bundle.source = 'unpooled_env';
    }
  }

  if (!bundle.unpooledUrl) {
    if (cfg.explicitUnpooledUrl) {
      bundle.unpooledUrl = cfg.explicitUnpooledUrl;
      if (bundle.source === 'none') {
        bundle.source =
          (role === 'primary'
            ? process.env.DBOS_SYSTEM_DATABASE_URL?.trim()
            : process.env.DBOS_SYSTEM_DATABASE_URL_BACKUP?.trim())
            ? 'dbos_env'
            : 'unpooled_env';
      }
    } else if (cfg.apiKey && projectId && !quotaOrLockError) {
      const resolved = await resolveConnectionUriForProject(cfg, projectId, false).catch(() => null);
      if (resolved?.uri) {
        bundle.unpooledUrl = resolved.uri;
        bundle.source = 'neon_api';
        endpointState = endpointState || resolved.endpointState;
      }
    }
    if (!bundle.unpooledUrl && bundle.pooledUrl) {
      bundle.unpooledUrl = deriveUnpooledConnectionString(bundle.pooledUrl);
      if (bundle.source === 'none') bundle.source = 'derived_from_database_url';
    }
  }

  if (cfg.apiKey && projectId && endpointState === null && !quotaOrLockError) {
    const epsRes = await neonApiGetJson(
      `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/endpoints`,
      cfg.apiKey
    ).catch(() => null);
    const eps = Array.isArray(epsRes?.data?.endpoints)
      ? (epsRes.data.endpoints as Array<Record<string, unknown>>)
      : [];
    const primaryEp = eps.find((e) => e.type === 'read_write') || eps[0];
    if (typeof primaryEp?.current_state === 'string') {
      endpointState = primaryEp.current_state;
    }
  }

  const uriForHost = bundle.unpooledUrl || bundle.pooledUrl;
  if (uriForHost) {
    try {
      const parsed = new URL(uriForHost);
      status.host = parsed.hostname || null;
      status.database = parsed.pathname ? parsed.pathname.replace(/^\/+/, '') || null : null;
    } catch {
      // Keep null host/database
    }
  }

  status.source = bundle.source;
  status.endpointState = endpointState;
  status.withinBudget = !quotaOrLockError;

  const suspendedByApi =
    quotaOrLockError ||
    (endpointState !== null &&
      (endpointState === 'disabled' || endpointState === 'broken' || endpointState === 'suspended'));

  status.reachable = Boolean(bundle.pooledUrl || bundle.unpooledUrl) && !suspendedByApi;
  status.eligible = status.configured && status.reachable && status.withinBudget;
  status.lastCheckedAt = new Date().toISOString();
  bundle.lastStatus = status;
  return { status, cfg, metadataVerified, suspendedByApi };
}

async function probeNodeSql(meta: EvaluatedNodeMeta): Promise<boolean> {
  const { status } = meta;
  const bundle = nodeBundles[status.role];
  if (!status.configured || meta.suspendedByApi) {
    status.reachable = false;
    status.eligible = false;
    return false;
  }

  if (testNodeSqlProbeOverride) {
    try {
      await testNodeSqlProbeOverride(status.role);
      status.reachable = true;
      status.eligible = status.configured && status.withinBudget;
      return true;
    } catch (err) {
      status.reachable = false;
      status.eligible = false;
      status.lastError = err instanceof Error ? err.message : String(err);
      return false;
    }
  }

  const probeUrl = bundle.pooledUrl || bundle.unpooledUrl;
  if (!probeUrl) {
    status.reachable = false;
    status.eligible = false;
    return false;
  }

  try {
    const probePool =
      bundle.pooledPool ||
      new Pool({ connectionString: probeUrl, max: 2, idleTimeoutMillis: 15_000, connectionTimeoutMillis: 6000 });
    if (!bundle.pooledPool) {
      bundle.pooledPool = probePool;
    }
    await probePool.query('SELECT 1');
    status.reachable = true;
    status.eligible = status.configured && status.withinBudget;
    return true;
  } catch (err) {
    status.reachable = false;
    status.eligible = false;
    status.lastError = err instanceof Error ? err.message : String(err);
    return false;
  }
}

export async function refreshDualNeonCoordinator(force = false): Promise<DualNeonDiagnostics> {
  if (!force && coordinatorCachedDiagnostics && Date.now() < coordinatorCacheExpiresAtMs) {
    return coordinatorCachedDiagnostics;
  }
  if (!force && coordinatorRefreshPromise) {
    return coordinatorRefreshPromise;
  }

  coordinatorRefreshPromise = (async () => {
    const pinRaw = process.env.EXONOVEL_ACTIVE_DB_NODE?.trim().toLowerCase();
    const pinOverride: NeonNodeRole | null =
      pinRaw === 'primary' || pinRaw === 'backup' ? pinRaw : null;
    const readStrategy = getConfiguredReadStrategy();

    const backupCfg = getNodeConfig('backup');
    const primaryCfg = getNodeConfig('primary');

    let backupMeta: EvaluatedNodeMeta;
    let primaryMeta: EvaluatedNodeMeta;

    if (backupCfg.configured && pinOverride !== 'primary') {
      // Evaluate Backup metadata directly; skip synthetic SELECT 1 on non-forced refreshes
      // when already verified healthy so idle Neon computes scale to zero.
      backupMeta = await evaluateNodeMetadata('backup');
      const skipSqlProbe =
        !force &&
        coordinatorCachedDiagnostics?.activeWriter === 'backup' &&
        coordinatorCachedDiagnostics.backup.reachable &&
        backupMeta.status.configured &&
        backupMeta.status.withinBudget &&
        !backupMeta.suspendedByApi;
      if (skipSqlProbe) {
        backupMeta.status.reachable = true;
        backupMeta.status.eligible = true;
      }
      const backupProbeOk = skipSqlProbe ? true : await probeNodeSql(backupMeta);
      if (backupProbeOk && backupMeta.status.eligible) {
        const retiredPrimary = makeEmptyNodeStatus('primary', primaryCfg.configured);
        retiredPrimary.reachable = false;
        retiredPrimary.withinBudget = false;
        retiredPrimary.eligible = false;
        retiredPrimary.source = 'none';
        retiredPrimary.lastCheckedAt = backupMeta.status.lastCheckedAt;
        retiredPrimary.lastError = null;
        nodeBundles.primary.lastStatus = retiredPrimary;
        primaryMeta = {
          status: retiredPrimary,
          cfg: primaryCfg,
          metadataVerified: true,
          suspendedByApi: false,
        };
      } else {
        primaryMeta = await evaluateNodeMetadata('primary');
        if (primaryMeta.status.configured && !primaryMeta.suspendedByApi) {
          await probeNodeSql(primaryMeta);
        }
      }
    } else {
      [primaryMeta, backupMeta] = await Promise.all([
        evaluateNodeMetadata('primary'),
        evaluateNodeMetadata('backup'),
      ]);
      const primaryOk =
        primaryMeta.status.configured && !primaryMeta.suspendedByApi
          ? await probeNodeSql(primaryMeta)
          : false;
      if (!primaryOk && backupMeta.status.configured && !backupMeta.suspendedByApi) {
        await probeNodeSql(backupMeta);
      }
    }

    const primary = primaryMeta.status;
    const backup = backupMeta.status;
    const routingBaseWriter: NeonNodeRole = backup.configured ? 'backup' : 'primary';

    let poolPriorities: { primary?: number | null; backup?: number | null } | undefined;
    if (primary.configured && backup.configured && primary.projectId && backup.projectId) {
      const lookupPool = getOrCreateNodePool(backup.reachable ? 'backup' : 'primary', true);
      if (lookupPool) {
        try {
          const priRes = await lookupPool.query<{ project_id: string; priority: number }>(
            `SELECT metadata->>'projectId' AS project_id, priority
             FROM sync_console.provider_pool
             WHERE service_kind = 'database' AND enabled = TRUE AND metadata->>'projectId' = ANY($1::text[])`,
            [[primary.projectId, backup.projectId]]
          );
          let primaryPri: number | null = null;
          let backupPri: number | null = null;
          for (const row of priRes.rows) {
            if (row.project_id === primary.projectId) primaryPri = Number(row.priority);
            if (row.project_id === backup.projectId) backupPri = Number(row.priority);
          }
          if (primaryPri !== null && backupPri !== null) {
            poolPriorities = { primary: primaryPri, backup: backupPri };
          }
        } catch {
          poolPriorities = undefined;
        }
      }
    }

    const decision = selectDualNeonRouting({
      primary,
      backup,
      currentWriter: routingBaseWriter,
      readStrategy,
      pinOverride,
      priorities: poolPriorities,
    });

    const prevWriter = currentActiveWriter;
    const firstBootSwitch = !coordinatorHasInitialized;
    coordinatorHasInitialized = true;
    currentActiveWriter = decision.activeWriter;
    currentReadStrategy = decision.readStrategy;
    currentReadNodes = decision.readNodes;

    if (prevWriter !== decision.activeWriter || (firstBootSwitch && decision.activeWriter === 'backup')) {
      console.warn(
        `[DualNeon] ${firstBootSwitch && prevWriter === decision.activeWriter ? 'Initialized' : `Switching active database writer ${prevWriter} ->`} ${decision.activeWriter}: ${decision.reason}`
      );
      invalidateSchemaCachesOnSwitch();
      if (prevWriter !== decision.activeWriter) {
        for (const listener of failoverListeners) {
          try {
            listener(decision.activeWriter, prevWriter, decision.reason);
          } catch {
            // Listener errors are non-fatal
          }
        }
      }
      if (decision.activeWriter === 'backup') {
        void ensureStandbySubscriptionsDisabled().catch(() => {});
      }
    }

    const diagnostics: DualNeonDiagnostics = {
      activeWriter: decision.activeWriter,
      readStrategy: decision.readStrategy,
      readNodes: decision.readNodes,
      watermarkRatio: decision.watermarkRatio,
      failedOver: decision.failedOver,
      reason: decision.reason,
      lastPulseAt: lastPulseAtIso,
      lastPulseStatus: lastPulseStatusMsg,
      primary,
      backup,
    };

    coordinatorCachedDiagnostics = diagnostics;
    coordinatorCacheExpiresAtMs = Date.now() + 900_000;
    return diagnostics;
  })();

  try {
    return await coordinatorRefreshPromise;
  } finally {
    coordinatorRefreshPromise = null;
  }
}

export async function getDualNeonDiagnostics(force = false): Promise<DualNeonDiagnostics> {
  return refreshDualNeonCoordinator(force);
}

export function deriveUnpooledConnectionString(pooledUrl: string): string | null {
  const trimmed = pooledUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname.includes('-pooler.')) {
      parsed.hostname = parsed.hostname.replace('-pooler.', '.');
    }
    parsed.searchParams.delete('pgbouncer');
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function getSyncNeonUnpooledConnectionString(): Promise<string | null> {
  const backupConfigured = Boolean(
    process.env.NEON_API_KEY_BACKUP?.trim() ||
      process.env.DATABASE_URL_BACKUP?.trim() ||
      process.env.DATABASE_URL_BACKUP_UNPOOLED?.trim() ||
      process.env.DBOS_SYSTEM_DATABASE_URL_BACKUP?.trim()
  );

  // Fast single-instance env precedence when backup is not configured (preserves unit test behavior)
  if (!backupConfigured) {
    const dbosEnv = process.env.DBOS_SYSTEM_DATABASE_URL?.trim();
    if (dbosEnv) return dbosEnv;

    const unpooledEnv = process.env.DATABASE_URL_UNPOOLED?.trim();
    if (unpooledEnv) return unpooledEnv;

    if (cachedUnpooledUrl) return cachedUnpooledUrl;

    if (!resolvedUnpooledUrlPromise) {
      resolvedUnpooledUrlPromise = (async () => {
        const fromApi = await resolveConnectionStringFromNeonApi(false, 'primary');
        if (fromApi) {
          cachedUnpooledUrl = fromApi;
          return fromApi;
        }
        const pooledEnv = process.env.DATABASE_URL?.trim();
        if (pooledEnv) {
          const derived = deriveUnpooledConnectionString(pooledEnv);
          if (derived) {
            cachedUnpooledUrl = derived;
            return derived;
          }
        }
        resolvedUnpooledUrlPromise = null;
        return null;
      })();
    }
    return resolvedUnpooledUrlPromise;
  }

  await refreshDualNeonCoordinator(false);
  return nodeBundles[currentActiveWriter].unpooledUrl;
}

export interface NeonConnectionDiagnostics {
  pooledConfigured: boolean;
  unpooledConfigured: boolean;
  source: 'dbos_env' | 'unpooled_env' | 'neon_api' | 'derived_from_database_url' | 'none';
  host: string | null;
  database: string | null;
  activeNode?: NeonNodeRole;
}

export async function getNeonConnectionDiagnostics(): Promise<NeonConnectionDiagnostics> {
  const backupConfigured = Boolean(
    process.env.NEON_API_KEY_BACKUP?.trim() ||
      process.env.DATABASE_URL_BACKUP?.trim() ||
      process.env.DATABASE_URL_BACKUP_UNPOOLED?.trim() ||
      process.env.DBOS_SYSTEM_DATABASE_URL_BACKUP?.trim()
  );
  if (backupConfigured) {
    const diag = await refreshDualNeonCoordinator(false);
    const activeStatus = diag[diag.activeWriter];
    const activeBundle = nodeBundles[diag.activeWriter];
    return {
      pooledConfigured: Boolean(activeBundle.pooledUrl || activeStatus.configured),
      unpooledConfigured: Boolean(activeBundle.unpooledUrl),
      source: activeBundle.source,
      host: activeStatus.host,
      database: activeStatus.database,
      activeNode: diag.activeWriter,
    };
  }

  const dbosEnv = process.env.DBOS_SYSTEM_DATABASE_URL?.trim();
  const unpooledEnv = process.env.DATABASE_URL_UNPOOLED?.trim();
  const neonKey = process.env.NEON_API_KEY?.trim();
  const dbEnv = process.env.DATABASE_URL?.trim();

  const resolvedUnpooled = await getSyncNeonUnpooledConnectionString();
  let source: NeonConnectionDiagnostics['source'] = 'none';
  if (dbosEnv) source = 'dbos_env';
  else if (unpooledEnv) source = 'unpooled_env';
  else if (resolvedUnpooled && neonKey) source = 'neon_api';
  else if (resolvedUnpooled && dbEnv) source = 'derived_from_database_url';

  let host: string | null = null;
  let database: string | null = null;
  if (resolvedUnpooled) {
    try {
      const parsed = new URL(resolvedUnpooled);
      host = parsed.hostname || null;
      database = parsed.pathname ? parsed.pathname.replace(/^\/+/, '') || null : null;
    } catch {
      host = null;
      database = null;
    }
  }

  return {
    pooledConfigured: Boolean(dbEnv || neonKey),
    unpooledConfigured: Boolean(resolvedUnpooled),
    source,
    host,
    database,
    activeNode: 'primary',
  };
}

function getOrCreateNodePool(role: NeonNodeRole, pooled: boolean): Pool | null {
  const bundle = nodeBundles[role];
  const existing = pooled ? bundle.pooledPool : bundle.unpooledPool;
  if (existing) return existing;
  const connStr = pooled ? bundle.pooledUrl : bundle.unpooledUrl;
  if (!connStr) return null;
  const pool = new Pool({
    connectionString: connStr,
    max: 5,
    idleTimeoutMillis: 30_000,
  });
  pool.on('error', (err) => {
    reportNeonQueryError(err);
    console.warn(`Neon ${role} ${pooled ? 'pooled' : 'unpooled'} warning:`, err instanceof Error ? err.message : err);
  });
  if (pooled) bundle.pooledPool = pool;
  else bundle.unpooledPool = pool;
  return pool;
}

export function getActiveNeonProjectId(): string | null {
  return (
    nodeBundles[currentActiveWriter].lastStatus?.projectId?.trim() ||
    process.env.NEON_PROJECT_ID_BACKUP?.trim() ||
    process.env.NEON_PROJECT_ID?.trim() ||
    null
  );
}

const routedLastUsedCache = new Map<string, number>();

function touchRoutedNodeLastUsed(role: NeonNodeRole, pool: Pool): void {
  const projectId = nodeBundles[role].lastStatus?.projectId?.trim();
  if (!projectId) return;
  const now = Date.now();
  const prev = routedLastUsedCache.get(projectId) ?? 0;
  if (now - prev < 5 * 60 * 1000) return;
  routedLastUsedCache.set(projectId, now);
  void pool
    .query(
      `UPDATE sync_console.provider_pool
       SET last_used_at = NOW(), updated_at = NOW()
       WHERE metadata->>'projectId' = $1`,
      [projectId]
    )
    .catch(() => {
      // Non-fatal telemetry touch; retry sooner next time if table not ready
      routedLastUsedCache.delete(projectId);
    });
}

export async function getSyncNeonPool(): Promise<Pool | null> {
  if (testPoolOverride) {
    return testPoolOverride;
  }

  const backupConfigured = Boolean(
    process.env.NEON_API_KEY_BACKUP?.trim() ||
      process.env.DATABASE_URL_BACKUP?.trim() ||
      process.env.DATABASE_URL_BACKUP_UNPOOLED?.trim() ||
      process.env.DBOS_SYSTEM_DATABASE_URL_BACKUP?.trim()
  );

  if (backupConfigured) {
    await refreshDualNeonCoordinator(false);
    const pool = getOrCreateNodePool(currentActiveWriter, true);
    if (pool) {
      cachedPool = pool;
      touchRoutedNodeLastUsed(currentActiveWriter, pool);
      return pool;
    }
  }

  if (cachedPool) {
    return cachedPool;
  }
  if (!resolvedPoolPromise) {
    resolvedPoolPromise = (async () => {
      const directUrl = process.env.DATABASE_URL?.trim();
      const connectionString = directUrl || (await resolveConnectionStringFromNeonApi(true, 'primary'));
      if (!connectionString) {
        resolvedPoolPromise = null;
        return null;
      }
      const pool = new Pool({
        connectionString,
        max: 5,
        idleTimeoutMillis: 30_000,
      });
      pool.on('error', (err) => {
        reportNeonQueryError(err);
        console.warn('Neon pooled connection warning:', err instanceof Error ? err.message : err);
      });
      cachedPool = pool;
      return cachedPool;
    })();
  }
  return resolvedPoolPromise;
}

export async function getSyncNeonReadPool(): Promise<Pool | null> {
  if (testPoolOverride) {
    return testPoolOverride;
  }

  const backupConfigured = Boolean(
    process.env.NEON_API_KEY_BACKUP?.trim() ||
      process.env.DATABASE_URL_BACKUP?.trim() ||
      process.env.DATABASE_URL_BACKUP_UNPOOLED?.trim() ||
      process.env.DBOS_SYSTEM_DATABASE_URL_BACKUP?.trim()
  );
  if (!backupConfigured) {
    return getSyncNeonPool();
  }

  const diag = await refreshDualNeonCoordinator(false);
  const candidates = diag.readNodes.length > 0 ? diag.readNodes : [diag.activeWriter];
  const idx = readRobinCounter % candidates.length;
  readRobinCounter = (readRobinCounter + 1) % 1_000_000;
  const pickedRole = candidates[idx] || diag.activeWriter;
  const pool = getOrCreateNodePool(pickedRole, true);
  if (pool) {
    touchRoutedNodeLastUsed(pickedRole, pool);
    return pool;
  }
  return getSyncNeonPool();
}

export async function getSyncNeonUnpooledPool(): Promise<Pool | null> {
  if (testUnpooledPoolOverride) {
    return testUnpooledPoolOverride;
  }
  if (testPoolOverride) {
    return testPoolOverride;
  }

  const backupConfigured = Boolean(
    process.env.NEON_API_KEY_BACKUP?.trim() ||
      process.env.DATABASE_URL_BACKUP?.trim() ||
      process.env.DATABASE_URL_BACKUP_UNPOOLED?.trim() ||
      process.env.DBOS_SYSTEM_DATABASE_URL_BACKUP?.trim()
  );
  if (backupConfigured) {
    await refreshDualNeonCoordinator(false);
    const pool = getOrCreateNodePool(currentActiveWriter, false);
    if (pool) {
      cachedUnpooledPool = pool;
      return pool;
    }
  }

  if (cachedUnpooledPool) {
    return cachedUnpooledPool;
  }
  if (!resolvedUnpooledPoolPromise) {
    resolvedUnpooledPoolPromise = (async () => {
      const connectionString = await getSyncNeonUnpooledConnectionString();
      if (!connectionString) {
        resolvedUnpooledPoolPromise = null;
        return null;
      }
      const pool = new Pool({
        connectionString,
        max: 5,
        idleTimeoutMillis: 30_000,
      });
      pool.on('error', (err) => {
        reportNeonQueryError(err);
        console.warn('Neon unpooled connection warning:', err instanceof Error ? err.message : err);
      });
      cachedUnpooledPool = pool;
      return cachedUnpooledPool;
    })();
  }
  return resolvedUnpooledPoolPromise;
}

export interface NeonPostgresVersionInfo {
  fullVersion: string;
  serverVersion: string;
  majorVersion: number | null;
}

let cachedPgVersion: NeonPostgresVersionInfo | null = null;

export async function getNeonPostgresVersion(): Promise<NeonPostgresVersionInfo | null> {
  if (cachedPgVersion) return cachedPgVersion;
  const pool = await getSyncNeonReadPool();
  if (!pool) return null;
  try {
    const res = await pool.query<{
      full_version: string;
      server_version: string;
      server_version_num: string;
    }>(
      `SELECT version() AS full_version,
              current_setting('server_version') AS server_version,
              current_setting('server_version_num') AS server_version_num`
    );
    const row = res.rows[0];
    if (!row) return null;
    const num = Number.parseInt(row.server_version_num, 10);
    const major = Number.isFinite(num) && num >= 100000 ? Math.floor(num / 10000) : null;
    cachedPgVersion = {
      fullVersion: row.full_version,
      serverVersion: row.server_version,
      majorVersion: major,
    };
    return cachedPgVersion;
  } catch (err) {
    reportNeonQueryError(err);
    console.warn('Failed to query Neon PostgreSQL version:', err);
    return null;
  }
}

async function ensureSyncSettingsTable(pool: Pool): Promise<void> {
  if (settingsSchemaReady) return;
  await pool.query(`
    CREATE SCHEMA IF NOT EXISTS sync_console;
    CREATE TABLE IF NOT EXISTS sync_console.settings (
      scope_key TEXT PRIMARY KEY,
      status_panel_expanded BOOLEAN NOT NULL DEFAULT FALSE,
      theme TEXT NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark')),
      settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(
    `INSERT INTO sync_console.settings (scope_key, status_panel_expanded, theme)
     VALUES ($1, $2, $3)
     ON CONFLICT (scope_key) DO NOTHING`,
    [DEFAULT_SETTINGS_SCOPE, DEFAULT_UI_PREFS.statusPanelExpanded, DEFAULT_UI_PREFS.theme]
  );

  settingsSchemaReady = true;
}

function sanitizeIndexedDocPath(raw: unknown): string | null {
  if (raw === null) return null;
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.length > 512 || clean.includes('..') || clean.includes('\0')) {
    return null;
  }
  return clean;
}

function sanitizeBooleanPanelMap(raw: unknown, keepFalse = false): Record<string, boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, boolean> = {};
  let count = 0;
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof val !== 'boolean') continue;
    const cleanKey = key.trim();
    if (!cleanKey || cleanKey.length > 120 || !/^[a-zA-Z0-9_.:-]+$/.test(cleanKey)) {
      continue;
    }
    if (val || keepFalse) {
      out[cleanKey] = val;
    }
    count += 1;
    if (count >= 250) break;
  }
  return out;
}

function mergeBooleanPanelMap(
  current: Record<string, boolean> | undefined,
  patch: Record<string, boolean>
): Record<string, boolean> {
  const next: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(current || {})) {
    if (v) next[k] = true;
  }
  for (const [k, v] of Object.entries(patch)) {
    if (v) next[k] = true;
    else delete next[k];
  }
  return next;
}

function sanitizeMemorySubTab(raw: unknown): SyncConsoleMemorySubTab {
  if (
    raw === 'architecture' ||
    raw === 'docs' ||
    raw === 'lessons' ||
    raw === 'sessions'
  ) {
    return raw;
  }
  return 'activity';
}

function sanitizeTimeWindow(raw: unknown): SyncConsoleTimeWindow {
  if (raw === '1h' || raw === '24h' || raw === '7d' || raw === '30d' || raw === 'all') {
    return raw;
  }
  return 'all';
}

function sanitizeTimeWindowsPatch(raw: unknown): Partial<SyncConsoleTimeWindowsMap> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const src = raw as Record<string, unknown>;
  const out: Partial<SyncConsoleTimeWindowsMap> = {};
  for (const key of TIME_WINDOW_BLOCK_KEYS) {
    if (key in src) {
      out[key] = sanitizeTimeWindow(src[key]);
    }
  }
  return out;
}

function sanitizeTimeWindowsMap(raw: unknown): SyncConsoleTimeWindowsMap {
  return {
    ...DEFAULT_TIME_WINDOWS,
    ...sanitizeTimeWindowsPatch(raw),
  };
}

function sanitizeDocMode(raw: unknown): SyncConsoleDocMode {
  if (raw === 'raw' || raw === 'edit') return raw;
  return 'rendered';
}

function sanitizeDocSplitPct(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 50;
  return Math.max(25, Math.min(75, Math.round(n)));
}

function sanitizeUiPrefsPatch(raw: unknown): Partial<SyncConsoleUiPrefs> & {
  memTimeWindows?: Partial<SyncConsoleTimeWindowsMap>;
} {
  const input =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const out: Partial<SyncConsoleUiPrefs> & {
    memTimeWindows?: Partial<SyncConsoleTimeWindowsMap>;
  } = {};
  if (typeof input.statusPanelExpanded === 'boolean') {
    out.statusPanelExpanded = input.statusPanelExpanded;
  }
  if (input.theme === 'dark' || input.theme === 'light') {
    out.theme = input.theme;
  }
  if (input.activeTab === 'sync' || input.activeTab === 'memory' || input.activeTab === 'pool') {
    out.activeTab = input.activeTab;
  }
  if ('memSubTab' in input) {
    out.memSubTab = sanitizeMemorySubTab(input.memSubTab);
  }
  if (
    'memTimeWindows' in input &&
    input.memTimeWindows &&
    typeof input.memTimeWindows === 'object' &&
    !Array.isArray(input.memTimeWindows)
  ) {
    out.memTimeWindows = sanitizeTimeWindowsPatch(input.memTimeWindows) as SyncConsoleTimeWindowsMap;
  }
  if (
    'memExpandedServers' in input &&
    input.memExpandedServers &&
    typeof input.memExpandedServers === 'object' &&
    !Array.isArray(input.memExpandedServers)
  ) {
    out.memExpandedServers = sanitizeBooleanPanelMap(input.memExpandedServers);
  }
  if (
    'memExpandedSessionEvents' in input &&
    input.memExpandedSessionEvents &&
    typeof input.memExpandedSessionEvents === 'object' &&
    !Array.isArray(input.memExpandedSessionEvents)
  ) {
    out.memExpandedSessionEvents = sanitizeBooleanPanelMap(input.memExpandedSessionEvents);
  }
  if ('indexedDocPath' in input) {
    out.indexedDocPath = sanitizeIndexedDocPath(input.indexedDocPath);
  }
  if (typeof input.indexedDocSearch === 'string') {
    out.indexedDocSearch = input.indexedDocSearch;
  }
  if (typeof input.indexedDocKind === 'string') {
    const cleanKind = input.indexedDocKind.trim().slice(0, 64);
    out.indexedDocKind = cleanKind || 'all';
  }
  if (typeof input.indexedDocPaneOpen === 'boolean') {
    out.indexedDocPaneOpen = input.indexedDocPaneOpen;
  }
  if (typeof input.indexedDocListCollapsed === 'boolean') {
    out.indexedDocListCollapsed = input.indexedDocListCollapsed;
  }
  if ('indexedDocSplitPct' in input && typeof input.indexedDocSplitPct === 'number') {
    out.indexedDocSplitPct = sanitizeDocSplitPct(input.indexedDocSplitPct);
  }
  if ('indexedDocMode' in input) {
    out.indexedDocMode = sanitizeDocMode(input.indexedDocMode);
  }
  if (typeof input.memSelectedCrate === 'string') {
    out.memSelectedCrate = input.memSelectedCrate.trim().slice(0, 128);
  }
  if ('ghExpandedCheckId' in input) {
    if (input.ghExpandedCheckId === null) {
      out.ghExpandedCheckId = null;
    } else if (
      typeof input.ghExpandedCheckId === 'number' &&
      Number.isInteger(input.ghExpandedCheckId) &&
      input.ghExpandedCheckId > 0
    ) {
      out.ghExpandedCheckId = input.ghExpandedCheckId;
    }
  }
  if (typeof input.memQueryOpen === 'boolean') {
    out.memQueryOpen = input.memQueryOpen;
  }
  if (input.memQueryEngine === 'code' || input.memQueryEngine === 'docs') {
    out.memQueryEngine = input.memQueryEngine;
  }
  if (typeof input.memQueryInput === 'string') {
    out.memQueryInput = input.memQueryInput;
  }
  if ('memQueryResultText' in input) {
    if (input.memQueryResultText === null) {
      out.memQueryResultText = null;
    } else if (typeof input.memQueryResultText === 'string') {
      out.memQueryResultText = input.memQueryResultText;
    }
  }
  if (
    'collapsedPanels' in input &&
    input.collapsedPanels &&
    typeof input.collapsedPanels === 'object' &&
    !Array.isArray(input.collapsedPanels)
  ) {
    out.collapsedPanels = sanitizeBooleanPanelMap(input.collapsedPanels, true);
  }
  if (
    'openHelpPanels' in input &&
    input.openHelpPanels &&
    typeof input.openHelpPanels === 'object' &&
    !Array.isArray(input.openHelpPanels)
  ) {
    out.openHelpPanels = sanitizeBooleanPanelMap(input.openHelpPanels, true);
  }
  if (typeof input.poolServiceFilter === 'string') {
    const allowed = new Set(['all', 'database', 'inference', 'email', 'oauth', 'repo', 'hub']);
    const cleanFilter = input.poolServiceFilter.trim().toLowerCase();
    out.poolServiceFilter = allowed.has(cleanFilter) ? cleanFilter : 'all';
  }
  if (typeof input.poolStatsRefreshMinutes === 'number' && Number.isFinite(input.poolStatsRefreshMinutes)) {
    const allowedMinutes = new Set([0, 15, 30, 60, 360]);
    out.poolStatsRefreshMinutes = allowedMinutes.has(input.poolStatsRefreshMinutes)
      ? input.poolStatsRefreshMinutes
      : 60;
  }
  return out;
}

export async function getSyncConsoleUiPrefsFromDb(): Promise<SyncConsoleUiPrefs> {
  try {
    const pool = await getSyncNeonReadPool();
    if (!pool) {
      return { ...DEFAULT_UI_PREFS };
    }
    await ensureSyncSettingsTable(pool);
    const res = await pool.query<{
      status_panel_expanded: boolean;
      theme: string;
      settings_json?: Record<string, unknown> | null;
    }>(
      `SELECT status_panel_expanded, theme, settings_json
       FROM sync_console.settings
       WHERE scope_key = $1
       LIMIT 1`,
      [DEFAULT_SETTINGS_SCOPE]
    );
    const row = res.rows[0];
    if (!row) {
      return { ...DEFAULT_UI_PREFS };
    }
    const sj = row.settings_json || {};
    const rawTab = sj.activeTab;
    const rawDocPath = sanitizeIndexedDocPath(sj.indexedDocPath);
    const rawDocSearch = typeof sj.indexedDocSearch === 'string' ? sj.indexedDocSearch : '';
    const rawDocKind =
      typeof sj.indexedDocKind === 'string' && sj.indexedDocKind.trim()
        ? sj.indexedDocKind.trim().slice(0, 64)
        : 'all';
    const rawDocPaneOpen =
      typeof sj.indexedDocPaneOpen === 'boolean' ? sj.indexedDocPaneOpen : true;
    const rawDocListCollapsed =
      typeof sj.indexedDocListCollapsed === 'boolean' ? sj.indexedDocListCollapsed : false;
    const rawMemQueryOpen = typeof sj.memQueryOpen === 'boolean' ? sj.memQueryOpen : false;
    const rawMemQueryEngine = sj.memQueryEngine === 'docs' ? 'docs' : 'code';
    const rawMemQueryInput =
      typeof sj.memQueryInput === 'string' ? sj.memQueryInput : '.*Sync.*';
    const rawMemQueryResultText =
      typeof sj.memQueryResultText === 'string' ? sj.memQueryResultText : null;
    const rawSelectedCrate =
      typeof sj.memSelectedCrate === 'string' ? sj.memSelectedCrate.trim().slice(0, 128) : '';
    const hasGhExpandedCheckId = 'ghExpandedCheckId' in sj;
    const rawGhExpandedCheckId = hasGhExpandedCheckId
      ? typeof sj.ghExpandedCheckId === 'number' &&
        Number.isInteger(sj.ghExpandedCheckId) &&
        sj.ghExpandedCheckId > 0
        ? sj.ghExpandedCheckId
        : null
      : undefined;

    return {
      statusPanelExpanded: Boolean(row.status_panel_expanded),
      theme: row.theme === 'dark' ? 'dark' : 'light',
      activeTab: rawTab === 'memory' ? 'memory' : rawTab === 'pool' ? 'pool' : 'sync',
      memSubTab: sanitizeMemorySubTab(sj.memSubTab),
      memTimeWindows: sanitizeTimeWindowsMap(sj.memTimeWindows),
      memExpandedServers: sanitizeBooleanPanelMap(sj.memExpandedServers),
      memExpandedSessionEvents: sanitizeBooleanPanelMap(sj.memExpandedSessionEvents),
      indexedDocPath: rawDocPath,
      indexedDocSearch: rawDocSearch,
      indexedDocKind: rawDocKind,
      indexedDocPaneOpen: rawDocPaneOpen,
      indexedDocListCollapsed: rawDocListCollapsed,
      indexedDocSplitPct: sanitizeDocSplitPct(sj.indexedDocSplitPct),
      indexedDocMode: sanitizeDocMode(sj.indexedDocMode),
      memSelectedCrate: rawSelectedCrate,
      ...(hasGhExpandedCheckId ? { ghExpandedCheckId: rawGhExpandedCheckId } : {}),
      memQueryOpen: rawMemQueryOpen,
      memQueryEngine: rawMemQueryEngine,
      memQueryInput: rawMemQueryInput,
      memQueryResultText: rawMemQueryResultText,
      collapsedPanels: sanitizeBooleanPanelMap(sj.collapsedPanels),
      openHelpPanels: sanitizeBooleanPanelMap(sj.openHelpPanels),
      poolServiceFilter:
        typeof sj.poolServiceFilter === 'string' &&
        ['all', 'database', 'inference', 'email', 'oauth', 'repo', 'hub'].includes(sj.poolServiceFilter)
          ? sj.poolServiceFilter
          : 'all',
      poolStatsRefreshMinutes:
        typeof sj.poolStatsRefreshMinutes === 'number' &&
        [0, 15, 30, 60, 360].includes(sj.poolStatsRefreshMinutes)
          ? sj.poolStatsRefreshMinutes
          : 60,
    };
  } catch (err) {
    console.error('Failed to read Sync Console UI prefs from Neon:', err);
    return { ...DEFAULT_UI_PREFS, memTimeWindows: { ...DEFAULT_TIME_WINDOWS } };
  }
}

export async function updateSyncConsoleUiPrefsInDb(
  patchRaw: unknown
): Promise<SyncConsoleUiPrefs> {
  const patch = sanitizeUiPrefsPatch(patchRaw);
  const current = await getSyncConsoleUiPrefsFromDb();
  const nextGhExpandedCheckId =
    'ghExpandedCheckId' in patch ? patch.ghExpandedCheckId : current.ghExpandedCheckId;

  const next: SyncConsoleUiPrefs = {
    statusPanelExpanded:
      typeof patch.statusPanelExpanded === 'boolean'
        ? patch.statusPanelExpanded
        : current.statusPanelExpanded,
    theme: patch.theme ?? current.theme,
    activeTab: patch.activeTab ?? current.activeTab,
    memSubTab: patch.memSubTab ?? current.memSubTab,
    memTimeWindows: {
      ...current.memTimeWindows,
      ...(patch.memTimeWindows || {}),
    },
    memExpandedServers:
      patch.memExpandedServers !== undefined
        ? patch.memExpandedServers
        : current.memExpandedServers,
    memExpandedSessionEvents:
      patch.memExpandedSessionEvents !== undefined
        ? patch.memExpandedSessionEvents
        : current.memExpandedSessionEvents,
    indexedDocPath:
      'indexedDocPath' in patch ? (patch.indexedDocPath ?? null) : current.indexedDocPath,
    indexedDocSearch:
      typeof patch.indexedDocSearch === 'string'
        ? patch.indexedDocSearch
        : current.indexedDocSearch,
    indexedDocKind:
      typeof patch.indexedDocKind === 'string' ? patch.indexedDocKind : current.indexedDocKind,
    indexedDocPaneOpen:
      typeof patch.indexedDocPaneOpen === 'boolean'
        ? patch.indexedDocPaneOpen
        : current.indexedDocPaneOpen,
    indexedDocListCollapsed:
      typeof patch.indexedDocListCollapsed === 'boolean'
        ? patch.indexedDocListCollapsed
        : current.indexedDocListCollapsed,
    indexedDocSplitPct:
      typeof patch.indexedDocSplitPct === 'number'
        ? sanitizeDocSplitPct(patch.indexedDocSplitPct)
        : current.indexedDocSplitPct,
    indexedDocMode: patch.indexedDocMode ?? current.indexedDocMode,
    memSelectedCrate:
      typeof patch.memSelectedCrate === 'string'
        ? patch.memSelectedCrate
        : current.memSelectedCrate,
    ...(nextGhExpandedCheckId !== undefined ? { ghExpandedCheckId: nextGhExpandedCheckId } : {}),
    memQueryOpen:
      typeof patch.memQueryOpen === 'boolean' ? patch.memQueryOpen : current.memQueryOpen,
    memQueryEngine: patch.memQueryEngine ?? current.memQueryEngine,
    memQueryInput:
      typeof patch.memQueryInput === 'string' ? patch.memQueryInput : current.memQueryInput,
    memQueryResultText:
      'memQueryResultText' in patch
        ? (patch.memQueryResultText ?? null)
        : current.memQueryResultText,
    collapsedPanels:
      patch.collapsedPanels !== undefined
        ? mergeBooleanPanelMap(current.collapsedPanels, patch.collapsedPanels)
        : current.collapsedPanels,
    openHelpPanels:
      patch.openHelpPanels !== undefined
        ? mergeBooleanPanelMap(current.openHelpPanels, patch.openHelpPanels)
        : current.openHelpPanels,
    poolServiceFilter:
      typeof patch.poolServiceFilter === 'string'
        ? patch.poolServiceFilter
        : current.poolServiceFilter,
    poolStatsRefreshMinutes:
      typeof patch.poolStatsRefreshMinutes === 'number'
        ? patch.poolStatsRefreshMinutes
        : current.poolStatsRefreshMinutes,
  };

  const settingsPatchJson = JSON.stringify({
    activeTab: next.activeTab,
    memSubTab: next.memSubTab,
    memTimeWindows: next.memTimeWindows,
    memExpandedServers: next.memExpandedServers,
    memExpandedSessionEvents: next.memExpandedSessionEvents,
    indexedDocPath: next.indexedDocPath,
    indexedDocSearch: next.indexedDocSearch,
    indexedDocKind: next.indexedDocKind,
    indexedDocPaneOpen: next.indexedDocPaneOpen,
    indexedDocListCollapsed: next.indexedDocListCollapsed,
    indexedDocSplitPct: next.indexedDocSplitPct,
    indexedDocMode: next.indexedDocMode,
    memSelectedCrate: next.memSelectedCrate,
    ...(nextGhExpandedCheckId !== undefined ? { ghExpandedCheckId: nextGhExpandedCheckId } : {}),
    memQueryOpen: next.memQueryOpen,
    memQueryEngine: next.memQueryEngine,
    memQueryInput: next.memQueryInput,
    memQueryResultText: next.memQueryResultText,
    collapsedPanels: next.collapsedPanels,
    openHelpPanels: next.openHelpPanels,
    poolServiceFilter: next.poolServiceFilter,
    poolStatsRefreshMinutes: next.poolStatsRefreshMinutes,
  });

  const pool = await getSyncNeonPool();
  if (!pool) {
    throw new Error('Neon database connection is unavailable for Sync Console settings.');
  }
  await ensureSyncSettingsTable(pool);
  await pool.query(
    `INSERT INTO sync_console.settings (scope_key, status_panel_expanded, theme, settings_json, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, NOW())
     ON CONFLICT (scope_key) DO UPDATE
     SET status_panel_expanded = EXCLUDED.status_panel_expanded,
         theme = EXCLUDED.theme,
         settings_json = COALESCE(sync_console.settings.settings_json, '{}'::jsonb) || EXCLUDED.settings_json,
         updated_at = NOW()`,
    [DEFAULT_SETTINGS_SCOPE, next.statusPanelExpanded, next.theme, settingsPatchJson]
  );

  return next;
}

async function ensureSyncBaselinesTable(pool: Pool): Promise<void> {
  if (baselinesSchemaReady) return;
  await pool.query(`
    CREATE SCHEMA IF NOT EXISTS sync_console;
    CREATE TABLE IF NOT EXISTS sync_console.baselines (
      workspace_id TEXT NOT NULL DEFAULT 'default',
      rel_path TEXT NOT NULL,
      blob_sha TEXT NOT NULL,
      head_sha TEXT,
      source TEXT NOT NULL DEFAULT 'seed',
      content_b64 TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (workspace_id, rel_path)
    );
  `);
  baselinesSchemaReady = true;
}

export async function saveSyncBaselineInDb(record: {
  relPath: string;
  blobSha: string;
  headSha: string | null;
  source: string;
  content: Buffer;
  workspaceId?: string;
  rootDir?: string;
}): Promise<void> {
  const relPath = record.relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!relPath || !/^[a-f0-9]{40}$/i.test(record.blobSha)) {
    return;
  }
  const workspaceId = (record.workspaceId || resolveWorkspaceId(record.rootDir)).trim() || 'default';
  const pool = await getSyncNeonPool();
  if (!pool) return;
  await ensureSyncBaselinesTable(pool);
  await pool.query(
    `INSERT INTO sync_console.baselines (workspace_id, rel_path, blob_sha, head_sha, source, content_b64, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (workspace_id, rel_path) DO UPDATE
     SET blob_sha = EXCLUDED.blob_sha,
         head_sha = EXCLUDED.head_sha,
         source = EXCLUDED.source,
         content_b64 = EXCLUDED.content_b64,
         updated_at = NOW()`,
    [
      workspaceId,
      relPath,
      record.blobSha,
      record.headSha,
      record.source || 'seed',
      record.content.toString('base64'),
    ]
  );
}

export async function deleteSyncBaselineInDb(
  relPathRaw: string,
  workspaceIdArg?: string,
  rootDir?: string
): Promise<void> {
  const relPath = relPathRaw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!relPath) return;
  const workspaceId = (workspaceIdArg || resolveWorkspaceId(rootDir)).trim() || 'default';
  const pool = await getSyncNeonPool();
  if (!pool) return;
  await ensureSyncBaselinesTable(pool);
  await pool.query(
    `DELETE FROM sync_console.baselines WHERE workspace_id = $1 AND rel_path = $2`,
    [workspaceId, relPath]
  );
}

function normalizeBaselineSource(raw: string): SyncBaseSource {
  if (raw === 'pull' || raw === 'push' || raw === 'merge' || raw === 'seed') {
    return raw;
  }
  return 'seed';
}

export async function hydrateSyncBaselinesFromDb(
  rootDir?: string,
  workspaceIdArg?: string
): Promise<number> {
  const pool = await getSyncNeonPool();
  if (!pool) return 0;
  await ensureSyncBaselinesTable(pool);
  const workspaceId = (workspaceIdArg || resolveWorkspaceId(rootDir)).trim() || 'default';
  const res = await pool.query<{
    rel_path: string;
    blob_sha: string;
    head_sha: string | null;
    source: string;
    content_b64: string;
    updated_at: string;
  }>(
    `SELECT rel_path, blob_sha, head_sha, source, content_b64, updated_at
     FROM sync_console.baselines
     WHERE workspace_id = $1`,
    [workspaceId]
  );

  let restored = 0;
  for (const row of res.rows) {
    if (!row.rel_path || !/^[a-f0-9]{40}$/i.test(row.blob_sha || '')) {
      continue;
    }
    const existing = getSyncBaseSnapshot(row.rel_path, rootDir);
    if (
      existing &&
      existing.blobSha === row.blob_sha &&
      (existing.headSha ?? null) === (row.head_sha ?? null)
    ) {
      continue;
    }
    const buf = Buffer.from(row.content_b64 || '', 'base64');
    saveSyncBaseSnapshot(
      row.rel_path,
      row.blob_sha,
      buf,
      normalizeBaselineSource(row.source),
      row.head_sha ?? null,
      rootDir
    );
    restored += 1;
  }
  return restored;
}

async function ensureWorkspaceHeadsTable(pool: Pool): Promise<void> {
  if (workspaceHeadsSchemaReady) return;
  await pool.query(`
    CREATE SCHEMA IF NOT EXISTS sync_console;
    CREATE TABLE IF NOT EXISTS sync_console.workspace_heads (
      workspace_id TEXT PRIMARY KEY,
      head_sha TEXT NOT NULL,
      tree_count INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  workspaceHeadsSchemaReady = true;
}

export async function upsertWorkspaceHeadInDb(params: {
  headSha: string;
  treeCount?: number;
  workspaceId?: string;
  rootDir?: string;
}): Promise<void> {
  if (!/^[a-f0-9]{40}$/i.test(params.headSha || '')) return;
  const pool = await getSyncNeonPool();
  if (!pool) return;
  await ensureWorkspaceHeadsTable(pool);
  const workspaceId = (params.workspaceId || resolveWorkspaceId(params.rootDir)).trim() || 'default';
  await pool.query(
    `INSERT INTO sync_console.workspace_heads (workspace_id, head_sha, tree_count, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (workspace_id) DO UPDATE
     SET head_sha = EXCLUDED.head_sha,
         tree_count = EXCLUDED.tree_count,
         updated_at = NOW()`,
    [workspaceId, params.headSha, Math.max(0, Math.floor(params.treeCount ?? 0))]
  );
}

export async function getWorkspaceHeadFromDb(
  workspaceIdArg?: string,
  rootDir?: string
): Promise<{ headSha: string; treeCount: number; updatedAt: string } | null> {
  const pool = await getSyncNeonReadPool();
  if (!pool) return null;
  await ensureWorkspaceHeadsTable(pool);
  const workspaceId = (workspaceIdArg || resolveWorkspaceId(rootDir)).trim() || 'default';
  const res = await pool.query<{
    head_sha: string;
    tree_count: number;
    updated_at: string | Date;
  }>(
    `SELECT head_sha, tree_count, updated_at
     FROM sync_console.workspace_heads
     WHERE workspace_id = $1
     LIMIT 1`,
    [workspaceId]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    headSha: row.head_sha,
    treeCount: Number(row.tree_count ?? 0),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

function getLessonsJsonPath(rootDir?: string): string {
  return path.join(rootDir || getSyncRootDir(), 'docs', 'memory-lessons.json');
}

function normalizeLessonTimestamp(updatedAt?: string, createdAt?: string): number {
  const candidate = (updatedAt || '').trim();
  if (candidate) {
    const parsed = Date.parse(candidate);
    if (!Number.isNaN(parsed)) return parsed;
  }
  const day = (createdAt || '').trim();
  if (day) {
    const parsedDay = Date.parse(day.length === 10 ? `${day}T00:00:00.000Z` : day);
    if (!Number.isNaN(parsedDay)) return parsedDay;
  }
  return 0;
}

export function readLocalMemoryLessons(rootDir?: string): MemoryLessonRecord[] {
  const filePath = getLessonsJsonPath(rootDir);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    const today = new Date().toISOString().slice(0, 10);
    const out: MemoryLessonRecord[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === 'string' ? rec.id.trim() : '';
      const summary = typeof rec.summary === 'string' ? rec.summary.trim() : '';
      if (!id || !summary || seen.has(id)) continue;
      seen.add(id);
      const createdAt =
        typeof rec.created_at === 'string' && rec.created_at.trim()
          ? rec.created_at.trim()
          : today;
      const updatedAt =
        typeof rec.updated_at === 'string' && rec.updated_at.trim()
          ? rec.updated_at.trim()
          : undefined;
      out.push({
        id,
        category:
          typeof rec.category === 'string' && rec.category.trim()
            ? rec.category.trim()
            : 'general',
        summary,
        status:
          typeof rec.status === 'string' && rec.status.trim()
            ? rec.status.trim()
            : 'verified',
        created_at: createdAt,
        ...(updatedAt ? { updated_at: updatedAt } : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function writeLocalMemoryLessons(
  lessons: MemoryLessonRecord[],
  rootDir?: string
): boolean {
  const filePath = getLessonsJsonPath(rootDir);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const serialized = `${JSON.stringify(lessons, null, 2)}\n`;
  if (fs.existsSync(filePath)) {
    try {
      if (fs.readFileSync(filePath, 'utf8') === serialized) {
        return false;
      }
    } catch {
      // Rewrite below
    }
  }
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, serialized, 'utf8');
  fs.renameSync(tmpPath, filePath);
  return true;
}

async function ensureMemoryLessonsTable(pool: Pool): Promise<void> {
  if (memoryLessonsSchemaReady) return;
  await pool.query(`
    CREATE SCHEMA IF NOT EXISTS sync_console;
    CREATE TABLE IF NOT EXISTS sync_console.memory_lessons (
      lesson_id TEXT PRIMARY KEY,
      category TEXT NOT NULL DEFAULT 'general',
      summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'verified',
      created_at TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  memoryLessonsSchemaReady = true;
}

export async function getMemoryLessonsFromDb(): Promise<MemoryLessonRecord[]> {
  const pool = await getSyncNeonReadPool();
  if (!pool) return [];
  await ensureMemoryLessonsTable(pool);
  const res = await pool.query<{
    lesson_id: string;
    category: string;
    summary: string;
    status: string;
    created_at: string;
    updated_at: string | Date;
  }>(
    `SELECT lesson_id, category, summary, status, created_at, updated_at
     FROM sync_console.memory_lessons
     ORDER BY created_at ASC, lesson_id ASC`
  );
  return res.rows.map((row) => ({
    id: row.lesson_id,
    category: row.category || 'general',
    summary: row.summary || '',
    status: row.status || 'verified',
    created_at: row.created_at || new Date().toISOString().slice(0, 10),
    updated_at:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : String(row.updated_at || new Date().toISOString()),
  }));
}

export async function upsertMemoryLessonInDb(lesson: MemoryLessonRecord): Promise<void> {
  const id = lesson.id.trim();
  const summary = lesson.summary.trim();
  if (!id || !summary) return;
  const pool = await getSyncNeonPool();
  if (!pool) return;
  await ensureMemoryLessonsTable(pool);
  const updatedIso = lesson.updated_at?.trim() || new Date().toISOString();
  await pool.query(
    `INSERT INTO sync_console.memory_lessons (lesson_id, category, summary, status, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6::timestamptz)
     ON CONFLICT (lesson_id) DO UPDATE
     SET category = EXCLUDED.category,
         summary = EXCLUDED.summary,
         status = EXCLUDED.status,
         created_at = EXCLUDED.created_at,
         updated_at = EXCLUDED.updated_at`,
    [
      id,
      lesson.category?.trim() || 'general',
      summary,
      lesson.status?.trim() || 'verified',
      lesson.created_at?.trim() || new Date().toISOString().slice(0, 10),
      updatedIso,
    ]
  );
}

export async function syncMemoryLessonsWithDb(rootDir?: string): Promise<{
  neonAvailable: boolean;
  totalCount: number;
  writtenToDisk: boolean;
  pushedToDb: number;
  pulledFromDb: number;
  lessons: MemoryLessonRecord[];
}> {
  const localLessons = readLocalMemoryLessons(rootDir);
  const pool = await getSyncNeonPool();
  if (!pool) {
    return {
      neonAvailable: false,
      totalCount: localLessons.length,
      writtenToDisk: false,
      pushedToDb: 0,
      pulledFromDb: 0,
      lessons: localLessons,
    };
  }

  await ensureMemoryLessonsTable(pool);
  const dbLessons = await getMemoryLessonsFromDb();

  const mergedById = new Map<string, MemoryLessonRecord>();
  const dbById = new Map<string, MemoryLessonRecord>();
  for (const row of dbLessons) {
    dbById.set(row.id, row);
    mergedById.set(row.id, row);
  }

  let pulledFromDb = 0;
  let pushedToDb = 0;
  const toUpsertInDb: MemoryLessonRecord[] = [];
  const localById = new Map(localLessons.map((l) => [l.id, l]));

  for (const dbRow of dbLessons) {
    if (!localById.has(dbRow.id)) {
      pulledFromDb += 1;
    }
  }

  for (const localRow of localLessons) {
    const dbRow = dbById.get(localRow.id);
    if (!dbRow) {
      mergedById.set(localRow.id, localRow);
      toUpsertInDb.push(localRow);
      continue;
    }

    const sameBody =
      dbRow.category === localRow.category &&
      dbRow.summary === localRow.summary &&
      dbRow.status === localRow.status;
    if (sameBody) {
      mergedById.set(localRow.id, {
        ...dbRow,
        created_at: localRow.created_at || dbRow.created_at,
      });
      continue;
    }

    const localTs = normalizeLessonTimestamp(localRow.updated_at, localRow.created_at);
    const dbTs = normalizeLessonTimestamp(dbRow.updated_at, dbRow.created_at);
    if (localTs > dbTs) {
      mergedById.set(localRow.id, localRow);
      toUpsertInDb.push(localRow);
    } else {
      mergedById.set(localRow.id, dbRow);
      pulledFromDb += 1;
    }
  }

  for (const item of toUpsertInDb) {
    await upsertMemoryLessonInDb(item);
    pushedToDb += 1;
  }

  const ordered: MemoryLessonRecord[] = [];
  const emitted = new Set<string>();
  for (const localRow of localLessons) {
    const chosen = mergedById.get(localRow.id);
    if (chosen && !emitted.has(chosen.id)) {
      ordered.push(chosen);
      emitted.add(chosen.id);
    }
  }
  const extraFromDb = Array.from(mergedById.values())
    .filter((item) => !emitted.has(item.id))
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  ordered.push(...extraFromDb);

  const writtenToDisk = writeLocalMemoryLessons(ordered, rootDir);
  return {
    neonAvailable: true,
    totalCount: ordered.length,
    writtenToDisk,
    pushedToDb,
    pulledFromDb,
    lessons: ordered,
  };
}

export interface ToolUpgradeRecord {
  toolKey: string;
  displayName: string;
  ecosystem: string;
  installedVersion: string | null;
  installedDate?: string | null;
  installedCommit?: string | null;
  latestVersion: string | null;
  latestDate?: string | null;
  latestCommit?: string | null;
  releaseUrl: string | null;
  releaseTitle: string | null;
  releasePublishedAt: string | null;
  releaseNews: string | null;
  upgradeAvailable: boolean;
  checkedAt: string;
}

export interface ToolUpgradeProposalRecord {
  proposalId: string;
  toolKey: string;
  displayName: string;
  fromVersion: string | null;
  toVersion: string;
  triggerKind: string;
  title: string;
  summary: string;
  releaseUrl: string | null;
  adrPath: string | null;
  status: 'open' | 'accepted' | 'dismissed';
  createdAt: string;
  updatedAt: string;
}

async function ensureToolUpgradesSchema(pool: Pool): Promise<void> {
  if (toolUpgradesSchemaReady) return;
  await pool.query(`
    CREATE SCHEMA IF NOT EXISTS sync_console;
    CREATE TABLE IF NOT EXISTS sync_console.tool_upgrades (
      tool_key TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      ecosystem TEXT NOT NULL,
      installed_version TEXT,
      installed_date TEXT,
      installed_commit TEXT,
      latest_version TEXT,
      latest_date TEXT,
      latest_commit TEXT,
      release_url TEXT,
      release_title TEXT,
      release_published_at TEXT,
      release_news TEXT,
      upgrade_available BOOLEAN NOT NULL DEFAULT FALSE,
      checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE sync_console.tool_upgrades
      ADD COLUMN IF NOT EXISTS installed_date TEXT,
      ADD COLUMN IF NOT EXISTS installed_commit TEXT,
      ADD COLUMN IF NOT EXISTS latest_date TEXT,
      ADD COLUMN IF NOT EXISTS latest_commit TEXT;
    CREATE TABLE IF NOT EXISTS sync_console.tool_upgrade_proposals (
      proposal_id TEXT PRIMARY KEY,
      tool_key TEXT NOT NULL,
      display_name TEXT NOT NULL,
      from_version TEXT,
      to_version TEXT NOT NULL,
      trigger_kind TEXT NOT NULL DEFAULT 'release',
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      release_url TEXT,
      adr_path TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'dismissed')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE sync_console.tool_upgrade_proposals
      ADD COLUMN IF NOT EXISTS adr_path TEXT;
  `);
  toolUpgradesSchemaReady = true;
}

export async function upsertToolUpgradeSnapshotInDb(record: ToolUpgradeRecord): Promise<void> {
  const pool = await getSyncNeonPool();
  if (!pool) return;
  await ensureToolUpgradesSchema(pool);
  await pool.query(
    `INSERT INTO sync_console.tool_upgrades (
       tool_key, display_name, ecosystem, installed_version, installed_date, installed_commit,
       latest_version, latest_date, latest_commit, release_url, release_title,
       release_published_at, release_news, upgrade_available, checked_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::timestamptz)
     ON CONFLICT (tool_key) DO UPDATE
     SET display_name = EXCLUDED.display_name,
         ecosystem = EXCLUDED.ecosystem,
         installed_version = EXCLUDED.installed_version,
         installed_date = EXCLUDED.installed_date,
         installed_commit = EXCLUDED.installed_commit,
         latest_version = EXCLUDED.latest_version,
         latest_date = EXCLUDED.latest_date,
         latest_commit = EXCLUDED.latest_commit,
         release_url = EXCLUDED.release_url,
         release_title = EXCLUDED.release_title,
         release_published_at = EXCLUDED.release_published_at,
         release_news = EXCLUDED.release_news,
         upgrade_available = EXCLUDED.upgrade_available,
         checked_at = EXCLUDED.checked_at`,
    [
      record.toolKey,
      record.displayName,
      record.ecosystem,
      record.installedVersion,
      record.installedDate ?? null,
      record.installedCommit ?? null,
      record.latestVersion,
      record.latestDate ?? null,
      record.latestCommit ?? null,
      record.releaseUrl,
      record.releaseTitle,
      record.releasePublishedAt,
      record.releaseNews,
      record.upgradeAvailable,
      record.checkedAt || new Date().toISOString(),
    ]
  );
}

export async function listToolUpgradesFromDb(): Promise<ToolUpgradeRecord[]> {
  const pool = await getSyncNeonReadPool();
  if (!pool) return [];
  await ensureToolUpgradesSchema(pool);
  const res = await pool.query<{
    tool_key: string;
    display_name: string;
    ecosystem: string;
    installed_version: string | null;
    installed_date: string | null;
    installed_commit: string | null;
    latest_version: string | null;
    latest_date: string | null;
    latest_commit: string | null;
    release_url: string | null;
    release_title: string | null;
    release_published_at: string | null;
    release_news: string | null;
    upgrade_available: boolean;
    checked_at: string | Date;
  }>(
    `SELECT tool_key, display_name, ecosystem, installed_version, installed_date, installed_commit,
            latest_version, latest_date, latest_commit, release_url, release_title,
            release_published_at, release_news, upgrade_available, checked_at
     FROM sync_console.tool_upgrades
     ORDER BY upgrade_available DESC, tool_key ASC`
  );
  return res.rows.map((row) => ({
    toolKey: row.tool_key,
    displayName: row.display_name,
    ecosystem: row.ecosystem,
    installedVersion: row.installed_version,
    installedDate: row.installed_date ?? null,
    installedCommit: row.installed_commit ?? null,
    latestVersion: row.latest_version,
    latestDate: row.latest_date ?? row.release_published_at ?? null,
    latestCommit: row.latest_commit ?? null,
    releaseUrl: row.release_url,
    releaseTitle: row.release_title,
    releasePublishedAt: row.release_published_at,
    releaseNews: row.release_news,
    upgradeAvailable: Boolean(row.upgrade_available),
    checkedAt:
      row.checked_at instanceof Date ? row.checked_at.toISOString() : String(row.checked_at),
  }));
}

export async function createToolUpgradeProposalInDb(input: {
  proposalId: string;
  toolKey: string;
  displayName: string;
  fromVersion: string | null;
  toVersion: string;
  triggerKind: string;
  title: string;
  summary: string;
  releaseUrl: string | null;
  adrPath?: string | null;
}): Promise<{ inserted: boolean; proposal: ToolUpgradeProposalRecord | null }> {
  const pool = await getSyncNeonPool();
  if (!pool) return { inserted: false, proposal: null };
  await ensureToolUpgradesSchema(pool);
  const res = await pool.query<{
    proposal_id: string;
    tool_key: string;
    display_name: string;
    from_version: string | null;
    to_version: string;
    trigger_kind: string;
    title: string;
    summary: string;
    release_url: string | null;
    adr_path: string | null;
    status: string;
    created_at: string | Date;
    updated_at: string | Date;
  }>(
    `INSERT INTO sync_console.tool_upgrade_proposals (
       proposal_id, tool_key, display_name, from_version, to_version,
       trigger_kind, title, summary, release_url, adr_path, status
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'open')
     ON CONFLICT (proposal_id) DO NOTHING
     RETURNING proposal_id, tool_key, display_name, from_version, to_version,
               trigger_kind, title, summary, release_url, adr_path, status, created_at, updated_at`,
    [
      input.proposalId,
      input.toolKey,
      input.displayName,
      input.fromVersion,
      input.toVersion,
      input.triggerKind,
      input.title,
      input.summary,
      input.releaseUrl,
      input.adrPath ?? null,
    ]
  );
  const row = res.rows[0];
  if (!row) return { inserted: false, proposal: null };
  return {
    inserted: true,
    proposal: {
      proposalId: row.proposal_id,
      toolKey: row.tool_key,
      displayName: row.display_name,
      fromVersion: row.from_version,
      toVersion: row.to_version,
      triggerKind: row.trigger_kind,
      title: row.title,
      summary: row.summary,
      releaseUrl: row.release_url,
      adrPath: row.adr_path ?? null,
      status:
        row.status === 'accepted' || row.status === 'dismissed' ? row.status : 'open',
      createdAt:
        row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      updatedAt:
        row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
    },
  };
}

export async function listToolUpgradeProposalsFromDb(): Promise<ToolUpgradeProposalRecord[]> {
  const pool = await getSyncNeonReadPool();
  if (!pool) return [];
  await ensureToolUpgradesSchema(pool);
  const res = await pool.query<{
    proposal_id: string;
    tool_key: string;
    display_name: string;
    from_version: string | null;
    to_version: string;
    trigger_kind: string;
    title: string;
    summary: string;
    release_url: string | null;
    adr_path: string | null;
    status: string;
    created_at: string | Date;
    updated_at: string | Date;
  }>(
    `SELECT proposal_id, tool_key, display_name, from_version, to_version,
            trigger_kind, title, summary, release_url, adr_path, status, created_at, updated_at
     FROM sync_console.tool_upgrade_proposals
     ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'accepted' THEN 1 ELSE 2 END,
              created_at DESC
     LIMIT 60`
  );
  return res.rows.map((row) => ({
    proposalId: row.proposal_id,
    toolKey: row.tool_key,
    displayName: row.display_name,
    fromVersion: row.from_version,
    toVersion: row.to_version,
    triggerKind: row.trigger_kind,
    title: row.title,
    summary: row.summary,
    releaseUrl: row.release_url,
    adrPath: row.adr_path ?? null,
    status: row.status === 'accepted' || row.status === 'dismissed' ? row.status : 'open',
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  }));
}

export async function updateToolUpgradeProposalAdrPathInDb(
  proposalId: string,
  adrPath: string
): Promise<void> {
  const pool = await getSyncNeonPool();
  if (!pool || !proposalId || !adrPath) return;
  await ensureToolUpgradesSchema(pool);
  await pool.query(
    `UPDATE sync_console.tool_upgrade_proposals
     SET adr_path = $2
     WHERE proposal_id = $1 AND (adr_path IS NULL OR adr_path <> $2)`,
    [proposalId, adrPath]
  );
}

export async function updateToolUpgradeProposalStatusInDb(
  proposalId: string,
  status: 'accepted' | 'dismissed' | 'open'
): Promise<ToolUpgradeProposalRecord | null> {
  const pool = await getSyncNeonPool();
  if (!pool) return null;
  await ensureToolUpgradesSchema(pool);
  const res = await pool.query<{
    proposal_id: string;
    tool_key: string;
    display_name: string;
    from_version: string | null;
    to_version: string;
    trigger_kind: string;
    title: string;
    summary: string;
    release_url: string | null;
    adr_path: string | null;
    status: string;
    created_at: string | Date;
    updated_at: string | Date;
  }>(
    `UPDATE sync_console.tool_upgrade_proposals
     SET status = $2, updated_at = NOW()
     WHERE proposal_id = $1
     RETURNING proposal_id, tool_key, display_name, from_version, to_version,
               trigger_kind, title, summary, release_url, adr_path, status, created_at, updated_at`,
    [proposalId, status]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    proposalId: row.proposal_id,
    toolKey: row.tool_key,
    displayName: row.display_name,
    fromVersion: row.from_version,
    toVersion: row.to_version,
    triggerKind: row.trigger_kind,
    title: row.title,
    summary: row.summary,
    releaseUrl: row.release_url,
    adrPath: row.adr_path ?? null,
    status: row.status === 'accepted' || row.status === 'dismissed' ? row.status : 'open',
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

export interface MemoryOpEventRecord {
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

export function buildMemoryOpEventKey(ev: {
  server: string;
  ts: string;
  op: string;
  target: string;
}): string {
  const tsParsed = Date.parse(ev.ts || '');
  const normTs = Number.isNaN(tsParsed) ? ev.ts.trim() : new Date(tsParsed).toISOString();
  const raw = `${ev.server.trim()}|${normTs}|${ev.op.trim()}|${String(ev.target || '').trim()}`;
  return `op_${crypto.createHash('sha1').update(raw).digest('hex').slice(0, 24)}`;
}

async function ensureMemoryOpEventsSchema(pool: Pool): Promise<void> {
  if (memoryOpEventsSchemaReady) return;
  await pool.query(`
    CREATE SCHEMA IF NOT EXISTS sync_console;
    CREATE TABLE IF NOT EXISTS sync_console.memory_op_events (
      event_key TEXT PRIMARY KEY,
      server TEXT NOT NULL,
      ts TIMESTAMPTZ NOT NULL,
      op TEXT NOT NULL,
      target TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ok',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      detail TEXT,
      tool_brand TEXT,
      tool_version TEXT
    );
    ALTER TABLE sync_console.memory_op_events ADD COLUMN IF NOT EXISTS tool_brand TEXT;
    ALTER TABLE sync_console.memory_op_events ADD COLUMN IF NOT EXISTS tool_version TEXT;
    CREATE INDEX IF NOT EXISTS memory_op_events_ts_idx
      ON sync_console.memory_op_events (ts DESC);
  `);
  memoryOpEventsSchemaReady = true;
}

export async function upsertMemoryOpEventsInDb(events: MemoryOpEventRecord[]): Promise<number> {
  if (!Array.isArray(events) || events.length === 0) return 0;
  const pool = await getSyncNeonPool();
  if (!pool) return 0;
  await ensureMemoryOpEventsSchema(pool);

  const normalized = events
    .filter((ev) => ev && typeof ev.server === 'string' && typeof ev.op === 'string')
    .map((ev) => {
      const tsParsed = Date.parse(ev.ts || '');
      const isoTs = Number.isNaN(tsParsed) ? new Date().toISOString() : new Date(tsParsed).toISOString();
      const server = ev.server.trim() || 'unknown';
      const op = ev.op.trim() || 'op';
      const target = String(ev.target || '').trim();
      const status = String(ev.status || 'ok').trim() || 'ok';
      const durationMs = Math.max(0, Math.round(Number(ev.durationMs) || 0));
      const detail = typeof ev.detail === 'string' && ev.detail.trim() ? ev.detail.trim() : null;
      const toolBrand =
        typeof ev.toolBrand === 'string' && ev.toolBrand.trim() ? ev.toolBrand.trim() : null;
      const toolVersion =
        typeof ev.toolVersion === 'string' && ev.toolVersion.trim() ? ev.toolVersion.trim() : null;
      const eventKey = buildMemoryOpEventKey({ server, ts: isoTs, op, target });
      return { eventKey, server, isoTs, op, target, status, durationMs, detail, toolBrand, toolVersion };
    });

  if (normalized.length === 0) return 0;

  let totalInserted = 0;
  const batchSize = 250;
  for (let i = 0; i < normalized.length; i += batchSize) {
    const batch = normalized.slice(i, i + batchSize);
    const keys = batch.map((n) => n.eventKey);
    const servers = batch.map((n) => n.server);
    const timestamps = batch.map((n) => n.isoTs);
    const ops = batch.map((n) => n.op);
    const targets = batch.map((n) => n.target);
    const statuses = batch.map((n) => n.status);
    const durations = batch.map((n) => n.durationMs);
    const details = batch.map((n) => n.detail);
    const toolBrands = batch.map((n) => n.toolBrand);
    const toolVersions = batch.map((n) => n.toolVersion);

    const res = await pool.query(
      `INSERT INTO sync_console.memory_op_events (
         event_key, server, ts, op, target, status, duration_ms, detail, tool_brand, tool_version
       )
       SELECT * FROM UNNEST(
         $1::text[],
         $2::text[],
         $3::timestamptz[],
         $4::text[],
         $5::text[],
         $6::text[],
         $7::integer[],
         $8::text[],
         $9::text[],
         $10::text[]
       )
       ON CONFLICT (event_key) DO UPDATE SET
         target = CASE
           WHEN LENGTH(EXCLUDED.target) > LENGTH(sync_console.memory_op_events.target)
             THEN EXCLUDED.target
           ELSE sync_console.memory_op_events.target
         END,
         detail = CASE
           WHEN EXCLUDED.detail IS NOT NULL AND LENGTH(EXCLUDED.detail) > COALESCE(LENGTH(sync_console.memory_op_events.detail), 0)
             THEN EXCLUDED.detail
           ELSE sync_console.memory_op_events.detail
         END,
         tool_brand = COALESCE(sync_console.memory_op_events.tool_brand, EXCLUDED.tool_brand),
         tool_version = COALESCE(sync_console.memory_op_events.tool_version, EXCLUDED.tool_version)`,
      [keys, servers, timestamps, ops, targets, statuses, durations, details, toolBrands, toolVersions]
    );
    totalInserted += res.rowCount ?? 0;
  }
  return totalInserted;
}

export async function listMemoryOpEventsFromDb(
  sinceIso?: string | null,
  limit = 2000
): Promise<MemoryOpEventRecord[]> {
  const pool = await getSyncNeonReadPool();
  if (!pool) return [];
  await ensureMemoryOpEventsSchema(pool);

  const safeLimit = Math.max(1, Math.min(5000, Math.floor(Number(limit) || 2000)));
  const validSince =
    typeof sinceIso === 'string' && sinceIso.trim() && !Number.isNaN(Date.parse(sinceIso))
      ? new Date(Date.parse(sinceIso)).toISOString()
      : null;

  const res = validSince
    ? await pool.query<{
        event_key: string;
        server: string;
        ts: string | Date;
        op: string;
        target: string;
        status: string;
        duration_ms: number;
        detail: string | null;
        tool_brand: string | null;
        tool_version: string | null;
      }>(
        `SELECT event_key, server, ts, op, target, status, duration_ms, detail, tool_brand, tool_version
         FROM sync_console.memory_op_events
         WHERE ts >= $1::timestamptz
         ORDER BY ts DESC
         LIMIT $2`,
        [validSince, safeLimit]
      )
    : await pool.query<{
        event_key: string;
        server: string;
        ts: string | Date;
        op: string;
        target: string;
        status: string;
        duration_ms: number;
        detail: string | null;
        tool_brand: string | null;
        tool_version: string | null;
      }>(
        `SELECT event_key, server, ts, op, target, status, duration_ms, detail, tool_brand, tool_version
         FROM sync_console.memory_op_events
         ORDER BY ts DESC
         LIMIT $1`,
        [safeLimit]
      );

  return res.rows.map((row) => ({
    id: row.event_key,
    server: row.server,
    ts: row.ts instanceof Date ? row.ts.toISOString() : String(row.ts),
    op: row.op,
    target: row.target || '',
    status: row.status || 'ok',
    durationMs: Number(row.duration_ms) || 0,
    ...(row.detail ? { detail: row.detail } : {}),
    ...(row.tool_brand ? { toolBrand: row.tool_brand } : {}),
    ...(row.tool_version ? { toolVersion: row.tool_version } : {}),
  }));
}

function replaceUriDatabase(baseUrl: string, databaseName: string): string {
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${databaseName}`;
  return parsed.toString();
}

function quotePgIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

export interface PulsedDbClients {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
  close?: () => Promise<void>;
}

export async function runPulsedSyncForDatabase(params: {
  database: string;
  primaryClient: PulsedDbClients;
  backupClient: PulsedDbClients;
  maxWaitMs?: number;
  pollIntervalMs?: number;
}): Promise<NeonPulseDbResult> {
  const { database, primaryClient, backupClient } = params;
  const maxWaitMs = Math.max(1000, params.maxWaitMs ?? 25_000);
  const pollIntervalMs = Math.max(50, params.pollIntervalMs ?? 500);

  const subRes = await backupClient.query(
    `SELECT subname, subenabled, subslotname
     FROM pg_subscription
     WHERE subdbid = (SELECT oid FROM pg_database WHERE datname = current_database())
     ORDER BY subname ASC`
  );
  const subscriptions = (subRes.rows || [])
    .map((r) => String(r.subname || '').trim())
    .filter(Boolean);

  if (subscriptions.length === 0) {
    return {
      database,
      subscriptions: [],
      lagBytesBefore: null,
      lagBytesAfter: null,
      sequencesSynced: 0,
      skipped: true,
      skipReason: 'No pg_subscription configured on backup database',
    };
  }

  let lagBytesBefore: number | null = null;
  let lagBytesAfter: number | null = null;
  let sequencesSynced = 0;

  try {
    const slotBeforeRes = await primaryClient.query(
      `SELECT COALESCE(MAX(pg_wal_lsn_diff(pg_current_wal_lsn(), confirmed_flush_lsn)), 0)::bigint AS lag_bytes
       FROM pg_replication_slots`
    );
    lagBytesBefore = Number(slotBeforeRes.rows[0]?.lag_bytes ?? 0);

    for (const sub of subscriptions) {
      await backupClient.query(`ALTER SUBSCRIPTION ${quotePgIdent(sub)} ENABLE`);
    }

    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      const [slotRes, relRes] = await Promise.all([
        primaryClient.query(
          `SELECT COALESCE(MAX(pg_wal_lsn_diff(pg_current_wal_lsn(), confirmed_flush_lsn)), 0)::bigint AS lag_bytes
           FROM pg_replication_slots`
        ),
        backupClient.query(
          `SELECT COUNT(*)::int AS unready_count
           FROM pg_subscription_rel
           WHERE srsubstate <> 'r'`
        ),
      ]);
      lagBytesAfter = Number(slotRes.rows[0]?.lag_bytes ?? 0);
      const unready = Number(relRes.rows[0]?.unready_count ?? 0);
      if (lagBytesAfter === 0 && unready === 0) {
        break;
      }
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }

    // PostgreSQL 18 logical replication excludes sequences; synchronize all sequence values cleanly
    const seqMetaRes = await primaryClient.query(
      `SELECT n.nspname AS schema_name,
              c.relname AS seq_name,
              t.relname AS table_name,
              a.attname AS column_name
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       LEFT JOIN pg_depend d ON d.objid = c.oid AND d.deptype IN ('a', 'i')
       LEFT JOIN pg_class t ON t.oid = d.refobjid
       LEFT JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid
       WHERE c.relkind = 'S'
         AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
       ORDER BY n.nspname ASC, c.relname ASC`
    );

    for (const row of seqMetaRes.rows || []) {
      const schemaName = String(row.schema_name || '').trim();
      const seqName = String(row.seq_name || '').trim();
      if (!schemaName || !seqName) continue;
      const qualSeq = `${quotePgIdent(schemaName)}.${quotePgIdent(seqName)}`;
      let targetVal = 0;
      const tableName = row.table_name ? String(row.table_name).trim() : '';
      const colName = row.column_name ? String(row.column_name).trim() : '';

      if (tableName && colName) {
        const maxRes = await backupClient.query(
          `SELECT COALESCE(MAX(${quotePgIdent(colName)}), 0)::bigint AS max_val
           FROM ${quotePgIdent(schemaName)}.${quotePgIdent(tableName)}`
        );
        targetVal = Number(maxRes.rows[0]?.max_val ?? 0);
      } else {
        const srcSeqRes = await primaryClient.query(
          `SELECT last_value::bigint AS last_value, is_called FROM ${qualSeq}`
        );
        targetVal = Number(srcSeqRes.rows[0]?.last_value ?? 0);
      }

      if (targetVal > 0) {
        await backupClient.query(`SELECT setval($1::regclass, $2::bigint, true)`, [
          `${schemaName}.${seqName}`,
          targetVal,
        ]);
        sequencesSynced += 1;
      }
    }

    return {
      database,
      subscriptions,
      lagBytesBefore,
      lagBytesAfter,
      sequencesSynced,
      skipped: false,
    };
  } finally {
    for (const sub of subscriptions) {
      await backupClient.query(`ALTER SUBSCRIPTION ${quotePgIdent(sub)} DISABLE`).catch(() => {});
    }
  }
}

export async function ensureStandbySubscriptionsDisabled(
  databases: string[] = ['exofactory', 'exoflow', 'exonovel']
): Promise<void> {
  const backupBase = nodeBundles.backup.unpooledUrl;
  if (!backupBase) return;
  for (const dbName of databases) {
    const pool = new Pool({
      connectionString: replaceUriDatabase(backupBase, dbName),
      max: 1,
      idleTimeoutMillis: 5000,
    });
    try {
      const subs = await pool.query<{ subname: string; subenabled: boolean }>(
        `SELECT subname, subenabled FROM pg_subscription WHERE subenabled = TRUE`
      );
      for (const row of subs.rows || []) {
        if (row.subname) {
          await pool.query(`ALTER SUBSCRIPTION ${quotePgIdent(row.subname)} DISABLE`);
        }
      }
    } catch {
      // Non-fatal if database does not exist or unreachable
    } finally {
      await pool.end().catch(() => {});
    }
  }
}

export async function pulseNeonLogicalReplication(options?: {
  databases?: string[];
  force?: boolean;
  maxWaitMs?: number;
}): Promise<NeonPulseSyncReport> {
  if (pulseInFlightPromise) {
    return pulseInFlightPromise;
  }

  pulseInFlightPromise = (async () => {
    const executedAt = new Date().toISOString();
    const diag = await refreshDualNeonCoordinator(true);
    const databases = options?.databases || ['exofactory', 'exoflow', 'exonovel'];

    if (!diag.primary.configured || !diag.backup.configured) {
      lastPulseAtIso = executedAt;
      lastPulseStatusMsg = 'skipped: dual Neon not configured';
      return {
        ok: true,
        executedAt,
        activeWriter: diag.activeWriter,
        skipped: true,
        reason: 'Dual Neon configuration incomplete',
        databases: [],
      };
    }

    if (diag.activeWriter !== 'primary' && !options?.force) {
      await ensureStandbySubscriptionsDisabled(databases);
      lastPulseAtIso = executedAt;
      lastPulseStatusMsg = 'skipped: backup is active writer (subscriptions paused)';
      return {
        ok: true,
        executedAt,
        activeWriter: diag.activeWriter,
        skipped: true,
        reason: 'Active writer is on backup; forward primary->backup replication paused to protect backup writes and spare primary compute budget',
        databases: [],
      };
    }

    const primaryUnpooled = nodeBundles.primary.unpooledUrl;
    const backupUnpooled = nodeBundles.backup.unpooledUrl;
    if (!primaryUnpooled || !backupUnpooled) {
      return {
        ok: false,
        executedAt,
        activeWriter: diag.activeWriter,
        skipped: true,
        reason: 'Unpooled connection URIs unavailable for pulsed replication',
        databases: [],
      };
    }

    const results: NeonPulseDbResult[] = [];
    let allOk = true;

    for (const dbName of databases) {
      const pPool = new Pool({ connectionString: replaceUriDatabase(primaryUnpooled, dbName), max: 2, idleTimeoutMillis: 10_000 });
      const bPool = new Pool({ connectionString: replaceUriDatabase(backupUnpooled, dbName), max: 2, idleTimeoutMillis: 10_000 });
      try {
        const res = await runPulsedSyncForDatabase({
          database: dbName,
          primaryClient: pPool,
          backupClient: bPool,
          maxWaitMs: options?.maxWaitMs,
        });
        results.push(res);
      } catch (err) {
        allOk = false;
        results.push({
          database: dbName,
          subscriptions: [],
          lagBytesBefore: null,
          lagBytesAfter: null,
          sequencesSynced: 0,
          skipped: false,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        await Promise.all([pPool.end().catch(() => {}), bPool.end().catch(() => {})]);
      }
    }

    lastPulseAtIso = executedAt;
    lastPulseStatusMsg = allOk ? 'completed cleanly' : 'completed with errors';
    return {
      ok: allOk,
      executedAt,
      activeWriter: diag.activeWriter,
      skipped: false,
      reason: allOk ? 'Pulsed logical replication and sequence sync completed' : 'One or more databases reported pulse errors',
      databases: results,
    };
  })();

  try {
    return await pulseInFlightPromise;
  } finally {
    pulseInFlightPromise = null;
  }
}

export function startNeonPulseScheduler(): void {
  // Strictly change-driven: periodic 15-minute Neon coordinator polling is disabled
  // so idle Neon projects scale to zero without burning compute or egress quota.
  // Pulsed sync executes only on explicit trigger or real peer write events.
  if (pulseSchedulerTimer) {
    clearInterval(pulseSchedulerTimer);
    pulseSchedulerTimer = null;
  }
}

export function stopNeonPulseScheduler(): void {
  if (pulseSchedulerTimer) {
    clearInterval(pulseSchedulerTimer);
    pulseSchedulerTimer = null;
  }
  stopPeerReplListener();
}

export async function probeNeonProjectMetadataOnly(
  apiKey: string,
  explicitProjectId?: string | null
): Promise<{
  reachable: boolean;
  withinBudget: boolean;
  usageRatio: number | null;
  quotaResetAt: string | null;
  reason: string;
  metadata?: Record<string, unknown>;
}> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return {
      reachable: false,
      withinBudget: false,
      usageRatio: null,
      quotaResetAt: null,
      reason: 'Missing Neon API key',
    };
  }
  let project: Record<string, unknown> | null = null;
  if (explicitProjectId?.trim()) {
    const res = await neonApiGetJson(
      `https://console.neon.tech/api/v2/projects/${encodeURIComponent(explicitProjectId.trim())}`,
      cleanKey
    );
    if (res.status === 423 || res.status === 402) {
      return {
        reachable: false,
        withinBudget: false,
        usageRatio: 1.0,
        quotaResetAt: null,
        reason: `Neon API HTTP ${res.status} (quota locked)`,
      };
    }
    if (res.ok && res.data?.project && typeof res.data.project === 'object') {
      project = res.data.project as Record<string, unknown>;
    }
  }
  if (!project) {
    const resolved = await resolveProjectFromNeonApi({
      role: 'primary',
      configured: true,
      apiKey: cleanKey,
      explicitProjectId: explicitProjectId?.trim() || null,
      branchName: 'production',
      databaseName: 'exonovel',
      roleNameOverride: null,
      explicitPooledUrl: null,
      explicitUnpooledUrl: null,
    });
    project = resolved.project;
    if (!project && resolved.error) {
      return {
        reachable: false,
        withinBudget: false,
        usageRatio: null,
        quotaResetAt: null,
        reason: resolved.error,
      };
    }
  }
  if (!project) {
    return {
      reachable: false,
      withinBudget: false,
      usageRatio: null,
      quotaResetAt: null,
      reason: 'Neon project metadata unavailable',
    };
  }

  const computeSec = Number(project.compute_time_seconds ?? 0);
  const cuUsed = computeSec / 3600;
  const cuCap = Math.max(1, Number(process.env.NEON_MONTHLY_CU_CAP) || 100);
  const transferBytes = Number(project.written_data_bytes ?? project.data_transfer_bytes ?? 0);
  const transferGb = transferBytes / (1024 * 1024 * 1024);
  const transferCap = Math.max(0.5, Number(process.env.NEON_MONTHLY_TRANSFER_CAP_GB) || 5);
  const cuRatio = cuUsed / cuCap;
  const transferRatio = transferGb / transferCap;
  const usageRatio = Math.max(cuRatio, transferRatio);
  const resetAt =
    typeof project.quota_reset_at === 'string'
      ? project.quota_reset_at
      : typeof project.consumption_period_end === 'string'
        ? project.consumption_period_end
        : null;
  const quotaExceededByNeon = cuRatio >= 1.0 || transferRatio >= 1.0;
  const withinBudget = !quotaExceededByNeon;
  const activeTimeSec = Math.max(0, Number(project.active_time_seconds ?? 0) || 0);
  const rawTransferBytes = Math.max(0, Number(project.data_transfer_bytes ?? 0) || 0);
  const writtenDataBytes = Math.max(0, Number(project.written_data_bytes ?? 0) || 0);
  const syntheticStorageBytes = Math.max(0, Number(project.synthetic_storage_size ?? 0) || 0);
  return {
    reachable: true,
    withinBudget,
    usageRatio,
    quotaResetAt: resetAt,
    reason: quotaExceededByNeon
      ? `Quota limit reached (${cuRatio >= 1.0 ? `${(cuRatio * 100).toFixed(1)}% compute` : `${transferGb.toFixed(2)} / ${transferCap.toFixed(2)} GB transfer`})`
      : `Healthy (${(cuRatio * 100).toFixed(1)}% compute, ${transferGb.toFixed(2)} GB transfer)`,
    metadata: {
      computeUsedSec: Math.max(0, Math.round(computeSec)),
      computeQuotaSec: Math.round(cuCap * 3600),
      activeTimeSec: Math.round(activeTimeSec),
      dataTransferBytes: Math.round(rawTransferBytes || transferBytes),
      dataTransferLimitBytes: Math.round(transferCap * 1024 * 1024 * 1024),
      writtenDataBytes: Math.round(writtenDataBytes),
      syntheticStorageBytes: Math.round(syntheticStorageBytes),
      consumptionPeriodStart:
        typeof project.consumption_period_start === 'string'
          ? project.consumption_period_start
          : null,
      consumptionPeriodEnd:
        typeof project.consumption_period_end === 'string' ? project.consumption_period_end : null,
    },
  };
}

let peerReplListenerClient: Client | null = null;
let peerReplDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let peerRecoveryTimer: ReturnType<typeof setInterval> | null = null;
let peerReplRunning = false;
let peerLastWakeEvent: { sourcePeer: string; receivedAt: string; status: string } | null = null;
let peerLastSyncAt: string | null = null;
let peerLastSyncOk: boolean | null = null;
let peerLastSyncError: string | null = null;
let peerSyncCount = 0;

export function getPeerReplRuntimeStatus(): {
  listenerActive: boolean;
  syncRunning: boolean;
  debounceQueued: boolean;
  lastEventAt: string | null;
  lastEventSource: string | null;
  lastSyncAt: string | null;
  lastSyncOk: boolean | null;
  lastSyncError: string | null;
  syncCount: number;
  lastWakeEvent: { sourcePeer: string; receivedAt: string; status: string } | null;
} {
  return {
    listenerActive: Boolean(peerReplListenerClient),
    syncRunning: peerReplRunning,
    debounceQueued: Boolean(peerReplDebounceTimer),
    lastEventAt: peerLastWakeEvent?.receivedAt || null,
    lastEventSource: peerLastWakeEvent?.sourcePeer || null,
    lastSyncAt: peerLastSyncAt,
    lastSyncOk: peerLastSyncOk,
    lastSyncError: peerLastSyncError,
    syncCount: peerSyncCount,
    lastWakeEvent: peerLastWakeEvent,
  };
}

const peerWakeListeners = new Set<(sourcePeer: string) => void>();

export function onPeerWakeNotification(listener: (sourcePeer: string) => void): () => void {
  peerWakeListeners.add(listener);
  return () => {
    peerWakeListeners.delete(listener);
  };
}

function slugifyPeerId(entryId: string): string {
  return (
    entryId
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 32) || 'peer'
  );
}

async function resolvePeerUnpooledBaseUrl(entryId: string): Promise<{
  unpooledUrl: string | null;
  projectId: string | null;
  quotaResetAt: string | null;
  exhaustedReason: string | null;
  usageRatio: number | null;
}> {
  const pool = await getSyncNeonPool();
  if (!pool) {
    return {
      unpooledUrl: null,
      projectId: null,
      quotaResetAt: null,
      exhaustedReason: 'Active writer unavailable',
      usageRatio: null,
    };
  }
  const res = await pool.query<{
    provider: string;
    secret_ref: string | null;
    metadata: Record<string, unknown> | null;
  }>(
    `SELECT provider, secret_ref, metadata FROM sync_console.provider_pool WHERE entry_id = $1`,
    [entryId]
  );
  const row = res.rows[0];
  if (!row) {
    return {
      unpooledUrl: null,
      projectId: null,
      quotaResetAt: null,
      exhaustedReason: 'Peer entry not found',
      usageRatio: null,
    };
  }
  const dec = decryptPoolSecret(row.secret_ref);
  const isEu02 = entryId === 'db-neon-eu-02' || entryId === 'db:neon:backup';
  const isEu01 = entryId === 'db-neon-eu-01' || entryId === 'db:neon:primary';
  const isEu03 = entryId === 'db-neon-eu-03';
  const isEu04 = entryId === 'db-neon-eu-04';
  const fallbackSecret = isEu02
    ? (process.env.NEON_API_KEY_BACKUP?.trim() || process.env.DATABASE_URL_BACKUP_UNPOOLED?.trim() || process.env.DATABASE_URL_BACKUP?.trim() || null)
    : isEu01
      ? (process.env.NEON_API_KEY?.trim() || process.env.DATABASE_URL_UNPOOLED?.trim() || process.env.DATABASE_URL?.trim() || null)
      : isEu03
        ? (process.env.NEON_EU_03?.trim() || null)
        : isEu04
          ? (process.env.NEON_EU_04?.trim() || null)
          : null;
  const effectiveSecret = dec.secret || fallbackSecret;
  if (!effectiveSecret) {
    return {
      unpooledUrl: null,
      projectId: null,
      quotaResetAt: null,
      exhaustedReason: 'Peer credential missing',
      usageRatio: null,
    };
  }

  if (effectiveSecret.startsWith('postgres://') || effectiveSecret.startsWith('postgresql://')) {
    const testPool = new Pool({
      connectionString: effectiveSecret,
      max: 1,
      connectionTimeoutMillis: 4000,
      ssl: effectiveSecret.includes('sslmode=disable') ? false : { rejectUnauthorized: true },
    });
    testPool.on('error', () => {});
    try {
      await testPool.query('SELECT 1');
      return {
        unpooledUrl: effectiveSecret,
        projectId: typeof row.metadata?.projectId === 'string' ? row.metadata.projectId : null,
        quotaResetAt: null,
        exhaustedReason: null,
        usageRatio: null,
      };
    } catch (err) {
      return {
        unpooledUrl: null,
        projectId: typeof row.metadata?.projectId === 'string' ? row.metadata.projectId : null,
        quotaResetAt: null,
        exhaustedReason: err instanceof Error ? err.message : String(err),
        usageRatio: null,
      };
    } finally {
      await testPool.end().catch(() => {});
    }
  }

  // Neon API key -> inspect quota metadata FIRST without waking serverless compute
  const metaProjectId =
    (typeof row.metadata?.projectId === 'string' && row.metadata.projectId.trim()) ||
    (isEu02
      ? process.env.NEON_PROJECT_ID_BACKUP?.trim() || 'frosty-smoke-40063762'
      : isEu01
        ? process.env.NEON_PROJECT_ID?.trim() || 'curly-pine-66858617'
        : isEu03
          ? 'wild-bird-15214951'
          : isEu04
            ? 'proud-queen-68375779'
            : null);
  const meta = await probeNeonProjectMetadataOnly(effectiveSecret, metaProjectId);
  if (!meta.reachable || !meta.withinBudget) {
    return {
      unpooledUrl: null,
      projectId: metaProjectId,
      quotaResetAt: meta.quotaResetAt,
      exhaustedReason: meta.reason,
      usageRatio: meta.usageRatio,
    };
  }
  const roleHint: NeonNodeRole = isEu01 ? 'primary' : 'backup';
  const branchHint =
    (typeof row.metadata?.branchName === 'string' && row.metadata.branchName.trim()) ||
    (typeof row.metadata?.branchId === 'string' && row.metadata.branchId.trim()) ||
    (isEu01
      ? process.env.NEON_BRANCH_NAME?.trim() || 'production'
      : isEu02
        ? process.env.NEON_BRANCH_NAME_BACKUP?.trim() || 'main'
        : 'production');
  const resolved = await resolveConnectionUriForProject(
    {
      role: roleHint,
      configured: true,
      apiKey: effectiveSecret,
      explicitProjectId: metaProjectId,
      branchName: branchHint,
      databaseName: 'exonovel',
      roleNameOverride: null,
      explicitPooledUrl: null,
      explicitUnpooledUrl: null,
    },
    metaProjectId || DEFAULT_NEON_PROJECT_ID,
    false
  );
  return {
    unpooledUrl: resolved.uri,
    projectId: metaProjectId,
    quotaResetAt: meta.quotaResetAt,
    exhaustedReason: resolved.uri ? null : 'Unable to resolve Neon unpooled URI',
    usageRatio: meta.usageRatio,
  };
}

export async function runBidirectionalPeerSyncCycle(sourcePeer = 'manual'): Promise<{
  ok: boolean;
  sourcePeer: string;
  executedAt: string;
  peersSynced: Array<{
    entryId: string;
    label: string;
    inboundOk: boolean;
    outboundOk: boolean;
    quarantined?: boolean;
    detail: string;
  }>;
}> {
  const executedAt = new Date().toISOString();
  const peersSynced: Array<{
    entryId: string;
    label: string;
    inboundOk: boolean;
    outboundOk: boolean;
    quarantined?: boolean;
    detail: string;
  }> = [];

  if (peerReplRunning) {
    return { ok: true, sourcePeer, executedAt, peersSynced };
  }
  peerReplRunning = true;
  try {
    await refreshDualNeonCoordinator(false);
    const entries = await listProviderPoolEntries({ serviceKind: 'database' });
    const databases = ['exofactory', 'exoflow', 'exonovel'];

    const healthyResolved: Array<{
      entryId: string;
      label: string;
      priority: number;
      unpooledUrl: string;
      quotaResetAt: string | null;
    }> = [];

    for (const peer of entries) {
      if (!peer.enabled || peer.status !== 'healthy') {
        continue;
      }
      const resolved = await resolvePeerUnpooledBaseUrl(peer.entryId);
      if (!resolved.unpooledUrl) {
        const reasonLower = (resolved.exhaustedReason || '').toLowerCase();
        const outcome =
          reasonLower.includes('quota locked') ||
          reasonLower.includes('quota limit reached') ||
          reasonLower.includes('exceeded the quota') ||
          reasonLower.includes('limit reached') ||
          reasonLower.includes('423') ||
          reasonLower.includes('402')
            ? 'exhausted'
            : 'offline';
        await reportPoolEntryOutcome({
          entryId: peer.entryId,
          outcome,
          usageRatio: resolved.usageRatio,
          quotaResetAt: resolved.quotaResetAt,
          reason: resolved.exhaustedReason || 'Peer skipped and quarantined',
        });
        peersSynced.push({
          entryId: peer.entryId,
          label: peer.label,
          inboundOk: false,
          outboundOk: false,
          quarantined: true,
          detail: resolved.exhaustedReason || 'Quarantined',
        });
        continue;
      }
      healthyResolved.push({
        entryId: peer.entryId,
        label: peer.label,
        priority: peer.priority,
        unpooledUrl: resolved.unpooledUrl,
        quotaResetAt: resolved.quotaResetAt,
      });
    }

    // Symmetrically synchronize every pair of healthy nodes so whichever peer took writes propagates cleanly to all other healthy peers.
    for (let i = 0; i < healthyResolved.length; i += 1) {
      for (let j = i + 1; j < healthyResolved.length; j += 1) {
        const nodeA = healthyResolved[i];
        const nodeB = healthyResolved[j];
        let pairOk = true;
        const notes: string[] = [];

        for (const dbName of databases) {
          const poolA = new Pool({
            connectionString: replaceUriDatabase(nodeA.unpooledUrl, dbName),
            max: 2,
            idleTimeoutMillis: 8_000,
          });
          poolA.on('error', () => {});
          const poolB = new Pool({
            connectionString: replaceUriDatabase(nodeB.unpooledUrl, dbName),
            max: 2,
            idleTimeoutMillis: 8_000,
          });
          poolB.on('error', () => {});
          try {
            await runPulsedSyncForDatabase({
              database: dbName,
              primaryClient: poolB,
              backupClient: poolA,
              maxWaitMs: 12_000,
            });
            await runPulsedSyncForDatabase({
              database: dbName,
              primaryClient: poolA,
              backupClient: poolB,
              maxWaitMs: 12_000,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            pairOk = false;
            notes.push(`${dbName}: ${msg}`);
            const lower = msg.toLowerCase();
            if (lower.includes('quota') || lower.includes('423') || lower.includes('timeout') || lower.includes('econn')) {
              await reportPoolEntryOutcome({
                entryId: nodeB.entryId,
                outcome: lower.includes('quota') || lower.includes('423') ? 'exhausted' : 'offline',
                quotaResetAt: nodeB.quotaResetAt,
                reason: msg,
              });
            }
          } finally {
            await Promise.all([poolA.end().catch(() => {}), poolB.end().catch(() => {})]);
          }
        }

        if (pairOk) {
          await reportPoolEntryOutcome({
            entryId: nodeB.entryId,
            outcome: 'ok',
            reason: `Symmetric peer sync with ${nodeA.label} (${sourcePeer})`,
          });
        }
        peersSynced.push({
          entryId: `${nodeA.entryId}<->${nodeB.entryId}`,
          label: `${nodeA.label} <-> ${nodeB.label}`,
          inboundOk: pairOk,
          outboundOk: pairOk,
          detail: pairOk ? `Synced cleanly (${sourcePeer})` : notes.join(' | '),
        });
      }
    }

    lastPulseAtIso = executedAt;
    lastPulseStatusMsg = `bidirectional (${sourcePeer}): ${peersSynced.length} pair(s) processed`;
    peerLastSyncAt = executedAt;
    const anyFailed = peersSynced.some((p) => !p.inboundOk || !p.outboundOk);
    peerLastSyncOk = !anyFailed;
    peerLastSyncError = anyFailed
      ? peersSynced
          .filter((p) => !p.inboundOk || !p.outboundOk)
          .map((p) => `${p.label}: ${p.detail}`)
          .join(' | ')
      : null;
    peerSyncCount += 1;
    return { ok: true, sourcePeer, executedAt, peersSynced };
  } finally {
    peerReplRunning = false;
  }
}

export function triggerPeerWriteSyncDebounce(sourcePeer = 'local-write'): void {
  if (peerReplDebounceTimer) {
    clearTimeout(peerReplDebounceTimer);
  }
  peerReplDebounceTimer = setTimeout(() => {
    peerReplDebounceTimer = null;
    void runBidirectionalPeerSyncCycle(sourcePeer).catch(() => {});
  }, 3000);
  peerReplDebounceTimer.unref?.();
}

export async function runRecoveryProbeWithRearm(): Promise<{
  checked: number;
  recovered: string[];
  stillOffline: string[];
  clusterRearmed: boolean;
}> {
  let clusterRearmed = false;
  const result = await probeExpiredPoolRecoveries({
    probeNeonProject: probeNeonProjectMetadataOnly,
    onDatabasePeersRecovered: async () => {
      await setupClusterTwoWayPulsedSync();
      clusterRearmed = true;
    },
  });
  if (result.recovered.length > 0) {
    triggerPeerWriteSyncDebounce(`recovered:${result.recovered.join(',')}`);
  }
  return { ...result, clusterRearmed };
}

export function stopPeerReplListener(): void {
  if (peerReplDebounceTimer) {
    clearTimeout(peerReplDebounceTimer);
    peerReplDebounceTimer = null;
  }
  if (peerRecoveryTimer) {
    clearInterval(peerRecoveryTimer);
    peerRecoveryTimer = null;
  }
  if (peerReplListenerClient) {
    const c = peerReplListenerClient;
    peerReplListenerClient = null;
    void c.end().catch(() => {});
  }
}

export async function startPeerReplListener(): Promise<void> {
  if (peerReplListenerClient) return;
  try {
    await ensureSeededProviderPool();
    const unpooledUrl = await getSyncNeonUnpooledConnectionString();
    if (!unpooledUrl) return;
    // Never hold a persistent idle LISTEN connection against serverless Neon endpoints
    // because any open direct session prevents Neon compute from scaling to zero.
    const isNeonEndpoint = /\.neon\.tech(?:[/:?]|$)/i.test(unpooledUrl);
    if (isNeonEndpoint && process.env.EXONOVEL_ALLOW_IDLE_PG_LISTEN !== '1') {
      return;
    }
    const client = new Client({
      connectionString: unpooledUrl,
      ssl: unpooledUrl.includes('sslmode=disable') ? false : { rejectUnauthorized: true },
    });
    client.on('notification', (msg) => {
      if (msg.channel === 'exo_repl_wake') {
        const src = (msg.payload || 'external-peer').trim();
        peerLastWakeEvent = {
          sourcePeer: src,
          receivedAt: new Date().toISOString(),
          status: 'debouncing',
        };
        for (const listener of peerWakeListeners) {
          try {
            listener(src);
          } catch {
            // Non-fatal UI listener failure
          }
        }
        triggerPeerWriteSyncDebounce(`wake:${src}`);
      }
    });
    client.on('error', () => {
      if (peerReplListenerClient === client) {
        peerReplListenerClient = null;
      }
      void client.end().catch(() => {});
    });
    await client.connect();
    await client.query('LISTEN exo_repl_wake');
    peerReplListenerClient = client;
  } catch {
    // Non-fatal if active writer is unreachable on startup
  }
}

async function applyNodeTwoWayReplSql(params: {
  unpooledBaseUrl: string;
  nodeLabel: string;
  peerTargets: Array<{ targetId: string; peerLabel: string; unpooledBaseUrl: string }>;
  databases: string[];
}): Promise<
  Array<{
    database: string;
    pgVersionNum: number;
    walLevel: string;
    publications: string[];
    subscriptions: Array<{ name: string; enabled: boolean; origin: string }>;
    triggersAttached: number;
    error?: string;
  }>
> {
  const results = [];
  for (const dbName of params.databases) {
    const dbUrl = replaceUriDatabase(params.unpooledBaseUrl, dbName);
    const pool = new Pool({
      connectionString: dbUrl,
      max: 1,
      connectionTimeoutMillis: 8000,
      ssl: dbUrl.includes('sslmode=disable') ? false : { rejectUnauthorized: true },
    });
    pool.on('error', () => {});
    try {
      const verRes = await pool.query<{ ver_num: number; wal_level: string }>(
        `SELECT current_setting('server_version_num')::int AS ver_num,
                current_setting('wal_level') AS wal_level`
      );
      const pgVersionNum = Number(verRes.rows[0]?.ver_num ?? 0);
      const walLevel = String(verRes.rows[0]?.wal_level || 'unknown');

      await pool.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'exonovel_app') THEN
            CREATE ROLE exonovel_app LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS;
          ELSE
            ALTER ROLE exonovel_app NOCREATEROLE NOCREATEDB NOBYPASSRLS;
          END IF;
          EXECUTE format('GRANT exonovel_app TO %I WITH SET TRUE', current_user);
          EXECUTE 'GRANT USAGE ON SCHEMA public TO exonovel_app';
          EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO exonovel_app';
          EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO exonovel_app';
        EXCEPTION WHEN OTHERS THEN
          NULL;
        END $$;
        CREATE EXTENSION IF NOT EXISTS dblink;
        CREATE SCHEMA IF NOT EXISTS sync_console;
        CREATE TABLE IF NOT EXISTS sync_console._repl_peer_targets (
          target_id TEXT PRIMARY KEY,
          peer_label TEXT NOT NULL,
          unpooled_dsn TEXT NOT NULL,
          enabled BOOLEAN NOT NULL DEFAULT TRUE,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS sync_console._repl_wake_state (
          db_name TEXT PRIMARY KEY,
          last_ping_at TIMESTAMPTZ NOT NULL DEFAULT TO_TIMESTAMP(0),
          cooldown_seconds INTEGER NOT NULL DEFAULT 15,
          node_id TEXT
        );
        REVOKE ALL ON sync_console._repl_peer_targets FROM PUBLIC;
        REVOKE ALL ON sync_console._repl_wake_state FROM PUBLIC;
        REVOKE ALL ON SCHEMA sync_console FROM PUBLIC;
        CREATE OR REPLACE FUNCTION sync_console.exo_emit_repl_wake()
        RETURNS trigger
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = sync_console, public
        AS $$
        DECLARE
          tgt RECORD;
          conn_name TEXT;
          v_node_id TEXT;
          v_should_ping BOOLEAN := FALSE;
          payload TEXT;
        BEGIN
          INSERT INTO sync_console._repl_wake_state (db_name, last_ping_at, cooldown_seconds)
          VALUES (current_database(), TO_TIMESTAMP(0), 15)
          ON CONFLICT (db_name) DO NOTHING;

          UPDATE sync_console._repl_wake_state
          SET last_ping_at = clock_timestamp()
          WHERE db_name = current_database()
            AND clock_timestamp() - last_ping_at >= make_interval(secs => GREATEST(cooldown_seconds, 1))
          RETURNING COALESCE(node_id, current_database()) INTO v_node_id;

          IF NOT FOUND THEN
            RETURN NULL;
          END IF;

          payload := v_node_id || '|' || current_database() || '|' || TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME;
          PERFORM pg_notify('exo_repl_wake', payload);
          FOR tgt IN
            SELECT target_id, unpooled_dsn
            FROM sync_console._repl_peer_targets
            WHERE enabled = TRUE
          LOOP
            conn_name := 'exo_wake_' || md5(tgt.target_id);
            BEGIN
              PERFORM dblink_connect(conn_name, tgt.unpooled_dsn || CASE WHEN tgt.unpooled_dsn LIKE '%connect_timeout=%' THEN '' ELSE ' connect_timeout=2' END);
              PERFORM * FROM dblink(
                conn_name,
                format('SELECT pg_notify(%L, %L)::text', 'exo_repl_wake', payload)
              ) AS t(r text);
              PERFORM dblink_disconnect(conn_name);
            EXCEPTION WHEN OTHERS THEN
              BEGIN
                PERFORM dblink_disconnect(conn_name);
              EXCEPTION WHEN OTHERS THEN
                NULL;
              END;
            END;
          END LOOP;
          RETURN NULL;
        END;
        $$;
      `);

      const activeTargetIds: string[] = [];
      for (const tgt of params.peerTargets) {
        const peerDbDsn = replaceUriDatabase(tgt.unpooledBaseUrl, dbName);
        activeTargetIds.push(tgt.targetId);
        await pool.query(
          `INSERT INTO sync_console._repl_peer_targets (target_id, peer_label, unpooled_dsn, enabled, updated_at)
           VALUES ($1, $2, $3, TRUE, NOW())
           ON CONFLICT (target_id) DO UPDATE SET
             peer_label = EXCLUDED.peer_label,
             unpooled_dsn = EXCLUDED.unpooled_dsn,
             enabled = TRUE,
             updated_at = NOW()`,
          [tgt.targetId, tgt.peerLabel, peerDbDsn]
        );
      }
      if (activeTargetIds.length === 0) {
        await pool.query(
          `UPDATE sync_console._repl_peer_targets SET enabled = FALSE, updated_at = NOW() WHERE enabled = TRUE`
        );
      } else {
        await pool.query(
          `UPDATE sync_console._repl_peer_targets
           SET enabled = FALSE, updated_at = NOW()
           WHERE enabled = TRUE AND NOT (target_id = ANY($1::text[]))`,
          [activeTargetIds]
        );
      }

      const tblRes = await pool.query<{ table_name: string }>(
        `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
         ORDER BY table_name ASC`
      );
      let triggersAttached = 0;
      for (const row of tblRes.rows) {
        const tname = String(row.table_name || '').trim();
        if (!tname) continue;
        const qt = quotePgIdent(tname);
        await pool.query(`
          DROP TRIGGER IF EXISTS exo_repl_wake_stmt ON public.${qt};
          CREATE TRIGGER exo_repl_wake_stmt
          AFTER INSERT OR UPDATE OR DELETE ON public.${qt}
          FOR EACH STATEMENT
          EXECUTE FUNCTION sync_console.exo_emit_repl_wake();
        `);
        triggersAttached += 1;
      }

      const pubRes = await pool.query<{ pubname: string; puballtables: boolean }>(
        `SELECT pubname, puballtables FROM pg_publication ORDER BY pubname ASC`
      );
      if (!pubRes.rows.some((r) => r.puballtables)) {
        const revPubName =
          dbName === 'exonovel' ? 'exo_replication_rev' : `${dbName}_replication_rev`;
        await pool.query(`CREATE PUBLICATION ${quotePgIdent(revPubName)} FOR ALL TABLES`).catch(() => {});
      }
      const pubResAfter = await pool.query<{ pubname: string }>(
        `SELECT pubname FROM pg_publication ORDER BY pubname ASC`
      );

      const subRes = await pool.query<{ subname: string; subenabled: boolean; suborigin: string }>(
        `SELECT subname, subenabled, COALESCE(suborigin, 'any') AS suborigin
         FROM pg_subscription
         WHERE subdbid = (SELECT oid FROM pg_database WHERE datname = current_database())
         ORDER BY subname ASC`
      );
      const existingSubs = new Set<string>();
      for (const s of subRes.rows) {
        existingSubs.add(s.subname);
        if (s.suborigin !== 'none') {
          await pool
            .query(`ALTER SUBSCRIPTION ${quotePgIdent(s.subname)} SET (origin = 'none')`)
            .catch(() => {});
        }
        if (s.subenabled) {
          await pool
            .query(`ALTER SUBSCRIPTION ${quotePgIdent(s.subname)} DISABLE`)
            .catch(() => {});
        }
      }

      for (const tgt of params.peerTargets) {
        const peerPubName =
          dbName === 'exonovel' ? 'exo_replication_rev' : `${dbName}_replication_rev`;
        const slugSubName = `${dbName}_from_${slugifyPeerId(tgt.targetId)}_sub`;
        const legacySubName = `${dbName}_rev_sub`;
        const peerDbDsn = replaceUriDatabase(tgt.unpooledBaseUrl, dbName);
        if (existingSubs.has(slugSubName)) {
          await pool
            .query(`ALTER SUBSCRIPTION ${quotePgIdent(slugSubName)} CONNECTION $1`, [peerDbDsn])
            .catch(() => {});
        } else if (existingSubs.has(legacySubName) && params.peerTargets.length === 1) {
          await pool
            .query(`ALTER SUBSCRIPTION ${quotePgIdent(legacySubName)} CONNECTION $1`, [peerDbDsn])
            .catch(() => {});
        } else {
          await pool
            .query(
              `CREATE SUBSCRIPTION ${quotePgIdent(slugSubName)}
               CONNECTION $1
               PUBLICATION ${quotePgIdent(peerPubName)}
               WITH (origin = 'none', copy_data = false, enabled = false)`,
              [peerDbDsn]
            )
            .catch(() => {});
        }
      }

      const subResAfter = await pool.query<{ subname: string; subenabled: boolean; suborigin: string }>(
        `SELECT subname, subenabled, COALESCE(suborigin, 'any') AS suborigin
         FROM pg_subscription
         WHERE subdbid = (SELECT oid FROM pg_database WHERE datname = current_database())
         ORDER BY subname ASC`
      );

      results.push({
        database: dbName,
        pgVersionNum,
        walLevel,
        publications: pubResAfter.rows.map((r) => r.pubname),
        subscriptions: subResAfter.rows.map((r) => ({
          name: r.subname,
          enabled: Boolean(r.subenabled),
          origin: r.suborigin,
        })),
        triggersAttached,
      });
    } catch (err) {
      results.push({
        database: dbName,
        pgVersionNum: 0,
        walLevel: 'unknown',
        publications: [],
        subscriptions: [],
        triggersAttached: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      await pool.end().catch(() => {});
    }
  }
  return results;
}

export async function setupClusterTwoWayPulsedSync(): Promise<{
  ok: boolean;
  backup: {
    projectId: string | null;
    logicalReplicationEnabled: boolean | null;
    brevoSmtpSynced: boolean;
    databases: Awaited<ReturnType<typeof applyNodeTwoWayReplSql>>;
  };
  primary: {
    apiConfigured: boolean;
    metadataReachable: boolean;
    withinBudget: boolean;
    usageRatio: number | null;
    quotaResetAt: string | null;
    quarantined: boolean;
    reason: string;
    databases: Awaited<ReturnType<typeof applyNodeTwoWayReplSql>>;
  };
  healthyPeers: string[];
  quarantinedPeers: string[];
}> {
  await refreshDualNeonCoordinator(false);
  await ensureSeededProviderPool();
  const databases = ['exonovel', 'exoflow', 'exofactory'];
  const backupCfg = getNodeConfig('backup');
  const backupProjectId = nodeBundles.backup.lastStatus?.projectId || backupCfg.explicitProjectId;
  const backupApiKey = backupCfg.apiKey;
  let logicalReplicationEnabled: boolean | null = null;
  let brevoSmtpSynced = false;

  if (backupApiKey && backupProjectId) {
    const projRes = await neonApiGetJson(
      `https://console.neon.tech/api/v2/projects/${encodeURIComponent(backupProjectId)}`,
      backupApiKey
    );
    const settings = (projRes.data?.project as { settings?: { enable_logical_replication?: boolean } } | undefined)
      ?.settings;
    logicalReplicationEnabled = Boolean(settings?.enable_logical_replication);
    if (!logicalReplicationEnabled) {
      const patchRes = await fetch(
        `https://console.neon.tech/api/v2/projects/${encodeURIComponent(backupProjectId)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${backupApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ project: { settings: { enable_logical_replication: true } } }),
        }
      );
      if (patchRes.ok) {
        logicalReplicationEnabled = true;
      }
    }

    const smtpKey = process.env.BREVO_SMTP_KEY?.trim();
    if (smtpKey) {
      const brRes = await neonApiGetJson(
        `https://console.neon.tech/api/v2/projects/${encodeURIComponent(backupProjectId)}/branches`,
        backupApiKey
      );
      const branches = (brRes.data?.branches as Array<{ id: string; primary?: boolean; default?: boolean }>) || [];
      const mainBr = branches.find((b) => b.primary || b.default) || branches[0];
      if (mainBr?.id) {
        const smtpPatch = await fetch(
          `https://console.neon.tech/api/v2/projects/${encodeURIComponent(backupProjectId)}/branches/${encodeURIComponent(mainBr.id)}/auth/email_provider`,
          {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${backupApiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              type: 'standard',
              host: 'smtp-relay.brevo.com',
              port: 587,
              username: 'b9ff03001@smtp-brevo.com',
              password: smtpKey,
              sender_email: process.env.BREVO_SENDER_NOREPLY_EMAIL?.trim() || 'noreply@exosystems.net',
              sender_name: process.env.BREVO_SENDER_NOREPLY_NAME?.trim() || 'Exosystems',
            }),
          }
        );
        brevoSmtpSynced = smtpPatch.ok;
      }
    }
  }

  const dbEntries = await listProviderPoolEntries({ serviceKind: 'database' });
  const healthyNodes: Array<{
    entryId: string;
    label: string;
    unpooledUrl: string;
    databases?: Awaited<ReturnType<typeof applyNodeTwoWayReplSql>>;
  }> = [];
  const quarantinedPeers: string[] = [];

  const primaryCfg = getNodeConfig('primary');
  const primaryResult = {
    apiConfigured: Boolean(primaryCfg.apiKey),
    metadataReachable: false,
    withinBudget: false,
    usageRatio: null as number | null,
    quotaResetAt: null as string | null,
    quarantined: false,
    reason: 'neon-eu-01 API key not configured in environment.',
    databases: [] as Awaited<ReturnType<typeof applyNodeTwoWayReplSql>>,
  };

  for (const peer of dbEntries) {
    if (!peer.enabled) continue;
    const resolved = await resolvePeerUnpooledBaseUrl(peer.entryId);
    if (!resolved.unpooledUrl) {
      const reasonLower = (resolved.exhaustedReason || '').toLowerCase();
      const outcome =
        reasonLower.includes('quota locked') ||
        reasonLower.includes('quota limit reached') ||
        reasonLower.includes('exceeded the quota') ||
        reasonLower.includes('limit reached') ||
        reasonLower.includes('423') ||
        reasonLower.includes('402')
          ? 'exhausted'
          : 'offline';
      await reportPoolEntryOutcome({
        entryId: peer.entryId,
        outcome,
        usageRatio: resolved.usageRatio,
        quotaResetAt: resolved.quotaResetAt || (outcome === 'exhausted' ? '2027-01-01T00:00:00Z' : null),
        cooldownSeconds: 3600,
        reason: resolved.exhaustedReason || 'Peer excluded and quarantined',
      });
      quarantinedPeers.push(peer.entryId);
      if (peer.entryId === 'db-neon-eu-01' || peer.entryId === 'db:neon:primary') {
        primaryResult.withinBudget = outcome !== 'exhausted';
        primaryResult.usageRatio = resolved.usageRatio;
        primaryResult.quotaResetAt = resolved.quotaResetAt;
        primaryResult.quarantined = true;
        primaryResult.reason = resolved.exhaustedReason || 'Quarantined';
      }
      continue;
    }

    await reportPoolEntryOutcome({
      entryId: peer.entryId,
      outcome: 'ok',
      usageRatio: resolved.usageRatio,
      reason: 'Healthy for symmetric pulsed peer mesh',
    });
    healthyNodes.push({
      entryId: peer.entryId,
      label: peer.label,
      unpooledUrl: resolved.unpooledUrl,
    });
    if (peer.entryId === 'db-neon-eu-01' || peer.entryId === 'db:neon:primary') {
      primaryResult.metadataReachable = true;
      primaryResult.withinBudget = true;
      primaryResult.usageRatio = resolved.usageRatio;
      primaryResult.quotaResetAt = resolved.quotaResetAt;
      primaryResult.quarantined = false;
      primaryResult.reason = 'Healthy peer';
    }
  }

  let backupDbs: Awaited<ReturnType<typeof applyNodeTwoWayReplSql>> = [];
  for (const node of healthyNodes) {
    const targetsForNode = healthyNodes
      .filter((other) => other.entryId !== node.entryId)
      .map((other) => ({
        targetId: other.entryId,
        peerLabel: other.label,
        unpooledBaseUrl: other.unpooledUrl,
      }));
    const applied = await applyNodeTwoWayReplSql({
      unpooledBaseUrl: node.unpooledUrl,
      nodeLabel: node.label,
      peerTargets: targetsForNode,
      databases,
    });
    node.databases = applied;
    if (node.entryId === 'db-neon-eu-02' || node.entryId === 'db:neon:backup') {
      backupDbs = applied;
    } else if (node.entryId === 'db-neon-eu-01' || node.entryId === 'db:neon:primary') {
      primaryResult.databases = applied;
    }
  }

  return {
    ok: healthyNodes.length > 0,
    backup: {
      projectId: backupProjectId,
      logicalReplicationEnabled,
      brevoSmtpSynced,
      databases: backupDbs,
    },
    primary: primaryResult,
    healthyPeers: healthyNodes.map((n) => n.entryId),
    quarantinedPeers,
  };
}

export interface OpencodeSessionSyncRow {
  sessionId: string;
  projectId?: string | null;
  workspaceId?: string | null;
  parentId?: string | null;
  forkSessionId?: string | null;
  slug?: string | null;
  directory?: string | null;
  title?: string | null;
  version?: string | null;
  shareUrl?: string | null;
  summaryAdditions?: number | null;
  summaryDeletions?: number | null;
  summaryFiles?: number | null;
  metadata?: string | null;
  cost?: number | null;
  tokensInput?: number | null;
  tokensOutput?: number | null;
  tokensReasoning?: number | null;
  tokensCacheRead?: number | null;
  tokensCacheWrite?: number | null;
  agent?: string | null;
  model?: string | null;
  idleOutcome?: string | null;
  timeCreatedMs: number;
  timeUpdatedMs: number;
  timeBusyMs?: number | null;
  timeIdleMs?: number | null;
  timeArchivedMs?: number | null;
}

export interface OpencodeMessageSyncRow {
  messageId: string;
  sessionId: string;
  msgType: string;
  seq: number;
  timeCreatedMs: number;
  timeUpdatedMs: number;
  data: string;
}

export interface OpencodePartSyncRow {
  messageId: string;
  sessionId: string;
  ordinal: number;
  partType: string;
  callId?: string | null;
  timeCreatedMs: number;
  timeUpdatedMs: number;
  data: string;
}

export interface OpencodeSessionSummaryRecord {
  authorEmail: string;
  sessionId: string;
  parentId: string | null;
  directory: string | null;
  title: string | null;
  version: string | null;
  agent: string | null;
  model: string | null;
  cost: number | null;
  tokensInput: number | null;
  tokensOutput: number | null;
  tokensReasoning: number | null;
  idleOutcome: string | null;
  timeCreatedMs: number;
  timeUpdatedMs: number;
  timeArchivedMs: number | null;
  capturedAt: string;
  messageCount: number;
  partCount: number;
}

export async function ensureOpencodeCaptureSchema(pool: Pool): Promise<void> {
  if (opencodeCaptureSchemaReady) return;
  await pool.query(`
    CREATE SCHEMA IF NOT EXISTS sync_console;
    CREATE TABLE IF NOT EXISTS sync_console.opencode_sessions (
      author_email TEXT NOT NULL,
      session_id TEXT NOT NULL,
      project_id TEXT,
      workspace_id TEXT,
      parent_id TEXT,
      fork_session_id TEXT,
      slug TEXT,
      directory TEXT,
      title TEXT,
      version TEXT,
      share_url TEXT,
      summary_additions INTEGER,
      summary_deletions INTEGER,
      summary_files INTEGER,
      metadata TEXT,
      cost DOUBLE PRECISION,
      tokens_input BIGINT,
      tokens_output BIGINT,
      tokens_reasoning BIGINT,
      tokens_cache_read BIGINT,
      tokens_cache_write BIGINT,
      agent TEXT,
      model TEXT,
      idle_outcome TEXT,
      time_created_ms BIGINT NOT NULL,
      time_updated_ms BIGINT NOT NULL,
      time_busy_ms BIGINT,
      time_idle_ms BIGINT,
      time_archived_ms BIGINT,
      captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (author_email, session_id)
    );
    CREATE INDEX IF NOT EXISTS opencode_sessions_updated_idx
      ON sync_console.opencode_sessions (time_updated_ms DESC, author_email);
    CREATE TABLE IF NOT EXISTS sync_console.opencode_messages (
      author_email TEXT NOT NULL,
      session_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      msg_type TEXT NOT NULL,
      seq INTEGER NOT NULL,
      time_created_ms BIGINT NOT NULL,
      time_updated_ms BIGINT NOT NULL,
      data TEXT NOT NULL,
      captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (author_email, session_id, message_id)
    );
    CREATE INDEX IF NOT EXISTS opencode_messages_session_seq_idx
      ON sync_console.opencode_messages (session_id, seq ASC);
    CREATE TABLE IF NOT EXISTS sync_console.opencode_parts (
      author_email TEXT NOT NULL,
      session_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      part_type TEXT NOT NULL,
      call_id TEXT,
      time_created_ms BIGINT NOT NULL,
      time_updated_ms BIGINT NOT NULL,
      data TEXT NOT NULL,
      captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (author_email, session_id, message_id, ordinal)
    );
    CREATE INDEX IF NOT EXISTS opencode_parts_session_msg_idx
      ON sync_console.opencode_parts (session_id, message_id, ordinal ASC);
  `);
  opencodeCaptureSchemaReady = true;
}

function clampOptInt(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function clampOptFloat(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function cleanOptStr(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/\0/g, '').trim();
  return cleaned ? cleaned.slice(0, maxLen) : null;
}

export async function syncOpencodeTranscriptBatchInDb(params: {
  authorEmail: string;
  sessions?: OpencodeSessionSyncRow[];
  messages?: OpencodeMessageSyncRow[];
  parts?: OpencodePartSyncRow[];
}): Promise<{
  neonAvailable: boolean;
  sessionsUpserted: number;
  messagesUpserted: number;
  partsUpserted: number;
}> {
  const authorEmail =
    typeof params.authorEmail === 'string'
      ? params.authorEmail.trim().toLowerCase().slice(0, 200)
      : '';
  if (!authorEmail) {
    throw new Error('authorEmail is required for OpenCode transcript capture.');
  }

  const sessions = (Array.isArray(params.sessions) ? params.sessions : [])
    .filter((s) => s && typeof s.sessionId === 'string' && s.sessionId.trim())
    .slice(0, 100);
  const messages = (Array.isArray(params.messages) ? params.messages : [])
    .filter(
      (m) =>
        m &&
        typeof m.sessionId === 'string' &&
        m.sessionId.trim() &&
        typeof m.messageId === 'string' &&
        m.messageId.trim()
    )
    .slice(0, 500);
  const parts = (Array.isArray(params.parts) ? params.parts : [])
    .filter(
      (p) =>
        p &&
        typeof p.sessionId === 'string' &&
        p.sessionId.trim() &&
        typeof p.messageId === 'string' &&
        p.messageId.trim() &&
        Number.isFinite(Number(p.ordinal))
    )
    .slice(0, 1000);

  if (sessions.length === 0 && messages.length === 0 && parts.length === 0) {
    return {
      neonAvailable: true,
      sessionsUpserted: 0,
      messagesUpserted: 0,
      partsUpserted: 0,
    };
  }

  const pool = await getSyncNeonPool();
  if (!pool) {
    return {
      neonAvailable: false,
      sessionsUpserted: 0,
      messagesUpserted: 0,
      partsUpserted: 0,
    };
  }

  try {
    await ensureOpencodeCaptureSchema(pool);

    const runUpserts = async (runner: {
      query: (sql: string, values?: unknown[]) => Promise<{ rowCount?: number | null }>;
    }): Promise<{ sessionsUpserted: number; messagesUpserted: number; partsUpserted: number }> => {
      let sessionsUpserted = 0;
      let messagesUpserted = 0;
      let partsUpserted = 0;

      if (sessions.length > 0) {
        const res = await runner.query(
          `INSERT INTO sync_console.opencode_sessions (
             author_email, session_id, project_id, workspace_id, parent_id, fork_session_id,
             slug, directory, title, version, share_url, summary_additions, summary_deletions,
             summary_files, metadata, cost, tokens_input, tokens_output, tokens_reasoning,
             tokens_cache_read, tokens_cache_write, agent, model, idle_outcome,
             time_created_ms, time_updated_ms, time_busy_ms, time_idle_ms, time_archived_ms
           )
           SELECT * FROM UNNEST(
             $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
             $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::integer[],
             $13::integer[], $14::integer[], $15::text[], $16::double precision[],
             $17::bigint[], $18::bigint[], $19::bigint[], $20::bigint[], $21::bigint[],
             $22::text[], $23::text[], $24::text[], $25::bigint[], $26::bigint[],
             $27::bigint[], $28::bigint[], $29::bigint[]
           )
           ON CONFLICT (author_email, session_id) DO UPDATE SET
             project_id = EXCLUDED.project_id,
             workspace_id = EXCLUDED.workspace_id,
             parent_id = EXCLUDED.parent_id,
             fork_session_id = EXCLUDED.fork_session_id,
             slug = EXCLUDED.slug,
             directory = EXCLUDED.directory,
             title = EXCLUDED.title,
             version = EXCLUDED.version,
             share_url = EXCLUDED.share_url,
             summary_additions = EXCLUDED.summary_additions,
             summary_deletions = EXCLUDED.summary_deletions,
             summary_files = EXCLUDED.summary_files,
             metadata = EXCLUDED.metadata,
             cost = EXCLUDED.cost,
             tokens_input = EXCLUDED.tokens_input,
             tokens_output = EXCLUDED.tokens_output,
             tokens_reasoning = EXCLUDED.tokens_reasoning,
             tokens_cache_read = EXCLUDED.tokens_cache_read,
             tokens_cache_write = EXCLUDED.tokens_cache_write,
             agent = EXCLUDED.agent,
             model = EXCLUDED.model,
             idle_outcome = EXCLUDED.idle_outcome,
             time_updated_ms = EXCLUDED.time_updated_ms,
             time_busy_ms = EXCLUDED.time_busy_ms,
             time_idle_ms = EXCLUDED.time_idle_ms,
             time_archived_ms = EXCLUDED.time_archived_ms,
             captured_at = NOW()
           WHERE EXCLUDED.time_updated_ms >= sync_console.opencode_sessions.time_updated_ms`,
          [
            sessions.map(() => authorEmail),
            sessions.map((s) => s.sessionId.trim().slice(0, 128)),
            sessions.map((s) => cleanOptStr(s.projectId, 128)),
            sessions.map((s) => cleanOptStr(s.workspaceId, 128)),
            sessions.map((s) => cleanOptStr(s.parentId, 128)),
            sessions.map((s) => cleanOptStr(s.forkSessionId, 128)),
            sessions.map((s) => cleanOptStr(s.slug, 128)),
            sessions.map((s) => cleanOptStr(s.directory, 512)),
            sessions.map((s) => cleanOptStr(s.title, 1024)),
            sessions.map((s) => cleanOptStr(s.version, 64)),
            sessions.map((s) => cleanOptStr(s.shareUrl, 512)),
            sessions.map((s) => clampOptInt(s.summaryAdditions)),
            sessions.map((s) => clampOptInt(s.summaryDeletions)),
            sessions.map((s) => clampOptInt(s.summaryFiles)),
            sessions.map((s) => cleanOptStr(s.metadata, 200_000)),
            sessions.map((s) => clampOptFloat(s.cost)),
            sessions.map((s) => clampOptInt(s.tokensInput)),
            sessions.map((s) => clampOptInt(s.tokensOutput)),
            sessions.map((s) => clampOptInt(s.tokensReasoning)),
            sessions.map((s) => clampOptInt(s.tokensCacheRead)),
            sessions.map((s) => clampOptInt(s.tokensCacheWrite)),
            sessions.map((s) => cleanOptStr(s.agent, 128)),
            sessions.map((s) => cleanOptStr(s.model, 200)),
            sessions.map((s) => cleanOptStr(s.idleOutcome, 128)),
            sessions.map((s) => clampOptInt(s.timeCreatedMs) ?? Date.now()),
            sessions.map((s) => clampOptInt(s.timeUpdatedMs) ?? Date.now()),
            sessions.map((s) => clampOptInt(s.timeBusyMs)),
            sessions.map((s) => clampOptInt(s.timeIdleMs)),
            sessions.map((s) => clampOptInt(s.timeArchivedMs)),
          ]
        );
        sessionsUpserted = res.rowCount ?? sessions.length;
      }

      if (messages.length > 0) {
        const res = await runner.query(
          `INSERT INTO sync_console.opencode_messages (
             author_email, session_id, message_id, msg_type, seq, time_created_ms, time_updated_ms, data
           )
           SELECT * FROM UNNEST(
             $1::text[], $2::text[], $3::text[], $4::text[], $5::integer[], $6::bigint[], $7::bigint[], $8::text[]
           )
           ON CONFLICT (author_email, session_id, message_id) DO UPDATE SET
             msg_type = EXCLUDED.msg_type,
             seq = EXCLUDED.seq,
             time_updated_ms = EXCLUDED.time_updated_ms,
             data = EXCLUDED.data,
             captured_at = NOW()
           WHERE EXCLUDED.time_updated_ms >= sync_console.opencode_messages.time_updated_ms`,
          [
            messages.map(() => authorEmail),
            messages.map((m) => m.sessionId.trim().slice(0, 128)),
            messages.map((m) => m.messageId.trim().slice(0, 128)),
            messages.map((m) => cleanOptStr(m.msgType, 64) || 'unknown'),
            messages.map((m) => clampOptInt(m.seq) ?? 0),
            messages.map((m) => clampOptInt(m.timeCreatedMs) ?? Date.now()),
            messages.map((m) => clampOptInt(m.timeUpdatedMs) ?? Date.now()),
            messages.map((m) =>
              typeof m.data === 'string' ? m.data.replace(/\0/g, '').slice(0, 500_000) : '{}'
            ),
          ]
        );
        messagesUpserted = res.rowCount ?? messages.length;
      }

      if (parts.length > 0) {
        const res = await runner.query(
          `INSERT INTO sync_console.opencode_parts (
             author_email, session_id, message_id, ordinal, part_type, call_id, time_created_ms, time_updated_ms, data
           )
           SELECT * FROM UNNEST(
             $1::text[], $2::text[], $3::text[], $4::integer[], $5::text[], $6::text[], $7::bigint[], $8::bigint[], $9::text[]
           )
           ON CONFLICT (author_email, session_id, message_id, ordinal) DO UPDATE SET
             part_type = EXCLUDED.part_type,
             call_id = EXCLUDED.call_id,
             time_updated_ms = EXCLUDED.time_updated_ms,
             data = EXCLUDED.data,
             captured_at = NOW()
           WHERE EXCLUDED.time_updated_ms >= sync_console.opencode_parts.time_updated_ms`,
          [
            parts.map(() => authorEmail),
            parts.map((p) => p.sessionId.trim().slice(0, 128)),
            parts.map((p) => p.messageId.trim().slice(0, 128)),
            parts.map((p) => clampOptInt(p.ordinal) ?? 0),
            parts.map((p) => cleanOptStr(p.partType, 64) || 'unknown'),
            parts.map((p) => cleanOptStr(p.callId, 128)),
            parts.map((p) => clampOptInt(p.timeCreatedMs) ?? Date.now()),
            parts.map((p) => clampOptInt(p.timeUpdatedMs) ?? Date.now()),
            parts.map((p) =>
              typeof p.data === 'string' ? p.data.replace(/\0/g, '').slice(0, 500_000) : '{}'
            ),
          ]
        );
        partsUpserted = res.rowCount ?? parts.length;
      }

      return { sessionsUpserted, messagesUpserted, partsUpserted };
    };

    const poolAny = pool as unknown as {
      connect?: () => Promise<{ query: (s: string, v?: unknown[]) => Promise<{ rowCount?: number | null }>; release: () => void }>;
      query: (s: string, v?: unknown[]) => Promise<{ rowCount?: number | null }>;
    };
    if (typeof poolAny.connect === 'function') {
      const client = await poolAny.connect();
      try {
        await client.query('BEGIN');
        const counts = await runUpserts(client);
        await client.query('COMMIT');
        return { neonAvailable: true, ...counts };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    const counts = await runUpserts(poolAny);
    return { neonAvailable: true, ...counts };
  } catch (err) {
    reportNeonQueryError(err);
    throw err;
  }
}

export async function listOpencodeSessionsFromDb(options?: {
  authorEmail?: string;
  limit?: number;
}): Promise<OpencodeSessionSummaryRecord[]> {
  const pool = await getSyncNeonReadPool();
  if (!pool) return [];
  try {
    await ensureOpencodeCaptureSchema(pool);
    const cleanAuthor =
      typeof options?.authorEmail === 'string' && options.authorEmail.trim()
        ? options.authorEmail.trim().toLowerCase()
        : null;
    const safeLimit = Math.max(1, Math.min(200, Math.floor(Number(options?.limit ?? 50))));

    const params: unknown[] = [];
    let whereSql = '';
    if (cleanAuthor) {
      params.push(cleanAuthor);
      whereSql = `WHERE LOWER(s.author_email) = $1`;
    }
    params.push(safeLimit);
    const limitParam = `$${params.length}`;

    const res = await pool.query<{
      author_email: string;
      session_id: string;
      parent_id: string | null;
      directory: string | null;
      title: string | null;
      version: string | null;
      agent: string | null;
      model: string | null;
      cost: number | null;
      tokens_input: string | number | null;
      tokens_output: string | number | null;
      tokens_reasoning: string | number | null;
      idle_outcome: string | null;
      time_created_ms: string | number;
      time_updated_ms: string | number;
      time_archived_ms: string | number | null;
      captured_at: string | Date;
      message_count: number;
      part_count: number;
    }>(
      `WITH msg_counts AS (
         SELECT author_email, session_id, COUNT(*)::int AS cnt
         FROM sync_console.opencode_messages
         GROUP BY author_email, session_id
       ),
       part_counts AS (
         SELECT author_email, session_id, COUNT(*)::int AS cnt
         FROM sync_console.opencode_parts
         GROUP BY author_email, session_id
       )
       SELECT s.author_email,
              s.session_id,
              s.parent_id,
              s.directory,
              s.title,
              s.version,
              s.agent,
              s.model,
              s.cost,
              s.tokens_input,
              s.tokens_output,
              s.tokens_reasoning,
              s.idle_outcome,
              s.time_created_ms,
              s.time_updated_ms,
              s.time_archived_ms,
              s.captured_at,
              COALESCE(m.cnt, 0)::int AS message_count,
              COALESCE(p.cnt, 0)::int AS part_count
       FROM sync_console.opencode_sessions s
       LEFT JOIN msg_counts m
         ON m.author_email = s.author_email AND m.session_id = s.session_id
       LEFT JOIN part_counts p
         ON p.author_email = s.author_email AND p.session_id = s.session_id
       ${whereSql}
       ORDER BY s.time_updated_ms DESC
       LIMIT ${limitParam}`,
      params
    );

    return (res.rows || []).map((row) => ({
      authorEmail: row.author_email,
      sessionId: row.session_id,
      parentId: row.parent_id ?? null,
      directory: row.directory ?? null,
      title: row.title ?? null,
      version: row.version ?? null,
      agent: row.agent ?? null,
      model: row.model ?? null,
      cost: row.cost === null || row.cost === undefined ? null : Number(row.cost),
      tokensInput: row.tokens_input === null || row.tokens_input === undefined ? null : Number(row.tokens_input),
      tokensOutput: row.tokens_output === null || row.tokens_output === undefined ? null : Number(row.tokens_output),
      tokensReasoning: row.tokens_reasoning === null || row.tokens_reasoning === undefined ? null : Number(row.tokens_reasoning),
      idleOutcome: row.idle_outcome ?? null,
      timeCreatedMs: Number(row.time_created_ms || 0),
      timeUpdatedMs: Number(row.time_updated_ms || 0),
      timeArchivedMs: row.time_archived_ms === null || row.time_archived_ms === undefined ? null : Number(row.time_archived_ms),
      capturedAt: row.captured_at instanceof Date ? row.captured_at.toISOString() : String(row.captured_at),
      messageCount: Number(row.message_count || 0),
      partCount: Number(row.part_count || 0),
    }));
  } catch (err) {
    reportNeonQueryError(err);
    throw err;
  }
}


