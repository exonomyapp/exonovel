import { DBOS } from '@dbos-inc/dbos-sdk';
import { DBOSExecutor } from '@dbos-inc/dbos-sdk/internal/dbos-executor';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Pool, PoolClient, QueryResult } from 'pg';
import {
  getNeonConnectionDiagnostics,
  getSyncNeonPool,
  getSyncNeonReadPool,
  getSyncNeonUnpooledConnectionString,
  getSyncNeonUnpooledPool,
  hasSyncTestPoolOverrides,
  onDualNeonWriterFailover,
  reportNeonQueryError,
  upsertToolUpgradeSnapshotInDb,
  upsertWorkspaceHeadInDb,
  createToolUpgradeProposalInDb,
  listOpencodeSessionsFromDb,
  type OpencodeSessionSummaryRecord,
  type ToolUpgradeProposalRecord,
  type ToolUpgradeRecord,
} from './neonDb.ts';

export type SessionEventStatus = 'completed' | 'in_progress' | 'blocked' | 'failed';
export type SessionEventSort = 'newest' | 'oldest' | 'author' | 'action' | 'status';

export interface SessionEventInput {
  eventId?: string;
  authorEmail?: string;
  sessionId?: string;
  actionType?: string;
  title: string;
  summary: string;
  filesChanged?: string[];
  status?: SessionEventStatus;
  metadata?: Record<string, unknown>;
}

export interface SessionEventRecord {
  id: number;
  eventId: string;
  workflowId: string | null;
  authorEmail: string;
  sessionId: string;
  actionType: string;
  title: string;
  summary: string;
  filesChanged: string[];
  status: SessionEventStatus;
  metadata: Record<string, unknown>;
  createdAt: string;
  dbosWorkflowStatus?: string | null;
  dbosExecutorId?: string | null;
}

export interface SessionSqlPreset {
  id: string;
  label: string;
  description: string;
  sql: string;
}

export interface FileLeaseRecord {
  filePath: string;
  ownerEmail: string;
  sessionId: string;
  reason: string;
  workflowId: string | null;
  acquiredAt: string;
  expiresAt: string;
}

export interface AcquireFileLeaseInput {
  files: string[];
  ownerEmail?: string;
  sessionId?: string;
  reason?: string;
  ttlMinutes?: number;
  force?: boolean;
}

export interface ReleaseFileLeaseInput {
  files: string[];
  ownerEmail?: string;
  sessionId?: string;
  force?: boolean;
}

export class FileLeaseConflictError extends Error {
  readonly statusCode = 409;
  readonly conflicts: FileLeaseRecord[];

  constructor(conflicts: FileLeaseRecord[]) {
    const summary = conflicts
      .map(
        (c) =>
          `${c.filePath} (held by ${c.ownerEmail} until ${c.expiresAt.replace('T', ' ').slice(0, 19)} UTC)`
      )
      .join('; ');
    super(`Active edit lease conflict: ${summary}`);
    this.name = 'FileLeaseConflictError';
    this.conflicts = conflicts;
  }
}

export interface SessionSqlQueryResult {
  ok: boolean;
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  page: number;
  pageSize: number;
  totalRows: number;
  totalPages: number;
  durationMs: number;
  sql: string;
}

export interface SessionEventsRuntimeStatus {
  dbosInitialized: boolean;
  dbosSdkVersion: string;
  unpooledConfigured: boolean;
  connectionSource: string;
  dbHost: string | null;
  dbName: string | null;
  schemaReady: boolean;
  dbosWorkflowTableReady: boolean;
  lastError: string | null;
  pendingOutboxCount?: number;
}

interface NormalizedSessionEvent {
  eventId: string;
  authorEmail: string;
  sessionId: string;
  actionType: string;
  title: string;
  summary: string;
  filesChanged: string[];
  filesText: string;
  status: SessionEventStatus;
  metadata: Record<string, unknown>;
}

interface SessionEventDbRow {
  id: number | string;
  event_id: string;
  workflow_id: string | null;
  author_email: string;
  session_id: string;
  action_type: string;
  title: string;
  summary: string;
  files_changed: string[] | null;
  status: string;
  metadata: Record<string, unknown> | null;
  created_at: string | Date;
  dbos_workflow_status?: string | null;
  dbos_executor_id?: string | null;
}

export const SESSION_SQL_PRESETS: SessionSqlPreset[] = [
  {
    id: 'recent',
    label: 'Recent Session Events',
    description: 'Latest shared session activity paired with DBOS workflow status.',
    sql: `SELECT id, author_email, action_type, title, status, workflow_id, dbos_workflow_status, created_at
FROM sync_console.session_events_view
ORDER BY created_at DESC;`,
  },
  {
    id: 'by-author',
    label: 'Events by Author',
    description: 'Event counts and most recent activity grouped by author account email.',
    sql: `SELECT author_email,
       COUNT(*)::int AS total_events,
       MAX(created_at) AS latest_event_at
FROM sync_console.session_events_view
GROUP BY author_email
ORDER BY total_events DESC, author_email ASC;`,
  },
  {
    id: 'by-action',
    label: 'Action Breakdown',
    description: 'Counts grouped by action type and completion status.',
    sql: `SELECT action_type,
       status,
       COUNT(*)::int AS event_count,
       MAX(created_at) AS latest_at
FROM sync_console.session_events_view
GROUP BY action_type, status
ORDER BY event_count DESC, action_type ASC;`,
  },
  {
    id: 'workflows',
    label: 'DBOS Workflows',
    description: 'Durable DBOS workflow executions recorded in dbos.workflow_status.',
    sql: `SELECT workflow_uuid,
       name,
       status,
       executor_id,
       application_version,
       TO_TIMESTAMP(created_at / 1000.0) AS started_at
FROM dbos.workflow_status
ORDER BY created_at DESC;`,
  },
  {
    id: 'chat-history',
    label: 'Chat & Decisions',
    description: 'Blow-by-blow conversation turns, decisions, and design discussions recorded across sessions.',
    sql: `SELECT id,
       author_email,
       action_type,
       title,
       metadata->>'userPrompt' AS user_prompt,
       metadata->>'decisions' AS decisions,
       summary,
       created_at
FROM sync_console.session_events_view
WHERE action_type IN ('chat-turn', 'decision', 'discussion')
ORDER BY created_at DESC, id DESC;`,
  },
  {
    id: 'workspace-heads',
    label: 'Workspace Heads',
    description: 'Synchronized commit heads tracked per isolated AI Studio workspace.',
    sql: `SELECT workspace_id,
       head_sha,
       tree_count,
       updated_at
FROM sync_console.workspace_heads
ORDER BY updated_at DESC;`,
  },
  {
    id: 'tool-upgrades',
    label: 'Tracked Tools & Releases',
    description: 'Monitored SDKs, memory tooling, and latest upstream release checks.',
    sql: `SELECT tool_key,
       display_name,
       ecosystem,
       installed_version,
       latest_version,
       upgrade_available,
       checked_at
FROM sync_console.tool_upgrades
ORDER BY upgrade_available DESC, tool_key ASC;`,
  },
  {
    id: 'failures-troubleshooting',
    label: 'Failures & Verifications',
    description: 'Compiler/test failures, troubleshooting rationale, and ad-hoc verification checks.',
    sql: `SELECT id,
       author_email,
       action_type,
       status,
       title,
       metadata->>'errorOutput' AS error_output,
       metadata->>'rejectedAlternatives' AS rejected_alternatives,
       metadata->>'verificationTarget' AS verification_target,
       summary,
       created_at
FROM sync_console.session_events_view
WHERE action_type IN ('failed-attempt', 'troubleshooting', 'verification')
   OR status = 'failed'
ORDER BY created_at DESC, id DESC;`,
  },
  {
    id: 'active-leases',
    label: 'Active File Leases',
    description: 'Live file edit reservations preventing concurrent cross-session overwrites.',
    sql: `SELECT file_path,
       owner_email,
       session_id,
       reason,
       acquired_at,
       expires_at,
       workflow_id
FROM sync_console.file_leases
WHERE expires_at > NOW()
ORDER BY expires_at ASC, file_path ASC;`,
  },
];

let cachedDbosSdkVersion: string | null = null;
let sessionSchemaReady = false;
let sessionViewJoinedDbos = false;
let dbosInitPromise: Promise<SessionEventsRuntimeStatus> | null = null;
let lastDbosInitError: string | null = null;
let dbosRuntimeStarted = false;
let dbosFailoverInFlight: Promise<void> | null = null;

function resetSessionRuntimeCachesForFailover(): void {
  sessionSchemaReady = false;
  sessionViewJoinedDbos = false;
  dbosInitPromise = null;
}

export async function reinitDbosSessionRuntimeAfterEnvChange(): Promise<SessionEventsRuntimeStatus> {
  resetSessionRuntimeCachesForFailover();
  lastDbosInitError = null;
  if (DBOS.isInitialized()) {
    await DBOS.shutdown({ workflowCompletionTimeoutMS: 2000 }).catch(() => {});
  }
  return initDbosSessionRuntime();
}

onDualNeonWriterFailover((nextRole, prevRole, reason) => {
  console.warn(
    `[DBOS] Writer switched ${prevRole} -> ${nextRole} (${reason}); resetting session DBOS caches.`
  );
  resetSessionRuntimeCachesForFailover();
  if (!dbosRuntimeStarted || dbosFailoverInFlight) {
    return;
  }
  dbosFailoverInFlight = (async () => {
    try {
      if (DBOS.isInitialized()) {
        await DBOS.shutdown({ workflowCompletionTimeoutMS: 2000 }).catch(() => {});
      }
      await initDbosSessionRuntime();
    } catch (err) {
      lastDbosInitError = err instanceof Error ? err.message : String(err);
      console.warn('DBOS failover relaunch warning:', lastDbosInitError);
    } finally {
      dbosFailoverInFlight = null;
    }
  })();
});

