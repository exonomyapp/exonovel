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
  deletedPaths?: Set<string>;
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
    deletedPaths: new Set<string>(),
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

    if (url.includes('/commits?') && method === 'GET') {
      const parsed = new URL(url);
      const qPath = parsed.searchParams.get('path') || '';
      const hits = state.deletedPaths?.has(qPath) ? [{ sha: 'e'.repeat(40) }] : [];
      return new Response(JSON.stringify(hits), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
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
      {
        workspace_id: string;
        rel_path: string;
        blob_sha: string;
        head_sha: string | null;
        source: string;
        content_b64: string;
        updated_at: string;
      }
    >();
    const mockPool = {
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('INSERT INTO sync_console.baselines')) {
          const [workspaceId, relPath, blobSha, headSha, source, contentB64] = params as [
            string,
            string,
            string,
            string | null,
            string,
            string,
          ];
          inMemoryRows.set(`${workspaceId}:${relPath}`, {
            workspace_id: workspaceId,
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
          const requestedWs = String(params[0] || '');
          return {
            rows: Array.from(inMemoryRows.values()).filter((r) => r.workspace_id === requestedWs),
          };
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
      collapsedPanels: { 'panel-session-runtime': true },
      openHelpPanels: { 'panel-session-events': true },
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
    assert.deepEqual(updated.collapsedPanels, { 'panel-session-runtime': true });
    assert.deepEqual(updated.openHelpPanels, { 'panel-session-events': true });

    const loaded = await neonDb.getSyncConsoleUiPrefsFromDb();
    assert.equal(loaded.indexedDocPath, 'docs/architecture/tenancy-architecture.md');
    assert.equal(loaded.indexedDocSearch, 'tenancy');
    assert.equal(loaded.indexedDocKind, 'architecture');
    assert.equal(loaded.indexedDocPaneOpen, false);
    assert.equal(loaded.memQueryOpen, true);
    assert.equal(loaded.memQueryEngine, 'docs');
    assert.equal(loaded.memQueryInput, 'RLS tenancy');
    assert.equal(loaded.memQueryResultText, 'Matched 2 docs.');
    assert.deepEqual(loaded.collapsedPanels, { 'panel-session-runtime': true });
    assert.deepEqual(loaded.openHelpPanels, { 'panel-session-events': true });

    const closed = await neonDb.updateSyncConsoleUiPrefsInDb({
      memQueryOpen: false,
      collapsedPanels: { 'panel-session-runtime': false },
    });
    assert.equal(closed.memQueryOpen, false);
    assert.equal(closed.memQueryResultText, 'Matched 2 docs.');
    assert.deepEqual(closed.collapsedPanels, {});
    assert.deepEqual(closed.openHelpPanels, { 'panel-session-events': true });
  });

  it('detects embedded doc images outside code blocks and excludes sync-console from workspace modules', async () => {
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

    assert.equal(memoryBridge.isWorkspaceCrateName('app-core'), true);
    assert.equal(memoryBridge.isWorkspaceCrateName('app-frontend'), true);
    assert.equal(memoryBridge.isWorkspaceCrateName('app-server'), true);
    assert.equal(memoryBridge.isWorkspaceCrateName('sync-console'), false);
  });

  it('captures deployed gitSha and buildTime from /api/health during production probe', async () => {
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
      return new Response('<html><title>WorkspaceApp</title></html>', {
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
        if (trimmed.includes('AS _session_query_count')) {
          executedTxLog.push(trimmed);
          return { rows: [{ total_rows: storedRows.length }], fields: [{ name: 'total_rows' }] };
        }
        if (trimmed.includes('AS _session_query_view')) {
          executedTxLog.push(trimmed);
          const limit = Number(params[0] ?? 200);
          const offset = Number(params[1] ?? 0);
          const pageRows = storedRows.slice(offset, offset + limit);
          return {
            rows: pageRows.map((r) => ({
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
    assert.equal(queryResult.page, 1);
    assert.equal(queryResult.pageSize, 200);
    assert.equal(queryResult.totalRows, 1);
    assert.equal(queryResult.totalPages, 1);
    assert.deepEqual(queryResult.columns, ['id', 'author_email', 'title']);
    assert.ok(executedTxLog.includes('BEGIN READ ONLY'));
    assert.ok(executedTxLog.some((q) => q.includes('statement_timeout')));
    assert.ok(executedTxLog.includes('COMMIT'));

    await sessionDbos.recordSessionEvent({
      authorEmail: 'exonomyapp@gmail.com',
      actionType: 'decision',
      title: 'Second paginated event',
      summary: 'Second stored record for pagination test.',
    });
    await sessionDbos.recordSessionEvent({
      authorEmail: 'exonomyapp@gmail.com',
      actionType: 'work',
      title: 'Third paginated event',
      summary: 'Third stored record for pagination test.',
    });

    const page2Result = await sessionDbos.executeReadOnlySessionSql(
      'SELECT id, author_email, title FROM sync_console.session_events_view ORDER BY id ASC;',
      { page: 2, pageSize: 2 }
    );
    assert.equal(page2Result.ok, true);
    assert.equal(page2Result.page, 2);
    assert.equal(page2Result.pageSize, 2);
    assert.equal(page2Result.totalRows, 3);
    assert.equal(page2Result.totalPages, 2);
    assert.equal(page2Result.rowCount, 1);
    assert.equal(page2Result.rows[0]?.title, 'Third paginated event');

    neonDb.__resetSyncBaselineTestState();
    sessionDbos.__resetSessionEventsSchemaCacheForTests();
  });

  it('isolates sync_console.baselines per workspace_id without cross-account collisions', async () => {
    const {
      saveSyncBaselineInDb,
      hydrateSyncBaselinesFromDb,
      __setSyncNeonPoolForTests,
      __resetSyncBaselineTestState,
    } = await import('../neonDb.js');

    const rows = new Map<
      string,
      {
        workspace_id: string;
        rel_path: string;
        blob_sha: string;
        head_sha: string | null;
        source: string;
        content_b64: string;
        updated_at: string;
      }
    >();
    __setSyncNeonPoolForTests({
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('INSERT INTO sync_console.baselines')) {
          const [workspaceId, relPath, blobSha, headSha, source, contentB64] = params as [
            string,
            string,
            string,
            string | null,
            string,
            string,
          ];
          rows.set(`${workspaceId}:${relPath}`, {
            workspace_id: workspaceId,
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
          const ws = String(params[0] || '');
          return { rows: Array.from(rows.values()).filter((r) => r.workspace_id === ws) };
        }
        return { rows: [] };
      },
    } as never);

    const contentA = Buffer.from('account A baseline\n', 'utf8');
    const contentB = Buffer.from('account B baseline\n', 'utf8');
    await saveSyncBaselineInDb({
      workspaceId: 'ws-account-a',
      relPath: 'docs/shared.md',
      blobSha: gitBlobSha(contentA.toString('utf8')),
      headSha: 'a'.repeat(40),
      source: 'push',
      content: contentA,
    });
    await saveSyncBaselineInDb({
      workspaceId: 'ws-account-b',
      relPath: 'docs/shared.md',
      blobSha: gitBlobSha(contentB.toString('utf8')),
      headSha: 'b'.repeat(40),
      source: 'push',
      content: contentB,
    });

    const restoredA = await hydrateSyncBaselinesFromDb(TEMP_ROOT, 'ws-account-a');
    assert.equal(restoredA, 1);
    assert.equal(
      syncMerge.getSyncBaseSnapshot('docs/shared.md')?.buffer.toString('utf8'),
      'account A baseline\n'
    );

    const restoredB = await hydrateSyncBaselinesFromDb(TEMP_ROOT, 'ws-account-b');
    assert.equal(restoredB, 1);
    assert.equal(
      syncMerge.getSyncBaseSnapshot('docs/shared.md')?.buffer.toString('utf8'),
      'account B baseline\n'
    );

    __resetSyncBaselineTestState();
  });

  it('detects remote deletions via native git full history and blocks stale remnants until approved keep_local', async () => {
    const { execFileSync } = await import('node:child_process');
    const gitEngine = await import('../gitEngine.js');

    // 1. Verify native git deletion history lookup (`git log --full-history -n 1 --diff-filter=D`)
    const gitWorkRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'exonovel-git-del-test-'));
    try {
      const originBare = path.join(gitWorkRoot, 'origin.git');
      const scratchClone = path.join(gitWorkRoot, 'work');
      const workspaceDir = path.join(gitWorkRoot, 'workspace');
      fs.mkdirSync(workspaceDir, { recursive: true });

      execFileSync('git', ['init', '--bare', originBare]);
      execFileSync('git', ['clone', originBare, scratchClone]);
      execFileSync('git', ['-C', scratchClone, 'config', 'user.email', 'test@exonovel.local']);
      execFileSync('git', ['-C', scratchClone, 'config', 'user.name', 'Test User']);
      execFileSync('git', ['-C', scratchClone, 'checkout', '-b', 'main']);

      fs.mkdirSync(path.join(scratchClone, 'docs/i18n/de/adr'), { recursive: true });
      fs.writeFileSync(path.join(scratchClone, 'README.md'), '# ExoNovel\n');
      fs.writeFileSync(path.join(scratchClone, 'docs/i18n/de/adr/001-auth.md'), '# German ADR\n');
      execFileSync('git', ['-C', scratchClone, 'add', '.']);
      execFileSync('git', ['-C', scratchClone, 'commit', '-m', 'add docs']);
      execFileSync('git', ['-C', scratchClone, 'push', '-u', 'origin', 'main']);

      execFileSync('git', ['-C', scratchClone, 'rm', 'docs/i18n/de/adr/001-auth.md']);
      execFileSync('git', ['-C', scratchClone, 'commit', '-m', 'remove internal german adr']);
      execFileSync('git', ['-C', scratchClone, 'push', 'origin', 'main']);

      const mirrorDir = gitEngine.resolveGitEngineDir(workspaceDir);
      fs.mkdirSync(mirrorDir, { recursive: true });
      execFileSync('git', ['--git-dir', mirrorDir, 'init', '--bare']);
      execFileSync('git', ['--git-dir', mirrorDir, 'remote', 'add', 'origin', originBare]);
      execFileSync('git', [
        '--git-dir',
        mirrorDir,
        'fetch',
        '--filter=blob:none',
        'origin',
        '+refs/heads/main:refs/remotes/origin/main',
      ]);

      const historyHits = await gitEngine.findDeletedHistoryPathsGit({
        paths: ['docs/i18n/de/adr/001-auth.md', 'README.md'],
        branch: 'main',
        rootDir: workspaceDir,
      });
      assert.equal(historyHits.has('docs/i18n/de/adr/001-auth.md'), true);
      assert.equal(historyHits.has('README.md'), false);
    } finally {
      fs.rmSync(gitWorkRoot, { recursive: true, force: true });
    }

    // 2. Verify Layer 2 Direct-Push resurrection guard blocks deleted_remote remnants unless approved keep_local
    const state = createMockGitHubState({ 'README.md': '# ExoNovel\n' });
    state.deletedPaths = new Set(['docs/i18n/de/adr/001-auth.md']);
    installMockGitHubFetch(state);
    writeWorkspaceFile('docs/i18n/de/adr/001-auth.md', '# Stale translated doc\n');

    await assert.rejects(
      () =>
        githubSync.syncWorkspaceToGitHub({
          mode: 'direct',
          paths: ['docs/i18n/de/adr/001-auth.md'],
          commitMessage: 'accidental stale restore',
        }),
      (err: unknown) => {
        assert.ok(err instanceof githubSync.GitHubSyncConflictError);
        assert.equal(err.conflicts[0]?.reason, 'deleted_remote');
        assert.equal(err.conflicts[0]?.path, 'docs/i18n/de/adr/001-auth.md');
        return true;
      }
    );

    const pushApproved = await githubSync.syncWorkspaceToGitHub({
      mode: 'direct',
      paths: ['docs/i18n/de/adr/001-auth.md'],
      knownRemoteShas: {
        'docs/i18n/de/adr/001-auth.md': 'deleted_remote:keep_local',
      },
      commitMessage: 'explicit keep_local restore',
    });
    assert.equal(pushApproved.filesSynced, 1);
    assert.equal(state.files.get('docs/i18n/de/adr/001-auth.md'), '# Stale translated doc\n');
  });

  it('performs clean 3-way merge and conflict annotation via native git merge-file', async () => {
    const { tryGitThreeWayMergeText } = await import('../gitEngine.js');
    const base = 'line 1\nline 2\nline 3\nline 4\nline 5\n';
    const local = 'line 1 local\nline 2\nline 3\nline 4\nline 5\n';
    const remote = 'line 1\nline 2\nline 3\nline 4\nline 5 remote\n';

    const clean = tryGitThreeWayMergeText(local, base, remote);
    assert.ok(clean, 'git merge-file must execute');
    assert.equal(clean.hasConflict, false);
    assert.equal(clean.text, 'line 1 local\nline 2\nline 3\nline 4\nline 5 remote\n');

    const conflictLocal = 'line 1\nline 2 local\nline 3\n';
    const conflictRemote = 'line 1\nline 2 remote\nline 3\n';
    const conflicted = tryGitThreeWayMergeText(conflictLocal, 'line 1\nline 2\nline 3\n', conflictRemote);
    assert.ok(conflicted);
    assert.equal(conflicted.hasConflict, true);
    assert.ok(conflicted.text.includes('<<<<<<< Local Container'));
    assert.ok(conflicted.text.includes('>>>>>>> GitHub main'));
  });

  it('resolves dynamic author attribution without hardcoded personal emails and builds tool upgrade proposals', async () => {
    const sessionDbos = await import('../sessionDbos.js');
    const toolMonitor = await import('../toolMonitor.js');

    const origSessionAuthor = process.env.EXONOVEL_SESSION_AUTHOR;
    const origGitAuthor = process.env.GIT_AUTHOR_EMAIL;
    const origAdminEmail = process.env.ADMIN_EMAIL;
    try {
      delete process.env.EXONOVEL_SESSION_AUTHOR;
      delete process.env.GIT_AUTHOR_EMAIL;
      delete process.env.ADMIN_EMAIL;
      sessionDbos.__resetSessionEventsSchemaCacheForTests();
      assert.equal(sessionDbos.resolveDefaultAuthorEmail(), 'workspace@sync.local');

      sessionDbos.setResolvedAuthorEmail('ActiveUser@Example.org');
      assert.equal(sessionDbos.resolveDefaultAuthorEmail(), 'activeuser@example.org');
    } finally {
      if (origSessionAuthor === undefined) delete process.env.EXONOVEL_SESSION_AUTHOR;
      else process.env.EXONOVEL_SESSION_AUTHOR = origSessionAuthor;
      if (origGitAuthor === undefined) delete process.env.GIT_AUTHOR_EMAIL;
      else process.env.GIT_AUTHOR_EMAIL = origGitAuthor;
      if (origAdminEmail === undefined) delete process.env.ADMIN_EMAIL;
      else process.env.ADMIN_EMAIL = origAdminEmail;
      sessionDbos.__resetSessionEventsSchemaCacheForTests();
    }

    assert.equal(toolMonitor.compareSemver('5.8.0', '5.7.0') > 0, true);
    assert.equal(toolMonitor.compareSemver('0.15.2', '0.15.2'), 0);

    const proposals = toolMonitor.buildProposalsFromToolSnapshots([
      {
        toolKey: 'dbos',
        displayName: 'DBOS SDK (@dbos-inc/dbos-sdk)',
        ecosystem: 'npm',
        installedVersion: '5.7.0',
        installedDate: '2026-12-01T00:00:00Z',
        installedCommit: null,
        latestVersion: '5.8.0',
        latestDate: '2026-12-09T00:00:00Z',
        latestCommit: 'a1b2c3d4',
        releaseUrl: 'https://github.com/dbos-inc/dbos-transact-ts/releases/tag/v5.8.0',
        releaseTitle: 'v5.8.0',
        releasePublishedAt: '2026-12-09T00:00:00Z',
        releaseNews: 'Added durable step heartbeats.',
        upgradeAvailable: true,
        checkedAt: '2026-12-09T01:00:00Z',
      },
      {
        toolKey: 'ladybugdb',
        displayName: 'LadybugDB',
        ecosystem: 'pypi',
        installedVersion: '0.15.2',
        installedDate: '2026-11-28T00:00:00Z',
        installedCommit: null,
        latestVersion: '0.15.2',
        latestDate: '2026-11-28T00:00:00Z',
        latestCommit: null,
        releaseUrl: 'https://pypi.org/project/ladybug/',
        releaseTitle: '0.15.2',
        releasePublishedAt: null,
        releaseNews: null,
        upgradeAvailable: false,
        checkedAt: '2026-12-09T01:00:00Z',
      },
    ]);

    assert.equal(proposals.length, 1);
    assert.equal(proposals[0]?.proposalId, 'prop-dbos-5.8.0');
    assert.equal(proposals[0]?.toolKey, 'dbos');
    assert.equal(proposals[0]?.triggerKind, 'release+news');
    assert.ok(proposals[0]?.summary.includes('auto-upgrade disabled'));

    // Verify uncapped title/summary preservation, discrete author normalization, and chat-turn metadata support
    const longSummary = 'x'.repeat(17500);
    const normalizedChat = sessionDbos.normalizeSessionEventInput({
      authorEmail: 'Owner@Example.org',
      actionType: 'chat-turn',
      title: 'Blow-by-blow discussion log',
      summary: longSummary,
      metadata: {
        userPrompt: 'Should we retire deletion_tombstones?',
        decisions: 'Yes, use blobless full-history git fetch.',
      },
    });
    assert.equal(normalizedChat.authorEmail, 'owner@example.org');
    assert.equal(normalizedChat.actionType, 'chat-turn');
    assert.equal(normalizedChat.summary.length, 17500);
    assert.equal(normalizedChat.summary, longSummary);
    assert.equal(
      (normalizedChat.metadata as Record<string, unknown>).decisions,
      'Yes, use blobless full-history git fetch.'
    );

    const filterOpts = await sessionDbos.listAvailableSessionFilterOptions({
      async query(sql: string) {
        if (sql.includes('to_regclass')) return { rows: [{ reg: 'sync_console.session_events' }] };
        if (sql.includes('DISTINCT LOWER(author_email)')) {
          return {
            rows: [
              { author_email: 'exonomyapp@gmail.com' },
              { author_email: 'tamiroslaw@gmail.com' },
            ],
          };
        }
        if (sql.includes('DISTINCT LOWER(action_type)')) {
          return {
            rows: [
              { action_type: 'chat-turn' },
              { action_type: 'decision' },
              { action_type: 'sync-push' },
            ],
          };
        }
        return { rows: [] };
      },
    } as never);
    assert.deepEqual(filterOpts.authors, ['exonomyapp@gmail.com', 'tamiroslaw@gmail.com']);
    assert.deepEqual(filterOpts.actions, ['chat-turn', 'decision', 'sync-push']);

    const observedOrderBy: string[] = [];
    const neonDb = await import('../neonDb.js');
    neonDb.__setSyncNeonPoolForTests({
      async query(sql: string) {
        if (sql.includes('to_regclass')) return { rows: [{ reg: 'sync_console.session_events' }] };
        if (sql.includes('FROM sync_console.session_events e')) {
          const match = sql.match(/ORDER BY [^\n]+/);
          if (match) observedOrderBy.push(match[0]);
          return { rows: [] };
        }
        return { rows: [] };
      },
    } as never);
    sessionDbos.__resetSessionEventsSchemaCacheForTests();
    for (const sortMode of ['newest', 'oldest', 'author', 'action', 'status'] as const) {
      await sessionDbos.listSessionEvents({ sort: sortMode });
    }
    assert.deepEqual(observedOrderBy, [
      'ORDER BY e.created_at DESC, e.id DESC',
      'ORDER BY e.created_at ASC, e.id ASC',
      'ORDER BY LOWER(e.author_email) ASC, e.created_at DESC, e.id DESC',
      'ORDER BY LOWER(e.action_type) ASC, e.created_at DESC, e.id DESC',
      "ORDER BY CASE e.status WHEN 'failed' THEN 0 WHEN 'blocked' THEN 1 WHEN 'in_progress' THEN 2 ELSE 3 END, e.created_at DESC, e.id DESC",
    ]);
    neonDb.__resetSyncBaselineTestState();
    sessionDbos.__resetSessionEventsSchemaCacheForTests();
  });

  it('reads Excalidraw-rs installed commit from runtime state.json before falling back to memory-upstream.json', async () => {
    const toolMonitor = await import('../toolMonitor.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exonovel-excalidraw-state-'));
    try {
      const statePath = path.join(dir, 'state.json');
      const manifestPath = path.join(dir, 'memory-upstream.json');

      fs.writeFileSync(
        manifestPath,
        JSON.stringify({ upstream: { commit_sha: '8306ad6111111111111111111111111111111111' } }),
        'utf8'
      );

      // 1. Falls back to manifest when state.json is missing
      assert.equal(toolMonitor.readExcalidrawInstalledCommitFromFiles(statePath, manifestPath), '8306ad61');

      // 2. Falls back to manifest when state.json lacks upstream_commit
      fs.writeFileSync(statePath, JSON.stringify({ other: true }), 'utf8');
      assert.equal(toolMonitor.readExcalidrawInstalledCommitFromFiles(statePath, manifestPath), '8306ad61');

      // 3. Reads object upstream_commit.commit_sha from state.json first
      fs.writeFileSync(
        statePath,
        JSON.stringify({
          upstream_commit: { commit_sha: 'abcdef1234567890abcdef1234567890abcdef12' },
        }),
        'utf8'
      );
      assert.equal(toolMonitor.readExcalidrawInstalledCommitFromFiles(statePath, manifestPath), 'abcdef12');

      // 4. Reads string upstream_commit from state.json first
      fs.writeFileSync(
        statePath,
        JSON.stringify({ upstream_commit: '99887766554433221100ffeeddccbbaa99887766' }),
        'utf8'
      );
      assert.equal(toolMonitor.readExcalidrawInstalledCommitFromFiles(statePath, manifestPath), '99887766');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('persists full expansion/tab/window UI prefs and filters session events by time window', async () => {
    const neonDb = await import('../neonDb.js');
    const sessionDbos = await import('../sessionDbos.js');
    const memoryBridge = await import('../memoryBridge.js');
    const toolMonitor = await import('../toolMonitor.js');

    let storedSettingsJson: Record<string, unknown> | null = null;
    let storedStatusPanelExpanded = false;
    let storedTheme = 'light';
    neonDb.__setSyncNeonPoolForTests({
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('FROM sync_console.settings')) {
          return {
            rows: storedSettingsJson
              ? [
                  {
                    status_panel_expanded: storedStatusPanelExpanded,
                    theme: storedTheme,
                    settings_json: storedSettingsJson,
                  },
                ]
              : [],
          };
        }
        if (sql.includes('INSERT INTO sync_console.settings')) {
          storedStatusPanelExpanded = Boolean(params[1]);
          storedTheme = String(params[2] || 'light');
          storedSettingsJson = JSON.parse(String(params[3] || '{}')) as Record<string, unknown>;
          return { rows: [{ settings_json: storedSettingsJson }] };
        }
        return { rows: [] };
      },
    } as never);

    const updated = await neonDb.updateSyncConsoleUiPrefsInDb({
      memSubTab: 'sessions',
      memTimeWindows: {
        latency: '1h',
        sessionEvents: '24h',
        toolProposals: '7d',
      },
      memExpandedServers: { 'ladybug-memory': true },
      memExpandedSessionEvents: { 'evt-1': true },
      indexedDocListCollapsed: true,
      indexedDocMode: 'edit',
      indexedDocSplitPct: 38,
      memSelectedCrate: 'exonovel-server',
      ghExpandedCheckId: null,
      collapsedPanels: { 'panel-top-summary': true },
      openHelpPanels: { 'panel-top-summary': true },
    });
    assert.equal(updated.memSubTab, 'sessions');
    assert.deepEqual(updated.memTimeWindows, {
      services: 'all',
      latency: '1h',
      recentOps: 'all',
      toolProposals: '7d',
      sessionEvents: '24h',
    });
    assert.deepEqual(updated.memExpandedServers, { 'ladybug-memory': true });
    assert.deepEqual(updated.memExpandedSessionEvents, { 'evt-1': true });
    assert.equal(updated.indexedDocListCollapsed, true);
    assert.equal(updated.indexedDocMode, 'edit');
    assert.equal(updated.indexedDocSplitPct, 38);
    assert.equal(updated.memSelectedCrate, 'exonovel-server');
    assert.equal(updated.ghExpandedCheckId, null);

    const hydrated = await neonDb.getSyncConsoleUiPrefsFromDb();
    assert.equal(hydrated.memSubTab, 'sessions');
    assert.deepEqual(hydrated.memTimeWindows, {
      services: 'all',
      latency: '1h',
      recentOps: 'all',
      toolProposals: '7d',
      sessionEvents: '24h',
    });
    assert.equal(hydrated.indexedDocMode, 'edit');
    assert.equal(hydrated.indexedDocSplitPct, 38);
    assert.equal(hydrated.ghExpandedCheckId, null);

    const updatedWithCheck = await neonDb.updateSyncConsoleUiPrefsInDb({
      ghExpandedCheckId: 987654,
      indexedDocSplitPct: 92,
      memTimeWindows: {
        recentOps: '30d',
      },
    });
    assert.equal(updatedWithCheck.ghExpandedCheckId, 987654);
    assert.equal(updatedWithCheck.indexedDocSplitPct, 75);
    assert.equal(updatedWithCheck.memTimeWindows.latency, '1h');
    assert.equal(updatedWithCheck.memTimeWindows.recentOps, '30d');
    assert.equal(updatedWithCheck.memTimeWindows.sessionEvents, '24h');

    assert.equal(memoryBridge.resolveTimeWindowSinceIso('all'), null);
    const since1h = memoryBridge.resolveTimeWindowSinceIso('1h');
    assert.ok(typeof since1h === 'string' && !Number.isNaN(Date.parse(since1h)));

    let capturedSql = '';
    let capturedParams: unknown[] = [];
    neonDb.__setSyncNeonPoolForTests({
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('to_regclass')) return { rows: [{ reg: 'sync_console.session_events' }] };
        if (sql.includes('FROM sync_console.session_events e')) {
          capturedSql = sql;
          capturedParams = params;
          return { rows: [] };
        }
        return { rows: [] };
      },
    } as never);
    sessionDbos.__resetSessionEventsSchemaCacheForTests();
    await sessionDbos.listSessionEvents({ since: since1h });
    assert.ok(capturedSql.includes('e.created_at >= $1::timestamptz'));
    assert.equal(capturedParams[0], since1h);

    neonDb.__resetSyncBaselineTestState();
    sessionDbos.__resetSessionEventsSchemaCacheForTests();

    assert.equal(
      toolMonitor.matchVersionKeyInRecord({ v18_1: '2026-12-01', '18.2.0': '2026-12-05' }, '18.2.0'),
      '2026-12-05'
    );
    const infoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exonovel-excalidraw-info-'));
    try {
      const stateFile = path.join(infoDir, 'state.json');
      const manifestFile = path.join(infoDir, 'memory-upstream.json');
      fs.writeFileSync(
        stateFile,
        JSON.stringify({
          upstream_commit: {
            commit_sha: '8306ad6111111111111111111111111111111111',
            commit_date: '2026-12-03T22:12:51Z',
          },
        }),
        'utf8'
      );
      fs.writeFileSync(manifestFile, JSON.stringify({}), 'utf8');
      const info = toolMonitor.readExcalidrawInstalledInfoFromFiles(stateFile, manifestFile);
      assert.equal(info.commit, '8306ad61');
      assert.equal(info.dateIso, '2026-12-03T22:12:51Z');
    } finally {
      fs.rmSync(infoDir, { recursive: true, force: true });
    }
  });

  it('persists durable engine operation history and coordinates concurrent DBOS file edit leases', async () => {
    const neonDb = await import('../neonDb.js');
    const sessionDbos = await import('../sessionDbos.js');

    const opStore = new Map<string, Record<string, unknown>>();
    const leaseStore = new Map<string, Record<string, unknown>>();
    const sessionInserts: unknown[][] = [];

    neonDb.__setSyncNeonPoolForTests({
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('to_regclass')) {
          return { rows: [{ reg: 'sync_console.session_events' }] };
        }
        if (sql.includes('INSERT INTO sync_console.memory_op_events')) {
          const keys = (params[0] as string[]) || [];
          const servers = (params[1] as string[]) || [];
          const timestamps = (params[2] as string[]) || [];
          const ops = (params[3] as string[]) || [];
          const targets = (params[4] as string[]) || [];
          const statuses = (params[5] as string[]) || [];
          const durations = (params[6] as number[]) || [];
          const details = (params[7] as Array<string | null>) || [];
          let inserted = 0;
          for (let i = 0; i < keys.length; i += 1) {
            if (!opStore.has(keys[i])) {
              opStore.set(keys[i], {
                event_key: keys[i],
                server: servers[i],
                ts: timestamps[i],
                op: ops[i],
                target: targets[i],
                status: statuses[i],
                duration_ms: durations[i],
                detail: details[i],
              });
              inserted += 1;
            }
          }
          return { rows: [], rowCount: inserted };
        }
        if (sql.includes('FROM sync_console.memory_op_events')) {
          return { rows: Array.from(opStore.values()).reverse() };
        }
        if (sql.includes('DELETE FROM sync_console.file_leases WHERE expires_at <= NOW()')) {
          return { rows: [] };
        }
        if (
          sql.includes('SELECT') &&
          sql.includes('FROM sync_console.file_leases') &&
          sql.includes('file_path = ANY')
        ) {
          const requested = (params[0] as string[]) || [];
          const rows = requested
            .map((fp) => leaseStore.get(fp))
            .filter((r): r is Record<string, unknown> => Boolean(r));
          return { rows };
        }
        if (sql.includes('INSERT INTO sync_console.file_leases')) {
          const files = (params[0] as string[]) || [];
          const ownerEmail = String(params[1] || '');
          const sessionId = String(params[2] || '');
          const reason = String(params[3] || '');
          const workflowId = params[4] ? String(params[4]) : null;
          const expiresAt = String(params[5] || '');
          const nowIso = new Date().toISOString();
          const out: Record<string, unknown>[] = [];
          for (const fp of files) {
            const rec = {
              file_path: fp,
              owner_email: ownerEmail,
              session_id: sessionId,
              reason,
              workflow_id: workflowId,
              acquired_at: nowIso,
              expires_at: expiresAt,
            };
            leaseStore.set(fp, rec);
            out.push(rec);
          }
          return { rows: out };
        }
        if (sql.includes('DELETE FROM sync_console.file_leases')) {
          const files = (params[0] as string[]) || [];
          const ownerFilter = typeof params[1] === 'string' ? params[1].toLowerCase() : null;
          const deleted: Array<{ file_path: string }> = [];
          for (const fp of files) {
            const cur = leaseStore.get(fp);
            if (!cur) continue;
            if (!ownerFilter || String(cur.owner_email || '').toLowerCase() === ownerFilter) {
              leaseStore.delete(fp);
              deleted.push({ file_path: fp });
            }
          }
          return { rows: deleted };
        }
        if (sql.includes('FROM sync_console.file_leases')) {
          return { rows: Array.from(leaseStore.values()) };
        }
        if (sql.includes('INSERT INTO sync_console.session_events')) {
          sessionInserts.push(params);
          return {
            rows: [
              {
                id: sessionInserts.length,
                event_id: params[0],
                workflow_id: params[1],
                author_email: params[2],
                session_id: params[3],
                action_type: params[4],
                title: params[5],
                summary: params[6],
                files_changed: params[7],
                status: params[9],
                metadata: JSON.parse(String(params[10] || '{}')),
                created_at: new Date().toISOString(),
              },
            ],
          };
        }
        return { rows: [] };
      },
    } as never);
    sessionDbos.__resetSessionEventsSchemaCacheForTests();

    const upsertedCount = await neonDb.upsertMemoryOpEventsInDb([
      {
        id: 'op-sync-1',
        server: 'codebase-memory',
        op: 'search_graph',
        target: '.*Sync.*',
        status: 'ok',
        durationMs: 24,
        ts: '2026-12-13T12:00:00.000Z',
      },
      {
        id: 'op-sync-2',
        server: 'codebase-memory',
        op: 'search_graph',
        target: '.*Sync.*',
        status: 'ok',
        durationMs: 24,
        ts: '2026-12-13T12:00:00.000Z',
      },
    ]);
    assert.equal(upsertedCount, 1);
    const storedOps = await neonDb.listMemoryOpEventsFromDb(null, 50);
    assert.equal(storedOps.length, 1);
    assert.equal(storedOps[0]?.op, 'search_graph');
    assert.equal(storedOps[0]?.target, '.*Sync.*');

    const failNorm = sessionDbos.normalizeSessionEventInput({
      authorEmail: 'tamiroslaw@gmail.com',
      actionType: 'failed-attempt',
      status: 'failed',
      title: 'cargo check failure',
      summary: 'Mismatched signal move before cloning Signal.',
      metadata: { errorOutput: 'borrow of moved value' },
    });
    assert.equal(failNorm.actionType, 'failed-attempt');
    assert.equal(failNorm.status, 'failed');

    const claimed = await sessionDbos.acquireFileLease({
      files: ['./crates/app/src/lib.rs', '/sync-console/src/App.tsx'],
      ownerEmail: 'tamiroslaw@gmail.com',
      reason: 'Split resize work',
    });
    assert.equal(claimed.leases.length, 2);
    assert.equal(claimed.leases[0]?.filePath, 'crates/app/src/lib.rs');

    await assert.rejects(
      () =>
        sessionDbos.acquireFileLease({
          files: ['crates/app/src/lib.rs'],
          ownerEmail: 'sibling@example.com',
          reason: 'Conflicting edit',
        }),
      (err: unknown) =>
        err instanceof sessionDbos.FileLeaseConflictError &&
        err.statusCode === 409 &&
        err.conflicts.length === 1
    );

    const active = await sessionDbos.listActiveFileLeases();
    assert.equal(active.length, 2);

    const released = await sessionDbos.releaseFileLease({
      files: ['crates/app/src/lib.rs'],
      ownerEmail: 'tamiroslaw@gmail.com',
    });
    assert.deepEqual(released.releasedPaths, ['crates/app/src/lib.rs']);
    assert.equal((await sessionDbos.listActiveFileLeases()).length, 1);

    neonDb.__resetSyncBaselineTestState();
    sessionDbos.__resetSessionEventsSchemaCacheForTests();
  });

  it('short-circuits ready schema checks, throttles non-forced lesson syncs, and skips fresh tool scans', async () => {
    const neonDb = await import('../neonDb.ts');
    const sessionDbos = await import('../sessionDbos.ts');
    const memoryBridge = await import('../memoryBridge.ts');
    const toolMonitor = await import('../toolMonitor.ts');

    let ddlCount = 0;
    let regclassCount = 0;
    let lessonSelectCount = 0;
    const nowIso = new Date().toISOString();
    const freshTools = [
      'dbos',
      'ladybugdb',
      'codebase-memory-mcp',
      'opencode',
      'pg',
      'excalidraw-rs',
    ].map((toolKey) => ({
      tool_key: toolKey,
      display_name: toolKey,
      ecosystem: 'npm',
      installed_version: '1.0.0',
      installed_date: nowIso,
      installed_commit: null,
      latest_version: '1.0.0',
      latest_date: nowIso,
      latest_commit: null,
      release_url: null,
      release_title: null,
      release_published_at: nowIso,
      release_news: null,
      upgrade_available: false,
      checked_at: nowIso,
    }));

    neonDb.__resetSyncBaselineTestState();
    sessionDbos.__resetSessionEventsSchemaCacheForTests();
    memoryBridge.__resetLessonSyncThrottleForTests();
    neonDb.__setSyncNeonPoolForTests({
      async query(sql: string) {
        if (sql.includes('CREATE TABLE IF NOT EXISTS sync_console.session_events')) {
          ddlCount += 1;
          return { rows: [] };
        }
        if (sql.includes("to_regclass('dbos.workflow_status')")) {
          regclassCount += 1;
          return { rows: [{ reg: 'dbos.workflow_status' }] };
        }
        if (sql.includes('CREATE OR REPLACE VIEW sync_console.session_events_view')) {
          return { rows: [] };
        }
        if (sql.includes('FROM sync_console.memory_lessons')) {
          lessonSelectCount += 1;
          return { rows: [] };
        }
        if (sql.includes('FROM sync_console.tool_upgrades')) {
          return { rows: freshTools };
        }
        return { rows: [] };
      },
    } as never);

    await sessionDbos.ensureSessionEventsSchema();
    await sessionDbos.ensureSessionEventsSchema();
    await sessionDbos.ensureSessionEventsSchema();
    assert.equal(ddlCount, 1);
    assert.equal(regclassCount, 1);

    await memoryBridge.reconcileMemoryLessons(false);
    await memoryBridge.reconcileMemoryLessons(false);
    assert.equal(lessonSelectCount, 1);

    await memoryBridge.reconcileMemoryLessons(true);
    assert.equal(lessonSelectCount, 2);

    const freshScan = await toolMonitor.scanToolUpgradesIfStale(6 * 60 * 60 * 1000, 'startup');
    assert.equal(freshScan.skippedFresh, true);
    assert.equal(freshScan.tools.length, 6);

    memoryBridge.__resetLessonSyncThrottleForTests();
    neonDb.__resetSyncBaselineTestState();
    sessionDbos.__resetSessionEventsSchemaCacheForTests();
  });

  it('classifies healthy statuses like indexed accurately and formats raw codebase-memory daemon logs into plain English', async () => {
    const memoryBridge = await import('../memoryBridge.ts');

    assert.equal(memoryBridge.isHealthyOpStatus('ok'), true);
    assert.equal(memoryBridge.isHealthyOpStatus('indexed'), true);
    assert.equal(memoryBridge.isFailedOpStatus('indexed'), false);
    assert.equal(memoryBridge.isFailedOpStatus('error'), true);
    assert.equal(memoryBridge.isFailedOpStatus('failed'), true);

    assert.equal(
      memoryBridge.formatCodebaseMemoryDetail(
        'daemon.index.result: level=info msg=daemon.index.result project=app-applet path=/app/applet status=indexed',
        'index_repository',
        'app-applet'
      ),
      'Indexed workspace source graph for app-applet (/app/applet)'
    );

    assert.equal(
      memoryBridge.formatCodebaseMemoryDetail(
        'mcp.request: level=warn msg=mcp.request protocol=jsonrpc method=tools/call tool=search_graph status=error duration_ms=2 cancelled=false timed_out=false',
        'tools/call',
        'app-applet'
      ),
      'Tool search_graph failed in 2ms (JSON-RPC tools/call)'
    );

    assert.equal(
      memoryBridge.formatCodebaseMemoryDetail(
        'daemon.start: level=info msg=daemon.start version=0.13.0 pid=2637 memory_budget_bytes=613871616',
        'daemon.start',
        'app-applet'
      ),
      'Started symbol graph daemon (v0.13.0, PID 2637, 585 MB budget)'
    );

    const collapsed = memoryBridge.collapseLegacyMirrorPairs([
      {
        id: 'op_client',
        server: 'decision-model',
        ts: '2026-12-15T16:34:38.444Z',
        op: 'decide',
        target: 'Does changing scripts/memory/ only require a Rust WASM build?',
        status: 'ok',
        durationMs: 77,
      },
      {
        id: 'op_server',
        server: 'decision-model',
        ts: '2026-12-15T16:34:38.442Z',
        op: 'http:/decide',
        target: '1 result(s)',
        status: 'ok',
        durationMs: 71,
        detail: 'local/julia-1-onnx',
        toolBrand: 'SupersonicLabs/Julia-1-ONNX',
        toolVersion: 'ONNX Runtime 1.32.0',
      },
      {
        id: 'op_lb_server',
        server: 'ladybug-memory',
        ts: '2026-12-15T16:35:00.100Z',
        op: 'search_docs',
        target: 'tenancy',
        status: 'ok',
        durationMs: 12,
        detail: '4 hits',
      },
      {
        id: 'op_lb_client',
        server: 'ladybug-memory',
        ts: '2026-12-15T16:35:00.115Z',
        op: 'search_docs',
        target: 'tenancy',
        status: 'ok',
        durationMs: 16,
      },
    ]);
    assert.equal(collapsed.length, 2);
    assert.equal(collapsed[0].op, 'decide');
    assert.equal(
      collapsed[0].target,
      'Does changing scripts/memory/ only require a Rust WASM build?'
    );
    assert.equal(collapsed[0].toolBrand, 'SupersonicLabs/Julia-1-ONNX');
    assert.equal(collapsed[0].toolVersion, 'ONNX Runtime 1.32.0');
    assert.equal(collapsed[1].detail, '4 hits');

    const metricsSample = [
      { id: '1', server: 'decision-model', ts: '2026-12-16T00:00:00Z', op: 'tools/list', target: '4 decision tools', status: 'ok', durationMs: 1 },
      { id: '2', server: 'decision-model', ts: '2026-12-16T00:00:01Z', op: 'decide', target: 'Ship now?', status: 'ok', durationMs: 42 },
      { id: '3', server: 'codebase-memory', ts: '2026-12-16T00:00:02Z', op: 'index_repository', target: 'app-applet', status: 'indexed', durationMs: 10 },
      { id: '4', server: 'codebase-memory', ts: '2026-12-16T00:00:03Z', op: 'tools/list', target: 'app-applet', status: 'ok', durationMs: 2 },
      { id: '5', server: 'ladybug-memory', ts: '2026-12-16T00:00:04Z', op: 'list_lessons', target: 'all', status: 'ok', durationMs: 5 },
    ];
    const metrics = memoryBridge.computeRetrievalMetrics(metricsSample);
    assert.equal(metrics.totalMemoryCalls, 3);
    assert.equal(metrics.successfulCalls, 3);
    assert.equal(metrics.failedCalls, 0);
    assert.equal(metrics.hitRatePct, 100);
    assert.equal(metrics.decisionCalls, 1);
    assert.equal(metrics.decisionAvgMs, 42);

    assert.equal(memoryBridge.classifyOpIntent(metricsSample[0]), 'discovery');
    assert.equal(memoryBridge.classifyOpIntent(metricsSample[1]), 'decisions');
    assert.equal(memoryBridge.classifyOpIntent(metricsSample[2]), 'writes');
    assert.equal(memoryBridge.classifyOpIntent(metricsSample[3]), 'discovery');
    assert.equal(memoryBridge.classifyOpIntent(metricsSample[4]), 'reads');
  });

  it('routes unconditionally to Backup Neon with zero Primary API/SQL calls or watermark gating, and falls back only when Backup is unavailable', async () => {
    const neonDb = await import('../neonDb.ts');
    neonDb.__resetSyncBaselineTestState();

    const usage = neonDb.parseNeonQuotaAndUsage({
      project: {
        compute_time_seconds: 10_260,
        active_time_seconds: 15_000,
        data_transfer_bytes: 86_192_947,
        consumption_period_start: '2026-12-01T00:00:00Z',
        consumption_period_end: '2027-01-01T00:00:00Z',
      },
    });
    assert.equal(usage.computeTimeSeconds, 10_260);
    assert.ok(usage.computeHoursUsed > 2.8 && usage.computeHoursUsed < 2.9);
    assert.equal(usage.computeHoursCap, 100);
    assert.equal(usage.consumptionPeriodEnd, '2027-01-01T00:00:00Z');

    const makeNode = (
      role: 'primary' | 'backup',
      ratio: number,
      opts?: { reachable?: boolean; configured?: boolean; withinBudget?: boolean }
    ) => ({
      role,
      configured: opts?.configured ?? true,
      projectId: `${role}-id`,
      projectName: role,
      orgId: 'org-1',
      host: `${role}.neon.tech`,
      database: 'exonovel',
      source: 'neon_api',
      endpointState: 'idle',
      computeTimeSeconds: Math.round(ratio * 360_000),
      activeTimeSeconds: Math.round(ratio * 360_000),
      dataTransferBytes: 0,
      computeHoursUsed: ratio * 100,
      computeHoursCap: 100,
      computeUsageRatio: ratio,
      dataTransferGbUsed: 0,
      dataTransferGbCap: 5,
      dataTransferUsageRatio: 0,
      withinBudget: opts?.withinBudget ?? true,
      reachable: opts?.reachable ?? true,
      eligible: (opts?.configured ?? true) && (opts?.reachable ?? true) && (opts?.withinBudget ?? true),
      consumptionPeriodStart: null,
      consumptionPeriodEnd: null,
      lastCheckedAt: null,
      lastError: null,
    });

    // Regardless of Primary usage or balanced strategy, Backup unconditionally replaces Primary for both writes and reads
    const cutoverDecision = neonDb.selectDualNeonRouting({
      primary: makeNode('primary', 0.1),
      backup: makeNode('backup', 0.03),
      currentWriter: 'primary',
      readStrategy: 'balanced',
    });
    assert.equal(cutoverDecision.activeWriter, 'backup');
    assert.equal(cutoverDecision.failedOver, true);
    assert.deepEqual(cutoverDecision.readNodes, ['backup']);

    // Unconfigured / dead Primary -> Backup continues operating seamlessly
    const backupOnlyDecision = neonDb.selectDualNeonRouting({
      primary: makeNode('primary', 0, { configured: false, reachable: false }),
      backup: makeNode('backup', 0.03),
      currentWriter: 'backup',
      readStrategy: 'writer-first',
    });
    assert.equal(backupOnlyDecision.activeWriter, 'backup');
    assert.equal(backupOnlyDecision.failedOver, true);
    assert.deepEqual(backupOnlyDecision.readNodes, ['backup']);

    // Only when Backup is unconfigured does Primary act as fallback
    const primaryFallbackDecision = neonDb.selectDualNeonRouting({
      primary: makeNode('primary', 0.2),
      backup: makeNode('backup', 0, { configured: false, reachable: false }),
      currentWriter: 'primary',
      readStrategy: 'writer-first',
    });
    assert.equal(primaryFallbackDecision.activeWriter, 'primary');
    assert.equal(primaryFallbackDecision.failedOver, false);
    assert.deepEqual(primaryFallbackDecision.readNodes, ['primary']);

    // Unreachable Backup falls back to reachable Primary
    const backupDownDecision = neonDb.selectDualNeonRouting({
      primary: makeNode('primary', 0.2),
      backup: makeNode('backup', 0.2, { reachable: false }),
      currentWriter: 'backup',
    });
    assert.equal(backupDownDecision.activeWriter, 'primary');
    assert.equal(backupDownDecision.failedOver, false);

    // Trigger error classifier & listener unsubscribe
    assert.equal(neonDb.isNeonFailoverTriggerError(new Error('Your project has exceeded the compute time quota')), true);
    assert.equal(neonDb.isNeonFailoverTriggerError(new Error('connect ECONNREFUSED 127.0.0.1:5432')), true);
    assert.equal(neonDb.isNeonFailoverTriggerError(new Error('syntax error at or near SELECT')), false);

    let fired = 0;
    const unsub = neonDb.onDualNeonWriterFailover(() => {
      fired += 1;
    });
    unsub();
    assert.equal(fired, 0);

    // Pulsed sync helper still enforces clean cleanup when invoked manually
    const primarySqlLog: string[] = [];
    const backupSqlLog: string[] = [];
    let pollStep = 0;
    const pulseResult = await neonDb.runPulsedSyncForDatabase({
      database: 'exonovel',
      pollIntervalMs: 50,
      maxWaitMs: 2000,
      primaryClient: {
        async query(sql: string) {
          primarySqlLog.push(sql);
          if (sql.includes('FROM pg_replication_slots')) {
            pollStep += 1;
            return { rows: [{ lag_bytes: pollStep <= 1 ? 1024 : 0 }] };
          }
          if (sql.includes('FROM pg_class c')) {
            return {
              rows: [
                {
                  schema_name: 'public',
                  seq_name: 'adr_records_id_seq',
                  table_name: 'adr_records',
                  column_name: 'id',
                },
                {
                  schema_name: 'public',
                  seq_name: 'standalone_seq',
                  table_name: null,
                  column_name: null,
                },
              ],
            };
          }
          if (sql.includes('standalone_seq')) {
            return { rows: [{ last_value: 77 }] };
          }
          return { rows: [] };
        },
      },
      backupClient: {
        async query(sql: string) {
          backupSqlLog.push(sql);
          if (sql.includes('FROM pg_subscription_rel')) {
            return { rows: [{ unready_count: 0 }] };
          }
          if (sql.includes('FROM pg_subscription')) {
            return { rows: [{ subname: 'sub_exonovel', subenabled: false, subslotname: 'sub_exonovel' }] };
          }
          if (sql.includes('MAX("id")')) {
            return { rows: [{ max_val: 42 }] };
          }
          return { rows: [] };
        },
      },
    });

    assert.equal(pulseResult.skipped, false);
    assert.deepEqual(pulseResult.subscriptions, ['sub_exonovel']);
    assert.equal(pulseResult.lagBytesBefore, 1024);
    assert.equal(pulseResult.lagBytesAfter, 0);
    assert.equal(pulseResult.sequencesSynced, 2);
    assert.ok(backupSqlLog.some((s) => s.includes('ALTER SUBSCRIPTION "sub_exonovel" ENABLE')));
    assert.ok(backupSqlLog.some((s) => s.includes('setval($1::regclass')));
    assert.ok(backupSqlLog[backupSqlLog.length - 1]?.includes('ALTER SUBSCRIPTION "sub_exonovel" DISABLE'));

    // Coordinator evaluates and probes Backup ONLY and never calls Primary API or SQL even if Primary key is broken or missing
    const savedEnv = {
      NEON_API_KEY: process.env.NEON_API_KEY,
      NEON_API_KEY_BACKUP: process.env.NEON_API_KEY_BACKUP,
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
      DATABASE_URL_BACKUP: process.env.DATABASE_URL_BACKUP,
      DATABASE_URL_BACKUP_UNPOOLED: process.env.DATABASE_URL_BACKUP_UNPOOLED,
      EXONOVEL_ACTIVE_DB_NODE: process.env.EXONOVEL_ACTIVE_DB_NODE,
    };
    const origFetch = globalThis.fetch;
    try {
      neonDb.__resetSyncBaselineTestState();
      delete process.env.EXONOVEL_ACTIVE_DB_NODE;
      process.env.NEON_API_KEY = 'expired-or-revoked-primary-key';
      process.env.NEON_API_KEY_BACKUP = 'backup-test-key';
      process.env.DATABASE_URL = 'postgresql://u:p@ep-primary-pooler.neon.tech/exonovel';
      process.env.DATABASE_URL_BACKUP = 'postgresql://u:p@ep-backup-pooler.neon.tech/exonovel';
      delete process.env.DATABASE_URL_UNPOOLED;
      delete process.env.DATABASE_URL_BACKUP_UNPOOLED;

      const sqlProbes: Array<'primary' | 'backup'> = [];
      let primaryApiCalls = 0;
      neonDb.__setDualNeonNodeSqlProbeForTests(async (role) => {
        sqlProbes.push(role);
      });

      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers || {});
        const auth = headers.get('Authorization') || '';
        const isBackup = auth.includes('backup-test-key');

        if (!isBackup) {
          primaryApiCalls += 1;
          return new Response(JSON.stringify({ message: 'Unauthorized' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/projects')) {
          return new Response(
            JSON.stringify({
              projects: [
                {
                  id: 'backup-proj',
                  name: 'ExoNovel',
                  compute_time_seconds: 1727,
                  active_time_seconds: 6880,
                  data_transfer_bytes: 0,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/endpoints')) {
          return new Response(
            JSON.stringify({
              endpoints: [{ type: 'read_write', current_state: 'active' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ project: { id: 'backup-proj', compute_time_seconds: 1727 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const bootDiag = await neonDb.refreshDualNeonCoordinator(true);
      assert.equal(bootDiag.activeWriter, 'backup');
      assert.equal(bootDiag.failedOver, true);
      assert.deepEqual(bootDiag.readNodes, ['backup']);
      assert.deepEqual(sqlProbes, ['backup'], 'Primary must NOT be SQL-probed when Backup is active');
      assert.equal(primaryApiCalls, 0, 'Primary Neon API must NOT be called when Backup is configured and healthy');

      // Also verify Backup-only env with all Primary env vars completely deleted
      neonDb.__resetSyncBaselineTestState();
      neonDb.__setDualNeonNodeSqlProbeForTests(async (role) => {
        sqlProbes.push(role);
      });
      sqlProbes.length = 0;
      delete process.env.NEON_API_KEY;
      delete process.env.DATABASE_URL;
      const backupOnlyDiag = await neonDb.refreshDualNeonCoordinator(true);
      assert.equal(backupOnlyDiag.activeWriter, 'backup');
      assert.deepEqual(backupOnlyDiag.readNodes, ['backup']);
      assert.deepEqual(sqlProbes, ['backup']);
    } finally {
      globalThis.fetch = origFetch;
      neonDb.__resetSyncBaselineTestState();
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }

    neonDb.__resetSyncBaselineTestState();
  });

  it('recomputes Indexed Docs category counts dynamically on filter (showing 0 for empty categories) and resolves/persists proposal ADR links', async () => {
    const docStats = await import('../../src/lib/docKindStats.ts');
    const toolMonitor = await import('../toolMonitor.ts');
    const neonDb = await import('../neonDb.ts');

    const docs = [
      { path: 'docs/adr/014-agent-memory.md', kind: 'adr', title: 'Agent Memory', excerpt: 'Dual index and DBOS' },
      { path: 'docs/adr/002-data/001-neon.md', kind: 'adr', title: 'Neon Postgres', excerpt: 'Scale to zero idle timeout' },
      { path: 'docs/guides/start.md', kind: 'guide', title: 'Getting Started', excerpt: 'Passkey onboarding' },
      { path: '.agents/skills/rust-audit/SKILL.md', kind: 'skill', title: 'Rust Audit', excerpt: 'Static safety check' },
    ];

    const unfilteredStats = docStats.computeFilteredDocKindStats(docs, docs);
    assert.deepEqual(unfilteredStats, [
      { kind: 'adr', count: 2 },
      { kind: 'guide', count: 1 },
      { kind: 'skill', count: 1 },
    ]);

    const neonFiltered = docStats.filterDocsBySearch(docs, 'neon');
    assert.equal(neonFiltered.length, 1);
    const filteredStats = docStats.computeFilteredDocKindStats(docs, neonFiltered);
    assert.deepEqual(filteredStats, [
      { kind: 'adr', count: 1 },
      { kind: 'guide', count: 0 },
      { kind: 'skill', count: 0 },
    ]);

    const cleared = docStats.filterDocsBySearch(docs, '');
    assert.deepEqual(docStats.computeFilteredDocKindStats(docs, cleared), unfilteredStats);

    writeWorkspaceFile('docs/adr/014-agent-memory/002-dbos-5-8.md', '# 014-002. DBOS 5.8.0\n');
    writeWorkspaceFile('docs/adr/014-agent-memory/003-excalidraw-sync.md', '# 014-003. Excalidraw Sync\n');

    assert.equal(
      toolMonitor.resolveProposalAdrPath(
        { proposalId: 'prop-dbos-5.8.0', toolKey: 'dbos', toVersion: '5.8.0' },
        TEMP_ROOT
      ),
      'docs/adr/014-agent-memory/002-dbos-5-8.md'
    );
    assert.equal(
      toolMonitor.resolveProposalAdrPath(
        { proposalId: 'prop-excalidraw-rs-ccd5f51a', toolKey: 'excalidraw-rs', toVersion: 'ccd5f51a' },
        TEMP_ROOT
      ),
      'docs/adr/014-agent-memory/003-excalidraw-sync.md'
    );

    const draftedAdr = toolMonitor.ensureProposalAdrDraft(
      {
        proposalId: 'prop-ladybugdb-0.16.0',
        toolKey: 'ladybugdb',
        displayName: 'LadybugDB',
        fromVersion: '0.15.2',
        toVersion: '0.16.0',
        title: 'Upgrade LadybugDB to 0.16.0',
        summary: 'PyPI release 0.16.0 published.',
        releaseUrl: 'https://pypi.org/project/ladybug/',
      },
      TEMP_ROOT
    );
    assert.equal(draftedAdr, 'docs/adr/014-agent-memory/004-ladybugdb-0-16-0.md');
    assert.equal(fs.existsSync(path.join(TEMP_ROOT, draftedAdr)), true);

    const dbProposals = new Map<string, Record<string, unknown>>();
    neonDb.__resetSyncBaselineTestState();
    neonDb.__setSyncNeonPoolForTests({
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('INSERT INTO sync_console.tool_upgrade_proposals')) {
          const [proposalId, toolKey, displayName, fromVersion, toVersion, triggerKind, title, summary, releaseUrl, adrPath] = params as string[];
          const now = new Date().toISOString();
          if (!dbProposals.has(proposalId)) {
            dbProposals.set(proposalId, {
              proposal_id: proposalId,
              tool_key: toolKey,
              display_name: displayName,
              from_version: fromVersion,
              to_version: toVersion,
              trigger_kind: triggerKind,
              title,
              summary,
              release_url: releaseUrl,
              adr_path: adrPath,
              status: 'open',
              created_at: now,
              updated_at: now,
            });
          }
          return { rows: [dbProposals.get(proposalId)] };
        }
        if (sql.includes('FROM sync_console.tool_upgrade_proposals')) {
          return { rows: Array.from(dbProposals.values()) };
        }
        return { rows: [] };
      },
    } as never);

    await neonDb.createToolUpgradeProposalInDb({
      proposalId: 'prop-dbos-5.8.0',
      toolKey: 'dbos',
      displayName: 'DBOS SDK',
      fromVersion: '5.7.0',
      toVersion: '5.8.0',
      triggerKind: 'release+news',
      title: 'Upgrade DBOS SDK',
      summary: 'New release 5.8.0 available.',
      releaseUrl: 'https://github.com/dbos-inc/dbos-transact-ts/releases/tag/v5.8',
      adrPath: 'docs/adr/014-agent-memory/002-dbos-5-8.md',
    });

    const listed = await neonDb.listToolUpgradeProposalsFromDb();
    assert.equal(listed.length, 1);
    assert.equal(listed[0]?.adrPath, 'docs/adr/014-agent-memory/002-dbos-5-8.md');

    neonDb.__resetSyncBaselineTestState();
  });

  it('captures OpenCode transcripts append-only per author_email and flushes SQLite outbox deterministically', async () => {
    const http = await import('node:http');
    const { execFileSync, execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);
    const neonDb = await import('../neonDb.js');

    const storedSessions = new Map<string, Record<string, unknown>>();
    const storedMessages = new Map<string, Record<string, unknown>>();
    const storedParts = new Map<string, Record<string, unknown>>();

    neonDb.__resetSyncBaselineTestState();
    neonDb.__setSyncNeonPoolForTests({
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('INSERT INTO sync_console.opencode_sessions')) {
          const [authors, sessionIds, , , , , , , titles, , , , , , , , , , , , , agents, models, , createdMs, updatedMs] =
            params as [
              string[],
              string[],
              unknown,
              unknown,
              unknown,
              unknown,
              unknown,
              unknown,
              Array<string | null>,
              unknown,
              unknown,
              unknown,
              unknown,
              unknown,
              unknown,
              unknown,
              unknown,
              unknown,
              unknown,
              unknown,
              unknown,
              Array<string | null>,
              Array<string | null>,
              unknown,
              number[],
              number[],
            ];
          let count = 0;
          for (let i = 0; i < sessionIds.length; i++) {
            const key = `${authors[i]}:${sessionIds[i]}`;
            const prev = storedSessions.get(key);
            if (!prev || Number(updatedMs[i]) >= Number(prev.time_updated_ms)) {
              storedSessions.set(key, {
                author_email: authors[i],
                session_id: sessionIds[i],
                parent_id: null,
                directory: '/app/applet',
                title: titles[i],
                version: '2.5.1',
                agent: agents[i],
                model: models[i],
                cost: 0,
                tokens_input: 10,
                tokens_output: 5,
                tokens_reasoning: 0,
                idle_outcome: 'idle',
                time_created_ms: createdMs[i],
                time_updated_ms: updatedMs[i],
                time_archived_ms: null,
                captured_at: new Date().toISOString(),
              });
              count += 1;
            }
          }
          return { rowCount: count, rows: [] };
        }
        if (sql.includes('INSERT INTO sync_console.opencode_messages')) {
          const [authors, sessionIds, messageIds, msgTypes, seqs, createdMs, updatedMs, datas] =
            params as [string[], string[], string[], string[], number[], number[], number[], string[]];
          let count = 0;
          for (let i = 0; i < messageIds.length; i++) {
            const key = `${authors[i]}:${sessionIds[i]}:${messageIds[i]}`;
            const prev = storedMessages.get(key);
            if (!prev || Number(updatedMs[i]) >= Number(prev.time_updated_ms)) {
              storedMessages.set(key, {
                author_email: authors[i],
                session_id: sessionIds[i],
                message_id: messageIds[i],
                msg_type: msgTypes[i],
                seq: seqs[i],
                time_created_ms: createdMs[i],
                time_updated_ms: updatedMs[i],
                data: datas[i],
              });
              count += 1;
            }
          }
          return { rowCount: count, rows: [] };
        }
        if (sql.includes('INSERT INTO sync_console.opencode_parts')) {
          const [authors, sessionIds, messageIds, ordinals, partTypes, , createdMs, updatedMs, datas] =
            params as [string[], string[], string[], number[], string[], unknown, number[], number[], string[]];
          let count = 0;
          for (let i = 0; i < messageIds.length; i++) {
            const key = `${authors[i]}:${sessionIds[i]}:${messageIds[i]}:${ordinals[i]}`;
            const prev = storedParts.get(key);
            if (!prev || Number(updatedMs[i]) >= Number(prev.time_updated_ms)) {
              storedParts.set(key, {
                author_email: authors[i],
                session_id: sessionIds[i],
                message_id: messageIds[i],
                ordinal: ordinals[i],
                part_type: partTypes[i],
                time_created_ms: createdMs[i],
                time_updated_ms: updatedMs[i],
                data: datas[i],
              });
              count += 1;
            }
          }
          return { rowCount: count, rows: [] };
        }
        if (sql.includes('FROM sync_console.opencode_sessions s')) {
          return {
            rows: Array.from(storedSessions.values()).map((s) => ({
              ...s,
              message_count: Array.from(storedMessages.values()).filter(
                (m) => m.author_email === s.author_email && m.session_id === s.session_id
              ).length,
              part_count: Array.from(storedParts.values()).filter(
                (p) => p.author_email === s.author_email && p.session_id === s.session_id
              ).length,
            })),
          };
        }
        return { rows: [], rowCount: 0 };
      },
    } as never);

    // 1. Two collaborator accounts can store the same sessionId without colliding
    await neonDb.syncOpencodeTranscriptBatchInDb({
      authorEmail: 'exonomyapp@gmail.com',
      sessions: [
        {
          sessionId: 'ses_shared_01',
          title: 'Account A newer title',
          agent: 'explore',
          model: 'opencode/hy4-flash-free',
          timeCreatedMs: 1000,
          timeUpdatedMs: 2000,
        },
      ],
      messages: [
        {
          messageId: 'msg_1',
          sessionId: 'ses_shared_01',
          msgType: 'assistant',
          seq: 1,
          timeCreatedMs: 1000,
          timeUpdatedMs: 2000,
          data: '{"text":"hello from A"}',
        },
      ],
      parts: [
        {
          messageId: 'msg_1',
          sessionId: 'ses_shared_01',
          ordinal: 0,
          partType: 'text',
          timeCreatedMs: 1000,
          timeUpdatedMs: 2000,
          data: '{"text":"hello from A"}',
        },
      ],
    });
    // Stale older snapshot MUST NOT overwrite newer timeUpdatedMs
    const staleRes = await neonDb.syncOpencodeTranscriptBatchInDb({
      authorEmail: 'exonomyapp@gmail.com',
      sessions: [
        {
          sessionId: 'ses_shared_01',
          title: 'Account A stale title',
          timeCreatedMs: 1000,
          timeUpdatedMs: 1500,
        },
      ],
    });
    assert.equal(staleRes.sessionsUpserted, 0);

    await neonDb.syncOpencodeTranscriptBatchInDb({
      authorEmail: 'tamiroslaw@gmail.com',
      sessions: [
        {
          sessionId: 'ses_shared_01',
          title: 'Account B session',
          timeCreatedMs: 1100,
          timeUpdatedMs: 2100,
        },
      ],
    });

    const summaries = await neonDb.listOpencodeSessionsFromDb({ limit: 10 });
    assert.equal(summaries.length, 2);
    const rowA = summaries.find((r) => r.authorEmail === 'exonomyapp@gmail.com');
    const rowB = summaries.find((r) => r.authorEmail === 'tamiroslaw@gmail.com');
    assert.equal(rowA?.title, 'Account A newer title');
    assert.equal(rowA?.messageCount, 1);
    assert.equal(rowA?.partCount, 1);
    assert.equal(rowB?.title, 'Account B session');

    neonDb.__resetSyncBaselineTestState();

    // 2. End-to-end Python SQLite trigger & outbox flush test against temporary bridge server
    const receivedBatches: Array<{
      authorEmail: string;
      sessions: number;
      messages: number;
      parts: number;
    }> = [];
    let failBridge = true;
    const server = http.createServer((req, res) => {
      if (req.url === '/internal/mem-dbos/status') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, defaultAuthorEmail: 'exonomyapp@gmail.com' }));
        return;
      }
      if (req.url === '/internal/mem-dbos/opencode-sync' && req.method === 'POST') {
        let body = '';
        req.on('data', (c) => {
          body += String(c);
        });
        req.on('end', () => {
          if (failBridge) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, neonAvailable: false, error: 'simulated outage' }));
            return;
          }
          const parsed = JSON.parse(body || '{}') as {
            authorEmail: string;
            sessions?: unknown[];
            messages?: unknown[];
            parts?: unknown[];
          };
          const sLen = parsed.sessions?.length || 0;
          const mLen = parsed.messages?.length || 0;
          const pLen = parsed.parts?.length || 0;
          receivedBatches.push({
            authorEmail: parsed.authorEmail,
            sessions: sLen,
            messages: mLen,
            parts: pLen,
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              neonAvailable: true,
              sessionsUpserted: sLen,
              messagesUpserted: mLen,
              partsUpserted: pLen,
            })
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exonovel-oc-sync-test-'));
    try {
      const dbPath = path.join(workDir, 'opencode.db');
      const bridgeFile = path.join(workDir, 'bridge.json');
      fs.writeFileSync(
        bridgeFile,
        JSON.stringify({ url: `http://127.0.0.1:${addr.port}`, token: 'test-token' })
      );

      // Seed OpenCode v2 SQLite tables matching /root/.local/share/opencode/opencode.db
      execFileSync('python3', [
        '-c',
        `import sqlite3, sys
con = sqlite3.connect(sys.argv[1])
con.executescript('''
CREATE TABLE session_v2 (
  id TEXT PRIMARY KEY, project_id TEXT, workspace_id TEXT, parent_id TEXT, fork_session_id TEXT,
  fork_boundary TEXT, slug TEXT, directory TEXT, path TEXT, title TEXT, version TEXT, share_url TEXT,
  summary_additions INT, summary_deletions INT, summary_files INT, summary_diffs TEXT, metadata TEXT,
  cost REAL, tokens_input INT, tokens_output INT, tokens_reasoning INT, tokens_cache_read INT,
  tokens_cache_write INT, revert TEXT, permission TEXT, agent TEXT, model TEXT,
  time_created INT, time_updated INT, time_busy INT, time_idle INT, time_viewed INT,
  idle_outcome TEXT, time_compacting INT, time_archived INT, time_suspended INT, resume_attempts INT
);
CREATE TABLE session_message (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL, seq INT NOT NULL,
  time_created INT NOT NULL, time_updated INT NOT NULL, data TEXT NOT NULL
);
CREATE TABLE session_part (
  message_id TEXT NOT NULL, session_id TEXT NOT NULL, ordinal INT NOT NULL, type TEXT NOT NULL,
  call_id TEXT, time_created INT NOT NULL, time_updated INT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY (message_id, ordinal)
);
INSERT INTO session_v2 (id, title, version, agent, model, time_created, time_updated)
VALUES ('ses_test_1', 'Initial seeded session', '2.5.1', 'explore', 'opencode/hy4-flash-free', 1000, 1000);
''')
con.commit()`,
        dbPath,
      ]);

      const syncModPath = path.join(ORIGINAL_CWD, 'scripts', 'memory', 'opencode_sqlite_sync.py');

      // Install triggers + confirm historical row enters outbox
      const initJson = execFileSync(
        'python3',
        [syncModPath, 'install-triggers', '--db', dbPath],
        { encoding: 'utf8' }
      );
      const initRes = JSON.parse(initJson) as { tablesReady: boolean; triggersInstalled: number; pending: number };
      assert.equal(initRes.tablesReady, true);
      assert.equal(initRes.triggersInstalled, 6);
      assert.equal(initRes.pending, 1);

      // Simulate runtime INSERT via OpenCode; SQLite trigger must auto-enqueue without polling
      execFileSync('python3', [
        '-c',
        `import sqlite3, sys
con = sqlite3.connect(sys.argv[1])
con.execute("INSERT INTO session_message VALUES ('msg_t1', 'ses_test_1', 'assistant', 1, 1001, 1001, '{\\\"text\\\":\\\"hi\\\"}')")
con.execute("INSERT INTO session_part VALUES ('msg_t1', 'ses_test_1', 0, 'text', NULL, 1001, 1001, '{\\\"text\\\":\\\"hi\\\"}')")
con.commit()`,
        dbPath,
      ]);

      // Failed Neon flush MUST preserve all 3 rows in _exonovel_sync_outbox
      const { stdout: failedOut } = await execFileAsync(
        'python3',
        [
          '-c',
          `import importlib.util, json, pathlib, sys
spec = importlib.util.spec_from_file_location("ocsync", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
print(json.dumps(mod.ensure_and_flush(pathlib.Path(sys.argv[2]), "exonomyapp@gmail.com", True, pathlib.Path(sys.argv[3]))))`,
          syncModPath,
          dbPath,
          bridgeFile,
        ],
        { encoding: 'utf8' }
      );
      const failedRes = JSON.parse(failedOut) as { ok: boolean; pending: number; flushed: number };
      assert.equal(failedRes.ok, false);
      assert.equal(failedRes.pending, 3);
      assert.equal(failedRes.flushed, 0);

      // Recovery: Neon returns 200 ok -> outbox drains cleanly to 0
      failBridge = false;
      const { stdout: okOut } = await execFileAsync(
        'python3',
        [
          '-c',
          `import importlib.util, json, pathlib, sys
spec = importlib.util.spec_from_file_location("ocsync", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
print(json.dumps(mod.ensure_and_flush(pathlib.Path(sys.argv[2]), "exonomyapp@gmail.com", True, pathlib.Path(sys.argv[3]))))`,
          syncModPath,
          dbPath,
          bridgeFile,
        ],
        { encoding: 'utf8' }
      );
      const okRes = JSON.parse(okOut) as {
        ok: boolean;
        pending: number;
        flushed: number;
        sessionsUpserted: number;
        messagesUpserted: number;
        partsUpserted: number;
      };
      assert.equal(okRes.ok, true);
      assert.equal(okRes.flushed, 3);
      assert.equal(okRes.pending, 0);
      assert.equal(okRes.sessionsUpserted, 1);
      assert.equal(okRes.messagesUpserted, 1);
      assert.equal(okRes.partsUpserted, 1);
      assert.equal(receivedBatches.length, 1);
      assert.equal(receivedBatches[0]?.authorEmail, 'exonomyapp@gmail.com');
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
      server.close();
    }
  });

  it('recognizes Backup-only Neon configuration in workspaceAuth and exposes open work, leases, and OpenCode sessions in session-context', async () => {
    const workspaceAuth = await import('../workspaceAuth.js');
    const neonDb = await import('../neonDb.js');
    const sessionDbos = await import('../sessionDbos.js');

    const savedEnv = {
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
      DBOS_SYSTEM_DATABASE_URL: process.env.DBOS_SYSTEM_DATABASE_URL,
      NEON_API_KEY: process.env.NEON_API_KEY,
      DATABASE_URL_BACKUP: process.env.DATABASE_URL_BACKUP,
      DATABASE_URL_BACKUP_UNPOOLED: process.env.DATABASE_URL_BACKUP_UNPOOLED,
      DBOS_SYSTEM_DATABASE_URL_BACKUP: process.env.DBOS_SYSTEM_DATABASE_URL_BACKUP,
      NEON_API_KEY_BACKUP: process.env.NEON_API_KEY_BACKUP,
    };

    try {
      for (const k of Object.keys(savedEnv)) {
        delete process.env[k];
      }
      assert.equal(workspaceAuth.isPostgresConfigured(), false);

      process.env.NEON_API_KEY_BACKUP = 'backup-api-key';
      assert.equal(workspaceAuth.isPostgresConfigured(), true);

      delete process.env.NEON_API_KEY_BACKUP;
      process.env.DATABASE_URL_BACKUP = 'postgres://user:pass@ep-backup-pooler.neon.tech/exonovel';
      assert.equal(workspaceAuth.isPostgresConfigured(), true);
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }

    neonDb.__resetSyncBaselineTestState();
    sessionDbos.__resetSessionEventsSchemaCacheForTests();

    const storedEvents = new Map<
      string,
      {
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
      }
    >();
    const storedLeases = new Map<
      string,
      {
        file_path: string;
        owner_email: string;
        session_id: string;
        reason: string;
        workflow_id: string | null;
        acquired_at: string;
        expires_at: string;
      }
    >();
    let nextId = 1;
    const mockPool = {
      async query(sql: string, params: unknown[] = []) {
        const trimmed = sql.trim();
        if (trimmed.includes('to_regclass')) {
          return { rows: [{ reg: null }] };
        }
        if (
          trimmed.includes('CREATE SCHEMA IF NOT EXISTS') ||
          trimmed.includes('CREATE TABLE IF NOT EXISTS') ||
          trimmed.includes('ALTER TABLE sync_console.file_leases') ||
          trimmed.includes('CREATE OR REPLACE VIEW sync_console.session_events_view') ||
          trimmed.includes('DELETE FROM sync_console.file_leases WHERE expires_at <= NOW()')
        ) {
          return { rows: [] };
        }
        if (trimmed.includes('INSERT INTO sync_console.session_events')) {
          const eventId = String(params[0]);
          const existing = storedEvents.get(eventId);
          const nextMeta = JSON.parse(String(params[10] || '{}')) as Record<string, unknown>;
          const row = {
            id: existing?.id ?? nextId++,
            event_id: eventId,
            workflow_id: (params[1] ? String(params[1]) : null) ?? existing?.workflow_id ?? null,
            author_email: String(params[2]),
            session_id: String(params[3]),
            action_type: String(params[4]),
            title: String(params[5]),
            summary: String(params[6]),
            files_changed: Array.isArray(params[7]) ? (params[7] as string[]) : [],
            files_text: String(params[8] || ''),
            status: String(params[9] || 'completed'),
            metadata: { ...(existing?.metadata || {}), ...nextMeta },
            created_at: existing?.created_at || new Date().toISOString(),
          };
          storedEvents.set(eventId, row);
          return { rows: [row] };
        }
        if (trimmed.includes('INSERT INTO sync_console.file_leases')) {
          const files = (params[0] as string[]) || [];
          const ownerEmail = String(params[1]);
          const sessionId = String(params[2]);
          const reason = String(params[3]);
          const workflowId = params[4] ? String(params[4]) : null;
          const expiresAt = String(params[5]);
          const out = files.map((filePath) => {
            const rec = {
              file_path: filePath,
              owner_email: ownerEmail,
              session_id: sessionId,
              reason,
              workflow_id: workflowId,
              acquired_at: new Date().toISOString(),
              expires_at: expiresAt,
            };
            storedLeases.set(filePath, rec);
            return rec;
          });
          return { rows: out };
        }
        if (trimmed.includes('FROM sync_console.file_leases')) {
          return { rows: Array.from(storedLeases.values()) };
        }
        if (trimmed.includes('FROM sync_console.opencode_sessions s')) {
          return {
            rows: [
              {
                author_email: 'exonomyapp@gmail.com',
                session_id: 'oc_ses_handoff_1',
                parent_id: null,
                directory: '/app/applet',
                title: 'Interrupted OpenCode audit',
                version: '2.5.1',
                agent: 'explore',
                model: 'opencode/hy4-flash-free',
                cost: 0,
                tokens_input: 120,
                tokens_output: 40,
                tokens_reasoning: 0,
                idle_outcome: 'running',
                time_created_ms: 1000,
                time_updated_ms: 2000,
                time_archived_ms: null,
                captured_at: '2026-12-18T08:40:00.000Z',
                message_count: 2,
                part_count: 4,
              },
            ],
          };
        }
        if (trimmed.includes('GROUP BY author_email')) {
          return {
            rows: [
              {
                author_email: 'exonomyapp@gmail.com',
                total_events: storedEvents.size,
                chat_turns: 1,
                latest_at: '2026-12-18T08:45:00.000Z',
              },
            ],
          };
        }
        if (trimmed.includes('FROM sync_console.session_events e')) {
          let rows = Array.from(storedEvents.values());
          if (trimmed.includes('LOWER(e.action_type) = ANY')) {
            const actions = (params.find((p) => Array.isArray(p)) as string[]) || [];
            rows = rows.filter((r) => actions.includes(r.action_type));
          } else if (trimmed.includes('LOWER(e.status) = ANY')) {
            const statuses = (params.find((p) => Array.isArray(p)) as string[]) || [];
            rows = rows.filter((r) => statuses.includes(r.status));
          } else if (trimmed.includes('LOWER(e.status) =')) {
            rows = rows.filter((r) => r.status === 'in_progress' || r.status === 'blocked');
          }
          return { rows: [...rows].reverse() };
        }
        return { rows: [] };
      },
    };
    (neonDb.__setSyncNeonPoolForTests as (pool: unknown) => void)(mockPool);
    (neonDb.__setSyncNeonUnpooledPoolForTests as (pool: unknown) => void)(mockPool);

    await sessionDbos.acquireFileLease({
      files: ['crates/server/src/auth.rs'],
      ownerEmail: 'exonomyapp@gmail.com',
      reason: 'Handoff verification test',
    });

    await sessionDbos.recordSessionEvent({
      eventId: 'handoff_ckpt_1',
      authorEmail: 'exonomyapp@gmail.com',
      actionType: 'work',
      title: 'Subagent task before interruption',
      summary: 'Pre-execution checkpoint.',
      status: 'in_progress',
      metadata: { userPrompt: 'Audit failover paths' },
    });

    await sessionDbos.recordSessionEvent({
      authorEmail: 'exonomyapp@gmail.com',
      actionType: 'chat-turn',
      title: 'Owner handoff instruction',
      summary: 'Track both levels cleanly.',
      status: 'completed',
    });

    const ctxBefore = await sessionDbos.getSessionContextSnapshot();
    assert.equal(ctxBefore.openInProgressWork.some((e) => e.eventId === 'handoff_ckpt_1'), true);
    assert.equal(ctxBefore.activeLeases.length, 1);
    assert.equal(ctxBefore.activeLeases[0]?.filePath, 'crates/server/src/auth.rs');
    assert.equal(ctxBefore.recentOpencodeSessions.length, 1);
    assert.equal(ctxBefore.recentOpencodeSessions[0]?.sessionId, 'oc_ses_handoff_1');

    // Reusing the same eventId transitions in_progress -> completed cleanly while preserving prior metadata
    const finalized = await sessionDbos.recordSessionEvent({
      eventId: 'handoff_ckpt_1',
      authorEmail: 'exonomyapp@gmail.com',
      actionType: 'work',
      title: 'Subagent task before interruption',
      summary: 'Completed subagent task cleanly.',
      status: 'completed',
      metadata: { assistantSummary: 'Verified Dual-Neon auth failover.' },
    });
    assert.equal(finalized.event.eventId, 'handoff_ckpt_1');
    assert.equal(finalized.event.status, 'completed');
    assert.equal(finalized.event.metadata.userPrompt, 'Audit failover paths');
    assert.equal(finalized.event.metadata.assistantSummary, 'Verified Dual-Neon auth failover.');

    const ctxAfter = await sessionDbos.getSessionContextSnapshot();
    assert.equal(ctxAfter.openInProgressWork.some((e) => e.eventId === 'handoff_ckpt_1'), false);

    neonDb.__resetSyncBaselineTestState();
    sessionDbos.__resetSessionEventsSchemaCacheForTests();
  });

  it('loads authored commit suggestion from .local/pending-commit.json using either title/summary or commitMessage', () => {
    writeWorkspaceFile(
      '.local/pending-commit.json',
      JSON.stringify({
        title: 'feat(db): switch exclusively to Backup Neon',
        summary: 'Route all queries, auth, and live updates to Backup.',
      })
    );
    const fromTitleSummary = githubSync.buildPreparedCommitSuggestion([]);
    assert.equal(fromTitleSummary.source, 'authored');
    assert.equal(
      fromTitleSummary.commitMessage,
      'feat(db): switch exclusively to Backup Neon\n\nRoute all queries, auth, and live updates to Backup.'
    );
    assert.equal(fromTitleSummary.prTitle, 'feat(db): switch exclusively to Backup Neon');

    writeWorkspaceFile(
      '.local/pending-commit.json',
      JSON.stringify({
        commitMessage: 'chore(ops): direct commit message format\n\nBody paragraph.',
      })
    );
    const fromCommitMsg = githubSync.buildPreparedCommitSuggestion([]);
    assert.equal(fromCommitMsg.source, 'authored');
    assert.equal(
      fromCommitMsg.commitMessage,
      'chore(ops): direct commit message format\n\nBody paragraph.'
    );
  });

  it('encrypts, masks, and rotates unified provider pool credentials on rate limits without exposing secrets', async () => {
    const providerPool = await import('../providerPool.ts');
    const typedNeonDb = await import('../neonDb.ts');

    const prevWrapping = process.env.DID_KEY_ENCRYPTION_SECRET;
    process.env.DID_KEY_ENCRYPTION_SECRET = 'unit-test-wrapping-secret-key';
    try {
      const cipher = providerPool.encryptPoolSecret('nvapi-secret-token-9876');
      assert.ok(cipher.startsWith('enc:v1:'));
      assert.equal(cipher.includes('9876'), false);

      const dec = providerPool.decryptPoolSecret(cipher);
      assert.equal(dec.secret, 'nvapi-secret-token-9876');
      assert.equal(dec.source, 'encrypted');

      assert.equal(providerPool.maskSecretPreview('nvapi-secret-token-9876'), '****9876');
      assert.equal(providerPool.maskSecretPreview('', 'NVIDIA_NIM_API_KEY'), 'env:NVIDIA_NIM_API_KEY');

      interface FakePoolRow {
        entry_id: string;
        service_kind: string;
        provider: string;
        label: string;
        role_or_tier: string | null;
        priority: number;
        enabled: boolean;
        status: string;
        secret_ref: string | null;
        secret_preview: string | null;
        endpoint_url: string | null;
        metadata: Record<string, unknown>;
        usage_ratio: number | null;
        quota_reset_at: string | null;
        cooldown_until: string | null;
        next_probe_at: string | null;
        failure_count: number;
        last_error: string | null;
        last_used_at: string | null;
        last_success_at: string | null;
        last_checked_at: string | null;
        created_at: string;
        updated_at: string;
      }

      const poolRows = new Map<string, FakePoolRow>();
      const eventRows: Array<Record<string, unknown>> = [];
      let nextEventId = 1;

      const fakeDb = {
        async query(sql: string, values: unknown[] = []) {
          const norm = sql.replace(/\s+/g, ' ').trim();
          if (norm.startsWith('CREATE SCHEMA') || norm.startsWith('CREATE TABLE') || norm.startsWith('CREATE INDEX')) {
            return { rows: [], rowCount: 0 };
          }
          if (norm.includes('UPDATE sync_console.provider_pool SET status = \'healthy\'')) {
            return { rows: [], rowCount: 0 };
          }
          if (norm.includes('INSERT INTO sync_console.provider_pool_events')) {
            eventRows.unshift({
              id: nextEventId++,
              entry_id: values[0],
              event_kind: values[1],
              from_status: values[2] ?? null,
              to_status: values[3] ?? null,
              detail: values[4] ?? null,
              created_at: new Date().toISOString(),
            });
            return { rows: [], rowCount: 1 };
          }
          if (norm.includes('INSERT INTO sync_console.provider_pool (')) {
            const entryId = String(values[0]);
            const now = new Date().toISOString();
            const row: FakePoolRow = {
              entry_id: entryId,
              service_kind: String(values[1]),
              provider: String(values[2]),
              label: String(values[3]),
              role_or_tier: values[4] ? String(values[4]) : null,
              priority: Number(values[5]),
              enabled: Boolean(values[6]),
              status: 'healthy',
              secret_ref: values[7] ? String(values[7]) : null,
              secret_preview: values[8] ? String(values[8]) : null,
              endpoint_url: values[9] ? String(values[9]) : null,
              metadata: JSON.parse(String(values[10] || '{}')),
              usage_ratio: null,
              quota_reset_at: null,
              cooldown_until: null,
              next_probe_at: null,
              failure_count: 0,
              last_error: null,
              last_used_at: null,
              last_success_at: null,
              last_checked_at: null,
              created_at: now,
              updated_at: now,
            };
            poolRows.set(entryId, row);
            return { rows: [row], rowCount: 1 };
          }
          if (norm.startsWith('SELECT * FROM sync_console.provider_pool WHERE entry_id = $1')) {
            const found = poolRows.get(String(values[0]));
            return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
          }
          if (norm.startsWith('SELECT * FROM sync_console.provider_pool WHERE service_kind = $1')) {
            const kind = String(values[0]);
            const prov = typeof values[1] === 'string' && norm.includes('AND provider = $2') ? values[1] : null;
            const requireHealthy = norm.includes("status = 'healthy'");
            const filtered = Array.from(poolRows.values())
              .filter(
                (r) =>
                  r.service_kind === kind &&
                  (!prov || r.provider === prov) &&
                  (!requireHealthy || (r.enabled && r.status === 'healthy'))
              )
              .sort((a, b) => a.priority - b.priority || a.failure_count - b.failure_count);
            return { rows: filtered, rowCount: filtered.length };
          }
          if (norm.startsWith('UPDATE sync_console.provider_pool SET last_used_at = NOW()')) {
            const found = poolRows.get(String(values[0]));
            if (found) found.last_used_at = new Date().toISOString();
            return { rows: [], rowCount: found ? 1 : 0 };
          }
          if (norm.startsWith('UPDATE sync_console.provider_pool SET status = $2')) {
            const found = poolRows.get(String(values[0]));
            if (!found) return { rows: [], rowCount: 0 };
            found.status = String(values[1]);
            found.failure_count = Number(values[2]);
            found.cooldown_until = values[3] ? String(values[3]) : null;
            found.quota_reset_at = values[4] ? String(values[4]) : found.quota_reset_at;
            found.next_probe_at = values[5] ? String(values[5]) : null;
            found.last_error = values[6] ? String(values[6]) : null;
            return { rows: [found], rowCount: 1 };
          }
          if (norm.startsWith('UPDATE sync_console.provider_pool SET status = \'healthy\'')) {
            const found = poolRows.get(String(values[0]));
            if (!found) return { rows: [], rowCount: 0 };
            found.status = 'healthy';
            found.failure_count = 0;
            found.cooldown_until = null;
            found.last_error = null;
            return { rows: [found], rowCount: 1 };
          }
          if (norm.startsWith('SELECT * FROM sync_console.provider_pool')) {
            return { rows: Array.from(poolRows.values()), rowCount: poolRows.size };
          }
          return { rows: [], rowCount: 0 };
        },
      };

      typedNeonDb.__setSyncNeonPoolForTests(fakeDb as never);
      await providerPool.upsertProviderPoolEntry({
        entryId: 'inf:nvidia_nim:key-a',
        serviceKind: 'inference',
        provider: 'nvidia_nim',
        label: 'NIM Key A',
        priority: 10,
        secretValue: 'nvapi-first-1111',
      });
      await providerPool.upsertProviderPoolEntry({
        entryId: 'inf:nvidia_nim:key-b',
        serviceKind: 'inference',
        provider: 'nvidia_nim',
        label: 'NIM Key B',
        priority: 20,
        secretValue: 'nvapi-second-2222',
      });

      const firstAcquire = await providerPool.acquirePoolCredential({
        serviceKind: 'inference',
        provider: 'nvidia_nim',
      });
      assert.equal(firstAcquire?.entryId, 'inf:nvidia_nim:key-a');
      assert.equal(firstAcquire?.secret, 'nvapi-first-1111');

      // Mark Key A rate-limited and confirm immediate rotation to Key B
      await providerPool.reportPoolEntryOutcome({
        entryId: 'inf:nvidia_nim:key-a',
        outcome: 'rate_limited',
        cooldownSeconds: 300,
        reason: 'HTTP 429 rate limit test',
      });

      const secondAcquire = await providerPool.acquirePoolCredential({
        serviceKind: 'inference',
        provider: 'nvidia_nim',
      });
      assert.equal(secondAcquire?.entryId, 'inf:nvidia_nim:key-b');
      assert.equal(secondAcquire?.secret, 'nvapi-second-2222');

      const publicEntries = await providerPool.listProviderPoolEntries({ serviceKind: 'inference' });
      const keyA = publicEntries.find((e) => e.entryId === 'inf:nvidia_nim:key-a');
      assert.equal(keyA?.secretPreview, '****1111');
      assert.equal(JSON.stringify(publicEntries).includes('nvapi-first-1111'), false);
    } finally {
      typedNeonDb.__resetSyncBaselineTestState();
      if (prevWrapping === undefined) {
        delete process.env.DID_KEY_ENCRYPTION_SECRET;
      } else {
        process.env.DID_KEY_ENCRYPTION_SECRET = prevWrapping;
      }
    }
  });

  it('probeNeonProjectMetadataOnly classifies Neon HTTP 423 quota lock as exhausted without SQL wakeup', async () => {
    const typedNeonDb = await import('../neonDb.ts');
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ message: 'Compute quota exceeded' }), {
        status: 423,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const res = await typedNeonDb.probeNeonProjectMetadataOnly('napi_test_key', 'curly-pine-66858617');
    assert.equal(res.reachable, false);
    assert.equal(res.withinBudget, false);
    assert.equal(res.usageRatio, 1.0);
    assert.ok(res.reason.includes('423'));
  });

  it('rewords GitHub HEAD commit message cleanly while preserving original tree, parents, and author metadata', async () => {
    const originalHeadSha = '1'.repeat(40);
    const parentSha = '2'.repeat(40);
    const treeSha = '3'.repeat(40);
    const replacementSha = '4'.repeat(40);
    let postedCommitBody: {
      tree?: string;
      parents?: string[];
      author?: { name?: string; email?: string; date?: string };
      message?: string;
    } = {};
    let patchedRefBody: { sha?: string; force?: boolean } = {};

    process.env.GITHUB_PAT = 'test-github-pat-token';
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method || 'GET').toUpperCase();
      if (url.endsWith('/git/ref/heads/main') && method === 'GET') {
        return new Response(JSON.stringify({ object: { sha: originalHeadSha } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith(`/git/commits/${originalHeadSha}`) && method === 'GET') {
        return new Response(
          JSON.stringify({
            sha: originalHeadSha,
            tree: { sha: treeSha },
            parents: [{ sha: parentSha }],
            author: { name: 'Exonomy App', email: 'exonomyapp@gmail.com', date: '2026-12-18T11:20:35Z' },
            committer: { name: 'Exonomy App', email: 'exonomyapp@gmail.com', date: '2026-12-18T11:20:35Z' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/git/commits') && method === 'POST') {
        postedCommitBody = JSON.parse(String(init?.body || '{}')) as typeof postedCommitBody;
        return new Response(
          JSON.stringify({
            sha: replacementSha,
            html_url: `https://github.com/exonomyapp/exonovel/commit/${replacementSha}`,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/git/refs/heads/main') && method === 'PATCH') {
        patchedRefBody = JSON.parse(String(init?.body || '{}')) as typeof patchedRefBody;
        return new Response(JSON.stringify({ object: { sha: replacementSha } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch in reword test: ${method} ${url}`);
    }) as typeof fetch;

    const result = await githubSync.rewordHeadCommitOnGitHub({
      expectedHeadSha: originalHeadSha,
      commitMessage: 'feat(pool): unified provider pool & sibling onboarding',
    });

    assert.equal(result.previousSha, originalHeadSha);
    assert.equal(result.commitSha, replacementSha);
    assert.equal(postedCommitBody.tree, treeSha);
    assert.deepEqual(postedCommitBody.parents, [parentSha]);
    assert.deepEqual(postedCommitBody.author, {
      name: 'Exonomy App',
      email: 'exonomyapp@gmail.com',
      date: '2026-12-18T11:20:35Z',
    });
    assert.equal(patchedRefBody.sha, replacementSha);
    assert.equal(patchedRefBody.force, true);
  });

  it('enforces passwordless AI Studio host isolation, CSRF guards, and invalid-Bearer rejection in workspaceAuth', async () => {
    const workspaceAuth = await import('../workspaceAuth.ts');
    const prevPoolKey = process.env.EXO_POOL_KEY;
    const prevAuthor = process.env.EXONOVEL_SESSION_AUTHOR;
    const prevPat = process.env.GITHUB_PAT;
    const prevDb = process.env.DATABASE_URL;
    const prevAppUrl = process.env.APP_URL;

    try {
      delete process.env.APP_URL;
      process.env.EXO_POOL_KEY = 'unit-test-shared-pool-key-32bytes!';
      process.env.EXONOVEL_SESSION_AUTHOR = 'tamiroslaw@gmail.com';
      process.env.GITHUB_PAT = 'ghp_test_pat_123456';
      process.env.DATABASE_URL = 'postgres://user:pass@ep-backup-pooler.neon.tech/exonovel';
      workspaceAuth.resetWorkspaceAuthCache();

      const status = await workspaceAuth.getWorkspaceAuthStatus();
      assert.equal(status.unlocked, true);
      assert.equal(status.source, 'aistudio-workspace');
      assert.equal(status.needsOnboarding, false);
      assert.equal(status.authorEmail, 'tamiroslaw@gmail.com');

      const invokeMiddleware = (reqOverrides: Record<string, unknown>) => {
        let statusCode = 200;
        let jsonBody: unknown = null;
        let nextCalled = false;
        const req = {
          method: 'GET',
          path: '/api/admin/github/status',
          headers: {
            host: 'ais-dev-testworkspace-123.europe-west2.run.app',
          },
          ...reqOverrides,
        } as never;
        const res = {
          status(code: number) {
            statusCode = code;
            return res;
          },
          json(body: unknown) {
            jsonBody = body;
            return res;
          },
        } as never;
        workspaceAuth.requireWorkspaceSession(req, res, () => {
          nextCalled = true;
        });
        return { statusCode, jsonBody, nextCalled };
      };

      // AI Studio preview host passes passwordlessly on GET
      const allowedGet = invokeMiddleware({});
      assert.equal(allowedGet.nextCalled, true);
      assert.equal(allowedGet.statusCode, 200);

      // External non-AI Studio host is blocked with 403
      const blockedHost = invokeMiddleware({
        headers: { host: 'evil.example.com' },
      });
      assert.equal(blockedHost.nextCalled, false);
      assert.equal(blockedHost.statusCode, 403);

      // Mutating POST without X-Requested-With header is rejected with 403
      const missingCsrf = invokeMiddleware({
        method: 'POST',
        headers: {
          host: 'ais-dev-testworkspace-123.europe-west2.run.app',
          origin: 'https://ais-dev-testworkspace-123.europe-west2.run.app',
        },
      });
      assert.equal(missingCsrf.nextCalled, false);
      assert.equal(missingCsrf.statusCode, 403);

      // Valid signed Bearer token + CSRF passes POST
      const validToken = workspaceAuth.issueWorkspaceSessionToken();
      const allowedPost = invokeMiddleware({
        method: 'POST',
        headers: {
          host: 'ais-dev-testworkspace-123.europe-west2.run.app',
          origin: 'https://ais-dev-testworkspace-123.europe-west2.run.app',
          authorization: `Bearer ${validToken}`,
          'x-requested-with': 'workspace-sync',
        },
      });
      assert.equal(allowedPost.nextCalled, true);

      // Forged Bearer token is rejected with 401
      const forgedBearer = invokeMiddleware({
        method: 'POST',
        headers: {
          host: 'ais-dev-testworkspace-123.europe-west2.run.app',
          origin: 'https://ais-dev-testworkspace-123.europe-west2.run.app',
          authorization: 'Bearer ws.forged.token',
          'x-requested-with': 'workspace-sync',
        },
      });
      assert.equal(forgedBearer.nextCalled, false);
      assert.equal(forgedBearer.statusCode, 401);
    } finally {
      workspaceAuth.resetWorkspaceAuthCache();
      if (prevPoolKey === undefined) delete process.env.EXO_POOL_KEY;
      else process.env.EXO_POOL_KEY = prevPoolKey;
      if (prevAuthor === undefined) delete process.env.EXONOVEL_SESSION_AUTHOR;
      else process.env.EXONOVEL_SESSION_AUTHOR = prevAuthor;
      if (prevPat === undefined) delete process.env.GITHUB_PAT;
      else process.env.GITHUB_PAT = prevPat;
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
    }
  });

  it('encrypts secrets with EXO_POOL_KEY, supports repo/hub kinds, and triggers database recovery rearm callback', async () => {
    const providerPool = await import('../providerPool.ts');
    const typedNeonDb = await import('../neonDb.ts');
    const prevExoPoolKey = process.env.EXO_POOL_KEY;
    const prevDidKey = process.env.DID_KEY_ENCRYPTION_SECRET;

    try {
      process.env.EXO_POOL_KEY = 'shared-cluster-exo-pool-key-primary';
      delete process.env.DID_KEY_ENCRYPTION_SECRET;

      const wrapped = providerPool.encryptPoolSecret('hub-secret-9999');
      assert.ok(wrapped.startsWith('enc:v1:'));
      const unwrapped = providerPool.decryptPoolSecret(wrapped);
      assert.equal(unwrapped.secret, 'hub-secret-9999');
      assert.equal(unwrapped.source, 'encrypted');

      process.env.EXO_POOL_KEY = 'different-pool-key-value';
      assert.equal(providerPool.decryptPoolSecret(wrapped).secret, null);
      process.env.EXO_POOL_KEY = 'shared-cluster-exo-pool-key-primary';

      const stored = new Map<string, Record<string, unknown>>([
        [
          'db:neon:primary',
          {
            entry_id: 'db:neon:primary',
            service_kind: 'database',
            provider: 'neon',
            label: 'Primary Neon',
            role_or_tier: 'primary',
            priority: 10,
            enabled: true,
            status: 'exhausted',
            secret_ref: providerPool.encryptPoolSecret('napi_primary_key'),
            secret_preview: '****_key',
            endpoint_url: 'https://console.neon.tech/api/v2',
            metadata: { projectId: 'curly-pine-66858617' },
            usage_ratio: 1,
            quota_reset_at: '2026-12-01T00:00:00Z',
            cooldown_until: '2026-12-01T00:00:00Z',
            next_probe_at: '2026-12-01T00:00:00Z',
            failure_count: 1,
            last_error: 'HTTP 423 quota exceeded',
            last_used_at: null,
            last_success_at: null,
            last_checked_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
      ]);

      typedNeonDb.__resetSyncBaselineTestState();
      providerPool.resetProviderPoolCache();
      typedNeonDb.__setSyncNeonPoolForTests({
        async query(sql: string, values: unknown[] = []) {
          const norm = sql.replace(/\s+/g, ' ').trim();
          if (norm.startsWith('CREATE ') || norm.startsWith('INSERT INTO sync_console.provider_pool_events')) {
            return { rows: [], rowCount: 0 };
          }
          if (norm.includes('WHERE enabled = TRUE') && norm.includes("status IN ('rate_limited', 'exhausted', 'offline')")) {
            return { rows: [stored.get('db:neon:primary')], rowCount: 1 };
          }
          if (norm.startsWith('SELECT * FROM sync_console.provider_pool WHERE entry_id = $1')) {
            const row = stored.get(String(values[0]));
            return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
          }
          if (norm.startsWith('INSERT INTO sync_console.provider_pool (')) {
            const entryId = String(values[0]);
            const row = {
              entry_id: entryId,
              service_kind: String(values[1]),
              provider: String(values[2]),
              label: String(values[3]),
              role_or_tier: values[4] ?? null,
              priority: Number(values[5]),
              enabled: Boolean(values[6]),
              status: 'healthy',
              secret_ref: values[7] ?? null,
              secret_preview: values[8] ?? null,
              endpoint_url: values[9] ?? null,
              metadata: JSON.parse(String(values[10] || '{}')),
              usage_ratio: null,
              quota_reset_at: null,
              cooldown_until: null,
              next_probe_at: null,
              failure_count: 0,
              last_error: null,
              last_used_at: null,
              last_success_at: null,
              last_checked_at: null,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            };
            stored.set(entryId, row);
            return { rows: [row], rowCount: 1 };
          }
          if (norm.startsWith("UPDATE sync_console.provider_pool SET status = 'healthy'")) {
            const row = stored.get(String(values[0]));
            if (row) {
              row.status = 'healthy';
              row.failure_count = 0;
            }
            return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
          }
          if (norm.startsWith('SELECT * FROM sync_console.provider_pool WHERE service_kind = $1')) {
            const kind = String(values[0]);
            const rows = Array.from(stored.values()).filter((r) => r.service_kind === kind && r.status === 'healthy');
            return { rows, rowCount: rows.length };
          }
          return { rows: [], rowCount: 0 };
        },
      } as never);

      await providerPool.upsertProviderPoolEntry({
        entryId: 'repo:github:main',
        serviceKind: 'repo',
        provider: 'github',
        label: 'Primary Repo PAT',
        priority: 10,
        secretValue: 'ghp_repo_secret_value_4321',
      });
      const acquiredRepo = await providerPool.acquirePoolCredential({
        serviceKind: 'repo',
        provider: 'github',
      });
      assert.equal(acquiredRepo?.secret, 'ghp_repo_secret_value_4321');

      let rearmedPeers: string[] = [];
      const recovery = await providerPool.probeExpiredPoolRecoveries({
        probeNeonProject: async () => ({
          reachable: true,
          withinBudget: true,
          usageRatio: 0.02,
          quotaResetAt: '2027-02-01T00:00:00Z',
          reason: 'Quota reset to new cycle',
        }),
        onDatabasePeersRecovered: async (ids) => {
          rearmedPeers = ids;
        },
      });
      assert.deepEqual(recovery.recovered, ['db:neon:primary']);
      assert.deepEqual(rearmedPeers, ['db:neon:primary']);
    } finally {
      typedNeonDb.__resetSyncBaselineTestState();
      providerPool.resetProviderPoolCache();
      if (prevExoPoolKey === undefined) delete process.env.EXO_POOL_KEY;
      else process.env.EXO_POOL_KEY = prevExoPoolKey;
      if (prevDidKey === undefined) delete process.env.DID_KEY_ENCRYPTION_SECRET;
      else process.env.DID_KEY_ENCRYPTION_SECRET = prevDidKey;
    }
  });

  it('blocks GitHub push with GitHubSyncConflictError when another sibling holds an active same-file lease', async () => {
    const typedNeonDb = await import('../neonDb.ts');
    const prevAuthor = process.env.EXONOVEL_SESSION_AUTHOR;
    process.env.GITHUB_PAT = 'test-github-pat-token';
    process.env.EXONOVEL_SESSION_AUTHOR = 'tamiroslaw@gmail.com';
    writeWorkspaceFile('crates/server/src/cms.rs', '// updated locally\n');

    typedNeonDb.__resetSyncBaselineTestState();
    typedNeonDb.__setSyncNeonPoolForTests({
      async query(sql: string) {
        const norm = sql.replace(/\s+/g, ' ').trim();
        if (norm.includes('to_regclass')) {
          return { rows: [{ reg: null }] };
        }
        if (
          norm.startsWith('CREATE ') ||
          norm.startsWith('ALTER ') ||
          norm.startsWith('DELETE FROM sync_console.file_leases')
        ) {
          return { rows: [] };
        }
        if (norm.includes('FROM sync_console.file_leases')) {
          return {
            rows: [
              {
                file_path: 'crates/server/src/cms.rs',
                owner_email: 'exonomyapp@gmail.com',
                session_id: 'sibling-session-1',
                reason: 'Editing Hub auth routes',
                workflow_id: 'lease-claim-other',
                acquired_at: '2026-12-18T12:00:00Z',
                expires_at: '2099-01-01T00:00:00Z',
              },
            ],
          };
        }
        return { rows: [] };
      },
    } as never);

    let remoteCalled = false;
    globalThis.fetch = (async () => {
      remoteCalled = true;
      throw new Error('Should not contact GitHub when another sibling leases the target file');
    }) as typeof fetch;

    try {
      await assert.rejects(
        () =>
          githubSync.syncWorkspaceToGitHub({
            mode: 'direct',
            commitMessage: 'chore(test): verify same-file collision block',
            paths: ['crates/server/src/cms.rs'],
          }),
        (err: unknown) =>
          err instanceof githubSync.GitHubSyncConflictError &&
          err.message.includes('exonomyapp@gmail.com') &&
          err.message.includes('crates/server/src/cms.rs')
      );
      assert.equal(remoteCalled, false);
    } finally {
      typedNeonDb.__resetSyncBaselineTestState();
      if (prevAuthor === undefined) delete process.env.EXONOVEL_SESSION_AUTHOR;
      else process.env.EXONOVEL_SESSION_AUTHOR = prevAuthor;
    }
  });

  it('routes Decision Classifier health and eval calls strictly through ExoFactory HTTPS gateway with Bearer auth and zero local fallback', async () => {
    const memoryBridge = await import('../memoryBridge.js');
    const prevUrl = process.env.EXOFACTORY_URL;
    const prevToken = process.env.EXOFACTORY_INFERENCE_TOKEN;
    const calls: Array<{ url: string; method: string; auth: string | null }> = [];

    try {
      delete process.env.EXOFACTORY_URL;
      assert.equal(memoryBridge.getDecisionGatewayBaseUrl(), 'https://exofactory.exosystems.net');

      process.env.EXOFACTORY_URL = 'https://gateway.exosystems.test///';
      assert.equal(memoryBridge.getDecisionGatewayBaseUrl(), 'https://gateway.exosystems.test');

      delete process.env.EXOFACTORY_INFERENCE_TOKEN;
      await assert.rejects(
        () =>
          memoryBridge.evaluateDecisionModel({
            question: 'Ship remote gateway?',
            options: ['No', 'Yes'],
            type: 'choice',
          }),
        /EXOFACTORY_INFERENCE_TOKEN/
      );

      process.env.EXOFACTORY_INFERENCE_TOKEN = 'inf-token-secret-xyz';
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers);
        calls.push({
          url,
          method: (init?.method || 'GET').toUpperCase(),
          auth: headers.get('authorization'),
        });
        assert.equal(url.includes('127.0.0.1:3178'), false, 'Must never fall back to local :3178');
        if (url.endsWith('/api/decision/health')) {
          return new Response(
            JSON.stringify({
              ok: true,
              ready: true,
              filesPresent: true,
              model: 'remote/julia-1-onnx',
              onnxruntimeVersion: '1.32.0',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.endsWith('/api/decision/eval')) {
          return new Response(
            JSON.stringify({
              ok: true,
              answer: 'Yes',
              probabilities: [0.12, 0.88],
              durationMs: 145,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      }) as typeof fetch;

      const health = await memoryBridge.fetchDecisionHealth();
      assert.equal(health.ok, true);
      assert.equal(health.ready, true);
      assert.equal(health.onnxruntimeVersion, '1.32.0');
      assert.equal(health.endpoint, 'https://gateway.exosystems.test');

      const evalResult = await memoryBridge.evaluateDecisionModel({
        question: 'Ship remote gateway?',
        options: ['No', 'Yes'],
        type: 'choice',
      });
      assert.equal(evalResult.ok, true);
      assert.equal(evalResult.answer, 'Yes');

      assert.deepEqual(calls, [
        {
          url: 'https://gateway.exosystems.test/api/decision/health',
          method: 'GET',
          auth: 'Bearer inf-token-secret-xyz',
        },
        {
          url: 'https://gateway.exosystems.test/api/decision/eval',
          method: 'POST',
          auth: 'Bearer inf-token-secret-xyz',
        },
      ]);

      // Verify 401/403 triggers authRequired cleanly without local fallback
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: 'Unauthorized inference token' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      const rejectedHealth = await memoryBridge.fetchDecisionHealth();
      assert.equal(rejectedHealth.ok, false);
      assert.equal(rejectedHealth.authRequired, true);
      assert.equal(rejectedHealth.error, 'ExoFactory inference token rejected');

      await assert.rejects(
        () =>
          memoryBridge.evaluateDecisionModel({
            question: 'Ship remote gateway?',
            options: ['No', 'Yes'],
            type: 'choice',
          }),
        /Unauthorized inference token/
      );
    } finally {
      if (prevUrl === undefined) delete process.env.EXOFACTORY_URL;
      else process.env.EXOFACTORY_URL = prevUrl;
      if (prevToken === undefined) delete process.env.EXOFACTORY_INFERENCE_TOKEN;
      else process.env.EXOFACTORY_INFERENCE_TOKEN = prevToken;
    }
  });

  it('spools session events to owner-only local outbox while offline and replays them idempotently on reconnect', async () => {
    const neonDb = await import('../neonDb.js');
    const sessionDbos = await import('../sessionDbos.js');

    neonDb.__resetSyncBaselineTestState();
    sessionDbos.__resetSessionEventsSchemaCacheForTests();

    const prevDbUrl = process.env.DATABASE_URL;
    const prevUnpooled = process.env.DATABASE_URL_UNPOOLED;
    const prevDbos = process.env.DBOS_SYSTEM_DATABASE_URL;
    const prevDbBackup = process.env.DATABASE_URL_BACKUP;
    const prevNeonKey = process.env.NEON_API_KEY;
    const prevNeonKeyBackup = process.env.NEON_API_KEY_BACKUP;

    try {
      delete process.env.DATABASE_URL;
      delete process.env.DATABASE_URL_UNPOOLED;
      delete process.env.DBOS_SYSTEM_DATABASE_URL;
      delete process.env.DATABASE_URL_BACKUP;
      delete process.env.NEON_API_KEY;
      delete process.env.NEON_API_KEY_BACKUP;

      const offlineRes = await sessionDbos.recordSessionEvent({
        eventId: 'evt_offline_replay_001',
        authorEmail: 'exonomyapp@gmail.com',
        actionType: 'decision',
        title: 'Offline A2A design record',
        summary: 'Captured while ExoFactory was disconnected.',
        filesChanged: ['docs/adr/014-agent-memory/011-a2a-exofactory-channel.md'],
      });
      assert.equal(offlineRes.queuedOffline, true);
      assert.equal(offlineRes.durableViaDbos, false);
      assert.equal(sessionDbos.countPendingSessionEventOutbox(), 1);
      const outboxPath = sessionDbos.getSessionOutboxPath();
      assert.equal(fs.existsSync(outboxPath), true);
      const mode = fs.statSync(outboxPath).mode & 0o777;
      assert.equal(mode, 0o600, 'Offline session outbox must be owner-only (0600)');

      const replayedRows: Array<{ event_id: string; title: string }> = [];
      (neonDb.__setSyncNeonUnpooledPoolForTests as (pool: unknown) => void)({
        async query(sql: string, params: unknown[] = []) {
          const trimmed = sql.trim();
          if (trimmed.includes('to_regclass')) {
            return { rows: [{ reg: null }] };
          }
          if (trimmed.startsWith('CREATE ')) {
            return { rows: [] };
          }
          if (trimmed.includes('INSERT INTO sync_console.session_events')) {
            const eventId = String(params[0]);
            const title = String(params[5]);
            replayedRows.push({ event_id: eventId, title });
            return {
              rows: [
                {
                  id: replayedRows.length,
                  event_id: eventId,
                  workflow_id: null,
                  author_email: String(params[2]),
                  session_id: String(params[3]),
                  action_type: String(params[4]),
                  title,
                  summary: String(params[6]),
                  files_changed: params[7] as string[],
                  status: String(params[9]),
                  metadata: JSON.parse(String(params[10] || '{}')),
                  created_at: new Date().toISOString(),
                },
              ],
            };
          }
          return { rows: [] };
        },
      });

      const flushed = await sessionDbos.flushSessionEventOutbox();
      assert.deepEqual(flushed, { flushed: 1, remaining: 0 });
      assert.equal(sessionDbos.countPendingSessionEventOutbox(), 0);
      assert.equal(fs.existsSync(outboxPath), false);
      assert.deepEqual(replayedRows, [
        { event_id: 'evt_offline_replay_001', title: 'Offline A2A design record' },
      ]);
    } finally {
      neonDb.__resetSyncBaselineTestState();
      sessionDbos.__resetSessionEventsSchemaCacheForTests();
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
      if (prevUnpooled === undefined) delete process.env.DATABASE_URL_UNPOOLED;
      else process.env.DATABASE_URL_UNPOOLED = prevUnpooled;
      if (prevDbos === undefined) delete process.env.DBOS_SYSTEM_DATABASE_URL;
      else process.env.DBOS_SYSTEM_DATABASE_URL = prevDbos;
      if (prevDbBackup === undefined) delete process.env.DATABASE_URL_BACKUP;
      else process.env.DATABASE_URL_BACKUP = prevDbBackup;
      if (prevNeonKey === undefined) delete process.env.NEON_API_KEY;
      else process.env.NEON_API_KEY = prevNeonKey;
      if (prevNeonKeyBackup === undefined) delete process.env.NEON_API_KEY_BACKUP;
      else process.env.NEON_API_KEY_BACKUP = prevNeonKeyBackup;
    }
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
