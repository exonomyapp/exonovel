import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Globe,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  LineDiffViewer,
  type WorkspaceFileDiffDetail,
} from './LineDiffViewer';
import {
  OperationalBrandLabel,
  type MemoryToolVersions,
} from './MemoryToolingPanel';
import { readJsonSafe, tryReadJsonSafe } from '../lib/safeJson';

function ThemedCheckbox({
  checked,
  onChange,
  ariaLabel,
  title,
  className = '',
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
  title?: string;
  className?: string;
}) {
  return (
    <span
      className={`relative inline-flex items-center justify-center w-3.5 h-3.5 shrink-0 ${className}`}
      title={title}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-label={ariaLabel}
        className="peer absolute inset-0 h-full w-full opacity-0 cursor-pointer m-0"
      />
      <span
        aria-hidden="true"
        className={`w-3.5 h-3.5 rounded-[4px] border flex items-center justify-center transition-colors pointer-events-none peer-focus-visible:ring-2 peer-focus-visible:ring-[#1D4ED8]/40 peer-focus-visible:border-[#1D4ED8] ${
          checked
            ? 'border-[#1D4ED8] bg-[#1D4ED8] text-white'
            : 'border-[#D6D3D1] dark:border-[#374151] bg-[#FAF8F4] dark:bg-[#111317] text-transparent peer-hover:border-[#1D4ED8]/60 dark:peer-hover:border-[#60A5FA]/60'
        }`}
      >
        <Check className="w-2.5 h-2.5" strokeWidth={3} />
      </span>
    </span>
  );
}

interface GitHubOpenPull {
  number: number;
  title: string;
  state: string;
  htmlUrl: string;
  headRef: string;
  baseRef: string;
  userLogin: string;
  createdAt: string;
}

interface GitHubCheckRunSummary {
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

interface GitHubSyncStatus {
  configured: boolean;
  repo: string;
  baseBranch: string;
  siteUrl?: string;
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

interface ProductionProbeItem {
  path: string;
  status: number;
  ok: boolean;
  note: string;
  latencyMs: number;
}

interface ProductionProbeResult {
  siteUrl: string;
  checkedAt: string;
  allHealthy: boolean;
  gitSha: string | null;
  buildTime: string | null;
  results: ProductionProbeItem[];
}

interface MemoryProgressPayload {
  active: boolean;
  percent: number;
  phase: string;
  description: string;
  reason: string;
  updatedAt: string | null;
  error: string | null;
}

interface MemoryModelRepair {
  requested: string;
  resolved: string;
  reason: string;
}

interface MemoryStatusSnapshot {
  bootstrapping: boolean;
  progress: MemoryProgressPayload;
  ladybugHealthy: boolean;
  codebaseMemoryInstalled: boolean;
  opencodeInstalled: boolean;
  opencodeVersion?: string | null;
  modelTiers: Record<string, string>;
  upstreamModelTiers: Record<string, string>;
  modelTiersRepaired: Record<string, MemoryModelRepair>;
  toolVersions?: MemoryToolVersions;
}

type SyncFileCategory = 'app' | 'console' | 'superseded';

interface WorkspaceDiffEntry {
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

interface GitignoreRuleEntry {
  pattern: string;
  locked: boolean;
  matchedCount: number;
}

interface IgnoredFileEntry {
  path: string;
  matchedRule: string;
  ruleLocked: boolean;
  existsLocal: boolean;
  existsRemote: boolean;
  sizeBytes: number;
  remoteSha?: string;
}

interface PreparedCommitSuggestion {
  commitMessage: string;
  branchName: string;
  prTitle: string;
  prBody: string;
  source: 'authored' | 'fallback' | 'none';
}

interface MergeConflictEntry {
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

export interface SyncConsoleReportData {
  capturedAt: string;
  liveConnected: boolean;
  githubLoading: boolean;
  githubStatus: GitHubSyncStatus | null;
  prodProbe: ProductionProbeResult | null;
  diffHeadSha: string | null;
  statusPanelExpanded: boolean;
  expandedCheckId: number | null;
  countsByCategory: {
    all: number;
    app: number;
    console: number;
    superseded: number;
    ignored: number;
  };
  categoryFilter: CategoryFilter;
  selectionScope: 'none' | 'all' | 'pushable' | 'pullable' | 'superseded' | 'custom';
  filterBySelectedScope: boolean;
  includeRemoteDeletions: boolean;
  fileFilterInput: string;
  selectedPaths: string[];
  selectedUntrackPaths: string[];
  visibleFiles: Array<WorkspaceDiffEntry & { displayLabel: string }>;
  allDiffFiles: Array<WorkspaceDiffEntry & { displayLabel: string }>;
  gitignoreRules: GitignoreRuleEntry[];
  ignoredFiles: IgnoredFileEntry[];
  mergeQueue: Array<
    Pick<
      MergeConflictEntry,
      'path' | 'direction' | 'reason' | 'remoteSha' | 'baseSha' | 'isBinary'
    >
  >;
  previewPath: string | null;
  previewData: WorkspaceFileDiffDetail | null;
  draft: {
    commitMessage: string;
    branchName: string;
    prTitle: string;
    prBody: string;
    commitSuggestion: PreparedCommitSuggestion | null;
    blockedPushSummary: string | null;
  };
  notice: { message: string; url?: string; label?: string } | null;
  error: string | null;
}

export interface SyncConsoleReportControls {
  getReportData: () => SyncConsoleReportData;
  notifySaved: (filename: string) => void;
}

interface GitHubSyncPanelProps {
  getToken: () => Promise<string | null>;
  refreshTrigger?: number;
  onLoadingChange?: (loading: boolean) => void;
  onUnauthorized?: () => void;
  onRegisterReport?: (controls: SyncConsoleReportControls | null) => void;
}

type CategoryFilter = 'all' | 'app' | 'console' | 'superseded' | 'ignored';

function buildFallbackSelectionCommit(
  pushFiles: WorkspaceDiffEntry[],
  deletePaths: string[],
  repoSlug?: string
): string {
  const total = pushFiles.length + deletePaths.length;
  if (total === 0) return '';
  if (total === 1) {
    if (deletePaths.length === 1) {
      return `chore: remove ${deletePaths[0]}`;
    }
    return `chore: update ${pushFiles[0].path}`;
  }
  if (pushFiles.length > 0 && deletePaths.length > 0) {
    return `chore: update ${pushFiles.length} file(s) and remove ${deletePaths.length} file(s)`;
  }
  if (deletePaths.length > 0) {
    return `chore: remove ${deletePaths.length} file(s)`;
  }
  return repoSlug
    ? `chore: sync ${pushFiles.length} file(s) to ${repoSlug}`
    : `chore: sync ${pushFiles.length} file(s)`;
}

function statusDisplayLabel(file: WorkspaceDiffEntry): string {
  if (file.status === 'deleted_remote') {
    return file.canPush ? 'Deleted on GitHub · re-add' : 'Deleted on GitHub';
  }
  if (file.category === 'superseded') {
    if (file.status === 'remote_only') return 'Removed here';
    if (file.status === 'added_local') return 'Unused local';
    return 'Obsolete · review';
  }
  if (file.status === 'added_local') return 'Add to GitHub';
  if (file.status === 'remote_only') {
    return file.hasBase && !file.remoteUpdatedSinceBase ? 'Removed here' : 'New on GitHub';
  }
  if (file.hasBase) {
    if (!file.localUpdatedSinceBase && file.remoteUpdatedSinceBase) {
      return 'Updated on GitHub';
    }
    if (file.localUpdatedSinceBase && file.remoteUpdatedSinceBase) {
      return 'Both changed · merge';
    }
    return 'Edited here';
  }
  return 'Differs · review';
}

function statusColorClass(file: WorkspaceDiffEntry): string {
  if (file.status === 'deleted_remote') {
    return file.canPush
      ? 'text-amber-700 dark:text-amber-400'
      : 'text-red-700 dark:text-red-400';
  }
  if (file.category === 'superseded') {
    if (file.status === 'added_local') {
      return 'text-[#57534E] dark:text-[#9CA3AF]';
    }
    return 'text-amber-700 dark:text-amber-400';
  }
  if (file.status === 'added_local') {
    return 'text-emerald-700 dark:text-emerald-400';
  }
  if (
    file.status === 'remote_only' ||
    (file.status === 'modified' &&
      file.hasBase &&
      !file.localUpdatedSinceBase &&
      file.remoteUpdatedSinceBase)
  ) {
    return 'text-[#1D4ED8] dark:text-[#60A5FA]';
  }
  return 'text-amber-700 dark:text-amber-400';
}

function categoryDisplayLabel(category: SyncFileCategory): string {
  if (category === 'superseded') return 'superseded';
  if (category === 'console') return 'console';
  return 'app';
}

export function GitHubSyncPanel({
  getToken,
  refreshTrigger = 0,
  onLoadingChange,
  onUnauthorized,
  onRegisterReport,
}: GitHubSyncPanelProps) {
  const [githubStatus, setGithubStatus] = useState<GitHubSyncStatus | null>(null);
  const [prodProbe, setProdProbe] = useState<ProductionProbeResult | null>(null);
  const [diffHeadSha, setDiffHeadSha] = useState<string | null>(null);
  const [githubDiff, setGithubDiff] = useState<WorkspaceDiffEntry[]>([]);
  const [gitignoreRules, setGitignoreRules] = useState<GitignoreRuleEntry[]>([]);
  const [ignoredFiles, setIgnoredFiles] = useState<IgnoredFileEntry[]>([]);
  const [commitSuggestion, setCommitSuggestion] =
    useState<PreparedCommitSuggestion | null>(null);

  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [selectedUntrackPaths, setSelectedUntrackPaths] = useState<string[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [selectionScope, setSelectionScope] = useState<
    'none' | 'all' | 'pushable' | 'pullable' | 'superseded' | 'custom'
  >('none');
  const [filterBySelectedScope, setFilterBySelectedScope] = useState(false);
  const [includeRemoteDeletions, setIncludeRemoteDeletions] = useState(false);

  const [newIgnorePattern, setNewIgnorePattern] = useState('');
  const [fileFilterInput, setFileFilterInput] = useState('');
  const [debouncedFileFilter, setDebouncedFileFilter] = useState('');
  const [gitignoreBusy, setGitignoreBusy] = useState(false);

  const [githubLoading, setGithubLoading] = useState(false);
  const [githubSyncing, setGithubSyncing] = useState(false);
  const [githubPulling, setGithubPulling] = useState(false);
  const [mergingPr, setMergingPr] = useState<number | null>(null);
  const [confirmDirectPush, setConfirmDirectPush] = useState(false);

  const [expandedCheckId, setExpandedCheckId] = useState<number | null>(null);
  const [statusPanelExpanded, setStatusPanelExpanded] = useState(false);
  const prefsLoadedRef = useRef(false);
  const ghCheckIdTouchedRef = useRef(false);
  const [liveConnected, setLiveConnected] = useState(false);
  const [memoryProgress, setMemoryProgress] = useState<MemoryProgressPayload | null>(null);
  const [memoryStatus, setMemoryStatus] = useState<MemoryStatusSnapshot | null>(null);
  const [memorySyncing, setMemorySyncing] = useState(false);
  const memoryWasActiveRef = useRef(false);

  const [mergeQueue, setMergeQueue] = useState<MergeConflictEntry[]>([]);
  const [mergeDrafts, setMergeDrafts] = useState<Record<string, string>>({});
  const [resolvingMergePath, setResolvingMergePath] = useState<string | null>(null);

  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState<WorkspaceFileDiffDetail | null>(null);

  const [commitMessage, setCommitMessage] = useState('');
  const [branchName, setBranchName] = useState(
    () => `sync/workspace-${new Date().toISOString().slice(0, 10)}`
  );
  const [prTitle, setPrTitle] = useState('');
  const [prBody, setPrBody] = useState('');

  const commitEditedRef = useRef(false);
  const branchEditedRef = useRef(false);
  const prTitleEditedRef = useRef(false);
  const prBodyEditedRef = useRef(false);

  const [githubNotice, setGithubNotice] = useState<{
    message: string;
    url?: string;
    label?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const getTokenRef = useRef(getToken);
  const onLoadingChangeRef = useRef(onLoadingChange);
  const onUnauthorizedRef = useRef(onUnauthorized);
  const fetchInFlightRef = useRef(false);
  const diffViewerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    getTokenRef.current = getToken;
  }, [getToken]);

  useEffect(() => {
    onLoadingChangeRef.current = onLoadingChange;
  }, [onLoadingChange]);

  useEffect(() => {
    onUnauthorizedRef.current = onUnauthorized;
  }, [onUnauthorized]);

  const authFetch = useCallback(async (url: string, init?: RequestInit) => {
    const token = await getTokenRef.current();
    const res = await fetch(url, {
      ...init,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'workspace-sync',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers || {}),
      },
    });
    if (res.status === 401 && onUnauthorizedRef.current) {
      onUnauthorizedRef.current();
    }
    return res;
  }, []);