export function getDbosSdkVersion(): string {
  if (cachedDbosSdkVersion) return cachedDbosSdkVersion;
  try {
    const pkgPath = path.join(
      process.cwd(),
      'node_modules',
      '@dbos-inc',
      'dbos-sdk',
      'package.json'
    );
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim()) {
      cachedDbosSdkVersion = parsed.version.trim();
      return cachedDbosSdkVersion;
    }
  } catch {
    // Fallback below
  }
  cachedDbosSdkVersion = '5.7.0';
  return cachedDbosSdkVersion;
}

let resolvedPatAuthorEmail: string | null = null;
const recordedCiRunKeys = new Set<string>();

export function setResolvedAuthorEmail(email?: string | null): void {
  const clean = typeof email === 'string' ? email.trim().toLowerCase() : '';
  resolvedPatAuthorEmail = clean || null;
}

export function __resetSessionEventsSchemaCacheForTests(): void {
  sessionSchemaReady = false;
  sessionViewJoinedDbos = false;
  lastDbosInitError = null;
  resolvedPatAuthorEmail = null;
  recordedCiRunKeys.clear();
}

export function resolveDefaultAuthorEmail(): string {
  const candidates = [
    process.env.EXONOVEL_SESSION_AUTHOR,
    resolvedPatAuthorEmail,
    process.env.GIT_AUTHOR_EMAIL,
    process.env.ADMIN_EMAIL,
    'workspace@sync.local',
  ];
  for (const item of candidates) {
    const trimmed = typeof item === 'string' ? item.trim() : '';
    if (trimmed) return trimmed.slice(0, 200);
  }
  return 'workspace@sync.local';
}

function normalizeStatus(raw: unknown): SessionEventStatus {
  if (raw === 'in_progress' || raw === 'blocked' || raw === 'failed' || raw === 'completed') {
    return raw;
  }
  return 'completed';
}

function sanitizeFilesChanged(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const clean = entry.trim().replace(/\\/g, '/').slice(0, 260);
    if (!clean || clean.includes('\0') || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 100) break;
  }
  return out;
}

export function normalizeSessionEventInput(input: SessionEventInput): NormalizedSessionEvent {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const summary = typeof input.summary === 'string' ? input.summary.trim() : '';
  if (!title) {
    throw new Error('Session event title is required.');
  }
  if (!summary) {
    throw new Error('Session event summary is required.');
  }

  const rawEventId = typeof input.eventId === 'string' ? input.eventId.trim() : '';
  const eventId =
    rawEventId && rawEventId.length <= 128 && /^[a-zA-Z0-9._:-]+$/.test(rawEventId)
      ? rawEventId
      : `evt_${crypto.randomUUID()}`;

  const rawEmail = typeof input.authorEmail === 'string' ? input.authorEmail.trim().toLowerCase() : '';
  const authorEmail = (rawEmail || resolveDefaultAuthorEmail()).slice(0, 200);

  const rawSessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : '';
  const sessionId = (rawSessionId || process.env.HOSTNAME || 'sync-console').slice(0, 128);

  const rawAction = typeof input.actionType === 'string' ? input.actionType.trim().toLowerCase() : '';
  const actionType = (rawAction.replace(/[^a-z0-9._:-]/g, '-') || 'work').slice(0, 48);

  const filesChanged = sanitizeFilesChanged(input.filesChanged);
  const filesText = filesChanged.join(' ');
  const status = normalizeStatus(input.status);
  const metadata =
    input.metadata && typeof input.metadata === 'object' && !Array.isArray(input.metadata)
      ? input.metadata
      : {};

  return {
    eventId,
    authorEmail,
    sessionId,
    actionType,
    title,
    summary,
    filesChanged,
    filesText,
    status,
    metadata,
  };
}

function mapSessionEventRow(row: SessionEventDbRow): SessionEventRecord {
  const createdAt =
    row.created_at instanceof Date
      ? row.created_at.toISOString()
      : String(row.created_at || new Date().toISOString());
  return {
    id: typeof row.id === 'number' ? row.id : Number.parseInt(String(row.id || '0'), 10) || 0,
    eventId: row.event_id,
    workflowId: row.workflow_id || null,
    authorEmail: row.author_email || 'unknown',
    sessionId: row.session_id || '',
    actionType: row.action_type || 'work',
    title: row.title || '',
    summary: row.summary || '',
    filesChanged: Array.isArray(row.files_changed) ? row.files_changed : [],
    status: normalizeStatus(row.status),
    metadata:
      row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? row.metadata
        : {},
    createdAt,
    ...(row.dbos_workflow_status !== undefined
      ? { dbosWorkflowStatus: row.dbos_workflow_status ?? null }
      : {}),
    ...(row.dbos_executor_id !== undefined
      ? { dbosExecutorId: row.dbos_executor_id ?? null }
      : {}),
  };
}

async function getSessionSchemaPool(): Promise<Pool | null> {
  const unpooled = await getSyncNeonUnpooledPool();
  if (unpooled) return unpooled;
  return getSyncNeonPool();
}

async function getSessionReadPool(): Promise<Pool | null> {
  if (hasSyncTestPoolOverrides()) {
    return getSessionSchemaPool();
  }
  return getSyncNeonReadPool();
}

export async function ensureSessionEventsSchema(poolArg?: Pool | null): Promise<{
  schemaReady: boolean;
  dbosWorkflowTableReady: boolean;
}> {
  const pool = poolArg || (await getSessionSchemaPool());
  if (!pool) {
    return { schemaReady: false, dbosWorkflowTableReady: false };
  }

  if (sessionSchemaReady && sessionViewJoinedDbos) {
    return {
      schemaReady: true,
      dbosWorkflowTableReady: true,
    };
  }

  if (!sessionSchemaReady) {
    await pool.query(`
      CREATE SCHEMA IF NOT EXISTS sync_console;
      CREATE TABLE IF NOT EXISTS sync_console.session_events (
        id BIGSERIAL PRIMARY KEY,
        event_id TEXT NOT NULL UNIQUE,
        workflow_id TEXT,
        author_email TEXT NOT NULL DEFAULT 'unknown',
        session_id TEXT NOT NULL DEFAULT '',
        action_type TEXT NOT NULL DEFAULT 'work',
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        files_changed TEXT[] NOT NULL DEFAULT '{}',
        files_text TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'in_progress', 'blocked', 'failed')),
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        search_tsv TSVECTOR GENERATED ALWAYS AS (
          to_tsvector(
            'english',
            left(
              coalesce(author_email, '') || ' ' ||
              coalesce(action_type, '') || ' ' ||
              coalesce(title, '') || ' ' ||
              coalesce(summary, '') || ' ' ||
              coalesce(files_text, ''),
              250000
            )
          )
        ) STORED
      );
      CREATE INDEX IF NOT EXISTS session_events_created_at_idx
        ON sync_console.session_events (created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS session_events_author_created_idx
        ON sync_console.session_events (author_email, created_at DESC);
      CREATE INDEX IF NOT EXISTS session_events_action_idx
        ON sync_console.session_events (action_type, created_at DESC);
      CREATE INDEX IF NOT EXISTS session_events_search_gin_idx
        ON sync_console.session_events USING GIN (search_tsv);
      CREATE TABLE IF NOT EXISTS sync_console.file_leases (
        file_path TEXT PRIMARY KEY,
        owner_email TEXT NOT NULL,
        session_id TEXT NOT NULL DEFAULT '',
        reason TEXT NOT NULL DEFAULT '',
        workflow_id TEXT,
        acquired_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL
      );
      ALTER TABLE sync_console.file_leases
        ADD COLUMN IF NOT EXISTS workflow_id TEXT;
      CREATE INDEX IF NOT EXISTS file_leases_expires_idx
        ON sync_console.file_leases (expires_at ASC);
      CREATE INDEX IF NOT EXISTS file_leases_owner_idx
        ON sync_console.file_leases (LOWER(owner_email), expires_at DESC);
    `);
    sessionSchemaReady = true;
  }

  let dbosWorkflowTableReady = false;
  try {
    const check = await pool.query<{ reg: string | null }>(
      `SELECT to_regclass('dbos.workflow_status')::text AS reg`
    );
    dbosWorkflowTableReady = Boolean(check.rows[0]?.reg);
  } catch {
    dbosWorkflowTableReady = false;
  }

  if (!sessionViewJoinedDbos || dbosWorkflowTableReady) {
    if (dbosWorkflowTableReady) {
      await pool.query(`
        CREATE OR REPLACE VIEW sync_console.session_events_view AS
        SELECT e.id,
               e.event_id,
               e.workflow_id,
               e.author_email,
               e.session_id,
               e.action_type,
               e.title,
               e.summary,
               e.files_changed,
               e.status,
               e.metadata,
               e.created_at,
               w.status AS dbos_workflow_status,
               w.executor_id AS dbos_executor_id,
               CASE
                 WHEN w.created_at IS NOT NULL THEN TO_TIMESTAMP(w.created_at / 1000.0)
                 ELSE NULL::timestamptz
               END AS dbos_started_at
        FROM sync_console.session_events e
        LEFT JOIN dbos.workflow_status w
          ON w.workflow_uuid = e.workflow_id;
      `);
      sessionViewJoinedDbos = true;
    } else {
      await pool.query(`
        CREATE OR REPLACE VIEW sync_console.session_events_view AS
        SELECT e.id,
               e.event_id,
               e.workflow_id,
               e.author_email,
               e.session_id,
               e.action_type,
               e.title,
               e.summary,
               e.files_changed,
               e.status,
               e.metadata,
               e.created_at,
               NULL::text AS dbos_workflow_status,
               NULL::text AS dbos_executor_id,
               NULL::timestamptz AS dbos_started_at
        FROM sync_console.session_events e;
      `);
    }
  }

  return {
    schemaReady: sessionSchemaReady,
    dbosWorkflowTableReady,
  };
}

