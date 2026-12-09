import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import {
  getSyncBaseSnapshot,
  getSyncRootDir,
  saveSyncBaseSnapshot,
  type SyncBaseSource,
} from './syncMerge.ts';

function getLegacyUiPrefsPath(): string {
  return path.join(getSyncRootDir(), '.local', 'ui-prefs.json');
}

const DEFAULT_NEON_PROJECT_ID = 'curly-pine-66858617';
const DEFAULT_NEON_BRANCH_NAME = 'production';
const DEFAULT_NEON_DATABASE_NAME = 'exonovel';
const DEFAULT_NEON_ROLE_NAME = 'exonovel_owner';
const DEFAULT_SETTINGS_SCOPE = 'exonomyapp/exonovel';

export type SyncConsoleTheme = 'light' | 'dark';
export type SyncConsoleTopTab = 'sync' | 'memory';

export interface SyncConsoleUiPrefs {
  statusPanelExpanded: boolean;
  theme: SyncConsoleTheme;
  activeTab: SyncConsoleTopTab;
  indexedDocPath: string | null;
  indexedDocSearch: string;
  indexedDocKind: string;
  indexedDocPaneOpen: boolean;
  memQueryOpen: boolean;
  memQueryEngine: 'code' | 'docs';
  memQueryInput: string;
  memQueryResultText: string | null;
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
  indexedDocPath: null,
  indexedDocSearch: '',
  indexedDocKind: 'all',
  indexedDocPaneOpen: true,
  memQueryOpen: false,
  memQueryEngine: 'code',
  memQueryInput: '.*Sync.*',
  memQueryResultText: null,
};

let resolvedPoolPromise: Promise<Pool | null> | null = null;
let cachedPool: Pool | null = null;
let testPoolOverride: Pool | null = null;
let resolvedUnpooledUrlPromise: Promise<string | null> | null = null;
let cachedUnpooledUrl: string | null = null;
let resolvedUnpooledPoolPromise: Promise<Pool | null> | null = null;
let cachedUnpooledPool: Pool | null = null;
let testUnpooledPoolOverride: Pool | null = null;
let settingsSchemaReady = false;
let baselinesSchemaReady = false;
let memoryLessonsSchemaReady = false;

export function __setSyncNeonPoolForTests(pool: Pool | null): void {
  testPoolOverride = pool;
  if (!pool) {
    testUnpooledPoolOverride = null;
  }
  baselinesSchemaReady = false;
  settingsSchemaReady = false;
  memoryLessonsSchemaReady = false;
}

export function __setSyncNeonUnpooledPoolForTests(pool: Pool | null): void {
  testUnpooledPoolOverride = pool;
}

export function __resetSyncBaselineTestState(): void {
  testPoolOverride = null;
  testUnpooledPoolOverride = null;
  cachedUnpooledUrl = null;
  resolvedUnpooledUrlPromise = null;
  baselinesSchemaReady = false;
  settingsSchemaReady = false;
  memoryLessonsSchemaReady = false;
}

export function deriveUnpooledConnectionString(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname.includes('-pooler.')) {
      parsed.hostname = parsed.hostname.replace('-pooler.', '.');
    }
    parsed.searchParams.delete('pgbouncer');
    return parsed.toString();
  } catch {
    return trimmed.includes('-pooler.') ? trimmed.replace('-pooler.', '.') : trimmed;
  }
}

