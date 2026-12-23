/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  Database,
  ExternalLink,
  GitBranch,
  KeyRound,
  Maximize2,
  Minimize2,
  Moon,
  RefreshCw,
  Save,
  Server,
  ShieldAlert,
  Sun,
} from 'lucide-react';
import {
  GitHubSyncPanel,
  type SyncConsoleReportControls,
  type SyncConsoleReportData,
} from './components/GitHubSyncPanel';
import {
  DEFAULT_TIME_WINDOWS,
  MemoryToolingPanel,
  sanitizeTimeWindowsMap,
  type IndexedDocPrefs,
} from './components/MemoryToolingPanel';
import { ProviderPoolPanel } from './components/ProviderPoolPanel';
import { readJsonSafe, tryReadJsonSafe } from './lib/safeJson';

type SyncConsoleTopTab = 'sync' | 'memory' | 'pool';

interface WorkspaceAuthStatus {
  claimed: boolean;
  source: string;
  unlocked: boolean;
  needsOnboarding?: boolean;
  authorEmail?: string;
  hubUrl?: string;
  exofactoryAuthorized?: boolean;
  exofactoryAuthCode?: string | null;
  exofactoryAuthorizedAt?: string | null;
  token?: string;
  aiStudioRestricted?: boolean;
  repo?: string;
  baseBranch?: string;
  siteUrl?: string;
}

interface DeviceFlowChallenge {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  intervalSeconds: number;
}

