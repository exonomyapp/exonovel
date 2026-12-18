import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  clearKeepLocalAck,
  getKeepLocalAck,
  getSyncBaseSnapshot,
  getSyncRootDir,
  isRemoteAncestorIncluded,
  loadSyncBaseIndex,
  markKeepLocalAck,
  removeSyncBaseSnapshot,
  runThreeWayMergeText,
  saveSyncBaseSnapshot,
  type SyncBaseSource,
} from './syncMerge.ts';
import {
  deleteSyncBaselineInDb,
  hydrateSyncBaselinesFromDb,
  saveSyncBaselineInDb,
  upsertWorkspaceHeadInDb,
} from './neonDb.ts';
import {
  ensureGitMirrorSynced,
  findDeletedHistoryPathsGit,
  syncGitMirrorHeadRef,
} from './gitEngine.ts';
import { acquirePoolCredential } from './providerPool.ts';
import {
  listActiveFileLeases,
  recordCiCheckRunsWorkflowExecution,
  recordSyncMutationWorkflowExecution,
  resolveDefaultAuthorEmail,
  setResolvedAuthorEmail,
} from './sessionDbos.ts';

const require = createRequire(import.meta.url);
const ignoreFactory = require('ignore') as (options?: {
  ignorecase?: boolean;
  allowRelativePaths?: boolean;
}) => {
  add(patterns: string | readonly string[]): unknown;
  ignores(pathname: string): boolean;
  test(pathname: string): {
    ignored: boolean;
    unignored: boolean;
    rule?: { pattern: string; negative: boolean };
  };
};

function getGitignorePath(): string {
  return path.join(getSyncRootDir(), '.gitignore');
}

function getPendingCommitPath(): string {
  return path.join(getSyncRootDir(), '.local', 'pending-commit.json');
}

function resolveRepositoryConfig(): {
  owner: string;
  repo: string;
  baseBranch: string;
} {
  let owner = process.env.GITHUB_OWNER?.trim() || '';
  let repo = process.env.GITHUB_REPO?.trim() || '';
  const baseBranch = process.env.GITHUB_BASE_BRANCH?.trim() || 'main';

  if (!owner || !repo) {
    try {
      const gitConfigPath = path.join(getSyncRootDir(), '.git', 'config');
      if (fs.existsSync(gitConfigPath)) {
        const raw = fs.readFileSync(gitConfigPath, 'utf8');
        const m = raw.match(/github\.com[:/]([^/\s]+)\/([^/\s.]+?)(?:\.git)?\s*$/m);
        if (m?.[1] && m?.[2]) {
          owner = owner || m[1];
          repo = repo || m[2];
        }
      }
    } catch {
      // Fallback below
    }
  }

  return {
    owner: owner || 'exonomyapp',
    repo: repo || 'exonovel',
    baseBranch,
  };
}

export function getProductionSiteUrl(): string {
  return (
    process.env.PRODUCTION_SITE_URL?.trim() ||
    process.env.PUBLIC_SITE_URL?.trim() ||
    'https://exonovel.exosystems.net'
  );
}

const PRODUCTION_SITE_URL = getProductionSiteUrl();

export {
  getSyncConsoleUiPrefsFromDb as getSyncConsoleUiPrefs,
  updateSyncConsoleUiPrefsInDb as updateSyncConsoleUiPrefs,
  type SyncConsoleTheme,
  type SyncConsoleUiPrefs,
} from './neonDb.ts';

const REPO_CONFIG = resolveRepositoryConfig();
export const GITHUB_OWNER = REPO_CONFIG.owner;
export const GITHUB_REPO = REPO_CONFIG.repo;
export const GITHUB_BASE_BRANCH = REPO_CONFIG.baseBranch;
const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';

const nonAncestorRemoteCheckCache = new Set<string>();
function rememberNonAncestorCheck(key: string): void {
  if (nonAncestorRemoteCheckCache.size >= 500) {
    nonAncestorRemoteCheckCache.clear();
  }
  nonAncestorRemoteCheckCache.add(key);
}

export function invalidateNonAncestorCacheForPath(relPath: string): void {
  const normalized = normalizeRelativePath(relPath);
  if (!normalized || normalized === '*') {
    nonAncestorRemoteCheckCache.clear();
    return;
  }
  const prefix = `${normalized}|`;
  for (const key of Array.from(nonAncestorRemoteCheckCache)) {
    if (key.startsWith(prefix)) {
      nonAncestorRemoteCheckCache.delete(key);
    }
  }
}

async function persistBaselineSnapshot(
  relPath: string,
  blobSha: string,
  buffer: Buffer,
  source: SyncBaseSource,
  headSha: string | null = null
): Promise<void> {
  const normalized = normalizeRelativePath(relPath);
  saveSyncBaseSnapshot(normalized, blobSha, buffer, source, headSha);
  invalidateNonAncestorCacheForPath(normalized);
  try {
    await saveSyncBaselineInDb({
      relPath: normalized,
      blobSha,
      headSha,
      source,
      content: buffer,
    });
  } catch (err) {
    console.warn(`Unable to persist baseline in Neon for ${normalized}:`, err);
  }
}

async function removeBaselineSnapshotAndDb(relPath: string): Promise<void> {
  const normalized = normalizeRelativePath(relPath);
  removeSyncBaseSnapshot(normalized);
  invalidateNonAncestorCacheForPath(normalized);
  try {
    await deleteSyncBaselineInDb(normalized);
  } catch (err) {
    console.warn(`Unable to delete baseline in Neon for ${normalized}:`, err);
  }
}

// Permanent structural/secret boundaries that must never be walked, un-ignored, or exposed.
const HARD_PROTECTED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  'target',
  '__pycache__',
  '.aistudio',
  '.local',
  '.neon',
  '.vite',
]);

const HARD_PROTECTED_BASENAMES = new Set(['.env', '.env.local', '.DS_Store']);

// Files generated/maintained strictly outside AI Studio (e.g. Rust CI / Dependabot)
// that must never be deleted or pushed from this workspace.
const REMOTE_MANAGED_HIDDEN_FILES = new Set(['Cargo.lock']);

// Core .gitignore safety patterns that cannot be removed through the UI.
const LOCKED_GITIGNORE_PATTERNS = new Set([
  'node_modules/',
  'node_modules',
  'build/',
  'dist/',
  'coverage/',
  'target/',
  '.DS_Store',
  '*.log',
  '.env*',
  '!.env.example',
  '.neon',
  '.local/',
  'bun.lock',
]);

const CONSOLE_ROOT_FILES = new Set([
  '.env.example',
  '.gitignore',
  'AGENTS.md',
  'index.html',
  'metadata.json',
  'package-lock.json',
  'package.json',
  'server.ts',
  'tsconfig.json',
  'vite.config.ts',
  'workspace.md',
]);

const SUPERSEDED_EXACT_PATHS = new Set([
  'firebase-applet-config.json',
  'neon.ts',
  'public/assets/exonovel-google-logo.png',
]);

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ico',
  '.bmp',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.wasm',
  '.zip',
  '.tar',
  '.gz',
  '.pdf',
]);

export type SyncFileCategory = 'app' | 'console' | 'superseded';

export interface WorkspaceDiffEntry {
  path: string;
  status: 'modified' | 'added_local' | 'remote_only' | 'deleted_remote';
  category: SyncFileCategory;
  sizeBytes: number;
  remoteSizeBytes?: number;
  remoteSha?: string;
  hasBase: boolean;
  localUpdatedSinceBase: boolean;
  remoteUpdatedSinceBase: boolean;
  canPush: boolean;
  canPull: boolean;
  canDeleteRemote: boolean;
}

export interface GitignoreRuleEntry {
  pattern: string;
  locked: boolean;
  matchedCount: number;
}

export interface IgnoredFileEntry {
  path: string;
  matchedRule: string;
  ruleLocked: boolean;
  existsLocal: boolean;
  existsRemote: boolean;
  sizeBytes: number;
  remoteSha?: string;
}

export interface PreparedCommitSuggestion {
  commitMessage: string;
  branchName: string;
  prTitle: string;
  prBody: string;
  source: 'authored' | 'fallback' | 'none';
}

export interface WorkspaceDiffResult {
  headSha: string;
  files: WorkspaceDiffEntry[];
  gitignore: {
    rules: GitignoreRuleEntry[];
    ignoredFiles: IgnoredFileEntry[];
  };
  commitSuggestion: PreparedCommitSuggestion;
}

export interface DiffHunkLine {
  type: 'ctx' | 'add' | 'del';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface WorkspaceFileDiffDetail {
  path: string;
  existsLocal: boolean;
  existsRemote: boolean;
  remoteSha: string | null;
  hasBase: boolean;
  baseSha: string | null;
  remoteUpdatedSinceBase: boolean;
  isBinary: boolean;
  localSize: number;
  remoteSize: number;
  localContent: string | null;
  remoteContent: string | null;
  baseContent: string | null;
  diffHunks: DiffHunkLine[];
  diffTruncated: boolean;
  truncated: boolean;
}

export interface MergeConflictEntry {
  path: string;
  direction: 'pull' | 'push';
  reason: 'overlap' | 'remote_ahead_clean' | 'no_base' | 'binary' | 'deleted_remote';
  remoteSha: string;
  baseSha: string | null;
  isBinary: boolean;
  baseContent: string | null;
  localContent: string | null;
  remoteContent: string | null;
  suggestedContent: string | null;
}

export interface ProductionProbeItem {
  path: string;
  status: number;
  ok: boolean;
  note: string;
  latencyMs: number;
}

export interface ProductionProbeResult {
  siteUrl: string;
  checkedAt: string;
  allHealthy: boolean;
  gitSha: string | null;
  buildTime: string | null;
  results: ProductionProbeItem[];
}

export class GitHubSyncConflictError extends Error {
  conflicts: MergeConflictEntry[];
  headSha: string | null;

  constructor(
    message: string,
    options?: { conflicts?: MergeConflictEntry[]; headSha?: string | null }
  ) {
    super(message);
    this.name = 'GitHubSyncConflictError';
    this.conflicts = options?.conflicts || [];
    this.headSha = options?.headSha || null;
  }
}

function normalizeRelativePath(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\/+/, '');
}

function isHardProtectedPath(relPath: string): boolean {
  const normalized = normalizeRelativePath(relPath);
  if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
    return true;
  }
  const parts = normalized.split('/');
  if (parts[0] === '.agents' && parts.length > 1 && parts[1] !== 'skills') {
    return true;
  }
  for (const part of parts) {
    if (!part || part === '.' || part === '..') return true;
    if (HARD_PROTECTED_DIRS.has(part)) return true;
  }
  const base = parts[parts.length - 1];
  if (HARD_PROTECTED_BASENAMES.has(base)) return true;
  if (base.startsWith('.env.') && base !== '.env.example') return true;
  if (base.endsWith('.log') || base.endsWith('.pyc')) return true;
  return false;
}

function isHiddenManagedPath(relPath: string): boolean {
  return REMOTE_MANAGED_HIDDEN_FILES.has(normalizeRelativePath(relPath));
}

function isLocalUploadSkipped(relPath: string): boolean {
  const normalized = normalizeRelativePath(relPath);
  return normalized.startsWith('public/assets/aistudio/');
}

function classifyPath(relPath: string): SyncFileCategory {
  const normalized = normalizeRelativePath(relPath);
  if (
    SUPERSEDED_EXACT_PATHS.has(normalized) ||
    normalized.startsWith('public/') ||
    normalized.startsWith('server/') ||
    normalized.startsWith('src/')
  ) {
    return 'superseded';
  }
  if (
    CONSOLE_ROOT_FILES.has(normalized) ||
    normalized.startsWith('sync-console/')
  ) {
    return 'console';
  }
  return 'app';
}