async function validateNormalizedEventStep(
  normalized: NormalizedSessionEvent
): Promise<NormalizedSessionEvent> {
  return normalized;
}

interface QueuedSessionEventEntry {
  normalized: NormalizedSessionEvent;
  createdAt: string;
}

let outboxFlushPromise: Promise<{ flushed: number; remaining: number }> | null = null;

export function getSessionOutboxPath(): string {
  const rootDir = process.env.SYNC_CONSOLE_ROOT_DIR || process.cwd();
  return path.join(rootDir, '.local', 'session-events-outbox.jsonl');
}

export function readPendingSessionEventOutbox(): QueuedSessionEventEntry[] {
  const outboxPath = getSessionOutboxPath();
  if (!fs.existsSync(outboxPath)) return [];
  try {
    const raw = fs.readFileSync(outboxPath, 'utf8');
    const entries: QueuedSessionEventEntry[] = [];
    const seen = new Set<string>();
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as QueuedSessionEventEntry;
        const evId = parsed?.normalized?.eventId;
        if (!evId || seen.has(evId)) continue;
        seen.add(evId);
        entries.push({
          normalized: parsed.normalized,
          createdAt:
            typeof parsed.createdAt === 'string' && parsed.createdAt.trim()
              ? parsed.createdAt
              : new Date().toISOString(),
        });
      } catch {
        // Skip malformed partial line safely
      }
    }
    return entries;
  } catch {
    return [];
  }
}

export function countPendingSessionEventOutbox(): number {
  return readPendingSessionEventOutbox().length;
}

function writeSessionEventOutboxAtomic(entries: QueuedSessionEventEntry[]): void {
  const outboxPath = getSessionOutboxPath();
  if (entries.length === 0) {
    try {
      if (fs.existsSync(outboxPath)) fs.unlinkSync(outboxPath);
    } catch {
      // Ignore cleanup error
    }
    return;
  }
  fs.mkdirSync(path.dirname(outboxPath), { recursive: true, mode: 0o700 });
  const tmpPath = `${outboxPath}.${process.pid}.${Date.now()}.tmp`;
  const payload = `${entries.map((e) => JSON.stringify(e)).join('\n')}\n`;
  fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, outboxPath);
  try {
    fs.chmodSync(outboxPath, 0o600);
  } catch {
    // Best-effort permission tightening
  }
}

export function queueSessionEventInOutbox(
  normalized: NormalizedSessionEvent,
  createdAtIso: string = new Date().toISOString()
): SessionEventRecord {
  const existing = readPendingSessionEventOutbox();
  const next = existing.filter((e) => e.normalized.eventId !== normalized.eventId);
  next.push({
    normalized: {
      ...normalized,
      metadata: {
        ...(normalized.metadata || {}),
        capturedOfflineAt: createdAtIso,
      },
    },
    createdAt: createdAtIso,
  });
  writeSessionEventOutboxAtomic(next);
  return {
    id: 0,
    eventId: normalized.eventId,
    workflowId: null,
    authorEmail: normalized.authorEmail,
    sessionId: normalized.sessionId,
    actionType: normalized.actionType,
    title: normalized.title,
    summary: normalized.summary,
    filesChanged: normalized.filesChanged,
    status: normalized.status,
    metadata: {
      ...(normalized.metadata || {}),
      capturedOfflineAt: createdAtIso,
      queuedOffline: true,
    },
    createdAt: createdAtIso,
    dbosWorkflowStatus: null,
    dbosExecutorId: null,
  };
}

export async function flushSessionEventOutbox(): Promise<{
  flushed: number;
  remaining: number;
}> {
  if (outboxFlushPromise) return outboxFlushPromise;
  outboxFlushPromise = (async () => {
    const pending = readPendingSessionEventOutbox();
    if (pending.length === 0) {
      return { flushed: 0, remaining: 0 };
    }
    const pool = await getSessionSchemaPool().catch(() => null);
    if (!pool) {
      return { flushed: 0, remaining: pending.length };
    }
    let flushed = 0;
    const stillPending: QueuedSessionEventEntry[] = [];
    for (let i = 0; i < pending.length; i++) {
      const entry = pending[i];
      try {
        await persistSessionEventStep(entry.normalized, null);
        flushed += 1;
      } catch {
        stillPending.push(...pending.slice(i));
        break;
      }
    }
    writeSessionEventOutboxAtomic(stillPending);
    return { flushed, remaining: stillPending.length };
  })().finally(() => {
    outboxFlushPromise = null;
  });
  return outboxFlushPromise;
}

async function persistSessionEventStep(
  normalized: NormalizedSessionEvent,
  workflowId: string | null
): Promise<SessionEventRecord> {
  const pool = await getSessionSchemaPool();
  if (!pool) {
    throw new Error('Neon database connection is unavailable for session events.');
  }
  await ensureSessionEventsSchema(pool);
  const metadataJson = JSON.stringify(normalized.metadata || {});
  try {
    const res = await pool.query<SessionEventDbRow>(
      `INSERT INTO sync_console.session_events (
         event_id,
         workflow_id,
         author_email,
         session_id,
         action_type,
         title,
         summary,
         files_changed,
         files_text,
         status,
         metadata
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9, $10, $11::jsonb)
       ON CONFLICT (event_id) DO UPDATE
       SET workflow_id = COALESCE(EXCLUDED.workflow_id, sync_console.session_events.workflow_id),
           author_email = EXCLUDED.author_email,
           session_id = EXCLUDED.session_id,
           action_type = EXCLUDED.action_type,
           title = EXCLUDED.title,
           summary = EXCLUDED.summary,
           files_changed = EXCLUDED.files_changed,
           files_text = EXCLUDED.files_text,
           status = EXCLUDED.status,
           metadata = COALESCE(sync_console.session_events.metadata, '{}'::jsonb) || EXCLUDED.metadata
       RETURNING id,
                 event_id,
                 workflow_id,
                 author_email,
                 session_id,
                 action_type,
                 title,
                 summary,
                 files_changed,
                 status,
                 metadata,
                 created_at`,
      [
        normalized.eventId,
        workflowId,
        normalized.authorEmail,
        normalized.sessionId,
        normalized.actionType,
        normalized.title,
        normalized.summary,
        normalized.filesChanged,
        normalized.filesText,
        normalized.status,
        metadataJson,
      ]
    );

    const row = res.rows[0];
    if (!row) {
      throw new Error('Failed to persist session event row.');
    }
    return mapSessionEventRow(row);
  } catch (err) {
    reportNeonQueryError(err);
    throw err;
  }
}

const recordSessionEventWorkflow = DBOS.registerWorkflow(
  async (normalized: NormalizedSessionEvent): Promise<SessionEventRecord> => {
    const workflowId = DBOS.workflowID ?? null;
    const prepared = await DBOS.runStep(
      () => validateNormalizedEventStep(normalized),
      { name: 'validateSessionEvent' }
    );
    const saved = await DBOS.runStep(
      () => persistSessionEventStep(prepared, workflowId),
      { name: 'persistSessionEvent' }
    );
    return {
      ...saved,
      workflowId: saved.workflowId || workflowId,
      dbosWorkflowStatus: saved.dbosWorkflowStatus ?? (workflowId ? 'SUCCESS' : null),
    };
  },
  { name: 'recordSessionEventWorkflow' }
);

export async function initDbosSessionRuntime(): Promise<SessionEventsRuntimeStatus> {
  if (dbosInitPromise) return dbosInitPromise;
  dbosInitPromise = (async () => {
    const unpooledUrl = await getSyncNeonUnpooledConnectionString();
    const diag = await getNeonConnectionDiagnostics();
    let schemaReady = false;
    let dbosWorkflowTableReady = false;

    if (!unpooledUrl) {
      lastDbosInitError = 'Active database not configured — workflow runtime is on standby.';
      return {
        dbosInitialized: DBOS.isInitialized(),
        dbosSdkVersion: getDbosSdkVersion(),
        unpooledConfigured: false,
        connectionSource: diag.source,
        dbHost: diag.host,
        dbName: diag.database,
        schemaReady,
        dbosWorkflowTableReady,
        lastError: lastDbosInitError,
      };
    }

    try {
      if (!DBOS.isInitialized()) {
        DBOS.setConfig({
          name: 'sync-console',
          applicationVersion: '1.0.0',
          systemDatabaseUrl: unpooledUrl,
          systemDatabaseSchemaName: 'dbos',
          systemDatabasePoolSize: 5,
          systemDatabaseIdleTransactionTimeoutMs: 30_000,
          runMigrations: true,
          useListenNotify: false,
        });
        await DBOS.launch();
      }
      if (DBOS.isInitialized()) {
        dbosRuntimeStarted = true;
        await DBOS.deactivateEventReceivers().catch(() => {});
        await DBOSExecutor.globalInstance?.stopBackgroundJobs().catch(() => {});
      }
      const schemaState = await ensureSessionEventsSchema();
      schemaReady = schemaState.schemaReady;
      dbosWorkflowTableReady = schemaState.dbosWorkflowTableReady;
      lastDbosInitError = null;
      if (schemaReady) {
        await flushSessionEventOutbox().catch(() => {});
      }
    } catch (err) {
      reportNeonQueryError(err);
      lastDbosInitError = err instanceof Error ? err.message : String(err);
      console.warn('DBOS session runtime initialization warning:', lastDbosInitError);
      try {
        const fallbackSchema = await ensureSessionEventsSchema();
        schemaReady = fallbackSchema.schemaReady;
        dbosWorkflowTableReady = fallbackSchema.dbosWorkflowTableReady;
      } catch {
        // Ignore secondary schema error if DB is unreachable
      }
    }

    return {
      dbosInitialized: DBOS.isInitialized(),
      dbosSdkVersion: getDbosSdkVersion(),
      unpooledConfigured: diag.unpooledConfigured,
      connectionSource: diag.source,
      dbHost: diag.host,
      dbName: diag.database,
      schemaReady,
      dbosWorkflowTableReady,
      lastError: lastDbosInitError,
    };
  })();

  const result = await dbosInitPromise;
  if (!result.dbosInitialized) {
    dbosInitPromise = null;
  }
  return result;
}

