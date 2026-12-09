import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { getSyncRootDir } from './syncMerge.ts';

const execFileAsync = promisify(execFile);

export interface GitDeletionHistoryRecord {
  path: string;
  commitSha: string;
  committedAt: string;
  subject: string;
}

export interface GitDiffChange {
  status: string;
  path: string;
  oldPath?: string;
}

const DEFAULT_GIT_DIR = '/root/.exonovel-git';
let cachedMirrorSyncAt = 0;
let cachedMirrorHeadSha: string | null = null;
let cachedMirrorBranch = '';

export function resolveGitEngineDir(rootDir?: string): string {
  const override = process.env.SYNC_CONSOLE_GIT_DIR?.trim();
  if (override) {
    return path.resolve(override);
  }
  const resolvedRoot = path.resolve(rootDir || getSyncRootDir());
  if (resolvedRoot === path.resolve(process.cwd())) {
    return DEFAULT_GIT_DIR;
  }
  return path.join(resolvedRoot, '.aistudio', 'git');
}

function buildAskPassEnv(token?: string | null): {
  env: NodeJS.ProcessEnv;
  cleanup: () => void;
} {
  if (!token) {
    return {
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      cleanup: () => {},
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exonovel-askpass-'));
  const scriptPath = path.join(tmpDir, 'askpass.sh');
  const escapedToken = token.replace(/'/g, `'\\''`);
  fs.writeFileSync(
    scriptPath,
    `#!/bin/sh\ncase "$1" in\n  *Username*) printf '%s\\n' 'x-access-token' ;;\n  *) printf '%s\\n' '${escapedToken}' ;;\nesac\n`,
    { mode: 0o700 }
  );

  return {
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: scriptPath,
      GCM_INTERACTIVE: 'never',
    },
    cleanup: () => {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // Ignore temp cleanup failures
      }
    },
  };
}

/**
 * Uses native `git merge-file` for 3-way text merge whenever `/usr/bin/git` is available.
 * Returns null if `git merge-file` cannot execute (so caller can fall back to JS diff3).
 */