function resolveSafeSyncPath(
  relPath: string
): { relPath: string; absPath: string } | null {
  if (typeof relPath !== 'string') return null;
  const trimmed = relPath.trim().replace(/\\/g, '/');
  if (
    !trimmed ||
    trimmed.startsWith('/') ||
    isHardProtectedPath(trimmed) ||
    isHiddenManagedPath(trimmed)
  ) {
    return null;
  }
  const rootDir = getSyncRootDir();
  const normalized = normalizeRelativePath(trimmed);
  const resolved = path.resolve(rootDir, normalized);
  if (!resolved.startsWith(rootDir + path.sep)) {
    return null;
  }
  return { relPath: normalized, absPath: resolved };
}

function readGitignoreLines(): { rawLines: string[]; rulePatterns: string[] } {
  const gitignorePath = getGitignorePath();
  if (!fs.existsSync(gitignorePath)) {
    return { rawLines: [], rulePatterns: [] };
  }
  const content = fs.readFileSync(gitignorePath, 'utf8');
  const rawLines = content.split(/\r?\n/);
  const rulePatterns: string[] = [];
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    rulePatterns.push(trimmed);
  }
  return { rawLines, rulePatterns };
}

function buildGitignoreMatcher() {
  const { rulePatterns } = readGitignoreLines();
  const matcher = ignoreFactory();
  if (rulePatterns.length > 0) {
    matcher.add(rulePatterns);
  }
  return { rulePatterns, matcher };
}

function sanitizeGitignorePattern(rawPattern: string): string {
  if (typeof rawPattern !== 'string') {
    throw new Error('Pattern must be a non-empty string.');
  }
  const cleaned = rawPattern.trim().replace(/\\/g, '/');
  if (
    !cleaned ||
    cleaned.length > 200 ||
    cleaned.includes('\n') ||
    cleaned.includes('\r') ||
    cleaned.includes('\0') ||
    cleaned.includes('..') ||
    cleaned.startsWith('#')
  ) {
    throw new Error('Invalid .gitignore pattern.');
  }
  return cleaned;
}

export function addGitignorePattern(rawPattern: string): { pattern: string } {
  const pattern = sanitizeGitignorePattern(rawPattern);
  const { rawLines, rulePatterns } = readGitignoreLines();

  if (rulePatterns.includes(pattern)) {
    return { pattern };
  }

  const nextLines = [...rawLines];
  while (nextLines.length > 0 && nextLines[nextLines.length - 1] === '') {
    nextLines.pop();
  }
  nextLines.push(pattern, '');
  fs.writeFileSync(getGitignorePath(), nextLines.join('\n'), 'utf8');
  return { pattern };
}

export function removeGitignorePattern(rawPattern: string): { pattern: string } {
  const pattern = sanitizeGitignorePattern(rawPattern);
  if (LOCKED_GITIGNORE_PATTERNS.has(pattern)) {
    throw new Error(`Core safety rule "${pattern}" cannot be removed.`);
  }
  const gitignorePath = getGitignorePath();
  if (!fs.existsSync(gitignorePath)) {
    throw new Error('.gitignore file does not exist.');
  }

  const { rawLines } = readGitignoreLines();
  let removed = false;
  const filtered: string[] = [];
  for (const line of rawLines) {
    if (!removed && line.trim() === pattern) {
      removed = true;
      continue;
    }
    filtered.push(line);
  }

  if (!removed) {
    throw new Error(`Rule "${pattern}" was not found in .gitignore.`);
  }

  while (filtered.length > 0 && filtered[filtered.length - 1] === '') {
    filtered.pop();
  }
  const output = filtered.length > 0 ? `${filtered.join('\n')}\n` : '';
  fs.writeFileSync(gitignorePath, output, 'utf8');
  return { pattern };
}

export function unignoreFileInGitignore(rawPath: string): {
  action: 'removed_rule' | 'added_negation';
  pattern: string;
} {
  const resolved = resolveSafeSyncPath(rawPath);
  if (!resolved) {
    throw new Error(`Protected path cannot be un-ignored: ${String(rawPath)}`);
  }
  const { matcher, rulePatterns } = buildGitignoreMatcher();
  const testResult = matcher.test(resolved.relPath);
  if (!testResult.ignored) {
    return { action: 'removed_rule', pattern: resolved.relPath };
  }

  const matchedRule = testResult.rule?.pattern || '';
  if (LOCKED_GITIGNORE_PATTERNS.has(matchedRule)) {
    throw new Error(
      `"${resolved.relPath}" is ignored by protected safety rule "${matchedRule}".`
    );
  }

  const exactCandidates = new Set([resolved.relPath, `/${resolved.relPath}`]);
  if (
    matchedRule &&
    exactCandidates.has(matchedRule) &&
    rulePatterns.includes(matchedRule)
  ) {
    removeGitignorePattern(matchedRule);
    return { action: 'removed_rule', pattern: matchedRule };
  }

  const negation = `!/${resolved.relPath}`;
  addGitignorePattern(negation);
  return { action: 'added_negation', pattern: negation };
}

let cachedPoolGitHubToken = '';

export function setCachedPoolGitHubToken(token: string | null | undefined): void {
  cachedPoolGitHubToken = (token || '').trim();
}

export function getGitHubToken(): string {
  return (process.env.GITHUB_PAT || '').trim() || cachedPoolGitHubToken;
}

export async function resolveGitHubToken(): Promise<string> {
  const envPat = (process.env.GITHUB_PAT || '').trim();
  if (envPat) {
    cachedPoolGitHubToken = envPat;
    return envPat;
  }
  try {
    const cred = await acquirePoolCredential({
      serviceKind: 'repo',
      provider: 'github',
      allowKeylessFallback: false,
    });
    if (cred?.secret) {
      cachedPoolGitHubToken = cred.secret.trim();
      return cachedPoolGitHubToken;
    }
  } catch {
    // Non-fatal fallback to cached token
  }
  return cachedPoolGitHubToken;
}

async function githubRequest<T>(
  endpoint: string,
  options: {
    method?: string;
    body?: unknown;
    token: string;
  }
): Promise<{ data: T; headers: Headers }> {
  const url = `${GITHUB_API_BASE}${endpoint}`;
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${options.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
      'User-Agent': 'Workspace-Git-Sync',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text.slice(0, 300) };
    }
  }

  if (!res.ok) {
    const msg =
      parsed &&
      typeof parsed === 'object' &&
      'message' in parsed &&
      typeof (parsed as { message?: unknown }).message === 'string'
        ? (parsed as { message: string }).message
        : `GitHub API returned status ${res.status}`;
    throw new Error(`${msg} (HTTP ${res.status})`);
  }

  return { data: parsed as T, headers: res.headers };
}

function computeGitBlobSha(buffer: Buffer): string {
  const header = Buffer.from(`blob ${buffer.length}\0`, 'utf8');
  return crypto.createHash('sha1').update(header).update(buffer).digest('hex');
}

function collectWorkspaceFiles(dir: string, prefix = ''): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (
      isHardProtectedPath(rel) ||
      isHiddenManagedPath(rel) ||
      isLocalUploadSkipped(rel)
    ) {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectWorkspaceFiles(fullPath, rel));
    } else if (entry.isFile()) {
      files.push(rel);
    }
  }
  return files;
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function next(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx]);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

function loadPendingCommitMeta(): {
  commitMessage?: string;
  branchName?: string;
  prTitle?: string;
  prBody?: string;
} | null {
  try {
    const pendingPath = getPendingCommitPath();
    if (!fs.existsSync(pendingPath)) return null;
    const raw = JSON.parse(fs.readFileSync(pendingPath, 'utf8')) as {
      commitMessage?: unknown;
      title?: unknown;
      summary?: unknown;
      branchName?: unknown;
      prTitle?: unknown;
      prBody?: unknown;
    };
    const explicitCommit =
      typeof raw?.commitMessage === 'string' && raw.commitMessage.trim()
        ? raw.commitMessage.trim()
        : '';
    const title =
      typeof raw?.title === 'string' && raw.title.trim() ? raw.title.trim() : '';
    const summary =
      typeof raw?.summary === 'string' && raw.summary.trim() ? raw.summary.trim() : '';
    const resolvedCommit =
      explicitCommit || (title && summary ? `${title}\n\n${summary}` : title || summary);

    if (resolvedCommit) {
      return {
        commitMessage: resolvedCommit,
        branchName:
          typeof raw.branchName === 'string' && raw.branchName.trim()
            ? raw.branchName.trim()
            : undefined,
        prTitle:
          (typeof raw.prTitle === 'string' && raw.prTitle.trim() ? raw.prTitle.trim() : undefined) ||
          (title || undefined),
        prBody:
          (typeof raw.prBody === 'string' && raw.prBody.trim() ? raw.prBody.trim() : undefined) ||
          (summary || undefined),
      };
    }
  } catch {
    // Ignore malformed pending commit file
  }
  return null;
}

function clearPendingCommitMeta(): void {
  try {
    const pendingPath = getPendingCommitPath();
    if (fs.existsSync(pendingPath)) {
      fs.unlinkSync(pendingPath);
    }
  } catch {
    // Ignore cleanup errors
  }
}

export function buildPreparedCommitSuggestion(
  files: WorkspaceDiffEntry[]
): PreparedCommitSuggestion {
  const authored = loadPendingCommitMeta();
  if (authored?.commitMessage) {
    return {
      commitMessage: authored.commitMessage,
      branchName:
        authored.branchName ||
        `sync/workspace-${new Date().toISOString().slice(0, 10)}`,
      prTitle: authored.prTitle || authored.commitMessage.split('\n')[0],
      prBody: authored.prBody || '',
      source: 'authored',
    };
  }

  const pushables = files.filter((f) => f.canPush);
  if (pushables.length === 0) {
    return {
      commitMessage: '',
      branchName: '',
      prTitle: '',
      prBody: '',
      source: 'none',
    };
  }

  const scopes = new Set<string>();
  for (const f of pushables) {
    if (f.path.startsWith('sync-console/')) scopes.add('sync-console');
    else if (f.path.startsWith('.github/')) scopes.add('ci');
    else if (f.path.startsWith('crates/')) scopes.add('app');
    else if (f.path.startsWith('style/')) scopes.add('style');
    else if (f.path.startsWith('docs/')) scopes.add('docs');
    else scopes.add('workspace');
  }

  const scopeLabel = Array.from(scopes).slice(0, 2).join(',');
  const shortNames = pushables
    .slice(0, 3)
    .map((f) => path.posix.basename(f.path))
    .join(', ');
  const more = pushables.length > 3 ? ` (+${pushables.length - 3} more)` : '';
  const verb = pushables.every((f) => f.path.startsWith('docs/')) ? 'docs' : 'chore';

  return {
    commitMessage: `${verb}(${scopeLabel}): update ${shortNames}${more}`,
    branchName: `sync/${Array.from(scopes)[0] || 'update'}`,
    prTitle: '',
    prBody: '',
    source: 'fallback',
  };
}

