import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  listToolUpgradeProposalsFromDb,
  listToolUpgradesFromDb,
  updateToolUpgradeProposalAdrPathInDb,
  updateToolUpgradeProposalStatusInDb,
  upsertToolUpgradeSnapshotInDb,
  type ToolUpgradeProposalRecord,
  type ToolUpgradeRecord,
} from './neonDb.ts';
import {
  getDbosSdkVersion,
  recordSessionEvent,
  runToolUpgradeWatchWorkflowExecution,
} from './sessionDbos.ts';

const execFileAsync = promisify(execFile);

const ROOT_DIR = process.cwd();
const MEM_ROOT = process.env.EXONOVEL_MEMORY_ROOT || '/root/.exonovel-memory';
const UPSTREAM_MANIFEST = path.join(ROOT_DIR, 'docs', 'memory-upstream.json');
const MEMORY_STATE_FILE = path.join(MEM_ROOT, 'runtime', 'state.json');

export interface ToolMonitorStatusPayload {
  ok: boolean;
  tools: ToolUpgradeRecord[];
  proposals: ToolUpgradeProposalRecord[];
  openProposalCount: number;
  upgradeAvailableCount: number;
  lastScanAt: string | null;
}

function readInstalledVenvPackageInfo(
  venvDir: string,
  pkgName: string
): { version: string | null; mtimeIso: string | null } {
  try {
    const libDir = path.join(venvDir, 'lib');
    if (!fs.existsSync(libDir)) return { version: null, mtimeIso: null };
    const pyDirs = fs.readdirSync(libDir).filter((d) => d.startsWith('python'));
    const normalizedPkg = pkgName.toLowerCase().replace(/-/g, '_');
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
            let mtimeIso: string | null = null;
            try {
              const st = fs.statSync(metaPath);
              if (st.mtime.getUTCFullYear() >= 2020) {
                mtimeIso = st.mtime.toISOString();
              }
            } catch {
              // Ignore stat issues
            }
            if (m?.[1]) return { version: m[1].trim(), mtimeIso };
          }
        }
      }
    }
  } catch {
    // Non-fatal fallback
  }
  return { version: null, mtimeIso: null };
}

function normalizeVersionRaw(raw: string | null | undefined, binaryPrefix?: string): string | null {
  if (!raw) return null;
  let cleaned = raw.trim();
  if (binaryPrefix) {
    cleaned = cleaned.replace(new RegExp(`^${binaryPrefix}\\s*`, 'i'), '').trim();
  }
  cleaned = cleaned.replace(/^v(?=\d)/i, '').trim();
  return cleaned || null;
}

function parseSemverParts(raw: string | null | undefined): [number, number, number] | null {
  if (!raw) return null;
  const cleaned = normalizeVersionRaw(raw);
  if (!cleaned) return null;
  const match = cleaned.match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3] || '0', 10);
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) {
    return null;
  }
  return [major, minor, patch];
}

export function compareSemver(aRaw: string | null | undefined, bRaw: string | null | undefined): number {
  const a = parseSemverParts(aRaw);
  const b = parseSemverParts(bRaw);
  if (!a || !b) {
    const cleanA = normalizeVersionRaw(aRaw) || '';
    const cleanB = normalizeVersionRaw(bRaw) || '';
    if (cleanA === cleanB) return 0;
    return cleanA.localeCompare(cleanB);
  }
  for (let i = 0; i < 3; i += 1) {
    if (a[i] > b[i]) return 1;
    if (a[i] < b[i]) return -1;
  }
  return 0;
}

function buildGithubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'WorkspaceToolMonitor/1.0',
  };
  const pat = process.env.GITHUB_PAT?.trim();
  if (pat) {
    headers.Authorization = `Bearer ${pat}`;
  }
  return headers;
}