export async function shutdownDbosSessionRuntime(): Promise<void> {
  dbosRuntimeStarted = false;
  dbosInitPromise = null;
  if (DBOS.isInitialized()) {
    try {
      await DBOS.shutdown({ workflowCompletionTimeoutMS: 2000 });
    } catch (err) {
      console.warn(
        'DBOS shutdown warning:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }
}

export async function getSessionEventsRuntimeStatus(): Promise<SessionEventsRuntimeStatus> {
  const diag = await getNeonConnectionDiagnostics();
  let schemaReady = sessionSchemaReady;
  let dbosWorkflowTableReady = sessionViewJoinedDbos;

  if (!schemaReady || !dbosWorkflowTableReady) {
    const schema = await ensureSessionEventsSchema().catch(() => ({
      schemaReady: false,
      dbosWorkflowTableReady: false,
    }));
    schemaReady = schema.schemaReady;
    dbosWorkflowTableReady = schema.dbosWorkflowTableReady;
  }

  if (
    diag.unpooledConfigured &&
    (schemaReady || DBOS.isInitialized()) &&
    lastDbosInitError &&
    /not configured/i.test(lastDbosInitError)
  ) {
    lastDbosInitError = null;
  }

  return {
    dbosInitialized: DBOS.isInitialized(),
    dbosSdkVersion: getDbosSdkVersion(),
    unpooledConfigured: diag.unpooledConfigured,
    connectionSource: diag.source,
    dbHost: diag.host,
    dbName: diag.database,
    schemaReady,
    dbosWorkflowTableReady,
    lastError: lastDbosInitError,
    pendingOutboxCount: countPendingSessionEventOutbox(),
  };
}

export async function recordSessionEvent(input: SessionEventInput): Promise<{
  event: SessionEventRecord;
  workflowId: string | null;
  durableViaDbos: boolean;
  queuedOffline?: boolean;
}> {
  const normalized = normalizeSessionEventInput(input);

  if (DBOS.isInitialized()) {
    try {
      const workflowID = `sess-${normalized.eventId}-${crypto.randomBytes(4).toString('hex')}`;
      const handle = await DBOS.startWorkflow(recordSessionEventWorkflow, {
        workflowID,
      })(normalized);
      const saved = await handle.getResult();
      await flushSessionEventOutbox().catch(() => {});
      return {
        event: saved,
        workflowId: handle.workflowID || saved.workflowId || workflowID,
        durableViaDbos: true,
        queuedOffline: false,
      };
    } catch {
      const queued = queueSessionEventInOutbox(normalized);
      return {
        event: queued,
        workflowId: null,
        durableViaDbos: false,
        queuedOffline: true,
      };
    }
  }

  try {
    const saved = await persistSessionEventStep(normalized, null);
    await flushSessionEventOutbox().catch(() => {});
    return {
      event: saved,
      workflowId: saved.workflowId,
      durableViaDbos: false,
      queuedOffline: false,
    };
  } catch {
    const queued = queueSessionEventInOutbox(normalized);
    return {
      event: queued,
      workflowId: null,
      durableViaDbos: false,
      queuedOffline: true,
    };
  }
}

export interface SyncMutationWorkflowInput {
  actionType: 'sync-pull' | 'sync-push' | 'sync-pr' | 'sync-delete' | 'merge';
  authorEmail?: string;
  title: string;
  summary: string;
  headSha?: string | null;
  treeCount?: number;
  commitSha?: string | null;
  branchName?: string | null;
  prNumber?: number | null;
  filesChanged?: string[];
  deletedPaths?: string[];
  restoredPaths?: string[];
  metadata?: Record<string, unknown>;
}

async function calibrateWorkspaceHeadStep(params: {
  headSha?: string | null;
  treeCount?: number;
}): Promise<void> {
  if (params.headSha && /^[a-f0-9]{40}$/i.test(params.headSha)) {
    await upsertWorkspaceHeadInDb({
      headSha: params.headSha,
      treeCount: params.treeCount,
    });
  }
}

const recordSyncMutationWorkflow = DBOS.registerWorkflow(
  async (params: {
    normalized: NormalizedSessionEvent;
    headSha?: string | null;
    treeCount?: number;
  }): Promise<SessionEventRecord> => {
    const workflowId = DBOS.workflowID ?? null;
    await DBOS.runStep(
      () =>
        calibrateWorkspaceHeadStep({
          headSha: params.headSha,
          treeCount: params.treeCount,
        }),
      { name: 'calibrateWorkspaceHead' }
    );
    const saved = await DBOS.runStep(
      () => persistSessionEventStep(params.normalized, workflowId),
      { name: 'persistSyncMutationEvent' }
    );
    return {
      ...saved,
      workflowId: saved.workflowId || workflowId,
      dbosWorkflowStatus: saved.dbosWorkflowStatus ?? (workflowId ? 'SUCCESS' : null),
    };
  },
  { name: 'recordSyncMutationWorkflow' }
);

export async function recordSyncMutationWorkflowExecution(
  input: SyncMutationWorkflowInput
): Promise<{
  event: SessionEventRecord | null;
  workflowId: string | null;
  durableViaDbos: boolean;
}> {
  const deletedPaths = sanitizeFilesChanged(input.deletedPaths || []);
  const restoredPaths = sanitizeFilesChanged(input.restoredPaths || []);
  const combinedFiles = Array.from(
    new Set([...(input.filesChanged || []), ...deletedPaths, ...restoredPaths])
  );
  const normalized = normalizeSessionEventInput({
    actionType: input.actionType,
    authorEmail: input.authorEmail,
    title: input.title,
    summary: input.summary,
    filesChanged: combinedFiles,
    status: 'completed',
    metadata: {
      ...(input.metadata || {}),
      ...(input.headSha ? { headSha: input.headSha } : {}),
      ...(input.commitSha ? { commitSha: input.commitSha } : {}),
      ...(input.branchName ? { branchName: input.branchName } : {}),
      ...(typeof input.prNumber === 'number' ? { prNumber: input.prNumber } : {}),
      ...(deletedPaths.length > 0 ? { deletedPaths } : {}),
      ...(restoredPaths.length > 0 ? { restoredPaths } : {}),
    },
  });

  if (DBOS.isInitialized()) {
    const workflowID = `sync-${input.actionType}-${crypto.randomBytes(6).toString('hex')}`;
    const handle = await DBOS.startWorkflow(recordSyncMutationWorkflow, {
      workflowID,
    })({
      normalized,
      headSha: input.headSha,
      treeCount: input.treeCount,
    });
    const saved = await handle.getResult();
    return {
      event: saved,
      workflowId: handle.workflowID || saved.workflowId || workflowID,
      durableViaDbos: true,
    };
  }

  await calibrateWorkspaceHeadStep({
    headSha: input.headSha,
    treeCount: input.treeCount,
  });
  const pool = await getSessionSchemaPool();
  if (!pool) {
    return { event: null, workflowId: null, durableViaDbos: false };
  }
  const saved = await persistSessionEventStep(normalized, null);
  return {
    event: saved,
    workflowId: saved.workflowId,
    durableViaDbos: false,
  };
}

export interface CiCheckRunAuditInput {
  headSha: string;
  authorEmail?: string;
  checkRuns: Array<{
    id: number;
    name: string;
    status: string;
    conclusion: string | null;
    htmlUrl: string;
    completedAt: string | null;
  }>;
}

const recordCiCheckRunsWorkflow = DBOS.registerWorkflow(
  async (events: NormalizedSessionEvent[]): Promise<number> => {
    const workflowId = DBOS.workflowID ?? null;
    let savedCount = 0;
    for (const ev of events) {
      await DBOS.runStep(() => persistSessionEventStep(ev, workflowId), {
        name: `persistCiCheckRun:${ev.eventId}`,
      });
      savedCount += 1;
    }
    return savedCount;
  },
  { name: 'recordCiCheckRunsWorkflow' }
);

export async function recordCiCheckRunsWorkflowExecution(
  input: CiCheckRunAuditInput
): Promise<{ recordedCount: number; workflowId: string | null }> {
  const headSha = typeof input.headSha === 'string' ? input.headSha.trim() : '';
  if (!/^[a-f0-9]{40}$/i.test(headSha)) {
    return { recordedCount: 0, workflowId: null };
  }

  const eventsToRecord: NormalizedSessionEvent[] = [];
  const pendingKeys: string[] = [];
  for (const run of input.checkRuns || []) {
    if (run.status !== 'completed') continue;
    const dedupeKey = `${headSha}:${run.id}:${run.status}:${run.conclusion || 'none'}`;
    if (recordedCiRunKeys.has(dedupeKey)) continue;
    const slug =
      run.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || String(run.id);
    const conclusion = run.conclusion || 'neutral';
    const isFailure =
      conclusion === 'failure' || conclusion === 'cancelled' || conclusion === 'timed_out';
    eventsToRecord.push(
      normalizeSessionEventInput({
        eventId: `ci-${headSha.slice(0, 8)}-${slug}`,
        authorEmail: input.authorEmail || resolveDefaultAuthorEmail(),
        actionType: 'ci-check',
        title: `CI ${run.name}: ${conclusion} (${headSha.slice(0, 8)})`,
        summary: `GitHub Actions check run "${run.name}" finished with conclusion "${conclusion}" on main commit ${headSha.slice(0, 8)}.`,
        status: isFailure ? 'failed' : 'completed',
        metadata: {
          headSha,
          checkRunId: run.id,
          conclusion,
          htmlUrl: run.htmlUrl,
          completedAt: run.completedAt,
        },
      })
    );
    pendingKeys.push(dedupeKey);
  }

  if (eventsToRecord.length === 0) {
    return { recordedCount: 0, workflowId: null };
  }

  if (recordedCiRunKeys.size > 500) {
    recordedCiRunKeys.clear();
  }
  for (const key of pendingKeys) {
    recordedCiRunKeys.add(key);
  }

  if (DBOS.isInitialized()) {
    const workflowID = `ci-${headSha.slice(0, 8)}-${crypto.randomBytes(4).toString('hex')}`;
    const handle = await DBOS.startWorkflow(recordCiCheckRunsWorkflow, {
      workflowID,
    })(eventsToRecord);
    const count = await handle.getResult();
    return { recordedCount: count, workflowId: handle.workflowID || workflowID };
  }

  const pool = await getSessionSchemaPool();
  if (!pool) return { recordedCount: 0, workflowId: null };
  for (const ev of eventsToRecord) {
    await persistSessionEventStep(ev, null);
  }
  return { recordedCount: eventsToRecord.length, workflowId: null };
}

export interface ToolUpgradeWatchInput {
  triggerSource?: string;
  snapshots: ToolUpgradeRecord[];
  proposalsToCreate: Array<{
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
  }>;
}

async function saveToolSnapshotsStep(snapshots: ToolUpgradeRecord[]): Promise<void> {
  for (const snapshot of snapshots) {
    await upsertToolUpgradeSnapshotInDb(snapshot);
  }
}

async function createToolProposalsStep(
  proposals: ToolUpgradeWatchInput['proposalsToCreate']
): Promise<ToolUpgradeProposalRecord[]> {
  const inserted: ToolUpgradeProposalRecord[] = [];
  for (const proposal of proposals) {
    const res = await createToolUpgradeProposalInDb(proposal);
    if (res.inserted && res.proposal) {
      inserted.push(res.proposal);
    }
  }
  return inserted;
}

const runToolUpgradeWatchWorkflow = DBOS.registerWorkflow(
  async (
    input: ToolUpgradeWatchInput
  ): Promise<{ createdProposals: ToolUpgradeProposalRecord[]; workflowId: string | null }> => {
    const workflowId = DBOS.workflowID ?? null;
    await DBOS.runStep(() => saveToolSnapshotsStep(input.snapshots), {
      name: 'saveToolUpgradeSnapshots',
    });
    const createdProposals = await DBOS.runStep(
      () => createToolProposalsStep(input.proposalsToCreate),
      { name: 'createToolUpgradeProposals' }
    );
    if (createdProposals.length > 0) {
      const names = createdProposals
        .map((p) => `${p.displayName} (${p.toVersion})`)
        .join(', ');
      const ev = normalizeSessionEventInput({
        actionType: 'tool-upgrade',
        title: `Proposed ${createdProposals.length} tool upgrade(s)`,
        summary: `Scan (${input.triggerSource || 'manual'}) detected upstream release/news updates and opened upgrade proposals for: ${names}.`,
        status: 'completed',
        metadata: {
          triggerSource: input.triggerSource || 'manual',
          proposalIds: createdProposals.map((p) => p.proposalId),
        },
      });
      await DBOS.runStep(() => persistSessionEventStep(ev, workflowId), {
        name: 'persistToolUpgradeEvent',
      });
    }
    return { createdProposals, workflowId };
  },
  { name: 'runToolUpgradeWatchWorkflow' }
);

export async function runToolUpgradeWatchWorkflowExecution(
  input: ToolUpgradeWatchInput
): Promise<{
  createdProposals: ToolUpgradeProposalRecord[];
  workflowId: string | null;
  durableViaDbos: boolean;
}> {
  if (DBOS.isInitialized()) {
    const workflowID = `toolwatch-${crypto.randomBytes(6).toString('hex')}`;
    const handle = await DBOS.startWorkflow(runToolUpgradeWatchWorkflow, {
      workflowID,
    })(input);
    const result = await handle.getResult();
    return {
      createdProposals: result.createdProposals,
      workflowId: handle.workflowID || result.workflowId || workflowID,
      durableViaDbos: true,
    };
  }

  await saveToolSnapshotsStep(input.snapshots);
  const createdProposals = await createToolProposalsStep(input.proposalsToCreate);
  if (createdProposals.length > 0) {
    const pool = await getSessionSchemaPool();
    if (pool) {
      const names = createdProposals
        .map((p) => `${p.displayName} (${p.toVersion})`)
        .join(', ');
      const ev = normalizeSessionEventInput({
        actionType: 'tool-upgrade',
        title: `Proposed ${createdProposals.length} tool upgrade(s)`,
        summary: `Scan (${input.triggerSource || 'manual'}) detected upstream release/news updates and opened upgrade proposals for: ${names}.`,
        status: 'completed',
        metadata: {
          triggerSource: input.triggerSource || 'manual',
          proposalIds: createdProposals.map((p) => p.proposalId),
        },
      });
      await persistSessionEventStep(ev, null);
    }
  }
  return {
    createdProposals,
    workflowId: null,
    durableViaDbos: false,
  };
}

interface FileLeaseDbRow {
  file_path: string;
  owner_email: string;
  session_id: string | null;
  reason: string | null;
  workflow_id: string | null;
  acquired_at: string | Date;
  expires_at: string | Date;
}

function mapFileLeaseRow(row: FileLeaseDbRow): FileLeaseRecord {
  const acquiredAt =
    row.acquired_at instanceof Date
      ? row.acquired_at.toISOString()
      : String(row.acquired_at || new Date().toISOString());
  const expiresAt =
    row.expires_at instanceof Date
      ? row.expires_at.toISOString()
      : String(row.expires_at || new Date().toISOString());
  return {
    filePath: row.file_path,
    ownerEmail: row.owner_email || 'unknown',
    sessionId: row.session_id || '',
    reason: row.reason || '',
    workflowId: row.workflow_id || null,
    acquiredAt,
    expiresAt,
  };
}

export function sanitizeLeaseFilePaths(rawFiles: unknown): string[] {
  if (!Array.isArray(rawFiles)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawFiles) {
    if (typeof item !== 'string') continue;
    const normalized = item
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\.\//, '')
      .replace(/^\/+/, '')
      .slice(0, 260);
    if (!normalized || normalized.includes('\0')) continue;
    const parts = normalized.split('/');
    if (parts.some((p) => !p || p === '.' || p === '..')) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
    if (out.length >= 100) break;
  }
  return out;
}

function clampLeaseTtlMinutes(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 120;
  return Math.max(5, Math.min(24 * 60, Math.round(num)));
}

async function claimFileLeasesStep(params: {
  files: string[];
  ownerEmail: string;
  sessionId: string;
  reason: string;
  expiresAtIso: string;
  force: boolean;
  workflowId: string | null;
}): Promise<FileLeaseRecord[]> {
  const pool = await getSessionSchemaPool();
  if (!pool) {
    throw new Error('Neon database pool is not configured for file leases.');
  }
  await ensureSessionEventsSchema(pool);

  const poolWithConnect = pool as unknown as {
    connect?: () => Promise<PoolClient>;
    query: (text: string, values?: unknown[]) => Promise<QueryResult<Record<string, unknown>>>;
  };

  const runClaim = async (runner: {
    query: (text: string, values?: unknown[]) => Promise<QueryResult<Record<string, unknown>>>;
  }): Promise<FileLeaseRecord[]> => {
    await runner.query(`DELETE FROM sync_console.file_leases WHERE expires_at <= NOW()`);

    const existingRes = await runner.query(
      `SELECT file_path, owner_email, session_id, reason, workflow_id, acquired_at, expires_at
       FROM sync_console.file_leases
       WHERE file_path = ANY($1::text[])
         AND expires_at > NOW()`,
      [params.files]
    );
    const existingRows = (existingRes.rows || []) as unknown as FileLeaseDbRow[];
    const conflicts = existingRows
      .filter((r) => r.owner_email.trim().toLowerCase() !== params.ownerEmail)
      .map(mapFileLeaseRow);

    if (conflicts.length > 0 && !params.force) {
      throw new FileLeaseConflictError(conflicts);
    }

    const upsertRes = await runner.query(
      `INSERT INTO sync_console.file_leases (
         file_path,
         owner_email,
         session_id,
         reason,
         workflow_id,
         acquired_at,
         expires_at
       )
       SELECT f,
              $2,
              $3,
              $4,
              $5,
              NOW(),
              $6::timestamptz
       FROM UNNEST($1::text[]) AS t(f)
       ON CONFLICT (file_path) DO UPDATE SET
         owner_email = EXCLUDED.owner_email,
         session_id = EXCLUDED.session_id,
         reason = EXCLUDED.reason,
         workflow_id = EXCLUDED.workflow_id,
         acquired_at = NOW(),
         expires_at = EXCLUDED.expires_at
       RETURNING file_path, owner_email, session_id, reason, workflow_id, acquired_at, expires_at`,
      [
        params.files,
        params.ownerEmail,
        params.sessionId,
        params.reason,
        params.workflowId,
        params.expiresAtIso,
      ]
    );
    return ((upsertRes.rows || []) as unknown as FileLeaseDbRow[]).map(mapFileLeaseRow);
  };

  if (typeof poolWithConnect.connect === 'function') {
    const client = await poolWithConnect.connect();
    try {
      await client.query('BEGIN');
      const claimed = await runClaim(client);
      await client.query('COMMIT');
      return claimed;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failure
      }
      throw err;
    } finally {
      client.release();
    }
  }

  return runClaim(poolWithConnect);
}

async function releaseFileLeasesStep(params: {
  files: string[];
  ownerEmail: string;
  force: boolean;
}): Promise<{ releasedPaths: string[]; remainingConflicts: FileLeaseRecord[] }> {
  const pool = await getSessionSchemaPool();
  if (!pool) {
    throw new Error('Neon database pool is not configured for file leases.');
  }
  await ensureSessionEventsSchema(pool);

  await pool.query(`DELETE FROM sync_console.file_leases WHERE expires_at <= NOW()`);

  const delRes = params.force
    ? await pool.query<{ file_path: string }>(
        `DELETE FROM sync_console.file_leases
         WHERE file_path = ANY($1::text[])
         RETURNING file_path`,
        [params.files]
      )
    : await pool.query<{ file_path: string }>(
        `DELETE FROM sync_console.file_leases
         WHERE file_path = ANY($1::text[])
           AND LOWER(owner_email) = LOWER($2)
         RETURNING file_path`,
        [params.files, params.ownerEmail]
      );

  const releasedPaths = (delRes.rows || []).map((r) => r.file_path);
  const remainRes = await pool.query<FileLeaseDbRow>(
    `SELECT file_path, owner_email, session_id, reason, workflow_id, acquired_at, expires_at
     FROM sync_console.file_leases
     WHERE file_path = ANY($1::text[])
       AND expires_at > NOW()`,
    [params.files]
  );

  return {
    releasedPaths,
    remainingConflicts: (remainRes.rows || []).map(mapFileLeaseRow),
  };
}

const acquireFileLeaseWorkflow = DBOS.registerWorkflow(
  async (params: {
    files: string[];
    ownerEmail: string;
    sessionId: string;
    reason: string;
    expiresAtIso: string;
    force: boolean;
  }): Promise<FileLeaseRecord[]> => {
    const workflowId = DBOS.workflowID ?? null;
    const claimed = await DBOS.runStep(
      () => claimFileLeasesStep({ ...params, workflowId }),
      { name: 'claimFileLeasesStep' }
    );
    const ev = normalizeSessionEventInput({
      authorEmail: params.ownerEmail,
      sessionId: params.sessionId,
      actionType: 'lease-claim',
      title: `Claimed ${claimed.length} file edit ${claimed.length === 1 ? 'lease' : 'leases'}`,
      summary: params.reason
        ? `Reserved ${claimed.map((c) => c.filePath).join(', ')} (${params.reason}).`
        : `Reserved ${claimed.map((c) => c.filePath).join(', ')} until ${params.expiresAtIso}.`,
      filesChanged: claimed.map((c) => c.filePath),
      status: 'in_progress',
      metadata: {
        expiresAt: params.expiresAtIso,
        force: params.force,
        reason: params.reason,
      },
    });
    await DBOS.runStep(() => persistSessionEventStep(ev, workflowId), {
      name: 'persistLeaseClaimEvent',
    });
    return claimed;
  },
  { name: 'acquireFileLeaseWorkflow' }
);

const releaseFileLeaseWorkflow = DBOS.registerWorkflow(
  async (params: {
    files: string[];
    ownerEmail: string;
    sessionId: string;
    force: boolean;
  }): Promise<{ releasedPaths: string[]; remainingConflicts: FileLeaseRecord[] }> => {
    const workflowId = DBOS.workflowID ?? null;
    const outcome = await DBOS.runStep(() => releaseFileLeasesStep(params), {
      name: 'releaseFileLeasesStep',
    });
    if (outcome.releasedPaths.length > 0) {
      const ev = normalizeSessionEventInput({
        authorEmail: params.ownerEmail,
        sessionId: params.sessionId,
        actionType: 'lease-release',
        title: `Released ${outcome.releasedPaths.length} file edit ${outcome.releasedPaths.length === 1 ? 'lease' : 'leases'}`,
        summary: `Released concurrent edit locks on ${outcome.releasedPaths.join(', ')}.`,
        filesChanged: outcome.releasedPaths,
        status: 'completed',
        metadata: {
          force: params.force,
        },
      });
      await DBOS.runStep(() => persistSessionEventStep(ev, workflowId), {
        name: 'persistLeaseReleaseEvent',
      });
    }
    return outcome;
  },
  { name: 'releaseFileLeaseWorkflow' }
);

export async function listActiveFileLeases(
  filters?: { ownerEmail?: string; filePath?: string },
  poolArg?: Pool | null
): Promise<FileLeaseRecord[]> {
  const pool = poolArg || (await getSessionReadPool());
  if (!pool) return [];
  try {
    await ensureSessionEventsSchema(pool);
    await pool.query(`DELETE FROM sync_console.file_leases WHERE expires_at <= NOW()`);

    const whereClauses = ['expires_at > NOW()'];
    const params: unknown[] = [];

    if (typeof filters?.ownerEmail === 'string' && filters.ownerEmail.trim()) {
      params.push(filters.ownerEmail.trim().toLowerCase());
      whereClauses.push(`LOWER(owner_email) = $${params.length}`);
    }
    if (typeof filters?.filePath === 'string' && filters.filePath.trim()) {
      params.push(filters.filePath.trim().replace(/\\/g, '/').replace(/^\/+/, ''));
      whereClauses.push(`file_path = $${params.length}`);
    }

    const res = await pool.query<FileLeaseDbRow>(
      `SELECT file_path, owner_email, session_id, reason, workflow_id, acquired_at, expires_at
       FROM sync_console.file_leases
       WHERE ${whereClauses.join(' AND ')}
       ORDER BY acquired_at DESC, file_path ASC`,
      params
    );

    return (res.rows || []).map(mapFileLeaseRow);
  } catch (err) {
    reportNeonQueryError(err);
    throw err;
  }
}

export async function acquireFileLease(input: AcquireFileLeaseInput): Promise<{
  leases: FileLeaseRecord[];
  workflowId: string | null;
  durableViaDbos: boolean;
}> {
  const files = sanitizeLeaseFilePaths(input.files);
  if (files.length === 0) {
    throw new Error('At least one valid repository-relative file path is required.');
  }
  const ownerEmail = (
    typeof input.ownerEmail === 'string' && input.ownerEmail.trim()
      ? input.ownerEmail.trim().toLowerCase()
      : resolveDefaultAuthorEmail().toLowerCase()
  ).slice(0, 200);
  const sessionId = (
    typeof input.sessionId === 'string' && input.sessionId.trim()
      ? input.sessionId.trim()
      : process.env.HOSTNAME || 'sync-console'
  ).slice(0, 128);
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  const ttlMinutes = clampLeaseTtlMinutes(input.ttlMinutes);
  const expiresAtIso = new Date(Date.now() + ttlMinutes * 60 * 1000).toISOString();
  const force = Boolean(input.force);

  if (DBOS.isInitialized()) {
    const workflowID = `lease-claim-${crypto.randomBytes(6).toString('hex')}`;
    const handle = await DBOS.startWorkflow(acquireFileLeaseWorkflow, {
      workflowID,
    })({
      files,
      ownerEmail,
      sessionId,
      reason,
      expiresAtIso,
      force,
    });
    const leases = await handle.getResult();
    return {
      leases,
      workflowId: handle.workflowID || workflowID,
      durableViaDbos: true,
    };
  }

  const leases = await claimFileLeasesStep({
    files,
    ownerEmail,
    sessionId,
    reason,
    expiresAtIso,
    force,
    workflowId: null,
  });
  const ev = normalizeSessionEventInput({
    authorEmail: ownerEmail,
    sessionId,
    actionType: 'lease-claim',
    title: `Claimed ${leases.length} file edit ${leases.length === 1 ? 'lease' : 'leases'}`,
    summary: reason
      ? `Reserved ${leases.map((c) => c.filePath).join(', ')} (${reason}).`
      : `Reserved ${leases.map((c) => c.filePath).join(', ')} until ${expiresAtIso}.`,
    filesChanged: leases.map((c) => c.filePath),
    status: 'in_progress',
    metadata: {
      expiresAt: expiresAtIso,
      force,
      reason,
    },
  });
  await persistSessionEventStep(ev, null);
  return {
    leases,
    workflowId: null,
    durableViaDbos: false,
  };
}

export async function releaseFileLease(input: ReleaseFileLeaseInput): Promise<{
  releasedPaths: string[];
  remainingConflicts: FileLeaseRecord[];
  workflowId: string | null;
  durableViaDbos: boolean;
}> {
  const files = sanitizeLeaseFilePaths(input.files);
  if (files.length === 0) {
    throw new Error('At least one valid repository-relative file path is required to release.');
  }
  const ownerEmail = (
    typeof input.ownerEmail === 'string' && input.ownerEmail.trim()
      ? input.ownerEmail.trim().toLowerCase()
      : resolveDefaultAuthorEmail().toLowerCase()
  ).slice(0, 200);
  const sessionId = (
    typeof input.sessionId === 'string' && input.sessionId.trim()
      ? input.sessionId.trim()
      : process.env.HOSTNAME || 'sync-console'
  ).slice(0, 128);
  const force = Boolean(input.force);

  if (DBOS.isInitialized()) {
    const workflowID = `lease-rel-${crypto.randomBytes(6).toString('hex')}`;
    const handle = await DBOS.startWorkflow(releaseFileLeaseWorkflow, {
      workflowID,
    })({
      files,
      ownerEmail,
      sessionId,
      force,
    });
    const outcome = await handle.getResult();
    return {
      ...outcome,
      workflowId: handle.workflowID || workflowID,
      durableViaDbos: true,
    };
  }

  const outcome = await releaseFileLeasesStep({ files, ownerEmail, force });
  if (outcome.releasedPaths.length > 0) {
    const ev = normalizeSessionEventInput({
      authorEmail: ownerEmail,
      sessionId,
      actionType: 'lease-release',
      title: `Released ${outcome.releasedPaths.length} file edit ${outcome.releasedPaths.length === 1 ? 'lease' : 'leases'}`,
      summary: `Released concurrent edit locks on ${outcome.releasedPaths.join(', ')}.`,
      filesChanged: outcome.releasedPaths,
      status: 'completed',
      metadata: { force },
    });
    await persistSessionEventStep(ev, null);
  }
  return {
    ...outcome,
    workflowId: null,
    durableViaDbos: false,
  };
}

function resolveSessionEventOrderBy(sort?: string): string {
  switch (sort) {
    case 'oldest':
      return 'ORDER BY e.created_at ASC, e.id ASC';
    case 'author':
      return 'ORDER BY LOWER(e.author_email) ASC, e.created_at DESC, e.id DESC';
    case 'action':
      return 'ORDER BY LOWER(e.action_type) ASC, e.created_at DESC, e.id DESC';
    case 'status':
      return "ORDER BY CASE e.status WHEN 'failed' THEN 0 WHEN 'blocked' THEN 1 WHEN 'in_progress' THEN 2 ELSE 3 END, e.created_at DESC, e.id DESC";
    case 'newest':
    default:
      return 'ORDER BY e.created_at DESC, e.id DESC';
  }
}

export async function listSessionEvents(filters?: {
  authorEmail?: string;
  actionType?: string;
  status?: SessionEventStatus | SessionEventStatus[] | string;
  q?: string;
  since?: string | null;
  sort?: SessionEventSort | string;
  limit?: number;
}): Promise<SessionEventRecord[]> {
  const pool = await getSessionReadPool();
  if (!pool) return [];
  try {
    const { dbosWorkflowTableReady } = await ensureSessionEventsSchema(pool);

    const clauses: string[] = [];
    const params: unknown[] = [];

    const author = typeof filters?.authorEmail === 'string' ? filters.authorEmail.trim().toLowerCase() : '';
    if (author) {
      params.push(author);
      clauses.push(`LOWER(e.author_email) = $${params.length}`);
    }

    const actionRaw = typeof filters?.actionType === 'string' ? filters.actionType.trim().toLowerCase() : '';
    if (actionRaw && actionRaw !== 'all') {
      const actionList = actionRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (actionList.length === 1) {
        params.push(actionList[0]);
        clauses.push(`LOWER(e.action_type) = $${params.length}`);
      } else if (actionList.length > 1) {
        params.push(actionList);
        clauses.push(`LOWER(e.action_type) = ANY($${params.length}::text[])`);
      }
    }

    const statusList = Array.isArray(filters?.status)
      ? filters.status.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean)
      : typeof filters?.status === 'string' && filters.status.trim() && filters.status.trim().toLowerCase() !== 'all'
        ? filters.status
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean)
        : [];
    if (statusList.length === 1) {
      params.push(statusList[0]);
      clauses.push(`LOWER(e.status) = $${params.length}`);
    } else if (statusList.length > 1) {
      params.push(statusList);
      clauses.push(`LOWER(e.status) = ANY($${params.length}::text[])`);
    }

    const q = typeof filters?.q === 'string' ? filters.q.trim() : '';
    if (q) {
      params.push(q);
      const idx = params.length;
      clauses.push(
        `(e.search_tsv @@ websearch_to_tsquery('english', $${idx}) OR e.title ILIKE '%' || $${idx} || '%' OR e.summary ILIKE '%' || $${idx} || '%' OR e.files_text ILIKE '%' || $${idx} || '%' OR e.metadata::text ILIKE '%' || $${idx} || '%')`
      );
    }

    const rawSince = typeof filters?.since === 'string' ? filters.since.trim() : '';
    if (rawSince) {
      const parsedMs = Date.parse(rawSince);
      if (!Number.isNaN(parsedMs)) {
        params.push(new Date(parsedMs).toISOString());
        clauses.push(`e.created_at >= $${params.length}::timestamptz`);
      }
    }

    const rawLimit = Number(filters?.limit ?? 50);
    const safeLimit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(200, Math.floor(rawLimit)))
      : 50;
    params.push(safeLimit);

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const orderBySql = resolveSessionEventOrderBy(filters?.sort);
    const dbosJoin = dbosWorkflowTableReady
      ? `LEFT JOIN dbos.workflow_status w ON w.workflow_uuid = e.workflow_id`
      : '';
    const dbosCols = dbosWorkflowTableReady
      ? `w.status AS dbos_workflow_status, w.executor_id AS dbos_executor_id`
      : `NULL::text AS dbos_workflow_status, NULL::text AS dbos_executor_id`;

    const res = await pool.query<SessionEventDbRow>(
      `SELECT e.id,
              e.event_id,
              e.workflow_id,
              e.author_email,
              e.session_id,
              e.action_type,
              e.title,
              e.summary,
              e.files_changed,
              e.status,
              e.metadata,
              e.created_at,
              ${dbosCols}
       FROM sync_console.session_events e
       ${dbosJoin}
       ${whereSql}
       ${orderBySql}
       LIMIT $${params.length}`,
      params
    );

    return res.rows.map(mapSessionEventRow);
  } catch (err) {
    reportNeonQueryError(err);
    throw err;
  }
}