export async function probeProductionSite(): Promise<ProductionProbeResult> {
  const paths = ['/', '/api/health'];
  const results: ProductionProbeItem[] = [];
  let gitSha: string | null = null;
  let buildTime: string | null = null;

  for (const p of paths) {
    const start = Date.now();
    try {
      const probe = await fetch(`${PRODUCTION_SITE_URL}${p}`, {
        signal: AbortSignal.timeout(6000),
      });
      const latencyMs = Date.now() - start;
      let note = `${probe.status} OK`;
      let ok = probe.ok;

      if (p === '/api/health') {
        if (probe.ok) {
          const body = (await probe.json().catch(() => null)) as {
            runtime?: string;
            gitSha?: string | null;
            buildTime?: string | null;
          } | null;
          gitSha = typeof body?.gitSha === 'string' && body.gitSha.trim() ? body.gitSha.trim() : null;
          buildTime =
            typeof body?.buildTime === 'string' && body.buildTime.trim()
              ? body.buildTime.trim()
              : null;
          const shortSha = gitSha ? ` · ${gitSha.slice(0, 7)}` : '';
          note = body?.runtime
            ? `${probe.status} (${body.runtime}${shortSha})`
            : `${probe.status}${shortSha}`;
        } else {
          note = `${probe.status} Error`;
        }
      } else if (p === '/') {
        const html = probe.ok ? await probe.text().catch(() => '') : '';
        if (probe.status === 502) {
          note = '502 Bad Gateway';
          ok = false;
        } else if (!probe.ok) {
          note = `HTTP ${probe.status}`;
          ok = false;
        } else if (!html.trim() || html.includes('Bad Gateway')) {
          note = `${probe.status} (Empty/Unexpected body)`;
          ok = false;
        } else {
          note = `${probe.status} (HTML OK)`;
        }
      }

      results.push({ path: p, status: probe.status, ok, note, latencyMs });
    } catch (err) {
      results.push({
        path: p,
        status: 0,
        ok: false,
        note: err instanceof Error ? err.message : 'Network error',
        latencyMs: Date.now() - start,
      });
    }
  }

  return {
    siteUrl: PRODUCTION_SITE_URL,
    checkedAt: new Date().toISOString(),
    allHealthy: results.every((r) => r.ok),
    gitSha,
    buildTime,
    results,
  };
}

export interface GitHubOpenPull {
  number: number;
  title: string;
  state: string;
  htmlUrl: string;
  headRef: string;
  baseRef: string;
  userLogin: string;
  createdAt: string;
  mergeableState?: string;
}

export interface GitHubCheckRunSummary {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  startedAt: string | null;
  completedAt: string | null;
  outputTitle: string | null;
  outputSummary: string | null;
  outputText: string | null;
}

export interface GitHubSyncStatus {
  configured: boolean;
  repo: string;
  baseBranch: string;
  siteUrl: string;
  tokenUser: string | null;
  scopes: string[] | null;
  permissions: {
    admin: boolean;
    maintain: boolean;
    push: boolean;
    triage: boolean;
    pull: boolean;
  } | null;
  headSha: string | null;
  headMessage: string | null;
  protectedBranch: boolean | null;
  openPulls: GitHubOpenPull[];
  checkRuns: GitHubCheckRunSummary[];
  error: string | null;
}

async function probeRemoteDeletedPaths(
  token: string,
  headSha: string,
  candidatePaths: string[]
): Promise<Set<string>> {
  const deleted = new Set<string>();
  if (candidatePaths.length === 0) {
    return deleted;
  }

  await ensureGitMirrorSynced({
    owner: GITHUB_OWNER,
    repo: GITHUB_REPO,
    branch: GITHUB_BASE_BRANCH,
    token,
  }).catch(() => null);

  const gitDeleted = await findDeletedHistoryPathsGit({
    paths: candidatePaths,
    branch: GITHUB_BASE_BRANCH,
  }).catch(() => new Map());

  const restFallback: string[] = [];
  for (const relPath of candidatePaths) {
    if (gitDeleted.has(relPath)) {
      deleted.add(relPath);
    } else {
      restFallback.push(relPath);
    }
  }

  if (restFallback.length > 0) {
    await runWithConcurrency(restFallback.slice(0, 12), 4, async (relPath) => {
      try {
        const res = await githubRequest<Array<{ sha: string }>>(
          `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/commits?sha=${encodeURIComponent(
            headSha
          )}&path=${encodeURIComponent(relPath)}&per_page=1`,
          { token }
        );
        if (Array.isArray(res.data) && res.data.length > 0) {
          deleted.add(relPath);
        }
      } catch {
        // Non-fatal in offline/test environments without history mocks
      }
    });
  }

  return deleted;
}

export async function getGitHubSyncStatus(): Promise<GitHubSyncStatus> {
  const token = await resolveGitHubToken();
  const baseStatus: GitHubSyncStatus = {
    configured: Boolean(token),
    repo: `${GITHUB_OWNER}/${GITHUB_REPO}`,
    baseBranch: GITHUB_BASE_BRANCH,
    siteUrl: PRODUCTION_SITE_URL,
    tokenUser: null,
    scopes: null,
    permissions: null,
    headSha: null,
    headMessage: null,
    protectedBranch: null,
    openPulls: [],
    checkRuns: [],
    error: null,
  };

  if (!token) {
    baseStatus.error = 'GITHUB_PAT is not set in the server environment.';
    return baseStatus;
  }

  try {
    const [userRes, emailsRes, repoRes, branchRes, pullsRes, checksRes] = await Promise.all([
      githubRequest<{ login: string; email?: string | null }>('/user', { token }),
      githubRequest<Array<{ email: string; primary?: boolean; verified?: boolean }>>(
        '/user/emails',
        { token }
      ).catch(() => null),
      githubRequest<{
        permissions?: {
          admin?: boolean;
          maintain?: boolean;
          push?: boolean;
          triage?: boolean;
          pull?: boolean;
        };
      }>(`/repos/${GITHUB_OWNER}/${GITHUB_REPO}`, { token }),
      githubRequest<{
        protected: boolean;
        commit: { sha: string; commit?: { message?: string } };
      }>(`/repos/${GITHUB_OWNER}/${GITHUB_REPO}/branches/${GITHUB_BASE_BRANCH}`, {
        token,
      }),
      githubRequest<
        Array<{
          number: number;
          title: string;
          state: string;
          html_url: string;
          head: { ref: string };
          base: { ref: string };
          user?: { login?: string } | null;
          created_at: string;
        }>
      >(`/repos/${GITHUB_OWNER}/${GITHUB_REPO}/pulls?state=open&per_page=20`, {
        token,
      }),
      githubRequest<{
        check_runs?: Array<{
          id: number;
          name: string;
          status: string;
          conclusion: string | null;
          html_url: string;
          started_at: string | null;
          completed_at: string | null;
          output?: {
            title?: string | null;
            summary?: string | null;
            text?: string | null;
          } | null;
        }>;
      }>(
        `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/commits/${GITHUB_BASE_BRANCH}/check-runs?per_page=20`,
        { token }
      ).catch(() => ({ data: { check_runs: [] }, headers: new Headers() })),
    ]);

    const rawScopes = userRes.headers.get('x-oauth-scopes');
    baseStatus.tokenUser = userRes.data.login || null;
    const primaryEmail =
      emailsRes?.data?.find((e) => e.primary && e.verified)?.email ||
      emailsRes?.data?.find((e) => e.primary)?.email ||
      emailsRes?.data?.[0]?.email ||
      userRes.data.email ||
      (baseStatus.tokenUser ? `${baseStatus.tokenUser}@users.noreply.github.com` : null);
    setResolvedAuthorEmail(primaryEmail);

    baseStatus.scopes = rawScopes
      ? rawScopes
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : null;

    if (repoRes.data.permissions) {
      baseStatus.permissions = {
        admin: Boolean(repoRes.data.permissions.admin),
        maintain: Boolean(repoRes.data.permissions.maintain),
        push: Boolean(repoRes.data.permissions.push),
        triage: Boolean(repoRes.data.permissions.triage),
        pull: Boolean(repoRes.data.permissions.pull),
      };
    }

    baseStatus.headSha = branchRes.data.commit?.sha || null;
    baseStatus.headMessage =
      branchRes.data.commit?.commit?.message?.split('\n')[0] || null;
    baseStatus.protectedBranch = Boolean(branchRes.data.protected);

    baseStatus.openPulls = pullsRes.data.map((pr) => ({
      number: pr.number,
      title: pr.title,
      state: pr.state,
      htmlUrl: pr.html_url,
      headRef: pr.head?.ref || '',
      baseRef: pr.base?.ref || '',
      userLogin: pr.user?.login || 'unknown',
      createdAt: pr.created_at,
    }));

    baseStatus.checkRuns = (checksRes.data.check_runs || []).map((run) => ({
      id: run.id,
      name: run.name,
      status: run.status,
      conclusion: run.conclusion,
      htmlUrl: run.html_url,
      startedAt: run.started_at,
      completedAt: run.completed_at,
      outputTitle: run.output?.title || null,
      outputSummary: run.output?.summary || null,
      outputText: run.output?.text || null,
    }));

    if (baseStatus.headSha && baseStatus.checkRuns.length > 0) {
      void recordCiCheckRunsWorkflowExecution({
        headSha: baseStatus.headSha,
        authorEmail: primaryEmail || undefined,
        checkRuns: baseStatus.checkRuns,
      }).catch(() => {});
    }
  } catch (err) {
    baseStatus.error =
      err instanceof Error ? err.message : 'Unable to query GitHub repository status.';
  }

  return baseStatus;
}

async function fetchMainTreeSnapshot(token: string): Promise<{
  headSha: string;
  baseTreeSha: string;
  remoteBlobs: Map<string, { sha: string; size: number }>;
}> {
  const branchRes = await githubRequest<{
    commit: { sha: string; commit: { tree: { sha: string } } };
  }>(`/repos/${GITHUB_OWNER}/${GITHUB_REPO}/branches/${GITHUB_BASE_BRANCH}`, {
    token,
  });

  const headSha = branchRes.data.commit.sha;
  const baseTreeSha = branchRes.data.commit.commit.tree.sha;

  const treeRes = await githubRequest<{
    truncated: boolean;
    tree: Array<{ path: string; type: string; sha: string; size?: number }>;
  }>(`/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/trees/${baseTreeSha}?recursive=1`, {
    token,
  });

  if (treeRes.data.truncated) {
    throw new Error('Remote Git tree response was truncated by GitHub.');
  }

  const remoteBlobs = new Map<string, { sha: string; size: number }>();
  for (const item of treeRes.data.tree) {
    if (item.type === 'blob') {
      remoteBlobs.set(item.path, {
        sha: item.sha,
        size: typeof item.size === 'number' ? item.size : 0,
      });
    }
  }

  return { headSha, baseTreeSha, remoteBlobs };
}

