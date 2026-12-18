import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function resolveSyncScript() {
  const candidates = [
    process.env.EXONOVEL_OPENCODE_SYNC_SCRIPT,
    process.env.APPLET_ROOT
      ? path.join(process.env.APPLET_ROOT, 'scripts', 'memory', 'opencode_sqlite_sync.py')
      : '',
    '/app/applet/scripts/memory/opencode_sqlite_sync.py',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

const FLUSH_EVENTS = new Set([
  'session.execution.succeeded',
  'session.execution.failed',
  'session.step.ended',
  'session.idle',
  'session.updated',
  'message.updated',
  'message.part.updated',
  'location.shutdown',
]);

export default {
  id: 'exonovel-opencode-sync',

  async setup(ctx) {
    const syncScript = resolveSyncScript();
    if (!syncScript) {
      return () => {};
    }

    const runSyncCommand = (mode) =>
      new Promise((resolve) => {
        execFile(
          'python3',
          [syncScript, mode, '--quiet'],
          {
            env: { ...process.env },
            timeout: 8000,
          },
          () => resolve()
        );
      });

    void runSyncCommand('ensure-and-flush');

    const controller = new AbortController();
    let flushTimer = null;
    let inFlight = false;
    let queued = false;

    const triggerCoalescedFlush = async () => {
      if (inFlight) {
        queued = true;
        return;
      }
      inFlight = true;
      try {
        do {
          queued = false;
          await runSyncCommand('flush');
        } while (queued && !controller.signal.aborted);
      } finally {
        inFlight = false;
      }
    };

    const scheduleFlush = (immediate = false) => {
      if (controller.signal.aborted) return;
      if (immediate) {
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        void triggerCoalescedFlush();
        return;
      }
      if (flushTimer) {
        clearTimeout(flushTimer);
      }
      flushTimer = setTimeout(() => {
        flushTimer = null;
        void triggerCoalescedFlush();
      }, 250);
    };

    if (ctx?.event && typeof ctx.event.subscribe === 'function') {
      void (async () => {
        try {
          const stream = await ctx.event.subscribe({ signal: controller.signal });
          if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') return;
          for await (const ev of stream) {
            if (controller.signal.aborted) break;
            const evType = typeof ev?.type === 'string' ? ev.type : '';
            if (!evType || FLUSH_EVENTS.has(evType)) {
              const immediate =
                evType === 'session.step.ended' ||
                evType === 'session.idle' ||
                evType === 'session.execution.succeeded' ||
                evType === 'session.execution.failed' ||
                evType === 'location.shutdown';
              scheduleFlush(immediate);
            }
          }
        } catch {
          // Graceful shutdown on abort or host stream close
        }
      })();
    }

    return () => {
      controller.abort();
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      try {
        execFileSync('python3', [syncScript, 'flush', '--quiet'], {
          env: { ...process.env },
          stdio: 'ignore',
          timeout: 6000,
        });
      } catch {
        // Non-fatal teardown flush failure
      }
    };
  },
};