export async function listAvailableSessionFilterOptions(poolArg?: Pool | null): Promise<{
  authors: string[];
  actions: string[];
}> {
  const pool = poolArg || (await getSessionReadPool());
  if (!pool) return { authors: [], actions: [] };
  try {
    await ensureSessionEventsSchema(pool);

    const [authorRes, actionRes] = await Promise.all([
      pool.query<{ author_email: string }>(
        `SELECT DISTINCT LOWER(author_email) AS author_email
         FROM sync_console.session_events
         WHERE COALESCE(TRIM(author_email), '') <> ''
         ORDER BY LOWER(author_email) ASC`
      ),
      pool.query<{ action_type: string }>(
        `SELECT DISTINCT LOWER(action_type) AS action_type
         FROM sync_console.session_events
         WHERE COALESCE(TRIM(action_type), '') <> ''
         ORDER BY LOWER(action_type) ASC`
      ),
    ]);

    return {
      authors: authorRes.rows
        .map((r) => (typeof r.author_email === 'string' ? r.author_email.trim().toLowerCase() : ''))
        .filter(Boolean),
      actions: actionRes.rows
        .map((r) => (typeof r.action_type === 'string' ? r.action_type.trim().toLowerCase() : ''))
        .filter(Boolean),
    };
  } catch (err) {
    reportNeonQueryError(err);
    throw err;
  }
}