export async function computeWorkspaceDiff(): Promise<WorkspaceDiffResult> {
  const token = await resolveGitHubToken();
  if (!token) {
    throw new Error('GITHUB_PAT is not configured on the server.');
  }

  const { headSha, remoteBlobs } = await fetchMainTreeSnapshot(token);
  const { rulePatterns, matcher } = buildGitignoreMatcher();
  let baseIndex = loadSyncBaseIndex();
  if (Object.keys(baseIndex).length === 0) {
    const restored = await hydrateSyncBaselinesFromDb().catch(() => 0);
    if (restored > 0) {
      baseIndex = loadSyncBaseIndex();
    }
  }
  const localPaths = collectWorkspaceFiles(getSyncRootDir());
  const localPathSet = new Set(localPaths);
  void upsertWorkspaceHeadInDb({ headSha, treeCount: remoteBlobs.size }).catch(() => {});

  const changed: WorkspaceDiffEntry[] = [];
  const ignoredFiles: IgnoredFileEntry[] = [];
  const matchedCounts = new Map<string, number>();
  const untrackedNoBaseEntries: Array<{
    entry: WorkspaceDiffEntry;
    relPath: string;
    localSha: string;
    category: SyncFileCategory;
  }> = [];
  const staleBaseCandidates: Array<{
    entry: WorkspaceDiffEntry;
    relPath: string;
    localSha: string;
    localContent: Buffer;
    remoteSha: string;
  }> = [];

  for (const relPath of localPaths) {
    const resolved = resolveSafeSyncPath(relPath);
    if (!resolved) continue;
    const content = fs.readFileSync(resolved.absPath);
    const ignoreTest = matcher.test(relPath);
    const remote = remoteBlobs.get(relPath);
    const baseRecord = baseIndex[relPath];

    if (ignoreTest.ignored) {
      const rulePattern = ignoreTest.rule?.pattern || '.gitignore';
      matchedCounts.set(rulePattern, (matchedCounts.get(rulePattern) || 0) + 1);
      ignoredFiles.push({
        path: relPath,
        matchedRule: rulePattern,
        ruleLocked: LOCKED_GITIGNORE_PATTERNS.has(rulePattern),
        existsLocal: true,
        existsRemote: Boolean(remote),
        sizeBytes: content.length,
        remoteSha: remote?.sha,
      });
      continue;
    }

    const localSha = computeGitBlobSha(content);
    const category = classifyPath(relPath);

    if (!remote) {
      const keepAck = getKeepLocalAck(relPath);
      const keptLocal = Boolean(keepAck && keepAck.blobSha === localSha);
      if (baseRecord) {
        const localUpdatedSinceBase = baseRecord.blobSha !== localSha;
        changed.push({
          path: relPath,
          status: 'deleted_remote',
          category,
          sizeBytes: content.length,
          hasBase: true,
          localUpdatedSinceBase,
          remoteUpdatedSinceBase: true,
          canPush: keptLocal && category !== 'superseded',
          canPull: !keptLocal,
          canDeleteRemote: false,
        });
      } else {
        const entry: WorkspaceDiffEntry = {
          path: relPath,
          status: 'added_local',
          category,
          sizeBytes: content.length,
          hasBase: false,
          localUpdatedSinceBase: true,
          remoteUpdatedSinceBase: false,
          canPush: category !== 'superseded',
          canPull: false,
          canDeleteRemote: false,
        };
        changed.push(entry);
        untrackedNoBaseEntries.push({ entry, relPath, localSha, category });
      }
    } else if (remote.sha !== localSha) {
      const hasBase = Boolean(baseRecord);
      const localUpdatedSinceBase = hasBase
        ? baseRecord!.blobSha !== localSha
        : false;
      const remoteUpdatedSinceBase = hasBase
        ? baseRecord!.blobSha !== remote.sha
        : false;
      const canPush =
        hasBase &&
        localUpdatedSinceBase &&
        !remoteUpdatedSinceBase &&
        category !== 'superseded';
      const canPull = !hasBase || remoteUpdatedSinceBase;
      const entry: WorkspaceDiffEntry = {
        path: relPath,
        status: 'modified',
        category,
        sizeBytes: content.length,
        remoteSizeBytes: remote.size,
        remoteSha: remote.sha,
        hasBase,
        localUpdatedSinceBase,
        remoteUpdatedSinceBase,
        canPush,
        canPull,
        canDeleteRemote: false,
      };
      changed.push(entry);
      if (hasBase && localUpdatedSinceBase && remoteUpdatedSinceBase) {
        staleBaseCandidates.push({
          entry,
          relPath,
          localSha,
          localContent: content,
          remoteSha: remote.sha,
        });
      }
    } else {
      if (!baseRecord || baseRecord.blobSha !== remote.sha) {
        await persistBaselineSnapshot(relPath, remote.sha, content, 'seed', headSha);
      }
      clearKeepLocalAck(relPath);
    }
  }

  if (untrackedNoBaseEntries.length > 0) {
    const confirmedDeleted = await probeRemoteDeletedPaths(
      token,
      headSha,
      untrackedNoBaseEntries.map((item) => item.relPath)
    );
    for (const item of untrackedNoBaseEntries) {
      if (!confirmedDeleted.has(item.relPath)) continue;
      const keepAck = getKeepLocalAck(item.relPath);
      const keptLocal = Boolean(keepAck && keepAck.blobSha === item.localSha);
      item.entry.status = 'deleted_remote';
      item.entry.remoteUpdatedSinceBase = true;
      item.entry.canPush = keptLocal && item.category !== 'superseded';
      item.entry.canPull = !keptLocal;
    }
  } else {
    void ensureGitMirrorSynced({
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
      branch: GITHUB_BASE_BRANCH,
      token,
    }).catch(() => null);
  }

  if (staleBaseCandidates.length > 0) {
    await runWithConcurrency(staleBaseCandidates, 4, async (cand) => {
      const baseSnapshot = getSyncBaseSnapshot(cand.relPath);
      if (!baseSnapshot || baseSnapshot.blobSha === cand.remoteSha) return;
      if (
        isBufferBinary(cand.localContent, cand.relPath) ||
        isBufferBinary(baseSnapshot.buffer, cand.relPath)
      ) {
        return;
      }
      const cacheKey = `${cand.relPath}|${baseSnapshot.blobSha}|${cand.remoteSha}|${cand.localSha}`;
      if (nonAncestorRemoteCheckCache.has(cacheKey)) {
        return;
      }
      try {
        const blobRes = await githubRequest<{ content: string; encoding: string }>(
          `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/blobs/${cand.remoteSha}`,
          { token }
        );
        const remoteBuf = Buffer.from(
          blobRes.data.content.replace(/\n/g, ''),
          blobRes.data.encoding === 'base64' ? 'base64' : 'utf8'
        );
        if (isBufferBinary(remoteBuf, cand.relPath)) {
          rememberNonAncestorCheck(cacheKey);
          return;
        }
        const included = isRemoteAncestorIncluded(
          cand.localContent.toString('utf8'),
          baseSnapshot.buffer.toString('utf8'),
          remoteBuf.toString('utf8')
        );
        if (included) {
          await persistBaselineSnapshot(cand.relPath, cand.remoteSha, remoteBuf, 'merge', headSha);
          cand.entry.remoteUpdatedSinceBase = false;
          cand.entry.canPull = false;
          cand.entry.canPush = cand.entry.category !== 'superseded';
        } else {
          rememberNonAncestorCheck(cacheKey);
        }
      } catch {
        // Non-fatal: keep conservative Both changed state if blob probe fails
      }
    });
  }

  for (const [remotePath, remote] of remoteBlobs.entries()) {
    if (isHardProtectedPath(remotePath) || isHiddenManagedPath(remotePath)) continue;
    if (localPathSet.has(remotePath)) continue;
    const baseRecord = baseIndex[remotePath];

    if (isLocalUploadSkipped(remotePath)) {
      changed.push({
        path: remotePath,
        status: 'remote_only',
        category: classifyPath(remotePath),
        sizeBytes: remote.size,
        remoteSizeBytes: remote.size,
        remoteSha: remote.sha,
        hasBase: Boolean(baseRecord),
        localUpdatedSinceBase: false,
        remoteUpdatedSinceBase: Boolean(baseRecord && baseRecord.blobSha !== remote.sha),
        canPush: false,
        canPull: false,
        canDeleteRemote: true,
      });
      continue;
    }

    const ignoreTest = matcher.test(remotePath);
    if (ignoreTest.ignored) {
      const rulePattern = ignoreTest.rule?.pattern || '.gitignore';
      matchedCounts.set(rulePattern, (matchedCounts.get(rulePattern) || 0) + 1);
      ignoredFiles.push({
        path: remotePath,
        matchedRule: rulePattern,
        ruleLocked: LOCKED_GITIGNORE_PATTERNS.has(rulePattern),
        existsLocal: false,
        existsRemote: true,
        sizeBytes: remote.size,
        remoteSha: remote.sha,
      });
      continue;
    }

    changed.push({
      path: remotePath,
      status: 'remote_only',
      category: classifyPath(remotePath),
      sizeBytes: remote.size,
      remoteSizeBytes: remote.size,
      remoteSha: remote.sha,
      hasBase: Boolean(baseRecord),
      localUpdatedSinceBase: false,
      remoteUpdatedSinceBase: Boolean(baseRecord && baseRecord.blobSha !== remote.sha),
      canPush: false,
      canPull: true,
      canDeleteRemote: true,
    });
  }

  changed.sort((a, b) => a.path.localeCompare(b.path));
  ignoredFiles.sort((a, b) => a.path.localeCompare(b.path));

  const rules: GitignoreRuleEntry[] = rulePatterns.map((pattern) => ({
    pattern,
    locked: LOCKED_GITIGNORE_PATTERNS.has(pattern),
    matchedCount: matchedCounts.get(pattern) || 0,
  }));

  return {
    headSha,
    files: changed,
    gitignore: {
      rules,
      ignoredFiles,
    },
    commitSuggestion: buildPreparedCommitSuggestion(changed),
  };
}

function isBufferBinary(buf: Buffer, relPath: string): boolean {
  const ext = path.extname(relPath).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) return true;
  const sample = buf.subarray(0, 8192);
  return sample.includes(0);
}

function buildUnifiedLineHunks(
  remoteText: string,
  localText: string
): { diffHunks: DiffHunkLine[]; diffTruncated: boolean } {
  const a = remoteText ? remoteText.split(/\r?\n/) : [];
  const b = localText ? localText.split(/\r?\n/) : [];
  const maxLines = 600;
  const diffHunks: DiffHunkLine[] = [];

  let i = 0;
  let j = 0;
  while ((i < a.length || j < b.length) && diffHunks.length < maxLines) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      diffHunks.push({ type: 'ctx', oldLine: i + 1, newLine: j + 1, text: a[i] });
      i += 1;
      j += 1;
      continue;
    }

    let foundMatch = false;
    for (let look = 1; look <= 16; look += 1) {
      if (i + look < a.length && j < b.length && a[i + look] === b[j]) {
        for (let k = 0; k < look && diffHunks.length < maxLines; k += 1) {
          diffHunks.push({
            type: 'del',
            oldLine: i + k + 1,
            newLine: null,
            text: a[i + k],
          });
        }
        i += look;
        foundMatch = true;
        break;
      }
      if (j + look < b.length && i < a.length && a[i] === b[j + look]) {
        for (let k = 0; k < look && diffHunks.length < maxLines; k += 1) {
          diffHunks.push({
            type: 'add',
            oldLine: null,
            newLine: j + k + 1,
            text: b[j + k],
          });
        }
        j += look;
        foundMatch = true;
        break;
      }
    }

    if (!foundMatch) {
      if (i < a.length) {
        diffHunks.push({ type: 'del', oldLine: i + 1, newLine: null, text: a[i] });
        i += 1;
      }
      if (j < b.length && diffHunks.length < maxLines) {
        diffHunks.push({ type: 'add', oldLine: null, newLine: j + 1, text: b[j] });
        j += 1;
      }
    }
  }

  return {
    diffHunks,
    diffTruncated: i < a.length || j < b.length,
  };
}

