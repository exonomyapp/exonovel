import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  broadcastMemoryEvent,
  notifyWorkspaceChange,
  setInitialMemoryProgressProvider,
  subscribeGitHubEvents,
} from './githubMonitor.ts';
import {
  addGitignorePattern,
  computeWorkspaceDiff,
  getGitHubSyncStatus,
  getProductionSiteUrl,
  getSyncConsoleUiPrefs,
  getWorkspaceFileDiff,
  GITHUB_BASE_BRANCH,
  GITHUB_OWNER,
  GITHUB_REPO,
  GitHubSyncConflictError,
  mergeGitHubPullRequest,
  probeProductionSite,
  pullFilesFromGitHub,
  removeGitignorePattern,
  resolveWorkspaceMerge,
  rewordHeadCommitOnGitHub,
  setCachedPoolGitHubToken,
  syncWorkspaceToGitHub,
  unignoreFileInGitignore,
  updateSyncConsoleUiPrefs,
} from './githubSync.ts';
import {
  getActiveNeonProjectId,
  getDualNeonDiagnostics,
  getNeonPostgresVersion,
  getPeerReplRuntimeStatus,
  getSyncNeonUnpooledConnectionString,
  hydrateSyncBaselinesFromDb,
  listOpencodeSessionsFromDb,
  onPeerWakeNotification,
  probeNeonProjectMetadataOnly,
  pulseNeonLogicalReplication,
  resetSyncNeonAfterEnvChange,
  runBidirectionalPeerSyncCycle,
  runRecoveryProbeWithRearm,
  setupClusterTwoWayPulsedSync,
  startNeonPulseScheduler,
  startPeerReplListener,
  stopNeonPulseScheduler,
  stopPeerReplListener,
  syncOpencodeTranscriptBatchInDb,
  type OpencodeMessageSyncRow,
  type OpencodePartSyncRow,
  type OpencodeSessionSyncRow,
} from './neonDb.ts';
import {
  acquirePoolCredential,
  clearPoolEntryStorageHistory,
  ensureRepoDomainSchema,
  listProviderPoolEntries,
  listProviderPoolEvents,
  listRegisteredSiblings,
  pauseProviderPoolEntry,
  provisionSelfHostedOrManagedPeer,
  refreshAllNeonPoolStats,
  removeProviderPoolEntry,
  reportPoolEntryOutcome,
  resetProviderPoolCache,
  resumeProviderPoolEntry,
  updatePoolEntryPriority,
  upsertProviderPoolEntry,
  upsertRegisteredSibling,
  type PoolServiceKind,
} from './providerPool.ts';
import {
  getResolvedWorkspaceAuthorEmail,
  getWorkspaceAuthStatus,
  getWorkspaceHubUrl,
  hasValidCsrfGuard,
  issueWorkspaceSessionToken,
  requireAiStudioEnvironment,
  requireWorkspaceSession,
  resetWorkspaceAuthCache,
  setWorkspaceSessionCookie,
} from './workspaceAuth.ts';
import {
  addOrUpdateMemoryLesson,
  checkMemoryIfChanged,
  evaluateDecisionModel,
  getMemoryActivityPayload,
  getMemoryBridgeStatus,
  getMemoryGraphPayload,
  getMemoryProgress,
  onMemoryProgress,
  readIndexedDocAsset,
  readIndexedDocContent,
  reconcileMemoryLessons,
  recordDirectMemoryOpEvent,
  resolveTimeWindowSinceIso,
  runReadOnlyMemoryQuery,
  startMemoryBridge,
  triggerMemoryRefresh,
  writeIndexedDocContent,
} from './memoryBridge.ts';
import { loadSyncBaseIndex } from './syncMerge.ts';

import {
  acquireFileLease,
  executeReadOnlySessionSql,
  FileLeaseConflictError,
  getSessionContextSnapshot,
  getSessionEventsRuntimeStatus,
  initDbosSessionRuntime,
  listActiveFileLeases,
  listAvailableSessionFilterOptions,
  listSessionEvents,
  readPendingSessionEventOutbox,
  recordSessionEvent,
  reinitDbosSessionRuntimeAfterEnvChange,
  releaseFileLease,
  resolveDefaultAuthorEmail,
  SESSION_SQL_PRESETS,
  setResolvedAuthorEmail,
  shutdownDbosSessionRuntime,
} from './sessionDbos.ts';
import {
  getToolUpgradeMonitorStatus,
  scanToolUpgradesAndNews,
  scanToolUpgradesIfStale,
  updateToolUpgradeProposalAction,
} from './toolMonitor.ts';

const ROOT_DIR = process.cwd();
const MEM_ROOT = process.env.EXONOVEL_MEMORY_ROOT || '/root/.exonovel-memory';
const DBOS_BRIDGE_FILE = path.join(MEM_ROOT, 'runtime', 'dbos-bridge.json');
const envLocalPath = path.join(ROOT_DIR, '.env.local');
const envPath = path.join(ROOT_DIR, '.env');

function reloadWorkspaceEnv(): void {
  if (fs.existsSync(envLocalPath)) {
    dotenv.config({ path: envLocalPath, override: true });
  }
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: true });
  }
}

reloadWorkspaceEnv();

const ALLOWED_BOOTSTRAP_ENV_KEYS = new Set<string>([
  'EXO_POOL_KEY',
  'EXO_POOL_DB_URL',
  'EXO_REBALANCE_INTERVAL_HOURS',
  'EXO_REBALANCE_HYSTERESIS',
  'DID_KEY_ENCRYPTION_SECRET',
  'GITHUB_PAT',
  'EXOFACTORY_URL',
  'EXOFACTORY_SERVICE_TOKEN',
  'EXOFACTORY_INFERENCE_TOKEN',
  'EXOFACTORY_A2A_TOKEN',
  'EXOFACTORY_AUTH_CODE',
  'EXOFACTORY_AUTHORIZED_AT',
  'EXONOVEL_SESSION_AUTHOR',
  'PRODUCTION_SITE_URL',
  'PUBLIC_SITE_URL',
  'DATABASE_URL',
  'DATABASE_URL_UNPOOLED',
  'DBOS_SYSTEM_DATABASE_URL',
  'NEON_API_KEY',
  'NEON_PROJECT_ID',
  'NEON_BRANCH_NAME',
  'NEON_DATABASE_NAME',
  'NEON_ROLE_NAME',
  'DATABASE_URL_BACKUP',
  'DATABASE_URL_BACKUP_UNPOOLED',
  'DBOS_SYSTEM_DATABASE_URL_BACKUP',
  'NEON_API_KEY_BACKUP',
  'NEON_PROJECT_ID_BACKUP',
  'NEON_BRANCH_NAME_BACKUP',
  'NEON_DATABASE_NAME_BACKUP',
  'NEON_ROLE_NAME_BACKUP',
  'NEON_COMPUTE_HOURS_CAP',
  'NEON_QUOTA_WATERMARK',
  'BREVO_SMTP_KEY',
  'BREVO_API_KEY',
  'GEMINI_API_KEY',
  'OPENROUTER_API_KEY',
  'NVIDIA_API_KEY',
  'OPENCODE_API_KEY',
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'ADMIN_EMAIL',
]);

function formatDotenvValue(raw: string): string {
  const clean = raw.replace(/\r?\n/g, ' ').trim();
  if (/^[A-Za-z0-9_./:@+-]+$/.test(clean)) {
    return clean;
  }
  return `"${clean.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function writeFilteredEnvLocal(updates: Record<string, string>): string[] {
  const cleanUpdates: Record<string, string> = {};
  for (const [key, val] of Object.entries(updates)) {
    if (!ALLOWED_BOOTSTRAP_ENV_KEYS.has(key)) continue;
    if (typeof val !== 'string' || !val.trim()) continue;
    cleanUpdates[key] = val.trim();
  }
  const appliedKeys = Object.keys(cleanUpdates);
  if (appliedKeys.length === 0) return [];

  const existingLines = fs.existsSync(envLocalPath)
    ? fs.readFileSync(envLocalPath, 'utf8').split(/\r?\n/)
    : [];
  const seen = new Set<string>();
  const outLines: string[] = [];
  for (const line of existingLines) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (m && m[1] && cleanUpdates[m[1]] !== undefined) {
      outLines.push(`${m[1]}=${formatDotenvValue(cleanUpdates[m[1]])}`);
      seen.add(m[1]);
    } else if (line.trim() !== '' || outLines.length > 0) {
      outLines.push(line);
    }
  }
  for (const key of appliedKeys) {
    if (!seen.has(key)) {
      outLines.push(`${key}=${formatDotenvValue(cleanUpdates[key])}`);
    }
  }
  while (outLines.length > 0 && outLines[outLines.length - 1] === '') {
    outLines.pop();
  }
  fs.writeFileSync(envLocalPath, `${outLines.join('\n')}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  return appliedKeys;
}

