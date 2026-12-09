import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  broadcastMemoryEvent,
  notifyWorkspaceChange,
  setInitialMemoryProgressProvider,
  subscribeGitHubEvents,
} from './githubMonitor.ts';
import {
  addGitignorePattern,
  computeWorkspaceDiff,
  getGitHubSyncStatus,
  getSyncConsoleUiPrefs,
  getWorkspaceFileDiff,
  GitHubSyncConflictError,
  mergeGitHubPullRequest,
  probeProductionSite,
  pullFilesFromGitHub,
  removeGitignorePattern,
  resolveWorkspaceMerge,
  syncWorkspaceToGitHub,
  unignoreFileInGitignore,
  updateSyncConsoleUiPrefs,
} from './githubSync.ts';
import { getNeonPostgresVersion, hydrateSyncBaselinesFromDb } from './neonDb.ts';
import {
  claimWorkspacePasscode,
  clearWorkspaceSessionCookie,
  getWorkspaceAuthStatus,
  hasValidCsrfGuard,
  requireAiStudioEnvironment,
  requireWorkspaceSession,
  setWorkspaceSessionCookie,
  unlockWithWorkspacePasscode,
} from './workspaceAuth.ts';
import {
  addOrUpdateMemoryLesson,
  checkMemoryIfChanged,
  evaluateDecisionModel,
  getMemoryActivityPayload,
  getMemoryBridgeStatus,
  getMemoryGraphPayload,
  getMemoryProgress,
  onMemoryProgress,
  readIndexedDocAsset,
  readIndexedDocContent,
  reconcileMemoryLessons,
  runReadOnlyMemoryQuery,
  startMemoryBridge,
  triggerMemoryRefresh,
  writeIndexedDocContent,
} from './memoryBridge.ts';

import {
  executeReadOnlySessionSql,
  getSessionEventsRuntimeStatus,
  initDbosSessionRuntime,
  listSessionEvents,
  recordSessionEvent,
  resolveDefaultAuthorEmail,
  SESSION_SQL_PRESETS,
  shutdownDbosSessionRuntime,
} from './sessionDbos.ts';

const ROOT_DIR = process.cwd();
const envLocalPath = path.join(ROOT_DIR, '.env.local');
const envPath = path.join(ROOT_DIR, '.env');
if (fs.existsSync(envLocalPath)) {
  dotenv.config({ path: envLocalPath });
}
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
}