export async function getWorkspaceFileDiff(
  rawPath: string
): Promise<WorkspaceFileDiffDetail> {
  const token = await resolveGitHubToken();
  if (!token) {
    throw new Error('GITHUB_PAT is not configured on the server.');
  }

  const resolved = resolveSafeSyncPath(rawPath);
  if (!resolved) {
    throw new Error(`Invalid or restricted workspace path: ${String(rawPath)}`);
  }

  const { relPath, absPath } = resolved;
  const { remoteBlobs } = await fetchMainTreeSnapshot(token);
  const remoteMeta = remoteBlobs.get(relPath);
  const baseSnapshot = getSyncBaseSnapshot(relPath);

  let existsLocal = false;
  let localBuf = Buffer.alloc(0);
  if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
    existsLocal = true;
    localBuf = fs.readFileSync(absPath);
  }

  let existsRemote = false;
  let remoteBuf = Buffer.alloc(0);
  if (remoteMeta) {
    existsRemote = true;
    const blobRes = await githubRequest<{ content: string; encoding: string }>(
      `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/blobs/${remoteMeta.sha}`,
      { token }
    );
    remoteBuf = Buffer.from(
      blobRes.data.content.replace(/\n/g, ''),
      blobRes.data.encoding === 'base64' ? 'base64' : 'utf8'
    );
  }

  const isBinary =
    (existsLocal && isBufferBinary(localBuf, relPath)) ||
    (existsRemote && isBufferBinary(remoteBuf, relPath)) ||
    Boolean(baseSnapshot && isBufferBinary(baseSnapshot.buffer, relPath));

  const MAX_TEXT_BYTES = 160_000;
  let truncated = false;

  let localContent: string | null = null;
  let remoteContent: string | null = null;
  let baseContent: string | null = null;

  if (!isBinary) {
    if (existsLocal) {
      if (localBuf.length > MAX_TEXT_BYTES) {
        truncated = true;
        localContent = localBuf.subarray(0, MAX_TEXT_BYTES).toString('utf8');
      } else {
        localContent = localBuf.toString('utf8');
      }
    }
    if (existsRemote) {
      if (remoteBuf.length > MAX_TEXT_BYTES) {
        truncated = true;
        remoteContent = remoteBuf.subarray(0, MAX_TEXT_BYTES).toString('utf8');
      } else {
        remoteContent = remoteBuf.toString('utf8');
      }
    }
    if (baseSnapshot) {
      if (baseSnapshot.buffer.length > MAX_TEXT_BYTES) {
        truncated = true;
        baseContent = baseSnapshot.buffer.subarray(0, MAX_TEXT_BYTES).toString('utf8');
      } else {
        baseContent = baseSnapshot.buffer.toString('utf8');
      }
    }
  }

  const linePreview = isBinary
    ? { diffHunks: [], diffTruncated: false }
    : buildUnifiedLineHunks(remoteContent ?? '', localContent ?? '');

  return {
    path: relPath,
    existsLocal,
    existsRemote,
    remoteSha: remoteMeta?.sha || null,
    hasBase: Boolean(baseSnapshot),
    baseSha: baseSnapshot?.blobSha || null,
    remoteUpdatedSinceBase: Boolean(
      baseSnapshot && remoteMeta && baseSnapshot.blobSha !== remoteMeta.sha
    ),
    isBinary,
    localSize: localBuf.length,
    remoteSize: remoteBuf.length,
    localContent,
    remoteContent,
    baseContent,
    diffHunks: linePreview.diffHunks,
    diffTruncated: linePreview.diffTruncated,
    truncated,
  };
}

export interface PullFilesParams {
  paths: string[];
  expectedHeadSha?: string;
  overwritePaths?: string[];
}

export interface PullFilesResult {
  headSha: string;
  filesPulled: number;
  paths: string[];
  autoMergedPaths: string[];
  keptLocalPaths: string[];
  deletedLocalPaths: string[];
  conflicts: MergeConflictEntry[];
}

export async function pullFilesFromGitHub(
  params: PullFilesParams
): Promise<PullFilesResult> {
  const token = await resolveGitHubToken();
  if (!token) {
    throw new Error('GITHUB_PAT is not configured on the server.');
  }

  if (!Array.isArray(params.paths) || params.paths.length === 0) {
    throw new Error('Select at least one file to pull from main.');
  }
  if (params.paths.length > 200) {
    throw new Error('Too many files selected in a single pull batch (max 200).');
  }

  const { headSha, remoteBlobs } = await fetchMainTreeSnapshot(token);
  if (params.expectedHeadSha && params.expectedHeadSha !== headSha) {
    throw new GitHubSyncConflictError(
      `main moved to ${headSha.slice(0, 8)} since the last refresh. Refresh Diff before pulling.`,
      { headSha }
    );
  }

  const overwriteSet = new Set(
    (Array.isArray(params.overwritePaths) ? params.overwritePaths : []).map(
      normalizeRelativePath
    )
  );
  const targets: Array<{ relPath: string; absPath: string; sha: string }> = [];
  const missingRemoteCandidates: Array<{ relPath: string; absPath: string }> = [];
  const deletedTargets: Array<{
    relPath: string;
    absPath: string;
    baseSha: string | null;
    baseBuf: Buffer | null;
  }> = [];
  const seen = new Set<string>();

  for (const rawPath of params.paths) {
    const resolved = resolveSafeSyncPath(rawPath);
    if (!resolved || isLocalUploadSkipped(resolved.relPath)) {
      throw new Error(`Invalid or blocked pull file path: ${String(rawPath)}`);
    }
    if (seen.has(resolved.relPath)) continue;
    const remote = remoteBlobs.get(resolved.relPath);
    if (!remote) {
      const baseSnapshot = getSyncBaseSnapshot(resolved.relPath);
      if (baseSnapshot) {
        seen.add(resolved.relPath);
        deletedTargets.push({
          relPath: resolved.relPath,
          absPath: resolved.absPath,
          baseSha: baseSnapshot.blobSha,
          baseBuf: baseSnapshot.buffer,
        });
        continue;
      }
      seen.add(resolved.relPath);
      missingRemoteCandidates.push({
        relPath: resolved.relPath,
        absPath: resolved.absPath,
      });
      continue;
    }
    seen.add(resolved.relPath);
    targets.push({ relPath: resolved.relPath, absPath: resolved.absPath, sha: remote.sha });
  }

  if (missingRemoteCandidates.length > 0) {
    const confirmedDeleted = await probeRemoteDeletedPaths(
      token,
      headSha,
      missingRemoteCandidates.map((m) => m.relPath)
    );
    for (const candidate of missingRemoteCandidates) {
      if (!confirmedDeleted.has(candidate.relPath)) {
        throw new Error(`File does not exist on main: ${candidate.relPath}`);
      }
      deletedTargets.push({
        relPath: candidate.relPath,
        absPath: candidate.absPath,
        baseSha: null,
        baseBuf: null,
      });
    }
  }

  const fetched = await runWithConcurrency(targets, 6, async (item) => {
    const blobRes = await githubRequest<{ content: string; encoding: string }>(
      `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/blobs/${item.sha}`,
      { token }
    );
    const buffer = Buffer.from(
      blobRes.data.content.replace(/\n/g, ''),
      blobRes.data.encoding === 'base64' ? 'base64' : 'utf8'
    );
    return { ...item, buffer };
  });

  const pulledPaths: string[] = [];
  const autoMergedPaths: string[] = [];
  const keptLocalPaths: string[] = [];
  const deletedLocalPaths: string[] = [];
  const conflicts: MergeConflictEntry[] = [];

  for (const delTarget of deletedTargets) {
    const existsLocal =
      fs.existsSync(delTarget.absPath) && fs.statSync(delTarget.absPath).isFile();
    if (!existsLocal) {
      clearKeepLocalAck(delTarget.relPath);
      await removeBaselineSnapshotAndDb(delTarget.relPath);
      continue;
    }

    if (LOCKED_GITIGNORE_PATTERNS.has(delTarget.relPath)) {
      clearKeepLocalAck(delTarget.relPath);
      await removeBaselineSnapshotAndDb(delTarget.relPath);
      keptLocalPaths.push(delTarget.relPath);
      continue;
    }

    const localBuf = fs.readFileSync(delTarget.absPath);
    const localSha = computeGitBlobSha(localBuf);
    if (
      overwriteSet.has(delTarget.relPath) ||
      (delTarget.baseSha && localSha === delTarget.baseSha)
    ) {
      fs.unlinkSync(delTarget.absPath);
      clearKeepLocalAck(delTarget.relPath);
      await removeBaselineSnapshotAndDb(delTarget.relPath);
      deletedLocalPaths.push(delTarget.relPath);
      continue;
    }

    const isBinary =
      isBufferBinary(localBuf, delTarget.relPath) ||
      Boolean(delTarget.baseBuf && isBufferBinary(delTarget.baseBuf, delTarget.relPath));
    conflicts.push({
      path: delTarget.relPath,
      direction: 'pull',
      reason: 'deleted_remote',
      remoteSha: '',
      baseSha: delTarget.baseSha,
      isBinary,
      baseContent:
        !isBinary && delTarget.baseBuf ? delTarget.baseBuf.toString('utf8') : null,
      localContent: isBinary ? null : localBuf.toString('utf8'),
      remoteContent: null,
      suggestedContent: null,
    });
  }

  for (const file of fetched) {
    const parentDir = path.dirname(file.absPath);
    fs.mkdirSync(parentDir, { recursive: true });
    const existsLocal =
      fs.existsSync(file.absPath) && fs.statSync(file.absPath).isFile();

    if (!existsLocal || overwriteSet.has(file.relPath)) {
      fs.writeFileSync(file.absPath, file.buffer);
      clearKeepLocalAck(file.relPath);
      await persistBaselineSnapshot(file.relPath, file.sha, file.buffer, 'pull', headSha);
      pulledPaths.push(file.relPath);
      continue;
    }

    const localBuf = fs.readFileSync(file.absPath);
    const localSha = computeGitBlobSha(localBuf);
    if (localSha === file.sha) {
      clearKeepLocalAck(file.relPath);
      await persistBaselineSnapshot(file.relPath, file.sha, file.buffer, 'seed', headSha);
      keptLocalPaths.push(file.relPath);
      continue;
    }

    const baseSnapshot = getSyncBaseSnapshot(file.relPath);
    if (baseSnapshot && localSha === baseSnapshot.blobSha) {
      fs.writeFileSync(file.absPath, file.buffer);
      clearKeepLocalAck(file.relPath);
      await persistBaselineSnapshot(file.relPath, file.sha, file.buffer, 'pull', headSha);
      pulledPaths.push(file.relPath);
      continue;
    }
    if (baseSnapshot && baseSnapshot.blobSha === file.sha) {
      invalidateNonAncestorCacheForPath(file.relPath);
      keptLocalPaths.push(file.relPath);
      continue;
    }

    const isBinary =
      isBufferBinary(localBuf, file.relPath) ||
      isBufferBinary(file.buffer, file.relPath) ||
      Boolean(baseSnapshot && isBufferBinary(baseSnapshot.buffer, file.relPath));

    if (baseSnapshot && !isBinary) {
      const localText = localBuf.toString('utf8');
      const baseText = baseSnapshot.buffer.toString('utf8');
      const remoteText = file.buffer.toString('utf8');
      if (isRemoteAncestorIncluded(localText, baseText, remoteText)) {
        await persistBaselineSnapshot(file.relPath, file.sha, file.buffer, 'merge', headSha);
        keptLocalPaths.push(file.relPath);
        continue;
      }
      const merged = runThreeWayMergeText(localText, baseText, remoteText);

      if (!merged.hasConflict) {
        fs.writeFileSync(file.absPath, Buffer.from(merged.text, 'utf8'));
        clearKeepLocalAck(file.relPath);
        await persistBaselineSnapshot(file.relPath, file.sha, file.buffer, 'merge', headSha);
        pulledPaths.push(file.relPath);
        autoMergedPaths.push(file.relPath);
      } else {
        conflicts.push({
          path: file.relPath,
          direction: 'pull',
          reason: 'overlap',
          remoteSha: file.sha,
          baseSha: baseSnapshot.blobSha,
          isBinary: false,
          baseContent: baseText,
          localContent: localText,
          remoteContent: remoteText,
          suggestedContent: merged.text,
        });
      }
      continue;
    }

    conflicts.push({
      path: file.relPath,
      direction: 'pull',
      reason: isBinary ? 'binary' : 'no_base',
      remoteSha: file.sha,
      baseSha: baseSnapshot?.blobSha || null,
      isBinary,
      baseContent:
        baseSnapshot && !isBinary ? baseSnapshot.buffer.toString('utf8') : null,
      localContent: isBinary ? null : localBuf.toString('utf8'),
      remoteContent: isBinary ? null : file.buffer.toString('utf8'),
      suggestedContent: null,
    });
  }

  void syncGitMirrorHeadRef({ branch: GITHUB_BASE_BRANCH, headSha }).catch(() => {});
  if (pulledPaths.length > 0 || deletedLocalPaths.length > 0) {
    await recordSyncMutationWorkflowExecution({
      actionType: 'sync-pull',
      title: `Pulled ${pulledPaths.length} file(s) from GitHub main`,
      summary: `Pulled ${pulledPaths.length} file(s)${
        autoMergedPaths.length > 0 ? ` (${autoMergedPaths.length} 3-way merged)` : ''
      }${deletedLocalPaths.length > 0 ? `, removed ${deletedLocalPaths.length} remotely deleted file(s)` : ''}.`,
      headSha,
      treeCount: remoteBlobs.size,
      filesChanged: [...pulledPaths, ...deletedLocalPaths],
      metadata: {
        pulledCount: pulledPaths.length,
        autoMergedCount: autoMergedPaths.length,
        deletedLocalCount: deletedLocalPaths.length,
        conflictCount: conflicts.length,
      },
    }).catch(() => {});
  }

  return {
    headSha,
    filesPulled: pulledPaths.length,
    paths: pulledPaths,
    autoMergedPaths,
    keptLocalPaths,
    deletedLocalPaths,
    conflicts,
  };
}

