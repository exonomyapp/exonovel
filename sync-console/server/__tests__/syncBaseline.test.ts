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

  it('merges memory lessons bidirectionally between Neon and docs/memory-lessons.json across accounts', async () => {
    const syncLessonsDb = neonDb.syncMemoryLessonsWithDb as
      | ((rootDir?: string) => Promise<{
          neonAvailable: boolean;
          totalCount: number;
          writtenToDisk: boolean;
          pushedToDb: number;
          pulledFromDb: number;
          lessons: Array<{ id: string; category: string; summary: string; status: string; created_at: string }>;
        }>)
      | undefined;
    const readLocal = neonDb.readLocalMemoryLessons as
      | ((rootDir?: string) => Array<{ id: string; category: string; summary: string; status: string; created_at: string }>)
      | undefined;

    assert.equal(typeof syncLessonsDb, 'function', 'neonDb must export syncMemoryLessonsWithDb');
    assert.equal(typeof readLocal, 'function', 'neonDb must export readLocalMemoryLessons');

    const dbLessons = new Map<
      string,
      { lesson_id: string; category: string; summary: string; status: string; created_at: string; updated_at: string }
    >();
    // Sibling AI Studio account already recorded a lesson directly in Neon without pushing GitHub yet.
    dbLessons.set('sibling-account-lesson', {
      lesson_id: 'sibling-account-lesson',
      category: 'security',
      summary: 'Lesson discovered in sibling account session.',
      status: 'verified',
      created_at: '2026-12-03',
      updated_at: '2026-12-03T12:00:00.000Z',
    });

    const mockPool = {
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('SELECT lesson_id, category, summary, status, created_at, updated_at')) {
          return { rows: Array.from(dbLessons.values()) };
        }
        if (sql.includes('INSERT INTO sync_console.memory_lessons')) {
          const [lessonId, category, summary, status, createdAt, updatedAt] = params as [
            string,
            string,
            string,
            string,
            string,
            string,
          ];
          dbLessons.set(lessonId, {
            lesson_id: lessonId,
            category,
            summary,
            status,
            created_at: createdAt,
            updated_at: updatedAt,
          });
          return { rows: [] };
        }
        return { rows: [] };
      },
    };
    const setMockPool = neonDb.__setSyncNeonPoolForTests as ((pool: unknown) => void);
    setMockPool(mockPool);

    writeWorkspaceFile(
      'docs/memory-lessons.json',
      JSON.stringify(
        [
          {
            id: 'local-account-lesson',
            category: 'leptos',
            summary: 'Local session lesson before Git push.',
            status: 'verified',
            created_at: '2026-12-04',
            updated_at: '2026-12-04T01:00:00.000Z',
          },
        ],
        null,
        2
      )
    );

    const mergeResult = await syncLessonsDb!(TEMP_ROOT);
    assert.equal(mergeResult.neonAvailable, true);
    assert.equal(mergeResult.pushedToDb, 1);
    assert.equal(mergeResult.pulledFromDb, 1);
    assert.equal(mergeResult.writtenToDisk, true);
    assert.equal(mergeResult.totalCount, 2);
    assert.ok(dbLessons.has('local-account-lesson'), 'local lesson pushed to Neon');

    const diskAfterMerge = readLocal!(TEMP_ROOT);
    assert.deepEqual(
      diskAfterMerge.map((l) => l.id),
      ['local-account-lesson', 'sibling-account-lesson']
    );

    // Simulate wiped container / fresh import with missing docs/memory-lessons.json
    fs.rmSync(path.join(TEMP_ROOT, 'docs', 'memory-lessons.json'), { force: true });
    const recovered = await syncLessonsDb!(TEMP_ROOT);
    assert.equal(recovered.writtenToDisk, true);
    assert.equal(recovered.totalCount, 2);
  });

  it('persists Indexed Docs selection, filters, and editor pane state in sync_console.settings', async () => {
    const neonDb = await import('../neonDb.js');
    let storedRow: {
      status_panel_expanded: boolean;
      theme: string;
      settings_json: Record<string, unknown>;
    } = {
      status_panel_expanded: false,
      theme: 'dark',
      settings_json: {
        activeTab: 'memory',
      },
    };
    const mockPool = {
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('SELECT status_panel_expanded')) {
          return { rows: [storedRow] };
        }
        if (sql.includes('INSERT INTO sync_console.settings') && sql.includes('DO UPDATE')) {
          const statusPanelExpanded = Boolean(params[1]);
          const theme = String(params[2] || 'light');
          const patch = JSON.parse(String(params[3] || '{}')) as Record<string, unknown>;
          storedRow = {
            status_panel_expanded: statusPanelExpanded,
            theme,
            settings_json: { ...storedRow.settings_json, ...patch },
          };
          return { rows: [storedRow] };
        }
        return { rows: [] };
      },
    };
    (neonDb.__setSyncNeonPoolForTests as (pool: unknown) => void)(mockPool);

    const updated = await neonDb.updateSyncConsoleUiPrefsInDb({
      indexedDocPath: 'docs/architecture/tenancy-architecture.md',
      indexedDocSearch: 'tenancy',
      indexedDocKind: 'architecture',
      indexedDocPaneOpen: false,
      memQueryOpen: true,
      memQueryEngine: 'docs',
      memQueryInput: 'RLS tenancy',
      memQueryResultText: 'Matched 2 docs.',
    });

    assert.equal(updated.theme, 'dark');
    assert.equal(updated.activeTab, 'memory');
    assert.equal(updated.indexedDocPath, 'docs/architecture/tenancy-architecture.md');
    assert.equal(updated.indexedDocSearch, 'tenancy');
    assert.equal(updated.indexedDocKind, 'architecture');
    assert.equal(updated.indexedDocPaneOpen, false);
    assert.equal(updated.memQueryOpen, true);
    assert.equal(updated.memQueryEngine, 'docs');
    assert.equal(updated.memQueryInput, 'RLS tenancy');
    assert.equal(updated.memQueryResultText, 'Matched 2 docs.');

    const loaded = await neonDb.getSyncConsoleUiPrefsFromDb();
    assert.equal(loaded.indexedDocPath, 'docs/architecture/tenancy-architecture.md');
    assert.equal(loaded.indexedDocSearch, 'tenancy');
    assert.equal(loaded.indexedDocKind, 'architecture');
    assert.equal(loaded.indexedDocPaneOpen, false);
    assert.equal(loaded.memQueryOpen, true);
    assert.equal(loaded.memQueryEngine, 'docs');
    assert.equal(loaded.memQueryInput, 'RLS tenancy');
    assert.equal(loaded.memQueryResultText, 'Matched 2 docs.');

    const closed = await neonDb.updateSyncConsoleUiPrefsInDb({ memQueryOpen: false });
    assert.equal(closed.memQueryOpen, false);
    assert.equal(closed.memQueryResultText, 'Matched 2 docs.');
  });

  it('detects embedded doc images outside code blocks and excludes sync-console from ExoNovel crates', async () => {
    const memoryBridge = await import('../memoryBridge.js');

    writeWorkspaceFile(
      'docs/sample-with-images.md',
      [
        '# Doc With Diagrams',
        '',
        '![Overview](/diagrams/tenancy-overview.svg)',
        '<img src="/diagrams/session-fsm-lifecycle.svg" alt="FSM" />',
        '',
        '```markdown',
        '![Example Only](/diagrams/ignored.svg)',
        '```',
        'Inline example `![Inline](/diagrams/ignored2.svg)` should not count.',
      ].join('\n')
    );
    writeWorkspaceFile(
      'docs/sample-text-only.md',
      '# Text Only\n\nNo diagrams outside code: `<img src="/x.svg" />`.'
    );

    const withImages = memoryBridge.detectDocEmbeddedImages('docs/sample-with-images.md', TEMP_ROOT);
    assert.deepEqual(withImages, { hasImages: true, imageCount: 2 });

    const textOnly = memoryBridge.detectDocEmbeddedImages('docs/sample-text-only.md', TEMP_ROOT);
    assert.deepEqual(textOnly, { hasImages: false, imageCount: 0 });

    assert.equal(memoryBridge.isExoNovelCrateName('exonovel-app'), true);
    assert.equal(memoryBridge.isExoNovelCrateName('exonovel-frontend'), true);
    assert.equal(memoryBridge.isExoNovelCrateName('exonovel-server'), true);
    assert.equal(memoryBridge.isExoNovelCrateName('sync-console'), false);
    assert.equal(memoryBridge.isExoNovelCrateName('exonovel-sync-console'), false);
  });

  it('captures deployed gitSha and buildTime from ExoNovel /api/health during production probe', async () => {
    const deployedSha = 'f'.repeat(40);
    const builtAt = '2026-12-05T15:00:00Z';
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.endsWith('/api/health')) {
        return new Response(
          JSON.stringify({
            ok: true,
            runtime: 'rust-leptos',
            gitSha: deployedSha,
            buildTime: builtAt,
            services: { postgres: true, auth: true },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('<html><title>ExoNovel</title></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    }) as typeof fetch;

    const probe = await githubSync.probeProductionSite();
    assert.equal(probe.allHealthy, true);
    assert.equal(probe.gitSha, deployedSha);
    assert.equal(probe.buildTime, builtAt);
    const healthItem = probe.results.find((r) => r.path === '/api/health');
    assert.ok(healthItem?.note.includes('rust-leptos'));
    assert.ok(healthItem?.note.includes('fffffff'));
  });

  it('resolves unpooled Neon URIs cleanly from DBOS, UNPOOLED, or -pooler fallback URLs', async () => {
    const neonDb = await import('../neonDb.js');
    const sessionDbos = await import('../sessionDbos.js');
    const origDbos = process.env.DBOS_SYSTEM_DATABASE_URL;
    const origUnpooled = process.env.DATABASE_URL_UNPOOLED;
    const origDbUrl = process.env.DATABASE_URL;
    const origNeonKey = process.env.NEON_API_KEY;

    try {
      neonDb.__resetSyncBaselineTestState();
      sessionDbos.__resetSessionEventsSchemaCacheForTests();

      assert.equal(
        neonDb.deriveUnpooledConnectionString(
          'postgres://user:pass@ep-cool-pine-pooler.us-east-2.aws.neon.tech/exonovel?sslmode=require&pgbouncer=true'
        ),
        'postgres://user:pass@ep-cool-pine.us-east-2.aws.neon.tech/exonovel?sslmode=require'
      );

      delete process.env.DBOS_SYSTEM_DATABASE_URL;
      delete process.env.DATABASE_URL_UNPOOLED;
      delete process.env.NEON_API_KEY;
      process.env.DATABASE_URL =
        'postgres://exonovel:secret@ep-pine-pooler.eu-central-1.aws.neon.tech/exonovel?sslmode=require';
      const derived = await neonDb.getSyncNeonUnpooledConnectionString();
      assert.equal(
        derived,
        'postgres://exonovel:secret@ep-pine.eu-central-1.aws.neon.tech/exonovel?sslmode=require'
      );

      process.env.DATABASE_URL_UNPOOLED =
        'postgres://exonovel:secret@ep-direct.eu-central-1.aws.neon.tech/exonovel?sslmode=require';
      assert.equal(
        await neonDb.getSyncNeonUnpooledConnectionString(),
        process.env.DATABASE_URL_UNPOOLED
      );

      process.env.DBOS_SYSTEM_DATABASE_URL =
        'postgres://exonovel:secret@ep-dbos.eu-central-1.aws.neon.tech/exonovel?sslmode=require';
      assert.equal(
        await neonDb.getSyncNeonUnpooledConnectionString(),
        process.env.DBOS_SYSTEM_DATABASE_URL
      );
    } finally {
      if (origDbos === undefined) delete process.env.DBOS_SYSTEM_DATABASE_URL;
      else process.env.DBOS_SYSTEM_DATABASE_URL = origDbos;
      if (origUnpooled === undefined) delete process.env.DATABASE_URL_UNPOOLED;
      else process.env.DATABASE_URL_UNPOOLED = origUnpooled;
      if (origDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = origDbUrl;
      if (origNeonKey === undefined) delete process.env.NEON_API_KEY;
      else process.env.NEON_API_KEY = origNeonKey;
      neonDb.__resetSyncBaselineTestState();
      sessionDbos.__resetSessionEventsSchemaCacheForTests();
    }
  });

  it('persists and queries session_events cleanly and enforces strict read-only SQL validation', async () => {
    const neonDb = await import('../neonDb.js');
    const sessionDbos = await import('../sessionDbos.js');

    neonDb.__resetSyncBaselineTestState();
    sessionDbos.__resetSessionEventsSchemaCacheForTests();

    const storedRows: Array<{
      id: number;
      event_id: string;
      workflow_id: string | null;
      author_email: string;
      session_id: string;
      action_type: string;
      title: string;
      summary: string;
      files_changed: string[];
      files_text: string;
      status: string;
      metadata: Record<string, unknown>;
      created_at: string;
    }> = [];
    const executedTxLog: string[] = [];

    const mockPool = {
      async query(sql: string, params: unknown[] = []) {
        const trimmed = sql.trim();
        if (
          trimmed === 'BEGIN READ ONLY' ||
          trimmed.startsWith('SET LOCAL statement_timeout') ||
          trimmed === 'COMMIT' ||
          trimmed === 'ROLLBACK'
        ) {
          executedTxLog.push(trimmed);
          return { rows: [], fields: [] };
        }
        if (trimmed.includes('to_regclass')) {
          return { rows: [{ reg: null }] };
        }
        if (trimmed.includes('CREATE TABLE IF NOT EXISTS sync_console.session_events') || trimmed.includes('CREATE OR REPLACE VIEW sync_console.session_events_view')) {
          return { rows: [] };
        }
        if (trimmed.includes('INSERT INTO sync_console.session_events')) {
          const row = {
            id: storedRows.length + 1,
            event_id: String(params[0]),
            workflow_id: params[1] ? String(params[1]) : null,
            author_email: String(params[2]),
            session_id: String(params[3]),
            action_type: String(params[4]),
            title: String(params[5]),
            summary: String(params[6]),
            files_changed: Array.isArray(params[7]) ? (params[7] as string[]) : [],
            files_text: String(params[8] || ''),
            status: String(params[9] || 'completed'),
            metadata: JSON.parse(String(params[10] || '{}')) as Record<string, unknown>,
            created_at: '2026-12-09T15:00:00.000Z',
          };
          storedRows.push(row);
          return { rows: [row] };
        }
        if (trimmed.includes('FROM sync_console.session_events e')) {
          return { rows: [...storedRows].reverse() };
        }
        if (trimmed.includes('AS _session_query_view')) {
          executedTxLog.push(trimmed);
          return {
            rows: storedRows.map((r) => ({
              id: r.id,
              author_email: r.author_email,
              title: r.title,
            })),
            fields: [{ name: 'id' }, { name: 'author_email' }, { name: 'title' }],
          };
        }
        return { rows: [] };
      },
    };

    (neonDb.__setSyncNeonUnpooledPoolForTests as (pool: unknown) => void)(mockPool);

    const saved = await sessionDbos.recordSessionEvent({
      authorEmail: 'tamiroslaw@gmail.com',
      actionType: 'schema',
      title: 'Wired DBOS session_events workflow',
      summary: 'Created shared Neon table and read-only SQL query view.',
      filesChanged: ['sync-console/server/sessionDbos.ts', 'sync-console/server/neonDb.ts'],
    });
    assert.equal(saved.event.authorEmail, 'tamiroslaw@gmail.com');
    assert.equal(saved.event.actionType, 'schema');
    assert.equal(saved.event.filesChanged.length, 2);

    const list = await sessionDbos.listSessionEvents({ authorEmail: 'tamiroslaw@gmail.com' });
    assert.equal(list.length, 1);
    assert.equal(list[0]?.title, 'Wired DBOS session_events workflow');

    // Read-only SQL checks
    assert.throws(() => sessionDbos.validateReadOnlySessionSql('DROP TABLE sync_console.session_events'));
    assert.throws(() => sessionDbos.validateReadOnlySessionSql('INSERT INTO sync_console.session_events VALUES (1)'));
    assert.throws(() => sessionDbos.validateReadOnlySessionSql('SELECT * FROM sync_console.session_events_view; DELETE FROM sync_console.session_events_view'));
    assert.throws(() => sessionDbos.validateReadOnlySessionSql('SELECT * INTO tmp_table FROM sync_console.session_events_view'));
    assert.throws(() => sessionDbos.validateReadOnlySessionSql("SELECT pg_read_file('/etc/passwd')"));

    const safeWithLiteral = sessionDbos.validateReadOnlySessionSql(
      "/* comment */ WITH recent AS (SELECT id, author_email, title FROM sync_console.session_events_view WHERE title NOT LIKE '%drop%') SELECT * FROM recent;"
    );
    assert.ok(safeWithLiteral.startsWith('/* comment */ WITH recent'));

    const queryResult = await sessionDbos.executeReadOnlySessionSql(
      'SELECT id, author_email, title FROM sync_console.session_events_view;'
    );
    assert.equal(queryResult.ok, true);
    assert.equal(queryResult.rowCount, 1);
    assert.deepEqual(queryResult.columns, ['id', 'author_email', 'title']);
    assert.ok(executedTxLog.includes('BEGIN READ ONLY'));
    assert.ok(executedTxLog.some((q) => q.includes('statement_timeout')));
    assert.ok(executedTxLog.includes('COMMIT'));

    neonDb.__resetSyncBaselineTestState();
    sessionDbos.__resetSessionEventsSchemaCacheForTests();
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