function summarizeReleaseText(raw: string | null | undefined, maxLen = 280): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trimEnd()}…` : cleaned;
}

interface NpmRegistryMetadata {
  version: string | null;
  releaseUrl: string;
  timeByVersion: Record<string, string>;
}

async function fetchNpmRegistryInfo(pkg: string): Promise<NpmRegistryMetadata> {
  const encoded = encodeURIComponent(pkg);
  const releaseUrl = `https://www.npmjs.com/package/${pkg}`;
  try {
    const res = await fetch(`https://registry.npmjs.org/${encoded}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'WorkspaceToolMonitor/1.0' },
      signal: AbortSignal.timeout(12_000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        'dist-tags'?: { latest?: unknown };
        time?: Record<string, unknown>;
      };
      const rawLatest = data['dist-tags']?.latest;
      const version = typeof rawLatest === 'string' ? normalizeVersionRaw(rawLatest) : null;
      const timeByVersion: Record<string, string> = {};
      if (data.time && typeof data.time === 'object') {
        for (const [k, v] of Object.entries(data.time)) {
          if (typeof v === 'string' && !k.startsWith('created') && !k.startsWith('modified')) {
            const norm = normalizeVersionRaw(k);
            if (norm) timeByVersion[norm] = v;
            timeByVersion[k] = v;
          }
        }
      }
      return { version, releaseUrl, timeByVersion };
    }
  } catch {
    // Fallback to /latest endpoint
  }
  const res = await fetch(`https://registry.npmjs.org/${encoded}/latest`, {
    headers: { Accept: 'application/json', 'User-Agent': 'WorkspaceToolMonitor/1.0' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    return { version: null, releaseUrl, timeByVersion: {} };
  }
  const data = (await res.json()) as { version?: unknown };
  const version = typeof data.version === 'string' ? normalizeVersionRaw(data.version) : null;
  return { version, releaseUrl, timeByVersion: {} };
}

interface PypiMetadata {
  version: string | null;
  releaseUrl: string;
  dateByVersion: Record<string, string>;
}

async function fetchPypiPackageInfo(pkg: string): Promise<PypiMetadata> {
  const encoded = encodeURIComponent(pkg);
  const releaseUrl = `https://pypi.org/project/${pkg}/`;
  const res = await fetch(`https://pypi.org/pypi/${encoded}/json`, {
    headers: { Accept: 'application/json', 'User-Agent': 'WorkspaceToolMonitor/1.0' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    return { version: null, releaseUrl, dateByVersion: {} };
  }
  const data = (await res.json()) as {
    info?: { version?: unknown };
    releases?: Record<string, Array<{ upload_time_iso_8601?: unknown; upload_time?: unknown }>>;
  };
  const version =
    typeof data.info?.version === 'string' ? normalizeVersionRaw(data.info.version) : null;
  const dateByVersion: Record<string, string> = {};
  if (data.releases && typeof data.releases === 'object') {
    for (const [relVer, files] of Object.entries(data.releases)) {
      if (!Array.isArray(files) || files.length === 0) continue;
      const firstDate =
        typeof files[0]?.upload_time_iso_8601 === 'string'
          ? files[0].upload_time_iso_8601
          : typeof files[0]?.upload_time === 'string'
            ? files[0].upload_time
            : null;
      if (firstDate) {
        const norm = normalizeVersionRaw(relVer);
        if (norm) dateByVersion[norm] = firstDate;
        dateByVersion[relVer] = firstDate;
      }
    }
  }
  return {
    version,
    releaseUrl,
    dateByVersion,
  };
}

interface GithubReleaseEntry {
  version: string | null;
  tagName: string;
  releaseUrl: string;
  releaseTitle: string | null;
  releasePublishedAt: string | null;
  releaseNews: string | null;
}

interface GithubRepoMetadata {
  latest: GithubReleaseEntry | null;
  releasesByVersion: Record<string, GithubReleaseEntry>;
  commitByTagOrVersion: Record<string, string>;
  defaultReleaseUrl: string;
}

export function matchVersionKeyInRecord<T>(
  map: Record<string, T>,
  version: string | null | undefined,
  extraPrefixes: string[] = []
): T | null {
  if (!version) return null;
  const clean = normalizeVersionRaw(version) || version.trim();
  const candidates = [
    version.trim(),
    clean,
    `v${clean}`,
    ...extraPrefixes.flatMap((p) => [`${p}${clean}`, `${p}v${clean}`]),
  ];
  for (const cand of candidates) {
    if (cand in map) return map[cand];
  }
  const parts = parseSemverParts(clean);
  if (parts && parts[2] === 0) {
    const shortTag = `${parts[0]}.${parts[1]}`;
    for (const cand of [shortTag, `v${shortTag}`]) {
      if (cand in map) return map[cand];
    }
  }
  return null;
}

async function fetchGithubReleasesAndTags(repo: string): Promise<GithubRepoMetadata> {
  const defaultReleaseUrl = `https://github.com/${repo}/releases`;
  const headers = buildGithubHeaders();
  const [relRes, latestRes, tagsRes] = await Promise.all([
    fetch(`https://api.github.com/repos/${repo}/releases?per_page=30`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null),
    fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null),
    fetch(`https://api.github.com/repos/${repo}/tags?per_page=40`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null),
  ]);

  const releasesByVersion: Record<string, GithubReleaseEntry> = {};
  let latest: GithubReleaseEntry | null = null;

  const parseReleaseObj = (data: {
    tag_name?: unknown;
    name?: unknown;
    html_url?: unknown;
    published_at?: unknown;
    body?: unknown;
  }): GithubReleaseEntry | null => {
    const tagName = typeof data.tag_name === 'string' ? data.tag_name.trim() : '';
    const ver = tagName ? normalizeVersionRaw(tagName) : null;
    if (!tagName && !ver) return null;
    return {
      version: ver,
      tagName,
      releaseUrl: typeof data.html_url === 'string' ? data.html_url : defaultReleaseUrl,
      releaseTitle: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : tagName || ver,
      releasePublishedAt: typeof data.published_at === 'string' ? data.published_at : null,
      releaseNews: summarizeReleaseText(typeof data.body === 'string' ? data.body : null),
    };
  };

  if (relRes?.ok) {
    const list = (await relRes.json()) as Array<Record<string, unknown>>;
    if (Array.isArray(list)) {
      for (const item of list) {
        const entry = parseReleaseObj(item);
        if (!entry) continue;
        if (!latest) latest = entry;
        if (entry.version) releasesByVersion[entry.version] = entry;
        if (entry.tagName) releasesByVersion[entry.tagName] = entry;
      }
    }
  }

  if (latestRes?.ok) {
    const entry = parseReleaseObj((await latestRes.json()) as Record<string, unknown>);
    if (entry) {
      latest = entry;
      if (entry.version) releasesByVersion[entry.version] = entry;
      if (entry.tagName) releasesByVersion[entry.tagName] = entry;
    }
  }

  const commitByTagOrVersion: Record<string, string> = {};
  if (tagsRes?.ok) {
    const tags = (await tagsRes.json()) as Array<{ name?: unknown; commit?: { sha?: unknown } }>;
    if (Array.isArray(tags)) {
      for (const t of tags) {
        const name = typeof t.name === 'string' ? t.name.trim() : '';
        const sha = typeof t.commit?.sha === 'string' ? t.commit.sha.trim() : '';
        if (!name || !sha) continue;
        const shortSha = sha.slice(0, 8);
        commitByTagOrVersion[name] = shortSha;
        const norm = normalizeVersionRaw(name);
        if (norm) commitByTagOrVersion[norm] = shortSha;
        const atIdx = name.lastIndexOf('@');
        if (atIdx !== -1) {
          const pkgVer = normalizeVersionRaw(name.slice(atIdx + 1));
          if (pkgVer && !(pkgVer in commitByTagOrVersion)) {
            commitByTagOrVersion[pkgVer] = shortSha;
          }
        }
      }
    }
  }

  return {
    latest,
    releasesByVersion,
    commitByTagOrVersion,
    defaultReleaseUrl,
  };
}

async function fetchGithubHeadCommit(repo: string, branch = 'main'): Promise<{
  sha: string | null;
  shortSha: string | null;
  releaseUrl: string | null;
  releaseTitle: string | null;
  releasePublishedAt: string | null;
  releaseNews: string | null;
}> {
  const res = await fetch(
    `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(branch)}`,
    {
      headers: buildGithubHeaders(),
      signal: AbortSignal.timeout(10_000),
    }
  );
  if (!res.ok) {
    return {
      sha: null,
      shortSha: null,
      releaseUrl: `https://github.com/${repo}/commits/${branch}`,
      releaseTitle: null,
      releasePublishedAt: null,
      releaseNews: null,
    };
  }
  const data = (await res.json()) as {
    sha?: unknown;
    html_url?: unknown;
    commit?: {
      message?: unknown;
      committer?: { date?: unknown };
    };
  };
  const sha = typeof data.sha === 'string' ? data.sha.trim() : null;
  const shortSha = sha ? sha.slice(0, 8) : null;
  const rawMsg = typeof data.commit?.message === 'string' ? data.commit.message : '';
  const headline = rawMsg.split(/\r?\n/)[0]?.trim() || shortSha || null;
  return {
    sha,
    shortSha,
    releaseUrl:
      typeof data.html_url === 'string'
        ? data.html_url
        : `https://github.com/${repo}/commits/${branch}`,
    releaseTitle: headline,
    releasePublishedAt:
      typeof data.commit?.committer?.date === 'string' ? data.commit.committer.date : null,
    releaseNews: summarizeReleaseText(rawMsg, 260),
  };
}

async function readBinaryVersionAndMtime(
  binPaths: string[],
  prefix: string,
  stateVersion?: string | null
): Promise<{ version: string | null; mtimeIso: string | null }> {
  for (const binPath of binPaths) {
    if (!fs.existsSync(binPath)) continue;
    let mtimeIso: string | null = null;
    try {
      const real = fs.realpathSync(binPath);
      const st = fs.statSync(real);
      // Guard against archive epoch timestamps (e.g., 1970-01-01 tar headers)
      if (st.mtime.getUTCFullYear() >= 2024) {
        mtimeIso = st.mtime.toISOString();
      }
    } catch {
      // Ignore stat errors
    }
    try {
      const { stdout } = await execFileAsync(binPath, ['--version'], { timeout: 3000 });
      const ver = normalizeVersionRaw(stdout, prefix);
      if (ver) return { version: ver, mtimeIso };
    } catch {
      // Fall through to state.json version if available
    }
    if (stateVersion) {
      return { version: normalizeVersionRaw(stateVersion), mtimeIso };
    }
  }
  if (stateVersion) {
    return { version: normalizeVersionRaw(stateVersion), mtimeIso: null };
  }
  return { version: null, mtimeIso: null };
}

function readNodePackageInfo(pkgParts: string[]): {
  version: string | null;
  mtimeIso: string | null;
} {
  try {
    const pkgPath = path.join(ROOT_DIR, 'node_modules', ...pkgParts, 'package.json');
    if (!fs.existsSync(pkgPath)) return { version: null, mtimeIso: null };
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    let mtimeIso: string | null = null;
    try {
      const st = fs.statSync(pkgPath);
      if (st.mtime.getUTCFullYear() >= 2020) {
        mtimeIso = st.mtime.toISOString();
      }
    } catch {
      // Ignore stat issues
    }
    return {
      version: typeof parsed.version === 'string' ? normalizeVersionRaw(parsed.version) : null,
      mtimeIso,
    };
  } catch {
    return { version: null, mtimeIso: null };
  }
}

function readMemoryStateSpecs(): {
  codebaseMemoryVersion: string | null;
  opencodeVersion: string | null;
} {
  try {
    if (!fs.existsSync(MEMORY_STATE_FILE)) {
      return { codebaseMemoryVersion: null, opencodeVersion: null };
    }
    const parsed = JSON.parse(fs.readFileSync(MEMORY_STATE_FILE, 'utf8')) as {
      codebase_memory_version?: unknown;
      opencode_version?: unknown;
      specs?: {
        codebase_memory_version?: unknown;
        opencode_version?: unknown;
      };
    };
    const cbmRaw = parsed.specs?.codebase_memory_version ?? parsed.codebase_memory_version;
    const ocRaw = parsed.specs?.opencode_version ?? parsed.opencode_version;
    return {
      codebaseMemoryVersion: typeof cbmRaw === 'string' ? normalizeVersionRaw(cbmRaw) : null,
      opencodeVersion: typeof ocRaw === 'string' ? normalizeVersionRaw(ocRaw) : null,
    };
  } catch {
    return { codebaseMemoryVersion: null, opencodeVersion: null };
  }
}

export function readExcalidrawInstalledInfoFromFiles(
  stateFilePath = MEMORY_STATE_FILE,
  manifestFilePath = UPSTREAM_MANIFEST
): { commit: string | null; dateIso: string | null } {
  let commit: string | null = null;
  let dateIso: string | null = null;
  try {
    if (fs.existsSync(stateFilePath)) {
      const parsed = JSON.parse(fs.readFileSync(stateFilePath, 'utf8')) as {
        upstream_commit?: unknown;
      };
      if (typeof parsed.upstream_commit === 'string' && parsed.upstream_commit.trim()) {
        commit = parsed.upstream_commit.trim().slice(0, 8);
      } else if (
        parsed.upstream_commit &&
        typeof parsed.upstream_commit === 'object' &&
        !Array.isArray(parsed.upstream_commit)
      ) {
        const obj = parsed.upstream_commit as {
          commit_sha?: unknown;
          commit_date?: unknown;
          committed_at?: unknown;
          synced_at?: unknown;
        };
        if (typeof obj.commit_sha === 'string' && obj.commit_sha.trim()) {
          commit = obj.commit_sha.trim().slice(0, 8);
        }
        if (typeof obj.commit_date === 'string' && obj.commit_date.trim()) {
          dateIso = obj.commit_date.trim();
        } else if (typeof obj.committed_at === 'string' && obj.committed_at.trim()) {
          dateIso = obj.committed_at.trim();
        } else if (typeof obj.synced_at === 'string' && obj.synced_at.trim()) {
          dateIso = obj.synced_at.trim();
        }
      }
    }
  } catch {
    // Fallback to manifest
  }
  if (!commit || !dateIso) {
    try {
      if (fs.existsSync(manifestFilePath)) {
        const parsed = JSON.parse(fs.readFileSync(manifestFilePath, 'utf8')) as {
          upstream?: {
            commit_sha?: unknown;
            commit_date?: unknown;
            committed_at?: unknown;
            synced_at?: unknown;
          };
        };
        if (!commit && typeof parsed.upstream?.commit_sha === 'string' && parsed.upstream.commit_sha.trim()) {
          commit = parsed.upstream.commit_sha.trim().slice(0, 8);
        }
        if (!dateIso) {
          if (typeof parsed.upstream?.commit_date === 'string' && parsed.upstream.commit_date.trim()) {
            dateIso = parsed.upstream.commit_date.trim();
          } else if (
            typeof parsed.upstream?.committed_at === 'string' &&
            parsed.upstream.committed_at.trim()
          ) {
            dateIso = parsed.upstream.committed_at.trim();
          } else if (typeof parsed.upstream?.synced_at === 'string' && parsed.upstream.synced_at.trim()) {
            dateIso = parsed.upstream.synced_at.trim();
          }
        }
      }
    } catch {
      // Non-fatal
    }
  }
  return { commit, dateIso };
}

export function readExcalidrawInstalledCommitFromFiles(
  stateFilePath = MEMORY_STATE_FILE,
  manifestFilePath = UPSTREAM_MANIFEST
): string | null {
  return readExcalidrawInstalledInfoFromFiles(stateFilePath, manifestFilePath).commit;
}

function slugVersionForProposalId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

let activeScanPromise: Promise<{
  tools: ToolUpgradeRecord[];
  createdProposals: ToolUpgradeProposalRecord[];
  workflowId: string | null;
}> | null = null;

export async function scanToolUpgradesAndNews(triggerSource = 'manual'): Promise<{
  tools: ToolUpgradeRecord[];
  createdProposals: ToolUpgradeProposalRecord[];
  workflowId: string | null;
}> {
  if (activeScanPromise) return activeScanPromise;

  activeScanPromise = (async () => {
    const nowIso = new Date().toISOString();
    const stateSpecs = readMemoryStateSpecs();

    const [
      cbmBin,
      opencodeBin,
      dbosNpm,
      dbosGh,
      ladybugPypi,
      ladybugGh,
      cbmGh,
      opencodeGh,
      pgNpm,
      pgGh,
      excalidrawCommit,
    ] = await Promise.all([
      readBinaryVersionAndMtime(
        ['/usr/local/bin/codebase-memory-mcp', path.join(MEM_ROOT, 'bin', 'codebase-memory-mcp')],
        'codebase-memory-mcp',
        stateSpecs.codebaseMemoryVersion
      ),
      readBinaryVersionAndMtime(
        ['/usr/local/bin/opencode', path.join(MEM_ROOT, 'bin', 'opencode')],
        'opencode',
        stateSpecs.opencodeVersion
      ),
      fetchNpmRegistryInfo('@dbos-inc/dbos-sdk').catch(() => ({
        version: null,
        releaseUrl: 'https://www.npmjs.com/package/@dbos-inc/dbos-sdk',
        timeByVersion: {},
      })),
      fetchGithubReleasesAndTags('dbos-inc/dbos-transact-ts').catch(() => ({
        latest: null,
        releasesByVersion: {},
        commitByTagOrVersion: {},
        defaultReleaseUrl: 'https://github.com/dbos-inc/dbos-transact-ts/releases',
      })),
      fetchPypiPackageInfo('ladybug').catch(() => ({
        version: null,
        releaseUrl: 'https://pypi.org/project/ladybug/',
        dateByVersion: {},
      })),
      fetchGithubReleasesAndTags('LadybugDB/ladybug').catch(() => ({
        latest: null,
        releasesByVersion: {},
        commitByTagOrVersion: {},
        defaultReleaseUrl: 'https://github.com/LadybugDB/ladybug/releases',
      })),
      fetchGithubReleasesAndTags('DeusData/codebase-memory-mcp').catch(() => ({
        latest: null,
        releasesByVersion: {},
        commitByTagOrVersion: {},
        defaultReleaseUrl: 'https://github.com/DeusData/codebase-memory-mcp/releases',
      })),
      fetchGithubReleasesAndTags('anomalyco/opencode').catch(() => ({
        latest: null,
        releasesByVersion: {},
        commitByTagOrVersion: {},
        defaultReleaseUrl: 'https://github.com/anomalyco/opencode/releases',
      })),
      fetchNpmRegistryInfo('pg').catch(() => ({
        version: null,
        releaseUrl: 'https://www.npmjs.com/package/pg',
        timeByVersion: {},
      })),
      fetchGithubReleasesAndTags('brianc/node-postgres').catch(() => ({
        latest: null,
        releasesByVersion: {},
        commitByTagOrVersion: {},
        defaultReleaseUrl: 'https://github.com/brianc/node-postgres/releases',
      })),
      fetchGithubHeadCommit('adamosophy/Excalidraw-rs', 'main').catch(() => ({
        sha: null,
        shortSha: null,
        releaseUrl: 'https://github.com/adamosophy/Excalidraw-rs/commits/main',
        releaseTitle: null,
        releasePublishedAt: null,
        releaseNews: null,
      })),
    ]);

    const dbosPkg = readNodePackageInfo(['@dbos-inc', 'dbos-sdk']);
    const dbosInstalled = normalizeVersionRaw(getDbosSdkVersion()) || dbosPkg.version;
    const ladybugPkg = readInstalledVenvPackageInfo(path.join(MEM_ROOT, 'ladybug-venv'), 'ladybug');
    const ladybugInstalled = normalizeVersionRaw(ladybugPkg.version);
    const cbmInstalled = cbmBin.version;
    const opencodeInstalled = opencodeBin.version;
    const pgPkg = readNodePackageInfo(['pg']);
    const pgInstalled = pgPkg.version;
    const excalidrawInstalledInfo = readExcalidrawInstalledInfoFromFiles();
    const excalidrawInstalled = excalidrawInstalledInfo.commit;

    const dbosLatest = dbosNpm.version || dbosGh.latest?.version || null;
    const ladybugLatest = ladybugPypi.version || ladybugGh.latest?.version || null;
    const cbmLatest = cbmGh.latest?.version || null;
    const opencodeLatest = opencodeGh.latest?.version || null;
    const pgLatest = pgNpm.version || pgGh.latest?.version || null;
    const excalidrawLatest = excalidrawCommit.shortSha;

    const dbosInstalledRel = matchVersionKeyInRecord(dbosGh.releasesByVersion, dbosInstalled);
    const dbosInstalledDate =
      matchVersionKeyInRecord(dbosNpm.timeByVersion, dbosInstalled) ||
      dbosInstalledRel?.releasePublishedAt ||
      dbosPkg.mtimeIso;
    const dbosLatestDate =
      matchVersionKeyInRecord(dbosNpm.timeByVersion, dbosLatest) ||
      dbosGh.latest?.releasePublishedAt ||
      null;
    const dbosInstalledCommit = matchVersionKeyInRecord(
      dbosGh.commitByTagOrVersion,
      dbosInstalled
    );
    const dbosLatestCommit = matchVersionKeyInRecord(dbosGh.commitByTagOrVersion, dbosLatest);

    const ladybugInstalledRel = matchVersionKeyInRecord(
      ladybugGh.releasesByVersion,
      ladybugInstalled
    );
    const ladybugInstalledDate =
      matchVersionKeyInRecord(ladybugPypi.dateByVersion, ladybugInstalled) ||
      ladybugInstalledRel?.releasePublishedAt ||
      ladybugPkg.mtimeIso;
    const ladybugLatestDate =
      matchVersionKeyInRecord(ladybugPypi.dateByVersion, ladybugLatest) ||
      ladybugGh.latest?.releasePublishedAt ||
      null;
    const ladybugInstalledCommit = matchVersionKeyInRecord(
      ladybugGh.commitByTagOrVersion,
      ladybugInstalled
    );
    const ladybugLatestCommit = matchVersionKeyInRecord(
      ladybugGh.commitByTagOrVersion,
      ladybugLatest
    );

    const cbmInstalledRel = matchVersionKeyInRecord(cbmGh.releasesByVersion, cbmInstalled);
    const cbmInstalledDate = cbmInstalledRel?.releasePublishedAt || cbmBin.mtimeIso;
    const cbmLatestDate = cbmGh.latest?.releasePublishedAt || null;
    const cbmInstalledCommit = matchVersionKeyInRecord(cbmGh.commitByTagOrVersion, cbmInstalled);
    const cbmLatestCommit = matchVersionKeyInRecord(cbmGh.commitByTagOrVersion, cbmLatest);

    const ocInstalledRel = matchVersionKeyInRecord(
      opencodeGh.releasesByVersion,
      opencodeInstalled
    );
    const ocInstalledDate = ocInstalledRel?.releasePublishedAt || opencodeBin.mtimeIso;
    const ocLatestDate = opencodeGh.latest?.releasePublishedAt || null;
    const ocInstalledCommit = matchVersionKeyInRecord(
      opencodeGh.commitByTagOrVersion,
      opencodeInstalled
    );
    const ocLatestCommit = matchVersionKeyInRecord(
      opencodeGh.commitByTagOrVersion,
      opencodeLatest
    );

    const pgInstalledRel = matchVersionKeyInRecord(pgGh.releasesByVersion, pgInstalled, ['pg@']);
    const pgInstalledDate =
      matchVersionKeyInRecord(pgNpm.timeByVersion, pgInstalled) ||
      pgInstalledRel?.releasePublishedAt ||
      pgPkg.mtimeIso;
    const pgLatestDate =
      matchVersionKeyInRecord(pgNpm.timeByVersion, pgLatest) ||
      pgGh.latest?.releasePublishedAt ||
      null;
    const pgInstalledCommit = matchVersionKeyInRecord(pgGh.commitByTagOrVersion, pgInstalled, [
      'pg@',
    ]);
    const pgLatestCommit = matchVersionKeyInRecord(pgGh.commitByTagOrVersion, pgLatest, ['pg@']);

    const snapshots: ToolUpgradeRecord[] = [
      {
        toolKey: 'dbos',
        displayName: 'DBOS SDK (@dbos-inc/dbos-sdk)',
        ecosystem: 'npm',
        installedVersion: dbosInstalled,
        installedDate: dbosInstalledDate,
        installedCommit: dbosInstalledCommit,
        latestVersion: dbosLatest,
        latestDate: dbosLatestDate,
        latestCommit: dbosLatestCommit,
        releaseUrl: dbosGh.latest?.releaseUrl || dbosNpm.releaseUrl,
        releaseTitle:
          dbosGh.latest?.releaseTitle || (dbosLatest ? `@dbos-inc/dbos-sdk ${dbosLatest}` : null),
        releasePublishedAt: dbosLatestDate,
        releaseNews: dbosGh.latest?.releaseNews || null,
        upgradeAvailable:
          Boolean(dbosInstalled && dbosLatest) && compareSemver(dbosLatest, dbosInstalled) > 0,
        checkedAt: nowIso,
      },
      {
        toolKey: 'ladybugdb',
        displayName: 'LadybugDB',
        ecosystem: 'pypi',
        installedVersion: ladybugInstalled,
        installedDate: ladybugInstalledDate,
        installedCommit: ladybugInstalledCommit,
        latestVersion: ladybugLatest,
        latestDate: ladybugLatestDate,
        latestCommit: ladybugLatestCommit,
        releaseUrl: ladybugGh.latest?.releaseUrl || ladybugPypi.releaseUrl,
        releaseTitle:
          ladybugGh.latest?.releaseTitle || (ladybugLatest ? `ladybug ${ladybugLatest}` : null),
        releasePublishedAt: ladybugLatestDate,
        releaseNews: ladybugGh.latest?.releaseNews || null,
        upgradeAvailable:
          Boolean(ladybugInstalled && ladybugLatest) &&
          compareSemver(ladybugLatest, ladybugInstalled) > 0,
        checkedAt: nowIso,
      },
      {
        toolKey: 'codebase-memory-mcp',
        displayName: 'codebase-memory-mcp',
        ecosystem: 'github',
        installedVersion: cbmInstalled,
        installedDate: cbmInstalledDate,
        installedCommit: cbmInstalledCommit,
        latestVersion: cbmLatest,
        latestDate: cbmLatestDate,
        latestCommit: cbmLatestCommit,
        releaseUrl: cbmGh.latest?.releaseUrl || cbmGh.defaultReleaseUrl,
        releaseTitle: cbmGh.latest?.releaseTitle || null,
        releasePublishedAt: cbmLatestDate,
        releaseNews: cbmGh.latest?.releaseNews || null,
        upgradeAvailable:
          Boolean(cbmInstalled && cbmLatest) && compareSemver(cbmLatest, cbmInstalled) > 0,
        checkedAt: nowIso,
      },
      {
        toolKey: 'opencode',
        displayName: 'OpenCode CLI',
        ecosystem: 'github',
        installedVersion: opencodeInstalled,
        installedDate: ocInstalledDate,
        installedCommit: ocInstalledCommit,
        latestVersion: opencodeLatest,
        latestDate: ocLatestDate,
        latestCommit: ocLatestCommit,
        releaseUrl: opencodeGh.latest?.releaseUrl || opencodeGh.defaultReleaseUrl,
        releaseTitle: opencodeGh.latest?.releaseTitle || null,
        releasePublishedAt: ocLatestDate,
        releaseNews: opencodeGh.latest?.releaseNews || null,
        upgradeAvailable:
          Boolean(opencodeInstalled && opencodeLatest) &&
          compareSemver(opencodeLatest, opencodeInstalled) > 0,
        checkedAt: nowIso,
      },
      {
        toolKey: 'pg',
        displayName: 'pg (PostgreSQL client)',
        ecosystem: 'npm',
        installedVersion: pgInstalled,
        installedDate: pgInstalledDate,
        installedCommit: pgInstalledCommit,
        latestVersion: pgLatest,
        latestDate: pgLatestDate,
        latestCommit: pgLatestCommit,
        releaseUrl: pgGh.latest?.releaseUrl || pgNpm.releaseUrl,
        releaseTitle: pgGh.latest?.releaseTitle || (pgLatest ? `pg ${pgLatest}` : null),
        releasePublishedAt: pgLatestDate,
        releaseNews: pgGh.latest?.releaseNews || null,
        upgradeAvailable:
          Boolean(pgInstalled && pgLatest) && compareSemver(pgLatest, pgInstalled) > 0,
        checkedAt: nowIso,
      },
      {
        toolKey: 'excalidraw-rs',
        displayName: 'Excalidraw-rs Memory Factory',
        ecosystem: 'github',
        installedVersion: excalidrawInstalled,
        installedDate: excalidrawInstalledInfo.dateIso,
        installedCommit: excalidrawInstalled,
        latestVersion: excalidrawLatest,
        latestDate: excalidrawCommit.releasePublishedAt,
        latestCommit: excalidrawLatest,
        releaseUrl: excalidrawCommit.releaseUrl,
        releaseTitle: excalidrawCommit.releaseTitle,
        releasePublishedAt: excalidrawCommit.releasePublishedAt,
        releaseNews: excalidrawCommit.releaseNews,
        upgradeAvailable: Boolean(
          excalidrawInstalled &&
            excalidrawLatest &&
            excalidrawInstalled.toLowerCase() !== excalidrawLatest.toLowerCase()
        ),
        checkedAt: nowIso,
      },
    ];

    const proposalsToCreate = buildProposalsFromToolSnapshots(snapshots);
    const workflowRes = await runToolUpgradeWatchWorkflowExecution({
      triggerSource,
      snapshots,
      proposalsToCreate,
    });

    return {
      tools: snapshots,
      createdProposals: workflowRes.createdProposals,
      workflowId: workflowRes.workflowId,
    };
  })().finally(() => {
    activeScanPromise = null;
  });

  return activeScanPromise;
}

export async function scanToolUpgradesIfStale(
  maxAgeMs = 6 * 60 * 60 * 1000,
  triggerSource = 'startup'
): Promise<{
  tools: ToolUpgradeRecord[];
  createdProposals: ToolUpgradeProposalRecord[];
  workflowId: string | null;
  skippedFresh: boolean;
}> {
  const status = await getToolUpgradeMonitorStatus().catch(() => null);
  if (status && status.tools.length >= 6 && status.lastScanAt) {
    const parsedMs = Date.parse(status.lastScanAt);
    if (Number.isFinite(parsedMs) && Date.now() - parsedMs < maxAgeMs) {
      return {
        tools: status.tools,
        createdProposals: [],
        workflowId: null,
        skippedFresh: true,
      };
    }
  }
  const fresh = await scanToolUpgradesAndNews(triggerSource);
  return {
    ...fresh,
    skippedFresh: false,
  };
}

function nextAgentMemoryAdrRelPath(toolKey: string, toVersion: string, rootDir = ROOT_DIR): string {
  const dir = path.join(rootDir, 'docs', 'adr', '014-agent-memory');
  let maxNum = 1;
  try {
    if (fs.existsSync(dir)) {
      for (const name of fs.readdirSync(dir)) {
        const m = name.match(/^(\d{3})-/);
        if (m) {
          const n = Number.parseInt(m[1], 10);
          if (Number.isFinite(n) && n > maxNum) maxNum = n;
        }
      }
    }
  } catch {
    // Non-fatal fallback
  }
  const nextNum = String(maxNum + 1).padStart(3, '0');
  const toolSlug = toolKey.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 14) || 'tool';
  const verSlug = toVersion.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 12) || 'next';
  return `docs/adr/014-agent-memory/${nextNum}-${toolSlug}-${verSlug}.md`;
}