export interface ResolveMergeParams {
  path: string;
  resolvedContent?: string;
  remoteSha?: string;
  action?: 'save' | 'delete_local' | 'keep_local';
}

export async function resolveWorkspaceMerge(
  params: ResolveMergeParams
): Promise<{ path: string; baseSha: string | null }> {
  const token = await resolveGitHubToken();
  if (!token) {
    throw new Error('GITHUB_PAT is not configured on the server.');
  }
  const resolved = resolveSafeSyncPath(params.path);
  if (!resolved || isLocalUploadSkipped(resolved.relPath)) {
    throw new Error(`Invalid or blocked merge file path: ${String(params.path)}`);
  }

  const action = params.action || 'save';
  if (action === 'delete_local') {
    if (fs.existsSync(resolved.absPath) && fs.statSync(resolved.absPath).isFile()) {
      fs.unlinkSync(resolved.absPath);
    }
    clearKeepLocalAck(resolved.relPath);
    await removeBaselineSnapshotAndDb(resolved.relPath);
    await recordSyncMutationWorkflowExecution({
      actionType: 'merge',
      title: `Removed local ${resolved.relPath} to match remote deletion`,
      summary: `Accepted remote deletion of ${resolved.relPath} during conflict resolution.`,
      filesChanged: [resolved.relPath],
      metadata: { mergeAction: 'delete_local' },
    }).catch(() => {});
    return { path: resolved.relPath, baseSha: null };
  }

  if (action === 'keep_local') {
    if (typeof params.resolvedContent === 'string') {
      fs.mkdirSync(path.dirname(resolved.absPath), { recursive: true });
      fs.writeFileSync(resolved.absPath, Buffer.from(params.resolvedContent, 'utf8'));
    }
    let anchorRemoteSha =
      typeof params.remoteSha === 'string' && /^[a-f0-9]{40}$/i.test(params.remoteSha)
        ? params.remoteSha
        : null;
    let currentHeadSha: string | null = null;
    if (!anchorRemoteSha) {
      const snapshot = await fetchMainTreeSnapshot(token);
      currentHeadSha = snapshot.headSha;
      anchorRemoteSha = snapshot.remoteBlobs.get(resolved.relPath)?.sha || null;
    }
    if (anchorRemoteSha) {
      const blobRes = await githubRequest<{ content: string; encoding: string }>(
        `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/blobs/${anchorRemoteSha}`,
        { token }
      );
      const remoteBuf = Buffer.from(
        blobRes.data.content.replace(/\n/g, ''),
        blobRes.data.encoding === 'base64' ? 'base64' : 'utf8'
      );
      clearKeepLocalAck(resolved.relPath);
      await persistBaselineSnapshot(
        resolved.relPath,
        anchorRemoteSha,
        remoteBuf,
        'merge',
        currentHeadSha
      );
      await recordSyncMutationWorkflowExecution({
        actionType: 'merge',
        title: `Kept local version of ${resolved.relPath}`,
        summary: `Resolved ${resolved.relPath} with keep_local anchored to remote ${anchorRemoteSha.slice(0, 8)}.`,
        headSha: currentHeadSha,
        filesChanged: [resolved.relPath],
        metadata: { mergeAction: 'keep_local', anchorRemoteSha },
      }).catch(() => {});
      return { path: resolved.relPath, baseSha: anchorRemoteSha };
    }

    if (fs.existsSync(resolved.absPath) && fs.statSync(resolved.absPath).isFile()) {
      const localSha = computeGitBlobSha(fs.readFileSync(resolved.absPath));
      markKeepLocalAck(resolved.relPath, localSha);
    }
    await removeBaselineSnapshotAndDb(resolved.relPath);
    await recordSyncMutationWorkflowExecution({
      actionType: 'merge',
      title: `Marked ${resolved.relPath} to keep local and re-add`,
      summary: `Marked remotely deleted ${resolved.relPath} for explicit local re-add on push.`,
      headSha: currentHeadSha,
      filesChanged: [resolved.relPath],
      metadata: { mergeAction: 'keep_local_readd' },
    }).catch(() => {});
    return { path: resolved.relPath, baseSha: null };
  }

  if (typeof params.resolvedContent !== 'string') {
    throw new Error('Resolved file content is required.');
  }
  if (typeof params.remoteSha !== 'string' || !/^[a-f0-9]{40}$/i.test(params.remoteSha)) {
    throw new Error('Valid remote blob SHA is required.');
  }

  const blobRes = await githubRequest<{ content: string; encoding: string }>(
    `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/blobs/${params.remoteSha}`,
    { token }
  );
  const remoteBuf = Buffer.from(
    blobRes.data.content.replace(/\n/g, ''),
    blobRes.data.encoding === 'base64' ? 'base64' : 'utf8'
  );

  fs.mkdirSync(path.dirname(resolved.absPath), { recursive: true });
  fs.writeFileSync(resolved.absPath, Buffer.from(params.resolvedContent, 'utf8'));
  clearKeepLocalAck(resolved.relPath);
  await persistBaselineSnapshot(resolved.relPath, params.remoteSha, remoteBuf, 'merge');
  await recordSyncMutationWorkflowExecution({
    actionType: 'merge',
    title: `Applied merged ${resolved.relPath}`,
    summary: `Saved merged edits for ${resolved.relPath} against GitHub blob ${params.remoteSha.slice(0, 8)}.`,
    filesChanged: [resolved.relPath],
    metadata: { mergeAction: 'save', remoteSha: params.remoteSha },
  }).catch(() => {});

  return { path: resolved.relPath, baseSha: params.remoteSha };
}

function sanitizeBranchName(rawBranch: string): string {
  const cleaned = rawBranch.trim();
  if (
    !cleaned ||
    cleaned.length > 100 ||
    cleaned === GITHUB_BASE_BRANCH ||
    cleaned.startsWith('/') ||
    cleaned.endsWith('/') ||
    cleaned.includes('..') ||
    cleaned.includes('//') ||
    !/^[A-Za-z0-9._/-]+$/.test(cleaned)
  ) {
    throw new Error(
      'Branch name must be a valid Git branch name and cannot be "main".'
    );
  }
  return cleaned;
}

export interface SyncWorkspaceParams {
  mode: 'pr' | 'direct';
  paths: string[];
  deletePaths?: string[];
  commitMessage: string;
  branchName?: string;
  prTitle?: string;
  prBody?: string;
  expectedHeadSha?: string;
  knownRemoteShas?: Record<string, string>;
}

export interface SyncWorkspaceResult {
  mode: 'pr' | 'direct';
  commitSha: string;
  commitUrl: string;
  branchName: string;
  filesSynced: number;
  filesDeleted: number;
  pullNumber?: number;
  pullUrl?: string;
}