export default function App() {
  const [authStatus, setAuthStatus] = useState<WorkspaceAuthStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [diffRefreshing, setDiffRefreshing] = useState(false);
  const [exportingReport, setExportingReport] = useState(false);
  const [onboardAuthorEmail, setOnboardAuthorEmail] = useState('');
  const [onboardHubToken, setOnboardHubToken] = useState('');
  const [showHubTokenFallback, setShowHubTokenFallback] = useState(false);
  const [onboardBusy, setOnboardBusy] = useState(false);
  const [onboardError, setOnboardError] = useState<string | null>(null);
  const [onboardErrorDetail, setOnboardErrorDetail] = useState<string | null>(null);
  const [showOnboardErrorDetail, setShowOnboardErrorDetail] = useState(false);
  const [deviceChallenge, setDeviceChallenge] = useState<DeviceFlowChallenge | null>(null);
  const memoryTokenRef = useRef<string | null>(null);
  const reportControlsRef = useRef<SyncConsoleReportControls | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<SyncConsoleTopTab>('sync');
  const [uiPrefsLoaded, setUiPrefsLoaded] = useState<boolean>(false);
  const [indexedDocPrefs, setIndexedDocPrefs] = useState<IndexedDocPrefs>({
    memSubTab: 'activity',
    memTimeWindows: { ...DEFAULT_TIME_WINDOWS },
    memExpandedServers: {},
    memExpandedSessionEvents: {},
    indexedDocPath: null,
    indexedDocSearch: '',
    indexedDocKind: 'all',
    indexedDocPaneOpen: true,
    indexedDocListCollapsed: false,
    indexedDocMode: 'rendered',
    indexedDocSplitPct: 50,
    memSelectedCrate: '',
    memQueryOpen: false,
    memQueryEngine: 'code',
    memQueryInput: '.*Sync.*',
    memQueryResultText: null,
    collapsedPanels: {},
    openHelpPanels: {},
    poolServiceFilter: 'all',
    poolStatsRefreshMinutes: 60,
  });
  const syncTabRef = useRef<HTMLButtonElement | null>(null);
  const memoryTabRef = useRef<HTMLButtonElement | null>(null);
  const poolTabRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode]);

  useEffect(() => {
    let active = true;
    fetch('/api/workspace/ui-prefs', {
      credentials: 'include',
      cache: 'no-store',
    })
      .then((res) =>
        res.ok
          ? tryReadJsonSafe<{
              theme?: string;
              activeTab?: string;
              memSubTab?: IndexedDocPrefs['memSubTab'];
              memTimeWindows?: IndexedDocPrefs['memTimeWindows'];
              memExpandedServers?: Record<string, boolean>;
              memExpandedSessionEvents?: Record<string, boolean>;
              indexedDocPath?: string | null;
              indexedDocSearch?: string;
              indexedDocKind?: string;
              indexedDocPaneOpen?: boolean;
              indexedDocListCollapsed?: boolean;
              indexedDocMode?: IndexedDocPrefs['indexedDocMode'];
              indexedDocSplitPct?: number;
              memSelectedCrate?: string;
              memQueryOpen?: boolean;
              memQueryEngine?: 'code' | 'docs';
              memQueryInput?: string;
              memQueryResultText?: string | null;
              collapsedPanels?: Record<string, boolean>;
              openHelpPanels?: Record<string, boolean>;
              poolServiceFilter?: string;
              poolStatsRefreshMinutes?: number;
            }>(res)
          : null
      )
      .then((data) => {
          if (!active) return;
          if (data) {
            if (data.theme === 'dark' || data.theme === 'light') {
              setDarkMode(data.theme === 'dark');
            }
            if (data.activeTab === 'memory' || data.activeTab === 'sync' || data.activeTab === 'pool') {
              setActiveTab(data.activeTab);
            }
            const validSubTab =
              data.memSubTab === 'architecture' ||
              data.memSubTab === 'docs' ||
              data.memSubTab === 'lessons' ||
              data.memSubTab === 'sessions'
                ? data.memSubTab
                : 'activity';
            const validDocMode =
              data.indexedDocMode === 'raw' || data.indexedDocMode === 'edit'
                ? data.indexedDocMode
                : 'rendered';
            setIndexedDocPrefs({
              memSubTab: validSubTab,
              memTimeWindows: sanitizeTimeWindowsMap(data.memTimeWindows),
              memExpandedServers:
                data.memExpandedServers &&
                typeof data.memExpandedServers === 'object' &&
                !Array.isArray(data.memExpandedServers)
                  ? data.memExpandedServers
                  : {},
              memExpandedSessionEvents:
                data.memExpandedSessionEvents &&
                typeof data.memExpandedSessionEvents === 'object' &&
                !Array.isArray(data.memExpandedSessionEvents)
                  ? data.memExpandedSessionEvents
                  : {},
              indexedDocPath:
                typeof data.indexedDocPath === 'string' && data.indexedDocPath.trim()
                  ? data.indexedDocPath.trim()
                  : null,
              indexedDocSearch:
                typeof data.indexedDocSearch === 'string' ? data.indexedDocSearch : '',
              indexedDocKind:
                typeof data.indexedDocKind === 'string' && data.indexedDocKind.trim()
                  ? data.indexedDocKind.trim()
                  : 'all',
              indexedDocPaneOpen:
                typeof data.indexedDocPaneOpen === 'boolean'
                  ? data.indexedDocPaneOpen
                  : true,
              indexedDocListCollapsed:
                typeof data.indexedDocListCollapsed === 'boolean'
                  ? data.indexedDocListCollapsed
                  : false,
              indexedDocMode: validDocMode,
              indexedDocSplitPct:
                typeof data.indexedDocSplitPct === 'number' &&
                Number.isFinite(data.indexedDocSplitPct)
                  ? Math.max(25, Math.min(75, Math.round(data.indexedDocSplitPct)))
                  : 50,
              memSelectedCrate:
                typeof data.memSelectedCrate === 'string' ? data.memSelectedCrate : '',
              memQueryOpen:
                typeof data.memQueryOpen === 'boolean' ? data.memQueryOpen : false,
              memQueryEngine: data.memQueryEngine === 'docs' ? 'docs' : 'code',
              memQueryInput:
                typeof data.memQueryInput === 'string' ? data.memQueryInput : '.*Sync.*',
              memQueryResultText:
                typeof data.memQueryResultText === 'string'
                  ? data.memQueryResultText
                  : null,
              collapsedPanels:
                data.collapsedPanels &&
                typeof data.collapsedPanels === 'object' &&
                !Array.isArray(data.collapsedPanels)
                  ? data.collapsedPanels
                  : {},
              openHelpPanels:
                data.openHelpPanels &&
                typeof data.openHelpPanels === 'object' &&
                !Array.isArray(data.openHelpPanels)
                  ? data.openHelpPanels
                  : {},
              poolServiceFilter:
                typeof data.poolServiceFilter === 'string' &&
                ['all', 'database', 'inference', 'email', 'oauth', 'repo', 'hub'].includes(
                  data.poolServiceFilter
                )
                  ? data.poolServiceFilter
                  : 'all',
              poolStatsRefreshMinutes:
                typeof data.poolStatsRefreshMinutes === 'number' &&
                [0, 15, 30, 60, 360].includes(data.poolStatsRefreshMinutes)
                  ? data.poolStatsRefreshMinutes
                  : 60,
            });
          }
          setUiPrefsLoaded(true);
        }
      )
      .catch(() => {
        if (active) setUiPrefsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const patchIndexedDocPrefs = useCallback((patch: Partial<IndexedDocPrefs>) => {
    const mergeBoolMap = (
      base: Record<string, boolean> | undefined,
      delta: Record<string, boolean> | undefined
    ): Record<string, boolean> | undefined => {
      if (!delta) return base;
      const next: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(base || {})) {
        if (v) next[k] = true;
      }
      for (const [k, v] of Object.entries(delta)) {
        if (v) next[k] = true;
        else delete next[k];
      }
      return next;
    };
    setIndexedDocPrefs((prev) => ({
      ...prev,
      ...patch,
      memTimeWindows:
        patch.memTimeWindows && prev.memTimeWindows
          ? { ...prev.memTimeWindows, ...patch.memTimeWindows }
          : (patch.memTimeWindows ?? prev.memTimeWindows),
      collapsedPanels: mergeBoolMap(prev.collapsedPanels, patch.collapsedPanels),
      openHelpPanels: mergeBoolMap(prev.openHelpPanels, patch.openHelpPanels),
    }));
    void fetch('/api/workspace/ui-prefs', {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'workspace-sync',
      },
      body: JSON.stringify(patch),
    }).catch(() => {});
  }, []);

  const selectTopTab = useCallback((nextTab: SyncConsoleTopTab) => {
    setActiveTab(nextTab);
    void fetch('/api/workspace/ui-prefs', {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'workspace-sync',
      },
      body: JSON.stringify({ activeTab: nextTab }),
    }).catch(() => {});
  }, []);

  const handleTopTabKeyDown = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>, current: SyncConsoleTopTab) => {
      const order: SyncConsoleTopTab[] = ['sync', 'memory', 'pool'];
      const idx = order.indexOf(current);
      let target: SyncConsoleTopTab | null = null;
      if (e.key === 'ArrowRight') {
        target = order[(idx + 1) % order.length];
      } else if (e.key === 'ArrowLeft') {
        target = order[(idx - 1 + order.length) % order.length];
      } else if (e.key === 'Home') {
        target = order[0];
      } else if (e.key === 'End') {
        target = order[order.length - 1];
      }
      if (!target) return;
      e.preventDefault();
      selectTopTab(target);
      if (target === 'sync') {
        syncTabRef.current?.focus();
      } else if (target === 'memory') {
        memoryTabRef.current?.focus();
      } else {
        poolTabRef.current?.focus();
      }
    },
    [selectTopTab]
  );

  const toggleTheme = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      const themeVal = next ? 'dark' : 'light';
      void fetch('/api/workspace/ui-prefs', {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'workspace-sync',
        },
        body: JSON.stringify({ theme: themeVal }),
      })
        .then(async (res) => {
          if (!res.ok) {
            const payload = await tryReadJsonSafe<{ error?: string }>(res);
            setError(payload?.error || `Failed to save theme preference (HTTP ${res.status}).`);
          } else {
            setError(null);
          }
        })
        .catch(() => {
          setError('Unable to persist theme preference to server database.');
        });
      return next;
    });
  }, []);

  useEffect(() => {
    const readFs = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      return Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
    };
    const syncFs = () => setIsFullscreen(readFs());
    syncFs();
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
    };
  }, []);

  const toggleFullscreen = useCallback(() => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitFullscreenEnabled?: boolean;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const active = Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
    if (active) {
      if (typeof document.exitFullscreen === 'function') {
        void document.exitFullscreen().catch(() => {});
      } else if (typeof doc.webkitExitFullscreen === 'function') {
        void Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
      }
      return;
    }
    const enabled = Boolean(document.fullscreenEnabled ?? doc.webkitFullscreenEnabled ?? true);
    if (!enabled) {
      setError('Fullscreen is blocked inside this embedded frame; open the direct preview URL to use fullscreen.');
      return;
    }
    const root = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    if (typeof root.requestFullscreen === 'function') {
      void root.requestFullscreen().then(
        () => setError(null),
        () =>
          setError(
            'Fullscreen is blocked by this browser or embedded frame; open the direct preview URL to use fullscreen.'
          )
      );
    } else if (typeof root.webkitRequestFullscreen === 'function') {
      void Promise.resolve(root.webkitRequestFullscreen()).then(
        () => setError(null),
        () =>
          setError(
            'Fullscreen is blocked by this browser or embedded frame; open the direct preview URL to use fullscreen.'
          )
      );
    } else {
      setError('Fullscreen mode is not supported by this browser.');
    }
  }, []);

  const loadAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/workspace-auth/status', {
        credentials: 'include',
        cache: 'no-store',
        headers: memoryTokenRef.current
          ? { Authorization: `Bearer ${memoryTokenRef.current}` }
          : undefined,
      });
      if (res.status === 403) {
        const body = (await tryReadJsonSafe<{ error?: string }>(res)) || {};
        setAuthStatus({
          claimed: true,
          source: 'env',
          unlocked: false,
          aiStudioRestricted: true,
        });
        setError(
          body.error || 'Sync Console is restricted to AI Studio preview workspaces.'
        );
        return;
      }
      if (!res.ok) {
        throw new Error('Unable to verify workspace session.');
      }
      const data = await readJsonSafe<WorkspaceAuthStatus>(res, 'Workspace status');
      if (typeof data.token === 'string' && data.token) {
        memoryTokenRef.current = data.token;
      }
      if (data.authorEmail && !onboardAuthorEmail) {
        setOnboardAuthorEmail(data.authorEmail);
      }
      setAuthStatus(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach workspace server.');
      setAuthStatus({ claimed: true, source: 'aistudio-workspace', unlocked: true });
    }
  }, [onboardAuthorEmail]);

  useEffect(() => {
    loadAuthStatus();
  }, [loadAuthStatus]);

  const getToken = useCallback(async () => memoryTokenRef.current, []);

  const handleUnauthorized = useCallback(() => {
    void loadAuthStatus();
  }, [loadAuthStatus]);

  const formatOnboardError = (rawMessage: string): { summary: string; detail: string | null } => {
    const trimmed = rawMessage.trim();
    if (/exceeded the quota|quota.*exceeded|limit reached|over quota/i.test(trimmed)) {
      return {
        summary:
          'ExoFactory cannot start authorization right now because its active database has reached its usage limit.',
        detail: trimmed,
      };
    }
    if (/error returned from database|pg_|relation .* does not exist|connection refused/i.test(trimmed)) {
      return {
        summary: 'ExoFactory could not reach its database while preparing authorization.',
        detail: trimmed,
      };
    }
    return { summary: trimmed, detail: null };
  };

  const handleStartDeviceAuth = async () => {
    setOnboardBusy(true);
    setOnboardError(null);
    setOnboardErrorDetail(null);
    setShowOnboardErrorDetail(false);
    try {
      const res = await fetch('/api/admin/workspace/device-start', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'workspace-sync',
          ...(memoryTokenRef.current
            ? { Authorization: `Bearer ${memoryTokenRef.current}` }
            : {}),
        },
        body: JSON.stringify({ authorEmail: onboardAuthorEmail.trim() }),
      });
      const data = (await tryReadJsonSafe<{
        ok?: boolean;
        error?: string;
        deviceCode?: string;
        userCode?: string;
        verificationUrl?: string;
        interval?: number;
      }>(res)) || {};
      if (!res.ok || !data.deviceCode || !data.userCode || !data.verificationUrl) {
        throw new Error(data.error || 'Unable to start ExoFactory device authorization.');
      }
      setDeviceChallenge({
        deviceCode: data.deviceCode,
        userCode: data.userCode,
        verificationUrl: data.verificationUrl,
        intervalSeconds: typeof data.interval === 'number' && data.interval >= 2 ? data.interval : 3,
      });
    } catch (err) {
      const parsed = formatOnboardError(
        err instanceof Error ? err.message : 'Unable to start workspace authorization.'
      );
      setOnboardError(parsed.summary);
      setOnboardErrorDetail(parsed.detail);
    } finally {
      setOnboardBusy(false);
    }
  };

  useEffect(() => {
    if (!deviceChallenge) return;
    let cancelled = false;
    const pollMs = Math.max(2000, deviceChallenge.intervalSeconds * 1000);
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const res = await fetch('/api/admin/workspace/device-poll', {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'workspace-sync',
              ...(memoryTokenRef.current
                ? { Authorization: `Bearer ${memoryTokenRef.current}` }
                : {}),
            },
            body: JSON.stringify({
              deviceCode: deviceChallenge.deviceCode,
              userCode: deviceChallenge.userCode,
              authorEmail: onboardAuthorEmail.trim(),
            }),
          });
          const data = (await tryReadJsonSafe<{
            ok?: boolean;
            status?: string;
            error?: string;
          }>(res)) || {};
          if (cancelled) return;
          if (res.ok && data.ok) {
            setDeviceChallenge(null);
            setOnboardError(null);
            await loadAuthStatus();
            setRefreshTrigger((prev) => prev + 1);
            return;
          }
          if (data.status === 'expired' || (!res.ok && data.status !== 'pending')) {
            setDeviceChallenge(null);
            setOnboardError(data.error || 'Device authorization code expired. Request a new code.');
          }
        } catch {
          // Keep polling on transient network drops
        }
      })();
    }, pollMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [deviceChallenge, loadAuthStatus, onboardAuthorEmail]);

  const handleHubTokenOnboard = async (e: FormEvent) => {
    e.preventDefault();
    if (!onboardHubToken.trim()) return;
    setOnboardBusy(true);
    setOnboardError(null);
    try {
      const res = await fetch('/api/admin/workspace/onboard', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'workspace-sync',
          ...(memoryTokenRef.current
            ? { Authorization: `Bearer ${memoryTokenRef.current}` }
            : {}),
        },
        body: JSON.stringify({
          hubToken: onboardHubToken.trim(),
          authorEmail: onboardAuthorEmail.trim(),
        }),
      });
      const data = (await tryReadJsonSafe<{ ok?: boolean; error?: string }>(res)) || {};
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'ExoFactory onboarding failed.');
      }
      setOnboardHubToken('');
      setShowHubTokenFallback(false);
      await loadAuthStatus();
      setRefreshTrigger((prev) => prev + 1);
    } catch (err) {
      setOnboardError(err instanceof Error ? err.message : 'Unable to apply ExoFactory credentials.');
    } finally {
      setOnboardBusy(false);
    }
  };

  const handleRegisterReport = useCallback(
    (controls: SyncConsoleReportControls | null) => {
      reportControlsRef.current = controls;
    },
    []
  );

  const handleExportReport = useCallback(async () => {
    const controls = reportControlsRef.current;
    if (!controls) return;

    setExportingReport(true);
    try {
      const data: SyncConsoleReportData = controls.getReportData();
      const stamp = data.capturedAt.replace(/[:.]/g, '-');
      const reportRepo = data.githubStatus?.repo || authStatus?.repo || 'workspace';
      const reportPrefix =
        reportRepo
          .split('/')
          .pop()
          ?.toLowerCase()
          .replace(/[^a-z0-9_-]/g, '-') || 'workspace';
      const filename = `${reportPrefix}-sync-report-${stamp}.md`;
      const selectedSet = new Set(data.selectedPaths);
      const selectedUntrackSet = new Set(data.selectedUntrackPaths);
      const liveSiteUrl =
        data.prodProbe?.siteUrl || data.githubStatus?.siteUrl || authStatus?.siteUrl || '';

      const lines: string[] = [
        '# Sync Console Report',
        '',
        `- Captured At: ${data.capturedAt}`,
        `- Theme Mode: ${darkMode ? 'Dark' : 'Light'}`,
        `- Live Updates: ${data.liveConnected ? 'Connected' : 'Connecting / Disconnected'}`,
        `- Diff Refreshing: ${data.githubLoading ? 'Yes' : 'No'}`,
        `- Diff Head SHA: ${data.diffHeadSha || 'n/a'}`,
        '',
      ];

      if (data.error) {
        lines.push(`## Active Error Banner`, '', data.error, '');
      }
      if (data.notice) {
        lines.push(
          `## Active Notice Banner`,
          '',
          `${data.notice.message}${data.notice.url ? ` (${data.notice.url})` : ''}`,
          ''
        );
      }

      if (data.githubStatus) {
        const gs = data.githubStatus;
        lines.push(
          '## Repository & Branch Status',
          '',
          `- Repository: ${gs.repo}`,
          `- Target Branch: ${gs.baseBranch} (${gs.headSha || '—'})`,
          `- Head Commit Message: ${gs.headMessage || '—'}`,
          `- Authenticated Account: @${gs.tokenUser || 'unknown'} (${gs.permissions?.push ? 'write' : 'read-only'}${gs.scopes && gs.scopes.length > 0 ? ` · scopes: ${gs.scopes.join(', ')}` : ''})`,
          `- Branch Protection: ${gs.protectedBranch === null ? 'unknown' : gs.protectedBranch ? 'Protected' : 'Direct push allowed'}`,
          `- Status Panel Expanded: ${data.statusPanelExpanded ? 'Yes' : 'No'}`,
          ''
        );

        lines.push(
          liveSiteUrl
            ? `### Live Website Probe (\`${liveSiteUrl}\`)`
            : '### Live Website Probe',
          ''
        );
        if (!data.prodProbe) {
          lines.push('- Probe status: pending / unavailable', '');
        } else {
          lines.push(
            `- Checked At: ${data.prodProbe.checkedAt}`,
            `- Overall Health: ${data.prodProbe.allHealthy ? 'All healthy' : 'Issues detected'}`,
            ...data.prodProbe.results.map(
              (r) => `- ${r.path}: HTTP ${r.status} (${r.ok ? 'OK' : 'FAIL'}) · ${r.note} · ${r.latencyMs}ms`
            ),
            ''
          );
        }

        lines.push(`### Latest GitHub Actions on \`${gs.baseBranch}\` (${gs.checkRuns.length})`, '');
        if (gs.checkRuns.length === 0) {
          lines.push('- None recorded on current head commit.', '');
        } else {
          for (const run of gs.checkRuns) {
            lines.push(
              `- **${run.name}**: ${run.status}${run.conclusion ? ` · ${run.conclusion}` : ''} (${run.htmlUrl})`
            );
            if (run.outputSummary) {
              lines.push(`  - Summary: ${run.outputSummary.replace(/\n+/g, ' | ')}`);
            }
            if (run.outputText) {
              lines.push('  - Output Log:');
              lines.push('```text');
              lines.push(run.outputText.trim());
              lines.push('```');
            }
          }
          lines.push('');
        }

        lines.push(`### Open Pull Requests (${gs.openPulls.length})`, '');
        if (gs.openPulls.length === 0) {
          lines.push('- None open.', '');
        } else {
          for (const pr of gs.openPulls) {
            lines.push(
              `- #${pr.number} ${pr.title} (${pr.headRef} -> ${pr.baseRef} by @${pr.userLogin}) — ${pr.htmlUrl}`
            );
          }
          lines.push('');
        }
      }

      lines.push(
        '## Diff Overview & Active Filters',
        '',
        `- Category Counts: All (${data.countsByCategory.all}), App & CI (${data.countsByCategory.app}), Sync Console (${data.countsByCategory.console}), Superseded (${data.countsByCategory.superseded}), Ignored (${data.countsByCategory.ignored})`,
        `- Active Category Tab: ${data.categoryFilter}`,
        `- Selection Scope: ${data.selectionScope}`,
        `- Filter To Selected Checked: ${data.filterBySelectedScope ? 'Yes' : 'No'}`,
        `- Include Remote Deletions: ${data.includeRemoteDeletions ? 'Yes' : 'No'}`,
        `- File Search Query: ${data.fileFilterInput ? `\`${data.fileFilterInput}\`` : '(none)'}`,
        `- Visible Rows Shown: ${data.visibleFiles.length} of ${data.allDiffFiles.length}`,
        `- Selected Diff Paths: ${data.selectedPaths.length}`,
        ''
      );

      lines.push(`### Workspace Diff Files (${data.allDiffFiles.length})`, '');
      if (data.allDiffFiles.length === 0) {
        lines.push('- Clean workspace (matches GitHub `main`).', '');
      } else {
        for (const f of data.allDiffFiles) {
          const checkMark = selectedSet.has(f.path) ? '[x]' : '[ ]';
          lines.push(
            `- ${checkMark} \`${f.path}\` — **${f.displayLabel}** · category=${f.category} · rawStatus=${f.status} · size=${f.sizeBytes}B · base=${f.hasBase ? 'yes' : 'no'} · localEdited=${f.localUpdatedSinceBase ? 'yes' : 'no'} · remoteEdited=${f.remoteUpdatedSinceBase ? 'yes' : 'no'} · canPush=${f.canPush} · canPull=${f.canPull} · canDeleteRemote=${f.canDeleteRemote}`
          );
        }
        lines.push('');
      }

      if (data.previewPath) {
        lines.push(`### Currently Open Line Diff Preview: \`${data.previewPath}\``, '');
        if (data.previewData) {
          const pd = data.previewData;
          const localInfo = pd.existsLocal ? `${pd.localSize}B` : 'absent';
          const remoteInfo = pd.existsRemote ? `${pd.remoteSize}B` : 'absent';
          lines.push(
            `- Local: ${localInfo} · Remote: ${remoteInfo} · Binary: ${pd.isBinary ? 'Yes' : 'No'} · Hunks: ${pd.diffHunks.length}${pd.diffTruncated ? ' (truncated)' : ''}`,
            ''
          );
        } else {
          lines.push('- Preview loading or unavailable.', '');
        }
      }

      if (data.mergeQueue.length > 0) {
        lines.push(`### Active Merge Review Queue (${data.mergeQueue.length})`, '');
        for (const item of data.mergeQueue) {
          lines.push(
            `- \`${item.path}\` (${item.direction} · ${item.reason} · remoteSha=${item.remoteSha.slice(0, 8)} · binary=${item.isBinary})`
          );
        }
        lines.push('');
      }

      lines.push(`### .gitignore Rules (${data.gitignoreRules.length}) & Ignored Files (${data.ignoredFiles.length})`, '');
      if (data.ignoredFiles.length === 0) {
        lines.push('- No matched ignored workspace files outside protected caches.', '');
      } else {
        for (const ig of data.ignoredFiles) {
          const untrackMark = selectedUntrackSet.has(ig.path) ? '[x]' : '[ ]';
          lines.push(
            `- ${untrackMark} \`${ig.path}\` (rule: \`${ig.matchedRule}\` · ${ig.existsRemote ? 'tracked on main' : 'local only'} · ${ig.sizeBytes}B)`
          );
        }
        lines.push('');
      }

      lines.push(
        '## Pending Push / Pull Request Form State',
        '',
        `- Selected Untrack Paths: ${data.selectedUntrackPaths.length > 0 ? data.selectedUntrackPaths.join(', ') : '(none)'}`,
        `- Blocked Push Summary: ${data.draft.blockedPushSummary || 'Ready'}`,
        `- Branch Name: \`${data.draft.branchName}\``,
        `- PR Title: ${data.draft.prTitle || '(unset)'}`,
        `- Commit Message:`,
        '```text',
        data.draft.commitMessage || '(empty)',
        '```',
        `- PR Description:`,
        '```text',
        data.draft.prBody || '(empty)',
        '```',
        '',
        '## Full State JSON Snapshot',
        '',
        '```json',
        JSON.stringify(
          {
            theme: darkMode ? 'dark' : 'light',
            unlocked: Boolean(authStatus?.unlocked),
            ...data,
          },
          null,
          2
        ),
        '```',
        ''
      );

      const content = lines.join('\n');

      if (window.self === window.top && 'showSaveFilePicker' in window) {
        try {
          const pickerWindow = window as unknown as {
            showSaveFilePicker: (options: {
              suggestedName: string;
              types: Array<{ description: string; accept: Record<string, string[]> }>;
            }) => Promise<{
              createWritable: () => Promise<{
                write: (data: string) => Promise<void>;
                close: () => Promise<void>;
              }>;
            }>;
          };
          const handle = await pickerWindow.showSaveFilePicker({
            suggestedName: filename,
            types: [
              {
                description: 'Sync Console Report (Markdown)',
                accept: { 'text/markdown': ['.md'] },
              },
            ],
          });
          const writable = await handle.createWritable();
          await writable.write(content);
          await writable.close();
          controls.notifySaved(filename);
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
        }
      }

      const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      controls.notifySaved(filename);
    } finally {
      setExportingReport(false);
    }
  }, [authStatus?.repo, authStatus?.siteUrl, authStatus?.unlocked, darkMode]);

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]">
      <header className="sticky top-0 z-30 h-14 px-3 sm:px-6 border-b border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4]/95 dark:bg-[#111317]/95 backdrop-blur-sm flex items-center justify-between gap-4 sm:gap-8">
        <h1 className="font-display text-base sm:text-lg font-semibold tracking-tight text-[#1C1917] dark:text-[#ECEEF2] whitespace-nowrap truncate">
          Sync Console
          {authStatus?.repo && (
            <span className="ml-2 font-mono text-xs sm:text-sm font-medium text-[#57534E] dark:text-[#9CA3AF]">
              {authStatus.repo}
            </span>
          )}
        </h1>

        <div className="flex items-center gap-2 shrink-0">
          {authStatus?.unlocked && (
            <button
              type="button"
              onClick={() => setRefreshTrigger((prev) => prev + 1)}
              disabled={diffRefreshing}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#171A21] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] transition-colors whitespace-nowrap shrink-0 min-h-[40px] disabled:opacity-50"
              aria-label="Refresh GitHub diff"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${diffRefreshing ? 'animate-spin' : ''}`}
              />
              <span>
                {diffRefreshing ? (
                  'Checking...'
                ) : (
                  <>
                    Refresh<span className="hidden sm:inline"> Diff</span>
                  </>
                )}
              </span>
            </button>
          )}

          {authStatus?.unlocked && (
            <button
              type="button"
              onClick={handleExportReport}
              disabled={exportingReport}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#171A21] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] transition-colors whitespace-nowrap shrink-0 min-h-[40px] disabled:opacity-50"
              aria-label="Save Sync Console report to disk"
              title="Save entire visible Sync Console state to a shareable Markdown + JSON report file"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{exportingReport ? 'Saving...' : 'Report'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#171A21] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
            aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {darkMode ? (
              <Sun className="w-3.5 h-3.5" />
            ) : (
              <Moon className="w-3.5 h-3.5" />
            )}
            <span>{darkMode ? 'Light' : 'Dark'}</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit fullscreen (Esc)' : 'Enter fullscreen'}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 min-h-[40px] ${
              isFullscreen
                ? 'border-[#1D4ED8] dark:border-[#60A5FA] bg-[#DBEAFE]/70 dark:bg-[#1E3A8A]/40 text-[#1E3A8A] dark:text-[#93C5FD]'
                : 'border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#171A21] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D]'
            }`}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">{isFullscreen ? 'Exit' : 'Fullscreen'}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 w-full px-3 sm:px-6 pt-[11px] pb-4 sm:pt-3.5 sm:pb-5">
        {!authStatus ? (
          <div className="py-16 text-sm text-[#57534E] dark:text-[#9CA3AF]">
            Loading workspace session...
          </div>
        ) : authStatus.aiStudioRestricted ? (
          <div className="max-w-md mx-auto mt-10 rounded-lg border border-red-300 dark:border-red-900/60 bg-[#FFFFFF] dark:bg-[#171A21] p-3 sm:p-4">
            <div className="flex items-center gap-2 text-red-700 dark:text-red-400">
              <ShieldAlert className="w-5 h-5 shrink-0" />
              <h1 className="font-display text-xl font-semibold tracking-tight">
                AI Studio Access Only
              </h1>
            </div>
            <p className="mt-2 text-sm text-[#57534E] dark:text-[#9CA3AF]">
              {error ||
                'Sync Console is locked to AI Studio preview workspaces and cannot be accessed from external hosts.'}
            </p>
          </div>
        ) : (
          <div>
            {authStatus.needsOnboarding && (
              <section
                aria-label="Workspace Onboarding"
                className="mb-4 rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] p-3.5 sm:p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-display text-sm sm:text-base font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                      Connect Sibling Workspace via ExoFactory
                    </h2>
                    <p className="mt-0.5 text-xs text-[#57534E] dark:text-[#9CA3AF]">
                      Fetch encrypted pool keys, database routes, and shared GitHub credentials from{' '}
                      <span className="font-mono">{authStatus.hubUrl || 'ExoFactory'}</span> without manual secrets.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleStartDeviceAuth}
                      disabled={onboardBusy}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{onboardBusy ? 'Starting...' : 'Authorize via ExoFactory'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowHubTokenFallback((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] transition-colors whitespace-nowrap shrink-0"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Service Token</span>
                    </button>
                  </div>
                </div>

                {deviceChallenge && (
                  <div className="mt-3 p-3 rounded-md border border-[#1D4ED8]/30 bg-[#DBEAFE]/30 dark:bg-[#1E3A8A]/20 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <span className="text-[#57534E] dark:text-[#9CA3AF]">Verification code: </span>
                      <span className="font-mono font-semibold text-sm text-[#1C1917] dark:text-[#ECEEF2] tracking-wider">
                        {deviceChallenge.userCode}
                      </span>
                      <span className="ml-2 text-[#57534E] dark:text-[#9CA3AF]">
                        Waiting for administrator approval...
                      </span>
                    </div>
                    <a
                      href={deviceChallenge.verificationUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Approve on ExoFactory</span>
                    </a>
                  </div>
                )}

                {showHubTokenFallback && (
                  <form onSubmit={handleHubTokenOnboard} className="mt-3 flex flex-wrap items-center gap-2">
                    <input
                      type="password"
                      value={onboardHubToken}
                      onChange={(e) => setOnboardHubToken(e.target.value)}
                      placeholder="Paste EXOFACTORY_SERVICE_TOKEN"
                      aria-label="EXOFACTORY_SERVICE_TOKEN"
                      className="flex-1 min-w-[240px] px-3 py-2 text-xs rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                    />
                    <button
                      type="submit"
                      disabled={onboardBusy || !onboardHubToken.trim()}
                      className="px-3 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      Apply Credentials
                    </button>
                  </form>
                )}

                {onboardError && (
                  <div className="mt-2.5 text-xs space-y-1.5">
                    {onboardErrorDetail ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setShowOnboardErrorDetail((prev) => !prev)}
                          aria-expanded={showOnboardErrorDetail}
                          className="text-left text-amber-800 dark:text-amber-300 hover:underline focus:outline-none focus-visible:underline"
                          title="Click to reveal the underlying provider message"
                        >
                          {onboardError}
                        </button>
                        {showOnboardErrorDetail && (
                          <pre className="p-2 rounded bg-[#FAF8F4] dark:bg-[#111317] border border-[#E5E0D5] dark:border-[#262B36] font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF] whitespace-pre-wrap break-words">
                            {onboardErrorDetail}
                          </pre>
                        )}
                      </>
                    ) : (
                      <div className="text-red-700 dark:text-red-400">{onboardError}</div>
                    )}
                  </div>
                )}
              </section>
            )}

            <nav
              aria-label="Sync Console views"
              className="mb-4 border-b border-[#E5E0D5] dark:border-[#262B36]"
            >
              <div
                role="tablist"
                aria-label="Workspace tools"
                className="flex items-center gap-1 overflow-x-auto"
              >
                <button
                  ref={syncTabRef}
                  id="tab-sync"
                  role="tab"
                  type="button"
                  aria-selected={activeTab === 'sync'}
                  aria-controls="panel-sync"
                  tabIndex={activeTab === 'sync' ? 0 : -1}
                  onClick={() => selectTopTab('sync')}
                  onKeyDown={(e) => handleTopTabKeyDown(e, 'sync')}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'sync'
                      ? 'border-[#1D4ED8] dark:border-[#60A5FA] text-[#1C1917] dark:text-[#ECEEF2]'
                      : 'border-transparent text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2]'
                  }`}
                >
                  <GitBranch className="w-3.5 h-3.5 shrink-0" />
                  <span>Code</span>
                </button>

                <button
                  ref={memoryTabRef}
                  id="tab-memory"
                  role="tab"
                  type="button"
                  aria-selected={activeTab === 'memory'}
                  aria-controls="panel-memory"
                  tabIndex={activeTab === 'memory' ? 0 : -1}
                  onClick={() => selectTopTab('memory')}
                  onKeyDown={(e) => handleTopTabKeyDown(e, 'memory')}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'memory'
                      ? 'border-[#1D4ED8] dark:border-[#60A5FA] text-[#1C1917] dark:text-[#ECEEF2]'
                      : 'border-transparent text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2]'
                  }`}
                >
                  <Database className="w-3.5 h-3.5 shrink-0" />
                  <span>Memory</span>
                </button>

                <button
                  ref={poolTabRef}
                  id="tab-pool"
                  role="tab"
                  type="button"
                  aria-selected={activeTab === 'pool'}
                  aria-controls="panel-pool"
                  tabIndex={activeTab === 'pool' ? 0 : -1}
                  onClick={() => selectTopTab('pool')}
                  onKeyDown={(e) => handleTopTabKeyDown(e, 'pool')}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'pool'
                      ? 'border-[#1D4ED8] dark:border-[#60A5FA] text-[#1C1917] dark:text-[#ECEEF2]'
                      : 'border-transparent text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2]'
                  }`}
                >
                  <Server className="w-3.5 h-3.5 shrink-0" />
                  <span>Providers</span>
                </button>
              </div>
            </nav>

            <div
              id="panel-sync"
              role="tabpanel"
              aria-labelledby="tab-sync"
              hidden={activeTab !== 'sync'}
            >
              <GitHubSyncPanel
                getToken={getToken}
                refreshTrigger={refreshTrigger}
                onLoadingChange={setDiffRefreshing}
                onUnauthorized={handleUnauthorized}
                onRegisterReport={handleRegisterReport}
              />
            </div>

            <div
              id="panel-memory"
              role="tabpanel"
              aria-labelledby="tab-memory"
              hidden={activeTab !== 'memory'}
            >
              <MemoryToolingPanel
                section="memory"
                visible={activeTab === 'memory'}
                darkMode={darkMode}
                refreshTrigger={refreshTrigger}
                getToken={getToken}
                onUnauthorized={handleUnauthorized}
                uiPrefsLoaded={uiPrefsLoaded}
                indexedDocPrefs={indexedDocPrefs}
                onPatchIndexedDocPrefs={patchIndexedDocPrefs}
                onOpenProvidersTab={() => selectTopTab('pool')}
              />
            </div>

            <div
              id="panel-pool"
              role="tabpanel"
              aria-labelledby="tab-pool"
              hidden={activeTab !== 'pool'}
              className="space-y-4"
            >
              <ProviderPoolPanel
                visible={activeTab === 'pool'}
                refreshTrigger={refreshTrigger}
                getToken={getToken}
                onUnauthorized={handleUnauthorized}
                uiPrefsLoaded={uiPrefsLoaded}
                indexedDocPrefs={indexedDocPrefs}
                onPatchIndexedDocPrefs={patchIndexedDocPrefs}
                exofactoryAuthorized={Boolean(authStatus.exofactoryAuthorized ?? !authStatus.needsOnboarding)}
                exofactoryAuthCode={authStatus.exofactoryAuthCode ?? null}
                exofactoryAuthorizedAt={authStatus.exofactoryAuthorizedAt ?? null}
                authorEmail={authStatus.authorEmail || ''}
                hubUrl={authStatus.hubUrl || ''}
              />
              <MemoryToolingPanel
                section="providers"
                visible={activeTab === 'pool'}
                darkMode={darkMode}
                refreshTrigger={refreshTrigger}
                getToken={getToken}
                onUnauthorized={handleUnauthorized}
                uiPrefsLoaded={uiPrefsLoaded}
                indexedDocPrefs={indexedDocPrefs}
                onPatchIndexedDocPrefs={patchIndexedDocPrefs}
              />
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