export function resolveProposalAdrPath(
  input: {
    proposalId?: string | null;
    toolKey: string;
    toVersion: string;
    adrPath?: string | null;
  },
  rootDir = ROOT_DIR
): string {
  if (input.adrPath) {
    const abs = path.join(rootDir, input.adrPath);
    if (fs.existsSync(abs)) return input.adrPath;
  }

  const adrSubDir = path.join(rootDir, 'docs', 'adr', '014-agent-memory');
  const cleanTool = input.toolKey.trim().toLowerCase();
  const cleanVer = input.toVersion.trim().toLowerCase();
  const verDash = cleanVer.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

  if (cleanTool === 'dbos' && cleanVer.startsWith('5.8')) {
    const candidate = 'docs/adr/014-agent-memory/002-dbos-5-8.md';
    if (fs.existsSync(path.join(rootDir, candidate))) return candidate;
  }
  if (cleanTool === 'excalidraw-rs') {
    const candidate = 'docs/adr/014-agent-memory/003-excalidraw-sync.md';
    if (fs.existsSync(path.join(rootDir, candidate))) return candidate;
  }

  try {
    if (fs.existsSync(adrSubDir)) {
      const files = fs.readdirSync(adrSubDir).filter((f) => f.endsWith('.md')).sort();
      for (const file of files) {
        const lower = file.toLowerCase();
        if (lower.includes(cleanTool) && (lower.includes(cleanVer) || (verDash && lower.includes(verDash)))) {
          return `docs/adr/014-agent-memory/${file}`;
        }
      }
      for (const file of files) {
        const content = fs.readFileSync(path.join(adrSubDir, file), 'utf8');
        if (
          (input.proposalId && content.includes(input.proposalId)) ||
          (content.toLowerCase().includes(cleanTool) && content.toLowerCase().includes(cleanVer))
        ) {
          return `docs/adr/014-agent-memory/${file}`;
        }
      }
    }
  } catch {
    // Fallback to parent ADRs below
  }

  if (cleanTool === 'pg') {
    const rel = 'docs/adr/006-stack/001-releases.md';
    if (fs.existsSync(path.join(rootDir, rel))) return rel;
  }
  const agentMem = 'docs/adr/014-agent-memory.md';
  if (fs.existsSync(path.join(rootDir, agentMem))) return agentMem;
  return 'docs/adr/006-stack/001-releases.md';
}