export async function syncWorkspaceToGitHub(
  params: SyncWorkspaceParams
): Promise<SyncWorkspaceResult> {
  const token = await resolveGitHubToken();
  if (!token) {
    throw new Error('GITHUB_PAT is not configured on the server.');
  }

  if (params.mode !== 'pr' && params.mode !== 'direct') {
    throw new Error('Sync mode must be "pr" or "direct".');
  }

  const commitMessage = (params.commitMessage || '').trim().slice(0, 4000);
  if (!commitMessage) {
    throw new Error('Commit message is required.');
  }

  const uploadInputs = Array.isArray(params.paths) ? params.paths : [];
  const deleteInputs = Array.isArray(params.deletePaths) ? params.deletePaths : [];

  if (uploadInputs.length === 0 && deleteInputs.length === 0) {
    throw new Error('Select at least one file to push or remove.');
  }
  if (uploadInputs.length + deleteInputs.length > 250) {
    throw new Error('Too many files selected in a single sync batch (max 250).');
  }

  const resolvedFiles: Array<{ relPath: string; content: Buffer }> = [];
  const seenUpload = new Set<string>();
  for (const rawPath of uploadInputs) {
    const resolved = resolveSafeSyncPath(rawPath);
    if (
      !resolved ||
      isLocalUploadSkipped(resolved.relPath) ||
      !fs.existsSync(resolved.absPath) ||
      !fs.statSync(resolved.absPath).isFile()
    ) {
      throw new Error(`Invalid or blocked workspace file path: ${String(rawPath)}`);
    }
    if (seenUpload.has(resolved.relPath)) continue;
    seenUpload.add(resolved.relPath);
    resolvedFiles.push({
      relPath: resolved.relPath,
      content: fs.readFileSync(resolved.absPath),
    });
  }

  // Real-time same-file lease guard across sibling accounts before mutating GitHub main
  const candidateTargets = new Set<string>(resolvedFiles.map((f) => f.relPath));
  for (const rawDel of deleteInputs) {
    const safeDel = resolveSafeSyncPath(rawDel);
    if (safeDel) {
      candidateTargets.add(safeDel.relPath);
    }
  }
  const activeLeases = await listActiveFileLeases().catch(() => []);
  const currentAuthor = resolveDefaultAuthorEmail().trim().toLowerCase();
  const blockedLeases = activeLeases.filter(
    (lease) =>
      candidateTargets.has(lease.filePath) &&
      lease.ownerEmail.trim().toLowerCase() !== currentAuthor
  );
  if (blockedLeases.length > 0) {
    const details = blockedLeases
      .map(
        (c) =>
          `${c.filePath} (locked by ${c.ownerEmail} until ${c.expiresAt.replace('T', ' ').slice(0, 19)} UTC${
            c.reason ? ` — ${c.reason}` : ''
          })`
      )
      .join('; ');
    throw new GitHubSyncConflictError(
      `Cannot push files currently leased by another sibling account: ${details}`,
      { headSha: null }
    );
  }

  const { headSha, baseTreeSha, remoteBlobs } = await fetchMainTreeSnapshot(token);
  if (params.expectedHeadSha && params.expectedHeadSha !== headSha) {
    throw new GitHubSyncConflictError(
      `main moved to ${headSha.slice(0, 8)} since the last refresh. Refresh Diff and merge any remote updates before pushing.`,
      { headSha }
    );
  }

  const knownRemoteShas =
    params.knownRemoteShas && typeof params.knownRemoteShas === 'object'
      ? params.knownRemoteShas
      : {};
  const remoteAheadFiles: Array<{
    file: { relPath: string; content: Buffer };
    remoteSha: string;
    baseSnapshot: ReturnType<typeof getSyncBaseSnapshot>;
    reasonHint: 'remote_ahead' | 'no_base_changed';
  }> = [];

  const remoteDeletedFiles: Array<{
    file: { relPath: string; content: Buffer };
    baseSnapshot: ReturnType<typeof getSyncBaseSnapshot>;
  }> = [];

  const missingRemoteNoBaseFiles: Array<{ relPath: string; content: Buffer }> = [];

  for (const file of resolvedFiles) {
    const remote = remoteBlobs.get(file.relPath);
    const baseSnapshot = getSyncBaseSnapshot(file.relPath);
    if (!remote) {
      const localSha = computeGitBlobSha(file.content);
      const keepAck = getKeepLocalAck(file.relPath);
      const approvedKeep =
        knownRemoteShas[file.relPath] === 'deleted_remote:keep_local' ||
        Boolean(keepAck && keepAck.blobSha === localSha);

      if (baseSnapshot) {
        if (!approvedKeep) {
          remoteDeletedFiles.push({ file, baseSnapshot });
        }
      } else if (!approvedKeep) {
        missingRemoteNoBaseFiles.push(file);
      }
      continue;
    }
    if (baseSnapshot && baseSnapshot.blobSha !== remote.sha) {
      remoteAheadFiles.push({
        file,
        remoteSha: remote.sha,
        baseSnapshot,
        reasonHint: 'remote_ahead',
      });
    } else if (
      !baseSnapshot &&
      knownRemoteShas[file.relPath] &&
      knownRemoteShas[file.relPath] !== remote.sha
    ) {
      remoteAheadFiles.push({
        file,
        remoteSha: remote.sha,
        baseSnapshot: null,
        reasonHint: 'no_base_changed',
      });
    }
  }

  if (missingRemoteNoBaseFiles.length > 0) {
    const confirmedDeleted = await probeRemoteDeletedPaths(
      token,
      headSha,
      missingRemoteNoBaseFiles.map((f) => f.relPath)
    );
    for (const file of missingRemoteNoBaseFiles) {
      if (confirmedDeleted.has(file.relPath)) {
        remoteDeletedFiles.push({ file, baseSnapshot: null });
      }
    }
  }

  if (remoteAheadFiles.length > 0 || remoteDeletedFiles.length > 0) {
    const maybeAheadConflicts = await runWithConcurrency(
      remoteAheadFiles,
      6,
      async (item): Promise<MergeConflictEntry | null> => {
        const blobRes = await githubRequest<{ content: string; encoding: string }>(
          `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/blobs/${item.remoteSha}`,
          { token }
        );
        const remoteBuf = Buffer.from(
          blobRes.data.content.replace(/\n/g, ''),
          blobRes.data.encoding === 'base64' ? 'base64' : 'utf8'
        );
        const isBinary =
          isBufferBinary(item.file.content, item.file.relPath) ||
          isBufferBinary(remoteBuf, item.file.relPath) ||
          Boolean(item.baseSnapshot && isBufferBinary(item.baseSnapshot.buffer, item.file.relPath));

        if (item.baseSnapshot && !isBinary) {
          const localText = item.file.content.toString('utf8');
          const baseText = item.baseSnapshot.buffer.toString('utf8');
          const remoteText = remoteBuf.toString('utf8');
          if (isRemoteAncestorIncluded(localText, baseText, remoteText)) {
            await persistBaselineSnapshot(item.file.relPath, item.remoteSha, remoteBuf, 'merge', headSha);
            return null;
          }
          const merged = runThreeWayMergeText(localText, baseText, remoteText);
          return {
            path: item.file.relPath,
            direction: 'push' as const,
            reason: merged.hasConflict
              ? ('overlap' as const)
              : ('remote_ahead_clean' as const),
            remoteSha: item.remoteSha,
            baseSha: item.baseSnapshot.blobSha,
            isBinary: false,
            baseContent: baseText,
            localContent: localText,
            remoteContent: remoteText,
            suggestedContent: merged.text,
          };
        }

        return {
          path: item.file.relPath,
          direction: 'push' as const,
          reason: isBinary ? ('binary' as const) : ('no_base' as const),
          remoteSha: item.remoteSha,
          baseSha: item.baseSnapshot?.blobSha || null,
          isBinary,
          baseContent:
            item.baseSnapshot && !isBinary
              ? item.baseSnapshot.buffer.toString('utf8')
              : null,
          localContent: isBinary ? null : item.file.content.toString('utf8'),
          remoteContent: isBinary ? null : remoteBuf.toString('utf8'),
          suggestedContent: null,
        };
      }
    );

    const aheadConflicts: MergeConflictEntry[] = maybeAheadConflicts.filter(
      (entry): entry is MergeConflictEntry => entry !== null
    );

    const deletedConflicts: MergeConflictEntry[] = remoteDeletedFiles.map((item) => {
      const isBinary =
        isBufferBinary(item.file.content, item.file.relPath) ||
        Boolean(item.baseSnapshot && isBufferBinary(item.baseSnapshot.buffer, item.file.relPath));
      return {
        path: item.file.relPath,
        direction: 'push',
        reason: 'deleted_remote',
        remoteSha: '',
        baseSha: item.baseSnapshot?.blobSha || null,
        isBinary,
        baseContent:
          !isBinary && item.baseSnapshot
            ? item.baseSnapshot.buffer.toString('utf8')
            : null,
        localContent: isBinary ? null : item.file.content.toString('utf8'),
        remoteContent: null,
        suggestedContent: null,
      };
    });

    const conflicts = [...aheadConflicts, ...deletedConflicts];
    if (conflicts.length > 0) {
      throw new GitHubSyncConflictError(
        `${conflicts.length} checked file(s) changed or were deleted on GitHub main since their last synced baseline. Review and resolve below before pushing.`,
        { conflicts, headSha }
      );
    }
  }

  const resolvedDeletePaths: string[] = [];
  const seenDelete = new Set<string>();
  for (const rawPath of deleteInputs) {
    const resolved = resolveSafeSyncPath(rawPath);
    if (!resolved) {
      throw new Error(`Invalid or blocked remote deletion path: ${String(rawPath)}`);
    }
    if (seenUpload.has(resolved.relPath)) {
      throw new Error(`Cannot both upload and delete the same path: ${resolved.relPath}`);
    }
    if (seenDelete.has(resolved.relPath)) continue;
    if (!remoteBlobs.has(resolved.relPath)) {
      throw new Error(`Remote file does not exist on main: ${resolved.relPath}`);
    }
    seenDelete.add(resolved.relPath);
    resolvedDeletePaths.push(resolved.relPath);
  }

  if (
    (seenUpload.has('.gitignore') || seenUpload.has('package-lock.json')) &&
    remoteBlobs.has('bun.lock') &&
    !seenUpload.has('bun.lock') &&
    !seenDelete.has('bun.lock')
  ) {
    seenDelete.add('bun.lock');
    resolvedDeletePaths.push('bun.lock');
  }

  const defaultBranch = `aistudio/sync-${new Date()
    .toISOString()
    .replace(/[-:T]/g, '')
    .slice(0, 14)}`;
  const targetBranch =
    params.mode === 'direct'
      ? GITHUB_BASE_BRANCH
      : sanitizeBranchName(params.branchName || defaultBranch);

  const uploadedTreeEntries = await runWithConcurrency(
    resolvedFiles,
    6,
    async (file) => {
      const blobRes = await githubRequest<{ sha: string }>(
        `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/blobs`,
        {
          method: 'POST',
          token,
          body: {
            content: file.content.toString('base64'),
            encoding: 'base64',
          },
        }
      );
      return {
        path: file.relPath,
        mode: '100644' as const,
        type: 'blob' as const,
        sha: blobRes.data.sha as string | null,
        rawContent: file.content,
        uploadedSha: blobRes.data.sha,
      };
    }
  );

  const deleteTreeEntries = resolvedDeletePaths.map((relPath) => ({
    path: relPath,
    mode: '100644' as const,
    type: 'blob' as const,
    sha: null as string | null,
  }));

  const newTreeRes = await githubRequest<{ sha: string }>(
    `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/trees`,
    {
      method: 'POST',
      token,
      body: {
        base_tree: baseTreeSha,
        tree: [
          ...uploadedTreeEntries.map(({ path: p, mode, type, sha }) => ({
            path: p,
            mode,
            type,
            sha,
          })),
          ...deleteTreeEntries,
        ],
      },
    }
  );

  const newCommitRes = await githubRequest<{ sha: string; html_url: string }>(
    `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/commits`,
    {
      method: 'POST',
      token,
      body: {
        message: commitMessage,
        tree: newTreeRes.data.sha,
        parents: [headSha],
      },
    }
  );

  const commitSha = newCommitRes.data.sha;
  const commitUrl =
    newCommitRes.data.html_url ||
    `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/commit/${commitSha}`;

  if (params.mode === 'direct') {
    await githubRequest(
      `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/refs/heads/${GITHUB_BASE_BRANCH}`,
      {
        method: 'PATCH',
        token,
        body: { sha: commitSha, force: false },
      }
    );

    for (const item of uploadedTreeEntries) {
      clearKeepLocalAck(item.path);
      await persistBaselineSnapshot(item.path, item.uploadedSha, item.rawContent, 'push', commitSha);
    }
    for (const delPath of resolvedDeletePaths) {
      clearKeepLocalAck(delPath);
      await removeBaselineSnapshotAndDb(delPath);
    }
    clearPendingCommitMeta();
    void syncGitMirrorHeadRef({ branch: GITHUB_BASE_BRANCH, headSha: commitSha }).catch(() => {});
    const newlyAddedCount = uploadedTreeEntries.filter((e) => !remoteBlobs.has(e.path)).length;
    await recordSyncMutationWorkflowExecution({
      actionType:
        resolvedDeletePaths.length > 0 && resolvedFiles.length === 0
          ? 'sync-delete'
          : 'sync-push',
      title: commitMessage.split('\n')[0],
      summary: `Direct push to main (${commitSha.slice(0, 8)}): ${resolvedFiles.length} updated/added, ${resolvedDeletePaths.length} deleted.`,
      headSha: commitSha,
      treeCount: remoteBlobs.size - resolvedDeletePaths.length + newlyAddedCount,
      commitSha,
      branchName: GITHUB_BASE_BRANCH,
      filesChanged: resolvedFiles.map((f) => f.relPath),
      deletedPaths: resolvedDeletePaths,
      restoredPaths: uploadedTreeEntries.map((e) => e.path),
    }).catch(() => {});

    return {
      mode: 'direct',
      commitSha,
      commitUrl,
      branchName: GITHUB_BASE_BRANCH,
      filesSynced: resolvedFiles.length,
      filesDeleted: resolvedDeletePaths.length,
    };
  }

  await githubRequest(`/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/refs`, {
    method: 'POST',
    token,
    body: {
      ref: `refs/heads/${targetBranch}`,
      sha: commitSha,
    },
  });

  const firstCommitLine = commitMessage.split('\n')[0];
  const commitExtraLines = commitMessage.split('\n').slice(1).join('\n').trim();
  const prTitle = (params.prTitle || firstCommitLine).trim().slice(0, 240);
  const summaryLines = [
    ...resolvedFiles.map((f) => `- Updated/added \`${f.relPath}\``),
    ...resolvedDeletePaths.map((p) => `- Removed superseded \`${p}\``),
  ];
  const defaultBody = commitExtraLines
    ? `${commitExtraLines}\n\n---\nSynced ${resolvedFiles.length} updated/added file(s) and removed ${resolvedDeletePaths.length} file(s):\n\n${summaryLines.join('\n')}`
    : `Synced ${resolvedFiles.length} updated/added file(s) and removed ${resolvedDeletePaths.length} file(s) from workspace:\n\n${summaryLines.join('\n')}`;
  const prBody = ((params.prBody || '').trim() || defaultBody).slice(0, 6000);

  const prRes = await githubRequest<{ number: number; html_url: string }>(
    `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/pulls`,
    {
      method: 'POST',
      token,
      body: {
        title: prTitle,
        head: targetBranch,
        base: GITHUB_BASE_BRANCH,
        body: prBody,
      },
    }
  );

  clearPendingCommitMeta();
  await recordSyncMutationWorkflowExecution({
    actionType: 'sync-pr',
    title: prTitle,
    summary: `Opened PR #${prRes.data.number} from branch ${targetBranch}: ${resolvedFiles.length} updated/added, ${resolvedDeletePaths.length} deleted.`,
    commitSha,
    branchName: targetBranch,
    prNumber: prRes.data.number,
    filesChanged: [...resolvedFiles.map((f) => f.relPath), ...resolvedDeletePaths],
  }).catch(() => {});

  return {
    mode: 'pr',
    commitSha,
    commitUrl,
    branchName: targetBranch,
    filesSynced: resolvedFiles.length,
    filesDeleted: resolvedDeletePaths.length,
    pullNumber: prRes.data.number,
    pullUrl: prRes.data.html_url,
  };
}