  const loadGitHubSync = useCallback(async () => {
    if (fetchInFlightRef.current) return;
    fetchInFlightRef.current = true;
    setGithubLoading(true);
    setError(null);
    setConfirmDirectPush(false);
    try {
      const [statusRes, diffRes, probeRes, prefsRes, memoryRes] = await Promise.all([
        authFetch('/api/admin/github/status'),
        authFetch('/api/admin/github/diff'),
        authFetch('/api/admin/github/prod-probe').catch(() => null),
        !prefsLoadedRef.current
          ? authFetch('/api/admin/github/ui-prefs').catch(() => null)
          : Promise.resolve(null),
        authFetch('/api/admin/memory/status').catch(() => null),
      ]);

      if (memoryRes && memoryRes.ok) {
        const memData = await tryReadJsonSafe<MemoryStatusSnapshot>(memoryRes);
        if (memData) {
          setMemoryStatus(memData);
          if (memData.progress) {
            setMemoryProgress(memData.progress);
          }
        }
      }

      if (prefsRes && prefsRes.ok) {
        const prefsData = await tryReadJsonSafe<{
          statusPanelExpanded?: boolean;
          ghExpandedCheckId?: number | null;
        }>(prefsRes);
        if (prefsData) {
          prefsLoadedRef.current = true;
          if (typeof prefsData.statusPanelExpanded === 'boolean') {
            setStatusPanelExpanded(prefsData.statusPanelExpanded);
          }
          if ('ghExpandedCheckId' in prefsData) {
            ghCheckIdTouchedRef.current = true;
            setExpandedCheckId(prefsData.ghExpandedCheckId ?? null);
          }
        }
      }

      if (statusRes.ok) {
        const statusData = await readJsonSafe<GitHubSyncStatus>(statusRes, 'GitHub status');
        setGithubStatus(statusData);
        const failedRun = statusData.checkRuns.find(
          (r) =>
            (r.conclusion === 'failure' || r.conclusion === 'cancelled') &&
            (r.outputText || r.outputSummary)
        );
        if (failedRun && !ghCheckIdTouchedRef.current) {
          setExpandedCheckId((cur) => cur ?? failedRun.id);
        }
      } else {
        const errData = (await tryReadJsonSafe<{ error?: string }>(statusRes)) || {};
        setError(errData.error || 'Unable to check GitHub status.');
      }

      if (probeRes && probeRes.ok) {
        const probeData = await tryReadJsonSafe<ProductionProbeResult>(probeRes);
        if (probeData) setProdProbe(probeData);
      }

      if (diffRes.ok) {
        const diffData = await readJsonSafe<{
          headSha: string;
          files: WorkspaceDiffEntry[];
          gitignore?: {
            rules: GitignoreRuleEntry[];
            ignoredFiles: IgnoredFileEntry[];
          };
          commitSuggestion?: PreparedCommitSuggestion;
        }>(diffRes, 'Workspace diff');
        setDiffHeadSha(diffData.headSha || null);
        setGithubDiff(diffData.files);
        setGitignoreRules(diffData.gitignore?.rules || []);
        setIgnoredFiles(diffData.gitignore?.ignoredFiles || []);

        const suggestion = diffData.commitSuggestion || null;
        setCommitSuggestion(suggestion);
        if (suggestion && suggestion.source === 'authored') {
          if (!commitEditedRef.current && suggestion.commitMessage) {
            setCommitMessage(suggestion.commitMessage);
          }
          if (!branchEditedRef.current && suggestion.branchName) {
            setBranchName(suggestion.branchName);
          }
          if (!prTitleEditedRef.current && suggestion.prTitle) {
            setPrTitle(suggestion.prTitle);
          }
          if (!prBodyEditedRef.current && suggestion.prBody) {
            setPrBody(suggestion.prBody);
          }
        }

        const validDiffPaths = new Set(diffData.files.map((f) => f.path));
        setSelectedPaths((prev) => {
          const preserved = prev.filter((p) => validDiffPaths.has(p));
          if (preserved.length > 0) return preserved;
          return diffData.files
            .filter((f) => f.category === 'app' || f.category === 'console')
            .filter((f) => f.canPush && f.status !== 'deleted_remote')
            .map((f) => f.path);
        });

        const validRemoteIgnored = new Set(
          (diffData.gitignore?.ignoredFiles || [])
            .filter((f) => f.existsRemote)
            .map((f) => f.path)
        );
        setSelectedUntrackPaths((prev) => prev.filter((p) => validRemoteIgnored.has(p)));
      } else {
        setDiffHeadSha(null);
        setGithubDiff([]);
        setGitignoreRules([]);
        setIgnoredFiles([]);
        setSelectedPaths([]);
        setSelectedUntrackPaths([]);
      }
    } catch {
      setError('Unable to reach GitHub sync service.');
    } finally {
      fetchInFlightRef.current = false;
      setGithubLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    onLoadingChangeRef.current?.(githubLoading);
  }, [githubLoading]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedFileFilter(fileFilterInput.trim().toLowerCase());
    }, 180);
    return () => window.clearTimeout(timer);
  }, [fileFilterInput]);

  useEffect(() => {
    loadGitHubSync();
  }, [loadGitHubSync, refreshTrigger]);

  // Automatic live updates via SSE (zero-cost ETag watcher on the server).
  useEffect(() => {
    let active = true;
    let controller = new AbortController();
    let reconnectTimer: number | null = null;

    const connect = async () => {
      if (!active) return;
      controller = new AbortController();
      try {
        const token = await getTokenRef.current();
        const res = await fetch('/api/admin/github/events', {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
          headers: {
            Accept: 'text/event-stream',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        });

        if (res.status === 401) {
          setLiveConnected(false);
          onUnauthorizedRef.current?.();
          return;
        }
        if (!res.ok || !res.body) {
          throw new Error('SSE stream unavailable');
        }

        setLiveConnected(true);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let currentEvent = 'message';
        let dataLines: string[] = [];

        while (active) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let lineEnd = buffer.indexOf('\n');
          while (lineEnd !== -1) {
            const line = buffer.slice(0, lineEnd).replace(/\r$/, '');
            buffer = buffer.slice(lineEnd + 1);
            if (line === '') {
              if (currentEvent === 'update') {
                void loadGitHubSync();
              } else if (currentEvent === 'memory' && dataLines.length > 0) {
                try {
                  const parsed = JSON.parse(dataLines.join('\n')) as MemoryProgressPayload;
                  const isRunning =
                    Boolean(parsed.active) &&
                    parsed.phase !== 'ready' &&
                    parsed.phase !== 'idle' &&
                    (parsed.percent ?? 0) < 100;
                  setMemoryProgress({ ...parsed, active: isRunning });
                  if (!isRunning && memoryWasActiveRef.current) {
                    void authFetch('/api/admin/memory/status')
                      .then((r) => (r.ok ? tryReadJsonSafe<MemoryStatusSnapshot>(r) : null))
                      .then((memData: MemoryStatusSnapshot | null) => {
                        if (memData) setMemoryStatus(memData);
                      })
                      .catch(() => {});
                  }
                  memoryWasActiveRef.current = isRunning;
                } catch {
                  // Ignore malformed SSE memory payload
                }
              }
              currentEvent = 'message';
              dataLines = [];
            } else if (line.startsWith('event:')) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trimStart());
            }
            lineEnd = buffer.indexOf('\n');
          }
        }
      } catch {
        // Ignore abort / transient drop and retry
      } finally {
        setLiveConnected(false);
        if (active) {
          reconnectTimer = window.setTimeout(connect, 5000);
        }
      }
    };

    void connect();