export function ensureProposalAdrDraft(
  proposal: {
    proposalId: string;
    toolKey: string;
    displayName: string;
    fromVersion: string | null;
    toVersion: string;
    title: string;
    summary: string;
    releaseUrl: string | null;
  },
  rootDir = ROOT_DIR
): string {
  const existing = resolveProposalAdrPath(proposal, rootDir);
  const isSpecificSubAdr = existing.startsWith('docs/adr/014-agent-memory/') && existing !== 'docs/adr/014-agent-memory.md';
  if (isSpecificSubAdr) return existing;

  const relPath = nextAgentMemoryAdrRelPath(proposal.toolKey, proposal.toVersion, rootDir);
  const absPath = path.join(rootDir, relPath);
  const numMatch = path.basename(relPath).match(/^(\d{3})-/);
  const subNum = numMatch ? numMatch[1] : '004';
  const today = new Date().toISOString().slice(0, 10);
  const fromLabel = proposal.fromVersion || 'untracked';
  const releaseLine = proposal.releaseUrl ? `- Upstream release reference: ${proposal.releaseUrl}\n` : '';
  const body = `# 014-${subNum}. ${proposal.title}

Date: ${today}
Status: Proposed (auto-generated from ${proposal.proposalId}; pending architectural verification)
Parent: [014-agent-memory](../014-agent-memory.md)
Related: [005-005](../005-docs-ui/005-admin-services.md), [006-001](../006-stack/001-releases.md), [006-002](../006-stack/002-sync-workflows.md)

## Context

Automated upstream release monitoring detected a newer upstream target for **${proposal.displayName}** (\`${proposal.toolKey}\`):

- Installed baseline: \`${fromLabel}\`
- Candidate target: \`${proposal.toVersion}\`
- Proposal identifier: \`${proposal.proposalId}\`
${releaseLine}
Summary from upstream release channel:

> ${proposal.summary}

## Evaluation Scope & ExoNovel Context

- **4 GB Container Budget**: Verify memory footprint and startup cache behavior against the workspace container ceiling.
- **Neon PostgreSQL & Scale-to-Zero**: Confirm no background polling loops or unpooled idle locks block Neon compute suspension.
- **Runtime Boundary**: Verify changes remain isolated to workspace tooling (\`sync-console/\`, \`scripts/memory/\`) without altering the Rust/Leptos production server unless explicitly scoped.
- **Rollback Plan**: Revert pinned manifest/package version and restart Sync Console or re-run \`scripts/memory/bootstrap_memory.py\`.
`;
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, body, 'utf8');
  return relPath;
}