export async function mergeGitHubPullRequest(params: {
  pullNumber: number;
  mergeMethod?: 'merge';
}): Promise<{ merged: boolean; sha: string | null; message: string }> {
  const token = await resolveGitHubToken();
  if (!token) {
    throw new Error('GITHUB_PAT is not configured on the server.');
  }

  const pullNumber = Number(params.pullNumber);
  if (!Number.isInteger(pullNumber) || pullNumber <= 0) {
    throw new Error('Valid pull request number is required.');
  }

  const prFiles: Array<{
    filename: string;
    status: string;
    sha?: string | null;
    previous_filename?: string;
  }> = [];
  try {
    for (let page = 1; page <= 3; page += 1) {
      const filesRes = await githubRequest<
        Array<{
          filename: string;
          status: string;
          sha?: string | null;
          previous_filename?: string;
        }>
      >(
        `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/pulls/${pullNumber}/files?per_page=100&page=${page}`,
        { token }
      );
      if (!Array.isArray(filesRes.data) || filesRes.data.length === 0) {
        break;
      }
      prFiles.push(...filesRes.data);
      if (filesRes.data.length < 100) {
        break;
      }
    }
  } catch {
    // Non-fatal: proceed with PR merge even if pre-merge file listing fails
  }

  const res = await githubRequest<{
    merged?: boolean;
    sha?: string;
    message?: string;
  }>(`/repos/${GITHUB_OWNER}/${GITHUB_REPO}/pulls/${pullNumber}/merge`, {
    method: 'PUT',
    token,
    body: { merge_method: 'merge' },
  });

  if (res.data.merged) {
    const mergedDeletedPaths: string[] = [];
    const mergedTouchedPaths: string[] = [];
    let mergedHeadSha: string | null = res.data.sha || null;
    let mergedTreeCount: number | undefined;
    try {
      const snapshot = await fetchMainTreeSnapshot(token);
      mergedHeadSha = snapshot.headSha;
      mergedTreeCount = snapshot.remoteBlobs.size;
      const remoteBlobs = snapshot.remoteBlobs;
      await runWithConcurrency(prFiles, 6, async (prFile) => {
        if (prFile.previous_filename) {
          const prevResolved = resolveSafeSyncPath(prFile.previous_filename);
          if (prevResolved && !remoteBlobs.has(prevResolved.relPath)) {
            mergedDeletedPaths.push(prevResolved.relPath);
            await removeBaselineSnapshotAndDb(prevResolved.relPath);
          }
        }

        const resolved = resolveSafeSyncPath(prFile.filename);
        if (!resolved || isLocalUploadSkipped(resolved.relPath)) {
          return;
        }

        const remoteMeta = remoteBlobs.get(resolved.relPath);
        if (!remoteMeta) {
          if (prFile.status === 'removed') {
            mergedDeletedPaths.push(resolved.relPath);
            if (!fs.existsSync(resolved.absPath)) {
              await removeBaselineSnapshotAndDb(resolved.relPath);
            }
          }
          return;
        }

        mergedTouchedPaths.push(resolved.relPath);
        clearKeepLocalAck(resolved.relPath);
        const existsLocal =
          fs.existsSync(resolved.absPath) && fs.statSync(resolved.absPath).isFile();
        if (existsLocal) {
          const localBuf = fs.readFileSync(resolved.absPath);
          const localSha = computeGitBlobSha(localBuf);
          if (localSha === remoteMeta.sha) {
            await persistBaselineSnapshot(resolved.relPath, remoteMeta.sha, localBuf, 'push', mergedHeadSha);
            return;
          }
          if (prFile.sha && localSha === prFile.sha) {
            await persistBaselineSnapshot(resolved.relPath, prFile.sha, localBuf, 'push', mergedHeadSha);
            return;
          }
        }

        if (prFile.sha && prFile.sha === remoteMeta.sha) {
          const blobRes = await githubRequest<{ content: string; encoding: string }>(
            `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/blobs/${remoteMeta.sha}`,
            { token }
          );
          const remoteBuf = Buffer.from(
            blobRes.data.content.replace(/\n/g, ''),
            blobRes.data.encoding === 'base64' ? 'base64' : 'utf8'
          );
          await persistBaselineSnapshot(resolved.relPath, remoteMeta.sha, remoteBuf, 'push', mergedHeadSha);
        }
      });
    } catch {
      // Non-fatal: the PR already merged on GitHub; baseline refreshes on next diff/pull
    }

    if (mergedHeadSha) {
      void syncGitMirrorHeadRef({ branch: GITHUB_BASE_BRANCH, headSha: mergedHeadSha }).catch(() => {});
    }
    await recordSyncMutationWorkflowExecution({
      actionType:
        mergedDeletedPaths.length > 0 && mergedTouchedPaths.length === 0
          ? 'sync-delete'
          : 'sync-push',
      title: `Merged PR #${pullNumber} into main`,
      summary: `Merged pull request #${pullNumber}${
        mergedHeadSha ? ` (${mergedHeadSha.slice(0, 8)})` : ''
      }: ${mergedTouchedPaths.length} updated, ${mergedDeletedPaths.length} deleted.`,
      headSha: mergedHeadSha,
      treeCount: mergedTreeCount,
      commitSha: res.data.sha || mergedHeadSha,
      branchName: GITHUB_BASE_BRANCH,
      prNumber: pullNumber,
      filesChanged: mergedTouchedPaths,
      deletedPaths: mergedDeletedPaths,
      restoredPaths: mergedTouchedPaths,
    }).catch(() => {});
  }

  return {
    merged: Boolean(res.data.merged),
    sha: res.data.sha || null,
    message: res.data.message || 'Pull request merged.',
  };
}

export interface RewordHeadCommitParams {
  commitMessage: string;
  expectedHeadSha?: string;
}

export interface RewordHeadCommitResult {
  previousSha: string;
  commitSha: string;
  commitUrl: string;
  branchName: string;
  commitMessage: string;
}

export async function rewordHeadCommitOnGitHub(
  params: RewordHeadCommitParams
): Promise<RewordHeadCommitResult> {
  const token = await resolveGitHubToken();
  if (!token) {
    throw new Error('GITHUB_PAT is not configured on the server.');
  }

  const commitMessage = (params.commitMessage || '').trim().slice(0, 4000);
  if (!commitMessage) {
    throw new Error('Replacement commit message is required.');
  }

  const refRes = await githubRequest<{
    object?: { sha?: string };
  }>(`/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/ref/heads/${GITHUB_BASE_BRANCH}`, {
    token,
  });
  const headSha = refRes.data?.object?.sha?.trim() || '';
  if (!headSha) {
    throw new Error(`Unable to resolve HEAD SHA for branch ${GITHUB_BASE_BRANCH}.`);
  }

  if (params.expectedHeadSha && params.expectedHeadSha !== headSha) {
    throw new GitHubSyncConflictError(
      `main moved to ${headSha.slice(0, 8)} before commit message replacement.`,
      { headSha }
    );
  }

  const headCommitRes = await githubRequest<{
    sha: string;
    tree?: { sha?: string };
    parents?: Array<{ sha?: string }>;
    author?: { name?: string; email?: string; date?: string };
    committer?: { name?: string; email?: string; date?: string };
  }>(`/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/commits/${headSha}`, {
    token,
  });

  const treeSha = headCommitRes.data?.tree?.sha?.trim() || '';
  if (!treeSha) {
    throw new Error(`Commit ${headSha} is missing a tree SHA.`);
  }
  const parents = (headCommitRes.data?.parents || [])
    .map((p) => p.sha?.trim() || '')
    .filter(Boolean);

  const author =
    headCommitRes.data?.author?.name && headCommitRes.data?.author?.email
      ? {
          name: headCommitRes.data.author.name,
          email: headCommitRes.data.author.email,
          ...(headCommitRes.data.author.date ? { date: headCommitRes.data.author.date } : {}),
        }
      : undefined;

  const committer =
    headCommitRes.data?.committer?.name && headCommitRes.data?.committer?.email
      ? {
          name: headCommitRes.data.committer.name,
          email: headCommitRes.data.committer.email,
          ...(headCommitRes.data.committer.date ? { date: headCommitRes.data.committer.date } : {}),
        }
      : undefined;

  const newCommitRes = await githubRequest<{ sha: string; html_url?: string }>(
    `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/commits`,
    {
      method: 'POST',
      token,
      body: {
        message: commitMessage,
        tree: treeSha,
        parents,
        ...(author ? { author } : {}),
        ...(committer ? { committer } : {}),
      },
    }
  );

  const newSha = newCommitRes.data.sha;
  await githubRequest(
    `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/refs/heads/${GITHUB_BASE_BRANCH}`,
    {
      method: 'PATCH',
      token,
      body: { sha: newSha, force: true },
    }
  );

  void syncGitMirrorHeadRef({ branch: GITHUB_BASE_BRANCH, headSha: newSha }).catch(() => {});
  await recordSyncMutationWorkflowExecution({
    actionType: 'sync-push',
    title: commitMessage.split('\n')[0],
    summary: `Reworded main HEAD ${headSha.slice(0, 8)} -> ${newSha.slice(0, 8)} with clean commit message (tree ${treeSha.slice(0, 8)} unchanged).`,
    headSha: newSha,
    commitSha: newSha,
    branchName: GITHUB_BASE_BRANCH,
    filesChanged: [],
  }).catch(() => {});

  return {
    previousSha: headSha,
    commitSha: newSha,
    commitUrl:
      newCommitRes.data.html_url ||
      `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/commit/${newSha}`,
    branchName: GITHUB_BASE_BRANCH,
    commitMessage,
  };
}

