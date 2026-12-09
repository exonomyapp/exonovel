import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  listToolUpgradeProposalsFromDb,
  listToolUpgradesFromDb,
  updateToolUpgradeProposalStatusInDb,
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

function readInstalledVenvPackageVersion(venvDir: string, pkgName: string): string | null {
  try {
    const libDir = path.join(venvDir, 'lib');
    if (!fs.existsSync(libDir)) return null;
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
            if (m?.[1]) return m[1].trim();
          }
        }
      }
    }
  } catch {
    // Non-fatal fallback
  }
  return null;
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
    'User-Agent': 'ExoNovelToolMonitor/1.0',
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

async function fetchNpmLatest(pkg: string): Promise<{ version: string | null; releaseUrl: string }> {
  const encoded = encodeURIComponent(pkg);
  const res = await fetch(`https://registry.npmjs.org/${encoded}/latest`, {
    headers: { Accept: 'application/json', 'User-Agent': 'ExoNovelToolMonitor/1.0' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    return { version: null, releaseUrl: `https://www.npmjs.com/package/${pkg}` };
  }
  const data = (await res.json()) as { version?: unknown };
  const version = typeof data.version === 'string' ? normalizeVersionRaw(data.version) : null;
  return {
    version,
    releaseUrl: `https://www.npmjs.com/package/${pkg}`,
  };
}

async function fetchPypiLatest(pkg: string): Promise<{ version: string | null; releaseUrl: string }> {
  const encoded = encodeURIComponent(pkg);
  const res = await fetch(`https://pypi.org/pypi/${encoded}/json`, {
    headers: { Accept: 'application/json', 'User-Agent': 'ExoNovelToolMonitor/1.0' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    return { version: null, releaseUrl: `https://pypi.org/project/${pkg}/` };
  }
  const data = (await res.json()) as { info?: { version?: unknown } };
  const version =
    typeof data.info?.version === 'string' ? normalizeVersionRaw(data.info.version) : null;
  return {
    version,
    releaseUrl: `https://pypi.org/project/${pkg}/`,
  };
}

async function fetchGithubLatestRelease(repo: string): Promise<{
  version: string | null;
  releaseUrl: string | null;
  releaseTitle: string | null;
  releasePublishedAt: string | null;
  releaseNews: string | null;
}> {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: buildGithubHeaders(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    return {
      version: null,
      releaseUrl: `https://github.com/${repo}/releases`,
      releaseTitle: null,
      releasePublishedAt: null,
      releaseNews: null,
    };
  }
  const data = (await res.json()) as {
    tag_name?: unknown;
    name?: unknown;
    html_url?: unknown;
    published_at?: unknown;
    body?: unknown;
  };
  const tag = typeof data.tag_name === 'string' ? normalizeVersionRaw(data.tag_name) : null;
  const title = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : tag;
  return {
    version: tag,
    releaseUrl:
      typeof data.html_url === 'string' ? data.html_url : `https://github.com/${repo}/releases`,
    releaseTitle: title,
    releasePublishedAt: typeof data.published_at === 'string' ? data.published_at : null,
    releaseNews: summarizeReleaseText(typeof data.body === 'string' ? data.body : null),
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

async function readBinaryVersion(binPath: string, prefix: string): Promise<string | null> {
  if (!fs.existsSync(binPath)) return null;
  try {
    const { stdout } = await execFileAsync(binPath, ['--version'], { timeout: 3000 });
    return normalizeVersionRaw(stdout, prefix);
  } catch {
    return null;
  }
}

function readNodePackageVersion(pkgParts: string[]): string | null {
  try {
    const pkgPath = path.join(ROOT_DIR, 'node_modules', ...pkgParts, 'package.json');
    if (!fs.existsSync(pkgPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    return typeof parsed.version === 'string' ? normalizeVersionRaw(parsed.version) : null;
  } catch {
    return null;
  }
}

function readExcalidrawInstalledCommit(): string | null {
  try {
    if (fs.existsSync(UPSTREAM_MANIFEST)) {
      const parsed = JSON.parse(fs.readFileSync(UPSTREAM_MANIFEST, 'utf8')) as {
        upstream?: { commit_sha?: unknown };
      };
      if (typeof parsed.upstream?.commit_sha === 'string' && parsed.upstream.commit_sha.trim()) {
        return parsed.upstream.commit_sha.trim().slice(0, 8);
      }
    }
  } catch {
    // Fallback to state file
  }
  try {
    if (fs.existsSync(MEMORY_STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(MEMORY_STATE_FILE, 'utf8')) as {
        upstream_commit?: unknown;
      };
      if (typeof parsed.upstream_commit === 'string' && parsed.upstream_commit.trim()) {
        return parsed.upstream_commit.trim().slice(0, 8);
      }
    }
  } catch {
    // Non-fatal
  }
  return null;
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

    const [
      cbmInstalled,
      opencodeInstalled,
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
      readBinaryVersion('/usr/local/bin/codebase-memory-mcp', 'codebase-memory-mcp'),
      readBinaryVersion('/usr/local/bin/opencode', 'opencode'),
      fetchNpmLatest('@dbos-inc/dbos-sdk').catch(() => ({
        version: null,
        releaseUrl: 'https://www.npmjs.com/package/@dbos-inc/dbos-sdk',
      })),
      fetchGithubLatestRelease('dbos-inc/dbos-transact-ts').catch(() => ({
        version: null,
        releaseUrl: 'https://github.com/dbos-inc/dbos-transact-ts/releases',
        releaseTitle: null,
        releasePublishedAt: null,
        releaseNews: null,
      })),
      fetchPypiLatest('ladybug').catch(() => ({
        version: null,
        releaseUrl: 'https://pypi.org/project/ladybug/',
      })),
      fetchGithubLatestRelease('LadybugDB/ladybug').catch(() => ({
        version: null,
        releaseUrl: 'https://github.com/LadybugDB/ladybug/releases',
        releaseTitle: null,
        releasePublishedAt: null,
        releaseNews: null,
      })),
      fetchGithubLatestRelease('DeusData/codebase-memory-mcp').catch(() => ({
        version: null,
        releaseUrl: 'https://github.com/DeusData/codebase-memory-mcp/releases',
        releaseTitle: null,
        releasePublishedAt: null,
        releaseNews: null,
      })),
      fetchGithubLatestRelease('anomalyco/opencode').catch(() => ({
        version: null,
        releaseUrl: 'https://github.com/anomalyco/opencode/releases',
        releaseTitle: null,
        releasePublishedAt: null,
        releaseNews: null,
      })),
      fetchNpmLatest('pg').catch(() => ({
        version: null,
        releaseUrl: 'https://www.npmjs.com/package/pg',
      })),
      fetchGithubLatestRelease('brianc/node-postgres').catch(() => ({
        version: null,
        releaseUrl: 'https://github.com/brianc/node-postgres/releases',
        releaseTitle: null,
        releasePublishedAt: null,
        releaseNews: null,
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

    const dbosInstalled = normalizeVersionRaw(getDbosSdkVersion());
    const ladybugInstalled = readInstalledVenvPackageVersion(
      path.join(MEM_ROOT, 'ladybug-venv'),
      'ladybug'
    );
    const pgInstalled = readNodePackageVersion(['pg']);
    const excalidrawInstalled = readExcalidrawInstalledCommit();

    const dbosLatest = dbosNpm.version || dbosGh.version;
    const ladybugLatest = ladybugPypi.version || ladybugGh.version;
    const cbmLatest = cbmGh.version;
    const opencodeLatest = opencodeGh.version;
    const pgLatest = pgNpm.version || pgGh.version;
    const excalidrawLatest = excalidrawCommit.shortSha;

    const snapshots: ToolUpgradeRecord[] = [
      {
        toolKey: 'dbos',
        displayName: 'DBOS SDK (@dbos-inc/dbos-sdk)',
        ecosystem: 'npm',
        installedVersion: dbosInstalled,
        latestVersion: dbosLatest,
        releaseUrl: dbosGh.releaseUrl || dbosNpm.releaseUrl,
        releaseTitle: dbosGh.releaseTitle || (dbosLatest ? `@dbos-inc/dbos-sdk ${dbosLatest}` : null),
        releasePublishedAt: dbosGh.releasePublishedAt,
        releaseNews: dbosGh.releaseNews,
        upgradeAvailable:
          Boolean(dbosInstalled && dbosLatest) && compareSemver(dbosLatest, dbosInstalled) > 0,
        checkedAt: nowIso,
      },
      {
        toolKey: 'ladybugdb',
        displayName: 'LadybugDB',
        ecosystem: 'pypi',
        installedVersion: ladybugInstalled,
        latestVersion: ladybugLatest,
        releaseUrl: ladybugGh.releaseUrl || ladybugPypi.releaseUrl,
        releaseTitle: ladybugGh.releaseTitle || (ladybugLatest ? `ladybug ${ladybugLatest}` : null),
        releasePublishedAt: ladybugGh.releasePublishedAt,
        releaseNews: ladybugGh.releaseNews,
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
        latestVersion: cbmLatest,
        releaseUrl: cbmGh.releaseUrl,
        releaseTitle: cbmGh.releaseTitle,
        releasePublishedAt: cbmGh.releasePublishedAt,
        releaseNews: cbmGh.releaseNews,
        upgradeAvailable:
          Boolean(cbmInstalled && cbmLatest) && compareSemver(cbmLatest, cbmInstalled) > 0,
        checkedAt: nowIso,
      },
      {
        toolKey: 'opencode',
        displayName: 'OpenCode CLI',
        ecosystem: 'github',
        installedVersion: opencodeInstalled,
        latestVersion: opencodeLatest,
        releaseUrl: opencodeGh.releaseUrl,
        releaseTitle: opencodeGh.releaseTitle,
        releasePublishedAt: opencodeGh.releasePublishedAt,
        releaseNews: opencodeGh.releaseNews,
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
        latestVersion: pgLatest,
        releaseUrl: pgGh.releaseUrl || pgNpm.releaseUrl,
        releaseTitle: pgGh.releaseTitle || (pgLatest ? `pg ${pgLatest}` : null),
        releasePublishedAt: pgGh.releasePublishedAt,
        releaseNews: pgGh.releaseNews,
        upgradeAvailable:
          Boolean(pgInstalled && pgLatest) && compareSemver(pgLatest, pgInstalled) > 0,
        checkedAt: nowIso,
      },
      {
        toolKey: 'excalidraw-rs',
        displayName: 'Excalidraw-rs Memory Factory',
        ecosystem: 'github',
        installedVersion: excalidrawInstalled,
        latestVersion: excalidrawLatest,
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
  }> = [];

  for (const snap of snapshots) {
    if (!snap.upgradeAvailable || !snap.latestVersion) continue;
    const verSlug = slugVersionForProposalId(snap.latestVersion);
    if (!verSlug) continue;
    const fromLabel = snap.installedVersion || 'untracked';
    const newsSuffix = snap.releaseNews ? ` Release summary: ${snap.releaseNews}` : '';
    out.push({
      proposalId: `prop-${snap.toolKey}-${verSlug}`,
      toolKey: snap.toolKey,
      displayName: snap.displayName,
      fromVersion: snap.installedVersion,
      toVersion: snap.latestVersion,
      triggerKind: snap.releaseNews ? 'release+news' : 'release',
      title: `Upgrade ${snap.displayName} from ${fromLabel} to ${snap.latestVersion}`,
      summary: `Upstream ${snap.ecosystem} release ${snap.latestVersion} is newer than installed ${fromLabel}. Review compatibility before upgrading (auto-upgrade disabled).${newsSuffix}`,
      releaseUrl: snap.releaseUrl,
    });
  }

  return out;
}

export async function getToolUpgradeMonitorStatus(): Promise<ToolMonitorStatusPayload> {
  const [tools, proposals] = await Promise.all([
    listToolUpgradesFromDb(),
    listToolUpgradeProposalsFromDb(),
  ]);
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
  await recordSessionEvent({
    actionType: 'tool-upgrade',
    title: `Tool upgrade proposal ${status}: ${updated.displayName} ${updated.toVersion}`,
    summary: `Owner marked upgrade proposal "${updated.title}" as "${status}".`,
    metadata: {
      proposalId: updated.proposalId,
      toolKey: updated.toolKey,
      toVersion: updated.toVersion,
      status,
    },
  }).catch(() => {});
  return updated;
}
