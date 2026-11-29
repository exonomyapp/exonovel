import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';

const ROOT_DIR = process.cwd();
const LEGACY_UI_PREFS_PATH = path.join(ROOT_DIR, '.local', 'ui-prefs.json');

const DEFAULT_NEON_PROJECT_ID = 'curly-pine-66858617';
const DEFAULT_NEON_BRANCH_NAME = 'production';
const DEFAULT_NEON_DATABASE_NAME = 'exonovel';
const DEFAULT_NEON_ROLE_NAME = 'exonovel_owner';
const DEFAULT_SETTINGS_SCOPE = 'exonomyapp/exonovel';

export type SyncConsoleTheme = 'light' | 'dark';

export interface SyncConsoleUiPrefs {
  statusPanelExpanded: boolean;
  theme: SyncConsoleTheme;
}

const DEFAULT_UI_PREFS: SyncConsoleUiPrefs = {
  statusPanelExpanded: false,
  theme: 'light',
};

let resolvedPoolPromise: Promise<Pool | null> | null = null;
let cachedPool: Pool | null = null;
let settingsSchemaReady = false;

async function resolveConnectionStringFromNeonApi(): Promise<string | null> {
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
      pooled: 'true',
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

export async function getSyncNeonPool(): Promise<Pool | null> {
  if (cachedPool) {
    return cachedPool;
  }
  if (!resolvedPoolPromise) {
    resolvedPoolPromise = (async () => {
      const directUrl = process.env.DATABASE_URL?.trim();
      const connectionString = directUrl || (await resolveConnectionStringFromNeonApi());
      if (!connectionString) {
        resolvedPoolPromise = null;
        return null;
      }
      cachedPool = new Pool({
        connectionString,
        max: 5,
        idleTimeoutMillis: 30_000,
      });
      return cachedPool;
    })();
  }
  return resolvedPoolPromise;
}

function readAndClearLegacyUiPrefs(): Partial<SyncConsoleUiPrefs> | null {
  try {
    if (!fs.existsSync(LEGACY_UI_PREFS_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(LEGACY_UI_PREFS_PATH, 'utf8')) as Record<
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
    fs.rmSync(LEGACY_UI_PREFS_PATH, { force: true });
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
    }>(
      `SELECT status_panel_expanded, theme
       FROM sync_console.settings
       WHERE scope_key = $1
       LIMIT 1`,
      [DEFAULT_SETTINGS_SCOPE]
    );
    const row = res.rows[0];
    if (!row) {
      return { ...DEFAULT_UI_PREFS };
    }
    return {
      statusPanelExpanded: Boolean(row.status_panel_expanded),
      theme: row.theme === 'dark' ? 'dark' : 'light',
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
  };

  const pool = await getSyncNeonPool();
  if (!pool) {
    throw new Error('Neon database connection is unavailable for Sync Console settings.');
  }
  await ensureSyncSettingsTable(pool);
  await pool.query(
    `INSERT INTO sync_console.settings (scope_key, status_panel_expanded, theme, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (scope_key) DO UPDATE
     SET status_panel_expanded = EXCLUDED.status_panel_expanded,
         theme = EXCLUDED.theme,
         updated_at = NOW()`,
    [DEFAULT_SETTINGS_SCOPE, next.statusPanelExpanded, next.theme]
  );

  return next;
}