export async function getSessionContextSnapshot(filters?: {
  authorEmail?: string;
  limit?: number;
}): Promise<{
  defaultAuthorEmail: string;
  authorFilter: string | null;
  chatAndDecisions: SessionEventRecord[];
  recentActivity: SessionEventRecord[];
  openInProgressWork: SessionEventRecord[];
  activeLeases: FileLeaseRecord[];
  recentOpencodeSessions: OpencodeSessionSummaryRecord[];
  byAuthor: Array<{
    authorEmail: string;
    totalEvents: number;
    chatTurns: number;
    latestAt: string;
  }>;
}> {
  const safeLimit = Math.max(5, Math.min(100, Math.floor(Number(filters?.limit ?? 25))));
  const cleanAuthor =
    typeof filters?.authorEmail === 'string' && filters.authorEmail.trim()
      ? filters.authorEmail.trim().toLowerCase()
      : undefined;

  const [chatAndDecisions, recentActivity, openInProgressWork, activeLeases, recentOpencodeSessions] =
    await Promise.all([
      listSessionEvents({
        authorEmail: cleanAuthor,
        actionType: 'chat-turn,decision,discussion',
        limit: safeLimit,
      }),
      listSessionEvents({
        authorEmail: cleanAuthor,
        limit: safeLimit,
      }),
      listSessionEvents({
        authorEmail: cleanAuthor,
        status: ['in_progress', 'blocked'],
        limit: Math.min(safeLimit, 50),
      }).catch(() => []),
      listActiveFileLeases(cleanAuthor ? { ownerEmail: cleanAuthor } : undefined).catch(() => []),
      listOpencodeSessionsFromDb({
        authorEmail: cleanAuthor,
        limit: Math.min(safeLimit, 25),
      }).catch(() => []),
    ]);

  const pool = await getSessionReadPool();
  const byAuthor: Array<{
    authorEmail: string;
    totalEvents: number;
    chatTurns: number;
    latestAt: string;
  }> = [];

  if (pool) {
    try {
      await ensureSessionEventsSchema(pool);
      const authorRes = await pool.query<{
        author_email: string;
        total_events: number;
        chat_turns: number;
        latest_at: string | Date;
      }>(
        `SELECT author_email,
                COUNT(*)::int AS total_events,
                COUNT(*) FILTER (WHERE action_type IN ('chat-turn', 'decision', 'discussion'))::int AS chat_turns,
                MAX(created_at) AS latest_at
         FROM sync_console.session_events
         GROUP BY author_email
         ORDER BY latest_at DESC`
      );
      for (const row of authorRes.rows) {
        byAuthor.push({
          authorEmail: row.author_email,
          totalEvents: Number(row.total_events || 0),
          chatTurns: Number(row.chat_turns || 0),
          latestAt:
            row.latest_at instanceof Date ? row.latest_at.toISOString() : String(row.latest_at),
        });
      }
    } catch {
      // Non-fatal summary aggregation
    }
  }

  return {
    defaultAuthorEmail: resolveDefaultAuthorEmail(),
    authorFilter: cleanAuthor || null,
    chatAndDecisions,
    recentActivity,
    openInProgressWork,
    activeLeases,
    recentOpencodeSessions,
    byAuthor,
  };
}