async function applyWorkspaceBootstrapPayload(params: {
  env: Record<string, unknown>;
  authorEmail?: string;
  accountLabel?: string;
}): Promise<{ appliedKeys: string[]; authorEmail: string }> {
  const updates: Record<string, string> = {};
  for (const [k, v] of Object.entries(params.env || {})) {
    if (ALLOWED_BOOTSTRAP_ENV_KEYS.has(k) && typeof v === 'string' && v.trim()) {
      updates[k] = v.trim();
    }
  }
  const cleanAuthor = (
    params.authorEmail?.trim() ||
    updates.EXONOVEL_SESSION_AUTHOR ||
    getResolvedWorkspaceAuthorEmail()
  ).toLowerCase();
  if (cleanAuthor) {
    updates.EXONOVEL_SESSION_AUTHOR = cleanAuthor;
  }

  const appliedKeys = writeFilteredEnvLocal(updates);
  reloadWorkspaceEnv();
  resetWorkspaceAuthCache();
  resetProviderPoolCache();
  setCachedPoolGitHubToken(process.env.GITHUB_PAT);
  if (cleanAuthor) {
    setResolvedAuthorEmail(cleanAuthor);
  }
  await resetSyncNeonAfterEnvChange();
  await reinitDbosSessionRuntimeAfterEnvChange().catch(() => null);
  await hydrateSyncBaselinesFromDb().catch(() => 0);
  void startPeerReplListener();
  if (cleanAuthor) {
    const siblingMeta: Record<string, unknown> = {
      hubUrl: getWorkspaceHubUrl(),
    };
    if (updates.EXOFACTORY_AUTH_CODE) {
      siblingMeta.exofactoryAuthCode = updates.EXOFACTORY_AUTH_CODE;
    }
    if (updates.EXOFACTORY_AUTHORIZED_AT) {
      siblingMeta.exofactoryAuthorizedAt = updates.EXOFACTORY_AUTHORIZED_AT;
    }
    await upsertRegisteredSibling({
      authorEmail: cleanAuthor,
      accountLabel: params.accountLabel,
      clientHost: process.env.APP_URL || undefined,
      metadata: siblingMeta,
    }).catch(() => null);
    await recordSessionEvent({
      authorEmail: cleanAuthor,
      sessionId: 'workspace-onboard',
      actionType: 'onboard',
      title: `Onboarded workspace (${cleanAuthor})`,
      summary: `Workspace credentials applied from ExoFactory (${appliedKeys.length} keys synced).`,
      filesChanged: ['.env.local'],
      status: 'completed',
    }).catch(() => null);
  }
  notifyWorkspaceChange('sync');
  return { appliedKeys, authorEmail: cleanAuthor };
}

const PORT = Number(process.env.PORT || 3000);

function isDirectLoopbackSocket(req: Request): boolean {
  if (req.headers['x-forwarded-for'] || req.headers['x-forwarded-host']) {
    return false;
  }
  const host = String(req.headers.host || '')
    .trim()
    .toLowerCase();
  const bareHost = host.replace(/:\d+$/, '');
  if (bareHost !== '127.0.0.1' && bareHost !== 'localhost' && bareHost !== '[::1]') {
    return false;
  }
  const remote = req.socket?.remoteAddress || req.ip || '';
  return remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
}