export function buildProposalsFromToolSnapshots(snapshots: ToolUpgradeRecord[]): Array<{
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
}> {
  const out: Array<{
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
  }> = [];

  for (const snap of snapshots) {
    if (!snap.upgradeAvailable || !snap.latestVersion) continue;
    const verSlug = slugVersionForProposalId(snap.latestVersion);
    if (!verSlug) continue;
    const fromLabel = snap.installedVersion || 'untracked';
    const newsSuffix = snap.releaseNews ? ` Release summary: ${snap.releaseNews}` : '';
    const proposalId = `prop-${snap.toolKey}-${verSlug}`;
    const title = `Upgrade ${snap.displayName} from ${fromLabel} to ${snap.latestVersion}`;
    const summary = `Upstream ${snap.ecosystem} release ${snap.latestVersion} is newer than installed ${fromLabel}. Review compatibility before upgrading (auto-upgrade disabled).${newsSuffix}`;
    const adrPath = ensureProposalAdrDraft({
      proposalId,
      toolKey: snap.toolKey,
      displayName: snap.displayName,
      fromVersion: snap.installedVersion,
      toVersion: snap.latestVersion,
      title,
      summary,
      releaseUrl: snap.releaseUrl,
    });
    out.push({
      proposalId,
      toolKey: snap.toolKey,
      displayName: snap.displayName,
      fromVersion: snap.installedVersion,
      toVersion: snap.latestVersion,
      triggerKind: snap.releaseNews ? 'release+news' : 'release',
      title,
      summary,
      releaseUrl: snap.releaseUrl,
      adrPath,
    });
  }

  return out;
}