const FORBIDDEN_SQL_KEYWORDS = new Set([
  'INSERT',
  'UPDATE',
  'DELETE',
  'MERGE',
  'UPSERT',
  'DROP',
  'ALTER',
  'TRUNCATE',
  'CREATE',
  'GRANT',
  'REVOKE',
  'COPY',
  'CALL',
  'DO',
  'EXECUTE',
  'PREPARE',
  'DEALLOCATE',
  'VACUUM',
  'ANALYZE',
  'CLUSTER',
  'REINDEX',
  'COMMENT',
  'LOCK',
  'SET',
  'RESET',
  'BEGIN',
  'COMMIT',
  'ROLLBACK',
  'SAVEPOINT',
  'RELEASE',
  'LISTEN',
  'NOTIFY',
  'LOAD',
  'IMPORT',
  'REFRESH',
  'CHECKPOINT',
  'DISCARD',
  'INTO',
  'SHOW',
  'EXPLAIN',
]);

const FORBIDDEN_PG_FUNCTIONS = [
  'pg_read_file',
  'pg_read_binary_file',
  'pg_ls_dir',
  'pg_stat_file',
  'lo_import',
  'lo_export',
  'dblink',
  'pg_sleep',
  'pg_terminate_backend',
  'pg_cancel_backend',
];

