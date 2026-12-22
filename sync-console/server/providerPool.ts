import crypto from 'node:crypto';
import { Pool, type QueryResult } from 'pg';
import { Client as SshClient } from 'ssh2';
import { getSyncNeonPool } from './neonDb.ts';

export type PoolServiceKind = 'database' | 'inference' | 'email' | 'oauth' | 'repo' | 'hub';
export type PoolEntryStatus =
  | 'healthy'
  | 'rate_limited'
  | 'exhausted'
  | 'offline'
  | 'disabled';

export interface ProviderPoolEntryPublic {
  entryId: string;
  serviceKind: PoolServiceKind;
  provider: string;
  label: string;
  roleOrTier: string | null;
  priority: number;
  enabled: boolean;
  status: PoolEntryStatus;
  secretPreview: string | null;
  secretSource: 'env' | 'encrypted' | 'none';
  endpointUrl: string | null;
  metadata: Record<string, unknown>;
  usageRatio: number | null;
  quotaResetAt: string | null;
  cooldownUntil: string | null;
  nextProbeAt: string | null;
  failureCount: number;
  lastError: string | null;
  lastUsedAt: string | null;
  lastSuccessAt: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AcquiredPoolCredential {
  entryId: string;
  serviceKind: PoolServiceKind;
  provider: string;
  label: string;
  roleOrTier: string | null;
  endpointUrl: string | null;
  metadata: Record<string, unknown>;
  secret: string | null;
  envVarName: string | null;
}

let poolSchemaReady = false;
let seedCompleted = false;

interface QueryRunner {
  query: <T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    values?: unknown[]
  ) => Promise<QueryResult<T>>;
}

export function resetProviderPoolCache(): void {
  poolSchemaReady = false;
  seedCompleted = false;
}

function hasExplicitPoolWrappingKey(): boolean {
  return Boolean(
    process.env.EXO_POOL_KEY?.trim() ||
      process.env.DID_KEY_ENCRYPTION_SECRET?.trim()
  );
}

function getPoolWrappingKey(): Buffer {
  const explicit =
    process.env.EXO_POOL_KEY?.trim() ||
    process.env.DID_KEY_ENCRYPTION_SECRET?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.SESSION_SIGNING_SECRET?.trim() ||
    process.env.GITHUB_PAT?.trim() ||
    'exonovel-local-pool-fallback-key';
  return crypto.createHash('sha256').update(`exonovel-pool-v1:${explicit}`).digest();
}

