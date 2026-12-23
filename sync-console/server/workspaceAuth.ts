import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

const WORKSPACE_SIGNING_KEY_FILE = path.join(
  process.cwd(),
  '.aistudio',
  '.ws-signing.key'
);
const SESSION_COOKIE_NAME = 'ws_sync_session';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days
const SYNC_REQUESTED_WITH = 'workspace-sync';

let cachedSigningKey: Buffer | null = null;

function getGithubPat(): string {
  return (process.env.GITHUB_PAT || '').trim();
}

export function resetWorkspaceAuthCache(): void {
  cachedSigningKey = null;
}

export function isPostgresConfigured(): boolean {
  return Boolean(
    process.env.DATABASE_URL?.trim() ||
      process.env.DATABASE_URL_UNPOOLED?.trim() ||
      process.env.DBOS_SYSTEM_DATABASE_URL?.trim() ||
      process.env.NEON_API_KEY?.trim() ||
      process.env.DATABASE_URL_BACKUP?.trim() ||
      process.env.DATABASE_URL_BACKUP_UNPOOLED?.trim() ||
      process.env.DBOS_SYSTEM_DATABASE_URL_BACKUP?.trim() ||
      process.env.NEON_API_KEY_BACKUP?.trim()
  );
}

export function isWorkspaceOnboardingNeeded(): boolean {
  const hasDb = isPostgresConfigured();
  const hasGithub = Boolean(getGithubPat());
  return !hasDb || !hasGithub;
}

export function getResolvedWorkspaceAuthorEmail(): string {
  return (
    process.env.EXONOVEL_SESSION_AUTHOR?.trim() ||
    process.env.GIT_AUTHOR_EMAIL?.trim() ||
    process.env.ADMIN_EMAIL?.trim() ||
    ''
  ).toLowerCase();
}

export function getWorkspaceHubUrl(): string {
  return (
    process.env.EXOFACTORY_URL?.trim() ||
    'https://exofactory.exosystems.net'
  ).replace(/\/+$/, '');
}

