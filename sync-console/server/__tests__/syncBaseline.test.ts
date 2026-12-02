import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

const ORIGINAL_CWD = process.cwd();
const TEMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'exonovel-sync-test-'));

// Ensure sync-console modules anchor to the isolated temporary workspace before import.
process.env.SYNC_CONSOLE_ROOT_DIR = TEMP_ROOT;
process.chdir(TEMP_ROOT);

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_GITHUB_PAT = process.env.GITHUB_PAT;

function gitBlobSha(text: string): string {
  const buf = Buffer.from(text, 'utf8');
  const header = Buffer.from(`blob ${buf.length}\0`, 'utf8');
  return crypto.createHash('sha1').update(header).update(buf).digest('hex');
}

interface MockGitHubState {
  headSha: string;
  files: Map<string, string>;
  blobsBySha: Map<string, Buffer>;
  lastCreatedTreeEntries: Array<{ path: string; sha: string | null }>;
  commits: Array<{ sha: string; message: string; treeSha: string }>;
}

function createMockGitHubState(initialFiles: Record<string, string>): MockGitHubState {
  const files = new Map<string, string>();
  const blobsBySha = new Map<string, Buffer>();
  for (const [p, content] of Object.entries(initialFiles)) {
    files.set(p, content);
    const sha = gitBlobSha(content);
    blobsBySha.set(sha, Buffer.from(content, 'utf8'));
  }
  return {
    headSha: 'a'.repeat(40),
    files,
    blobsBySha,
    lastCreatedTreeEntries: [],
    commits: [],
  };
}

