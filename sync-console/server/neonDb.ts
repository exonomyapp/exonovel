import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import {
  getSyncBaseSnapshot,
  getSyncRootDir,
  saveSyncBaseSnapshot,
  type SyncBaseSource,
} from './syncMerge.ts';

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
export type SyncConsoleTopTab = 'sync' | 'memory';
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
let workspaceHeadsSchemaReady = false;
let memoryLessonsSchemaReady = false;
let toolUpgradesSchemaReady = false;
let memoryOpEventsSchemaReady = false;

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
  workspaceHeadsSchemaReady = false;
  settingsSchemaReady = false;
  memoryLessonsSchemaReady = false;
  toolUpgradesSchemaReady = false;
  memoryOpEventsSchemaReady = false;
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

function sanitizeBooleanPanelMap(raw: unknown): Record<string, boolean> {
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
    if (val) {
      out[cleanKey] = true;
    }
    count += 1;
    if (count >= 250) break;
  }
  return out;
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
  if (input.activeTab === 'sync' || input.activeTab === 'memory') {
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
    out.collapsedPanels = sanitizeBooleanPanelMap(input.collapsedPanels);
  }
  if (
    'openHelpPanels' in input &&
    input.openHelpPanels &&
    typeof input.openHelpPanels === 'object' &&
    !Array.isArray(input.openHelpPanels)
  ) {
    out.openHelpPanels = sanitizeBooleanPanelMap(input.openHelpPanels);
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
      activeTab: rawTab === 'memory' ? 'memory' : 'sync',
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
      patch.collapsedPanels !== undefined ? patch.collapsedPanels : current.collapsedPanels,
    openHelpPanels:
      patch.openHelpPanels !== undefined ? patch.openHelpPanels : current.openHelpPanels,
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
  const pool = await getSyncNeonPool();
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
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'dismissed')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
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
  const pool = await getSyncNeonPool();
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
    status: string;
    created_at: string | Date;
    updated_at: string | Date;
  }>(
    `INSERT INTO sync_console.tool_upgrade_proposals (
       proposal_id, tool_key, display_name, from_version, to_version,
       trigger_kind, title, summary, release_url, status
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'open')
     ON CONFLICT (proposal_id) DO NOTHING
     RETURNING proposal_id, tool_key, display_name, from_version, to_version,
               trigger_kind, title, summary, release_url, status, created_at, updated_at`,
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
  const pool = await getSyncNeonPool();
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
    status: string;
    created_at: string | Date;
    updated_at: string | Date;
  }>(
    `SELECT proposal_id, tool_key, display_name, from_version, to_version,
            trigger_kind, title, summary, release_url, status, created_at, updated_at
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
    status: row.status === 'accepted' || row.status === 'dismissed' ? row.status : 'open',
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  }));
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
    status: string;
    created_at: string | Date;
    updated_at: string | Date;
  }>(
    `UPDATE sync_console.tool_upgrade_proposals
     SET status = $2, updated_at = NOW()
     WHERE proposal_id = $1
     RETURNING proposal_id, tool_key, display_name, from_version, to_version,
               trigger_kind, title, summary, release_url, status, created_at, updated_at`,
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
      detail TEXT
    );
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
      const eventKey = buildMemoryOpEventKey({ server, ts: isoTs, op, target });
      return { eventKey, server, isoTs, op, target, status, durationMs, detail };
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

    const res = await pool.query(
      `INSERT INTO sync_console.memory_op_events (
         event_key, server, ts, op, target, status, duration_ms, detail
       )
       SELECT * FROM UNNEST(
         $1::text[],
         $2::text[],
         $3::timestamptz[],
         $4::text[],
         $5::text[],
         $6::text[],
         $7::integer[],
         $8::text[]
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
         END`,
      [keys, servers, timestamps, ops, targets, statuses, durations, details]
    );
    totalInserted += res.rowCount ?? 0;
  }
  return totalInserted;
}

export async function listMemoryOpEventsFromDb(
  sinceIso?: string | null,
  limit = 2000
): Promise<MemoryOpEventRecord[]> {
  const pool = await getSyncNeonPool();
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
      }>(
        `SELECT event_key, server, ts, op, target, status, duration_ms, detail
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
      }>(
        `SELECT event_key, server, ts, op, target, status, duration_ms, detail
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
  }));
}