function stripLiteralsAndComments(sql: string): {
  strippedSql: string;
  unquotedTokens: string[];
} {
  let out = '';
  let i = 0;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i];
    const next = i + 1 < len ? sql[i + 1] : '';

    // Single-line comment -- ...
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < len && sql[i] !== '\n') i += 1;
      out += ' ';
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      i += 2;
      let closed = false;
      while (i < len - 1) {
        if (sql[i] === '*' && sql[i + 1] === '/') {
          i += 2;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        throw new Error('Unclosed block comment in SQL query.');
      }
      out += ' ';
      continue;
    }

    // Single-quoted string literal '...'
    if (ch === "'") {
      i += 1;
      let closed = false;
      while (i < len) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i += 1;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        throw new Error('Unclosed string literal in SQL query.');
      }
      out += ' __LIT__ ';
      continue;
    }

    // Dollar-quoted strings $$...$$ or $tag$...$tag$
    if (ch === '$') {
      const rest = sql.slice(i);
      const match = rest.match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
      if (match) {
        const tag = match[0];
        const endIdx = sql.indexOf(tag, i + tag.length);
        if (endIdx === -1) {
          throw new Error('Unclosed dollar-quoted string in SQL query.');
        }
        i = endIdx + tag.length;
        out += ' __LIT__ ';
        continue;
      }
    }

    // Double-quoted identifier "..."
    if (ch === '"') {
      i += 1;
      let closed = false;
      while (i < len) {
        if (sql[i] === '"' && sql[i + 1] === '"') {
          i += 2;
          continue;
        }
        if (sql[i] === '"') {
          i += 1;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        throw new Error('Unclosed quoted identifier in SQL query.');
      }
      out += ' __IDENT__ ';
      continue;
    }

    out += ch;
    i += 1;
  }

  const unquotedTokens = out
    .split(/[^A-Za-z0-9_]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  return { strippedSql: out, unquotedTokens };
}

export function validateReadOnlySessionSql(rawSql: string): string {
  if (typeof rawSql !== 'string') {
    throw new Error('SQL query must be a string.');
  }
  const trimmed = rawSql.trim();
  if (!trimmed) {
    throw new Error('SQL query cannot be empty.');
  }
  if (trimmed.length > 4000) {
    throw new Error('SQL query exceeds the 4,000-character limit.');
  }

  const { strippedSql, unquotedTokens } = stripLiteralsAndComments(trimmed);

  const normalizedStripped = strippedSql.trim().replace(/;\s*$/, '').trim();
  if (!normalizedStripped) {
    throw new Error('SQL query cannot be empty.');
  }
  if (normalizedStripped.includes(';')) {
    throw new Error('Multiple SQL statements are not allowed.');
  }

  const firstToken = (unquotedTokens[0] || '').toUpperCase();
  if (firstToken !== 'SELECT' && firstToken !== 'WITH') {
    throw new Error('Only read-only SELECT or WITH queries are permitted.');
  }

  if (firstToken === 'WITH' && !unquotedTokens.some((t) => t.toUpperCase() === 'SELECT')) {
    throw new Error('WITH query must terminate in a SELECT statement.');
  }

  for (const token of unquotedTokens) {
    const upper = token.toUpperCase();
    if (FORBIDDEN_SQL_KEYWORDS.has(upper)) {
      throw new Error(`Keyword "${upper}" is not allowed in read-only SQL view.`);
    }
    const lower = token.toLowerCase();
    if (FORBIDDEN_PG_FUNCTIONS.includes(lower)) {
      throw new Error(`Function "${lower}" is restricted in read-only SQL view.`);
    }
  }

  return trimmed.replace(/;\s*$/, '').trim();
}

export async function executeReadOnlySessionSql(
  rawSql: string,
  pageOrOpts: number | { page?: number; pageSize?: number } = 1,
  pageSizeArg = 200
): Promise<SessionSqlQueryResult> {
  const cleanSql = validateReadOnlySessionSql(rawSql);
  const rawPage =
    typeof pageOrOpts === 'object' && pageOrOpts !== null
      ? Number(pageOrOpts.page ?? 1)
      : Number(pageOrOpts);
  const rawPageSize =
    typeof pageOrOpts === 'object' && pageOrOpts !== null
      ? Number(pageOrOpts.pageSize ?? pageSizeArg)
      : Number(pageSizeArg);

  const requestedPage = Number.isFinite(rawPage) ? Math.max(1, Math.floor(rawPage)) : 1;
  const safePageSize = Number.isFinite(rawPageSize)
    ? Math.max(1, Math.min(200, Math.floor(rawPageSize)))
    : 200;

  const pool = await getSessionReadPool();
  if (!pool) {
    throw new Error('PostgreSQL connection is unavailable.');
  }
  try {
    await ensureSessionEventsSchema(pool);
  } catch (err) {
    reportNeonQueryError(err);
    throw err;
  }

  const countSql = `SELECT COUNT(*)::int AS total_rows FROM (${cleanSql}) AS _session_query_count`;
  const wrappedSql = `SELECT * FROM (${cleanSql}) AS _session_query_view LIMIT $1 OFFSET $2`;
  const started = Date.now();

  const poolWithConnect = pool as unknown as {
    connect?: () => Promise<PoolClient>;
    query: (text: string, values?: unknown[]) => Promise<QueryResult<Record<string, unknown>>>;
  };

  const runPaginatedTransaction = async (
    runner: {
      query: (text: string, values?: unknown[]) => Promise<QueryResult<Record<string, unknown>>>;
    }
  ): Promise<SessionSqlQueryResult> => {
    const countRes = await runner.query(countSql);
    const totalRows = Math.max(
      0,
      Number.parseInt(String(countRes.rows[0]?.total_rows ?? 0), 10) || 0
    );
    const totalPages = Math.max(1, Math.ceil(totalRows / safePageSize));
    const page = Math.max(1, Math.min(requestedPage, totalPages));
    const offset = (page - 1) * safePageSize;

    const res = await runner.query(wrappedSql, [safePageSize, offset]);
    const columns =
      res.fields?.map((f) => f.name) ||
      (res.rows[0] ? Object.keys(res.rows[0]) : []);

    return {
      ok: true,
      columns,
      rows: res.rows || [],
      rowCount: res.rows?.length ?? 0,
      page,
      pageSize: safePageSize,
      totalRows,
      totalPages,
      durationMs: Math.max(1, Date.now() - started),
      sql: cleanSql,
    };
  };

  if (typeof poolWithConnect.connect === 'function') {
    const client = await poolWithConnect.connect();
    try {
      await client.query('BEGIN READ ONLY');
      await client.query(`SET LOCAL statement_timeout = '3000ms'`);
      const out = await runPaginatedTransaction(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failure
      }
      throw err;
    } finally {
      client.release();
    }
  }

  // Direct query runner when Pool.connect() is omitted in isolated tests
  await poolWithConnect.query('BEGIN READ ONLY');
  try {
    await poolWithConnect.query(`SET LOCAL statement_timeout = '3000ms'`);
    const out = await runPaginatedTransaction(poolWithConnect);
    await poolWithConnect.query('COMMIT');
    return out;
  } catch (err) {
    try {
      await poolWithConnect.query('ROLLBACK');
    } catch {
      // Ignore rollback failure
    }
    throw err;
  }
}