function writeLoopbackBridgeConfig(port: number, token: string): void {
  try {
    fs.mkdirSync(path.dirname(DBOS_BRIDGE_FILE), { recursive: true });
    fs.writeFileSync(
      DBOS_BRIDGE_FILE,
      `${JSON.stringify(
        {
          url: `http://127.0.0.1:${port}`,
          token,
          pid: process.pid,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      )}\n`,
      { encoding: 'utf8', mode: 0o600 }
    );
  } catch (err) {
    console.warn('Unable to write loopback DBOS bridge config:', err);
  }
}

async function startServer() {
  const [, , dbosStartup] = await Promise.all([
    Object.keys(loadSyncBaseIndex()).length === 0
      ? hydrateSyncBaselinesFromDb().catch((err) => {
          console.warn('Skipped initial Neon baseline hydration:', err);
          return 0;
        })
      : Promise.resolve(0),
    reconcileMemoryLessons(false).catch((err) => {
      console.warn('Skipped initial Neon lesson sync:', err);
      return null;
    }),
    initDbosSessionRuntime().catch((err) => {
      console.warn('Skipped initial DBOS session runtime startup:', err);
      return null;
    }),
  ]);
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', async (_req, res) => {
    const [pgInfo, dbosRuntime, dualNeon] = await Promise.all([
      getNeonPostgresVersion().catch(() => null),
      getSessionEventsRuntimeStatus().catch(() => dbosStartup),
      getDualNeonDiagnostics(false).catch(() => null),
    ]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      mode: 'sync-console',
      githubConfigured: Boolean(process.env.GITHUB_PAT?.trim()),
      pgVersion: pgInfo?.serverVersion || null,
      pgMajorVersion: pgInfo?.majorVersion || null,
      dbosInitialized: Boolean(dbosRuntime?.dbosInitialized),
      dbosSdkVersion: dbosRuntime?.dbosSdkVersion || null,
      dualNeon: dualNeon
        ? {
            activeWriter: dualNeon.activeWriter,
            readStrategy: dualNeon.readStrategy,
            readNodes: dualNeon.readNodes,
            failedOver: dualNeon.failedOver,
            watermarkRatio: dualNeon.watermarkRatio,
            reason: dualNeon.reason,
            lastPulseAt: dualNeon.lastPulseAt,
            lastPulseStatus: dualNeon.lastPulseStatus,
            primary: {
              configured: dualNeon.primary.configured,
              reachable: dualNeon.primary.reachable,
              withinBudget: dualNeon.primary.withinBudget,
              computeHoursUsed: Number(dualNeon.primary.computeHoursUsed.toFixed(2)),
              computeHoursCap: dualNeon.primary.computeHoursCap,
              computeUsageRatio: Number(dualNeon.primary.computeUsageRatio.toFixed(4)),
              endpointState: dualNeon.primary.endpointState,
              host: dualNeon.primary.host,
            },
            backup: {
              configured: dualNeon.backup.configured,
              reachable: dualNeon.backup.reachable,
              withinBudget: dualNeon.backup.withinBudget,
              computeHoursUsed: Number(dualNeon.backup.computeHoursUsed.toFixed(2)),
              computeHoursCap: dualNeon.backup.computeHoursCap,
              computeUsageRatio: Number(dualNeon.backup.computeUsageRatio.toFixed(4)),
              endpointState: dualNeon.backup.endpointState,
              host: dualNeon.backup.host,
            },
          }
        : null,
    });
  });

  const loopbackBridgeToken = crypto.randomBytes(32).toString('hex');
  writeLoopbackBridgeConfig(PORT, loopbackBridgeToken);

  const requireLoopbackBridge = (req: Request, res: Response, next: NextFunction): void => {
    if (!isDirectLoopbackSocket(req)) {
      res.status(403).json({ ok: false, error: 'Loopback access only.' });
      return;
    }
    const providedRaw = req.get('x-sync-bridge-token') || '';
    const providedBuf = Buffer.from(providedRaw, 'utf8');
    const expectedBuf = Buffer.from(loopbackBridgeToken, 'utf8');
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      res.status(401).json({ ok: false, error: 'Invalid loopback bridge token.' });
      return;
    }
    next();
  };

  app.get('/internal/mem-dbos/status', requireLoopbackBridge, async (_req, res) => {
    try {
      const runtime = await getSessionEventsRuntimeStatus();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, runtime, defaultAuthorEmail: resolveDefaultAuthorEmail() });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to read DBOS status.',
      });
    }
  });

  app.get('/internal/mem-dbos/neon-status', requireLoopbackBridge, async (req, res) => {
    try {
      const force = req.query?.force === '1' || req.query?.force === 'true';
      const status = await getDualNeonDiagnostics(force);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...status });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to read Dual-Neon diagnostics.',
      });
    }
  });

  app.post('/internal/mem-dbos/neon-pulse', requireLoopbackBridge, async (req, res) => {
    try {
      const force = Boolean(req.body?.force);
      const report = await pulseNeonLogicalReplication({ force });
      res.setHeader('Cache-Control', 'no-store');
      res.status(report.ok ? 200 : 502).json(report);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to execute pulsed Neon replication.',
      });
    }
  });

  app.get('/internal/mem-dbos/session-events', requireLoopbackBridge, async (req, res) => {
    const authorEmail =
      typeof req.query?.authorEmail === 'string' ? req.query.authorEmail : undefined;
    const actionType =
      typeof req.query?.actionType === 'string' ? req.query.actionType : undefined;
    const q = typeof req.query?.q === 'string' ? req.query.q : undefined;
    const sort = typeof req.query?.sort === 'string' ? req.query.sort : undefined;
    const limit = typeof req.query?.limit === 'string' ? Number(req.query.limit) : undefined;
    try {
      const [runtime, events, filterOptions] = await Promise.all([
        getSessionEventsRuntimeStatus(),
        listSessionEvents({ authorEmail, actionType, q, sort, limit }),
        listAvailableSessionFilterOptions(),
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        runtime,
        defaultAuthorEmail: resolveDefaultAuthorEmail(),
        availableAuthors: filterOptions.authors,
        availableActions: filterOptions.actions,
        events,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to list session events.',
      });
    }
  });

  app.get('/internal/mem-dbos/session-context', requireLoopbackBridge, async (req, res) => {
    const authorEmail =
      typeof req.query?.authorEmail === 'string' ? req.query.authorEmail : undefined;
    const limit = typeof req.query?.limit === 'string' ? Number(req.query.limit) : undefined;
    try {
      const [runtime, context] = await Promise.all([
        getSessionEventsRuntimeStatus(),
        getSessionContextSnapshot({ authorEmail, limit }),
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, runtime, ...context });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to build DBOS session context.',
      });
    }
  });

  app.post('/internal/mem-dbos/session-events', requireLoopbackBridge, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const filesChanged = Array.isArray(body.filesChanged)
      ? body.filesChanged.filter((f: unknown): f is string => typeof f === 'string')
      : [];
    try {
      const result = await recordSessionEvent({
        eventId: typeof body.eventId === 'string' ? body.eventId : undefined,
        authorEmail: typeof body.authorEmail === 'string' ? body.authorEmail : undefined,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : 'mem-cli',
        actionType: typeof body.actionType === 'string' ? body.actionType : undefined,
        title: typeof body.title === 'string' ? body.title : '',
        summary: typeof body.summary === 'string' ? body.summary : '',
        filesChanged,
        status:
          body.status === 'in_progress' || body.status === 'blocked' || body.status === 'failed'
            ? body.status
            : 'completed',
        metadata:
          body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
            ? (body.metadata as Record<string, unknown>)
            : undefined,
      });
      notifyWorkspaceChange('session-event');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to record session event.',
      });
    }
  });

  app.post('/internal/mem-dbos/session-events/query', requireLoopbackBridge, async (req, res) => {
    const sql = typeof req.body?.sql === 'string' ? req.body.sql : '';
    const page = typeof req.body?.page === 'number' ? req.body.page : 1;
    const pageSize =
      typeof req.body?.pageSize === 'number'
        ? req.body.pageSize
        : typeof req.body?.maxRows === 'number'
          ? req.body.maxRows
          : 200;
    try {
      const result = await executeReadOnlySessionSql(sql, { page, pageSize });
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Read-only SQL query failed.',
      });
    }
  });

  app.get('/internal/mem-dbos/tool-upgrades', requireLoopbackBridge, async (_req, res) => {
    try {
      const status = await getToolUpgradeMonitorStatus();
      res.setHeader('Cache-Control', 'no-store');
      res.json(status);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to read tool upgrade monitor.',
      });
    }
  });

  app.post('/internal/mem-dbos/tool-upgrades/scan', requireLoopbackBridge, async (_req, res) => {
    try {
      const scanResult = await scanToolUpgradesAndNews('cli');
      const status = await getToolUpgradeMonitorStatus();
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ...status,
        createdProposals: scanResult.createdProposals,
        workflowId: scanResult.workflowId,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to scan tool releases.',
      });
    }
  });

  app.post('/internal/mem-dbos/op-event', requireLoopbackBridge, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const server = typeof body.server === 'string' ? body.server.trim() : '';
    const op = typeof body.op === 'string' ? body.op.trim() : '';
    const target = typeof body.target === 'string' ? body.target.trim() : '';
    if (!server || !op) {
      res.status(400).json({ ok: false, error: 'server and op are required.' });
      return;
    }
    try {
      await recordDirectMemoryOpEvent({
        server,
        op,
        target: target || 'workspace',
        status: typeof body.status === 'string' ? body.status : 'ok',
        durationMs: typeof body.durationMs === 'number' ? body.durationMs : 0,
        detail: typeof body.detail === 'string' ? body.detail : '',
        ts: typeof body.ts === 'string' ? body.ts : undefined,
        toolBrand: typeof body.toolBrand === 'string' ? body.toolBrand : undefined,
        toolVersion: typeof body.toolVersion === 'string' ? body.toolVersion : undefined,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to record memory operation event.',
      });
    }
  });

  app.get('/internal/mem-dbos/leases', requireLoopbackBridge, async (req, res) => {
    const ownerEmail =
      typeof req.query?.ownerEmail === 'string' ? req.query.ownerEmail : undefined;
    const filePath = typeof req.query?.filePath === 'string' ? req.query.filePath : undefined;
    try {
      const leases = await listActiveFileLeases({ ownerEmail, filePath });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, leases, defaultAuthorEmail: resolveDefaultAuthorEmail() });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to list active edit leases.',
      });
    }
  });

  app.post('/internal/mem-dbos/leases/claim', requireLoopbackBridge, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const files = Array.isArray(body.files)
      ? body.files.filter((f: unknown): f is string => typeof f === 'string')
      : [];
    try {
      const result = await acquireFileLease({
        files,
        ownerEmail: typeof body.ownerEmail === 'string' ? body.ownerEmail : undefined,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : 'mem-cli',
        reason: typeof body.reason === 'string' ? body.reason : undefined,
        ttlMinutes: typeof body.ttlMinutes === 'number' ? body.ttlMinutes : undefined,
        force: Boolean(body.force),
      });
      notifyWorkspaceChange('file-lease');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof FileLeaseConflictError) {
        res.status(409).json({
          ok: false,
          error: err.message,
          conflicts: err.conflicts,
        });
        return;
      }
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to acquire edit lease.',
      });
    }
  });

  app.post('/internal/mem-dbos/leases/release', requireLoopbackBridge, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const files = Array.isArray(body.files)
      ? body.files.filter((f: unknown): f is string => typeof f === 'string')
      : [];
    try {
      const result = await releaseFileLease({
        files,
        ownerEmail: typeof body.ownerEmail === 'string' ? body.ownerEmail : undefined,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : 'mem-cli',
        force: Boolean(body.force),
      });
      notifyWorkspaceChange('file-lease');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to release edit lease.',
      });
    }
  });

  app.post('/internal/mem-dbos/opencode-sync', requireLoopbackBridge, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const authorEmail =
      typeof body.authorEmail === 'string' && body.authorEmail.trim()
        ? body.authorEmail.trim().toLowerCase()
        : resolveDefaultAuthorEmail();
    const sessions = Array.isArray(body.sessions) ? (body.sessions as OpencodeSessionSyncRow[]) : [];
    const messages = Array.isArray(body.messages) ? (body.messages as OpencodeMessageSyncRow[]) : [];
    const parts = Array.isArray(body.parts) ? (body.parts as OpencodePartSyncRow[]) : [];
    try {
      const result = await syncOpencodeTranscriptBatchInDb({
        authorEmail,
        sessions,
        messages,
        parts,
      });
      if (result.sessionsUpserted + result.messagesUpserted + result.partsUpserted > 0) {
        notifyWorkspaceChange('opencode-sync');
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, authorEmail, ...result });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to persist OpenCode capture batch.',
      });
    }
  });

  const VALID_POOL_KINDS = new Set<PoolServiceKind>([
    'database',
    'inference',
    'email',
    'oauth',
    'repo',
    'hub',
  ]);

  app.get('/internal/mem-dbos/pool', requireLoopbackBridge, async (req, res) => {
    try {
      const serviceKind =
        typeof req.query?.serviceKind === 'string' && VALID_POOL_KINDS.has(req.query.serviceKind as PoolServiceKind)
          ? (req.query.serviceKind as PoolServiceKind)
          : undefined;
      const provider = typeof req.query?.provider === 'string' ? req.query.provider : undefined;
      const [entries, events] = await Promise.all([
        listProviderPoolEntries({ serviceKind, provider }),
        listProviderPoolEvents(40),
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        entries,
        events,
        peerRepl: getPeerReplRuntimeStatus(),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to list provider pool entries.',
      });
    }
  });

  app.post('/internal/mem-dbos/pool/acquire', requireLoopbackBridge, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawKind = typeof body.serviceKind === 'string' ? body.serviceKind.trim() : '';
    if (!VALID_POOL_KINDS.has(rawKind as PoolServiceKind)) {
      res.status(400).json({ ok: false, error: 'Valid serviceKind is required.' });
      return;
    }
    const provider = typeof body.provider === 'string' ? body.provider : undefined;
    const excludeIds = Array.isArray(body.excludeIds)
      ? body.excludeIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    const allowKeylessFallback = body.allowKeylessFallback !== false;
    try {
      const credential = await acquirePoolCredential({
        serviceKind: rawKind as PoolServiceKind,
        provider,
        excludeIds,
        allowKeylessFallback,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, credential });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to acquire pool credential.',
      });
    }
  });

  app.post('/internal/mem-dbos/pool/report', requireLoopbackBridge, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const entryId = typeof body.entryId === 'string' ? body.entryId.trim() : '';
    const rawOutcome = typeof body.outcome === 'string' ? body.outcome.trim() : '';
    if (
      !entryId ||
      (rawOutcome !== 'ok' &&
        rawOutcome !== 'rate_limited' &&
        rawOutcome !== 'exhausted' &&
        rawOutcome !== 'offline')
    ) {
      res.status(400).json({ ok: false, error: 'entryId and valid outcome are required.' });
      return;
    }
    try {
      const entry = await reportPoolEntryOutcome({
        entryId,
        outcome: rawOutcome,
        reason: typeof body.reason === 'string' ? body.reason : undefined,
        cooldownSeconds: typeof body.cooldownSeconds === 'number' ? body.cooldownSeconds : undefined,
        quotaResetAt: typeof body.quotaResetAt === 'string' ? body.quotaResetAt : undefined,
        usageRatio: typeof body.usageRatio === 'number' ? body.usageRatio : undefined,
      });
      if (entry) {
        notifyWorkspaceChange('pool');
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: Boolean(entry), entry });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to report pool entry outcome.',
      });
    }
  });

  app.post('/internal/mem-dbos/pool/probe-recovery', requireLoopbackBridge, async (_req, res) => {
    try {
      const result = await runRecoveryProbeWithRearm();
      if (result.recovered.length > 0) {
        notifyWorkspaceChange('pool');
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to probe pool recoveries.',
      });
    }
  });

  app.post('/internal/mem-dbos/pool/setup-sync', requireLoopbackBridge, async (_req, res) => {
    try {
      const report = await setupClusterTwoWayPulsedSync();
      notifyWorkspaceChange('pool');
      res.setHeader('Cache-Control', 'no-store');
      res.json(report);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to configure two-way pulsed sync.',
      });
    }
  });

  app.get('/internal/mem-dbos/github/diff', requireLoopbackBridge, async (_req, res) => {
    try {
      const diff = await computeWorkspaceDiff();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...diff });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to compute workspace diff.',
      });
    }
  });

  app.post('/internal/mem-dbos/github/pull', requireLoopbackBridge, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const paths = Array.isArray(body.paths) ? body.paths.map((p: unknown) => String(p)) : [];
    try {
      const result = await pullFilesFromGitHub({ paths });
      notifyWorkspaceChange('diff');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to pull files from GitHub.',
      });
    }
  });

  app.post('/internal/mem-dbos/github/reword-head', requireLoopbackBridge, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const commitMessage = typeof body.commitMessage === 'string' ? body.commitMessage : '';
    const expectedHeadSha =
      typeof body.expectedHeadSha === 'string' ? body.expectedHeadSha.trim() || undefined : undefined;
    try {
      const result = await rewordHeadCommitOnGitHub({ commitMessage, expectedHeadSha });
      notifyWorkspaceChange('sync');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch (err) {
      const status = err instanceof GitHubSyncConflictError ? 409 : 400;
      res.status(status).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to replace HEAD commit message.',
      });
    }
  });

  app.get('/internal/mem-dbos/siblings', requireLoopbackBridge, async (_req, res) => {
    try {
      const siblings = await listRegisteredSiblings();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, siblings });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to list registered sibling accounts.',
      });
    }
  });

  app.post('/internal/mem-dbos/siblings', requireLoopbackBridge, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const authorEmail = typeof body.authorEmail === 'string' ? body.authorEmail.trim() : '';
    if (!authorEmail || !authorEmail.includes('@')) {
      res.status(400).json({ ok: false, error: 'Valid authorEmail is required.' });
      return;
    }
    try {
      const sibling = await upsertRegisteredSibling({
        authorEmail,
        accountLabel: typeof body.accountLabel === 'string' ? body.accountLabel : undefined,
        clientHost: typeof body.clientHost === 'string' ? body.clientHost : undefined,
        metadata:
          body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
            ? (body.metadata as Record<string, unknown>)
            : undefined,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: Boolean(sibling), sibling });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to register sibling account.',
      });
    }
  });

  app.get('/internal/mem-dbos/neon-auth-status', requireLoopbackBridge, async (_req, res) => {
    try {
      const backupKey = (process.env.NEON_API_KEY_BACKUP || '').trim();
      const backupProj = (process.env.NEON_PROJECT_ID_BACKUP || 'frosty-smoke-40063762').trim();
      if (!backupKey) {
        res.status(400).json({ ok: false, error: 'NEON_API_KEY_BACKUP not configured.' });
        return;
      }
      const brRes = await fetch(
        `https://console.neon.tech/api/v2/projects/${encodeURIComponent(backupProj)}/branches`,
        { headers: { Authorization: `Bearer ${backupKey}` } }
      );
      const brJson = (await brRes.json()) as {
        branches?: Array<{ id: string; name?: string; primary?: boolean; default?: boolean }>;
      };
      const mainBr =
        brJson.branches?.find((b) => b.primary || b.default) || brJson.branches?.[0];
      if (!mainBr?.id) {
        res.status(404).json({ ok: false, error: 'Backup branch not found.' });
        return;
      }
      const [authResp, emailResp, oauthResp] = await Promise.all([
        fetch(
          `https://console.neon.tech/api/v2/projects/${encodeURIComponent(backupProj)}/branches/${encodeURIComponent(mainBr.id)}/auth`,
          { headers: { Authorization: `Bearer ${backupKey}` } }
        ),
        fetch(
          `https://console.neon.tech/api/v2/projects/${encodeURIComponent(backupProj)}/branches/${encodeURIComponent(mainBr.id)}/auth/email_provider`,
          { headers: { Authorization: `Bearer ${backupKey}` } }
        ),
        fetch(
          `https://console.neon.tech/api/v2/projects/${encodeURIComponent(backupProj)}/branches/${encodeURIComponent(mainBr.id)}/auth/oauth_providers`,
          { headers: { Authorization: `Bearer ${backupKey}` } }
        ),
      ]);
      const authData = authResp.ok ? ((await authResp.json()) as Record<string, unknown>) : null;
      const emailRaw = emailResp.ok ? ((await emailResp.json()) as Record<string, unknown>) : null;
      const oauthRaw = oauthResp.ok ? ((await oauthResp.json()) as Record<string, unknown>) : null;
      const safeEmail = emailRaw
        ? {
            type: emailRaw.type ?? null,
            host: emailRaw.host ?? null,
            port: emailRaw.port ?? null,
            username: emailRaw.username ?? null,
            sender_email: emailRaw.sender_email ?? null,
            sender_name: emailRaw.sender_name ?? null,
          }
        : null;
      const providersArr = Array.isArray(oauthRaw?.providers)
        ? (oauthRaw.providers as Array<Record<string, unknown>>).map((p) => ({
            id: p.id ?? null,
            type: p.type ?? null,
            client_id: p.client_id ?? null,
          }))
        : [];
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        projectId: backupProj,
        branchId: mainBr.id,
        branchName: mainBr.name || null,
        authBaseUrl: authData?.base_url ?? null,
        emailProvider: safeEmail,
        oauthProviders: providersArr,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to inspect neon-eu-02 Auth config.',
      });
    }
  });

  app.use(requireAiStudioEnvironment);

  app.get('/api/workspace-auth/status', async (req, res) => {
    try {
      const status = await getWorkspaceAuthStatus(req);
      const token = issueWorkspaceSessionToken();
      setWorkspaceSessionCookie(req, res, token);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ...status,
        token,
        repo: `${GITHUB_OWNER}/${GITHUB_REPO}`,
        baseBranch: GITHUB_BASE_BRANCH,
        siteUrl: getProductionSiteUrl(),
      });
    } catch (err) {
      console.error('Failed to read workspace auth status:', err);
      res.status(500).json({ error: 'Unable to check workspace status.' });
    }
  });

  app.post('/api/admin/workspace/device-start', requireWorkspaceSession, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const authorEmail =
      typeof body.authorEmail === 'string' && body.authorEmail.trim()
        ? body.authorEmail.trim().toLowerCase()
        : getResolvedWorkspaceAuthorEmail();
    const accountLabel =
      typeof body.accountLabel === 'string' ? body.accountLabel.trim() : undefined;
    try {
      const hubUrl = getWorkspaceHubUrl();
      const upstream = await fetch(`${hubUrl}/api/cms/device-auth/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authorEmail,
          accountLabel,
          clientHost: process.env.APP_URL || req.headers.host || '',
        }),
      });
      const text = await upstream.text();
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        data = { error: text.slice(0, 240) };
      }
      if (!upstream.ok) {
        res.status(upstream.status).json({
          ok: false,
          error:
            typeof data.error === 'string'
              ? data.error
              : `ExoFactory rejected device auth start (${upstream.status}).`,
        });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to reach ExoFactory.',
      });
    }
  });

  app.post('/api/admin/workspace/device-poll', requireWorkspaceSession, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const deviceCode = typeof body.deviceCode === 'string' ? body.deviceCode.trim() : '';
    const authorEmail =
      typeof body.authorEmail === 'string'
        ? body.authorEmail.trim().toLowerCase()
        : getResolvedWorkspaceAuthorEmail();
    if (!deviceCode) {
      res.status(400).json({ ok: false, error: 'deviceCode is required.' });
      return;
    }
    try {
      const hubUrl = getWorkspaceHubUrl();
      const upstream = await fetch(`${hubUrl}/api/cms/device-auth/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceCode, authorEmail }),
      });
      if (upstream.status === 202) {
        const pendingData = (await upstream.json().catch(() => ({}))) as Record<string, unknown>;
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          ok: false,
          status: typeof pendingData.status === 'string' ? pendingData.status : 'pending',
        });
        return;
      }
      const data = (await upstream.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        env?: Record<string, unknown>;
      };
      if (!upstream.ok || !data.env) {
        res.status(upstream.status || 400).json({
          ok: false,
          status: upstream.status === 410 ? 'expired' : 'error',
          error: data.error || `Device authorization exchange returned HTTP ${upstream.status}.`,
        });
        return;
      }
      const userCode =
        typeof body.userCode === 'string' && body.userCode.trim()
          ? body.userCode.trim().slice(0, 32)
          : '';
      const applied = await applyWorkspaceBootstrapPayload({
        env: {
          ...data.env,
          ...(userCode ? { EXOFACTORY_AUTH_CODE: userCode } : {}),
          EXOFACTORY_AUTHORIZED_AT: new Date().toISOString(),
        },
        authorEmail,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        status: 'approved',
        onboarded: true,
        ...applied,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to poll ExoFactory.',
      });
    }
  });

  app.post('/api/admin/workspace/onboard', requireWorkspaceSession, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const hubToken =
      (typeof body.hubToken === 'string' ? body.hubToken.trim() : '') ||
      (process.env.EXOFACTORY_SERVICE_TOKEN || '').trim();
    const authorEmail =
      (typeof body.authorEmail === 'string' ? body.authorEmail.trim().toLowerCase() : '') ||
      getResolvedWorkspaceAuthorEmail();
    if (!hubToken) {
      res.status(400).json({
        ok: false,
        error: 'Provide an ExoFactory service token or authorize interactively in your browser.',
      });
      return;
    }
    try {
      const hubUrl = getWorkspaceHubUrl();
      const upstream = await fetch(`${hubUrl}/api/cms/sibling-bootstrap`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-ExoFactory-Token': hubToken,
        },
        body: JSON.stringify({
          authorEmail,
          clientHost: process.env.APP_URL || req.headers.host || '',
        }),
      });
      const data = (await upstream.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        env?: Record<string, unknown>;
      };
      if (!upstream.ok || !data.env) {
        res.status(upstream.status || 502).json({
          ok: false,
          error: data.error || `ExoFactory bootstrap rejected (${upstream.status}).`,
        });
        return;
      }
      const applied = await applyWorkspaceBootstrapPayload({
        env: data.env,
        authorEmail,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...applied });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to reach ExoFactory.',
      });
    }
  });

  app.get('/api/workspace/ui-prefs', async (_req, res) => {
    try {
      const prefs = await getSyncConsoleUiPrefs();
      res.setHeader('Cache-Control', 'no-store');
      res.json(prefs);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to load workspace UI preferences.',
      });
    }
  });

  app.patch('/api/workspace/ui-prefs', async (req, res) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'Invalid request origin or missing sync header.' });
      return;
    }
    try {
      const updated = await updateSyncConsoleUiPrefs(req.body);
      res.setHeader('Cache-Control', 'no-store');
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to save workspace UI preferences.',
      });
    }
  });

  app.get('/api/admin/github/events', requireWorkspaceSession, (req, res) => {
    subscribeGitHubEvents(req, res);
  });

  app.get('/api/admin/github/status', requireWorkspaceSession, async (_req, res) => {
    try {
      const status = await getGitHubSyncStatus();
      res.setHeader('Cache-Control', 'no-store');
      res.json(status);
    } catch (err) {
      console.error('Failed to check GitHub status:', err);
      res.status(500).json({ error: 'Unable to check GitHub repository status.' });
    }
  });

  app.get('/api/admin/github/ui-prefs', requireWorkspaceSession, async (_req, res) => {
    try {
      const prefs = await getSyncConsoleUiPrefs();
      res.setHeader('Cache-Control', 'no-store');
      res.json(prefs);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to load workspace UI preferences.',
      });
    }
  });

  app.patch('/api/admin/github/ui-prefs', requireWorkspaceSession, async (req, res) => {
    try {
      const updated = await updateSyncConsoleUiPrefs(req.body);
      res.setHeader('Cache-Control', 'no-store');
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to save workspace UI preferences.',
      });
    }
  });

  app.get(
    '/api/admin/github/prod-probe',
    requireWorkspaceSession,
    async (_req, res) => {
      try {
        const probe = await probeProductionSite();
        res.setHeader('Cache-Control', 'no-store');
        res.json(probe);
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error ? err.message : 'Unable to probe production website.',
        });
      }
    }
  );

  app.get('/api/admin/neon/status', requireWorkspaceSession, async (req, res) => {
    try {
      const force = req.query?.force === '1' || req.query?.force === 'true';
      const status = await getDualNeonDiagnostics(force);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...status });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to read Dual-Neon status.',
      });
    }
  });

  app.post('/api/admin/neon/pulse-sync', requireWorkspaceSession, async (req, res) => {
    try {
      const force = Boolean(req.body?.force);
      const report = await pulseNeonLogicalReplication({ force });
      res.setHeader('Cache-Control', 'no-store');
      res.status(report.ok ? 200 : 502).json(report);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to run pulsed Neon sync.',
      });
    }
  });

  function classifyPoolDbError(err: unknown, subject = 'pool records'): {
    status: number;
    errorCode: 'DATABASE_QUOTA_EXCEEDED' | 'DATABASE_NETWORK_BLOCKED' | 'DATABASE_UNAVAILABLE';
    error: string;
    detail: string;
    hint: string;
    quotaExceeded: boolean;
  } {
    const raw = err instanceof Error ? err.message : String(err || 'Database unavailable.');
    const lower = raw.toLowerCase();
    if (
      lower.includes('exceeded the quota') ||
      lower.includes('quota') ||
      lower.includes('data transfer') ||
      lower.includes('compute time') ||
      lower.includes('upgrade your plan')
    ) {
      return {
        status: 503,
        errorCode: 'DATABASE_QUOTA_EXCEEDED',
        error: `Unable to load ${subject}: the currently active database paused connections after reaching its hosting plan usage limit.`,
        detail: raw,
        hint:
          'Existing data remains safe. Switch to or onboard a healthy PostgreSQL 18+ peer in Provider & DB Pool, wait for the monthly quota reset, or upgrade the hosting plan.',
        quotaExceeded: true,
      };
    }
    if (lower.includes('blocked network') || lower.includes('ip allow') || lower.includes('pg_hba')) {
      return {
        status: 503,
        errorCode: 'DATABASE_NETWORK_BLOCKED',
        error: `Unable to load ${subject}: the currently active database blocked this workspace's connection based on network access rules.`,
        detail: raw,
        hint: 'Check the active database network access rules or switch to an accessible peer in Provider & DB Pool.',
        quotaExceeded: false,
      };
    }
    return {
      status: 503,
      errorCode: 'DATABASE_UNAVAILABLE',
      error: `Unable to reach the currently active database to load ${subject}.`,
      detail: raw,
      hint: 'Verify database connectivity or switch to a healthy PostgreSQL 18+ peer in Provider & DB Pool.',
      quotaExceeded: false,
    };
  }

  app.get('/api/admin/pool', requireWorkspaceSession, async (req, res) => {
    try {
      const serviceKind =
        typeof req.query?.serviceKind === 'string' && VALID_POOL_KINDS.has(req.query.serviceKind as PoolServiceKind)
          ? (req.query.serviceKind as PoolServiceKind)
          : undefined;
      const provider = typeof req.query?.provider === 'string' ? req.query.provider : undefined;
      const [entries, events] = await Promise.all([
        listProviderPoolEntries({ serviceKind, provider }),
        listProviderPoolEvents(60),
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        entries,
        events,
        peerRepl: getPeerReplRuntimeStatus(),
        activeWriterProjectId: getActiveNeonProjectId(),
      });
    } catch (err) {
      const info = classifyPoolDbError(err);
      res.setHeader('Cache-Control', 'no-store');
      res.status(info.status).json({
        ok: false,
        errorCode: info.errorCode,
        error: info.error,
        detail: info.detail,
        hint: info.hint,
        quotaExceeded: info.quotaExceeded,
        peerRepl: getPeerReplRuntimeStatus(),
      });
    }
  });

  app.post('/api/admin/pool/entries', requireWorkspaceSession, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawKind = typeof body.serviceKind === 'string' ? body.serviceKind.trim() : '';
    if (!VALID_POOL_KINDS.has(rawKind as PoolServiceKind)) {
      res.status(400).json({ ok: false, error: 'Valid serviceKind is required.' });
      return;
    }
    try {
      const secretValue = typeof body.secretValue === 'string' ? body.secretValue.trim() : '';
      const envVarName = typeof body.envVarName === 'string' ? body.envVarName.trim() : '';
      const provider = typeof body.provider === 'string' ? body.provider.trim() : '';
      const label = typeof body.label === 'string' ? body.label.trim() : '';
      let resolvedOnboardingInput = secretValue;
      if (!resolvedOnboardingInput && envVarName) {
        resolvedOnboardingInput =
          process.env[envVarName]?.trim() ||
          process.env[envVarName.replace(/-/g, '_')]?.trim() ||
          process.env[envVarName.replace(/_/g, '-')]?.trim() ||
          '';
      }
      const shouldAutoOnboard =
        rawKind === 'database' &&
        (provider === 'neon' || provider === 'supabase' || provider === 'postgres_self_hosted') &&
        Boolean(resolvedOnboardingInput) &&
        Boolean(label) &&
        body.skipAutoOnboard !== true;

      let entry = await upsertProviderPoolEntry({
        entryId: typeof body.entryId === 'string' ? body.entryId : undefined,
        serviceKind: rawKind as PoolServiceKind,
        provider,
        label,
        roleOrTier: typeof body.roleOrTier === 'string' ? body.roleOrTier : undefined,
        priority: typeof body.priority === 'number' ? body.priority : undefined,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        secretValue: secretValue || undefined,
        envVarName: envVarName || undefined,
        endpointUrl: typeof body.endpointUrl === 'string' ? body.endpointUrl : undefined,
        metadata:
          body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
            ? (body.metadata as Record<string, unknown>)
            : undefined,
      });

      let onboarding: { ok: boolean; steps: string[]; error?: string } | null = null;
      if (shouldAutoOnboard) {
        try {
          let activeWriterUnpooledUrl: string | null = null;
          try {
            activeWriterUnpooledUrl = await getSyncNeonUnpooledConnectionString();
          } catch {
            activeWriterUnpooledUrl = null;
          }
          const onboardResult = await provisionSelfHostedOrManagedPeer({
            label,
            provider: provider as 'neon' | 'supabase' | 'postgres_self_hosted',
            dsnOrApiKey: resolvedOnboardingInput,
            priority: typeof body.priority === 'number' ? body.priority : undefined,
            activeWriterUnpooledUrl,
          });
          entry = onboardResult.entry;
          onboarding = { ok: true, steps: onboardResult.steps };
        } catch (onboardErr) {
          onboarding = {
            ok: false,
            steps: [],
            error: onboardErr instanceof Error ? onboardErr.message : 'Automated onboarding failed.',
          };
        }
      }

      notifyWorkspaceChange('pool');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, entry, ...(onboarding ? { onboarding } : {}) });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to save provider pool entry.',
      });
    }
  });

  app.delete('/api/admin/pool/entries/:entryId', requireWorkspaceSession, async (req, res) => {
    const entryId = typeof req.params?.entryId === 'string' ? decodeURIComponent(req.params.entryId) : '';
    if (!entryId.trim()) {
      res.status(400).json({ ok: false, error: 'entryId is required.' });
      return;
    }
    try {
      const removed = await removeProviderPoolEntry(entryId);
      if (removed) {
        notifyWorkspaceChange('pool');
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, removed });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to remove pool entry.',
      });
    }
  });

  app.post('/api/admin/pool/entries/:entryId/status', requireWorkspaceSession, async (req, res) => {
    const entryId = typeof req.params?.entryId === 'string' ? decodeURIComponent(req.params.entryId) : '';
    const outcome = typeof req.body?.outcome === 'string' ? req.body.outcome.trim() : '';
    if (
      !entryId.trim() ||
      (outcome !== 'ok' &&
        outcome !== 'rate_limited' &&
        outcome !== 'exhausted' &&
        outcome !== 'offline')
    ) {
      res.status(400).json({ ok: false, error: 'Valid entryId and outcome are required.' });
      return;
    }
    try {
      const entry = await reportPoolEntryOutcome({
        entryId,
        outcome,
        reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
        cooldownSeconds:
          typeof req.body?.cooldownSeconds === 'number' ? req.body.cooldownSeconds : undefined,
        quotaResetAt:
          typeof req.body?.quotaResetAt === 'string' ? req.body.quotaResetAt : undefined,
        usageRatio: typeof req.body?.usageRatio === 'number' ? req.body.usageRatio : undefined,
      });
      if (!entry) {
        res.status(404).json({ ok: false, error: 'Pool entry not found.' });
        return;
      }
      notifyWorkspaceChange('pool');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, entry });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update pool entry status.',
      });
    }
  });

  app.post('/api/admin/pool/entries/:entryId/pause', requireWorkspaceSession, async (req, res) => {
    const entryId = typeof req.params?.entryId === 'string' ? decodeURIComponent(req.params.entryId) : '';
    const scope = req.body?.scope === 'resource' ? 'resource' : 'work';
    if (!entryId.trim()) {
      res.status(400).json({ ok: false, error: 'Valid entryId is required.' });
      return;
    }
    try {
      const entry = await pauseProviderPoolEntry({ entryId, scope });
      if (!entry) {
        res.status(404).json({ ok: false, error: 'Pool entry not found.' });
        return;
      }
      notifyWorkspaceChange('pool');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, entry });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to pause pool entry.',
      });
    }
  });

  app.post('/api/admin/pool/entries/:entryId/resume', requireWorkspaceSession, async (req, res) => {
    const entryId = typeof req.params?.entryId === 'string' ? decodeURIComponent(req.params.entryId) : '';
    if (!entryId.trim()) {
      res.status(400).json({ ok: false, error: 'Valid entryId is required.' });
      return;
    }
    try {
      const entry = await resumeProviderPoolEntry({ entryId });
      if (!entry) {
        res.status(404).json({ ok: false, error: 'Pool entry not found.' });
        return;
      }
      notifyWorkspaceChange('pool');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, entry });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to resume pool entry.',
      });
    }
  });

  app.post('/api/admin/pool/refresh-stats', requireWorkspaceSession, async (_req, res) => {
    try {
      const result = await refreshAllNeonPoolStats();
      notifyWorkspaceChange('pool');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch (err) {
      const info = classifyPoolDbError(err, 'database peer stats');
      res.status(info.status).json({ ok: false, ...info });
    }
  });

  app.post(
    '/api/admin/pool/entries/:entryId/clear-storage-history',
    requireWorkspaceSession,
    async (req, res) => {
      const entryId =
        typeof req.params?.entryId === 'string' ? decodeURIComponent(req.params.entryId) : '';
      if (!entryId.trim()) {
        res.status(400).json({ ok: false, error: 'Valid entryId is required.' });
        return;
      }
      try {
        const entry = await clearPoolEntryStorageHistory(entryId);
        if (!entry) {
          res.status(404).json({ ok: false, error: 'Pool entry not found.' });
          return;
        }
        notifyWorkspaceChange('pool');
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, entry });
      } catch (err) {
        const info = classifyPoolDbError(err, 'storage growth readings');
        res.status(info.status).json({ ok: false, ...info });
      }
    }
  );

  app.patch('/api/admin/pool/:entryId/priority', requireWorkspaceSession, async (req, res) => {
    const entryId =
      typeof req.params?.entryId === 'string' ? decodeURIComponent(req.params.entryId) : '';
    if (!entryId.trim()) {
      res.status(400).json({ ok: false, error: 'Valid entryId is required.' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const priority = typeof body.priority === 'number' ? body.priority : undefined;
    const priorityAutoTune =
      typeof body.priorityAutoTune === 'boolean' ? body.priorityAutoTune : undefined;
    try {
      const entry = await updatePoolEntryPriority({ entryId, priority, priorityAutoTune });
      if (!entry) {
        res.status(404).json({ ok: false, error: 'Pool entry not found.' });
        return;
      }
      notifyWorkspaceChange('pool');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, entry });
    } catch (err) {
      const info = classifyPoolDbError(err, 'pool entry priority');
      res.status(info.status).json({ ok: false, ...info });
    }
  });

  app.get('/api/admin/repo-domain', requireWorkspaceSession, async (_req, res) => {
    try {
      const domain = await ensureRepoDomainSchema();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, domain });
    } catch (err) {
      const info = classifyPoolDbError(err, 'repository domain metadata');
      res.status(info.status).json({ ok: false, ...info });
    }
  });

  app.post('/api/admin/pool/onboard-db', requireWorkspaceSession, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const label = typeof body.label === 'string' ? body.label.trim() : '';
    const rawProvider = typeof body.provider === 'string' ? body.provider.trim() : '';
    const dsnOrApiKey = typeof body.dsnOrApiKey === 'string' ? body.dsnOrApiKey.trim() : '';
    if (
      !label ||
      !dsnOrApiKey ||
      (rawProvider !== 'neon' && rawProvider !== 'supabase' && rawProvider !== 'postgres_self_hosted')
    ) {
      res.status(400).json({
        ok: false,
        error: 'label, provider (neon | supabase | postgres_self_hosted), and dsnOrApiKey are required.',
      });
      return;
    }
    try {
      let activeWriterUnpooledUrl: string | null = null;
      try {
        activeWriterUnpooledUrl = await getSyncNeonUnpooledConnectionString();
      } catch {
        activeWriterUnpooledUrl = null;
      }
      const result = await provisionSelfHostedOrManagedPeer({
        label,
        provider: rawProvider,
        dsnOrApiKey,
        priority: typeof body.priority === 'number' ? body.priority : undefined,
        databases: Array.isArray(body.databases)
          ? body.databases.filter((d: unknown): d is string => typeof d === 'string')
          : undefined,
        activeWriterUnpooledUrl,
      });
      notifyWorkspaceChange('pool');
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to onboard database peer.',
      });
    }
  });

  app.post('/api/admin/pool/probe-recovery', requireWorkspaceSession, async (_req, res) => {
    try {
      const result = await runRecoveryProbeWithRearm();
      notifyWorkspaceChange('pool');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch (err) {
      const info = classifyPoolDbError(err);
      res.setHeader('Cache-Control', 'no-store');
      res.status(info.status).json({
        ok: false,
        errorCode: info.errorCode,
        error: info.error,
        detail: info.detail,
        hint: info.hint,
        quotaExceeded: info.quotaExceeded,
      });
    }
  });

  app.post('/api/admin/pool/pulse-sync', requireWorkspaceSession, async (req, res) => {
    try {
      const source = typeof req.body?.source === 'string' && req.body.source.trim()
        ? req.body.source.trim()
        : 'manual';
      const result = await runBidirectionalPeerSyncCycle(source);
      notifyWorkspaceChange('pool');
      res.setHeader('Cache-Control', 'no-store');
      res.status(result.ok ? 200 : 502).json(result);
    } catch (err) {
      const info = classifyPoolDbError(err);
      res.setHeader('Cache-Control', 'no-store');
      res.status(info.status).json({
        ok: false,
        errorCode: info.errorCode,
        error: info.error,
        detail: info.detail,
        hint: info.hint,
        quotaExceeded: info.quotaExceeded,
      });
    }
  });

  app.get('/api/admin/memory/status', requireWorkspaceSession, async (_req, res) => {
    try {
      const status = await getMemoryBridgeStatus();
      res.setHeader('Cache-Control', 'no-store');
      res.json(status);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to query memory status.',
      });
    }
  });

  app.post('/api/admin/memory/sync', requireWorkspaceSession, async (_req, res) => {
    try {
      const result = await triggerMemoryRefresh('manual-admin');
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to refresh memory indexes.',
      });
    }
  });

  app.get('/api/admin/memory/graph', requireWorkspaceSession, async (_req, res) => {
    try {
      const ghStatus = await getGitHubSyncStatus().catch(() => null);
      const ciGreen = Boolean(
        ghStatus?.checkRuns?.some(
          (r) =>
            r.status === 'completed' &&
            r.conclusion === 'success' &&
            r.name.toLowerCase().includes('ci')
        )
      );
      const payload = await getMemoryGraphPayload(ciGreen);
      res.setHeader('Cache-Control', 'no-store');
      res.status(payload.ok ? 200 : 503).json(payload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to query memory graph.',
      });
    }
  });

  app.get('/api/admin/memory/activity', requireWorkspaceSession, async (req, res) => {
    try {
      const timeWindow = typeof req.query?.window === 'string' ? req.query.window : 'all';
      const ghStatus = await getGitHubSyncStatus().catch(() => null);
      const ciGreen = Boolean(
        ghStatus?.checkRuns?.some(
          (r) =>
            r.status === 'completed' &&
            r.conclusion === 'success' &&
            r.name.toLowerCase().includes('ci')
        )
      );
      const payload = await getMemoryActivityPayload(ciGreen, timeWindow);
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load memory activity.',
      });
    }
  });

  app.get('/api/admin/memory/lessons', requireWorkspaceSession, async (_req, res) => {
    try {
      const result = await reconcileMemoryLessons(false);
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to synchronize lessons.',
      });
    }
  });

  app.post('/api/admin/memory/lessons', requireWorkspaceSession, async (req, res) => {
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    const category = typeof req.body?.category === 'string' ? req.body.category : 'general';
    const summary = typeof req.body?.summary === 'string' ? req.body.summary : '';
    const status = typeof req.body?.status === 'string' ? req.body.status : 'verified';
    try {
      const result = await addOrUpdateMemoryLesson({ id, category, summary, status });
      notifyWorkspaceChange('memory-lesson');
      void recordSessionEvent({
        actionType: 'lesson',
        title: `Recorded lesson ${id || 'entry'}`,
        summary: `[${category}] ${summary}`,
        filesChanged: ['docs/memory-lessons.json'],
        metadata: { category, status },
      }).catch(() => {});
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to persist lesson.',
      });
    }
  });

  app.get('/api/admin/memory/session-events', requireWorkspaceSession, async (req, res) => {
    const authorEmail =
      typeof req.query?.authorEmail === 'string' ? req.query.authorEmail : undefined;
    const actionType =
      typeof req.query?.actionType === 'string' ? req.query.actionType : undefined;
    const q = typeof req.query?.q === 'string' ? req.query.q : undefined;
    const sort = typeof req.query?.sort === 'string' ? req.query.sort : undefined;
    const windowKey = typeof req.query?.window === 'string' ? req.query.window : undefined;
    const explicitSince = typeof req.query?.since === 'string' ? req.query.since : undefined;
    const since = explicitSince || resolveTimeWindowSinceIso(windowKey);
    const limit = typeof req.query?.limit === 'string' ? Number(req.query.limit) : undefined;
    try {
      const [runtime, events, filterOptions] = await Promise.all([
        getSessionEventsRuntimeStatus(),
        listSessionEvents({ authorEmail, actionType, q, since, sort, limit }),
        listAvailableSessionFilterOptions(),
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        runtime,
        defaultAuthorEmail: resolveDefaultAuthorEmail(),
        availableAuthors: filterOptions.authors,
        availableActions: filterOptions.actions,
        presets: [
          ...SESSION_SQL_PRESETS,
          {
            id: 'opencode-transcripts',
            label: 'OpenCode Transcripts',
            description:
              'Append-only OpenCode v2.5.1 transcripts synced across accounts from local SQLite outbox triggers.',
            sql: `SELECT author_email,
       session_id,
       agent,
       model,
       title,
       tokens_input,
       tokens_output,
       cost,
       TO_TIMESTAMP(time_updated_ms / 1000.0) AS updated_at,
       captured_at
FROM sync_console.opencode_sessions
ORDER BY time_updated_ms DESC;`,
          },
        ],
        events,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load shared session events.',
      });
    }
  });

  app.get('/api/admin/memory/opencode-sessions', requireWorkspaceSession, async (req, res) => {
    const authorEmail =
      typeof req.query?.authorEmail === 'string' ? req.query.authorEmail : undefined;
    const limit = typeof req.query?.limit === 'string' ? Number(req.query.limit) : undefined;
    try {
      const sessions = await listOpencodeSessionsFromDb({ authorEmail, limit });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, defaultAuthorEmail: resolveDefaultAuthorEmail(), sessions });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load OpenCode captured sessions.',
      });
    }
  });

  app.get('/api/admin/memory/session-context', requireWorkspaceSession, async (req, res) => {
    const authorEmail =
      typeof req.query?.authorEmail === 'string' ? req.query.authorEmail : undefined;
    const limit = typeof req.query?.limit === 'string' ? Number(req.query.limit) : undefined;
    try {
      const [runtime, context] = await Promise.all([
        getSessionEventsRuntimeStatus(),
        getSessionContextSnapshot({ authorEmail, limit }),
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, runtime, ...context });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load shared session context.',
      });
    }
  });

  app.post('/api/admin/memory/session-events', requireWorkspaceSession, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const filesChanged = Array.isArray(body.filesChanged)
      ? body.filesChanged.filter((f: unknown): f is string => typeof f === 'string')
      : typeof body.filesChanged === 'string'
        ? body.filesChanged
            .split(',')
            .map((s: string) => s.trim())
            .filter(Boolean)
        : [];
    try {
      const result = await recordSessionEvent({
        eventId: typeof body.eventId === 'string' ? body.eventId : undefined,
        authorEmail: typeof body.authorEmail === 'string' ? body.authorEmail : undefined,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        actionType: typeof body.actionType === 'string' ? body.actionType : undefined,
        title: typeof body.title === 'string' ? body.title : '',
        summary: typeof body.summary === 'string' ? body.summary : '',
        filesChanged,
        status:
          body.status === 'in_progress' || body.status === 'blocked' || body.status === 'failed'
            ? body.status
            : 'completed',
        metadata:
          body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
            ? (body.metadata as Record<string, unknown>)
            : undefined,
      });
      notifyWorkspaceChange('session-event');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to record session event.',
      });
    }
  });

  app.post('/api/admin/memory/session-events/query', requireWorkspaceSession, async (req, res) => {
    const sql = typeof req.body?.sql === 'string' ? req.body.sql : '';
    const page = typeof req.body?.page === 'number' ? req.body.page : 1;
    const pageSize =
      typeof req.body?.pageSize === 'number'
        ? req.body.pageSize
        : typeof req.body?.maxRows === 'number'
          ? req.body.maxRows
          : 200;
    try {
      const result = await executeReadOnlySessionSql(sql, { page, pageSize });
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Read-only SQL query failed.',
      });
    }
  });

  app.get('/api/admin/memory/leases', requireWorkspaceSession, async (req, res) => {
    const ownerEmail =
      typeof req.query?.ownerEmail === 'string' ? req.query.ownerEmail : undefined;
    const filePath = typeof req.query?.filePath === 'string' ? req.query.filePath : undefined;
    try {
      const leases = await listActiveFileLeases({ ownerEmail, filePath });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, leases, defaultAuthorEmail: resolveDefaultAuthorEmail() });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load active edit leases.',
      });
    }
  });

  app.post('/api/admin/memory/leases/claim', requireWorkspaceSession, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawFiles = Array.isArray(body.files)
      ? body.files.filter((f: unknown): f is string => typeof f === 'string')
      : typeof body.filePath === 'string'
        ? [body.filePath]
        : typeof body.files === 'string'
          ? body.files
              .split(',')
              .map((s: string) => s.trim())
              .filter(Boolean)
          : [];
    try {
      const result = await acquireFileLease({
        files: rawFiles,
        ownerEmail: typeof body.ownerEmail === 'string' ? body.ownerEmail : undefined,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        reason: typeof body.reason === 'string' ? body.reason : undefined,
        ttlMinutes: typeof body.ttlMinutes === 'number' ? body.ttlMinutes : undefined,
        force: Boolean(body.force),
      });
      notifyWorkspaceChange('file-lease');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof FileLeaseConflictError) {
        res.status(409).json({
          ok: false,
          error: err.message,
          conflicts: err.conflicts,
        });
        return;
      }
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to acquire edit lease.',
      });
    }
  });

  app.post('/api/admin/memory/leases/release', requireWorkspaceSession, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawFiles = Array.isArray(body.files)
      ? body.files.filter((f: unknown): f is string => typeof f === 'string')
      : typeof body.filePath === 'string'
        ? [body.filePath]
        : typeof body.files === 'string'
          ? body.files
              .split(',')
              .map((s: string) => s.trim())
              .filter(Boolean)
          : [];
    try {
      const result = await releaseFileLease({
        files: rawFiles,
        ownerEmail: typeof body.ownerEmail === 'string' ? body.ownerEmail : undefined,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        force: Boolean(body.force),
      });
      notifyWorkspaceChange('file-lease');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to release edit lease.',
      });
    }
  });

  app.get('/api/admin/memory/tool-upgrades', requireWorkspaceSession, async (_req, res) => {
    try {
      const status = await getToolUpgradeMonitorStatus();
      res.setHeader('Cache-Control', 'no-store');
      res.json(status);
    } catch (err) {
      const info = classifyPoolDbError(err, 'monitored tool upgrades');
      res.status(info.status).json({
        ok: false,
        ...info,
      });
    }
  });

  app.post('/api/admin/memory/tool-upgrades/scan', requireWorkspaceSession, async (_req, res) => {
    try {
      const scanResult = await scanToolUpgradesAndNews('manual');
      const status = await getToolUpgradeMonitorStatus();
      if (scanResult.createdProposals.length > 0) {
        notifyWorkspaceChange('tool-upgrade');
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ...status,
        createdProposals: scanResult.createdProposals,
        workflowId: scanResult.workflowId,
      });
    } catch (err) {
      const info = classifyPoolDbError(err, 'tool release scan results');
      res.status(info.status).json({
        ok: false,
        ...info,
      });
    }
  });

  app.post(
    '/api/admin/memory/tool-upgrades/proposals/:proposalId',
    requireWorkspaceSession,
    async (req, res) => {
      const proposalId =
        typeof req.params?.proposalId === 'string' ? req.params.proposalId.trim() : '';
      const rawStatus = req.body?.status;
      if (!proposalId || (rawStatus !== 'accepted' && rawStatus !== 'dismissed')) {
        res.status(400).json({
          ok: false,
          error: 'Valid proposalId and status ("accepted" or "dismissed") are required.',
        });
        return;
      }
      try {
        const updated = await updateToolUpgradeProposalAction(proposalId, rawStatus);
        if (!updated) {
          res.status(404).json({ ok: false, error: 'Upgrade proposal not found.' });
          return;
        }
        notifyWorkspaceChange('tool-upgrade-proposal');
        if (
          rawStatus === 'accepted' &&
          ['excalidraw-rs', 'codebase-memory-mcp', 'opencode', 'ladybugdb'].includes(updated.toolKey)
        ) {
          void checkMemoryIfChanged(
            `tool-upgrade-accepted:${updated.toolKey}:${updated.toVersion}`
          )
            .then(() => scanToolUpgradesAndNews('tool-upgrade-applied'))
            .then(() => notifyWorkspaceChange('tool-upgrade-applied'))
            .catch(() => {});
        }
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, proposal: updated });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to update upgrade proposal.',
        });
      }
    }
  );

  app.get('/api/admin/memory/doc', requireWorkspaceSession, (req, res) => {
    const rawPath = typeof req.query?.path === 'string' ? req.query.path : '';
    try {
      const doc = readIndexedDocContent(rawPath);
      res.setHeader('Cache-Control', 'no-store');
      res.json(doc);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to open document.',
      });
    }
  });

  app.put('/api/admin/memory/doc', requireWorkspaceSession, async (req, res) => {
    const rawPath = typeof req.body?.path === 'string' ? req.body.path : '';
    const content = typeof req.body?.content === 'string' ? req.body.content : null;
    if (!rawPath || content === null) {
      res.status(400).json({ ok: false, error: 'Document path and content are required.' });
      return;
    }
    try {
      const result = await writeIndexedDocContent(rawPath, content);
      notifyWorkspaceChange('doc-edit');
      void recordSessionEvent({
        actionType: 'doc-edit',
        title: `Edited ${rawPath}`,
        summary: `Updated workspace document ${rawPath} (${Buffer.byteLength(content, 'utf8')} bytes).`,
        filesChanged: [rawPath],
      }).catch(() => {});
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to save document.',
      });
    }
  });

  app.get('/api/admin/memory/doc-asset', requireWorkspaceSession, (req, res) => {
    const rawPath = typeof req.query?.path === 'string' ? req.query.path : '';
    try {
      const asset = readIndexedDocAsset(rawPath);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', asset.contentType);
      res.send(asset.data);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to load document asset.',
      });
    }
  });

  app.post('/api/admin/memory/decision-eval', requireWorkspaceSession, async (req, res) => {
    try {
      const result = await evaluateDecisionModel({
        state: typeof req.body?.state === 'string' ? req.body.state : '',
        question: typeof req.body?.question === 'string' ? req.body.question : '',
        options: Array.isArray(req.body?.options) ? req.body.options : [],
        type: typeof req.body?.type === 'string' ? req.body.type : 'choice',
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to run local decision evaluation.',
      });
    }
  });

  app.post('/api/admin/memory/query', requireWorkspaceSession, async (req, res) => {
    const engine = req.body?.engine === 'code' ? 'code' : 'docs';
    const query = typeof req.body?.query === 'string' ? req.body.query : '';
    try {
      const result = await runReadOnlyMemoryQuery(engine, query);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, engine, query, result });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Memory search failed.',
      });
    }
  });

  app.get('/api/admin/github/diff', requireWorkspaceSession, async (_req, res) => {
    try {
      const diff = await computeWorkspaceDiff();
      res.setHeader('Cache-Control', 'no-store');
      res.json(diff);
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to compare workspace against GitHub repository.',
      });
    }
  });

  app.get(
    '/api/admin/github/file-diff',
    requireWorkspaceSession,
    async (req, res) => {
      const rawPath = typeof req.query?.path === 'string' ? req.query.path : '';
      if (!rawPath) {
        res.status(400).json({ error: 'Query parameter "path" is required.' });
        return;
      }
      try {
        const detail = await getWorkspaceFileDiff(rawPath);
        res.setHeader('Cache-Control', 'no-store');
        res.json(detail);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to load file diff.',
        });
      }
    }
  );

  app.post('/api/admin/github/gitignore', requireWorkspaceSession, (req, res) => {
    const action = req.body?.action;
    const value = typeof req.body?.value === 'string' ? req.body.value : '';

    try {
      res.setHeader('Cache-Control', 'no-store');
      if (action === 'add') {
        const result = addGitignorePattern(value);
        notifyWorkspaceChange('gitignore');
        void checkMemoryIfChanged('gitignore');
        res.json({ ok: true, ...result });
        return;
      }
      if (action === 'remove') {
        const result = removeGitignorePattern(value);
        notifyWorkspaceChange('gitignore');
        void checkMemoryIfChanged('gitignore');
        res.json({ ok: true, ...result });
        return;
      }
      if (action === 'unignore') {
        const result = unignoreFileInGitignore(value);
        notifyWorkspaceChange('gitignore');
        void checkMemoryIfChanged('gitignore');
        res.json({ ok: true, ...result });
        return;
      }
      res.status(400).json({ error: 'Invalid gitignore action.' });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to update .gitignore.',
      });
    }
  });

  app.post('/api/admin/github/pull', requireWorkspaceSession, async (req, res) => {
    const paths = Array.isArray(req.body?.paths)
      ? req.body.paths.filter((p: unknown): p is string => typeof p === 'string')
      : [];
    const overwritePaths = Array.isArray(req.body?.overwritePaths)
      ? req.body.overwritePaths.filter(
          (p: unknown): p is string => typeof p === 'string'
        )
      : undefined;
    const expectedHeadSha =
      typeof req.body?.expectedHeadSha === 'string'
        ? req.body.expectedHeadSha
        : undefined;

    try {
      const result = await pullFilesFromGitHub({
        paths,
        expectedHeadSha,
        overwritePaths,
      });
      notifyWorkspaceChange('pull');
      void triggerMemoryRefresh('github-pull');
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      if (err instanceof GitHubSyncConflictError) {
        res.status(409).json({
          error: err.message,
          conflicts: err.conflicts,
          headSha: err.headSha,
        });
        return;
      }
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Unable to pull files from GitHub.',
      });
    }
  });

  app.post(
    '/api/admin/github/resolve-merge',
    requireWorkspaceSession,
    async (req, res) => {
      const filePath = typeof req.body?.path === 'string' ? req.body.path : '';
      const resolvedContent =
        typeof req.body?.resolvedContent === 'string'
          ? req.body.resolvedContent
          : undefined;
      const remoteSha =
        typeof req.body?.remoteSha === 'string' ? req.body.remoteSha : '';
      const rawAction = req.body?.action;
      const action =
        rawAction === 'delete_local' || rawAction === 'keep_local'
          ? rawAction
          : 'save';

      if (
        !filePath ||
        (action === 'save' && (resolvedContent === undefined || !remoteSha))
      ) {
        res.status(400).json({
          error:
            action === 'save'
              ? 'Fields "path", "resolvedContent", and "remoteSha" are required.'
              : 'Field "path" is required.',
        });
        return;
      }

      try {
        const result = await resolveWorkspaceMerge({
          path: filePath,
          resolvedContent,
          remoteSha,
          action,
        });
        notifyWorkspaceChange('resolve-merge');
        void triggerMemoryRefresh('resolve-merge');
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, ...result });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to resolve merge.',
        });
      }
    }
  );

  app.post('/api/admin/github/sync', requireWorkspaceSession, async (req, res) => {
    const mode = req.body?.mode === 'direct' ? 'direct' : 'pr';
    const paths = Array.isArray(req.body?.paths)
      ? req.body.paths.filter((p: unknown): p is string => typeof p === 'string')
      : [];
    const deletePaths = Array.isArray(req.body?.deletePaths)
      ? req.body.deletePaths.filter((p: unknown): p is string => typeof p === 'string')
      : [];
    const commitMessage =
      typeof req.body?.commitMessage === 'string' ? req.body.commitMessage : '';
    const branchName =
      typeof req.body?.branchName === 'string' ? req.body.branchName : undefined;
    const prTitle = typeof req.body?.prTitle === 'string' ? req.body.prTitle : undefined;
    const prBody = typeof req.body?.prBody === 'string' ? req.body.prBody : undefined;
    const expectedHeadSha =
      typeof req.body?.expectedHeadSha === 'string'
        ? req.body.expectedHeadSha
        : undefined;
    const rawKnownShas = req.body?.knownRemoteShas;
    const knownRemoteShas: Record<string, string> = {};
    if (rawKnownShas && typeof rawKnownShas === 'object' && !Array.isArray(rawKnownShas)) {
      for (const [k, v] of Object.entries(rawKnownShas as Record<string, unknown>)) {
        if (typeof v === 'string') {
          knownRemoteShas[k] = v;
        }
      }
    }

    try {
      // Layer 1 mechanical governance gate (ADR 014-006): require recent DBOS checkpoint & pending-commit.json
      const pendingCommitPath = path.join(process.cwd(), '.local', 'pending-commit.json');
      let missingReasons: string[] = [];
      let pendingOk = false;
      try {
        if (fs.existsSync(pendingCommitPath)) {
          const parsedPending = JSON.parse(fs.readFileSync(pendingCommitPath, 'utf8'));
          const hasTitle =
            typeof parsedPending?.title === 'string' && parsedPending.title.trim().length > 0;
          const hasSummary =
            typeof parsedPending?.summary === 'string' && parsedPending.summary.trim().length > 0;
          const hasCommitMsg =
            typeof parsedPending?.commitMessage === 'string' &&
            parsedPending.commitMessage.trim().length > 0;
          pendingOk = (hasTitle && hasSummary) || hasCommitMsg;
        }
      } catch {
        pendingOk = false;
      }
      if (!pendingOk) {
        missingReasons.push(
          'Missing or incomplete .local/pending-commit.json (requires title/summary or commitMessage).'
        );
      }

      const activeAuthor = resolveDefaultAuthorEmail();
      try {
        const recentEvents = await listSessionEvents({
          authorEmail: activeAuthor || undefined,
          limit: 20,
        });
        const cutoffMs = Date.now() - 12 * 60 * 60 * 1000;
        const hasRecentDbCheckpoint = recentEvents.some((ev) => {
          const ts = Date.parse(ev.createdAt);
          return (
            Number.isFinite(ts) &&
            ts >= cutoffMs &&
            (ev.status === 'in_progress' || ev.status === 'completed')
          );
        });
        const hasRecentOfflineCheckpoint =
          !hasRecentDbCheckpoint &&
          readPendingSessionEventOutbox().some((entry) => {
            const ts = Date.parse(entry.createdAt);
            const authorMatch =
              !activeAuthor ||
              entry.normalized.authorEmail.toLowerCase() === activeAuthor.toLowerCase();
            return (
              authorMatch &&
              Number.isFinite(ts) &&
              ts >= cutoffMs &&
              (entry.normalized.status === 'in_progress' ||
                entry.normalized.status === 'completed')
            );
          });
        if (!hasRecentDbCheckpoint && !hasRecentOfflineCheckpoint) {
          missingReasons.push(
            `No DBOS session checkpoint recorded in the last 12 hours for ${activeAuthor || 'active account'} (run mem.py session-record).`
          );
        }
      } catch {
        // Do not block emergency recovery pushes if the DBOS database itself is unreachable
      }

      if (missingReasons.length > 0 && req.body?.overrideGovernance !== true) {
        res.status(412).json({
          error: `Governance check blocked push: ${missingReasons.join(' ')}`,
          missing: missingReasons,
        });
        return;
      }

      const result = await syncWorkspaceToGitHub({
        mode,
        paths,
        deletePaths,
        commitMessage,
        branchName,
        prTitle,
        prBody,
        expectedHeadSha,
        knownRemoteShas,
      });
      notifyWorkspaceChange('sync');
      res.json(result);
    } catch (err) {
      if (err instanceof GitHubSyncConflictError) {
        res.status(409).json({
          error: err.message,
          conflicts: err.conflicts,
          headSha: err.headSha,
        });
        return;
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'GitHub repository sync failed.',
      });
    }
  });

  app.post('/api/admin/github/merge', requireWorkspaceSession, async (req, res) => {
    const pullNumber = Number(req.body?.pullNumber);

    try {
      const result = await mergeGitHubPullRequest({
        pullNumber,
        mergeMethod: 'merge',
      });
      notifyWorkspaceChange('merge');
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to merge pull request.',
      });
    }
  });

  app.use('/api', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ ok: false, error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  setInitialMemoryProgressProvider(() => ({ ...getMemoryProgress() }));
  onMemoryProgress((progress) => {
    broadcastMemoryEvent({ ...progress });
  });

  const unsubscribePeerWake = onPeerWakeNotification(() => {
    notifyWorkspaceChange('peer-wake');
  });

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sync Console listening on http://0.0.0.0:${PORT}`);
    startNeonPulseScheduler();
    void startPeerReplListener();
    void startMemoryBridge();
    void getGitHubSyncStatus().catch(() => {});
    void scanToolUpgradesIfStale(6 * 60 * 60 * 1000, 'startup').catch(() => {});
  });

  const handleShutdown = () => {
    unsubscribePeerWake();
    stopNeonPulseScheduler();
    stopPeerReplListener();
    try {
      if (fs.existsSync(DBOS_BRIDGE_FILE)) {
        fs.rmSync(DBOS_BRIDGE_FILE, { force: true });
      }
    } catch {
      // Ignore bridge file cleanup error
    }
    void shutdownDbosSessionRuntime().finally(() => {
      server.close(() => {
        process.exit(0);
      });
    });
  };
  process.once('SIGINT', handleShutdown);
  process.once('SIGTERM', handleShutdown);
}

startServer();