export async function getToolUpgradeMonitorStatus(): Promise<ToolMonitorStatusPayload> {
  const [rawTools, rawProposals] = await Promise.all([
    listToolUpgradesFromDb(),
    listToolUpgradeProposalsFromDb(),
  ]);

  const stateSpecs = readMemoryStateSpecs();
  const [cbmLive, opencodeLive] = await Promise.all([
    readBinaryVersionAndMtime(
      ['/usr/local/bin/codebase-memory-mcp', path.join(MEM_ROOT, 'bin', 'codebase-memory-mcp')],
      'codebase-memory-mcp',
      stateSpecs.codebaseMemoryVersion
    ).catch(() => ({ version: null, mtimeIso: null })),
    readBinaryVersionAndMtime(
      ['/usr/local/bin/opencode', path.join(MEM_ROOT, 'bin', 'opencode')],
      'opencode',
      stateSpecs.opencodeVersion
    ).catch(() => ({ version: null, mtimeIso: null })),
  ]);
  const ladybugLive = readInstalledVenvPackageInfo(path.join(MEM_ROOT, 'ladybug-venv'), 'ladybug');
  const excalidrawLive = readExcalidrawInstalledInfoFromFiles();

  const localInstalledByTool: Record<string, string | null> = {
    dbos:
      normalizeVersionRaw(getDbosSdkVersion()) ||
      readNodePackageInfo(['@dbos-inc', 'dbos-sdk']).version,
    pg: readNodePackageInfo(['pg']).version,
    'codebase-memory-mcp': normalizeVersionRaw(cbmLive.version),
    opencode: normalizeVersionRaw(opencodeLive.version),
    ladybugdb: normalizeVersionRaw(ladybugLive.version),
    'excalidraw-rs': excalidrawLive.commit,
  };

  const tools = rawTools.map((tool) => {
    const liveInstalled = localInstalledByTool[tool.toolKey];
    if (!liveInstalled) return tool;
    const expectedUpgradeAvail =
      tool.toolKey === 'excalidraw-rs'
        ? Boolean(tool.latestVersion) && tool.latestVersion !== liveInstalled
        : Boolean(tool.latestVersion) && compareSemver(tool.latestVersion, liveInstalled) > 0;
    if (liveInstalled === tool.installedVersion && expectedUpgradeAvail === tool.upgradeAvailable) {
      return tool;
    }
    const nextTool: ToolUpgradeRecord = {
      ...tool,
      installedVersion: liveInstalled,
      upgradeAvailable: expectedUpgradeAvail,
    };
    void upsertToolUpgradeSnapshotInDb(nextTool).catch(() => {});
    return nextTool;
  });

  const installedLookup = new Map<string, string>();
  for (const t of tools) {
    if (t.installedVersion) installedLookup.set(t.toolKey, t.installedVersion);
  }

  const proposals = rawProposals.map((p) => {
    const resolvedAdr = resolveProposalAdrPath(p);
    if (resolvedAdr && p.adrPath !== resolvedAdr) {
      void updateToolUpgradeProposalAdrPathInDb(p.proposalId, resolvedAdr).catch(() => {});
    }
    const liveInstalled = installedLookup.get(p.toolKey);
    const superseded =
      p.status === 'open' &&
      Boolean(liveInstalled) &&
      Boolean(p.toVersion) &&
      (p.toolKey === 'excalidraw-rs'
        ? liveInstalled === p.toVersion
        : compareSemver(liveInstalled, p.toVersion) >= 0);
    if (superseded) {
      void updateToolUpgradeProposalStatusInDb(p.proposalId, 'accepted').catch(() => {});
      return {
        ...p,
        status: 'accepted' as const,
        adrPath: resolvedAdr,
      };
    }
    // Keep any remaining open proposal's displayed baseline aligned to live installed version
    if (p.status === 'open' && liveInstalled && p.fromVersion !== liveInstalled) {
      return {
        ...p,
        fromVersion: liveInstalled,
        adrPath: resolvedAdr,
      };
    }
    return {
      ...p,
      adrPath: resolvedAdr,
    };
  });
  const lastScanAt = tools.reduce<string | null>((latest, item) => {
    if (!item.checkedAt) return latest;
    if (!latest || item.checkedAt > latest) return item.checkedAt;
    return latest;
  }, null);

  return {
    ok: true,
    tools,
    proposals,
    openProposalCount: proposals.filter((p) => p.status === 'open').length,
    upgradeAvailableCount: tools.filter((t) => t.upgradeAvailable).length,
    lastScanAt,
  };
}

export async function updateToolUpgradeProposalAction(
  proposalId: string,
  status: 'accepted' | 'dismissed'
): Promise<ToolUpgradeProposalRecord | null> {
  const updated = await updateToolUpgradeProposalStatusInDb(proposalId, status);
  if (!updated) return null;
  const resolvedAdr = resolveProposalAdrPath(updated);
  if (resolvedAdr && updated.adrPath !== resolvedAdr) {
    await updateToolUpgradeProposalAdrPathInDb(updated.proposalId, resolvedAdr).catch(() => {});
  }
  await recordSessionEvent({
    actionType: 'tool-upgrade',
    title: `Tool upgrade proposal ${status}: ${updated.displayName} ${updated.toVersion}`,
    summary: `Owner marked upgrade proposal "${updated.title}" as "${status}".`,
    filesChanged: resolvedAdr ? [resolvedAdr] : [],
    metadata: {
      proposalId: updated.proposalId,
      toolKey: updated.toolKey,
      toVersion: updated.toVersion,
      adrPath: resolvedAdr,
      status,
    },
  }).catch(() => {});
  return {
    ...updated,
    adrPath: resolvedAdr,
  };
}