function installMockGitHubFetch(state: MockGitHubState): void {
  process.env.GITHUB_PAT = 'test-github-pat-token';
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || 'GET').toUpperCase();

    if (url.endsWith('/branches/main') && method === 'GET') {
      return new Response(
        JSON.stringify({
          commit: {
            sha: state.headSha,
            commit: { tree: { sha: 'b'.repeat(40) } },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/git/trees/') && method === 'GET') {
      const tree = Array.from(state.files.entries()).map(([p, content]) => {
        const buf = Buffer.from(content, 'utf8');
        const sha = gitBlobSha(content);
        state.blobsBySha.set(sha, buf);
        return { path: p, type: 'blob', sha, size: buf.length };
      });
      return new Response(
        JSON.stringify({ truncated: false, tree }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const blobGetMatch = url.match(/\/git\/blobs\/([a-f0-9]{40})$/);
    if (blobGetMatch && method === 'GET') {
      const buf = state.blobsBySha.get(blobGetMatch[1]);
      if (!buf) {
        return new Response(JSON.stringify({ message: 'Blob not found' }), { status: 404 });
      }
      return new Response(
        JSON.stringify({ content: buf.toString('base64'), encoding: 'base64' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/git/blobs') && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}')) as { content?: string; encoding?: string };
      const buf = Buffer.from(body.content || '', body.encoding === 'base64' ? 'base64' : 'utf8');
      const sha = crypto
        .createHash('sha1')
        .update(Buffer.from(`blob ${buf.length}\0`, 'utf8'))
        .update(buf)
        .digest('hex');
      state.blobsBySha.set(sha, buf);
      return new Response(JSON.stringify({ sha }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.endsWith('/git/trees') && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}')) as {
        tree?: Array<{ path: string; sha: string | null }>;
      };
      state.lastCreatedTreeEntries = body.tree || [];
      for (const entry of state.lastCreatedTreeEntries) {
        if (entry.sha === null) {
          state.files.delete(entry.path);
        } else {
          const buf = state.blobsBySha.get(entry.sha);
          if (buf) {
            state.files.set(entry.path, buf.toString('utf8'));
          }
        }
      }
      return new Response(JSON.stringify({ sha: 'c'.repeat(40) }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.endsWith('/git/commits') && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}')) as { message?: string; tree?: string };
      const nextCommitSha = crypto
        .createHash('sha1')
        .update(`${state.headSha}:${body.tree || ''}:${state.commits.length}`)
        .digest('hex');
      state.commits.push({
        sha: nextCommitSha,
        message: body.message || '',
        treeSha: body.tree || '',
      });
      return new Response(
        JSON.stringify({
          sha: nextCommitSha,
          html_url: `https://github.com/exonomyapp/exonovel/commit/${nextCommitSha}`,
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/git/refs/heads/main') && method === 'PATCH') {
      const body = JSON.parse(String(init?.body || '{}')) as { sha: string };
      state.headSha = body.sha;
      return new Response(JSON.stringify({ ref: 'refs/heads/main', object: { sha: body.sha } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.includes('/compare/') && method === 'GET') {
      return new Response(
        JSON.stringify({ status: 'behind', behind_by: 1, ahead_by: 0, files: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    throw new Error(`Unexpected fetch in syncBaseline test: ${method} ${url}`);
  }) as typeof fetch;
}

function clearWorkspaceContents(): void {
  for (const name of fs.readdirSync(TEMP_ROOT)) {
    fs.rmSync(path.join(TEMP_ROOT, name), { recursive: true, force: true });
  }
}

function writeWorkspaceFile(relPath: string, content: string): void {
  const full = path.join(TEMP_ROOT, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

const syncMerge = await import('../syncMerge.ts');
const githubSync = await import('../githubSync.ts');
const neonDb = (await import('../neonDb.ts')) as Record<string, unknown>;

describe('Sync Console baseline integrity & multi-account drift guarantees', () => {
  beforeEach(() => {
    clearWorkspaceContents();
  });

  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    if (ORIGINAL_GITHUB_PAT === undefined) {
      delete process.env.GITHUB_PAT;
    } else {
      process.env.GITHUB_PAT = ORIGINAL_GITHUB_PAT;
    }
    if (typeof (neonDb as { __resetSyncBaselineTestState?: () => void }).__resetSyncBaselineTestState === 'function') {
      (neonDb as { __resetSyncBaselineTestState: () => void }).__resetSyncBaselineTestState();
    }
    clearWorkspaceContents();
  });

  it('excludes unpushed conflicted main.rs from Push direct and leaves it listed with remote changes intact', async () => {
    const baseMain = 'fn main() {\n    println!("v1");\n}\n';
    const baseDoc = 'doc v1\n';
    const remoteMain = 'fn main() {\n    println!("remote v2");\n}\n';
    const localMain = 'fn main() {\n    println!("local v2");\n}\n';
    const localDoc = 'doc local v2\n';

    const state = createMockGitHubState({
      'crates/server/src/main.rs': remoteMain,
      'docs/note.md': baseDoc,
    });
    installMockGitHubFetch(state);

    writeWorkspaceFile('crates/server/src/main.rs', localMain);
    writeWorkspaceFile('docs/note.md', localDoc);
    syncMerge.saveSyncBaseSnapshot('crates/server/src/main.rs', gitBlobSha(baseMain), Buffer.from(baseMain), 'seed');
    syncMerge.saveSyncBaseSnapshot('docs/note.md', gitBlobSha(baseDoc), Buffer.from(baseDoc), 'seed');

    const diffBefore = await githubSync.computeWorkspaceDiff();
    const mainBefore = diffBefore.files.find((f) => f.path === 'crates/server/src/main.rs');
    const docBefore = diffBefore.files.find((f) => f.path === 'docs/note.md');
    assert.ok(mainBefore, 'main.rs should appear in diff before push');
    assert.equal(mainBefore.canPush, false, 'main.rs changed on both sides so it cannot push directly');
    assert.equal(mainBefore.remoteUpdatedSinceBase, true);
    assert.equal(docBefore?.canPush, true);

    await githubSync.syncWorkspaceToGitHub({
      mode: 'direct',
      paths: ['docs/note.md'],
      commitMessage: 'docs: update note.md',
    });

    assert.deepEqual(
      state.lastCreatedTreeEntries.map((e) => e.path),
      ['docs/note.md'],
      'excluded main.rs was not committed to GitHub main'
    );

    const diffAfter = await githubSync.computeWorkspaceDiff();
    const mainAfter = diffAfter.files.find((f) => f.path === 'crates/server/src/main.rs');
    const docAfter = diffAfter.files.find((f) => f.path === 'docs/note.md');
    assert.equal(docAfter, undefined, 'pushed docs/note.md leaves diff list');
    assert.ok(mainAfter, 'unpushed main.rs remains listed after partial push');
    assert.equal(mainAfter.canPush, false, 'main.rs still requires resolution after partial push');
    assert.equal(mainAfter.remoteUpdatedSinceBase, true);
  });

  it('keep_local merge resolution anchors baseline to remoteSha instead of wiping it to no_base', async () => {
    const baseMain = 'line1\nline2\n';
    const remoteMain = 'line1 remote\nline2\n';
    const localMain = 'line1 local_kept\nline2\n';
    const remoteSha = gitBlobSha(remoteMain);

    const state = createMockGitHubState({
      'crates/server/src/main.rs': remoteMain,
    });
    installMockGitHubFetch(state);

    writeWorkspaceFile('crates/server/src/main.rs', localMain);
    syncMerge.saveSyncBaseSnapshot('crates/server/src/main.rs', gitBlobSha(baseMain), Buffer.from(baseMain), 'seed');

    const resolved = await githubSync.resolveWorkspaceMerge({
      path: 'crates/server/src/main.rs',
      remoteSha,
      action: 'keep_local',
    });

    assert.equal(resolved.baseSha, remoteSha, 'keep_local must anchor baseSha to the resolved remoteSha');
    const savedBase = syncMerge.getSyncBaseSnapshot('crates/server/src/main.rs');
    assert.ok(savedBase, 'baseline snapshot must exist after keep_local');
    assert.equal(savedBase.blobSha, remoteSha);

    const diffAfter = await githubSync.computeWorkspaceDiff();
    const entry = diffAfter.files.find((f) => f.path === 'crates/server/src/main.rs');
    assert.ok(entry);
    assert.equal(entry.hasBase, true, 'file must NOT revert to no_base Differs · review');
    assert.equal(entry.remoteUpdatedSinceBase, false);
    assert.equal(entry.canPush, true, 'file must become Pushable (Edited here) immediately after keep_local');
  });

  it('invalidates non-ancestor cache when a file baseline updates via merge resolution or pull', async () => {
    const baseText = 'header\nbody\n';
    const remoteV1 = 'header remote1\nbody\n';
    const localV1 = 'header local1\nbody\n';
    const remoteV1Sha = gitBlobSha(remoteV1);

    const state = createMockGitHubState({ 'crates/app/src/lib.rs': remoteV1 });
    installMockGitHubFetch(state);

    writeWorkspaceFile('crates/app/src/lib.rs', localV1);
    syncMerge.saveSyncBaseSnapshot('crates/app/src/lib.rs', gitBlobSha(baseText), Buffer.from(baseText), 'seed');

    const diff1 = await githubSync.computeWorkspaceDiff();
    assert.equal(diff1.files[0]?.canPush, false, 'overlapping edits cache negative ancestor check');

    // Simulate external/manual re-sync of baseline followed by invalidate call (pull / resolve / push / merge).
    if (typeof (githubSync as { invalidateNonAncestorCacheForPath?: (p: string) => void }).invalidateNonAncestorCacheForPath !== 'function') {
      assert.fail('githubSync must expose invalidateNonAncestorCacheForPath for pull/resolve/push/merge invalidation');
    }

    await githubSync.resolveWorkspaceMerge({
      path: 'crates/app/src/lib.rs',
      remoteSha: remoteV1Sha,
      resolvedContent: localV1,
      action: 'save',
    });

    const diffAfter = await githubSync.computeWorkspaceDiff();
    const entry = diffAfter.files.find((f) => f.path === 'crates/app/src/lib.rs');
    assert.equal(entry?.hasBase, true);
    assert.equal(entry?.canPush, true);
  });

  it('persists baselines to Neon sync_console.baselines and restores them when .aistudio/sync-base is lost', async () => {
    const saveBaselineDb = neonDb.saveSyncBaselineInDb as
      | ((record: {
          relPath: string;
          blobSha: string;
          headSha: string | null;
          source: string;
          content: Buffer;
        }) => Promise<void>)
      | undefined;
    const hydrateBaselinesDb = neonDb.hydrateSyncBaselinesFromDb as
      | ((rootDir?: string) => Promise<number>)
      | undefined;

    assert.equal(typeof saveBaselineDb, 'function', 'neonDb must export saveSyncBaselineInDb');
    assert.equal(typeof hydrateBaselinesDb, 'function', 'neonDb must export hydrateSyncBaselinesFromDb');

    const inMemoryRows = new Map<
      string,
      { rel_path: string; blob_sha: string; head_sha: string | null; source: string; content_b64: string; updated_at: string }
    >();
    const mockPool = {
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('INSERT INTO sync_console.baselines')) {
          const [relPath, blobSha, headSha, source, contentB64] = params as [
            string,
            string,
            string | null,
            string,
            string,
          ];
          inMemoryRows.set(relPath, {
            rel_path: relPath,
            blob_sha: blobSha,
            head_sha: headSha,
            source,
            content_b64: contentB64,
            updated_at: new Date().toISOString(),
          });
          return { rows: [] };
        }
        if (sql.includes('SELECT rel_path, blob_sha, head_sha, source, content_b64, updated_at')) {
          return { rows: Array.from(inMemoryRows.values()) };
        }
        return { rows: [] };
      },
    };
    const setMockPool = neonDb.__setSyncNeonPoolForTests as ((pool: unknown) => void) | undefined;
    assert.equal(typeof setMockPool, 'function', 'neonDb must expose __setSyncNeonPoolForTests');
    setMockPool!(mockPool);

    const content = Buffer.from('fn hello() { println!("persisted"); }\n', 'utf8');
    const sha = gitBlobSha(content.toString('utf8'));
    const headSha = 'd'.repeat(40);

    await saveBaselineDb!({
      relPath: 'crates/server/src/main.rs',
      blobSha: sha,
      headSha,
      source: 'push',
      content,
    });

    // Simulate container reset wiping .aistudio/sync-base/
    fs.rmSync(path.join(TEMP_ROOT, '.aistudio'), { recursive: true, force: true });
    assert.equal(syncMerge.getSyncBaseSnapshot('crates/server/src/main.rs'), null);

    const restored = await hydrateBaselinesDb!(TEMP_ROOT);
    assert.equal(restored, 1);

    const snapshot = syncMerge.getSyncBaseSnapshot('crates/server/src/main.rs');
    assert.ok(snapshot, 'baseline must be hydrated back from Neon after local disk wipe');
    assert.equal(snapshot.blobSha, sha);
    assert.equal(snapshot.headSha, headSha);
    assert.equal(snapshot.buffer.toString('utf8'), content.toString('utf8'));
  });
});

process.on('exit', () => {
  try {
    process.chdir(ORIGINAL_CWD);
  } catch {
    // ignore
  }
  fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
});