async function resolveConnectionStringFromNeonApi(pooled = true): Promise<string | null> {
  const neonKey = process.env.NEON_API_KEY?.trim();
  if (!neonKey) return null;

  const projectId = process.env.NEON_PROJECT_ID?.trim() || DEFAULT_NEON_PROJECT_ID;
  const branchName = process.env.NEON_BRANCH_NAME?.trim() || DEFAULT_NEON_BRANCH_NAME;
  const dbName = process.env.NEON_DATABASE_NAME?.trim() || DEFAULT_NEON_DATABASE_NAME;
  const roleName = process.env.NEON_ROLE_NAME?.trim() || DEFAULT_NEON_ROLE_NAME;
  const headers = {
    Authorization: `Bearer ${neonKey}`,
    Accept: 'application/json',
  };

  try {
    const branchesRes = await fetch(
      `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/branches`,
      { headers }
    );
    if (!branchesRes.ok) {
      return null;
    }
    const branchesData = (await branchesRes.json()) as {
      branches?: Array<{ id: string; name: string; primary?: boolean; default?: boolean }>;
    };
    const branches = branchesData.branches || [];
    const targetBranch =
      branches.find((b) => b.name === branchName) ||
      branches.find((b) => b.primary) ||
      branches.find((b) => b.default) ||
      branches[0];
    if (!targetBranch?.id) {
      return null;
    }

    const params = new URLSearchParams({
      branch_id: targetBranch.id,
      database_name: dbName,
      role_name: roleName,
      pooled: pooled ? 'true' : 'false',
    });
    const uriRes = await fetch(
      `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/connection_uri?${params.toString()}`,
      { headers }
    );
    if (!uriRes.ok) {
      return null;
    }
    const uriData = (await uriRes.json()) as { uri?: string };
    return typeof uriData.uri === 'string' && uriData.uri.trim() ? uriData.uri.trim() : null;
  } catch (err) {
    console.error('Failed to resolve Neon connection URI for Sync Console:', err);
    return null;
  }
}