export function encryptPoolSecret(plaintext: string): string {
  const key = getPoolWrappingKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptPoolSecret(secretRef: string | null | undefined): {
  secret: string | null;
  envVarName: string | null;
  source: 'env' | 'encrypted' | 'none';
} {
  const raw = (secretRef || '').trim();
  if (!raw) {
    return { secret: null, envVarName: null, source: 'none' };
  }
  if (raw.startsWith('env:')) {
    const varName = raw.slice(4).trim();
    const val = varName ? (process.env[varName] || '').trim() : '';
    return {
      secret: val || null,
      envVarName: varName || null,
      source: 'env',
    };
  }
  if (raw.startsWith('enc:v1:')) {
    const parts = raw.slice(7).split(':');
    if (parts.length === 3) {
      try {
        const key = getPoolWrappingKey();
        const iv = Buffer.from(parts[0], 'base64');
        const tag = Buffer.from(parts[1], 'base64');
        const data = Buffer.from(parts[2], 'base64');
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
        return { secret: plain, envVarName: null, source: 'encrypted' };
      } catch {
        return { secret: null, envVarName: null, source: 'encrypted' };
      }
    }
  }
  return { secret: null, envVarName: null, source: 'none' };
}

export function maskSecretPreview(secret: string | null | undefined, envVarName?: string | null): string | null {
  const clean = (secret || '').trim();
  if (clean.length >= 4) {
    return `****${clean.slice(-4)}`;
  }
  if (envVarName) {
    return `env:${envVarName}`;
  }
  return null;
}

export async function ensureProviderPoolSchema(db: QueryRunner): Promise<void> {
  if (poolSchemaReady) return;
  await db.query(`
    CREATE SCHEMA IF NOT EXISTS sync_console;
    CREATE TABLE IF NOT EXISTS sync_console.provider_pool (
      entry_id TEXT PRIMARY KEY,
      service_kind TEXT NOT NULL,
      provider TEXT NOT NULL,
      label TEXT NOT NULL,
      role_or_tier TEXT,
      priority INTEGER NOT NULL DEFAULT 100,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      status TEXT NOT NULL DEFAULT 'healthy',
      secret_ref TEXT,
      secret_preview TEXT,
      endpoint_url TEXT,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      usage_ratio DOUBLE PRECISION,
      quota_reset_at TIMESTAMPTZ,
      cooldown_until TIMESTAMPTZ,
      next_probe_at TIMESTAMPTZ,
      failure_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      last_used_at TIMESTAMPTZ,
      last_success_at TIMESTAMPTZ,
      last_checked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS provider_pool_lookup_idx
      ON sync_console.provider_pool (service_kind, provider, enabled, status, priority ASC);
    CREATE TABLE IF NOT EXISTS sync_console.provider_pool_events (
      id BIGSERIAL PRIMARY KEY,
      entry_id TEXT NOT NULL,
      event_kind TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT,
      detail TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS provider_pool_events_idx
      ON sync_console.provider_pool_events (entry_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS sync_console.sibling_accounts (
      author_email TEXT PRIMARY KEY,
      account_label TEXT,
      client_host TEXT,
      last_onboarded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb
    );
  `);
  poolSchemaReady = true;
}

interface EnvSeedDef {
  entryId: string;
  serviceKind: PoolServiceKind;
  provider: string;
  label: string;
  roleOrTier: string | null;
  priority: number;
  envVar: string;
  endpointUrl: string | null;
  metadata?: Record<string, unknown>;
}

function collectEnvSeeds(): EnvSeedDef[] {
  const seeds: EnvSeedDef[] = [];

  if (process.env.NEON_EU_03?.trim()) {
    seeds.push({
      entryId: 'db-neon-eu-03',
      serviceKind: 'database',
      provider: 'neon',
      label: 'neon-eu-03',
      roleOrTier: 'peer',
      priority: 10,
      envVar: 'NEON_EU_03',
      endpointUrl: 'https://console.neon.tech/app/projects/wild-bird-15214951',
      metadata: {
        managedType: 'neon',
        projectId: 'wild-bird-15214951',
        branchName: 'production',
        databaseName: 'exonovel',
      },
    });
  }

  if (process.env.NEON_EU_04?.trim()) {
    seeds.push({
      entryId: 'db-neon-eu-04',
      serviceKind: 'database',
      provider: 'neon',
      label: 'neon-eu-04',
      roleOrTier: 'peer',
      priority: 15,
      envVar: 'NEON_EU_04',
      endpointUrl: 'https://console.neon.tech/app/projects/proud-queen-68375779',
      metadata: {
        managedType: 'neon',
        projectId: 'proud-queen-68375779',
        branchName: 'production',
        databaseName: 'exonovel',
      },
    });
  }

  if (process.env.NEON_API_KEY?.trim() || process.env.DATABASE_URL?.trim()) {
    const projectId = process.env.NEON_PROJECT_ID?.trim() || 'curly-pine-66858617';
    seeds.push({
      entryId: 'db-neon-eu-01',
      serviceKind: 'database',
      provider: 'neon',
      label: 'neon-eu-01',
      roleOrTier: 'peer',
      priority: 30,
      envVar: process.env.NEON_API_KEY?.trim() ? 'NEON_API_KEY' : 'DATABASE_URL',
      endpointUrl:
        process.env.NEON_AUTH_BASE_URL?.trim() ||
        `https://console.neon.tech/app/projects/${projectId}`,
      metadata: {
        managedType: 'neon',
        projectId,
        branchName: process.env.NEON_BRANCH_NAME?.trim() || 'production',
        databaseName: 'exonovel',
      },
    });
  }

  if (process.env.NEON_API_KEY_BACKUP?.trim() || process.env.DATABASE_URL_BACKUP?.trim()) {
    const projectId =
      process.env.NEON_PROJECT_ID_BACKUP?.trim() || 'frosty-smoke-40063762';
    seeds.push({
      entryId: 'db-neon-eu-02',
      serviceKind: 'database',
      provider: 'neon',
      label: 'neon-eu-02',
      roleOrTier: 'peer',
      priority: 40,
      envVar: process.env.NEON_API_KEY_BACKUP?.trim()
        ? 'NEON_API_KEY_BACKUP'
        : 'DATABASE_URL_BACKUP',
      endpointUrl:
        process.env.NEON_AUTH_BASE_URL_BACKUP?.trim() ||
        `https://console.neon.tech/app/projects/${projectId}`,
      metadata: {
        managedType: 'neon',
        projectId,
        branchName: process.env.NEON_BRANCH_NAME_BACKUP?.trim() || 'main',
        databaseName: 'exonovel',
      },
    });
  }

  const inferenceSpecs: Array<{
    provider: string;
    label: string;
    roleOrTier: string;
    endpointUrl: string;
    vars: string[];
  }> = [
    {
      provider: 'opencode',
      label: 'OpenCode CLI / Gateway',
      roleOrTier: 'L/M/S',
      endpointUrl: 'https://opencode.ai/zen/v1',
      vars: ['OPENCODE_API_KEY', 'OPENCODE_API_KEY_1', 'OPENCODE_API_KEY_2', 'OPENCODE_API_KEY_3', 'OPENCODE_API_KEY_4', 'OPENCODE_API_KEY_5'],
    },
    {
      provider: 'nvidia_nim',
      label: 'NVIDIA NIM Inference',
      roleOrTier: 'L/M',
      endpointUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
      vars: ['NVIDIA_NIM_API_KEY', 'NVIDIA_API_KEY', 'NVIDIA_NIM_API_KEY_2', 'NVIDIA_NIM_API_KEY_3'],
    },
    {
      provider: 'openrouter',
      label: 'OpenRouter Inference',
      roleOrTier: 'L/M/S',
      endpointUrl: 'https://openrouter.ai/api/v1/chat/completions',
      vars: ['OPENROUTER_API_KEY', 'OPENROUTER_API_KEY_2', 'OPENROUTER_API_KEY_3'],
    },
    {
      provider: 'google_ai_studio',
      label: 'Google AI Studio Gemini',
      roleOrTier: 'L/M',
      endpointUrl: 'https://generativelanguage.googleapis.com/v1beta',
      vars: ['GEMINI_API_KEY', 'GEMINI_API_KEY_2', 'GEMINI_API_KEY_3'],
    },
    {
      provider: 'groq',
      label: 'Groq Inference',
      roleOrTier: 'S/M',
      endpointUrl: 'https://api.groq.com/openai/v1/chat/completions',
      vars: ['GROQ_API_KEY', 'GROQ_API_KEY_2'],
    },
    {
      provider: 'cerebras',
      label: 'Cerebras Inference',
      roleOrTier: 'S/M',
      endpointUrl: 'https://api.cerebras.ai/v1/chat/completions',
      vars: ['CEREBRAS_API_KEY', 'CEREBRAS_API_KEY_2'],
    },
    {
      provider: 'mistral',
      label: 'Mistral AI Inference',
      roleOrTier: 'M',
      endpointUrl: 'https://api.mistral.ai/v1/chat/completions',
      vars: ['MISTRAL_API_KEY', 'MISTRAL_API_KEY_2'],
    },
  ];

  for (const spec of inferenceSpecs) {
    spec.vars.forEach((envVar, idx) => {
      const val = (process.env[envVar] || '').trim();
      if (!val) return;
      seeds.push({
        entryId: `inf:${spec.provider}:${envVar.toLowerCase()}`,
        serviceKind: 'inference',
        provider: spec.provider,
        label: idx === 0 ? spec.label : `${spec.label} (#${idx + 1})`,
        roleOrTier: spec.roleOrTier,
        priority: 20 + idx * 10,
        envVar,
        endpointUrl: spec.endpointUrl,
        metadata: { envVar },
      });
    });
  }

  // OpenCode built-in zero-key Zen Free channel works even without an API key
  seeds.push({
    entryId: 'inf:opencode:zen-free',
    serviceKind: 'inference',
    provider: 'opencode',
    label: 'OpenCode Zen Free (No-Key)',
    roleOrTier: 'L/M/S',
    priority: 100,
    envVar: '',
    endpointUrl: 'https://opencode.ai/zen/v1',
    metadata: { keylessFree: true },
  });

  if (process.env.BREVO_SMTP_KEY?.trim()) {
    seeds.push({
      entryId: 'email:brevo:smtp-main',
      serviceKind: 'email',
      provider: 'brevo',
      label: 'Brevo Auth SMTP Relay',
      roleOrTier: 'smtp',
      priority: 10,
      envVar: 'BREVO_SMTP_KEY',
      endpointUrl: 'smtp-relay.brevo.com:587',
      metadata: {
        username: 'b9ff03001@smtp-brevo.com',
        senderEmail: process.env.BREVO_SENDER_NOREPLY_EMAIL?.trim() || 'noreply@exosystems.net',
        senderName: process.env.BREVO_SENDER_NOREPLY_NAME?.trim() || 'Exosystems',
      },
    });
  }

  if (process.env.BREVO_API_KEY?.trim()) {
    seeds.push({
      entryId: 'email:brevo:api-main',
      serviceKind: 'email',
      provider: 'brevo',
      label: 'Brevo Transactional REST API',
      roleOrTier: 'rest',
      priority: 10,
      envVar: 'BREVO_API_KEY',
      endpointUrl: 'https://api.brevo.com/v3/smtp/email',
      metadata: { senderDomain: 'exosystems.net' },
    });
  }

  if (process.env.GOOGLE_OAUTH_CLIENT_ID?.trim()) {
    seeds.push({
      entryId: 'oauth:google:main',
      serviceKind: 'oauth',
      provider: 'google',
      label: 'Google OAuth 2.0 Web Client',
      roleOrTier: 'sso',
      priority: 10,
      envVar: 'GOOGLE_OAUTH_CLIENT_SECRET',
      endpointUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      metadata: {
        clientId: process.env.GOOGLE_OAUTH_CLIENT_ID.trim(),
        gatewayCallbackUri: 'https://exonovel.exosystems.net/api/oauth/google/callback',
      },
    });
  }

  if (process.env.GITHUB_PAT?.trim()) {
    seeds.push({
      entryId: 'repo:github:main',
      serviceKind: 'repo',
      provider: 'github',
      label: 'GitHub Repository Sync PAT',
      roleOrTier: 'rw',
      priority: 10,
      envVar: 'GITHUB_PAT',
      endpointUrl: 'https://api.github.com/repos/exonomyapp/exonovel',
      metadata: {
        envVar: 'GITHUB_PAT',
        repo: `${process.env.GITHUB_OWNER?.trim() || 'exonomyapp'}/${process.env.GITHUB_REPO?.trim() || 'exonovel'}`,
      },
    });
  }

  if (process.env.EXOFACTORY_SERVICE_TOKEN?.trim()) {
    seeds.push({
      entryId: 'hub:exofactory:bootstrap',
      serviceKind: 'hub',
      provider: 'exofactory',
      label: 'ExoFactory Service Token',
      roleOrTier: 'bootstrap',
      priority: 10,
      envVar: 'EXOFACTORY_SERVICE_TOKEN',
      endpointUrl: `${(process.env.EXOFACTORY_URL?.trim() || 'https://exofactory.exosystems.net').replace(/\/+$/, '')}/api/cms/sibling-bootstrap`,
      metadata: { envVar: 'EXOFACTORY_SERVICE_TOKEN' },
    });
  }

  return seeds;
}

const LEGACY_NEON_POOL_MIGRATIONS: Array<{
  legacyEntryId: string;
  canonicalEntryId: string;
  label: string;
  projectId: string;
  branchName: string;
  priority: number;
}> = [
  {
    legacyEntryId: 'db:neon:primary',
    canonicalEntryId: 'db-neon-eu-01',
    label: 'neon-eu-01',
    projectId: 'curly-pine-66858617',
    branchName: 'production',
    priority: 30,
  },
  {
    legacyEntryId: 'db:neon:backup',
    canonicalEntryId: 'db-neon-eu-02',
    label: 'neon-eu-02',
    projectId: 'frosty-smoke-40063762',
    branchName: 'main',
    priority: 40,
  },
];

async function migrateLegacyNeonPoolEntries(runner: QueryRunner): Promise<void> {
  const legacyIds = LEGACY_NEON_POOL_MIGRATIONS.map((m) => m.legacyEntryId);
  const legacyRes = await runner.query(
    `SELECT * FROM sync_console.provider_pool WHERE entry_id = ANY($1::text[])`,
    [legacyIds]
  );
  if (!legacyRes.rows || legacyRes.rows.length === 0) return;

  for (const migration of LEGACY_NEON_POOL_MIGRATIONS) {
    const legacyRow = legacyRes.rows.find(
      (r) => String(r.entry_id || '') === migration.legacyEntryId
    );
    if (!legacyRow) continue;

    const existingMeta =
      legacyRow.metadata &&
      typeof legacyRow.metadata === 'object' &&
      !Array.isArray(legacyRow.metadata)
        ? { ...(legacyRow.metadata as Record<string, unknown>) }
        : {};
    delete existingMeta.nodeRole;
    delete existingMeta.defaultActive;
    const mergedMeta = {
      ...existingMeta,
      managedType: 'neon',
      projectId:
        typeof existingMeta.projectId === 'string' && existingMeta.projectId.trim()
          ? existingMeta.projectId.trim()
          : migration.projectId,
      branchName:
        typeof existingMeta.branchName === 'string' && existingMeta.branchName.trim()
          ? existingMeta.branchName.trim()
          : migration.branchName,
      databaseName:
        typeof existingMeta.databaseName === 'string' && existingMeta.databaseName.trim()
          ? existingMeta.databaseName.trim()
          : 'exonovel',
    };

    const endpointUrl =
      (typeof legacyRow.endpoint_url === 'string' && legacyRow.endpoint_url.trim()) ||
      `https://console.neon.tech/app/projects/${mergedMeta.projectId}`;

    await runner.query(
      `INSERT INTO sync_console.provider_pool (
         entry_id, service_kind, provider, label, role_or_tier, priority,
         enabled, status, secret_ref, secret_preview, endpoint_url, metadata,
         usage_ratio, quota_reset_at, cooldown_until, next_probe_at,
         failure_count, last_error, last_used_at, last_success_at, last_checked_at
       )
       VALUES (
         $1, 'database', 'neon', $2, 'peer', $3,
         $4, $5, $6, $7, $8, $9::jsonb,
         $10, $11, $12, $13,
         $14, $15, $16, $17, $18
       )
       ON CONFLICT (entry_id) DO UPDATE SET
         label = EXCLUDED.label,
         role_or_tier = 'peer',
         secret_ref = COALESCE(sync_console.provider_pool.secret_ref, EXCLUDED.secret_ref),
         secret_preview = COALESCE(sync_console.provider_pool.secret_preview, EXCLUDED.secret_preview),
         endpoint_url = COALESCE(sync_console.provider_pool.endpoint_url, EXCLUDED.endpoint_url),
         metadata = EXCLUDED.metadata || sync_console.provider_pool.metadata,
         usage_ratio = COALESCE(sync_console.provider_pool.usage_ratio, EXCLUDED.usage_ratio),
         quota_reset_at = COALESCE(sync_console.provider_pool.quota_reset_at, EXCLUDED.quota_reset_at),
         updated_at = NOW()`,
      [
        migration.canonicalEntryId,
        migration.label,
        migration.priority,
        legacyRow.enabled !== false,
        String(legacyRow.status || 'healthy'),
        legacyRow.secret_ref ?? null,
        legacyRow.secret_preview ?? null,
        endpointUrl,
        JSON.stringify(mergedMeta),
        legacyRow.usage_ratio ?? null,
        legacyRow.quota_reset_at ?? null,
        legacyRow.cooldown_until ?? null,
        legacyRow.next_probe_at ?? null,
        Number(legacyRow.failure_count ?? 0),
        legacyRow.last_error ?? null,
        legacyRow.last_used_at ?? null,
        legacyRow.last_success_at ?? null,
        legacyRow.last_checked_at ?? null,
      ]
    );

    await runner.query(
      `DELETE FROM sync_console.provider_pool WHERE entry_id = $1`,
      [migration.legacyEntryId]
    );
  }
}

export async function ensureSeededProviderPool(db?: QueryRunner | null): Promise<void> {
  const runner = db ?? (await getSyncNeonPool());
  if (!runner) return;
  await ensureProviderPoolSchema(runner);
  if (seedCompleted) return;

  await migrateLegacyNeonPoolEntries(runner);

  const existingDbProjectsRes = await runner.query(
    `SELECT entry_id, metadata->>'projectId' AS project_id
     FROM sync_console.provider_pool
     WHERE service_kind = 'database' AND provider = 'neon'`
  );
  const existingDbProjects = new Map<string, string>();
  for (const row of existingDbProjectsRes.rows) {
    const pid = typeof row.project_id === 'string' ? row.project_id.trim() : '';
    if (pid) existingDbProjects.set(pid, String(row.entry_id));
  }

  const canEncrypt = hasExplicitPoolWrappingKey();
  const seeds = collectEnvSeeds();
  for (const s of seeds) {
    const seedProjectId =
      typeof s.metadata?.projectId === 'string' ? s.metadata.projectId.trim() : '';
    if (
      s.serviceKind === 'database' &&
      s.provider === 'neon' &&
      seedProjectId &&
      existingDbProjects.has(seedProjectId) &&
      existingDbProjects.get(seedProjectId) !== s.entryId
    ) {
      continue;
    }
    const rawVal = s.envVar ? (process.env[s.envVar] || '').trim() : '';
    const secretRef = rawVal && canEncrypt
      ? encryptPoolSecret(rawVal)
      : s.envVar
        ? `env:${s.envVar}`
        : null;
    const preview = maskSecretPreview(rawVal, s.envVar || null);
    await runner.query(
      `INSERT INTO sync_console.provider_pool (
         entry_id, service_kind, provider, label, role_or_tier, priority,
         enabled, status, secret_ref, secret_preview, endpoint_url, metadata
       )
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, 'healthy', $7, $8, $9, $10::jsonb)
       ON CONFLICT (entry_id) DO UPDATE SET
         secret_ref = CASE
           WHEN EXCLUDED.secret_ref LIKE 'enc:v1:%'
             AND (
               sync_console.provider_pool.secret_ref IS NULL
               OR sync_console.provider_pool.secret_ref LIKE 'env:%'
             )
           THEN EXCLUDED.secret_ref
           ELSE COALESCE(sync_console.provider_pool.secret_ref, EXCLUDED.secret_ref)
         END,
         secret_preview = COALESCE(EXCLUDED.secret_preview, sync_console.provider_pool.secret_preview),
         endpoint_url = COALESCE(sync_console.provider_pool.endpoint_url, EXCLUDED.endpoint_url),
         metadata = sync_console.provider_pool.metadata || EXCLUDED.metadata,
         updated_at = NOW()`,
      [
        s.entryId,
        s.serviceKind,
        s.provider,
        s.label,
        s.roleOrTier,
        s.priority,
        secretRef,
        preview,
        s.endpointUrl,
        JSON.stringify(s.metadata || {}),
      ]
    );
  }
  seedCompleted = true;
}

function rowToPublic(row: Record<string, unknown>): ProviderPoolEntryPublic {
  const decrypted = decryptPoolSecret(typeof row.secret_ref === 'string' ? row.secret_ref : null);
  const isoOrNull = (val: unknown): string | null => {
    if (!val) return null;
    if (val instanceof Date) return val.toISOString();
    const s = String(val);
    return s.trim() ? s : null;
  };
  return {
    entryId: String(row.entry_id || ''),
    serviceKind: (String(row.service_kind || 'inference') as PoolServiceKind),
    provider: String(row.provider || ''),
    label: String(row.label || ''),
    roleOrTier: row.role_or_tier ? String(row.role_or_tier) : null,
    priority: Number(row.priority ?? 100),
    enabled: Boolean(row.enabled),
    status: (String(row.status || 'healthy') as PoolEntryStatus),
    secretPreview:
      (row.secret_preview ? String(row.secret_preview) : null) ||
      maskSecretPreview(decrypted.secret, decrypted.envVarName),
    secretSource: decrypted.source,
    endpointUrl: row.endpoint_url ? String(row.endpoint_url) : null,
    metadata:
      row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : {},
    usageRatio:
      typeof row.usage_ratio === 'number' && Number.isFinite(row.usage_ratio)
        ? row.usage_ratio
        : null,
    quotaResetAt: isoOrNull(row.quota_reset_at),
    cooldownUntil: isoOrNull(row.cooldown_until),
    nextProbeAt: isoOrNull(row.next_probe_at),
    failureCount: Number(row.failure_count ?? 0),
    lastError: row.last_error ? String(row.last_error) : null,
    lastUsedAt: isoOrNull(row.last_used_at),
    lastSuccessAt: isoOrNull(row.last_success_at),
    lastCheckedAt: isoOrNull(row.last_checked_at),
    createdAt: isoOrNull(row.created_at) || new Date().toISOString(),
    updatedAt: isoOrNull(row.updated_at) || new Date().toISOString(),
  };
}

export async function listProviderPoolEntries(filter?: {
  serviceKind?: string;
  provider?: string;
}): Promise<ProviderPoolEntryPublic[]> {
  const db = await getSyncNeonPool();
  if (!db) return [];
  await ensureSeededProviderPool(db);

  // Release any expired rate-limit cooldowns before listing
  await db.query(
    `UPDATE sync_console.provider_pool
     SET status = 'healthy',
         cooldown_until = NULL,
         updated_at = NOW()
     WHERE status = 'rate_limited'
       AND cooldown_until IS NOT NULL
       AND cooldown_until <= NOW()`
  );

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filter?.serviceKind?.trim()) {
    params.push(filter.serviceKind.trim());
    clauses.push(`service_kind = $${params.length}`);
  }
  if (filter?.provider?.trim()) {
    params.push(filter.provider.trim());
    clauses.push(`provider = $${params.length}`);
  }
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await db.query(
    `SELECT * FROM sync_console.provider_pool
     ${whereSql}
     ORDER BY service_kind ASC, priority ASC, failure_count ASC, entry_id ASC`,
    params
  );
  return res.rows.map(rowToPublic);
}