const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  const [, , dbosStartup] = await Promise.all([
    hydrateSyncBaselinesFromDb().catch((err) => {
      console.warn('Skipped initial Neon baseline hydration:', err);
      return 0;
    }),
    reconcileMemoryLessons(false).catch((err) => {
      console.warn('Skipped initial Neon lesson sync:', err);
      return null;
    }),
    initDbosSessionRuntime().catch((err) => {
      console.warn('Skipped initial DBOS session runtime startup:', err);
      return null;
    }),
  ]);
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', async (_req, res) => {
    const [pgInfo, dbosRuntime] = await Promise.all([
      getNeonPostgresVersion().catch(() => null),
      getSessionEventsRuntimeStatus().catch(() => dbosStartup),
    ]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      mode: 'sync-console',
      githubConfigured: Boolean(process.env.GITHUB_PAT?.trim()),
      passcodeConfigured: Boolean(process.env.ADMIN_PASSCODE?.trim()),
      pgVersion: pgInfo?.serverVersion || null,
      pgMajorVersion: pgInfo?.majorVersion || null,
      dbosInitialized: Boolean(dbosRuntime?.dbosInitialized),
      dbosSdkVersion: dbosRuntime?.dbosSdkVersion || null,
    });
  });

  app.use(requireAiStudioEnvironment);

  app.get('/api/workspace-auth/status', async (req, res) => {
    try {
      const status = await getWorkspaceAuthStatus(req);
      res.setHeader('Cache-Control', 'no-store');
      res.json(status);
    } catch (err) {
      console.error('Failed to read workspace auth status:', err);
      res.status(500).json({ error: 'Unable to check workspace passcode status.' });
    }
  });

  app.post('/api/workspace-auth/claim', async (req, res) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'Invalid request origin or missing sync header.' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    try {
      const token = await claimWorkspacePasscode(passcode);
      setWorkspaceSessionCookie(req, res, token);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ token });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to set workspace passcode.';
      const status = message.includes('already') ? 409 : 400;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/workspace-auth/unlock', async (req, res) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'Invalid request origin or missing sync header.' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    try {
      const token = await unlockWithWorkspacePasscode(passcode, req);
      setWorkspaceSessionCookie(req, res, token);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ token });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Invalid workspace passcode.';
      const status = message.includes('Too many') ? 429 : 401;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/workspace-auth/lock', (req, res) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'Invalid request origin or missing sync header.' });
      return;
    }
    clearWorkspaceSessionCookie(req, res);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ locked: true });
  });

  app.get('/api/workspace/ui-prefs', async (_req, res) => {
    try {
      const prefs = await getSyncConsoleUiPrefs();
      res.setHeader('Cache-Control', 'no-store');
      res.json(prefs);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to load workspace UI preferences.',
      });
    }
  });

  app.patch('/api/workspace/ui-prefs', async (req, res) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'Invalid request origin or missing sync header.' });
      return;
    }
    try {
      const updated = await updateSyncConsoleUiPrefs(req.body);
      res.setHeader('Cache-Control', 'no-store');
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to save workspace UI preferences.',
      });
    }
  });

  app.get('/api/admin/github/events', requireWorkspaceSession, (req, res) => {
    subscribeGitHubEvents(req, res);
  });

  app.get('/api/admin/github/status', requireWorkspaceSession, async (_req, res) => {
    try {
      const status = await getGitHubSyncStatus();
      res.setHeader('Cache-Control', 'no-store');
      res.json(status);
    } catch (err) {
      console.error('Failed to check GitHub status:', err);
      res.status(500).json({ error: 'Unable to check GitHub repository status.' });
    }
  });

  app.get('/api/admin/github/ui-prefs', requireWorkspaceSession, async (_req, res) => {
    try {
      const prefs = await getSyncConsoleUiPrefs();
      res.setHeader('Cache-Control', 'no-store');
      res.json(prefs);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to load workspace UI preferences.',
      });
    }
  });

  app.patch('/api/admin/github/ui-prefs', requireWorkspaceSession, async (req, res) => {
    try {
      const updated = await updateSyncConsoleUiPrefs(req.body);
      res.setHeader('Cache-Control', 'no-store');
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to save workspace UI preferences.',
      });
    }
  });

  app.get(
    '/api/admin/github/prod-probe',
    requireWorkspaceSession,
    async (_req, res) => {
      try {
        const probe = await probeProductionSite();
        res.setHeader('Cache-Control', 'no-store');
        res.json(probe);
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error ? err.message : 'Unable to probe production website.',
        });
      }
    }
  );

  app.get('/api/admin/memory/status', requireWorkspaceSession, async (_req, res) => {
    try {
      const status = await getMemoryBridgeStatus();
      res.setHeader('Cache-Control', 'no-store');
      res.json(status);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to query memory status.',
      });
    }
  });

  app.post('/api/admin/memory/sync', requireWorkspaceSession, async (_req, res) => {
    try {
      const result = await triggerMemoryRefresh('manual-admin');
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to refresh memory indexes.',
      });
    }
  });

  app.get('/api/admin/memory/graph', requireWorkspaceSession, async (_req, res) => {
    try {
      const ghStatus = await getGitHubSyncStatus().catch(() => null);
      const ciGreen = Boolean(
        ghStatus?.checkRuns?.some(
          (r) =>
            r.status === 'completed' &&
            r.conclusion === 'success' &&
            r.name.toLowerCase().includes('ci')
        )
      );
      const payload = await getMemoryGraphPayload(ciGreen);
      res.setHeader('Cache-Control', 'no-store');
      res.status(payload.ok ? 200 : 503).json(payload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to query memory graph.',
      });
    }
  });

  app.get('/api/admin/memory/activity', requireWorkspaceSession, async (_req, res) => {
    try {
      const ghStatus = await getGitHubSyncStatus().catch(() => null);
      const ciGreen = Boolean(
        ghStatus?.checkRuns?.some(
          (r) =>
            r.status === 'completed' &&
            r.conclusion === 'success' &&
            r.name.toLowerCase().includes('ci')
        )
      );
      const payload = await getMemoryActivityPayload(ciGreen);
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load memory activity.',
      });
    }
  });

  app.get('/api/admin/memory/lessons', requireWorkspaceSession, async (_req, res) => {
    try {
      const result = await reconcileMemoryLessons(false);
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to synchronize lessons.',
      });
    }
  });

  app.post('/api/admin/memory/lessons', requireWorkspaceSession, async (req, res) => {
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    const category = typeof req.body?.category === 'string' ? req.body.category : 'general';
    const summary = typeof req.body?.summary === 'string' ? req.body.summary : '';
    const status = typeof req.body?.status === 'string' ? req.body.status : 'verified';
    try {
      const result = await addOrUpdateMemoryLesson({ id, category, summary, status });
      notifyWorkspaceChange('memory-lesson');
      void recordSessionEvent({
        actionType: 'lesson',
        title: `Recorded lesson ${id || 'entry'}`,
        summary: `[${category}] ${summary}`,
        filesChanged: ['docs/memory-lessons.json'],
        metadata: { category, status },
      }).catch(() => {});
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to persist lesson.',
      });
    }
  });

  app.get('/api/admin/memory/session-events', requireWorkspaceSession, async (req, res) => {
    const authorEmail =
      typeof req.query?.authorEmail === 'string' ? req.query.authorEmail : undefined;
    const actionType =
      typeof req.query?.actionType === 'string' ? req.query.actionType : undefined;
    const q = typeof req.query?.q === 'string' ? req.query.q : undefined;
    const limit = typeof req.query?.limit === 'string' ? Number(req.query.limit) : undefined;
    try {
      const [runtime, events] = await Promise.all([
        getSessionEventsRuntimeStatus(),
        listSessionEvents({ authorEmail, actionType, q, limit }),
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        runtime,
        defaultAuthorEmail: resolveDefaultAuthorEmail(),
        presets: SESSION_SQL_PRESETS,
        events,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load shared session events.',
      });
    }
  });

  app.post('/api/admin/memory/session-events', requireWorkspaceSession, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const filesChanged = Array.isArray(body.filesChanged)
      ? body.filesChanged.filter((f: unknown): f is string => typeof f === 'string')
      : typeof body.filesChanged === 'string'
        ? body.filesChanged
            .split(',')
            .map((s: string) => s.trim())
            .filter(Boolean)
        : [];
    try {
      const result = await recordSessionEvent({
        eventId: typeof body.eventId === 'string' ? body.eventId : undefined,
        authorEmail: typeof body.authorEmail === 'string' ? body.authorEmail : undefined,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        actionType: typeof body.actionType === 'string' ? body.actionType : undefined,
        title: typeof body.title === 'string' ? body.title : '',
        summary: typeof body.summary === 'string' ? body.summary : '',
        filesChanged,
        status:
          body.status === 'in_progress' || body.status === 'blocked' || body.status === 'failed'
            ? body.status
            : 'completed',
        metadata:
          body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
            ? (body.metadata as Record<string, unknown>)
            : undefined,
      });
      notifyWorkspaceChange('session-event');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to record session event.',
      });
    }
  });

  app.post('/api/admin/memory/session-events/query', requireWorkspaceSession, async (req, res) => {
    const sql = typeof req.body?.sql === 'string' ? req.body.sql : '';
    const maxRows = typeof req.body?.maxRows === 'number' ? req.body.maxRows : 200;
    try {
      const result = await executeReadOnlySessionSql(sql, maxRows);
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Read-only SQL query failed.',
      });
    }
  });

  app.get('/api/admin/memory/doc', requireWorkspaceSession, (req, res) => {
    const rawPath = typeof req.query?.path === 'string' ? req.query.path : '';
    try {
      const doc = readIndexedDocContent(rawPath);
      res.setHeader('Cache-Control', 'no-store');
      res.json(doc);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to open document.',
      });
    }
  });

  app.put('/api/admin/memory/doc', requireWorkspaceSession, async (req, res) => {
    const rawPath = typeof req.body?.path === 'string' ? req.body.path : '';
    const content = typeof req.body?.content === 'string' ? req.body.content : null;
    if (!rawPath || content === null) {
      res.status(400).json({ ok: false, error: 'Document path and content are required.' });
      return;
    }
    try {
      const result = await writeIndexedDocContent(rawPath, content);
      notifyWorkspaceChange('doc-edit');
      void recordSessionEvent({
        actionType: 'doc-edit',
        title: `Edited ${rawPath}`,
        summary: `Updated workspace document ${rawPath} (${Buffer.byteLength(content, 'utf8')} bytes).`,
        filesChanged: [rawPath],
      }).catch(() => {});
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to save document.',
      });
    }
  });

  app.get('/api/admin/memory/doc-asset', requireWorkspaceSession, (req, res) => {
    const rawPath = typeof req.query?.path === 'string' ? req.query.path : '';
    try {
      const asset = readIndexedDocAsset(rawPath);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', asset.contentType);
      res.send(asset.data);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to load document asset.',
      });
    }
  });

  app.post('/api/admin/memory/decision-eval', requireWorkspaceSession, async (req, res) => {
    try {
      const result = await evaluateDecisionModel({
        state: typeof req.body?.state === 'string' ? req.body.state : '',
        question: typeof req.body?.question === 'string' ? req.body.question : '',
        options: Array.isArray(req.body?.options) ? req.body.options : [],
        type: typeof req.body?.type === 'string' ? req.body.type : 'choice',
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to run local decision evaluation.',
      });
    }
  });

  app.post('/api/admin/memory/query', requireWorkspaceSession, async (req, res) => {
    const engine = req.body?.engine === 'code' ? 'code' : 'docs';
    const query = typeof req.body?.query === 'string' ? req.body.query : '';
    try {
      const result = await runReadOnlyMemoryQuery(engine, query);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, engine, query, result });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Memory search failed.',
      });
    }
  });

  app.get('/api/admin/github/diff', requireWorkspaceSession, async (_req, res) => {
    try {
      const diff = await computeWorkspaceDiff();
      res.setHeader('Cache-Control', 'no-store');
      res.json(diff);
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to compare workspace against GitHub repository.',
      });
    }
  });

  app.get(
    '/api/admin/github/file-diff',
    requireWorkspaceSession,
    async (req, res) => {
      const rawPath = typeof req.query?.path === 'string' ? req.query.path : '';
      if (!rawPath) {
        res.status(400).json({ error: 'Query parameter "path" is required.' });
        return;
      }
      try {
        const detail = await getWorkspaceFileDiff(rawPath);
        res.setHeader('Cache-Control', 'no-store');
        res.json(detail);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to load file diff.',
        });
      }
    }
  );

  app.post('/api/admin/github/gitignore', requireWorkspaceSession, (req, res) => {
    const action = req.body?.action;
    const value = typeof req.body?.value === 'string' ? req.body.value : '';

    try {
      res.setHeader('Cache-Control', 'no-store');
      if (action === 'add') {
        const result = addGitignorePattern(value);
        notifyWorkspaceChange('gitignore');
        void checkMemoryIfChanged('gitignore');
        res.json({ ok: true, ...result });
        return;
      }
      if (action === 'remove') {
        const result = removeGitignorePattern(value);
        notifyWorkspaceChange('gitignore');
        void checkMemoryIfChanged('gitignore');
        res.json({ ok: true, ...result });
        return;
      }
      if (action === 'unignore') {
        const result = unignoreFileInGitignore(value);
        notifyWorkspaceChange('gitignore');
        void checkMemoryIfChanged('gitignore');
        res.json({ ok: true, ...result });
        return;
      }
      res.status(400).json({ error: 'Invalid gitignore action.' });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to update .gitignore.',
      });
    }
  });

  app.post('/api/admin/github/pull', requireWorkspaceSession, async (req, res) => {
    const paths = Array.isArray(req.body?.paths)
      ? req.body.paths.filter((p: unknown): p is string => typeof p === 'string')
      : [];
    const overwritePaths = Array.isArray(req.body?.overwritePaths)
      ? req.body.overwritePaths.filter(
          (p: unknown): p is string => typeof p === 'string'
        )
      : undefined;
    const expectedHeadSha =
      typeof req.body?.expectedHeadSha === 'string'
        ? req.body.expectedHeadSha
        : undefined;

    try {
      const result = await pullFilesFromGitHub({
        paths,
        expectedHeadSha,
        overwritePaths,
      });
      notifyWorkspaceChange('pull');
      void triggerMemoryRefresh('github-pull');
      void recordSessionEvent({
        actionType: 'sync-pull',
        title: `Pulled ${paths.length} workspace file(s) from GitHub`,
        summary: `Synchronized ${paths.slice(0, 8).join(', ')}${paths.length > 8 ? ` (+${paths.length - 8} more)` : ''} from GitHub.`,
        filesChanged: paths,
      }).catch(() => {});
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      if (err instanceof GitHubSyncConflictError) {
        res.status(409).json({
          error: err.message,
          conflicts: err.conflicts,
          headSha: err.headSha,
        });
        return;
      }
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Unable to pull files from GitHub.',
      });
    }
  });

  app.post(
    '/api/admin/github/resolve-merge',
    requireWorkspaceSession,
    async (req, res) => {
      const filePath = typeof req.body?.path === 'string' ? req.body.path : '';
      const resolvedContent =
        typeof req.body?.resolvedContent === 'string'
          ? req.body.resolvedContent
          : undefined;
      const remoteSha =
        typeof req.body?.remoteSha === 'string' ? req.body.remoteSha : '';
      const rawAction = req.body?.action;
      const action =
        rawAction === 'delete_local' || rawAction === 'keep_local'
          ? rawAction
          : 'save';

      if (
        !filePath ||
        (action === 'save' && (resolvedContent === undefined || !remoteSha))
      ) {
        res.status(400).json({
          error:
            action === 'save'
              ? 'Fields "path", "resolvedContent", and "remoteSha" are required.'
              : 'Field "path" is required.',
        });
        return;
      }

      try {
        const result = await resolveWorkspaceMerge({
          path: filePath,
          resolvedContent,
          remoteSha,
          action,
        });
        notifyWorkspaceChange('resolve-merge');
        void triggerMemoryRefresh('resolve-merge');
        void recordSessionEvent({
          actionType: 'merge',
          title: `Resolved merge (${action}): ${filePath}`,
          summary: `Completed workspace merge conflict resolution for ${filePath} via action "${action}".`,
          filesChanged: [filePath],
          metadata: { action },
        }).catch(() => {});
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, ...result });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to resolve merge.',
        });
      }
    }
  );

  app.post('/api/admin/github/sync', requireWorkspaceSession, async (req, res) => {
    const mode = req.body?.mode === 'direct' ? 'direct' : 'pr';
    const paths = Array.isArray(req.body?.paths)
      ? req.body.paths.filter((p: unknown): p is string => typeof p === 'string')
      : [];
    const deletePaths = Array.isArray(req.body?.deletePaths)
      ? req.body.deletePaths.filter((p: unknown): p is string => typeof p === 'string')
      : [];
    const commitMessage =
      typeof req.body?.commitMessage === 'string' ? req.body.commitMessage : '';
    const branchName =
      typeof req.body?.branchName === 'string' ? req.body.branchName : undefined;
    const prTitle = typeof req.body?.prTitle === 'string' ? req.body.prTitle : undefined;
    const prBody = typeof req.body?.prBody === 'string' ? req.body.prBody : undefined;
    const expectedHeadSha =
      typeof req.body?.expectedHeadSha === 'string'
        ? req.body.expectedHeadSha
        : undefined;
    const rawKnownShas = req.body?.knownRemoteShas;
    const knownRemoteShas: Record<string, string> = {};
    if (rawKnownShas && typeof rawKnownShas === 'object' && !Array.isArray(rawKnownShas)) {
      for (const [k, v] of Object.entries(rawKnownShas as Record<string, unknown>)) {
        if (typeof v === 'string') {
          knownRemoteShas[k] = v;
        }
      }
    }

    try {
      const result = await syncWorkspaceToGitHub({
        mode,
        paths,
        deletePaths,
        commitMessage,
        branchName,
        prTitle,
        prBody,
        expectedHeadSha,
        knownRemoteShas,
      });
      notifyWorkspaceChange('sync');
      void recordSessionEvent({
        actionType: 'sync-push',
        title: commitMessage.split('\n')[0]?.trim().slice(0, 140) || `GitHub ${mode} sync`,
        summary:
          commitMessage.trim() ||
          `Synchronized ${paths.length} updated and ${deletePaths.length} deleted path(s) via ${mode}.`,
        filesChanged: [...paths, ...deletePaths],
        metadata: { mode },
      }).catch(() => {});
      res.json(result);
    } catch (err) {
      if (err instanceof GitHubSyncConflictError) {
        res.status(409).json({
          error: err.message,
          conflicts: err.conflicts,
          headSha: err.headSha,
        });
        return;
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'GitHub repository sync failed.',
      });
    }
  });

  app.post('/api/admin/github/merge', requireWorkspaceSession, async (req, res) => {
    const pullNumber = Number(req.body?.pullNumber);

    try {
      const result = await mergeGitHubPullRequest({
        pullNumber,
        mergeMethod: 'merge',
      });
      notifyWorkspaceChange('merge');
      void recordSessionEvent({
        actionType: 'merge',
        title: `Merged GitHub PR #${pullNumber}`,
        summary: `Merged pull request #${pullNumber} on GitHub repository.`,
        metadata: { pullNumber },
      }).catch(() => {});
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to merge pull request.',
      });
    }
  });

  app.use('/api', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ ok: false, error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  setInitialMemoryProgressProvider(() => ({ ...getMemoryProgress() }));
  onMemoryProgress((progress) => {
    broadcastMemoryEvent({ ...progress });
  });

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`ExoNovel Sync Console listening on http://0.0.0.0:${PORT}`);
    void startMemoryBridge();
  });

  const handleShutdown = () => {
    void shutdownDbosSessionRuntime().finally(() => {
      server.close(() => {
        process.exit(0);
      });
    });
  };
  process.once('SIGINT', handleShutdown);
  process.once('SIGTERM', handleShutdown);
}

startServer();