export function tryGitThreeWayMergeText(
  localText: string,
  baseText: string,
  remoteText: string
): { text: string; hasConflict: boolean } | null {
  let tmpDir = '';
  try {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exonovel-gitmerge-'));
    const localFile = path.join(tmpDir, 'local.txt');
    const baseFile = path.join(tmpDir, 'base.txt');
    const remoteFile = path.join(tmpDir, 'remote.txt');
    fs.writeFileSync(localFile, localText, 'utf8');
    fs.writeFileSync(baseFile, baseText, 'utf8');
    fs.writeFileSync(remoteFile, remoteText, 'utf8');

    try {
      const stdout = execFileSync(
        'git',
        [
          'merge-file',
          '-p',
          '-L',
          'Local Container',
          '-L',
          'Last Synced Base',
          '-L',
          'GitHub main',
          localFile,
          baseFile,
          remoteFile,
        ],
        {
          encoding: 'utf8',
          maxBuffer: 16 * 1024 * 1024,
        }
      );
      return { text: stdout, hasConflict: false };
    } catch (err: unknown) {
      const execErr = err as { status?: number; stdout?: string | Buffer };
      if (
        typeof execErr.status === 'number' &&
        execErr.status > 0 &&
        execErr.status < 128 &&
        execErr.stdout !== undefined
      ) {
        const text = Buffer.isBuffer(execErr.stdout)
          ? execErr.stdout.toString('utf8')
          : String(execErr.stdout);
        return { text, hasConflict: true };
      }
      return null;
    }
  } catch {
    return null;
  } finally {
    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}

export async function ensureGitMirrorSynced(params: {
  owner: string;
  repo: string;
  branch: string;
  token?: string | null;
  rootDir?: string;
  force?: boolean;
  depth?: number;
}): Promise<{ available: boolean; headSha: string | null; gitDir: string }> {
  const workTree = path.resolve(params.rootDir || getSyncRootDir());
  const gitDir = resolveGitEngineDir(workTree);

  // Skip real network git fetch when running against isolated test workspaces unless explicitly pointed at a custom git dir.
  const isCustomTestRoot = Boolean(process.env.SYNC_CONSOLE_ROOT_DIR?.trim());
  if (isCustomTestRoot && !process.env.SYNC_CONSOLE_GIT_TEST_REMOTE?.trim()) {
    return {
      available: fs.existsSync(path.join(gitDir, 'HEAD')),
      headSha: null,
      gitDir,
    };
  }

  const now = Date.now();
  if (
    !params.force &&
    cachedMirrorBranch === params.branch &&
    cachedMirrorHeadSha &&
    now - cachedMirrorSyncAt < 8000 &&
    fs.existsSync(path.join(gitDir, 'HEAD'))
  ) {
    return { available: true, headSha: cachedMirrorHeadSha, gitDir };
  }

  const remoteUrl =
    process.env.SYNC_CONSOLE_GIT_TEST_REMOTE?.trim() ||
    `https://github.com/${params.owner}/${params.repo}.git`;

  const { env, cleanup } = buildAskPassEnv(params.token);
  try {
    fs.mkdirSync(gitDir, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(path.join(gitDir, 'HEAD'))) {
      await execFileAsync('git', ['--git-dir', gitDir, 'init', '--bare'], {
        env,
        timeout: 10_000,
      });
    }
    try {
      await execFileAsync(
        'git',
        ['--git-dir', gitDir, 'remote', 'set-url', 'origin', remoteUrl],
        { env, timeout: 5000 }
      );
    } catch {
      await execFileAsync(
        'git',
        ['--git-dir', gitDir, 'remote', 'add', 'origin', remoteUrl],
        { env, timeout: 5000 }
      );
    }

    const refspec = `+refs/heads/${params.branch}:refs/remotes/origin/${params.branch}`;
    const isShallow = fs.existsSync(path.join(gitDir, 'shallow'));
    const filterArgs = isShallow
      ? ['fetch', '--unshallow', '--filter=blob:none', 'origin', refspec]
      : ['fetch', '--filter=blob:none', 'origin', refspec];

    try {
      await execFileAsync('git', ['--git-dir', gitDir, ...filterArgs], {
        env,
        timeout: 30_000,
      });
    } catch {
      const depthArgs =
        Number.isFinite(params.depth) && (params.depth || 0) > 0
          ? ['fetch', '--depth', String(Math.floor(params.depth!)), 'origin', refspec]
          : ['fetch', 'origin', refspec];
      await execFileAsync('git', ['--git-dir', gitDir, ...depthArgs], {
        env,
        timeout: 30_000,
      });
    }

    const { stdout } = await execFileAsync(
      'git',
      ['--git-dir', gitDir, 'rev-parse', `refs/remotes/origin/${params.branch}`],
      { env, timeout: 5000 }
    );
    const headSha = stdout.trim() || null;
    cachedMirrorHeadSha = headSha;
    cachedMirrorBranch = params.branch;
    cachedMirrorSyncAt = Date.now();
    return { available: Boolean(headSha), headSha, gitDir };
  } catch {
    return {
      available: fs.existsSync(path.join(gitDir, 'HEAD')),
      headSha: cachedMirrorHeadSha,
      gitDir,
    };
  } finally {
    cleanup();
  }
}

export async function syncGitMirrorHeadRef(params: {
  branch: string;
  headSha: string;
  rootDir?: string;
}): Promise<void> {
  if (!/^[a-f0-9]{40}$/i.test(params.headSha)) return;
  const workTree = path.resolve(params.rootDir || getSyncRootDir());
  const gitDir = resolveGitEngineDir(workTree);
  if (!fs.existsSync(path.join(gitDir, 'HEAD'))) return;

  try {
    await execFileAsync(
      'git',
      ['--git-dir', gitDir, 'cat-file', '-e', `${params.headSha}^{commit}`],
      { timeout: 5000 }
    );
    await execFileAsync(
      'git',
      ['--git-dir', gitDir, 'update-ref', `refs/heads/${params.branch}`, params.headSha],
      { timeout: 5000 }
    );
    await execFileAsync(
      'git',
      ['--git-dir', gitDir, '--work-tree', workTree, 'read-tree', params.headSha],
      { timeout: 10_000 }
    );
  } catch {
    // Best-effort index calibration; mirror refreshes on next fetch
  }
}

export async function listGitDiffSinceHead(params: {
  fromHeadSha: string;
  toRef?: string;
  branch?: string;
  rootDir?: string;
}): Promise<GitDiffChange[]> {
  if (!/^[a-f0-9]{40}$/i.test(params.fromHeadSha)) return [];
  const workTree = path.resolve(params.rootDir || getSyncRootDir());
  const gitDir = resolveGitEngineDir(workTree);
  if (!fs.existsSync(path.join(gitDir, 'HEAD'))) return [];

  const targetRef = params.toRef || `refs/remotes/origin/${params.branch || 'main'}`;
  try {
    const { stdout } = await execFileAsync(
      'git',
      [
        '--git-dir',
        gitDir,
        'diff',
        '--name-status',
        '-M',
        params.fromHeadSha,
        targetRef,
      ],
      { timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }
    );
    const changes: GitDiffChange[] = [];
    for (const rawLine of stdout.split(/\r?\n/)) {
      if (!rawLine.trim()) continue;
      const parts = rawLine.split('\t');
      const status = (parts[0] || '').trim();
      if (!status) continue;
      if (status.startsWith('R') && parts.length >= 3) {
        changes.push({ status: 'D', path: parts[1] });
        changes.push({ status: 'A', path: parts[2], oldPath: parts[1] });
      } else if (parts[1]) {
        changes.push({ status: status.slice(0, 1), path: parts[1] });
      }
    }
    return changes;
  } catch {
    return [];
  }
}

export async function findDeletedHistoryPathsGit(params: {
  paths: string[];
  branch: string;
  rootDir?: string;
}): Promise<Map<string, GitDeletionHistoryRecord>> {
  const out = new Map<string, GitDeletionHistoryRecord>();
  if (params.paths.length === 0) return out;
  const workTree = path.resolve(params.rootDir || getSyncRootDir());
  const gitDir = resolveGitEngineDir(workTree);
  if (!fs.existsSync(path.join(gitDir, 'HEAD'))) return out;

  const ref = `refs/remotes/origin/${params.branch}`;
  // Query git history directly in bounded batches using --name-only on --diff-filter=D
  // and per-path verification for accuracy.
  for (const relPath of params.paths.slice(0, 80)) {
    try {
      const { stdout } = await execFileAsync(
        'git',
        [
          '--git-dir',
          gitDir,
          'log',
          ref,
          '--full-history',
          '-n',
          '1',
          '--diff-filter=D',
          '--format=%H%x09%cI%x09%s',
          '--',
          relPath,
        ],
        { timeout: 4000 }
      );
      const firstLine = stdout.split(/\r?\n/).find((l) => l.trim().length > 0);
      if (!firstLine) continue;
      const [commitSha, committedAt, ...subjectParts] = firstLine.split('\t');
      if (commitSha && /^[a-f0-9]{40}$/i.test(commitSha)) {
        out.set(relPath, {
          path: relPath,
          commitSha,
          committedAt: committedAt || '',
          subject: subjectParts.join('\t').trim(),
        });
      }
    } catch {
      // Ignore individual lookup failures; GitHub REST fallback covers misses
    }
  }
  return out;
}