    return () => {
      active = false;
      setLiveConnected(false);
      controller.abort();
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
    };
  }, [loadGitHubSync]);

  const countsByCategory = useMemo(() => {
    let app = 0;
    let consoleCount = 0;
    let superseded = 0;
    for (const file of githubDiff) {
      if (file.category === 'app') app += 1;
      else if (file.category === 'console') consoleCount += 1;
      else superseded += 1;
    }
    return {
      all: githubDiff.length,
      app,
      console: consoleCount,
      superseded,
      ignored: ignoredFiles.length,
    };
  }, [githubDiff, ignoredFiles.length]);

  const baseCategoryAndTextFiles = useMemo(() => {
    if (categoryFilter === 'ignored') return [];
    const byCategory =
      categoryFilter === 'all'
        ? githubDiff
        : githubDiff.filter((f) => f.category === categoryFilter);
    if (!debouncedFileFilter) return byCategory;
    return byCategory.filter((f) =>
      f.path.toLowerCase().includes(debouncedFileFilter)
    );
  }, [githubDiff, categoryFilter, debouncedFileFilter]);

  const visibleFiles = useMemo(() => {
    if (!filterBySelectedScope) {
      return baseCategoryAndTextFiles;
    }
    if (selectionScope === 'pushable') {
      return baseCategoryAndTextFiles.filter((f) => f.canPush);
    }
    if (selectionScope === 'pullable') {
      return baseCategoryAndTextFiles.filter((f) => f.canPull);
    }
    if (selectionScope === 'superseded') {
      return baseCategoryAndTextFiles.filter((f) => f.category === 'superseded');
    }
    const selectedSet = new Set(selectedPaths);
    return baseCategoryAndTextFiles.filter((f) => selectedSet.has(f.path));
  }, [
    baseCategoryAndTextFiles,
    filterBySelectedScope,
    selectionScope,
    selectedPaths,
  ]);

  const visibleIgnoredFiles = useMemo(() => {
    if (!debouncedFileFilter) return ignoredFiles;
    return ignoredFiles.filter((f) =>
      f.path.toLowerCase().includes(debouncedFileFilter)
    );
  }, [ignoredFiles, debouncedFileFilter]);

  const selectedEntries = useMemo(() => {
    const selectedSet = new Set(selectedPaths);
    return githubDiff.filter((f) => selectedSet.has(f.path));
  }, [githubDiff, selectedPaths]);

  const selectedPushFiles = useMemo(
    () => selectedEntries.filter((f) => f.canPush),
    [selectedEntries]
  );

  const selectedPullFiles = useMemo(
    () => selectedEntries.filter((f) => f.canPull),
    [selectedEntries]
  );

  const selectedPullModifiedCount = useMemo(
    () =>
      selectedPullFiles.filter(
        (f) => f.status === 'modified' && (f.localUpdatedSinceBase || !f.hasBase)
      ).length,
    [selectedPullFiles]
  );

  const selectedRemoteDeleteCandidates = useMemo(
    () => selectedEntries.filter((f) => f.canDeleteRemote),
    [selectedEntries]
  );

  const allDeletePaths = useMemo(() => {
    const out = new Set<string>(selectedUntrackPaths);
    if (includeRemoteDeletions) {
      for (const f of selectedRemoteDeleteCandidates) {
        out.add(f.path);
      }
    }
    return Array.from(out);
  }, [includeRemoteDeletions, selectedRemoteDeleteCandidates, selectedUntrackPaths]);

  const effectivePushCount = selectedPushFiles.length + allDeletePaths.length;
  const blockedPushSummary = useMemo(() => {
    if (effectivePushCount > 0) return null;
    if (selectedEntries.length === 0 && selectedUntrackPaths.length === 0) {
      return 'Select at least one pushable local change or remote-only removal first.';
    }
    const needPullCount = selectedEntries.filter(
      (f) => !f.canPush && !f.canDeleteRemote && f.canPull
    ).length;
    const remoteDeleteCount = selectedRemoteDeleteCandidates.length;
    const parts: string[] = [];
    if (needPullCount > 0) {
      parts.push(
        `${needPullCount} selected file${needPullCount === 1 ? '' : 's'} have incoming GitHub changes or conflicts that must be pulled first`
      );
    }
    if (remoteDeleteCount > 0 && !includeRemoteDeletions) {
      parts.push(
        `${remoteDeleteCount} selected remote-only file${remoteDeleteCount === 1 ? '' : 's'} require checking "Include remote deletions" (or using Remove) before pushing`
      );
    }
    if (parts.length === 0) {
      return 'None of the currently checked files have pushable local changes.';
    }
    return `Push disabled: ${parts.join('; ')}.`;
  }, [
    effectivePushCount,
    includeRemoteDeletions,
    selectedEntries,
    selectedRemoteDeleteCandidates.length,
    selectedUntrackPaths.length,
  ]);
  const repoSlug = githubStatus?.repo || 'repository';
  const baseBranch = githubStatus?.baseBranch || 'main';
  const siteUrl = prodProbe?.siteUrl || githubStatus?.siteUrl || '';
  const siteHost = useMemo(() => {
    if (!siteUrl) return 'production site';
    try {
      return new URL(siteUrl).host || siteUrl;
    } catch {
      return siteUrl;
    }
  }, [siteUrl]);

  const suggestedCommitPlaceholder =
    (commitSuggestion?.source === 'authored' && commitSuggestion.commitMessage) ||
    commitSuggestion?.commitMessage ||
    buildFallbackSelectionCommit(selectedPushFiles, allDeletePaths, githubStatus?.repo);

  const reportGetterRef = useRef<() => SyncConsoleReportData>(() => ({
    capturedAt: new Date().toISOString(),
    liveConnected: false,
    githubLoading: false,
    githubStatus: null,
    prodProbe: null,
    diffHeadSha: null,
    statusPanelExpanded: false,
    expandedCheckId: null,
    countsByCategory: { all: 0, app: 0, console: 0, superseded: 0, ignored: 0 },
    categoryFilter: 'all',
    selectionScope: 'none',
    filterBySelectedScope: false,
    includeRemoteDeletions: false,
    fileFilterInput: '',
    selectedPaths: [],
    selectedUntrackPaths: [],
    visibleFiles: [],
    allDiffFiles: [],
    gitignoreRules: [],
    ignoredFiles: [],
    mergeQueue: [],
    previewPath: null,
    previewData: null,
    draft: {
      commitMessage: '',
      branchName: '',
      prTitle: '',
      prBody: '',
      commitSuggestion: null,
      blockedPushSummary: null,
    },
    notice: null,
    error: null,
  }));

  reportGetterRef.current = () => ({
    capturedAt: new Date().toISOString(),
    liveConnected,
    githubLoading,
    githubStatus,
    prodProbe,
    diffHeadSha,
    statusPanelExpanded,
    expandedCheckId,
    countsByCategory,
    categoryFilter,
    selectionScope,
    filterBySelectedScope,
    includeRemoteDeletions,
    fileFilterInput,
    selectedPaths,
    selectedUntrackPaths,
    visibleFiles: visibleFiles.map((f) => ({
      ...f,
      displayLabel: statusDisplayLabel(f),
    })),
    allDiffFiles: githubDiff.map((f) => ({
      ...f,
      displayLabel: statusDisplayLabel(f),
    })),
    gitignoreRules,
    ignoredFiles,
    mergeQueue: mergeQueue.map(
      ({ path, direction, reason, remoteSha, baseSha, isBinary }) => ({
        path,
        direction,
        reason,
        remoteSha,
        baseSha,
        isBinary,
      })
    ),
    previewPath,
    previewData,
    draft: {
      commitMessage,
      branchName,
      prTitle,
      prBody,
      commitSuggestion,
      blockedPushSummary,
    },
    notice: githubNotice,
    error,
  });

  useEffect(() => {
    if (!onRegisterReport) return;
    onRegisterReport({
      getReportData: () => reportGetterRef.current(),
      notifySaved: (filename: string) => {
        setGithubNotice({
          message: `Saved Sync Console report: ${filename}`,
        });
      },
    });
    return () => onRegisterReport(null);
  }, [onRegisterReport]);

  const togglePathSelection = (filePath: string) => {
    setConfirmDirectPush(false);
    setSelectionScope('custom');
    setSelectedPaths((prev) =>
      prev.includes(filePath)
        ? prev.filter((p) => p !== filePath)
        : [...prev, filePath]
    );
  };

  const toggleUntrackSelection = (filePath: string) => {
    setConfirmDirectPush(false);
    setSelectedUntrackPaths((prev) =>
      prev.includes(filePath)
        ? prev.filter((p) => p !== filePath)
        : [...prev, filePath]
    );
  };

  const handleSelectScope = (
    scope: 'all' | 'pushable' | 'pullable',
    predicate: (entry: WorkspaceDiffEntry) => boolean
  ) => {
    setConfirmDirectPush(false);
    setSelectionScope(scope);
    const matching = baseCategoryAndTextFiles.filter(predicate).map((f) => f.path);
    setSelectedPaths(matching);
  };

  const handleGitignoreMutation = async (
    action: 'add' | 'remove' | 'unignore',
    value: string
  ) => {
    const cleaned = value.trim();
    if (!cleaned) return;
    setGitignoreBusy(true);
    setError(null);
    setGithubNotice(null);
    try {
      const res = await authFetch('/api/admin/github/gitignore', {
        method: 'POST',
        body: JSON.stringify({ action, value: cleaned }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to update .gitignore.');
      }
      if (action === 'add') {
        setNewIgnorePattern('');
        setGithubNotice({
          message: `Added "${data.pattern}" to .gitignore.`,
        });
      } else if (action === 'remove') {
        setGithubNotice({
          message: `Removed "${data.pattern}" from .gitignore.`,
        });
      } else {
        setGithubNotice({
          message:
            data.action === 'added_negation'
              ? `Un-ignored file with "${data.pattern}" in .gitignore.`
              : `Removed "${data.pattern}" from .gitignore.`,
        });
      }
      await loadGitHubSync();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update .gitignore.');
    } finally {
      setGitignoreBusy(false);
    }
  };

  const handleAddPatternSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await handleGitignoreMutation('add', newIgnorePattern);
  };

  const handlePreviewFile = async (filePath: string) => {
    if (previewPath === filePath && previewData) {
      setPreviewPath(null);
      setPreviewData(null);
      return;
    }
    setPreviewPath(filePath);
    setPreviewLoading(true);
    setPreviewData(null);
    setError(null);
    try {
      const res = await authFetch(
        `/api/admin/github/file-diff?path=${encodeURIComponent(filePath)}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to inspect file diff.');
      }
      setPreviewData(data as WorkspaceFileDiffDetail);
      window.setTimeout(() => {
        diffViewerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 40);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to inspect file diff.');
      setPreviewPath(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const openConflictsInResolver = (conflicts: MergeConflictEntry[]) => {
    setMergeQueue(conflicts);
    setMergeDrafts(() => {
      const next: Record<string, string> = {};
      for (const c of conflicts) {
        if (!c.isBinary) {
          next[c.path] = c.suggestedContent ?? c.localContent ?? c.remoteContent ?? '';
        }
      }
      return next;
    });
  };

  const handlePullFromMain = async (explicitOverwritePaths?: string[]) => {
    const overwriteSet = new Set(explicitOverwritePaths || []);
    const targetPaths =
      overwriteSet.size > 0
        ? Array.from(overwriteSet)
        : selectedPullFiles.map((f) => f.path);

    if (targetPaths.length === 0) {
      setError('Select at least one file with GitHub updates or conflicts to pull.');
      return;
    }

    setGithubPulling(true);
    setError(null);
    setGithubNotice(null);
    try {
      const res = await authFetch('/api/admin/github/pull', {
        method: 'POST',
        body: JSON.stringify({
          paths: targetPaths,
          overwritePaths: overwriteSet.size > 0 ? targetPaths : undefined,
          expectedHeadSha: diffHeadSha || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (
          res.status === 409 &&
          Array.isArray(data.conflicts) &&
          data.conflicts.length > 0
        ) {
          openConflictsInResolver(data.conflicts as MergeConflictEntry[]);
        }
        throw new Error(data.error || 'Pull from main failed.');
      }

      const conflicts = Array.isArray(data.conflicts)
        ? (data.conflicts as MergeConflictEntry[])
        : [];
      const autoMergedCount = Array.isArray(data.autoMergedPaths)
        ? data.autoMergedPaths.length
        : 0;
      const keptCount = Array.isArray(data.keptLocalPaths)
        ? data.keptLocalPaths.length
        : 0;
      const deletedLocalCount = Array.isArray(data.deletedLocalPaths)
        ? data.deletedLocalPaths.length
        : 0;

      if (conflicts.length > 0) {
        openConflictsInResolver(conflicts);
      } else if (overwriteSet.size > 0) {
        setMergeQueue((prev) => prev.filter((c) => !overwriteSet.has(c.path)));
      }

      const parts: string[] = [];
      if (data.filesPulled > 0) {
        const mergeNote =
          autoMergedCount > 0
            ? ` (${autoMergedCount} 3-way merged with local edits)`
            : '';
        parts.push(
          `Synced ${data.filesPulled} file(s) from ${repoSlug}@${baseBranch} (${String(data.headSha || '').slice(0, 8)})${mergeNote}`
        );
      }
      if (deletedLocalCount > 0) {
        parts.push(
          `Removed ${deletedLocalCount} local file(s) that were deleted on GitHub main`
        );
      }
      if (keptCount > 0) {
        parts.push(`${keptCount} unchanged remotely (local edits preserved)`);
      }
      if (conflicts.length > 0) {
        parts.push(`${conflicts.length} file(s) need merge review below`);
      }

      if (parts.length > 0) {
        setGithubNotice({ message: `${parts.join(' · ')}.` });
      }

      setPreviewPath(null);
      setPreviewData(null);
      await loadGitHubSync();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pull from main failed.');
    } finally {
      setGithubPulling(false);
    }
  };

  const handleResolveMerge = async (
    conflict: MergeConflictEntry,
    contentOverride?: string,
    action: 'save' | 'delete_local' | 'keep_local' = 'save'
  ) => {
    const resolvedContent =
      contentOverride !== undefined ? contentOverride : mergeDrafts[conflict.path];
    if (action === 'save' && typeof resolvedContent !== 'string') {
      setError('Merged content is required before applying.');
      return;
    }

    setResolvingMergePath(conflict.path);
    setError(null);
    try {
      const res = await authFetch('/api/admin/github/resolve-merge', {
        method: 'POST',
        body: JSON.stringify({
          path: conflict.path,
          resolvedContent,
          remoteSha: conflict.remoteSha,
          action,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to resolve file conflict.');
      }

      setMergeQueue((prev) => prev.filter((item) => item.path !== conflict.path));
      setGithubNotice({
        message:
          action === 'delete_local'
            ? `Removed local ${conflict.path} to match deletion on GitHub main.`
            : action === 'keep_local'
              ? `Kept local ${conflict.path} as an unpushed local file.`
              : `Saved merged ${conflict.path} against GitHub main baseline (${conflict.remoteSha.slice(0, 8)}).`,
      });
      setPreviewPath(null);
      setPreviewData(null);
      await loadGitHubSync();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resolve file conflict.');
    } finally {
      setResolvingMergePath(null);
    }
  };

  const handleGitHubSync = async (mode: 'pr' | 'direct') => {
    if (effectivePushCount === 0) {
      setError('Select at least one local file to push or remove.');
      return;
    }
    const effectiveCommit = commitMessage.trim() || suggestedCommitPlaceholder;
    const knownRemoteShas: Record<string, string> = {};
    for (const file of selectedPushFiles) {
      if (file.remoteSha) {
        knownRemoteShas[file.path] = file.remoteSha;
      } else if (file.status === 'deleted_remote') {
        knownRemoteShas[file.path] = 'deleted_remote:keep_local';
      }
    }

    setGithubSyncing(true);
    setError(null);
    setGithubNotice(null);
    setConfirmDirectPush(false);
    try {
      const res = await authFetch('/api/admin/github/sync', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          paths: selectedPushFiles.map((f) => f.path),
          deletePaths: allDeletePaths,
          commitMessage: effectiveCommit,
          branchName: mode === 'pr' ? branchName : undefined,
          prTitle:
            mode === 'pr'
              ? prTitle.trim() || effectiveCommit.split('\n')[0]
              : undefined,
          prBody: mode === 'pr' && prBody.trim() ? prBody.trim() : undefined,
          expectedHeadSha: diffHeadSha || undefined,
          knownRemoteShas,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (
          res.status === 409 &&
          Array.isArray(data.conflicts) &&
          data.conflicts.length > 0
        ) {
          openConflictsInResolver(data.conflicts as MergeConflictEntry[]);
        }
        throw new Error(data.error || 'GitHub sync failed.');
      }
      const deletedNote =
        data.filesDeleted > 0 ? `, removed ${data.filesDeleted} file(s)` : '';
      if (mode === 'pr') {
        setGithubNotice({
          message: `Opened Pull Request #${data.pullNumber} from ${data.branchName} (${data.filesSynced} pushed${deletedNote}).`,
          url: data.pullUrl,
          label: `View PR #${data.pullNumber}`,
        });
      } else {
        setGithubNotice({
          message: `Committed to main (${String(data.commitSha || '').slice(0, 8)}): ${data.filesSynced} pushed${deletedNote}.`,
          url: data.commitUrl,
          label: 'View Commit',
        });
      }
      commitEditedRef.current = false;
      branchEditedRef.current = false;
      prTitleEditedRef.current = false;
      prBodyEditedRef.current = false;
      setCommitMessage('');
      setPrTitle('');
      setPrBody('');
      setIncludeRemoteDeletions(false);
      setSelectedUntrackPaths([]);
      setMergeQueue([]);
      setPreviewPath(null);
      setPreviewData(null);
      await loadGitHubSync();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub sync failed.');
    } finally {
      setGithubSyncing(false);
    }
  };

  const handleMergePullRequest = async (pullNumber: number) => {
    setMergingPr(pullNumber);
    setError(null);
    setGithubNotice(null);
    try {
      const res = await authFetch('/api/admin/github/merge', {
        method: 'POST',
        body: JSON.stringify({ pullNumber, mergeMethod: 'merge' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Unable to merge PR #${pullNumber}.`);
      }
      setGithubNotice({
        message: `Merged Pull Request #${pullNumber} into main.`,
      });
      await loadGitHubSync();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to merge pull request.'
      );
    } finally {
      setMergingPr(null);
    }
  };

  const filterTabs: Array<{ id: CategoryFilter; label: string; count: number }> = [
    { id: 'all', label: 'All Differences', count: countsByCategory.all },
    { id: 'app', label: 'App & CI', count: countsByCategory.app },
    { id: 'console', label: 'Sync Console', count: countsByCategory.console },
    {
      id: 'superseded',
      label: `Superseded on ${baseBranch}`,
      count: countsByCategory.superseded,
    },
    { id: 'ignored', label: 'Ignored (.gitignore)', count: countsByCategory.ignored },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <p className="text-sm text-[#57534E] dark:text-[#9CA3AF]">
          Inspect differences against{' '}
          <code className="font-mono text-xs">
            {repoSlug}@{baseBranch}
          </code>
          , manage <code className="font-mono text-xs">.gitignore</code> rules,
          selectively pull updates down, or push selected changes.
        </p>
        <div className="text-xs font-mono text-[#57534E] dark:text-[#9CA3AF] shrink-0">
          {liveConnected ? 'Live updates connected' : 'Live updates connecting...'}
        </div>
      </div>

      {error && (
        <div className="mt-2 p-3.5 rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {githubNotice && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg border border-emerald-300 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-200">
          <span>{githubNotice.message}</span>
          {githubNotice.url && (
            <a
              href={githubNotice.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium underline whitespace-nowrap shrink-0"
            >
              <span>{githubNotice.label || 'Open on GitHub'}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      )}

      <div className="mt-2.5 rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] p-2.5 sm:p-3 space-y-3">
        {!githubStatus ? (
          <div className="text-xs text-[#57534E] dark:text-[#9CA3AF]">
            Checking GitHub repository status...
          </div>
        ) : githubStatus.error ? (
          <div className="text-xs text-red-700 dark:text-red-300">
            {githubStatus.error}
          </div>
        ) : (
          <>
            <div className="border border-[#E5E0D5] dark:border-[#262B36] rounded-md bg-[#FAF8F4] dark:bg-[#111317] text-xs">
              {(() => {
                const toggleStatusPanel = () => {
                  setStatusPanelExpanded((prev) => {
                    const next = !prev;
                    prefsLoadedRef.current = true;
                    void authFetch('/api/admin/github/ui-prefs', {
                      method: 'PATCH',
                      body: JSON.stringify({ statusPanelExpanded: next }),
                    }).catch(() => {});
                    return next;
                  });
                };

                const healthyProbeCount = prodProbe
                  ? prodProbe.results.filter((r) => r.ok).length
                  : 0;
                const totalProbeCount = prodProbe ? prodProbe.results.length : 0;

                const checkTs = prodProbe?.checkedAt || null;
                const formattedCheckTime = checkTs
                  ? (() => {
                      const parsed = Date.parse(checkTs);
                      if (Number.isNaN(parsed)) return checkTs.slice(11, 16);
                      return new Date(parsed).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false,
                      });
                    })()
                  : null;

                return (
                  <>
                    <div
                      onClick={toggleStatusPanel}
                      className="flex items-center justify-between gap-2 px-3 py-1 leading-tight cursor-pointer hover:bg-[#F3F0EA]/70 dark:hover:bg-[#1E232D]/70 transition-colors"
                    >
                      <button
                        type="button"
                        id="sync-status-panel-btn"
                        aria-expanded={statusPanelExpanded}
                        aria-controls="sync-status-panel-body"
                        aria-label={
                          statusPanelExpanded
                            ? 'Collapse repository and website status'
                            : 'Expand repository and website status'
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleStatusPanel();
                        }}
                        className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 flex-1 text-left"
                      >
                        <span className="font-mono text-[#1C1917] dark:text-[#ECEEF2]">
                          @{githubStatus.tokenUser || 'unknown'}
                          <span
                            className={`ml-1.5 ${
                              githubStatus.permissions?.push
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            ({githubStatus.permissions?.push ? 'write' : 'read-only'})
                          </span>
                        </span>
                        <span className="text-[#D6D3D1] dark:text-[#374151]">·</span>
                        <span className="font-mono tabular-nums text-[#1C1917] dark:text-[#ECEEF2]">
                          {githubStatus.baseBranch} (
                          {githubStatus.headSha?.slice(0, 8) || '—'})
                        </span>
                        <span className="text-[#D6D3D1] dark:text-[#374151]">·</span>
                        <span className="text-[#57534E] dark:text-[#9CA3AF] tabular-nums">
                          {githubStatus.protectedBranch
                            ? 'Protected'
                            : 'Direct push'}{' '}
                          ({githubStatus.openPulls.length} PR
                          {githubStatus.openPulls.length === 1 ? '' : 's'})
                        </span>
                        <span className="text-[#D6D3D1] dark:text-[#374151]">·</span>
                        {!prodProbe ? (
                          <span className="font-mono text-[#57534E] dark:text-[#9CA3AF]">
                            Live: checking...
                          </span>
                        ) : (
                          <span
                            className={`font-mono tabular-nums font-medium ${
                              prodProbe.allHealthy
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-700 dark:text-red-400'
                            }`}
                          >
                            Live: {healthyProbeCount}/{totalProbeCount} OK
                          </span>
                        )}
                      </button>

                      <div className="flex items-center gap-3 shrink-0">
                        {formattedCheckTime && (
                          <span
                            title={checkTs || undefined}
                            className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF] whitespace-nowrap"
                          >
                            {formattedCheckTime}
                          </span>
                        )}
                        {siteUrl && (
                          <a
                            href={siteUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 text-[#1D4ED8] dark:text-[#60A5FA] hover:underline whitespace-nowrap"
                          >
                            <Globe className="w-3 h-3" />
                            <span>Open</span>
                          </a>
                        )}
                      </div>
                    </div>

                    {statusPanelExpanded && (
                      <div
                        id="sync-status-panel-body"
                        role="region"
                        aria-labelledby="sync-status-panel-btn"
                        className="border-t border-[#E5E0D5] dark:border-[#262B36] divide-y divide-[#E5E0D5] dark:divide-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21]"
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-1 leading-tight">
                          <span className="text-[#57534E] dark:text-[#9CA3AF] w-36 shrink-0">
                            Authenticated Account
                          </span>
                          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 flex-1 min-w-0">
                            <span className="font-medium font-mono">
                              @{githubStatus.tokenUser || 'unknown'}
                            </span>
                            <span className="text-[#57534E] dark:text-[#9CA3AF]">
                              Write access:{' '}
                              {githubStatus.permissions?.push ? 'enabled' : 'read-only'}
                              {githubStatus.scopes && githubStatus.scopes.length > 0
                                ? ` · ${githubStatus.scopes.join(', ')}`
                                : ''}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-1 leading-tight">
                          <span className="text-[#57534E] dark:text-[#9CA3AF] w-36 shrink-0">
                            Target Branch
                          </span>
                          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 flex-1 min-w-0">
                            <span className="font-medium font-mono tabular-nums shrink-0">
                              {githubStatus.baseBranch} (
                              {githubStatus.headSha?.slice(0, 8) || '—'})
                            </span>
                            <span className="text-[#57534E] dark:text-[#9CA3AF] truncate min-w-0">
                              {githubStatus.headMessage || 'No commit message'}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-1 leading-tight">
                          <span className="text-[#57534E] dark:text-[#9CA3AF] w-36 shrink-0">
                            Branch Protection
                          </span>
                          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 flex-1 min-w-0">
                            <span className="font-medium">
                              {githubStatus.protectedBranch
                                ? 'Protected'
                                : 'Direct push allowed'}
                            </span>
                            <span className="text-[#57534E] dark:text-[#9CA3AF] tabular-nums">
                              Open PRs: {githubStatus.openPulls.length}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-1 leading-tight">
                          <span className="text-[#57534E] dark:text-[#9CA3AF] w-36 shrink-0">
                            Live Website
                          </span>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 flex-1 min-w-0 font-mono tabular-nums">
                            {!prodProbe ? (
                              <span className="text-[#57534E] dark:text-[#9CA3AF]">
                                Checking {siteHost}...
                              </span>
                            ) : (
                              <>
                                {prodProbe.results.map((item) => (
                                  <span
                                    key={item.path}
                                    className="inline-flex items-center gap-1.5"
                                  >
                                    <span className="text-[#57534E] dark:text-[#9CA3AF]">
                                      {item.path}
                                    </span>
                                    <span
                                      className={
                                        item.ok
                                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                          : 'text-red-700 dark:text-red-400 font-medium'
                                      }
                                    >
                                      {item.note}
                                    </span>
                                  </span>
                                ))}
                                {prodProbe.gitSha && githubStatus.headSha && (() => {
                                  const matchesMain = prodProbe.gitSha === githubStatus.headSha;
                                  const appDeploySkipped =
                                    !matchesMain &&
                                    githubStatus.checkRuns.some(
                                      (r) =>
                                        (r.name.includes('Deploy Finished ExoNovel') ||
                                          r.name.includes('Build & Package ExoNovel')) &&
                                        r.conclusion === 'skipped'
                                    );
                                  const shortProd = prodProbe.gitSha.slice(0, 7);
                                  const shortMain = githubStatus.headSha.slice(0, 7);
                                  return (
                                    <span
                                      className={
                                        matchesMain || appDeploySkipped
                                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                          : 'text-amber-700 dark:text-amber-400 font-medium'
                                      }
                                      title={
                                        appDeploySkipped
                                          ? `No production app changes since ${shortProd} (main is ${shortMain}).${prodProbe.buildTime ? ` Built ${prodProbe.buildTime}.` : ''}`
                                          : prodProbe.buildTime
                                            ? `Built ${prodProbe.buildTime}`
                                            : undefined
                                      }
                                    >
                                      {matchesMain
                                        ? `matches main (${shortProd})`
                                        : appDeploySkipped
                                          ? `current (${shortProd} · no app changes)`
                                          : `stale vs main (${shortProd} != ${shortMain})`}
                                    </span>
                                  );
                                })()}
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            {(() => {
              const active = Boolean(
                memoryProgress?.active &&
                  memoryProgress.phase !== 'ready' &&
                  memoryProgress.phase !== 'idle' &&
                  (memoryProgress.percent ?? 0) < 100
              );
              const rawPercent = memoryProgress?.percent ?? (active ? 8 : 100);
              const pct = Math.max(0, Math.min(100, rawPercent));
              const hasError = Boolean(memoryProgress?.error);
              const tiers = memoryStatus?.modelTiers || {};
              const repairedCount = Object.keys(memoryStatus?.modelTiersRepaired || {}).length;
              const shortModel = (id?: string) =>
                id ? id.replace(/^opencode\//, '') : '—';

              const triggerManualMemorySync = async () => {
                if (memorySyncing) return;
                setMemorySyncing(true);
                try {
                  await authFetch('/api/admin/memory/sync', { method: 'POST' });
                  const memRes = await authFetch('/api/admin/memory/status');
                  if (memRes.ok) {
                    const memData = await tryReadJsonSafe<MemoryStatusSnapshot>(memRes);
                    if (memData) {
                      setMemoryStatus(memData);
                      if (memData.progress) setMemoryProgress(memData.progress);
                    }
                  }
                } finally {
                  setMemorySyncing(false);
                }
              };

              const tv = memoryStatus?.toolVersions;
              const cliBrand = tv?.codingCli.brand || 'OpenCode';
              const cliVer = tv?.codingCli.version || memoryStatus?.opencodeVersion || null;
              const decBrand = tv?.decisionClassifier.brand || 'SupersonicLabs/Julia-1-ONNX';
              const decVer = tv?.decisionClassifier.version
                ? `ONNX Runtime ${tv.decisionClassifier.version}`
                : null;

              return (
                <div
                  aria-live="polite"
                  className="border border-[#E5E0D5] dark:border-[#262B36] rounded-md bg-[#FAF8F4] dark:bg-[#111317] px-3 py-1.5 text-xs space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 leading-tight">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0 flex-1">
                      <span className="font-medium text-[#1C1917] dark:text-[#ECEEF2] whitespace-nowrap">
                        {active
                          ? 'Knowledge & Classifier Sync'
                          : hasError
                            ? 'Knowledge Sync Issue'
                            : 'Knowledge & Assistant Tiers'}
                      </span>
                      <span className="text-[#D6D3D1] dark:text-[#374151]">·</span>
                      {active || hasError ? (
                        <span
                          className={`truncate min-w-0 ${
                            hasError
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-[#57534E] dark:text-[#9CA3AF]'
                          }`}
                        >
                          {memoryProgress?.description || 'Updating indexes & tiers...'}
                        </span>
                      ) : (
                        <span className="font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF] min-w-0">
                          <OperationalBrandLabel
                            label={`L:${shortModel(tiers.L)} · M:${shortModel(tiers.M)} · S:${shortModel(tiers.S)}`}
                            brand={cliBrand}
                            version={cliVer}
                            align="left"
                          />{' '}
                          ·{' '}
                          <OperationalBrandLabel
                            label={`D:${tiers.D ? 'remote-classifier' : '—'}`}
                            brand={decBrand}
                            version={decVer}
                          />
                          {repairedCount > 0 ? ` (${repairedCount} auto-repaired)` : ''}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      {active && memoryProgress?.reason && (
                        <span className="font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                          {memoryProgress.reason}
                        </span>
                      )}
                      <span
                        className={`font-mono tabular-nums text-[11px] font-medium ${
                          hasError
                            ? 'text-red-700 dark:text-red-400'
                            : active
                              ? 'text-[#1D4ED8] dark:text-[#60A5FA]'
                              : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {pct}%
                      </span>
                      <button
                        type="button"
                        disabled={active || memorySyncing}
                        onClick={() => void triggerManualMemorySync()}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#E5E0D5] dark:border-[#262B36] text-[11px] leading-tight text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${active || memorySyncing ? 'animate-spin' : ''}`}
                        />
                        <span>{active || memorySyncing ? 'Syncing' : 'Check'}</span>
                      </button>
                    </div>
                  </div>

                  {active && (
                    <div
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={pct}
                      aria-label={memoryProgress?.description || 'Memory and model hot-swap progress'}
                      className="h-1.5 w-full rounded-[3px] overflow-hidden bg-[#E5E0D5]/80 dark:bg-[#262B36]"
                    >
                      <div
                        style={{ width: `${Math.max(4, pct)}%` }}
                        className="relative h-full rounded-[3px] bg-[#1D4ED8] dark:bg-[#3B82F6] transition-[width] duration-500 ease-out overflow-hidden"
                      >
                        <span
                          aria-hidden="true"
                          className="exo-progress-shimmer absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/40 to-transparent"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {githubStatus.checkRuns.length > 0 && (
              <div className="pt-2 border-t border-[#E5E0D5] dark:border-[#262B36]">
                <div className="text-xs font-medium mb-2">
                  Latest GitHub Actions on <code className="font-mono">main</code>
                </div>
                <div className="divide-y divide-[#E5E0D5] dark:divide-[#262B36] border border-[#E5E0D5] dark:border-[#262B36] rounded-md bg-[#FAF8F4] dark:bg-[#111317]">
                  {githubStatus.checkRuns.map((run) => {
                    const passed = run.conclusion === 'success';
                    const failed =
                      run.conclusion === 'failure' || run.conclusion === 'cancelled';
                    const stateLabel = run.conclusion
                      ? `${run.status} · ${run.conclusion}`
                      : run.status.replace('_', ' ');
                    const stateColor = passed
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : failed
                        ? 'text-red-700 dark:text-red-400'
                        : 'text-amber-700 dark:text-amber-400';
                    const hasLog = Boolean(run.outputText || run.outputSummary);
                    const isExpanded = expandedCheckId === run.id;

                    return (
                      <div key={run.id} className="text-xs leading-tight">
                        <div
                          className={`flex flex-wrap items-center justify-between gap-3 px-3 ${
                            hasLog ? 'py-0.5' : 'py-1'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {passed ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                            ) : failed ? (
                              <XCircle className="w-3.5 h-3.5 text-red-700 dark:text-red-400 shrink-0" />
                            ) : null}
                            <span className="font-medium truncate">{run.name}</span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className={`font-mono ${stateColor}`}>
                              {stateLabel}
                            </span>
                            {hasLog && (
                              <button
                                type="button"
                                onClick={() => {
                                  const nextId = expandedCheckId === run.id ? null : run.id;
                                  ghCheckIdTouchedRef.current = true;
                                  setExpandedCheckId(nextId);
                                  void authFetch('/api/admin/github/ui-prefs', {
                                    method: 'PATCH',
                                    body: JSON.stringify({ ghExpandedCheckId: nextId }),
                                  }).catch(() => {});
                                }}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#E5E0D5] dark:border-[#262B36] text-[11px] leading-tight text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] whitespace-nowrap"
                              >
                                <span>{isExpanded ? 'Hide Log' : 'Read Log'}</span>
                                {isExpanded ? (
                                  <ChevronUp className="w-3 h-3" />
                                ) : (
                                  <ChevronDown className="w-3 h-3" />
                                )}
                              </button>
                            )}
                            <a
                              href={run.htmlUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[#1D4ED8] dark:text-[#60A5FA] hover:underline whitespace-nowrap"
                            >
                              <span>View Run</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                        </div>

                        {isExpanded && hasLog && (
                          <div className="px-3.5 pb-3 space-y-1.5">
                            {run.outputSummary && (
                              <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                                {run.outputSummary}
                              </div>
                            )}
                            {run.outputText && (
                              <pre className="p-2.5 rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] text-[11px] font-mono overflow-x-auto max-h-60 whitespace-pre-wrap break-all text-[#1C1917] dark:text-[#ECEEF2]">
                                {run.outputText}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-[#E5E0D5] dark:border-[#262B36] space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {filterTabs.map((tab) => {
                  const active = categoryFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setCategoryFilter(tab.id);
                        setSelectionScope((prev) => (prev === 'all' ? 'custom' : prev));
                      }}
                      className={`px-3 py-1.5 text-xs rounded-md border transition-colors whitespace-nowrap tabular-nums ${
                        active
                          ? 'border-[#1D4ED8] bg-[#1D4ED8]/10 text-[#1D4ED8] dark:text-[#60A5FA] font-medium'
                          : 'border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2]'
                      }`}
                    >
                      {tab.label} ({tab.count})
                    </button>
                  );
                })}
              </div>

              {(githubDiff.length > 0 || ignoredFiles.length > 0) && (
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
                  {categoryFilter !== 'ignored' && githubDiff.length > 0 && (
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <button
                        type="button"
                        onClick={() => handleSelectScope('all', () => true)}
                        className={`text-[#1D4ED8] dark:text-[#60A5FA] hover:underline whitespace-nowrap ${
                          selectionScope === 'all' ? 'font-semibold underline' : ''
                        }`}
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleSelectScope(
                            'pushable',
                            (f) => f.canPush && f.category !== 'superseded'
                          )
                        }
                        className={`text-[#1D4ED8] dark:text-[#60A5FA] hover:underline whitespace-nowrap ${
                          selectionScope === 'pushable' ? 'font-semibold underline' : ''
                        }`}
                      >
                        Pushable
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectScope('pullable', (f) => f.canPull)}
                        className={`text-[#1D4ED8] dark:text-[#60A5FA] hover:underline whitespace-nowrap ${
                          selectionScope === 'pullable' ? 'font-semibold underline' : ''
                        }`}
                      >
                        Pullable
                      </button>
                      {countsByCategory.superseded > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDirectPush(false);
                            setSelectionScope('superseded');
                            setSelectedPaths(
                              githubDiff
                                .filter(
                                  (f) => f.category === 'superseded' && f.canDeleteRemote
                                )
                                .map((f) => f.path)
                            );
                            setIncludeRemoteDeletions(true);
                          }}
                          className={`text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap ${
                            selectionScope === 'superseded'
                              ? 'font-semibold underline'
                              : ''
                          }`}
                        >
                          Superseded ({countsByCategory.superseded})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectionScope('none');
                          setFilterBySelectedScope(false);
                          setSelectedPaths([]);
                          setIncludeRemoteDeletions(false);
                        }}
                        className="text-[#57534E] dark:text-[#9CA3AF] hover:underline whitespace-nowrap"
                      >
                        Clear
                      </button>
                      <label
                        className="inline-flex items-center gap-1.5 whitespace-nowrap select-none text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] cursor-pointer"
                        title="Filter list to the selected files"
                      >
                        <ThemedCheckbox
                          checked={filterBySelectedScope}
                          onChange={setFilterBySelectedScope}
                        />
                        <span>Filter</span>
                      </label>
                    </div>
                  )}

                  <div className="relative w-full md:w-1/4 md:ml-auto shrink-0">
                    <Search className="w-3.5 h-3.5 text-[#57534E] dark:text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={fileFilterInput}
                      onChange={(e) => setFileFilterInput(e.target.value)}
                      placeholder="Filter files..."
                      aria-label="Filter files by name or path"
                      className="w-full pl-9 pr-8 py-1.5 rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] placeholder:text-[#78716C] dark:placeholder:text-[#6B7280] font-mono text-xs focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/40 focus:border-[#1D4ED8]"
                    />
                    {fileFilterInput && (
                      <button
                        type="button"
                        onClick={() => {
                          setFileFilterInput('');
                          setDebouncedFileFilter('');
                        }}
                        aria-label="Clear file filter"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2]"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {categoryFilter === 'ignored' ? (
                <div className="space-y-2">
                  <div className="rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-medium">
                          <code className="font-mono">.gitignore</code> Rules (
                          {gitignoreRules.length})
                        </div>
                        <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                          Files matching <code className="font-mono">.gitignore</code> stay
                          hidden from active push/pull diffs. Core secret and build cache
                          rules remain protected.
                        </div>
                      </div>
                    </div>

                    <form
                      onSubmit={handleAddPatternSubmit}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input
                        type="text"
                        value={newIgnorePattern}
                        onChange={(e) => setNewIgnorePattern(e.target.value)}
                        placeholder="Add file path or pattern (e.g. metadata.json or *.tmp)"
                        className="flex-1 min-w-[220px] px-3 py-1.5 rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] placeholder:text-[#78716C] dark:placeholder:text-[#6B7280] font-mono text-xs focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/40 focus:border-[#1D4ED8]"
                      />
                      <button
                        type="submit"
                        disabled={gitignoreBusy || !newIgnorePattern.trim()}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Rule</span>
                      </button>
                    </form>

                    <div className="max-h-44 overflow-y-auto rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#171A21] divide-y divide-[#E5E0D5] dark:divide-[#262B36]">
                      {gitignoreRules.map((rule) => (
                        <div
                          key={rule.pattern}
                          className={`flex items-center justify-between gap-3 px-3 ${
                            rule.locked ? 'py-1' : 'py-0.5'
                          } text-xs leading-tight`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <code className="font-mono truncate">{rule.pattern}</code>
                            {rule.matchedCount > 0 && (
                              <span className="text-[11px] font-mono text-[#57534E] dark:text-[#9CA3AF] shrink-0">
                                ({rule.matchedCount})
                              </span>
                            )}
                          </div>
                          {rule.locked ? (
                            <span className="text-[11px] font-mono text-[#57534E] dark:text-[#9CA3AF] shrink-0">
                              protected
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={gitignoreBusy}
                              onClick={() =>
                                handleGitignoreMutation('remove', rule.pattern)
                              }
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#E5E0D5] dark:border-[#262B36] text-[11px] leading-tight text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Remove</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-medium">
                      Gitignored Files ({visibleIgnoredFiles.length}
                      {debouncedFileFilter ? ` of ${ignoredFiles.length}` : ''})
                    </div>
                    {visibleIgnoredFiles.length === 0 ? (
                      <div className="rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] p-3.5 text-xs text-[#57534E] dark:text-[#9CA3AF]">
                        {debouncedFileFilter ? (
                          'No gitignored files match that filter.'
                        ) : (
                          <>
                            No tracked or workspace files outside build/secret caches are
                            currently matched by{' '}
                            <code className="font-mono">.gitignore</code>.
                          </>
                        )}
                      </div>
                    ) : (
                      <div className="max-h-60 overflow-y-auto rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] divide-y divide-[#E5E0D5] dark:divide-[#262B36]">
                        {visibleIgnoredFiles.map((file) => {
                          const untrackChecked = selectedUntrackPaths.includes(file.path);
                          return (
                            <div
                              key={file.path}
                              className={`flex flex-wrap items-center justify-between gap-2 px-3 ${
                                file.ruleLocked ? 'py-1' : 'py-0.5'
                              } text-xs leading-tight`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                {file.existsRemote && (
                                  <ThemedCheckbox
                                    checked={untrackChecked}
                                    onChange={() => toggleUntrackSelection(file.path)}
                                    title="Select to untrack (remove) this ignored file from GitHub main on push"
                                  />
                                )}
                                <span className="font-mono truncate">{file.path}</span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                                <span className="text-[11px] font-mono text-[#57534E] dark:text-[#9CA3AF]">
                                  rule: {file.matchedRule}
                                </span>
                                {file.existsRemote && (
                                  <span className="text-[11px] font-mono text-amber-700 dark:text-amber-400">
                                    tracked on main
                                  </span>
                                )}
                                <span className="text-[11px] font-mono tabular-nums text-[#57534E] dark:text-[#9CA3AF]">
                                  {file.sizeBytes} B
                                </span>
                                {!file.ruleLocked && (
                                  <button
                                    type="button"
                                    disabled={gitignoreBusy}
                                    onClick={() =>
                                      handleGitignoreMutation('unignore', file.path)
                                    }
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#E5E0D5] dark:border-[#262B36] text-[11px] leading-tight text-[#1D4ED8] dark:text-[#60A5FA] hover:bg-[#1D4ED8]/10 disabled:opacity-50 whitespace-nowrap"
                                  >
                                    <span>Unignore</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {visibleIgnoredFiles.some((f) => f.existsRemote) && (
                      <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                        Check any <span className="font-mono">tracked on main</span> file
                        above to remove its copy from GitHub on push while
                        keeping it locally.
                      </div>
                    )}
                  </div>
                </div>
              ) : visibleFiles.length === 0 ? (
                <div className="rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] p-3.5 text-xs text-[#57534E] dark:text-[#9CA3AF]">
                  {githubDiff.length === 0
                    ? `Everything non-ignored matches ${repoSlug}@${baseBranch}.`
                    : debouncedFileFilter || filterBySelectedScope
                      ? 'No files match that filter.'
                      : 'No differences in this category.'}
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] divide-y divide-[#E5E0D5] dark:divide-[#262B36]">
                  {visibleFiles.map((file) => {
                    const checked = selectedPaths.includes(file.path);
                    const isPreviewOpen = previewPath === file.path;
                    const canIgnore = file.path !== '.gitignore';
                    return (
                      <div
                        key={file.path}
                        className={`flex items-center justify-between gap-3 px-3 py-0.5 text-xs leading-tight transition-colors ${
                          isPreviewOpen
                            ? 'bg-[#1D4ED8]/10 dark:bg-[#1D4ED8]/15'
                            : 'hover:bg-[#F3F0EA]/60 dark:hover:bg-[#1E232D]/50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <ThemedCheckbox
                            checked={checked}
                            onChange={() => togglePathSelection(file.path)}
                            ariaLabel={`Select ${file.path}`}
                          />
                          <button
                            type="button"
                            onClick={() => handlePreviewFile(file.path)}
                            title="Click to view line-by-line changes"
                            className={`font-mono truncate text-left hover:underline cursor-pointer ${
                              isPreviewOpen
                                ? 'text-[#1D4ED8] dark:text-[#60A5FA] font-medium'
                                : 'text-[#1C1917] dark:text-[#ECEEF2]'
                            }`}
                          >
                            {file.path}
                          </button>
                        </div>
                        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                          <span className="text-[11px] font-mono text-[#57534E] dark:text-[#9CA3AF] hidden sm:inline">
                            {categoryDisplayLabel(file.category)}
                          </span>
                          <span
                            className={`text-[11px] font-mono ${statusColorClass(file)}`}
                          >
                            {statusDisplayLabel(file)}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-[#57534E] dark:text-[#9CA3AF] hidden sm:inline">
                            {file.sizeBytes} B
                          </span>
                          <button
                            type="button"
                            onClick={() => handlePreviewFile(file.path)}
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] leading-tight whitespace-nowrap ${
                              isPreviewOpen
                                ? 'border-[#1D4ED8] text-[#1D4ED8] dark:text-[#60A5FA]'
                                : 'border-[#E5E0D5] dark:border-[#262B36] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2]'
                            }`}
                          >
                            <Eye className="w-3 h-3" />
                            <span>{isPreviewOpen ? 'Hide' : 'Diff'}</span>
                          </button>
                          {canIgnore && (
                            <button
                              type="button"
                              disabled={gitignoreBusy}
                              onClick={() => handleGitignoreMutation('add', file.path)}
                              title="Add this file path to .gitignore"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#E5E0D5] dark:border-[#262B36] text-[11px] leading-tight text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] disabled:opacity-50 whitespace-nowrap"
                            >
                              <EyeOff className="w-3 h-3" />
                              <span className="hidden sm:inline">Ignore</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {mergeQueue.length > 0 && (
                <div className="rounded-md border border-amber-300/80 dark:border-amber-900/60 bg-[#FAF8F4] dark:bg-[#111317] p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                        Merge Review Required ({mergeQueue.length} file(s))
                      </div>
                      <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                        Both GitHub <code className="font-mono">main</code> and the local
                        workspace modified these files. Apply or save a merged copy
                        before syncing.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMergeQueue([])}
                      className="text-xs text-[#57534E] dark:text-[#9CA3AF] hover:underline"
                    >
                      Dismiss All
                    </button>
                  </div>

                  {mergeQueue.map((conflict) => {
                    const isBusy = resolvingMergePath === conflict.path;
                    const reasonLabel =
                      conflict.reason === 'deleted_remote'
                        ? 'Deleted on GitHub by another session'
                        : conflict.reason === 'remote_ahead_clean'
                          ? 'Non-overlapping edits auto-merged'
                          : conflict.reason === 'overlap'
                            ? 'Overlapping line conflict'
                            : conflict.reason === 'binary'
                              ? 'Binary file conflict'
                              : 'Two-way comparison without prior baseline';

                    return (
                      <div
                        key={conflict.path}
                        className="rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#171A21] p-3.5 space-y-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-mono font-medium truncate">
                            {conflict.path}
                          </div>
                          <span className="text-[11px] font-mono text-amber-700 dark:text-amber-400">
                            {reasonLabel}
                          </span>
                        </div>

                        {conflict.reason === 'deleted_remote' ? (
                          <div className="space-y-3">
                            {!conflict.isBinary && conflict.localContent !== null && (
                              <div>
                                <div className="text-[11px] font-mono text-[#57534E] dark:text-[#9CA3AF] mb-1">
                                  Local Container
                                </div>
                                <pre className="max-h-40 overflow-auto rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] p-2 text-[11px] font-mono whitespace-pre-wrap break-all">
                                  {conflict.localContent}
                                </pre>
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleResolveMerge(conflict, undefined, 'delete_local')
                                }
                                className="px-3 py-1.5 rounded bg-red-700 hover:bg-red-800 text-white text-xs font-medium disabled:opacity-50"
                              >
                                {isBusy ? 'Removing...' : 'Delete Local File'}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleResolveMerge(
                                    conflict,
                                    mergeDrafts[conflict.path],
                                    'keep_local'
                                  )
                                }
                                className="px-3 py-1.5 rounded border border-[#1D4ED8] text-[#1D4ED8] dark:text-[#60A5FA] hover:bg-[#1D4ED8]/10 text-xs font-medium disabled:opacity-50"
                              >
                                Keep Local File &amp; Re-Add
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  setMergeQueue((prev) =>
                                    prev.filter((item) => item.path !== conflict.path)
                                  )
                                }
                                className="px-3 py-1.5 rounded border border-[#E5E0D5] dark:border-[#262B36] text-xs"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : conflict.isBinary ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={githubPulling}
                              onClick={() => handlePullFromMain([conflict.path])}
                              className="px-3 py-1.5 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs disabled:opacity-50"
                            >
                              Take Remote Binary from main
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setMergeQueue((prev) =>
                                  prev.filter((item) => item.path !== conflict.path)
                                )
                              }
                              className="px-3 py-1.5 rounded border border-[#E5E0D5] dark:border-[#262B36] text-xs"
                            >
                              Keep Local Binary
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="grid gap-3 md:grid-cols-2">
                              <div>
                                <div className="text-[11px] font-mono text-[#57534E] dark:text-[#9CA3AF] mb-1">
                                  GitHub main ({conflict.remoteSha.slice(0, 8)})
                                </div>
                                <pre className="max-h-40 overflow-auto rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] p-2 text-[11px] font-mono whitespace-pre-wrap break-all">
                                  {conflict.remoteContent ?? ''}
                                </pre>
                              </div>
                              <div>
                                <div className="text-[11px] font-mono text-[#57534E] dark:text-[#9CA3AF] mb-1">
                                  Local Container
                                </div>
                                <pre className="max-h-40 overflow-auto rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] p-2 text-[11px] font-mono whitespace-pre-wrap break-all">
                                  {conflict.localContent ?? ''}
                                </pre>
                              </div>
                            </div>

                            <div className="space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] font-medium text-[#57534E] dark:text-[#9CA3AF]">
                                  Merged Output (editable)
                                </span>
                                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                  {conflict.suggestedContent !== null && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setMergeDrafts((prev) => ({
                                          ...prev,
                                          [conflict.path]:
                                            conflict.suggestedContent || '',
                                        }))
                                      }
                                      className="text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                                    >
                                      Use Auto-Merged
                                    </button>
                                  )}
                                  {conflict.localContent !== null && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setMergeDrafts((prev) => ({
                                          ...prev,
                                          [conflict.path]: conflict.localContent || '',
                                        }))
                                      }
                                      className="text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                                    >
                                      Use Local
                                    </button>
                                  )}
                                  {conflict.remoteContent !== null && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setMergeDrafts((prev) => ({
                                          ...prev,
                                          [conflict.path]: conflict.remoteContent || '',
                                        }))
                                      }
                                      className="text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                                    >
                                      Use Remote
                                    </button>
                                  )}
                                </div>
                              </div>
                              <textarea
                                rows={8}
                                value={mergeDrafts[conflict.path] ?? ''}
                                onChange={(e) =>
                                  setMergeDrafts((prev) => ({
                                    ...prev,
                                    [conflict.path]: e.target.value,
                                  }))
                                }
                                className="w-full p-2.5 rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] font-mono text-[11px] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/40 focus:border-[#1D4ED8]"
                              />
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleResolveMerge(conflict)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-medium disabled:opacity-50"
                                >
                                  <span>
                                    {isBusy ? 'Saving Merge...' : 'Apply Merge Locally'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    setMergeQueue((prev) =>
                                      prev.filter((item) => item.path !== conflict.path)
                                    )
                                  }
                                  className="px-3 py-1.5 rounded border border-[#E5E0D5] dark:border-[#262B36] text-xs"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {previewPath && (
                <div ref={diffViewerRef}>
                  <LineDiffViewer
                    previewPath={previewPath}
                    previewLoading={previewLoading}
                    previewData={previewData}
                    onClose={() => {
                      setPreviewPath(null);
                      setPreviewData(null);
                    }}
                  />
                </div>
              )}
            </div>

            {(githubDiff.length > 0 || selectedUntrackPaths.length > 0) && (
              <div className="space-y-2 pt-1.5 border-t border-[#E5E0D5] dark:border-[#262B36]">
                {githubDiff.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] p-3.5 text-xs">
                    <div>
                      <div className="font-medium">
                        Sync Down:{' '}
                        <code className="font-mono">
                          {repoSlug}@{baseBranch}
                        </code>{' '}
                        → Local Container
                      </div>
                      <div className="mt-0.5 text-[#57534E] dark:text-[#9CA3AF]">
                        Downloads new GitHub files and 3-way merges edited files so local
                        work stays protected.
                        {selectedPullModifiedCount > 0 && (
                          <span className="text-[#1D4ED8] dark:text-[#60A5FA]">
                            {' '}
                            · {selectedPullModifiedCount} will merge or prompt on conflict
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={githubPulling || selectedPullFiles.length === 0}
                        onClick={() => handlePullFromMain()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md border border-[#1D4ED8] text-[#1D4ED8] dark:text-[#60A5FA] hover:bg-[#1D4ED8]/10 transition-colors min-h-[40px] whitespace-nowrap disabled:opacity-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>
                          {githubPulling
                            ? 'Merging & Pulling...'
                            : `Pull & Merge (${selectedPullFiles.length})`}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {selectedRemoteDeleteCandidates.length > 0 && (
                  <label className="flex items-start gap-2.5 rounded-md border border-amber-300/80 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 p-3 text-xs cursor-pointer">
                    <ThemedCheckbox
                      checked={includeRemoteDeletions}
                      onChange={setIncludeRemoteDeletions}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="font-medium inline-flex items-center gap-1">
                        <Trash2 className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                        Remove {selectedRemoteDeleteCandidates.length} checked GitHub-only
                        file(s) on push
                      </span>
                      <span className="block mt-0.5 text-[#57534E] dark:text-[#9CA3AF]">
                        Optional cleanup for removed or superseded files. Leave unchecked
                        to keep them on <code className="font-mono">main</code>.
                      </span>
                    </span>
                  </label>
                )}

                {selectedUntrackPaths.length > 0 && (
                  <div className="rounded-md border border-amber-300/80 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 p-3 text-xs">
                    {selectedUntrackPaths.length} gitignored file(s) selected to untrack
                    from <code className="font-mono">main</code> on push
                    (local copies stay intact).
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2 text-xs">
                  <div className="sm:col-span-2">
                    <label className="block text-[#57534E] dark:text-[#9CA3AF] mb-1">
                      Commit Message
                    </label>
                    <textarea
                      rows={4}
                      value={commitMessage}
                      onChange={(e) => {
                        commitEditedRef.current = e.target.value.trim().length > 0;
                        setCommitMessage(e.target.value);
                      }}
                      placeholder={
                        suggestedCommitPlaceholder ||
                        'Commit summary and change details...'
                      }
                      className="w-full px-3 py-2 rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] font-mono text-xs focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/40 focus:border-[#1D4ED8]"
                    />
                  </div>

                  <div>
                    <label className="block text-[#57534E] dark:text-[#9CA3AF] mb-1">
                      PR Branch Name
                    </label>
                    <div className="flex items-center gap-1.5">
                      <GitBranch className="w-3.5 h-3.5 text-[#57534E] shrink-0" />
                      <input
                        type="text"
                        value={branchName}
                        onChange={(e) => {
                          branchEditedRef.current = e.target.value.trim().length > 0;
                          setBranchName(e.target.value);
                        }}
                        className="w-full px-3 py-2 rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] font-mono text-xs focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/40 focus:border-[#1D4ED8]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[#57534E] dark:text-[#9CA3AF] mb-1">
                      Pull Request Title
                    </label>
                    <input
                      type="text"
                      value={prTitle}
                      onChange={(e) => {
                        prTitleEditedRef.current = e.target.value.trim().length > 0;
                        setPrTitle(e.target.value);
                      }}
                      placeholder={
                        suggestedCommitPlaceholder.split('\n')[0] ||
                        `Summary of changes for ${repoSlug}`
                      }
                      className="w-full px-3 py-2 rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-xs focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/40 focus:border-[#1D4ED8]"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[#57534E] dark:text-[#9CA3AF] mb-1">
                      Pull Request Description (optional)
                    </label>
                    <textarea
                      rows={3}
                      value={prBody}
                      onChange={(e) => {
                        prBodyEditedRef.current = e.target.value.trim().length > 0;
                        setPrBody(e.target.value);
                      }}
                      placeholder="Pull request description (defaults to commit details and file list)."
                      className="w-full px-3 py-2 rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-xs focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/40 focus:border-[#1D4ED8]"
                    />
                  </div>

                  <div className="sm:col-span-2 flex flex-col gap-1.5 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={githubSyncing || effectivePushCount === 0}
                        title={blockedPushSummary ?? undefined}
                        onClick={() => handleGitHubSync('pr')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors min-h-[40px] whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        <GitPullRequest className="w-3.5 h-3.5" />
                        <span>
                          {githubSyncing
                            ? 'Syncing...'
                            : `Create Pull Request (${selectedPushFiles.length} push${
                                allDeletePaths.length > 0
                                  ? `, ${allDeletePaths.length} remove`
                                  : ''
                              })`}
                        </span>
                      </button>

                      {!confirmDirectPush ? (
                        <button
                          type="button"
                          disabled={githubSyncing || effectivePushCount === 0}
                          title={blockedPushSummary ?? undefined}
                          onClick={() => setConfirmDirectPush(true)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] hover:bg-[#EAE5DB] dark:hover:bg-[#1E232D] min-h-[40px] whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Push Directly to main</span>
                        </button>
                      ) : (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={githubSyncing}
                            onClick={() => handleGitHubSync('direct')}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-amber-700 hover:bg-amber-800 text-white min-h-[40px] whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>Confirm Push to main</span>
                          </button>
                          <button
                            type="button"
                            disabled={githubSyncing}
                            onClick={() => setConfirmDirectPush(false)}
                            className="px-3.5 py-2 text-xs rounded-md border border-[#E5E0D5] dark:border-[#262B36] min-h-[40px] whitespace-nowrap shrink-0"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                    {blockedPushSummary && (
                      <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                        {blockedPushSummary}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {githubStatus.openPulls.length > 0 && (
              <div className="pt-2 border-t border-[#E5E0D5] dark:border-[#262B36]">
                <div className="text-xs font-medium mb-2">
                  Open Pull Requests on{' '}
                  <code className="font-mono">{repoSlug}</code>
                </div>
                <div className="rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] divide-y divide-[#E5E0D5] dark:divide-[#262B36]">
                  {githubStatus.openPulls.map((pr) => (
                    <div
                      key={pr.number}
                      className="flex flex-wrap items-center justify-between gap-3 px-3 py-1 text-xs leading-tight"
                    >
                      <div className="min-w-0">
                        <div className="font-medium">
                          #{pr.number} {pr.title}
                        </div>
                        <div className="text-[#57534E] dark:text-[#9CA3AF] font-mono text-[11px]">
                          {pr.headRef} → {pr.baseRef} · by @{pr.userLogin}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <a
                          href={pr.htmlUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#E5E0D5] dark:border-[#262B36] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] leading-tight whitespace-nowrap"
                        >
                          <span>GitHub</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <button
                          type="button"
                          disabled={mergingPr === pr.number}
                          onClick={() => handleMergePullRequest(pr.number)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white leading-tight whitespace-nowrap disabled:opacity-50"
                        >
                          <GitMerge className="w-3 h-3" />
                          <span>
                            {mergingPr === pr.number ? 'Merging...' : 'Merge PR'}
                          </span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