export async function getSyncNeonUnpooledConnectionString(): Promise<string | null> {
  const dbosEnv = process.env.DBOS_SYSTEM_DATABASE_URL?.trim();
  if (dbosEnv) return dbosEnv;

  const unpooledEnv = process.env.DATABASE_URL_UNPOOLED?.trim();
  if (unpooledEnv) return unpooledEnv;

  if (cachedUnpooledUrl) return cachedUnpooledUrl;

  if (!resolvedUnpooledUrlPromise) {
    resolvedUnpooledUrlPromise = (async () => {
      const fromApi = await resolveConnectionStringFromNeonApi(false);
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

export interface NeonConnectionDiagnostics {
  pooledConfigured: boolean;
  unpooledConfigured: boolean;
  source: 'dbos_env' | 'unpooled_env' | 'neon_api' | 'derived_from_database_url' | 'none';
  host: string | null;
  database: string | null;
}

export async function getNeonConnectionDiagnostics(): Promise<NeonConnectionDiagnostics> {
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
  };
}

export async function getSyncNeonPool(): Promise<Pool | null> {
  if (testPoolOverride) {
    return testPoolOverride;
  }
  if (cachedPool) {
    return cachedPool;
  }
  if (!resolvedPoolPromise) {
    resolvedPoolPromise = (async () => {
      const directUrl = process.env.DATABASE_URL?.trim();
      const connectionString = directUrl || (await resolveConnectionStringFromNeonApi(true));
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
        console.warn('Neon pooled connection warning:', err instanceof Error ? err.message : err);
      });
      cachedPool = pool;
      return cachedPool;
    })();
  }
  return resolvedPoolPromise;
}

export async function getSyncNeonUnpooledPool(): Promise<Pool | null> {
  if (testUnpooledPoolOverride) {
    return testUnpooledPoolOverride;
  }
  if (testPoolOverride) {
    return testPoolOverride;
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
  const pool = await getSyncNeonPool();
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
    console.warn('Failed to query Neon PostgreSQL version:', err);
    return null;
  }
}

function readAndClearLegacyUiPrefs(): Partial<SyncConsoleUiPrefs> | null {
  try {
    const prefsPath = getLegacyUiPrefsPath();
    if (!fs.existsSync(prefsPath)) return null;
    const raw = JSON.parse(fs.readFileSync(prefsPath, 'utf8')) as Record<
      string,
      unknown
    >;
    const legacy: Partial<SyncConsoleUiPrefs> = {};
    if (typeof raw?.statusPanelExpanded === 'boolean') {
      legacy.statusPanelExpanded = raw.statusPanelExpanded;
    }
    if (raw?.theme === 'dark' || raw?.theme === 'light') {
      legacy.theme = raw.theme;
    }
    fs.rmSync(prefsPath, { force: true });
    return legacy;
  } catch {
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

  const existing = await pool.query<{ scope_key: string }>(
    `SELECT scope_key FROM sync_console.settings WHERE scope_key = $1 LIMIT 1`,
    [DEFAULT_SETTINGS_SCOPE]
  );
  if (existing.rows.length === 0) {
    const legacy = readAndClearLegacyUiPrefs();
    const expanded = legacy?.statusPanelExpanded ?? DEFAULT_UI_PREFS.statusPanelExpanded;
    const theme = legacy?.theme ?? DEFAULT_UI_PREFS.theme;
    await pool.query(
      `INSERT INTO sync_console.settings (scope_key, status_panel_expanded, theme)
       VALUES ($1, $2, $3)
       ON CONFLICT (scope_key) DO NOTHING`,
      [DEFAULT_SETTINGS_SCOPE, expanded, theme]
    );
  } else {
    readAndClearLegacyUiPrefs();
  }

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

function sanitizeUiPrefsPatch(raw: unknown): Partial<SyncConsoleUiPrefs> {
  const input =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const out: Partial<SyncConsoleUiPrefs> = {};
  if (typeof input.statusPanelExpanded === 'boolean') {
    out.statusPanelExpanded = input.statusPanelExpanded;
  }
  if (input.theme === 'dark' || input.theme === 'light') {
    out.theme = input.theme;
  }
  if (input.activeTab === 'sync' || input.activeTab === 'memory') {
    out.activeTab = input.activeTab;
  }
  if ('indexedDocPath' in input) {
    out.indexedDocPath = sanitizeIndexedDocPath(input.indexedDocPath);
  }
  if (typeof input.indexedDocSearch === 'string') {
    out.indexedDocSearch = input.indexedDocSearch.slice(0, 256);
  }
  if (typeof input.indexedDocKind === 'string') {
    const cleanKind = input.indexedDocKind.trim().slice(0, 64);
    out.indexedDocKind = cleanKind || 'all';
  }
  if (typeof input.indexedDocPaneOpen === 'boolean') {
    out.indexedDocPaneOpen = input.indexedDocPaneOpen;
  }
  if (typeof input.memQueryOpen === 'boolean') {
    out.memQueryOpen = input.memQueryOpen;
  }
  if (input.memQueryEngine === 'code' || input.memQueryEngine === 'docs') {
    out.memQueryEngine = input.memQueryEngine;
  }
  if (typeof input.memQueryInput === 'string') {
    out.memQueryInput = input.memQueryInput.slice(0, 512);
  }
  if ('memQueryResultText' in input) {
    if (input.memQueryResultText === null) {
      out.memQueryResultText = null;
    } else if (typeof input.memQueryResultText === 'string') {
      out.memQueryResultText = input.memQueryResultText.slice(0, 12_000);
    }
  }
  return out;
}

export async function getSyncConsoleUiPrefsFromDb(): Promise<SyncConsoleUiPrefs> {
  try {
    const pool = await getSyncNeonPool();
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
    const rawDocSearch = typeof sj.indexedDocSearch === 'string' ? sj.indexedDocSearch.slice(0, 256) : '';
    const rawDocKind =
      typeof sj.indexedDocKind === 'string' && sj.indexedDocKind.trim()
        ? sj.indexedDocKind.trim().slice(0, 64)
        : 'all';
    const rawDocPaneOpen =
      typeof sj.indexedDocPaneOpen === 'boolean' ? sj.indexedDocPaneOpen : true;
    const rawMemQueryOpen = typeof sj.memQueryOpen === 'boolean' ? sj.memQueryOpen : false;
    const rawMemQueryEngine = sj.memQueryEngine === 'docs' ? 'docs' : 'code';
    const rawMemQueryInput =
      typeof sj.memQueryInput === 'string' ? sj.memQueryInput.slice(0, 512) : '.*Sync.*';
    const rawMemQueryResultText =
      typeof sj.memQueryResultText === 'string'
        ? sj.memQueryResultText.slice(0, 12_000)
        : null;

    return {
      statusPanelExpanded: Boolean(row.status_panel_expanded),
      theme: row.theme === 'dark' ? 'dark' : 'light',
      activeTab: rawTab === 'memory' ? 'memory' : 'sync',
      indexedDocPath: rawDocPath,
      indexedDocSearch: rawDocSearch,
      indexedDocKind: rawDocKind,
      indexedDocPaneOpen: rawDocPaneOpen,
      memQueryOpen: rawMemQueryOpen,
      memQueryEngine: rawMemQueryEngine,
      memQueryInput: rawMemQueryInput,
      memQueryResultText: rawMemQueryResultText,
    };
  } catch (err) {
    console.error('Failed to read Sync Console UI prefs from Neon:', err);
    return { ...DEFAULT_UI_PREFS };
  }
}

export async function updateSyncConsoleUiPrefsInDb(
  patchRaw: unknown
): Promise<SyncConsoleUiPrefs> {
  const patch = sanitizeUiPrefsPatch(patchRaw);
  const current = await getSyncConsoleUiPrefsFromDb();
  const next: SyncConsoleUiPrefs = {
    statusPanelExpanded:
      typeof patch.statusPanelExpanded === 'boolean'
        ? patch.statusPanelExpanded
        : current.statusPanelExpanded,
    theme: patch.theme ?? current.theme,
    activeTab: patch.activeTab ?? current.activeTab,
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
    memQueryOpen:
      typeof patch.memQueryOpen === 'boolean' ? patch.memQueryOpen : current.memQueryOpen,
    memQueryEngine: patch.memQueryEngine ?? current.memQueryEngine,
    memQueryInput:
      typeof patch.memQueryInput === 'string' ? patch.memQueryInput : current.memQueryInput,
    memQueryResultText:
      'memQueryResultText' in patch
        ? (patch.memQueryResultText ?? null)
        : current.memQueryResultText,
  };

  const settingsPatchJson = JSON.stringify({
    activeTab: next.activeTab,
    indexedDocPath: next.indexedDocPath,
    indexedDocSearch: next.indexedDocSearch,
    indexedDocKind: next.indexedDocKind,
    indexedDocPaneOpen: next.indexedDocPaneOpen,
    memQueryOpen: next.memQueryOpen,
    memQueryEngine: next.memQueryEngine,
    memQueryInput: next.memQueryInput,
    memQueryResultText: next.memQueryResultText,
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
      rel_path TEXT PRIMARY KEY,
      blob_sha TEXT NOT NULL,
      head_sha TEXT,
      source TEXT NOT NULL DEFAULT 'seed',
      content_b64 TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
}): Promise<void> {
  const relPath = record.relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!relPath || !/^[a-f0-9]{40}$/i.test(record.blobSha)) {
    return;
  }
  const pool = await getSyncNeonPool();
  if (!pool) return;
  await ensureSyncBaselinesTable(pool);
  await pool.query(
    `INSERT INTO sync_console.baselines (rel_path, blob_sha, head_sha, source, content_b64, updated_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (rel_path) DO UPDATE
     SET blob_sha = EXCLUDED.blob_sha,
         head_sha = EXCLUDED.head_sha,
         source = EXCLUDED.source,
         content_b64 = EXCLUDED.content_b64,
         updated_at = NOW()`,
    [
      relPath,
      record.blobSha,
      record.headSha,
      record.source || 'seed',
      record.content.toString('base64'),
    ]
  );
}

export async function deleteSyncBaselineInDb(relPathRaw: string): Promise<void> {
  const relPath = relPathRaw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!relPath) return;
  const pool = await getSyncNeonPool();
  if (!pool) return;
  await ensureSyncBaselinesTable(pool);
  await pool.query(`DELETE FROM sync_console.baselines WHERE rel_path = $1`, [
    relPath,
  ]);
}

function normalizeBaselineSource(raw: string): SyncBaseSource {
  if (raw === 'pull' || raw === 'push' || raw === 'merge' || raw === 'seed') {
    return raw;
  }
  return 'seed';
}

export async function hydrateSyncBaselinesFromDb(rootDir?: string): Promise<number> {
  const pool = await getSyncNeonPool();
  if (!pool) return 0;
  await ensureSyncBaselinesTable(pool);
  const res = await pool.query<{
    rel_path: string;
    blob_sha: string;
    head_sha: string | null;
    source: string;
    content_b64: string;
    updated_at: string;
  }>(
    `SELECT rel_path, blob_sha, head_sha, source, content_b64, updated_at
     FROM sync_console.baselines`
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
  const pool = await getSyncNeonPool();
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