export async function listProviderPoolEvents(limit = 50): Promise<
  Array<{
    id: number;
    entryId: string;
    eventKind: string;
    fromStatus: string | null;
    toStatus: string | null;
    detail: string | null;
    createdAt: string;
  }>
> {
  const db = await getSyncNeonPool();
  if (!db) return [];
  await ensureProviderPoolSchema(db);
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const res = await db.query(
    `SELECT id, entry_id, event_kind, from_status, to_status, detail, created_at
     FROM sync_console.provider_pool_events
     ORDER BY id DESC
     LIMIT $1`,
    [safeLimit]
  );
  return res.rows.map((r) => ({
    id: Number(r.id),
    entryId: String(r.entry_id),
    eventKind: String(r.event_kind),
    fromStatus: r.from_status ? String(r.from_status) : null,
    toStatus: r.to_status ? String(r.to_status) : null,
    detail: r.detail ? String(r.detail) : null,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}

export async function upsertProviderPoolEntry(input: {
  entryId?: string;
  serviceKind: PoolServiceKind;
  provider: string;
  label: string;
  roleOrTier?: string | null;
  priority?: number;
  enabled?: boolean;
  secretValue?: string | null;
  envVarName?: string | null;
  endpointUrl?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<ProviderPoolEntryPublic> {
  const db = await getSyncNeonPool();
  if (!db) {
    throw new Error('Active Neon PostgreSQL pool is unavailable.');
  }
  await ensureSeededProviderPool(db);

  const cleanKind = input.serviceKind;
  const cleanProvider = input.provider.trim().toLowerCase();
  const cleanLabel = input.label.trim();
  if (!cleanProvider || !cleanLabel) {
    throw new Error('Provider and label are required.');
  }

  const slug = cleanLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  const entryId =
    input.entryId?.trim() ||
    `${cleanKind.slice(0, 3)}:${cleanProvider}:${slug || crypto.randomBytes(4).toString('hex')}`;

  let secretRef: string | null = null;
  let secretPreview: string | null = null;
  if (input.envVarName?.trim()) {
    const varName = input.envVarName.trim();
    secretRef = `env:${varName}`;
    secretPreview = maskSecretPreview(process.env[varName] || '', varName);
  } else if (input.secretValue?.trim()) {
    const raw = input.secretValue.trim();
    secretRef = encryptPoolSecret(raw);
    secretPreview = maskSecretPreview(raw);
  }

  const res = await db.query(
    `INSERT INTO sync_console.provider_pool (
       entry_id, service_kind, provider, label, role_or_tier, priority,
       enabled, status, secret_ref, secret_preview, endpoint_url, metadata
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'healthy', $8, $9, $10, $11::jsonb)
     ON CONFLICT (entry_id) DO UPDATE SET
       service_kind = EXCLUDED.service_kind,
       provider = EXCLUDED.provider,
       label = EXCLUDED.label,
       role_or_tier = COALESCE(EXCLUDED.role_or_tier, sync_console.provider_pool.role_or_tier),
       priority = EXCLUDED.priority,
       enabled = EXCLUDED.enabled,
       secret_ref = COALESCE(EXCLUDED.secret_ref, sync_console.provider_pool.secret_ref),
       secret_preview = COALESCE(EXCLUDED.secret_preview, sync_console.provider_pool.secret_preview),
       endpoint_url = COALESCE(EXCLUDED.endpoint_url, sync_console.provider_pool.endpoint_url),
       metadata = sync_console.provider_pool.metadata || EXCLUDED.metadata,
       updated_at = NOW()
     RETURNING *`,
    [
      entryId,
      cleanKind,
      cleanProvider,
      cleanLabel,
      input.roleOrTier?.trim() || null,
      Number.isFinite(input.priority) ? Math.max(1, Math.min(999, Math.round(Number(input.priority)))) : 50,
      input.enabled ?? true,
      secretRef,
      secretPreview,
      input.endpointUrl?.trim() || null,
      JSON.stringify(input.metadata || {}),
    ]
  );

  await db.query(
    `INSERT INTO sync_console.provider_pool_events (entry_id, event_kind, to_status, detail)
     VALUES ($1, 'upserted', 'healthy', $2)`,
    [entryId, `${cleanKind}/${cleanProvider} registered (${cleanLabel})`]
  );

  return rowToPublic(res.rows[0]);
}

export async function removeProviderPoolEntry(entryId: string): Promise<boolean> {
  const db = await getSyncNeonPool();
  if (!db) return false;
  await ensureProviderPoolSchema(db);
  const res = await db.query(
    `DELETE FROM sync_console.provider_pool WHERE entry_id = $1`,
    [entryId.trim()]
  );
  if ((res.rowCount ?? 0) > 0) {
    await db.query(
      `INSERT INTO sync_console.provider_pool_events (entry_id, event_kind, to_status, detail)
       VALUES ($1, 'removed', 'disabled', 'Removed from unified provider pool')`,
      [entryId.trim()]
    );
    return true;
  }
  return false;
}

async function controlNeonProjectEndpoints(params: {
  apiKey: string;
  projectId: string;
  action: 'suspend' | 'start';
}): Promise<number> {
  const headers = {
    Authorization: `Bearer ${params.apiKey}`,
    Accept: 'application/json',
  };
  const listRes = await fetch(
    `https://console.neon.tech/api/v2/projects/${encodeURIComponent(params.projectId)}/endpoints`,
    { headers, signal: AbortSignal.timeout(15_000) }
  );
  if (!listRes.ok) {
    throw new Error(`Neon endpoint lookup failed (HTTP ${listRes.status}).`);
  }
  const listBody = (await listRes.json()) as {
    endpoints?: Array<{ id?: string; current_state?: string }>;
  };
  const endpoints = Array.isArray(listBody.endpoints) ? listBody.endpoints : [];
  let changed = 0;
  for (const ep of endpoints) {
    const epId = typeof ep.id === 'string' ? ep.id.trim() : '';
    if (!epId) continue;
    const state = String(ep.current_state || '').toLowerCase();
    if (params.action === 'suspend' && (state === 'idle' || state === 'suspended')) continue;
    if (params.action === 'start' && state === 'active') continue;
    const actRes = await fetch(
      `https://console.neon.tech/api/v2/projects/${encodeURIComponent(params.projectId)}/endpoints/${encodeURIComponent(epId)}/${params.action}`,
      { method: 'POST', headers, signal: AbortSignal.timeout(20_000) }
    );
    if (!actRes.ok) {
      throw new Error(`Neon endpoint ${params.action} failed (HTTP ${actRes.status}).`);
    }
    changed += 1;
  }
  return changed;
}

export async function pauseProviderPoolEntry(params: {
  entryId: string;
  scope: 'work' | 'resource';
}): Promise<ProviderPoolEntryPublic | null> {
  const db = await getSyncNeonPool();
  if (!db) {
    throw new Error('Active PostgreSQL pool is unavailable.');
  }
  await ensureSeededProviderPool(db);

  const curRes = await db.query(
    `SELECT * FROM sync_console.provider_pool WHERE entry_id = $1`,
    [params.entryId.trim()]
  );
  const current = curRes.rows[0];
  if (!current) return null;

  const serviceKind = String(current.service_kind || '') as PoolServiceKind;
  if (serviceKind !== 'database' && serviceKind !== 'inference' && serviceKind !== 'email') {
    throw new Error('Pause controls are only available for database, inference, and email pool members.');
  }

  const provider = String(current.provider || '').toLowerCase();
  const prevStatus = String(current.status || 'healthy');
  const metadata =
    current.metadata && typeof current.metadata === 'object' && !Array.isArray(current.metadata)
      ? (current.metadata as Record<string, unknown>)
      : {};

  let remotePaused = false;
  let detail = 'Paused work — skipped by pool load balancing';

  if (params.scope === 'resource') {
    if (serviceKind !== 'database' || provider !== 'neon') {
      throw new Error('Remote resource pause is currently supported only for Neon database endpoints.');
    }
    const dec = decryptPoolSecret(typeof current.secret_ref === 'string' ? current.secret_ref : null);
    const projectId =
      typeof metadata.projectId === 'string' ? metadata.projectId.trim() : '';
    if (!dec.secret || dec.secret.startsWith('postgres')) {
      throw new Error('A Neon API key is required on this entry to pause its remote compute endpoint.');
    }
    if (!projectId) {
      throw new Error('Neon projectId metadata is missing on this entry.');
    }
    const suspendedCount = await controlNeonProjectEndpoints({
      apiKey: dec.secret,
      projectId,
      action: 'suspend',
    });
    remotePaused = true;
    detail =
      suspendedCount > 0
        ? `Paused resource — suspended ${suspendedCount} Neon compute endpoint(s) and skipped in pool`
        : 'Paused resource — Neon compute endpoint was already idle/suspended; skipped in pool';
  }

  const upd = await db.query(
    `UPDATE sync_console.provider_pool
     SET enabled = FALSE,
         status = 'disabled',
         metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb,
         last_checked_at = NOW(),
         updated_at = NOW()
     WHERE entry_id = $1
     RETURNING *`,
    [
      params.entryId.trim(),
      JSON.stringify({ pauseScope: params.scope, remotePaused }),
    ]
  );

  await db.query(
    `INSERT INTO sync_console.provider_pool_events (entry_id, event_kind, from_status, to_status, detail)
     VALUES ($1, $2, $3, 'disabled', $4)`,
    [
      params.entryId.trim(),
      params.scope === 'resource' ? 'paused_resource' : 'paused_work',
      prevStatus,
      detail,
    ]
  );

  return rowToPublic(upd.rows[0]);
}

export async function resumeProviderPoolEntry(params: {
  entryId: string;
}): Promise<ProviderPoolEntryPublic | null> {
  const db = await getSyncNeonPool();
  if (!db) {
    throw new Error('Active PostgreSQL pool is unavailable.');
  }
  await ensureSeededProviderPool(db);

  const curRes = await db.query(
    `SELECT * FROM sync_console.provider_pool WHERE entry_id = $1`,
    [params.entryId.trim()]
  );
  const current = curRes.rows[0];
  if (!current) return null;

  const serviceKind = String(current.service_kind || '') as PoolServiceKind;
  const provider = String(current.provider || '').toLowerCase();
  const prevStatus = String(current.status || 'disabled');
  const metadata =
    current.metadata && typeof current.metadata === 'object' && !Array.isArray(current.metadata)
      ? (current.metadata as Record<string, unknown>)
      : {};

  let detail = 'Resumed pool participation';
  if (
    serviceKind === 'database' &&
    provider === 'neon' &&
    (metadata.pauseScope === 'resource' || metadata.remotePaused === true)
  ) {
    const dec = decryptPoolSecret(typeof current.secret_ref === 'string' ? current.secret_ref : null);
    const projectId =
      typeof metadata.projectId === 'string' ? metadata.projectId.trim() : '';
    if (dec.secret && !dec.secret.startsWith('postgres') && projectId) {
      const startedCount = await controlNeonProjectEndpoints({
        apiKey: dec.secret,
        projectId,
        action: 'start',
      });
      detail =
        startedCount > 0
          ? `Resumed resource — started ${startedCount} Neon compute endpoint(s)`
          : 'Resumed resource — Neon compute endpoint was already active';
    }
  }

  const upd = await db.query(
    `UPDATE sync_console.provider_pool
     SET enabled = TRUE,
         status = 'healthy',
         failure_count = 0,
         cooldown_until = NULL,
         next_probe_at = NULL,
         last_error = NULL,
         metadata = COALESCE(metadata, '{}'::jsonb) - 'pauseScope' - 'remotePaused',
         last_checked_at = NOW(),
         updated_at = NOW()
     WHERE entry_id = $1
     RETURNING *`,
    [params.entryId.trim()]
  );

  await db.query(
    `INSERT INTO sync_console.provider_pool_events (entry_id, event_kind, from_status, to_status, detail)
     VALUES ($1, 'resumed', $2, 'healthy', $3)`,
    [params.entryId.trim(), prevStatus, detail]
  );

  return rowToPublic(upd.rows[0]);
}

export async function acquirePoolCredential(params: {
  serviceKind: PoolServiceKind;
  provider?: string;
  excludeIds?: string[];
  allowKeylessFallback?: boolean;
}): Promise<AcquiredPoolCredential | null> {
  const db = await getSyncNeonPool();
  if (!db) return null;
  await ensureSeededProviderPool(db);

  // Re-enable any entries whose cooldown elapsed
  await db.query(
    `UPDATE sync_console.provider_pool
     SET status = 'healthy', cooldown_until = NULL, updated_at = NOW()
     WHERE status = 'rate_limited'
       AND cooldown_until IS NOT NULL
       AND cooldown_until <= NOW()`
  );

  const excludeSet = new Set(
    (params.excludeIds || []).map((id) => id.trim()).filter(Boolean)
  );

  const queryParams: unknown[] = [params.serviceKind];
  let providerClause = '';
  if (params.provider?.trim()) {
    queryParams.push(params.provider.trim().toLowerCase());
    providerClause = `AND provider = $${queryParams.length}`;
  }

  const res = await db.query(
    `SELECT * FROM sync_console.provider_pool
     WHERE service_kind = $1
       ${providerClause}
       AND enabled = TRUE
       AND status = 'healthy'
       AND (cooldown_until IS NULL OR cooldown_until <= NOW())
     ORDER BY priority ASC, failure_count ASC, COALESCE(last_used_at, '1970-01-01T00:00:00Z') ASC, entry_id ASC`,
    queryParams
  );

  for (const row of res.rows) {
    const entryId = String(row.entry_id || '');
    if (excludeSet.has(entryId)) continue;
    const dec = decryptPoolSecret(typeof row.secret_ref === 'string' ? row.secret_ref : null);
    const isKeyless = Boolean((row.metadata as Record<string, unknown> | null)?.keylessFree);
    if (!dec.secret && !isKeyless && row.secret_ref) {
      continue;
    }
    if (!dec.secret && isKeyless && params.allowKeylessFallback === false) {
      continue;
    }
    await db.query(
      `UPDATE sync_console.provider_pool SET last_used_at = NOW(), updated_at = NOW() WHERE entry_id = $1`,
      [entryId]
    );
    return {
      entryId,
      serviceKind: params.serviceKind,
      provider: String(row.provider || ''),
      label: String(row.label || ''),
      roleOrTier: row.role_or_tier ? String(row.role_or_tier) : null,
      endpointUrl: row.endpoint_url ? String(row.endpoint_url) : null,
      metadata:
        row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
          ? (row.metadata as Record<string, unknown>)
          : {},
      secret: dec.secret,
      envVarName: dec.envVarName,
    };
  }
  return null;
}

export async function reportPoolEntryOutcome(params: {
  entryId: string;
  outcome: 'ok' | 'rate_limited' | 'exhausted' | 'offline';
  reason?: string;
  cooldownSeconds?: number;
  quotaResetAt?: string | null;
  usageRatio?: number | null;
}): Promise<ProviderPoolEntryPublic | null> {
  const db = await getSyncNeonPool();
  if (!db) return null;
  await ensureSeededProviderPool(db);

  const curRes = await db.query(
    `SELECT * FROM sync_console.provider_pool WHERE entry_id = $1`,
    [params.entryId.trim()]
  );
  const current = curRes.rows[0];
  if (!current) return null;

  const prevStatus = String(current.status || 'healthy');
  const prevFailures = Number(current.failure_count ?? 0);

  if (params.outcome === 'ok') {
    const upd = await db.query(
      `UPDATE sync_console.provider_pool
       SET status = 'healthy',
           failure_count = 0,
           cooldown_until = NULL,
           next_probe_at = NULL,
           last_error = NULL,
           usage_ratio = COALESCE($2, usage_ratio),
           last_success_at = NOW(),
           last_checked_at = NOW(),
           updated_at = NOW()
       WHERE entry_id = $1
       RETURNING *`,
      [params.entryId.trim(), params.usageRatio ?? null]
    );
    if (prevStatus !== 'healthy') {
      await db.query(
        `INSERT INTO sync_console.provider_pool_events (entry_id, event_kind, from_status, to_status, detail)
         VALUES ($1, 'recovered', $2, 'healthy', $3)`,
        [params.entryId.trim(), prevStatus, params.reason || 'Recovered and passed health check']
      );
    }
    return rowToPublic(upd.rows[0]);
  }

  const nextFailures = prevFailures + 1;
  const cooldownSec =
    typeof params.cooldownSeconds === 'number' && Number.isFinite(params.cooldownSeconds)
      ? Math.max(15, Math.min(86_400, Math.round(params.cooldownSeconds)))
      : params.outcome === 'rate_limited'
        ? Math.min(1800, 60 * Math.pow(2, Math.min(4, prevFailures)))
        : Math.min(3600, 120 * Math.pow(2, Math.min(4, prevFailures)));

  const cooldownUntil =
    params.outcome === 'rate_limited'
      ? new Date(Date.now() + cooldownSec * 1000).toISOString()
      : null;

  const validResetAt =
    params.quotaResetAt && !Number.isNaN(Date.parse(params.quotaResetAt))
      ? new Date(Date.parse(params.quotaResetAt)).toISOString()
      : null;

  const nextProbeAt =
    validResetAt || new Date(Date.now() + cooldownSec * 1000).toISOString();

  const upd = await db.query(
    `UPDATE sync_console.provider_pool
     SET status = $2,
         failure_count = $3,
         cooldown_until = $4::timestamptz,
         quota_reset_at = COALESCE($5::timestamptz, quota_reset_at),
         next_probe_at = $6::timestamptz,
         last_error = $7,
         usage_ratio = COALESCE($8, usage_ratio),
         last_checked_at = NOW(),
         updated_at = NOW()
     WHERE entry_id = $1
     RETURNING *`,
    [
      params.entryId.trim(),
      params.outcome,
      nextFailures,
      cooldownUntil,
      validResetAt,
      nextProbeAt,
      params.reason || `Marked ${params.outcome}`,
      params.usageRatio ?? null,
    ]
  );

  await db.query(
    `INSERT INTO sync_console.provider_pool_events (entry_id, event_kind, from_status, to_status, detail)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      params.entryId.trim(),
      params.outcome === 'rate_limited' ? 'rate-limit-swap' : 'quarantined',
      prevStatus,
      params.outcome,
      params.reason || `Transitioned ${prevStatus} -> ${params.outcome}`,
    ]
  );

  return rowToPublic(upd.rows[0]);
}

export async function provisionSelfHostedOrManagedPeer(params: {
  label: string;
  provider: 'neon' | 'supabase' | 'postgres_self_hosted';
  dsnOrApiKey: string;
  priority?: number;
  databases?: string[];
  activeWriterUnpooledUrl?: string | null;
}): Promise<{
  ok: boolean;
  entry: ProviderPoolEntryPublic;
  steps: string[];
  pgVersionNum: number | null;
}> {
  const { Pool: PgPool } = await import('pg');
  const steps: string[] = [];
  const raw = params.dsnOrApiKey.trim();
  if (!raw) {
    throw new Error('Connection string (DSN) or Neon API key is required.');
  }

  let unpooledUrl = '';
  let neonProjectId: string | null = null;
  let neonBranchId: string | null = null;
  let neonAuthBaseUrl: string | null = null;
  const dbNames = params.databases?.length ? params.databases : ['exonovel', 'exoflow', 'exofactory'];

  if (params.provider === 'neon' && !raw.startsWith('postgres://') && !raw.startsWith('postgresql://')) {
    // Discover Neon project, branch, unpooled URI, and configure logical replication + Brevo SMTP
    const listRes = await fetch('https://console.neon.tech/api/v2/projects', {
      headers: { Authorization: `Bearer ${raw}` },
    });
    if (!listRes.ok) {
      throw new Error(`Neon API key rejected with HTTP ${listRes.status}.`);
    }
    const listJson = (await listRes.json()) as {
      projects?: Array<{
        id: string;
        name?: string;
        settings?: { enable_logical_replication?: boolean };
      }>;
    };
    const project = listJson.projects?.[0];
    if (!project) {
      throw new Error('No Neon projects found for the provided Neon API key.');
    }
    neonProjectId = project.id;
    steps.push(`Discovered Neon project ${project.id}`);

    if (!project.settings?.enable_logical_replication) {
      const patchProj = await fetch(`https://console.neon.tech/api/v2/projects/${project.id}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${raw}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ project: { settings: { enable_logical_replication: true } } }),
      });
      if (patchProj.ok) {
        steps.push('Enabled wal_level = logical on Neon project');
      }
    }

    const brRes = await fetch(`https://console.neon.tech/api/v2/projects/${project.id}/branches`, {
      headers: { Authorization: `Bearer ${raw}` },
    });
    const brJson = (await brRes.json()) as {
      branches?: Array<{ id: string; name?: string; primary?: boolean; default?: boolean }>;
    };
    const branch =
      brJson.branches?.find((b) => b.primary || b.default || b.name === 'production' || b.name === 'main') ||
      brJson.branches?.[0];
    if (!branch) {
      throw new Error(`No branch found in Neon project ${project.id}.`);
    }
    neonBranchId = branch.id;

    const dbsRes = await fetch(
      `https://console.neon.tech/api/v2/projects/${project.id}/branches/${branch.id}/databases`,
      { headers: { Authorization: `Bearer ${raw}` } }
    );
    let bootstrapDb = 'neondb';
    let existingNeonDbs: string[] = [];
    if (dbsRes.ok) {
      const dbsJson = (await dbsRes.json()) as { databases?: Array<{ name?: string; owner_name?: string }> };
      existingNeonDbs = (dbsJson.databases || []).map((d) => String(d.name || '').trim()).filter(Boolean);
      if (existingNeonDbs.includes('exonovel')) bootstrapDb = 'exonovel';
      else if (existingNeonDbs.includes('neondb')) bootstrapDb = 'neondb';
      else if (existingNeonDbs.includes('postgres')) bootstrapDb = 'postgres';
      else if (existingNeonDbs[0]) bootstrapDb = existingNeonDbs[0];
    }

    const uriRes = await fetch(
      `https://console.neon.tech/api/v2/projects/${project.id}/connection_uri?branch_id=${encodeURIComponent(
        branch.id
      )}&database_name=${encodeURIComponent(bootstrapDb)}&role_name=neondb_owner&pooled=false`,
      { headers: { Authorization: `Bearer ${raw}` } }
    );
    if (!uriRes.ok) {
      throw new Error(`Unable to resolve Neon unpooled URI for "${bootstrapDb}" (HTTP ${uriRes.status}).`);
    }
    const uriJson = (await uriRes.json()) as { uri?: string };
    unpooledUrl = (uriJson.uri || '').trim();
    if (!unpooledUrl) {
      throw new Error('Neon connection_uri API returned an empty URI.');
    }

    // Ensure logical databases exist via Neon API when missing on a fresh project
    if (dbsRes.ok) {
      const existingSet = new Set(existingNeonDbs.map((n) => n.toLowerCase()));
      for (const dbName of dbNames) {
        if (!existingSet.has(dbName.toLowerCase())) {
          const createDbRes = await fetch(
            `https://console.neon.tech/api/v2/projects/${project.id}/branches/${branch.id}/databases`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${raw}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ database: { name: dbName, owner_name: 'neondb_owner' } }),
            }
          );
          if (createDbRes.ok) {
            steps.push(`Created database "${dbName}" on Neon project ${project.id}`);
          }
        }
      }
    }

    // Configure Managed Auth Brevo SMTP & trusted domain if Auth is active on branch
    const authRes = await fetch(
      `https://console.neon.tech/api/v2/projects/${project.id}/branches/${branch.id}/auth`,
      { headers: { Authorization: `Bearer ${raw}` } }
    );
    if (authRes.ok) {
      const authJson = (await authRes.json()) as { base_url?: string };
      neonAuthBaseUrl = authJson.base_url || null;
      const smtpKey = process.env.BREVO_SMTP_KEY?.trim();
      if (smtpKey) {
        const smtpPatch = await fetch(
          `https://console.neon.tech/api/v2/projects/${project.id}/branches/${branch.id}/auth/email_provider`,
          {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${raw}`,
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
        if (smtpPatch.ok) {
          steps.push('Provisioned Brevo SMTP on Neon Auth');
        }
      }
    }
  } else {
    unpooledUrl = raw;
  }

  const sslOpt = unpooledUrl.includes('sslmode=disable') ? false : { rejectUnauthorized: true };

  // Probe PostgreSQL connectivity, PG 18 version parity, create missing logical DBs for DSN mode,
  // and configure runtime role + dblink readiness.
  const peerPool = new PgPool({
    connectionString: unpooledUrl,
    max: 1,
    connectionTimeoutMillis: 8000,
    ssl: sslOpt,
  });
  peerPool.on('error', () => {});

  let pgVersionNum: number | null = null;
  let walLevel = 'unknown';
  try {
    const verRes = await peerPool.query<{ ver_num: number; wal_level: string }>(
      `SELECT current_setting('server_version_num')::int AS ver_num,
              current_setting('wal_level') AS wal_level`
    );
    pgVersionNum = Number(verRes.rows[0]?.ver_num ?? 0);
    walLevel = String(verRes.rows[0]?.wal_level || 'unknown');
    steps.push(`Connected PostgreSQL server_version_num=${pgVersionNum}, wal_level=${walLevel}`);
    if (pgVersionNum > 0 && pgVersionNum < 180000) {
      throw new Error(
        `Peer PostgreSQL version ${pgVersionNum} is below ExoNovel baseline PostgreSQL 18 (180000).`
      );
    }

    // Ensure logical databases exist when onboarding via direct postgres:// DSN
    const existingDbsRes = await peerPool.query<{ datname: string }>(
      `SELECT datname FROM pg_database WHERE NOT datistemplate`
    );
    const existingDbs = new Set(existingDbsRes.rows.map((r) => r.datname.toLowerCase()));
    for (const dbName of dbNames) {
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(dbName)) continue;
      if (!existingDbs.has(dbName.toLowerCase())) {
        try {
          await peerPool.query(`CREATE DATABASE "${dbName}"`);
          steps.push(`Created database "${dbName}"`);
        } catch (createErr) {
          steps.push(
            `Skipped creating "${dbName}": ${createErr instanceof Error ? createErr.message : String(createErr)}`
          );
        }
      }
    }

    await peerPool.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'exonovel_app') THEN
          CREATE ROLE exonovel_app LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS;
        ELSE
          ALTER ROLE exonovel_app NOCREATEROLE NOCREATEDB NOBYPASSRLS;
        END IF;
        EXECUTE format('GRANT exonovel_app TO %I WITH SET TRUE', current_user);
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END $$;
    `);
    steps.push('Ensured exonovel_app role (WITH SET TRUE)');
  } finally {
    await peerPool.end().catch(() => {});
  }

  let localPoolTableReady = false;
  let parityVerified = false;
  for (const dbName of dbNames) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(dbName)) continue;
    let targetUrl = unpooledUrl;
    try {
      const parsed = new URL(unpooledUrl);
      parsed.pathname = `/${dbName}`;
      targetUrl = parsed.toString();
    } catch {
      continue;
    }
    const dbPool = new PgPool({
      connectionString: targetUrl,
      max: 1,
      connectionTimeoutMillis: 8000,
      ssl: sslOpt,
    });
    dbPool.on('error', () => {});
    try {
      await dbPool.query(`
        CREATE EXTENSION IF NOT EXISTS dblink;
        CREATE SCHEMA IF NOT EXISTS sync_console;
        CREATE TABLE IF NOT EXISTS sync_console._repl_peer_targets (
          target_id TEXT PRIMARY KEY,
          peer_label TEXT NOT NULL,
          unpooled_dsn TEXT NOT NULL,
          enabled BOOLEAN NOT NULL DEFAULT TRUE,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        REVOKE ALL ON sync_console._repl_peer_targets FROM PUBLIC;
        REVOKE ALL ON SCHEMA sync_console FROM PUBLIC;
      `);
      if (dbName === 'exonovel') {
        localPoolTableReady = true;
        const parityRes = await dbPool.query<{ ready: boolean }>(
          `SELECT (to_regclass('public.user_profiles') IS NOT NULL AND to_regclass('public.works') IS NOT NULL AND to_regclass('public.adr_records') IS NOT NULL) AS ready`
        );
        parityVerified = Boolean(parityRes.rows[0]?.ready);
      }
      if (params.activeWriterUnpooledUrl) {
        let targetPeerDsn = params.activeWriterUnpooledUrl;
        try {
          const p = new URL(params.activeWriterUnpooledUrl);
          p.pathname = `/${dbName}`;
          targetPeerDsn = p.toString();
        } catch {
          // keep original DSN if unparseable
        }
        await dbPool.query(
          `INSERT INTO sync_console._repl_peer_targets (target_id, peer_label, unpooled_dsn, enabled, updated_at)
           VALUES ('active_writer', $1, $2, TRUE, NOW())
           ON CONFLICT (target_id) DO UPDATE SET
             peer_label = EXCLUDED.peer_label,
             unpooled_dsn = EXCLUDED.unpooled_dsn,
             enabled = TRUE,
             updated_at = NOW()`,
          [params.label, targetPeerDsn]
        );
      }
      steps.push(`Prepared dblink and sync_console._repl_peer_targets in "${dbName}"`);
    } catch (dbErr) {
      steps.push(
        `Skipped preparing "${dbName}": ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`
      );
    } finally {
      await dbPool.end().catch(() => {});
    }
  }

  let entry: ProviderPoolEntryPublic;
  const entryMeta = {
    managedType: params.provider,
    projectId: neonProjectId,
    branchId: neonBranchId,
    pgVersionNum,
    walLevel,
    databases: dbNames,
    parityVerified,
    backfillComplete: parityVerified,
  };
  try {
    entry = await upsertProviderPoolEntry({
      serviceKind: 'database',
      provider: params.provider,
      label: params.label,
      roleOrTier: params.provider === 'postgres_self_hosted' ? 'self_hosted' : 'managed',
      priority: params.priority ?? 40,
      secretValue: raw,
      endpointUrl: neonAuthBaseUrl || null,
      metadata: entryMeta,
    });
    steps.push('Registered peer in active sync_console.provider_pool');
  } catch (poolErr) {
    const errText = poolErr instanceof Error ? poolErr.message : String(poolErr);
    steps.push(
      `Peer provisioning succeeded, but active pool database could not store the record (${errText}).`
    );
    const nowIso = new Date().toISOString();
    const slug = params.label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    entry = {
      entryId: `${params.provider}-${slug || 'peer'}`,
      serviceKind: 'database',
      provider: params.provider,
      label: params.label,
      roleOrTier: params.provider === 'postgres_self_hosted' ? 'self_hosted' : 'managed',
      priority: params.priority ?? 40,
      enabled: true,
      status: 'healthy',
      secretPreview: maskSecretPreview(raw),
      secretSource: localPoolTableReady ? 'encrypted' : 'none',
      endpointUrl: neonAuthBaseUrl || null,
      metadata: entryMeta,
      usageRatio: null,
      quotaResetAt: null,
      cooldownUntil: null,
      nextProbeAt: null,
      failureCount: 0,
      lastError: null,
      lastUsedAt: null,
      lastSuccessAt: nowIso,
      lastCheckedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  return { ok: true, entry, steps, pgVersionNum };
}

export async function probeExpiredPoolRecoveries(params?: {
  probeNeonProject?: (apiKey: string, projectId?: string | null) => Promise<{
    reachable: boolean;
    withinBudget: boolean;
    usageRatio: number | null;
    quotaResetAt: string | null;
    reason: string;
  }>;
  onDatabasePeersRecovered?: (recoveredIds: string[]) => Promise<void>;
}): Promise<{ checked: number; recovered: string[]; stillOffline: string[] }> {
  const db = await getSyncNeonPool();
  if (!db) return { checked: 0, recovered: [], stillOffline: [] };
  await ensureSeededProviderPool(db);

  const dueRes = await db.query(
    `SELECT * FROM sync_console.provider_pool
     WHERE enabled = TRUE
       AND status IN ('rate_limited', 'exhausted', 'offline')
       AND (next_probe_at IS NULL OR next_probe_at <= NOW())
     ORDER BY priority ASC`
  );

  const recovered: string[] = [];
  const recoveredDatabaseIds: string[] = [];
  const stillOffline: string[] = [];

  for (const row of dueRes.rows) {
    const entryId = String(row.entry_id || '');
    const serviceKind = String(row.service_kind || '') as PoolServiceKind;
    const provider = String(row.provider || '');
    const dec = decryptPoolSecret(typeof row.secret_ref === 'string' ? row.secret_ref : null);
    const meta =
      row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : {};

    if (String(row.status) === 'rate_limited') {
      await reportPoolEntryOutcome({ entryId, outcome: 'ok', reason: 'Cooldown elapsed' });
      recovered.push(entryId);
      if (serviceKind === 'database') recoveredDatabaseIds.push(entryId);
      continue;
    }

    if (serviceKind === 'database' && provider === 'neon' && dec.secret && params?.probeNeonProject) {
      try {
        const res = await params.probeNeonProject(
          dec.secret,
          typeof meta.projectId === 'string' ? meta.projectId : null
        );
        if (res.reachable && res.withinBudget) {
          await reportPoolEntryOutcome({
            entryId,
            outcome: 'ok',
            usageRatio: res.usageRatio,
            reason: `Neon quota reset / healthy (${res.reason})`,
          });
          recovered.push(entryId);
          recoveredDatabaseIds.push(entryId);
        } else {
          await reportPoolEntryOutcome({
            entryId,
            outcome: res.withinBudget ? 'offline' : 'exhausted',
            usageRatio: res.usageRatio,
            quotaResetAt: res.quotaResetAt,
            cooldownSeconds: 3600,
            reason: res.reason,
          });
          stillOffline.push(entryId);
        }
      } catch (err) {
        await reportPoolEntryOutcome({
          entryId,
          outcome: 'offline',
          cooldownSeconds: 1800,
          reason: err instanceof Error ? err.message : String(err),
        });
        stillOffline.push(entryId);
      }
      continue;
    }

    if (serviceKind === 'database' && dec.secret && (dec.secret.startsWith('postgres://') || dec.secret.startsWith('postgresql://'))) {
      const { Pool: PgPool } = await import('pg');
      const testPool = new PgPool({
        connectionString: dec.secret,
        max: 1,
        connectionTimeoutMillis: 4000,
        ssl: dec.secret.includes('sslmode=disable') ? false : { rejectUnauthorized: true },
      });
      testPool.on('error', () => {});
      try {
        await testPool.query('SELECT 1');
        await reportPoolEntryOutcome({ entryId, outcome: 'ok', reason: 'PostgreSQL recovery probe succeeded' });
        recovered.push(entryId);
        recoveredDatabaseIds.push(entryId);
      } catch (err) {
        await reportPoolEntryOutcome({
          entryId,
          outcome: 'offline',
          cooldownSeconds: 900,
          reason: err instanceof Error ? err.message : String(err),
        });
        stillOffline.push(entryId);
      } finally {
        await testPool.end().catch(() => {});
      }
      continue;
    }

    // Default recovery reset for non-DB cooled items whose probe time expired
    await reportPoolEntryOutcome({ entryId, outcome: 'ok', reason: 'Probe window elapsed' });
    recovered.push(entryId);
    if (serviceKind === 'database') recoveredDatabaseIds.push(entryId);
  }

  if (recoveredDatabaseIds.length > 0 && params?.onDatabasePeersRecovered) {
    await params.onDatabasePeersRecovered(recoveredDatabaseIds);
  }

  return { checked: dueRes.rows.length, recovered, stillOffline };
}

export interface RegisteredSiblingAccount {
  authorEmail: string;
  accountLabel: string | null;
  clientHost: string | null;
  lastOnboardedAt: string;
  metadata: Record<string, unknown>;
}

export async function upsertRegisteredSibling(params: {
  authorEmail: string;
  accountLabel?: string | null;
  clientHost?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<RegisteredSiblingAccount | null> {
  const email = params.authorEmail.trim().toLowerCase();
  if (!email) return null;
  const db = await getSyncNeonPool();
  if (!db) return null;
  await ensureProviderPoolSchema(db);
  const res = await db.query(
    `INSERT INTO sync_console.sibling_accounts (
       author_email, account_label, client_host, last_onboarded_at, metadata
     )
     VALUES ($1, $2, $3, NOW(), $4::jsonb)
     ON CONFLICT (author_email) DO UPDATE SET
       account_label = COALESCE(EXCLUDED.account_label, sync_console.sibling_accounts.account_label),
       client_host = COALESCE(EXCLUDED.client_host, sync_console.sibling_accounts.client_host),
       last_onboarded_at = NOW(),
       metadata = sync_console.sibling_accounts.metadata || EXCLUDED.metadata
     RETURNING *`,
    [
      email,
      params.accountLabel?.trim() || null,
      params.clientHost?.trim() || null,
      JSON.stringify(params.metadata || {}),
    ]
  );
  const r = res.rows[0];
  if (!r) return null;
  return {
    authorEmail: String(r.author_email),
    accountLabel: r.account_label ? String(r.account_label) : null,
    clientHost: r.client_host ? String(r.client_host) : null,
    lastOnboardedAt: r.last_onboarded_at instanceof Date ? r.last_onboarded_at.toISOString() : String(r.last_onboarded_at),
    metadata: r.metadata && typeof r.metadata === 'object' && !Array.isArray(r.metadata)
      ? (r.metadata as Record<string, unknown>)
      : {},
  };
}

export async function listRegisteredSiblings(): Promise<RegisteredSiblingAccount[]> {
  const db = await getSyncNeonPool();
  if (!db) return [];
  await ensureProviderPoolSchema(db);
  const res = await db.query(
    `SELECT * FROM sync_console.sibling_accounts ORDER BY last_onboarded_at DESC`
  );
  return res.rows.map((r) => ({
    authorEmail: String(r.author_email),
    accountLabel: r.account_label ? String(r.account_label) : null,
    clientHost: r.client_host ? String(r.client_host) : null,
    lastOnboardedAt: r.last_onboarded_at instanceof Date ? r.last_onboarded_at.toISOString() : String(r.last_onboarded_at),
    metadata: r.metadata && typeof r.metadata === 'object' && !Array.isArray(r.metadata)
      ? (r.metadata as Record<string, unknown>)
      : {},
  }));
}

export interface StorageHistoryPoint {
  ts: string;
  bytes: number;
}

const lastUsedTouchCache = new Map<string, number>();

export async function touchPoolEntryLastUsed(entryId: string): Promise<void> {
  const id = entryId.trim();
  if (!id) return;
  const now = Date.now();
  const prev = lastUsedTouchCache.get(id) ?? 0;
  if (now - prev < 5 * 60 * 1000) return;
  lastUsedTouchCache.set(id, now);
  try {
    const db = await getSyncNeonPool();
    if (!db) return;
    await db.query(
      `UPDATE sync_console.provider_pool SET last_used_at = NOW(), updated_at = NOW() WHERE entry_id = $1`,
      [id]
    );
  } catch {
    // Non-fatal telemetry touch
  }
}

export async function updatePoolEntryPriority(params: {
  entryId: string;
  priority?: number;
  priorityAutoTune?: boolean;
}): Promise<ProviderPoolEntryPublic | null> {
  const db = await getSyncNeonPool();
  if (!db) throw new Error('Active database unavailable.');
  await ensureProviderPoolSchema(db);
  const existingRes = await db.query(
    `SELECT * FROM sync_console.provider_pool WHERE entry_id = $1`,
    [params.entryId]
  );
  const existing = existingRes.rows[0];
  if (!existing) return null;
  const meta: Record<string, unknown> =
    existing.metadata && typeof existing.metadata === 'object' && !Array.isArray(existing.metadata)
      ? { ...(existing.metadata as Record<string, unknown>) }
      : {};
  const nextPriority =
    typeof params.priority === 'number' && Number.isFinite(params.priority)
      ? Math.max(1, Math.min(999, Math.round(params.priority)))
      : Number(existing.priority ?? 50);
  if (typeof params.priority === 'number' && Number.isFinite(params.priority)) {
    meta.basePriority = nextPriority;
    meta.priorityAdjustedReason = 'manual override';
  }
  if (typeof params.priorityAutoTune === 'boolean') {
    meta.priorityAutoTune = params.priorityAutoTune;
  }
  const res = await db.query(
    `UPDATE sync_console.provider_pool
     SET priority = $2, metadata = $3::jsonb, updated_at = NOW()
     WHERE entry_id = $1
     RETURNING *`,
    [params.entryId, nextPriority, JSON.stringify(meta)]
  );
  resetProviderPoolCache();
  await db.query(
    `INSERT INTO sync_console.provider_pool_events (entry_id, event_kind, to_status, detail)
     VALUES ($1, 'priority_updated', $2, $3)`,
    [
      params.entryId,
      String(existing.status || 'healthy'),
      `Priority set to ${nextPriority}${typeof params.priorityAutoTune === 'boolean' ? ` (auto-tune ${params.priorityAutoTune ? 'on' : 'off'})` : ''}`,
    ]
  );
  return res.rows[0] ? rowToPublic(res.rows[0]) : null;
}

function daysUntilEndOfMonth(nowMs: number): number {
  const d = new Date(nowMs);
  const monthEndMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  return Math.max(0.05, (monthEndMs - nowMs) / 86_400_000);
}

function projectStorageDaysLeftFromHistory(
  history: StorageHistoryPoint[],
  capBytes: number
): number | null {
  if (history.length < 2) return null;
  const first = history[0];
  const last = history[history.length - 1];
  const dtDays = (Date.parse(last.ts) - Date.parse(first.ts)) / 86_400_000;
  if (!Number.isFinite(dtDays) || dtDays < 0.05) return null;
  const deltaBytes = last.bytes - first.bytes;
  if (deltaBytes <= 0) return null;
  const bytesPerDay = deltaBytes / dtDays;
  if (bytesPerDay <= 0) return null;
  const remaining = Math.max(0, capBytes - last.bytes);
  return remaining / bytesPerDay;
}

/**
 * Metadata-only Neon API v2 refresh for ALL enabled Neon pool peers (zero DB wakeup),
 * maintaining timestamped storageHistory snapshots and automated priority tuning.
 */
export async function refreshAllNeonPoolStats(): Promise<{
  checked: number;
  updated: string[];
  errors: Array<{ entryId: string; error: string }>;
}> {
  const db = await getSyncNeonPool();
  if (!db) throw new Error('Active database unavailable.');
  await ensureProviderPoolSchema(db);
  const res = await db.query(
    `SELECT * FROM sync_console.provider_pool
     WHERE service_kind = 'database' AND provider = 'neon' AND enabled = TRUE
     ORDER BY priority ASC, entry_id ASC`
  );

  const updated: string[] = [];
  const errors: Array<{ entryId: string; error: string }> = [];
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const monthLeftDays = daysUntilEndOfMonth(nowMs);
  const STORAGE_CAP_BYTES = 0.5 * 1024 * 1024 * 1024;

  for (const row of res.rows) {
    const entryId = String(row.entry_id || '');
    const meta: Record<string, unknown> =
      row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? { ...(row.metadata as Record<string, unknown>) }
        : {};
    const projectId = typeof meta.projectId === 'string' ? meta.projectId.trim() : '';
    const dec = decryptPoolSecret(typeof row.secret_ref === 'string' ? row.secret_ref : null);
    const keyMatch = dec.secret?.match(/(napi_[A-Za-z0-9_-]+)/);
    const apiKey = keyMatch?.[1] || dec.secret || '';
    if (!projectId || !apiKey) continue;

    try {
      const headers = { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' };
      const projRes = await fetch(`https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}`, {
        headers,
        signal: AbortSignal.timeout(12_000),
      });
      if (!projRes.ok) {
        errors.push({ entryId, error: `Neon API HTTP ${projRes.status}` });
        continue;
      }
      const projJson = (await projRes.json()) as { project?: Record<string, unknown> };
      const p = projJson.project || {};

      const computeUsedSec = Number(p.compute_time_seconds);
      const activeTimeSec = Number(p.active_time_seconds);
      const dataTransferBytes = Number(p.data_transfer_bytes);
      const writtenDataBytes = Number(p.written_data_bytes);
      const syntheticStorageBytes = Number(p.synthetic_storage_size);
      const computeQuotaSec =
        Number.isFinite(Number(meta.computeQuotaSec)) && Number(meta.computeQuotaSec) > 0
          ? Number(meta.computeQuotaSec)
          : 360_000;
      const dataTransferLimitBytes =
        Number.isFinite(Number(meta.dataTransferLimitBytes)) && Number(meta.dataTransferLimitBytes) > 0
          ? Number(meta.dataTransferLimitBytes)
          : 5 * 1024 * 1024 * 1024;

      if (Number.isFinite(computeUsedSec)) meta.computeUsedSec = computeUsedSec;
      meta.computeQuotaSec = computeQuotaSec;
      if (Number.isFinite(activeTimeSec)) meta.activeTimeSec = activeTimeSec;
      if (Number.isFinite(dataTransferBytes)) meta.dataTransferBytes = dataTransferBytes;
      meta.dataTransferLimitBytes = dataTransferLimitBytes;
      if (Number.isFinite(writtenDataBytes)) meta.writtenDataBytes = writtenDataBytes;
      if (Number.isFinite(syntheticStorageBytes)) meta.syntheticStorageBytes = syntheticStorageBytes;
      if (typeof p.consumption_period_start === 'string') {
        meta.consumptionPeriodStart = p.consumption_period_start;
      }
      if (typeof p.consumption_period_end === 'string') {
        meta.consumptionPeriodEnd = p.consumption_period_end;
      }
      if (typeof p.region_id === 'string') meta.regionId = p.region_id;

      // Branch logical size (metadata-only REST call; zero compute wakeup)
      let logicalBytes: number | null =
        Number.isFinite(Number(meta.logicalSizeBytes)) && Number(meta.logicalSizeBytes) > 0
          ? Number(meta.logicalSizeBytes)
          : null;
      const branchesRes = await fetch(
        `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/branches`,
        { headers, signal: AbortSignal.timeout(10_000) }
      ).catch(() => null);
      if (branchesRes?.ok) {
        const bJson = (await branchesRes.json()) as {
          branches?: Array<Record<string, unknown>>;
        };
        const branches = bJson.branches || [];
        const primary =
          branches.find((b) => b.primary === true) ||
          branches.find((b) => b.default === true) ||
          branches[0];
        if (primary) {
          if (typeof primary.id === 'string') meta.branchId = primary.id;
          if (typeof primary.name === 'string') meta.branchName = primary.name;
          if (Number.isFinite(Number(primary.logical_size))) {
            logicalBytes = Number(primary.logical_size);
            meta.logicalSizeBytes = logicalBytes;
          }
        }
      }

      // Maintain timestamped organic storage history inside metadata (last 90 points)
      const curHistory: StorageHistoryPoint[] = Array.isArray(meta.storageHistory)
        ? (meta.storageHistory as unknown[])
            .filter(
              (pt): pt is StorageHistoryPoint =>
                Boolean(pt) &&
                typeof (pt as StorageHistoryPoint).ts === 'string' &&
                Number.isFinite((pt as StorageHistoryPoint).bytes)
            )
            .slice(-89)
        : [];
      const sizeNow =
        logicalBytes ??
        (Number.isFinite(syntheticStorageBytes) && syntheticStorageBytes > 0
          ? syntheticStorageBytes
          : null);
      if (sizeNow !== null && sizeNow > 0) {
        const lastPt = curHistory[curHistory.length - 1];
        const minGapMs = 60 * 60 * 1000;
        if (!lastPt || nowMs - Date.parse(lastPt.ts) >= minGapMs || lastPt.bytes !== sizeNow) {
          curHistory.push({ ts: nowIso, bytes: sizeNow });
        }
        meta.storageHistory = curHistory;
      }

      // Check endpoint state (metadata-only)
      const epsRes = await fetch(
        `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/endpoints`,
        { headers, signal: AbortSignal.timeout(10_000) }
      ).catch(() => null);
      if (epsRes?.ok) {
        const eJson = (await epsRes.json()) as { endpoints?: Array<Record<string, unknown>> };
        const ep = (eJson.endpoints || []).find((e) => e.type === 'read_write') || eJson.endpoints?.[0];
        if (ep) {
          if (typeof ep.current_state === 'string') meta.neonEndpointState = ep.current_state;
          if (typeof ep.id === 'string') meta.neonEndpointId = ep.id;
          if (typeof ep.disabled === 'boolean') meta.neonEndpointDisabled = ep.disabled;
          if (typeof ep.last_active === 'string') meta.neonEndpointLastActive = ep.last_active;
          meta.neonEndpointCheckedAt = nowIso;
        }
      }

      // Automated priority tuning based on end-of-month survival forecast
      const currentPriority = Number(row.priority ?? 50);
      const basePriority =
        Number.isFinite(Number(meta.basePriority)) && Number(meta.basePriority) > 0
          ? Number(meta.basePriority)
          : currentPriority;
      meta.basePriority = basePriority;
      const autoTune = meta.priorityAutoTune !== false;
      meta.priorityAutoTune = autoTune;

      let nextPriority = currentPriority;
      if (autoTune && String(row.status) === 'healthy') {
        const startMs =
          typeof meta.consumptionPeriodStart === 'string'
            ? Date.parse(meta.consumptionPeriodStart)
            : NaN;
        const elapsedDays = Number.isFinite(startMs)
          ? Math.max(0.25, (nowMs - startMs) / 86_400_000)
          : null;
        const computeDaysLeft =
          elapsedDays && Number.isFinite(computeUsedSec) && computeUsedSec > 0
            ? Math.max(0, computeQuotaSec - computeUsedSec) / (computeUsedSec / elapsedDays)
            : null;
        const transferDaysLeft =
          elapsedDays && Number.isFinite(dataTransferBytes) && dataTransferBytes > 0
            ? Math.max(0, dataTransferLimitBytes - dataTransferBytes) /
              (dataTransferBytes / elapsedDays)
            : null;
        const storageDaysLeft = projectStorageDaysLeftFromHistory(curHistory, STORAGE_CAP_BYTES);

        const atRiskMetrics: string[] = [];
        if (computeDaysLeft !== null && computeDaysLeft < monthLeftDays) atRiskMetrics.push('compute');
        if (transferDaysLeft !== null && transferDaysLeft < monthLeftDays) atRiskMetrics.push('transfer');
        if (storageDaysLeft !== null && storageDaysLeft < monthLeftDays) atRiskMetrics.push('storage');

        if (atRiskMetrics.length > 0) {
          nextPriority = Math.min(890, currentPriority + 10);
          meta.priorityAdjustedReason = `auto +10 (${atRiskMetrics.join(', ')} forecast < month-end)`;
        } else if (currentPriority > basePriority) {
          nextPriority = Math.max(basePriority, currentPriority - 5);
          meta.priorityAdjustedReason = `auto -5 (recovered >= month-end)`;
        }
      }

      const usageRatio =
        Number.isFinite(computeUsedSec) && computeQuotaSec > 0
          ? Math.max(0, Math.min(1, computeUsedSec / computeQuotaSec))
          : null;
      await db.query(
        `UPDATE sync_console.provider_pool
         SET metadata = $2::jsonb,
             usage_ratio = COALESCE($3, usage_ratio),
             priority = $4,
             last_checked_at = NOW(),
             updated_at = NOW()
         WHERE entry_id = $1`,
        [entryId, JSON.stringify(meta), usageRatio, nextPriority]
      );
      updated.push(entryId);
    } catch (err) {
      errors.push({
        entryId,
        error: err instanceof Error ? err.message : 'Unable to fetch Neon metadata.',
      });
    }
  }

  await refreshExoBackupHostStats(db, updated, errors);

  resetProviderPoolCache();
  return { checked: res.rows.length, updated, errors };
}

export interface HostDatabaseSizeStat {
  name: string;
  bytes: number;
}

export interface HostReplicationSlotStat {
  name: string;
  type: string;
  active: boolean;
  database: string | null;
  lagBytes: number;
}

export interface HostStatsSnapshot {
  collectedAt: string;
  source: 'pg' | 'ssh' | 'agent';
  ramUsedMb?: number;
  ramTotalMb?: number;
  diskUsedGb?: number;
  diskTotalGb?: number;
  diskPct?: number;
  connections?: number;
  maxConnections?: number;
  uptimeSec?: number;
  databases?: HostDatabaseSizeStat[];
  replicationSlots?: HostReplicationSlotStat[];
}

function parseProcMeminfo(raw: string): { ramUsedMb: number; ramTotalMb: number } | null {
  const getKb = (key: string): number | null => {
    const m = raw.match(new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm'));
    return m ? Number(m[1]) : null;
  };
  const totalKb = getKb('MemTotal');
  const availKb = getKb('MemAvailable');
  if (totalKb === null || totalKb <= 0 || availKb === null) return null;
  const totalMb = Math.round(totalKb / 1024);
  const usedMb = Math.max(0, Math.round((totalKb - availKb) / 1024));
  return { ramUsedMb: usedMb, ramTotalMb: totalMb };
}

async function execSshCommand(params: {
  host: string;
  username: string;
  privateKey: string;
  command: string;
  timeoutMs?: number;
}): Promise<string> {
  return new Promise((resolve, reject) => {
    const conn = new SshClient();
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        conn.end();
        reject(new Error('SSH stats request timed out.'));
      }
    }, params.timeoutMs ?? 12_000);

    const finish = (err: Error | null, output?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      conn.end();
      if (err) reject(err);
      else resolve(output ?? '');
    };

    conn.on('error', (err) => finish(err instanceof Error ? err : new Error(String(err))));
    conn.on('ready', () => {
      conn.exec(params.command, (err, stream) => {
        if (err) {
          finish(err);
          return;
        }
        let stdout = '';
        let stderr = '';
        stream.on('data', (chunk: Buffer) => {
          stdout += chunk.toString('utf8');
        });
        stream.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });
        stream.on('close', (code: number | null) => {
          if (code && code !== 0 && !stdout.trim()) {
            finish(new Error(stderr.trim() || `Remote command exited ${code}`));
          } else {
            finish(null, stdout);
          }
        });
      });
    });
    conn.connect({
      host: params.host,
      port: 22,
      username: params.username,
      privateKey: params.privateKey,
      readyTimeout: params.timeoutMs ?? 12_000,
    });
  });
}

function normalizePemKey(raw: string): string {
  const unescaped = raw.trim().replace(/^['"]|['"]$/g, '').replace(/\\n/g, '\n');
  if (unescaped.includes('\n')) return unescaped;
  const match = unescaped.match(/^(-----BEGIN [A-Z0-9 ]+-----)([\s\S]+?)(-----END [A-Z0-9 ]+-----)$/);
  if (!match) return unescaped;
  const [, header, bodyRaw, footer] = match;
  const body = bodyRaw.replace(/\s+/g, '');
  const lines = body.match(/.{1,64}/g) || [body];
  return `${header}\n${lines.join('\n')}\n${footer}\n`;
}

function parseSshHostFromEndpoint(endpointUrl: string | null): string | null {
  if (!endpointUrl) return null;
  try {
    const parsed = new URL(endpointUrl);
    return parsed.hostname || null;
  } catch {
    return null;
  }
}

async function collectSelfHostedStatsViaSsh(host: string, pemRaw: string): Promise<HostStatsSnapshot> {
  const dbSqlB64 = Buffer.from(
    `SELECT datname || '|' || pg_database_size(datname)::bigint FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres' ORDER BY datname;`,
    'utf8'
  ).toString('base64');
  const slotSqlB64 = Buffer.from(
    `SELECT slot_name || '|' || slot_type || '|' || active::text || '|' || COALESCE(database, '') || '|' || COALESCE(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn), 0)::bigint FROM pg_replication_slots ORDER BY slot_name;`,
    'utf8'
  ).toString('base64');
  const srvSqlB64 = Buffer.from(
    `SELECT (SELECT count(*)::int FROM pg_stat_activity) || '|' || current_setting('max_connections')::int || '|' || EXTRACT(EPOCH FROM (NOW() - pg_postmaster_start_time()))::bigint;`,
    'utf8'
  ).toString('base64');

  const cmd = [
    `echo "===MEM==="`,
    `free -m | awk '/^Mem:/ {print $2"|"$3}'`,
    `echo "===DISK==="`,
    `df -BG / | awk 'NR==2 {gsub(/G/,"",$2); gsub(/G/,"",$3); gsub(/%/,"",$5); print $2"|"$3"|"$5}'`,
    `echo "===DBS==="`,
    `echo "${dbSqlB64}" | base64 -d | su - postgres -c "psql -At" 2>/dev/null || true`,
    `echo "===SLOTS==="`,
    `echo "${slotSqlB64}" | base64 -d | su - postgres -c "psql -At" 2>/dev/null || true`,
    `echo "===SRV==="`,
    `echo "${srvSqlB64}" | base64 -d | su - postgres -c "psql -At" 2>/dev/null || true`,
  ].join('\n');

  const out = await execSshCommand({
    host,
    username: 'root',
    privateKey: normalizePemKey(pemRaw),
    command: cmd,
    timeoutMs: 12_000,
  });

  const sections: Record<string, string[]> = {};
  let current = '';
  for (const rawLine of out.split(/\r?\n/)) {
    const line = rawLine.trim();
    const m = line.match(/^===([A-Z]+)===$/);
    if (m) {
      current = m[1];
      sections[current] = [];
      continue;
    }
    if (current && line) {
      sections[current].push(line);
    }
  }

  let ramTotalMb: number | undefined;
  let ramUsedMb: number | undefined;
  const memLine = sections.MEM?.[0];
  if (memLine) {
    const [t, u] = memLine.split('|').map(Number);
    if (Number.isFinite(t) && t > 0 && Number.isFinite(u) && u >= 0) {
      ramTotalMb = t;
      ramUsedMb = u;
    }
  }

  let diskTotalGb: number | undefined;
  let diskUsedGb: number | undefined;
  let diskPct: number | undefined;
  const diskLine = sections.DISK?.[0];
  if (diskLine) {
    const [t, u, p] = diskLine.split('|').map(Number);
    if (Number.isFinite(t) && t > 0 && Number.isFinite(u) && u >= 0) {
      diskTotalGb = t;
      diskUsedGb = u;
      if (Number.isFinite(p)) diskPct = p;
    }
  }

  const databases: HostDatabaseSizeStat[] = (sections.DBS || [])
    .map((line) => {
      const [name, b] = line.split('|');
      return name ? { name, bytes: Number(b) || 0 } : null;
    })
    .filter((d): d is HostDatabaseSizeStat => Boolean(d));

  const replicationSlots: HostReplicationSlotStat[] = (sections.SLOTS || [])
    .map((line) => {
      const [name, type, activeStr, database, lag] = line.split('|');
      return name
        ? {
            name,
            type: type || 'logical',
            active: activeStr === 't' || activeStr === 'true',
            database: database || null,
            lagBytes: Number(lag) || 0,
          }
        : null;
    })
    .filter((s): s is HostReplicationSlotStat => Boolean(s));

  let connections: number | undefined;
  let maxConnections: number | undefined;
  let uptimeSec: number | undefined;
  const srvLine = sections.SRV?.[0];
  if (srvLine) {
    const [c, mc, up] = srvLine.split('|').map(Number);
    if (Number.isFinite(c)) connections = c;
    if (Number.isFinite(mc)) maxConnections = mc;
    if (Number.isFinite(up)) uptimeSec = up;
  }

  return {
    collectedAt: new Date().toISOString(),
    source: 'ssh',
    ramUsedMb,
    ramTotalMb,
    diskUsedGb,
    diskTotalGb,
    diskPct,
    connections,
    maxConnections,
    uptimeSec,
    databases,
    replicationSlots,
  };
}

async function refreshExoBackupHostStats(
  db: Pool,
  updated: string[],
  errors: Array<{ entryId: string; error: string }>
): Promise<void> {
  const res = await db.query(
    `SELECT entry_id, secret_ref, endpoint_url, metadata FROM sync_console.provider_pool
     WHERE service_kind = 'database' AND provider IN ('postgresql', 'postgres_self_hosted') AND enabled = TRUE
     ORDER BY priority ASC, entry_id ASC`
  );
  const alibabaPem = process.env.ALIBABA_PEM?.trim() || '';

  for (const row of res.rows) {
    const entryId = String(row.entry_id || '');
    const meta: Record<string, unknown> =
      row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? { ...(row.metadata as Record<string, unknown>) }
        : {};
    const dec = decryptPoolSecret(typeof row.secret_ref === 'string' ? row.secret_ref : null);
    const dsn = dec.secret?.trim() || '';
    const host = parseSshHostFromEndpoint(
      typeof row.endpoint_url === 'string' ? row.endpoint_url : null
    );

    if ((!dsn || (!dsn.startsWith('postgres://') && !dsn.startsWith('postgresql://'))) && host && alibabaPem) {
      try {
        const hostStats = await collectSelfHostedStatsViaSsh(host, alibabaPem);
        meta.hostStats = hostStats;
        await db.query(
          `UPDATE sync_console.provider_pool
           SET metadata = $2::jsonb, last_checked_at = NOW(), updated_at = NOW()
           WHERE entry_id = $1`,
          [entryId, JSON.stringify(meta)]
        );
        updated.push(entryId);
      } catch (err) {
        errors.push({
          entryId,
          error: err instanceof Error ? err.message : 'Unable to fetch ExoBackup host stats via SSH.',
        });
      }
      continue;
    }

    if (!dsn || (!dsn.startsWith('postgres://') && !dsn.startsWith('postgresql://'))) {
      continue;
    }
    const prevHostStats: Partial<HostStatsSnapshot> =
      meta.hostStats && typeof meta.hostStats === 'object' && !Array.isArray(meta.hostStats)
        ? (meta.hostStats as Partial<HostStatsSnapshot>)
        : {};

    const pgPool = new Pool({
      connectionString: dsn,
      max: 1,
      connectionTimeoutMillis: 8_000,
      idleTimeoutMillis: 2_000,
      ssl: dsn.includes('sslmode=disable') ? false : { rejectUnauthorized: false },
    });
    try {
      const [dbSizesRes, slotsRes, srvRes] = await Promise.all([
        pgPool.query(
          `SELECT datname, pg_database_size(datname)::bigint AS bytes
           FROM pg_database
           WHERE NOT datistemplate AND datname <> 'postgres'
           ORDER BY datname`
        ),
        pgPool
          .query(
            `SELECT slot_name, slot_type, active, database,
                    COALESCE(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn), 0)::bigint AS lag_bytes
             FROM pg_replication_slots
             ORDER BY slot_name`
          )
          .catch(() => ({ rows: [] as Record<string, unknown>[] })),
        pgPool.query(
          `SELECT (SELECT count(*)::int FROM pg_stat_activity) AS connections,
                  current_setting('max_connections')::int AS max_connections,
                  EXTRACT(EPOCH FROM (NOW() - pg_postmaster_start_time()))::bigint AS uptime_sec`
        ),
      ]);
      let memParsed: { ramUsedMb: number; ramTotalMb: number } | null = null;
      try {
        const memRes = await pgPool.query(`SELECT pg_read_file('/proc/meminfo', 0, 1024) AS txt`);
        const txt = typeof memRes.rows[0]?.txt === 'string' ? memRes.rows[0].txt : '';
        memParsed = parseProcMeminfo(txt);
      } catch {
        memParsed = null;
      }

      const databases: HostDatabaseSizeStat[] = dbSizesRes.rows.map((r) => ({
        name: String(r.datname),
        bytes: Number(r.bytes) || 0,
      }));
      const replicationSlots: HostReplicationSlotStat[] = slotsRes.rows.map((r) => ({
        name: String(r.slot_name),
        type: String(r.slot_type || 'logical'),
        active: Boolean(r.active),
        database: typeof r.database === 'string' ? r.database : null,
        lagBytes: Number(r.lag_bytes) || 0,
      }));
      const srv = srvRes.rows[0] || {};
      const hostStats: HostStatsSnapshot = {
        collectedAt: new Date().toISOString(),
        source: 'pg',
        ...(memParsed ?? {
          ...(typeof prevHostStats.ramUsedMb === 'number' ? { ramUsedMb: prevHostStats.ramUsedMb } : {}),
          ...(typeof prevHostStats.ramTotalMb === 'number' ? { ramTotalMb: prevHostStats.ramTotalMb } : {}),
        }),
        ...(typeof prevHostStats.diskUsedGb === 'number' ? { diskUsedGb: prevHostStats.diskUsedGb } : {}),
        ...(typeof prevHostStats.diskTotalGb === 'number' ? { diskTotalGb: prevHostStats.diskTotalGb } : {}),
        ...(typeof prevHostStats.diskPct === 'number' ? { diskPct: prevHostStats.diskPct } : {}),
        connections: Number.isFinite(Number(srv.connections)) ? Number(srv.connections) : undefined,
        maxConnections: Number.isFinite(Number(srv.max_connections))
          ? Number(srv.max_connections)
          : undefined,
        uptimeSec: Number.isFinite(Number(srv.uptime_sec)) ? Number(srv.uptime_sec) : undefined,
        databases,
        replicationSlots,
      };
      meta.hostStats = hostStats;
      await db.query(
        `UPDATE sync_console.provider_pool
         SET metadata = $2::jsonb, last_checked_at = NOW(), updated_at = NOW()
         WHERE entry_id = $1`,
        [entryId, JSON.stringify(meta)]
      );
      updated.push(entryId);
    } catch (err) {
      errors.push({
        entryId,
        error: err instanceof Error ? err.message : 'Unable to fetch PostgreSQL host stats.',
      });
    } finally {
      await pgPool.end().catch(() => {});
    }
  }
}

export async function clearPoolEntryStorageHistory(
  entryId: string
): Promise<ProviderPoolEntryPublic | null> {
  const db = await getSyncNeonPool();
  if (!db) throw new Error('Active database unavailable.');
  await ensureProviderPoolSchema(db);
  const existingRes = await db.query(
    `SELECT * FROM sync_console.provider_pool WHERE entry_id = $1`,
    [entryId]
  );
  const existing = existingRes.rows[0];
  if (!existing) return null;
  const meta: Record<string, unknown> =
    existing.metadata && typeof existing.metadata === 'object' && !Array.isArray(existing.metadata)
      ? { ...(existing.metadata as Record<string, unknown>) }
      : {};
  delete meta.storageHistory;
  meta.storageBaselineResetAt = new Date().toISOString();
  const res = await db.query(
    `UPDATE sync_console.provider_pool
     SET metadata = $2::jsonb, updated_at = NOW()
     WHERE entry_id = $1
     RETURNING *`,
    [entryId, JSON.stringify(meta)]
  );
  resetProviderPoolCache();
  await db.query(
    `INSERT INTO sync_console.provider_pool_events (entry_id, event_kind, to_status, detail)
     VALUES ($1, 'storage_history_cleared', $2, $3)`,
    [entryId, String(existing.status || 'healthy'), 'Saved storage size readings cleared by operator']
  );
  return res.rows[0] ? rowToPublic(res.rows[0]) : null;
}

export interface RepoDomainInfo {
  repoId: string;
  repoSlug: string;
  repoUrl: string;
  createdAt: string;
  createdBy: string | null;
}

/**
 * Ensures sync_console.repo_domains and additive repo_id FK columns exist on repo-scoped tables
 * without disrupting existing rows or queries (ADR 018 Section 4).
 */
export async function ensureRepoDomainSchema(): Promise<RepoDomainInfo | null> {
  const db = await getSyncNeonPool();
  if (!db) return null;
  await db.query(`CREATE SCHEMA IF NOT EXISTS sync_console`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS sync_console.repo_domains (
      repo_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      repo_slug TEXT UNIQUE NOT NULL,
      repo_url TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by TEXT
    );
  `);
  const slug = process.env.SYNC_CONSOLE_SETTINGS_SCOPE?.trim() || 'exonomyapp/exonovel';
  const repoUrl = `https://github.com/${slug}`;
  const seeded = await db.query(
    `INSERT INTO sync_console.repo_domains (repo_slug, repo_url, created_by)
     VALUES ($1, $2, 'system')
     ON CONFLICT (repo_slug) DO UPDATE SET repo_url = EXCLUDED.repo_url
     RETURNING repo_id, repo_slug, repo_url, created_at, created_by`,
    [slug, repoUrl]
  );
  const r = seeded.rows[0];
  if (!r) return null;
  const repoId = String(r.repo_id);

  // Additive repo_id column + index on existing repo-scoped tables (global tables stay untouched)
  const scopedTables = [
    'baselines',
    'file_leases',
    'session_events',
    'memory_op_events',
    'lessons',
    'opencode_sessions',
  ];
  for (const tbl of scopedTables) {
    try {
      const exists = await db.query(
        `SELECT 1 FROM information_schema.tables WHERE table_schema = 'sync_console' AND table_name = $1`,
        [tbl]
      );
      if (exists.rowCount && exists.rowCount > 0) {
        await db.query(
          `ALTER TABLE sync_console.${tbl} ADD COLUMN IF NOT EXISTS repo_id UUID REFERENCES sync_console.repo_domains(repo_id) ON DELETE CASCADE`
        );
        await db.query(
          `UPDATE sync_console.${tbl} SET repo_id = $1::uuid WHERE repo_id IS NULL`,
          [repoId]
        );
        await db.query(
          `CREATE INDEX IF NOT EXISTS ${tbl}_repo_id_idx ON sync_console.${tbl} (repo_id)`
        );
      }
    } catch {
      // Non-fatal if a table is owned by a different role or not yet created
    }
  }

  return {
    repoId,
    repoSlug: String(r.repo_slug),
    repoUrl: String(r.repo_url),
    createdAt:
      r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    createdBy: r.created_by ? String(r.created_by) : null,
  };
}