function getOrCreateLocalSigningSecret(): string {
  try {
    if (fs.existsSync(WORKSPACE_SIGNING_KEY_FILE)) {
      const existing = fs.readFileSync(WORKSPACE_SIGNING_KEY_FILE, 'utf8').trim();
      if (existing.length >= 32) {
        return existing;
      }
    }
    const dir = path.dirname(WORKSPACE_SIGNING_KEY_FILE);
    fs.mkdirSync(dir, { recursive: true });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(WORKSPACE_SIGNING_KEY_FILE, `${generated}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

function getSessionSigningKey(): Buffer {
  if (cachedSigningKey) {
    return cachedSigningKey;
  }
  const explicitSecret =
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.SESSION_SIGNING_SECRET?.trim() ||
    process.env.EXO_POOL_KEY?.trim() ||
    process.env.DID_KEY_ENCRYPTION_SECRET?.trim() ||
    getGithubPat();
  if (explicitSecret) {
    cachedSigningKey = crypto.scryptSync(
      explicitSecret,
      'ws-sync-session-explicit-v3',
      32
    );
    return cachedSigningKey;
  }

  const persistedSecret = getOrCreateLocalSigningSecret();
  cachedSigningKey = crypto.scryptSync(
    persistedSecret,
    'ws-sync-session-local-v3',
    32
  );
  return cachedSigningKey;
}

export function isLoopbackHost(host: string): boolean {
  const lower = host.trim().toLowerCase();
  return (
    lower.startsWith('localhost:') ||
    lower === 'localhost' ||
    lower.startsWith('127.0.0.1:') ||
    lower === '127.0.0.1' ||
    lower.startsWith('[::1]:') ||
    lower === '[::1]'
  );
}

export function isAiStudioPreviewHost(host: string): boolean {
  const hostname = host.trim().toLowerCase().split(':')[0];
  return /^ais-(dev|pre)-[a-z0-9-]+(\.[a-z0-9-]+)*\.run\.app$/.test(hostname);
}

export function getAllowedAiStudioHosts(): Set<string> {
  const hosts = new Set<string>();
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      const parsed = new URL(appUrl);
      const h = parsed.host.toLowerCase();
      hosts.add(h);
      if (h.startsWith('ais-dev-')) {
        hosts.add(h.replace(/^ais-dev-/, 'ais-pre-'));
      } else if (h.startsWith('ais-pre-')) {
        hosts.add(h.replace(/^ais-pre-/, 'ais-dev-'));
      }
    } catch {
      // Ignore malformed APP_URL
    }
  }
  return hosts;
}

export function isAiStudioRequestAllowed(req: Request): boolean {
  const rawHost = (req.headers['x-forwarded-host'] || req.headers.host || '')
    .toString()
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (!rawHost) return false;
  if (isLoopbackHost(rawHost)) return true;

  const configuredHosts = getAllowedAiStudioHosts();
  if (configuredHosts.size > 0) {
    return configuredHosts.has(rawHost);
  }

  return isAiStudioPreviewHost(rawHost);
}

export function requireAiStudioEnvironment(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (isAiStudioRequestAllowed(req)) {
    next();
    return;
  }

  if (req.path.startsWith('/api/')) {
    res.status(403).json({
      error: 'Sync Console is restricted to AI Studio preview workspaces.',
      aiStudioRestricted: true,
    });
    return;
  }

  res
    .status(403)
    .type('html')
    .send(
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Access Restricted</title></head><body style="font-family:system-ui,sans-serif;background:#111317;color:#eceef2;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px"><div style="max-width:440px;border:1px solid #262b36;border-radius:10px;padding:24px;background:#171a21"><h1 style="margin:0 0 8px;font-size:18px">AI Studio Access Only</h1><p style="margin:0;color:#9ca3af;font-size:14px;line-height:1.5">Sync Console runs exclusively inside AI Studio preview workspaces and cannot be accessed from external public hosts.</p></div></body></html>'
    );
}

export function issueWorkspaceSessionToken(): string {
  const payload = {
    sub: 'workspace-admin',
    iat: Date.now(),
    exp: Date.now() + SESSION_MAX_AGE_SECONDS * 1000,
    nonce: crypto.randomBytes(8).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(encoded)
    .digest('base64url');
  return `ws.${encoded}.${sig}`;
}

export function verifyWorkspaceSessionToken(token: string): boolean {
  if (!token.startsWith('ws.')) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [, encoded, sig] = parts;
  if (!encoded || !sig) return false;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return false;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return false;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as { sub?: string; exp?: number };
    if (parsed.sub !== 'workspace-admin') return false;
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return false;
    return true;
  } catch {
    return false;
  }
}

export function extractWorkspaceCookieToken(req: Request): string {
  const rawCookie = req.headers.cookie || '';
  if (!rawCookie) return '';
  for (const part of rawCookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === SESSION_COOKIE_NAME) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return '';
}

export function setWorkspaceSessionCookie(
  req: Request,
  res: Response,
  token: string
): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    Boolean(process.env.APP_URL?.startsWith('https://'));
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    'HttpOnly',
  ];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function clearWorkspaceSessionCookie(req: Request, res: Response): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    Boolean(process.env.APP_URL?.startsWith('https://'));
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
  ];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function getRequestAllowedOrigins(req: Request): Set<string> {
  const hosts = getAllowedAiStudioHosts();
  const addHost = (val: string | undefined) => {
    if (!val) return;
    for (const part of val.split(',')) {
      const h = part.trim().toLowerCase();
      if (h) hosts.add(h);
    }
  };
  addHost(
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host']
      : undefined
  );
  addHost(typeof req.headers.host === 'string' ? req.headers.host : undefined);
  return hosts;
}

export function hasValidCsrfGuard(req: Request): boolean {
  const requestedWith = req.headers['x-requested-with'];
  if (requestedWith !== SYNC_REQUESTED_WITH && requestedWith !== 'XMLHttpRequest') {
    return false;
  }
  const origin = req.headers.origin;
  if (!origin) {
    return isAiStudioRequestAllowed(req);
  }
  try {
    const originHost = new URL(origin).host.toLowerCase();
    return getRequestAllowedOrigins(req).has(originHost);
  } catch {
    return false;
  }
}

export async function getWorkspaceAuthStatus(_req?: Request): Promise<{
  claimed: boolean;
  source: 'aistudio-workspace';
  unlocked: boolean;
  needsOnboarding: boolean;
  authorEmail: string;
  hubUrl: string;
  exofactoryAuthorized: boolean;
  exofactoryAuthCode: string | null;
  exofactoryAuthorizedAt: string | null;
}> {
  const needsOnboarding = isWorkspaceOnboardingNeeded();
  const authCode = process.env.EXOFACTORY_AUTH_CODE?.trim() || null;
  const authorizedAt = process.env.EXOFACTORY_AUTHORIZED_AT?.trim() || null;
  return {
    claimed: true,
    source: 'aistudio-workspace',
    unlocked: true,
    needsOnboarding,
    authorEmail: getResolvedWorkspaceAuthorEmail(),
    hubUrl: getWorkspaceHubUrl(),
    exofactoryAuthorized: !needsOnboarding,
    exofactoryAuthCode: authCode,
    exofactoryAuthorizedAt: authorizedAt,
  };
}

export function requireWorkspaceSession(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!isAiStudioRequestAllowed(req)) {
    res.status(403).json({
      error: 'Sync Console is restricted to AI Studio preview workspaces.',
      aiStudioRestricted: true,
    });
    return;
  }

  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const bearerToken = authHeader.slice(7).trim();
    if (!bearerToken || !verifyWorkspaceSessionToken(bearerToken)) {
      res.status(401).json({ error: 'Invalid workspace session token.' });
      return;
    }
  }

  const method = req.method.toUpperCase();
  const isMutation = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
  if (isMutation && !hasValidCsrfGuard(req)) {
    res.status(403).json({ error: 'Invalid request origin or missing sync header.' });
    return;
  }

  next();
}
