import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  Activity,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Edit3,
  Eye,
  FileCode,
  FileText,
  GitBranch,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import { MarkdownViewer } from './MarkdownViewer';

export interface MemoryProgressPayload {
  active: boolean;
  percent: number;
  phase: string;
  description: string;
  reason: string;
  updatedAt: string | null;
  error: string | null;
}

export interface MemoryModelRepair {
  requested: string;
  resolved: string;
  reason: string;
}

export interface DecisionModelState {
  ok: boolean;
  ready: boolean;
  filesPresent?: boolean;
  model: string;
  upstream?: string;
  params?: string;
  license?: string;
  backend?: string;
  warmMs?: number | null;
  error?: string | null;
}

export interface MemoryStatusSnapshot {
  bootstrapping: boolean;
  progress: MemoryProgressPayload;
  ladybugHealthy: boolean;
  ladybugHealth: Record<string, unknown> | null;
  decisionHealthy: boolean;
  decisionHealth: DecisionModelState | null;
  codebaseMemoryInstalled: boolean;
  codebaseMemoryVersion: string | null;
  opencodeInstalled: boolean;
  opencodeVersion: string | null;
  opencodeFreeModels: string[];
  modelTiers: Record<string, string>;
  upstreamModelTiers: Record<string, string>;
  modelTiersRepaired: Record<string, MemoryModelRepair>;
}

export interface MemoryCrateNode {
  name: string;
  path: string;
  layer: string;
  browserFree: boolean;
  responsibility: string;
  status: 'planned' | 'written' | 'verified';
  astFiles?: number;
  astNodes?: number;
  astEdges?: number;
}

export interface MemoryDocNode {
  path: string;
  kind: string;
  title: string;
  status: string;
  excerpt: string;
}

export interface MemoryLessonRecord {
  id: string;
  category: string;
  summary: string;
  status: string;
  created_at: string;
  updated_at?: string;
}

export interface MemoryGraphPayload {
  ok: boolean;
  crates: MemoryCrateNode[];
  dependsOn: Array<{ from: string; to: string }>;
  mapsFrom: Array<{ crate: string; upstream: string; summary: string }>;
  governs: Array<{ doc: string; title: string; kind: string; crate: string }>;
  referencesDoc: Array<{ from: string; to: string }>;
  lessons: MemoryLessonRecord[];
  docs: MemoryDocNode[];
  neonLessonSync?: {
    neonAvailable: boolean;
    totalCount: number;
    pushedToDb: number;
    pulledFromDb: number;
  };
  error?: string;
}

export interface McpActivityEvent {
  id: string;
  server: string;
  ts: string;
  op: string;
  target: string;
  status: string;
  durationMs: number;
  detail?: string;
}

export interface McpServerActivity {
  name: string;
  status: string;
  stateLabel: string;
  role: string;
  transport: string;
  scopeLabel: string;
  scopeValue: string;
  activeOp: { id: number | string; op: string; target: string; startedAt: string } | null;
  lastEvent: McpActivityEvent | null;
  indexedRepos?: string[];
  recentEvents: McpActivityEvent[];
}

export interface CodebaseRepoStats {
  name: string;
  files: number;
  nodes: number;
  edges: number;
  vectors: number;
  nodeLabels: Array<{ label: string; count: number }>;
  edgeTypes: Array<{ type: string; count: number }>;
}

export interface ModuleCoverageItem {
  name: string;
  status: 'planned' | 'written' | 'verified';
  governsDocs: number;
  upstreamRefs: number;
  astFiles: number;
  astNodes: number;
  astEdges: number;
}

export interface RetrievalMetrics {
  totalMemoryCalls: number;
  successfulCalls: number;
  failedCalls: number;
  hitRatePct: number | null;
  decisionCalls: number;
  decisionAvgMs: number | null;
  avgLookupMs: number | null;
}

export interface MemoryActivityPayload {
  ok: boolean;
  checkedAt: string;
  servers: McpServerActivity[];
  events: McpActivityEvent[];
  codebaseStats: CodebaseRepoStats[];
  moduleCoverage: ModuleCoverageItem[];
  retrievalMetrics: RetrievalMetrics;
  decisionHealth: DecisionModelState | null;
}

export interface DecisionEvalResult {
  ok: boolean;
  index: number;
  answer: string;
  probabilities: number[];
  logits?: number[];
  options: string[];
  type: string;
  model: string;
  durationMs: number;
}

type MemorySubTab = 'activity' | 'architecture' | 'docs' | 'lessons';

interface MemoryToolingPanelProps {
  visible: boolean;
  darkMode: boolean;
  refreshTrigger: number;
  getToken: () => Promise<string | null>;
  onUnauthorized: () => void;
}

function formatClock(ts?: string | null): string {
  if (!ts) return '—';
  const parsed = Date.parse(ts);
  if (Number.isNaN(parsed)) return ts.slice(11, 19) || ts;
  return new Date(parsed).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function shortModelName(model?: string): string {
  if (!model) return '—';
  return model.replace(/^opencode\//, '');
}

function ServerStatusDot({
  server,
}: {
  server: McpServerActivity;
}) {
  const isRunning = Boolean(server.activeOp);
  const lastTs = server.lastEvent?.ts ? Date.parse(server.lastEvent.ts) : 0;
  const recent = lastTs > 0 && Date.now() - lastTs < 90_000;
  const connected = server.status === 'connected';

  if (isRunning) {
    return (
      <span
        className="relative flex h-2 w-2 shrink-0"
        title="Operation actively executing"
      >
        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75" />
        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600 dark:bg-emerald-400" />
      </span>
    );
  }
  if (recent && connected) {
    return (
      <span
        className="inline-flex rounded-full h-2 w-2 shrink-0 bg-emerald-600 dark:bg-emerald-400"
        title="Connected · recently active"
      />
    );
  }
  if (connected) {
    return (
      <span
        className="inline-flex rounded-full h-2 w-2 shrink-0 bg-blue-600 dark:bg-blue-400"
        title="Connected · standing by (idle over 90s)"
      />
    );
  }
  return (
    <span
      className="inline-flex rounded-full h-2 w-2 shrink-0 bg-amber-600 dark:bg-amber-400"
      title={server.stateLabel}
    />
  );
}

interface CollapsibleSectionCardProps {
  id: string;
  title: string;
  icon?: ReactNode;
  rightMeta?: ReactNode;
  explanation: string;
  collapsed: boolean;
  helpOpen: boolean;
  onToggleCollapse: () => void;
  onToggleHelp: () => void;
  children: ReactNode;
}

function CollapsibleSectionCard({
  id,
  title,
  icon,
  rightMeta,
  explanation,
  collapsed,
  helpOpen,
  onToggleCollapse,
  onToggleHelp,
  children,
}: CollapsibleSectionCardProps) {
  const showDivider = helpOpen || !collapsed;
  return (
    <section
      className={`rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] overflow-hidden ${
        collapsed ? 'lg:self-start' : 'lg:h-full lg:flex lg:flex-col'
      }`}
    >
      <div
        className={`relative px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-[#FAF8F4]/70 dark:hover:bg-[#111317]/60 transition-colors ${
          showDivider ? 'border-b border-[#E5E0D5] dark:border-[#262B36]' : ''
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {icon}
          <h3 className="min-w-0 flex items-center">
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-controls={`${id}-body`}
              className="text-left text-xs font-semibold text-[#1C1917] dark:text-[#ECEEF2] truncate cursor-pointer focus:outline-none focus-visible:underline after:content-[''] after:absolute after:inset-0"
            >
              {title}
            </button>
          </h3>
          <button
            type="button"
            onClick={onToggleHelp}
            aria-expanded={helpOpen}
            aria-controls={`${id}-help`}
            aria-label={
              helpOpen ? `Hide explanation for ${title}` : `Show explanation for ${title}`
            }
            title={helpOpen ? 'Hide explanation' : 'What does this show?'}
            className="relative z-10 inline-flex items-center justify-center w-5 h-5 rounded border border-transparent hover:border-[#E5E0D5] dark:hover:border-[#262B36] hover:bg-[#FAF8F4] dark:hover:bg-[#111317] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] transition-colors shrink-0"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                helpOpen ? 'rotate-180 text-[#1D4ED8] dark:text-[#60A5FA]' : ''
              }`}
            />
          </button>
        </div>

        {rightMeta && <div className="pointer-events-none shrink-0">{rightMeta}</div>}
      </div>

      {helpOpen && (
        <div
          id={`${id}-help`}
          role="region"
          aria-label={`${title} explanation`}
          className={`px-3.5 py-2.5 bg-[#FAF8F4] dark:bg-[#111317] text-xs leading-relaxed text-[#57534E] dark:text-[#9CA3AF] ${
            !collapsed ? 'border-b border-[#E5E0D5] dark:border-[#262B36]' : ''
          }`}
        >
          {explanation}
        </div>
      )}

      {!collapsed && (
        <div id={`${id}-body`} className="min-w-0 lg:flex-1 lg:flex lg:flex-col">
          {children}
        </div>
      )}
    </section>
  );
}

export function MemoryToolingPanel({
  visible,
  darkMode,
  refreshTrigger,
  getToken,
  onUnauthorized,
}: MemoryToolingPanelProps) {
  const [subTab, setSubTab] = useState<MemorySubTab>('activity');
  const [status, setStatus] = useState<MemoryStatusSnapshot | null>(null);
  const [graph, setGraph] = useState<MemoryGraphPayload | null>(null);
  const [activity, setActivity] = useState<MemoryActivityPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [expandedServers, setExpandedServers] = useState<Record<string, boolean>>({
    'ladybug-memory': false,
    'codebase-memory': false,
    'decision-model': false,
  });
  const [selectedCrate, setSelectedCrate] = useState<string>('exonovel-app');

  // Docs & Search state
  const [docSearch, setDocSearch] = useState('');
  const [docKindFilter, setDocKindFilter] = useState<string>('all');
  const [docListCollapsed, setDocListCollapsed] = useState(false);
  const [openDoc, setOpenDoc] = useState<{
    path: string;
    content: string;
    sizeBytes: number;
  } | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [docMode, setDocMode] = useState<'rendered' | 'raw' | 'edit'>('rendered');
  const [docDraft, setDocDraft] = useState('');
  const [savingDoc, setSavingDoc] = useState(false);
  const [docSaveNotice, setDocSaveNotice] = useState<string | null>(null);
  const [docSaveError, setDocSaveError] = useState<string | null>(null);
  const [pendingDocAction, setPendingDocAction] = useState<
    { type: 'switch'; path: string } | { type: 'close' } | null
  >(null);

  // Collapsible card bodies & per-label explanation toggles
  const [collapsedPanels, setCollapsedPanels] = useState<Record<string, boolean>>({});
  const [openHelpPanels, setOpenHelpPanels] = useState<Record<string, boolean>>({});
  const togglePanelCollapsed = useCallback((panelId: string) => {
    setCollapsedPanels((prev) => ({ ...prev, [panelId]: !prev[panelId] }));
  }, []);
  const togglePanelHelp = useCallback((panelId: string) => {
    setOpenHelpPanels((prev) => ({ ...prev, [panelId]: !prev[panelId] }));
  }, []);

  // Decision & read-only memory query bench state
  const [evalType, setEvalType] = useState<'choice' | 'score' | 'noul'>('choice');
  const [evalQuestion, setEvalQuestion] = useState(
    'Is this workspace change safe to sync without manual intervention?'
  );
  const [evalOptionsText, setEvalOptionsText] = useState(
    'Safe to apply, Needs manual review'
  );
  const [evalState, setEvalState] = useState(
    'Edited sync-console/src/components/MemoryToolingPanel.tsx; baseline matches HEAD; zero target/ directories.'
  );
  const [evalLoading, setEvalLoading] = useState(false);
  const [evalResult, setEvalResult] = useState<DecisionEvalResult | null>(null);

  const [memQueryEngine, setMemQueryEngine] = useState<'code' | 'docs'>('code');
  const [memQueryInput, setMemQueryInput] = useState('.*Sync.*');
  const [memQueryLoading, setMemQueryLoading] = useState(false);
  const [memQueryOutput, setMemQueryOutput] = useState<unknown>(null);

  // Lessons form & filter state
  const [lessonFilter, setLessonFilter] = useState('');
  const [lessonSyncing, setLessonSyncing] = useState(false);
  const [newLessonId, setNewLessonId] = useState('');
  const [newLessonCategory, setNewLessonCategory] = useState('architecture');
  const [newLessonSummary, setNewLessonSummary] = useState('');
  const [newLessonStatus, setNewLessonStatus] = useState('verified');
  const [savingLesson, setSavingLesson] = useState(false);

  const mountedRef = useRef(true);
  const memoryWasActiveRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const authFetch = useCallback(
    async (input: string, init: RequestInit = {}) => {
      const token = await getToken();
      const headers = new Headers(init.headers);
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      if (init.method && init.method.toUpperCase() !== 'GET') {
        headers.set('X-Requested-With', 'exonovel-sync');
      }
      const res = await fetch(input, {
        ...init,
        credentials: 'include',
        headers,
      });
      if (res.status === 401) {
        onUnauthorized();
      }
      return res;
    },
    [getToken, onUnauthorized]
  );

  const loadAll = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [statusRes, graphRes, actRes] = await Promise.all([
          authFetch('/api/admin/memory/status', { cache: 'no-store' }),
          authFetch('/api/admin/memory/graph', { cache: 'no-store' }),
          authFetch('/api/admin/memory/activity', { cache: 'no-store' }),
        ]);

        if (!mountedRef.current) return;

        if (statusRes.ok) {
          setStatus((await statusRes.json()) as MemoryStatusSnapshot);
        }
        if (graphRes.ok || graphRes.status === 503) {
          const g = (await graphRes.json()) as MemoryGraphPayload;
          setGraph(g);
          if (g.crates.length > 0) {
            setSelectedCrate((prev) =>
              g.crates.some((c) => c.name === prev) ? prev : g.crates[0].name
            );
          }
        }
        if (actRes.ok) {
          setActivity((await actRes.json()) as MemoryActivityPayload);
        }
        setError(null);
      } catch (err) {
        if (!mountedRef.current) return;
        setError(err instanceof Error ? err.message : 'Unable to load memory telemetry.');
      } finally {
        if (mountedRef.current && !silent) setLoading(false);
      }
    },
    [authFetch]
  );

  useEffect(() => {
    if (!visible) return;
    void loadAll(false);
  }, [visible, refreshTrigger, loadAll]);

  // Listen to SSE memory progress updates when this panel is visible
  useEffect(() => {
    if (!visible) return;
    let active = true;
    const controller = new AbortController();

    const connect = async () => {
      try {
        const token = await getToken();
        const res = await fetch('/api/admin/github/events', {
          credentials: 'include',
          signal: controller.signal,
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        if (!res.ok || !res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let currentEvent = 'message';
        let dataLines: string[] = [];

        while (active) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let nl = buffer.indexOf('\n');
          while (nl !== -1) {
            const line = buffer.slice(0, nl).replace(/\r$/, '');
            buffer = buffer.slice(nl + 1);
            if (!line) {
              if (currentEvent === 'memory' && dataLines.length > 0) {
                try {
                  const prog = JSON.parse(dataLines.join('\n')) as MemoryProgressPayload;
                  const isRunning =
                    Boolean(prog.active) &&
                    prog.phase !== 'ready' &&
                    prog.phase !== 'idle' &&
                    (prog.percent ?? 0) < 100;
                  const normalizedProg = { ...prog, active: isRunning };
                  setStatus((prev) => (prev ? { ...prev, progress: normalizedProg } : prev));
                  if (!isRunning && memoryWasActiveRef.current) {
                    void loadAll(true);
                  }
                  memoryWasActiveRef.current = isRunning;
                } catch {
                  // Ignore malformed SSE chunk
                }
              }
              currentEvent = 'message';
              dataLines = [];
            } else if (line.startsWith('event:')) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trimStart());
            }
            nl = buffer.indexOf('\n');
          }
        }
      } catch {
        // Ignore abort on unmount/tab switch
      }
    };

    void connect();
    return () => {
      active = false;
      controller.abort();
    };
  }, [visible, getToken, loadAll]);

  const handleManualSync = async () => {
    if (syncing) return;
    setSyncing(true);
    setNotice(null);
    setError(null);
    try {
      const res = await authFetch('/api/admin/memory/sync', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Memory refresh failed.');
      }
      await loadAll(false);
      setNotice(
        `Refreshed LadybugDB (${data.ladybugSynced ? 'synced' : 'pending'}), Codebase AST (${data.codeIndexed ? 'indexed' : 'skipped'}), and ${data.lessonsSynced ?? 0} cross-account lessons.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sync memory tooling.');
    } finally {
      setSyncing(false);
    }
  };

  const handleLessonSync = async () => {
    if (lessonSyncing) return;
    setLessonSyncing(true);
    setError(null);
    try {
      const res = await authFetch('/api/admin/memory/lessons');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to synchronize cross-account lessons.');
      }
      await loadAll(true);
      setNotice(
        data.neonAvailable
          ? `Neon <-> Git <-> LadybugDB synchronized (${data.totalCount} total lessons · +${data.pushedToDb} to Neon · +${data.pulledFromDb} pulled to workspace).`
          : `Synchronized ${data.totalCount} lessons from Git workspace JSON (Neon database unavailable).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lesson synchronization failed.');
    } finally {
      setLessonSyncing(false);
    }
  };

  const handleCreateLesson = async (e: FormEvent) => {
    e.preventDefault();
    if (savingLesson) return;
    setSavingLesson(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/admin/memory/lessons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: newLessonId,
          category: newLessonCategory,
          summary: newLessonSummary,
          status: newLessonStatus,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to record lesson.');
      }
      setNewLessonId('');
      setNewLessonSummary('');
      await loadAll(true);
      setNotice(
        `Saved lesson "${data.lesson?.id}" to ${data.neonAvailable ? 'Neon PostgreSQL + ' : ''}docs/memory-lessons.json${data.ladybugSynced ? ' + LadybugDB' : ''}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save lesson.');
    } finally {
      setSavingLesson(false);
    }
  };

  const isDocDirty = Boolean(openDoc && docMode === 'edit' && docDraft !== openDoc.content);

  const loadDocImmediate = async (docPath: string, preserveCollapsed = false) => {
    setLoadingDoc(true);
    setError(null);
    setDocSaveNotice(null);
    setDocSaveError(null);
    setPendingDocAction(null);
    if (!preserveCollapsed) {
      setDocListCollapsed(false);
    }
    try {
      const res = await authFetch(
        `/api/admin/memory/doc?path=${encodeURIComponent(docPath)}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to load indexed document.');
      }
      const loaded = data as { path: string; content: string; sizeBytes: number };
      setOpenDoc(loaded);
      setDocDraft(loaded.content);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open document.');
    } finally {
      setLoadingDoc(false);
    }
  };

  const handleRequestCloseDoc = () => {
    if (isDocDirty) {
      setPendingDocAction({ type: 'close' });
      return;
    }
    setPendingDocAction(null);
    setDocSaveNotice(null);
    setDocSaveError(null);
    setDocListCollapsed(false);
    setOpenDoc(null);
  };

  const handleOpenDoc = async (
    docPath: string,
    opts?: { fromArchMap?: boolean; fromViewer?: boolean }
  ) => {
    if (opts?.fromArchMap) {
      setSubTab('docs');
      setDocListCollapsed(false);
      if (openDoc && docPath === openDoc.path) return;
    } else if (openDoc && docPath === openDoc.path) {
      if (!opts?.fromViewer) {
        handleRequestCloseDoc();
      }
      return;
    }
    if (isDocDirty) {
      setPendingDocAction({ type: 'switch', path: docPath });
      return;
    }
    await loadDocImmediate(docPath, Boolean(opts?.fromViewer && docListCollapsed));
  };

  const handleSaveDoc = async (
    afterAction?: { type: 'switch'; path: string } | { type: 'close' } | null
  ) => {
    if (!openDoc || savingDoc) return;
    setSavingDoc(true);
    setDocSaveError(null);
    setDocSaveNotice(null);
    try {
      const res = await authFetch('/api/admin/memory/doc', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: openDoc.path, content: docDraft }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        sizeBytes?: number;
        ladybugSynced?: boolean;
        docsIndexed?: number | null;
        codeIndexed?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to save document.');
      }
      setOpenDoc({
        path: openDoc.path,
        content: docDraft,
        sizeBytes: data.sizeBytes ?? openDoc.sizeBytes,
      });
      setDocSaveNotice(
        data.ladybugSynced
          ? `Saved & synced to LadybugDB (${data.docsIndexed ?? graph?.docs.length ?? 0} docs${
              data.codeIndexed ? ' + AST' : ''
            })`
          : 'Saved to workspace; memory watcher syncing shortly'
      );
      void loadAll(true);
      if (afterAction?.type === 'close') {
        setPendingDocAction(null);
        setDocListCollapsed(false);
        setOpenDoc(null);
      } else if (afterAction?.type === 'switch') {
        setPendingDocAction(null);
        await loadDocImmediate(afterAction.path);
      }
    } catch (err) {
      setDocSaveError(err instanceof Error ? err.message : 'Unable to save document.');
    } finally {
      setSavingDoc(false);
    }
  };

  const handleEvaluateDecision = async (e: FormEvent) => {
    e.preventDefault();
    if (evalLoading || !evalQuestion.trim()) return;
    const options =
      evalType === 'noul'
        ? ['No', 'Yes']
        : evalOptionsText
            .split(',')
            .map((opt) => opt.trim())
            .filter(Boolean);
    if (options.length < 2) {
      setError('Decision evaluation requires at least 2 comma-separated options.');
      return;
    }
    setEvalLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/admin/memory/decision-eval', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: evalType,
          question: evalQuestion.trim(),
          state: evalState.trim(),
          options,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Decision evaluation failed.');
      }
      setEvalResult(data as DecisionEvalResult);
      void loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision evaluation failed.');
    } finally {
      setEvalLoading(false);
    }
  };

  const handleMemoryQuery = async (e: FormEvent) => {
    e.preventDefault();
    if (memQueryLoading || !memQueryInput.trim()) return;
    setMemQueryLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/admin/memory/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine: memQueryEngine, query: memQueryInput }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Memory query failed.');
      }
      setMemQueryOutput(data.result);
      void loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Memory query failed.');
    } finally {
      setMemQueryLoading(false);
    }
  };

  // Derived data for charts and views
  const codebaseSummary = useMemo(() => {
    const repos = activity?.codebaseStats || [];
    const totalFiles = repos.reduce((s, r) => s + r.files, 0);
    const totalNodes = repos.reduce((s, r) => s + r.nodes, 0);
    const totalEdges = repos.reduce((s, r) => s + r.edges, 0);
    const totalVectors = repos.reduce((s, r) => s + r.vectors, 0);
    const labelMap = new Map<string, number>();
    for (const r of repos) {
      for (const l of r.nodeLabels) {
        labelMap.set(l.label, (labelMap.get(l.label) || 0) + l.count);
      }
    }
    const topLabels = Array.from(labelMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
    return { totalFiles, totalNodes, totalEdges, totalVectors, topLabels };
  }, [activity?.codebaseStats]);

  const docKindStats = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of graph?.docs || []) {
      counts.set(d.kind, (counts.get(d.kind) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([kind, count]) => ({ kind, count }))
      .sort((a, b) => b.count - a.count);
  }, [graph?.docs]);

  const filteredDocs = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    return (graph?.docs || []).filter((doc) => {
      if (docKindFilter !== 'all' && doc.kind !== docKindFilter) return false;
      if (!q) return true;
      return (
        doc.path.toLowerCase().includes(q) ||
        doc.title.toLowerCase().includes(q) ||
        doc.excerpt.toLowerCase().includes(q)
      );
    });
  }, [graph?.docs, docKindFilter, docSearch]);

  const filteredLessons = useMemo(() => {
    const q = lessonFilter.trim().toLowerCase();
    const list = graph?.lessons || [];
    if (!q) return list;
    return list.filter(
      (l) =>
        l.id.toLowerCase().includes(q) ||
        l.category.toLowerCase().includes(q) ||
        l.summary.toLowerCase().includes(q)
    );
  }, [graph?.lessons, lessonFilter]);

  const activeCrateData = useMemo(() => {
    if (!graph) return null;
    const crate = graph.crates.find((c) => c.name === selectedCrate) || null;
    if (!crate) return null;
    const deps = graph.dependsOn
      .filter((d) => d.from === crate.name)
      .map((d) => d.to);
    const usedBy = graph.dependsOn
      .filter((d) => d.to === crate.name)
      .map((d) => d.from);
    const upstream = graph.mapsFrom.filter((m) => m.crate === crate.name);
    const governsDocs = graph.governs.filter((g) => g.crate === crate.name);
    return { crate, deps, usedBy, upstream, governsDocs };
  }, [graph, selectedCrate]);

  const opBreakdown = useMemo(() => {
    const events = activity?.events || [];
    let reads = 0;
    let writes = 0;
    let decisions = 0;
    let discovery = 0;
    for (const ev of events) {
      const op = ev.op.toLowerCase();
      if (ev.server === 'decision-model' || op.includes('decide')) {
        decisions += 1;
      } else if (op.includes('record') || op.includes('index') || op.includes('sync')) {
        writes += 1;
      } else if (op.includes('search') || op.includes('get_') || op.includes('query')) {
        reads += 1;
      } else {
        discovery += 1;
      }
    }
    const total = Math.max(1, reads + writes + decisions + discovery);
    return { reads, writes, decisions, discovery, total, hasAny: events.length > 0 };
  }, [activity?.events]);

  const subTabs: Array<{ id: MemorySubTab; label: string; count?: number }> = [
    { id: 'activity', label: 'Activity & Services' },
    { id: 'architecture', label: 'Architecture Map', count: graph?.crates.length },
    { id: 'docs', label: 'Indexed Docs', count: graph?.docs.length },
    { id: 'lessons', label: 'Lessons & Cross-Account', count: graph?.lessons.length },
  ];

  const handleSubTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setSubTab(subTabs[(idx + 1) % subTabs.length].id);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setSubTab(subTabs[(idx - 1 + subTabs.length) % subTabs.length].id);
    }
  };

  const progress = status?.progress;
  const bootstrapActive = Boolean(
    progress?.active &&
      progress.phase !== 'ready' &&
      progress.phase !== 'idle' &&
      (progress.percent ?? 0) < 100
  );
  const tiers = status?.modelTiers || {};
  const latencyEvents = useMemo(
    () => (activity?.events || []).slice(0, 16).reverse(),
    [activity?.events]
  );
  const maxLatencyMs = Math.max(
    1,
    ...latencyEvents.map((ev) => ev.durationMs || 1)
  );
  const maxCoverageFiles = Math.max(
    1,
    ...(activity?.moduleCoverage || []).map((m) => m.astFiles)
  );
  const maxCoverageDocs = Math.max(
    1,
    ...(activity?.moduleCoverage || []).map((m) => m.governsDocs + m.upstreamRefs)
  );

  // SVG palette paired cleanly to Sync Console light & dark surface variables
  const svgPalette = darkMode
    ? {
        panelBg: '#111317',
        layerBg: '#171A21',
        layerStroke: '#262B36',
        nodeBg: '#1D222C',
        nodeSelectedBg: '#1E293B',
        nodeStroke: '#334155',
        nodeSelectedStroke: '#60A5FA',
        textPrimary: '#ECEEF2',
        textMuted: '#9CA3AF',
        arrow: '#64748B',
        arrowActive: '#60A5FA',
      }
    : {
        panelBg: '#FAF8F4',
        layerBg: '#FFFFFF',
        layerStroke: '#E5E0D5',
        nodeBg: '#FAF8F4',
        nodeSelectedBg: '#EFF6FF',
        nodeStroke: '#D6D3D1',
        nodeSelectedStroke: '#1D4ED8',
        textPrimary: '#1C1917',
        textMuted: '#57534E',
        arrow: '#A8A29E',
        arrowActive: '#1D4ED8',
      };

  const crateCoords: Record<string, { x: number; y: number; w: number; h: number }> = {
    'exonovel-frontend': { x: 48, y: 42, w: 230, h: 68 },
    'exonovel-server': { x: 342, y: 42, w: 230, h: 68 },
    'exonovel-app': { x: 195, y: 158, w: 230, h: 68 },
    'sync-console': { x: 195, y: 274, w: 230, h: 68 },
  };

  return (
    <div className="space-y-4">
      {error && (
        <div
          role="alert"
          className="rounded-md border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-300 flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-red-700 dark:text-red-300 hover:opacity-80 shrink-0"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-md border border-emerald-300 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-3"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>{notice}</span>
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-emerald-700 dark:text-emerald-300 hover:opacity-80 shrink-0"
            aria-label="Dismiss notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Summary Band */}
      <section className="rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold tracking-tight text-[#1C1917] dark:text-[#ECEEF2]">
              Dual-Memory &amp; Decision Engine
            </h2>
            <p className="mt-0.5 text-xs text-[#57534E] dark:text-[#9CA3AF]">
              Architectural graph, source symbol index, active MCP services, and cross-account
              lesson sync.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadAll(false)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Refreshing...' : 'Refresh Telemetry'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleManualSync()}
              disabled={syncing || bootstrapActive}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Database className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Re-Indexing...' : 'Re-Index & Sync'}</span>
            </button>
          </div>
        </div>

        {/* KPI Grid (flat elevation, tabular-nums, zero pills) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[#E5E0D5] dark:border-[#262B36]">
          <div>
            <div className="text-[11px] font-medium text-[#57534E] dark:text-[#9CA3AF]">
              LadybugDB Knowledge
            </div>
            <div className="mt-0.5 font-mono tabular-nums text-base font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
              {graph?.docs.length ?? 0}{' '}
              <span className="text-xs font-normal text-[#57534E] dark:text-[#9CA3AF]">
                docs · {graph?.crates.length ?? 0} modules
              </span>
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium text-[#57534E] dark:text-[#9CA3AF]">
              Codebase AST Graph
            </div>
            <div className="mt-0.5 font-mono tabular-nums text-base font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
              {codebaseSummary.totalNodes.toLocaleString()}{' '}
              <span className="text-xs font-normal text-[#57534E] dark:text-[#9CA3AF]">
                nodes · {codebaseSummary.totalEdges.toLocaleString()} edges
              </span>
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium text-[#57534E] dark:text-[#9CA3AF]">
              Active MCP Services
            </div>
            <div className="mt-0.5 font-mono tabular-nums text-base font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
              {(activity?.servers || []).filter((s) => s.status === 'connected').length} /{' '}
              {(activity?.servers || []).length || 3}{' '}
              <span className="text-xs font-normal text-[#57534E] dark:text-[#9CA3AF]">
                connected
              </span>
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium text-[#57534E] dark:text-[#9CA3AF]">
              Cross-Account Lessons
            </div>
            <div className="mt-0.5 font-mono tabular-nums text-base font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
              {graph?.lessons.length ?? 0}{' '}
              <span className="text-xs font-normal text-[#57534E] dark:text-[#9CA3AF]">
                {graph?.neonLessonSync?.neonAvailable ? 'Neon + Git synced' : 'Git synced'}
              </span>
            </div>
          </div>
        </div>

        {/* Uniform Model Tiers & Binary Versions */}
        <div className="pt-2 border-t border-[#E5E0D5] dark:border-[#262B36] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
            Models: L:{shortModelName(tiers.L)} · M:{shortModelName(tiers.M)} · S:
            {shortModelName(tiers.S)} · D:{shortModelName(tiers.D)}
          </div>
          <div className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
            OpenCode {status?.opencodeVersion || '—'} · codebase-memory{' '}
            {status?.codebaseMemoryVersion || '—'}
          </div>
        </div>

        {bootstrapActive && progress && (
          <div
            aria-live="polite"
            className="pt-2 border-t border-[#E5E0D5] dark:border-[#262B36] space-y-1"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#57534E] dark:text-[#9CA3AF]">
                {progress.description}
              </span>
              <span className="font-mono tabular-nums font-medium text-[#1D4ED8] dark:text-[#60A5FA]">
                {progress.percent}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress.percent}
              className="h-1.5 w-full rounded-[3px] overflow-hidden bg-[#E5E0D5] dark:bg-[#262B36]"
            >
              <div
                style={{ width: `${Math.max(4, progress.percent)}%` }}
                className="relative h-full rounded-[3px] bg-[#1D4ED8] dark:bg-[#3B82F6] transition-[width] duration-500 ease-out overflow-hidden"
              >
                <span
                  aria-hidden="true"
                  className="exo-progress-shimmer absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/40 to-transparent"
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Secondary Sub-Tabs */}
      <div
        role="tablist"
        aria-label="Memory tooling sections"
        className="flex items-center gap-1 overflow-x-auto border-b border-[#E5E0D5] dark:border-[#262B36]"
      >
        {subTabs.map((t, idx) => {
          const selected = subTab === t.id;
          return (
            <button
              key={t.id}
              id={`mem-subtab-${t.id}`}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls={`mem-subpanel-${t.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setSubTab(t.id)}
              onKeyDown={(e) => handleSubTabKeyDown(e, idx)}
              className={`px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                selected
                  ? 'border-[#1D4ED8] dark:border-[#60A5FA] text-[#1C1917] dark:text-[#ECEEF2]'
                  : 'border-transparent text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2]'
              }`}
            >
              {t.label}
              {typeof t.count === 'number' && (
                <span className="ml-1.5 font-mono tabular-nums text-[11px] opacity-75">
                  ({t.count})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Sub-Tab 1: Activity & Services */}
      <div
        id="mem-subpanel-activity"
        role="tabpanel"
        aria-labelledby="mem-subtab-activity"
        hidden={subTab !== 'activity'}
        className="space-y-4"
      >
        {/* Panel 1: Active Memory, AST & Decision Engines */}
        <CollapsibleSectionCard
          id="panel-active-engines"
          title="Active Memory, AST & Decision Engines"
          icon={<Activity className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
          rightMeta={
            <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
              Checked {formatClock(activity?.checkedAt)}
            </span>
          }
          explanation="Shows the three local background services powering Sync Console memory: ladybug-memory (holds architecture relationships, indexed docs, and lessons), codebase-memory (tracks source files, functions, and calls), and decision-model (handles quick yes/no classification checks). A green light means the service ran a task in the last 90 seconds; blue means it is connected and standing by; amber means it is starting up. Click any row to view its connection and recent tasks."
          collapsed={Boolean(collapsedPanels['engines'])}
          helpOpen={Boolean(openHelpPanels['engines'])}
          onToggleCollapse={() => togglePanelCollapsed('engines')}
          onToggleHelp={() => togglePanelHelp('engines')}
        >
          <div className="divide-y divide-[#E5E0D5] dark:divide-[#262B36]">
            {(activity?.servers || []).map((srv) => {
              const isExpanded = Boolean(expandedServers[srv.name]);
              return (
                <div key={srv.name} className="text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedServers((prev) => ({
                        ...prev,
                        [srv.name]: !prev[srv.name],
                      }))
                    }
                    className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-[#FAF8F4] dark:hover:bg-[#1E232D] transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-[#57534E] dark:text-[#9CA3AF] shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-[#57534E] dark:text-[#9CA3AF] shrink-0" />
                      )}
                      <ServerStatusDot server={srv} />
                      <span className="font-mono font-semibold text-[#1C1917] dark:text-[#ECEEF2] whitespace-nowrap">
                        {srv.name}
                      </span>
                      <span className="text-[#D6D3D1] dark:text-[#374151]">·</span>
                      <span className="text-[#57534E] dark:text-[#9CA3AF] truncate">
                        {srv.stateLabel}
                      </span>
                    </div>

                    <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF] whitespace-nowrap shrink-0">
                      {srv.lastEvent
                        ? `${srv.lastEvent.op} · ${srv.lastEvent.durationMs}ms · ${formatClock(srv.lastEvent.ts)}`
                        : 'standing by'}
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="px-4 pb-3 pt-1.5 bg-[#FAF8F4]/70 dark:bg-[#111317]/60 border-t border-[#E5E0D5]/70 dark:border-[#262B36]/70 space-y-2">
                      <p className="text-xs text-[#57534E] dark:text-[#9CA3AF] leading-relaxed">
                        {srv.role}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        <div>
                          <span className="font-medium text-[#1C1917] dark:text-[#ECEEF2]">
                            Transport:{' '}
                          </span>
                          <span className="font-mono text-[#57534E] dark:text-[#9CA3AF]">
                            {srv.transport}
                          </span>
                        </div>
                        <div>
                          <span className="font-medium text-[#1C1917] dark:text-[#ECEEF2]">
                            {srv.scopeLabel}:{' '}
                          </span>
                          <span className="font-mono text-[#57534E] dark:text-[#9CA3AF]">
                            {srv.scopeValue}
                          </span>
                        </div>
                      </div>
                      {srv.recentEvents.length > 0 && (
                        <div className="pt-1.5 border-t border-[#E5E0D5]/70 dark:border-[#262B36]/70 space-y-1">
                          <div className="text-[11px] font-medium text-[#57534E] dark:text-[#9CA3AF]">
                            Recent {srv.name} operations
                          </div>
                          {srv.recentEvents.slice(0, 5).map((ev) => (
                            <div
                              key={ev.id}
                              className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums"
                            >
                              <span className="truncate text-[#1C1917] dark:text-[#ECEEF2]">
                                {ev.op} ({ev.target})
                              </span>
                              <span
                                className={
                                  ev.status === 'ok'
                                    ? 'text-emerald-700 dark:text-emerald-400 shrink-0'
                                    : 'text-red-700 dark:text-red-400 shrink-0'
                                }
                              >
                                {ev.status} · {ev.durationMs}ms · {formatClock(ev.ts)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </CollapsibleSectionCard>

        {/* 2x2 Visual Analytics Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start lg:items-stretch">
          {/* Panel 2: Dual-Memory Index Footprint */}
          <CollapsibleSectionCard
            id="panel-footprint"
            title="Dual-Memory Index Footprint"
            rightMeta={
              <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                LadybugDB + Codebase AST
              </span>
            }
            explanation="Compares what is currently stored in both memory indexes side by side. The top section summarizes LadybugDB's architecture links and breaks down indexed documentation by category (such as ADRs, user guides, and skills). The bottom section counts indexed source files and code elements—like functions, structs, and methods—inside Codebase AST."
            collapsed={Boolean(collapsedPanels['footprint'])}
            helpOpen={Boolean(openHelpPanels['footprint'])}
            onToggleCollapse={() => togglePanelCollapsed('footprint')}
            onToggleHelp={() => togglePanelHelp('footprint')}
          >
            <div className="p-3.5 space-y-3 text-xs lg:flex-1 lg:flex lg:flex-col lg:justify-between">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[#57534E] dark:text-[#9CA3AF]">
                    LadybugDB Relations (DEPENDS_ON / MAPS_FROM / GOVERNS)
                  </span>
                  <span className="font-mono tabular-nums font-medium">
                    {(graph?.dependsOn.length ?? 0) +
                      (graph?.mapsFrom.length ?? 0) +
                      (graph?.governs.length ?? 0)}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                  <div>DEPENDS_ON: {graph?.dependsOn.length ?? 0}</div>
                  <div>MAPS_FROM: {graph?.mapsFrom.length ?? 0}</div>
                  <div>GOVERNS: {graph?.governs.length ?? 0}</div>
                </div>
              </div>

              <div className="pt-2.5 border-t border-[#E5E0D5] dark:border-[#262B36] lg:flex-1 lg:flex lg:flex-col">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[#57534E] dark:text-[#9CA3AF]">
                    Document Breakdown ({graph?.docs.length ?? 0} indexed files)
                  </span>
                </div>
                <div className="space-y-2 lg:space-y-0 lg:flex-1 lg:flex lg:flex-col lg:justify-between">
                  {docKindStats.slice(0, 6).map((item) => {
                    const total = Math.max(1, graph?.docs.length ?? 1);
                    const pct = Math.round((item.count / total) * 100);
                    return (
                      <div key={item.kind} className="space-y-1">
                        <div className="flex justify-between text-[11px] font-mono tabular-nums">
                          <span className="text-[#1C1917] dark:text-[#ECEEF2]">
                            {item.kind}
                          </span>
                          <span className="text-[#57534E] dark:text-[#9CA3AF]">
                            {item.count} ({pct}%)
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-[2px] bg-[#E5E0D5]/70 dark:bg-[#262B36]">
                          <div
                            style={{ width: `${Math.max(4, pct)}%` }}
                            className="h-full rounded-[2px] bg-emerald-600 dark:bg-emerald-500"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2.5 border-t border-[#E5E0D5] dark:border-[#262B36]">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[#57534E] dark:text-[#9CA3AF]">
                    Codebase AST Symbols ({codebaseSummary.totalFiles} files ·{' '}
                    {codebaseSummary.totalVectors} vectors)
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 font-mono tabular-nums text-[11px]">
                  {codebaseSummary.topLabels.map((lbl) => (
                    <div
                      key={lbl.label}
                      className="flex items-center justify-between px-2 py-1 rounded bg-[#FAF8F4] dark:bg-[#111317] border border-[#E5E0D5] dark:border-[#262B36]"
                    >
                      <span className="truncate text-[#57534E] dark:text-[#9CA3AF]">
                        {lbl.label}
                      </span>
                      <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2] ml-1">
                        {lbl.count}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </CollapsibleSectionCard>

          {/* Panel 3: Live Operation Latency & Intent Mix */}
          <CollapsibleSectionCard
            id="panel-latency"
            title="Live Operation Latency & Intent Mix"
            rightMeta={
              <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                Last {Math.min(16, activity?.events.length ?? 0)} ops
              </span>
            }
            explanation="Visualizes response time (Y-axis in milliseconds) across chronological operations (X-axis from oldest to latest). Each vertical bar is colored by service diode (ladybug-memory, codebase-memory, decision-model, or red on error). The horizontal bar below groups calls into Reads, Writes, Decisions, and Discovery."
            collapsed={Boolean(collapsedPanels['latency'])}
            helpOpen={Boolean(openHelpPanels['latency'])}
            onToggleCollapse={() => togglePanelCollapsed('latency')}
            onToggleHelp={() => togglePanelHelp('latency')}
          >
            <div className="p-3.5 space-y-3 lg:flex-1 lg:flex lg:flex-col">
              {latencyEvents.length === 0 ? (
                <div className="py-10 lg:flex-1 flex items-center justify-center text-center text-xs text-[#57534E] dark:text-[#9CA3AF]">
                  No live operations recorded yet in this container session.
                </div>
              ) : (
                <div className="space-y-3 lg:flex-1 lg:flex lg:flex-col">
                  <div className="bg-[#FAF8F4] dark:bg-[#111317] border border-[#E5E0D5] dark:border-[#262B36] rounded-md p-2.5 lg:flex-1 lg:flex lg:flex-col">
                    <div className="flex items-stretch gap-1.5 lg:flex-1">
                      {/* Y-axis scale */}
                      <div
                        aria-hidden="true"
                        className="w-11 shrink-0 pb-6 flex flex-col justify-between text-right font-mono tabular-nums text-[10px] leading-none text-[#57534E] dark:text-[#9CA3AF] select-none"
                      >
                        <span>{maxLatencyMs}ms</span>
                        <span>{Math.round(maxLatencyMs / 2)}ms</span>
                        <span>0ms</span>
                      </div>

                      {/* Plot + X-axis timeline */}
                      <div className="flex-1 min-w-0 flex flex-col">
                        <svg
                          viewBox="0 0 320 144"
                          preserveAspectRatio="none"
                          className="w-full h-28 lg:h-full lg:min-h-[160px] lg:flex-1"
                          role="img"
                          aria-label="Recent MCP operation latency chart"
                        >
                          <line
                            x1="0"
                            y1="8"
                            x2="320"
                            y2="8"
                            stroke={darkMode ? '#262B36' : '#E5E0D5'}
                            strokeDasharray="3 3"
                            strokeWidth="1"
                          />
                          <line
                            x1="0"
                            y1="74"
                            x2="320"
                            y2="74"
                            stroke={darkMode ? '#262B36' : '#E5E0D5'}
                            strokeDasharray="3 3"
                            strokeWidth="1"
                          />
                          {latencyEvents.map((ev, idx, arr) => {
                            const slotW = 312 / Math.max(1, arr.length);
                            const barW = Math.max(6, slotW - 4);
                            const normH = Math.max(
                              4,
                              Math.round(((ev.durationMs || 1) / maxLatencyMs) * 132)
                            );
                            const x = 4 + idx * slotW;
                            const y = 140 - normH;
                            const fill =
                              ev.status !== 'ok'
                                ? '#DC2626'
                                : ev.server === 'ladybug-memory'
                                  ? '#059669'
                                  : ev.server === 'decision-model'
                                    ? '#7C3AED'
                                    : '#2563EB';
                            return (
                              <g key={ev.id}>
                                <rect
                                  x={x}
                                  y={y}
                                  width={barW}
                                  height={normH}
                                  rx={1.5}
                                  fill={fill}
                                  opacity={0.88}
                                >
                                  <title>{`${ev.server}: ${ev.op} (${ev.durationMs}ms · ${ev.status} · ${formatClock(ev.ts)})`}</title>
                                </rect>
                              </g>
                            );
                          })}
                          <line
                            x1="0"
                            y1="140"
                            x2="320"
                            y2="140"
                            stroke={darkMode ? '#374151' : '#D6D3D1'}
                            strokeWidth="1"
                          />
                        </svg>

                        {/* X-axis chronological ticks */}
                        <div className="h-6 pt-1.5 flex items-center justify-between gap-2 font-mono tabular-nums text-[10px] text-[#57534E] dark:text-[#9CA3AF]">
                          <span className="truncate">{formatClock(latencyEvents[0]?.ts)}</span>
                          {latencyEvents.length >= 3 && (
                            <span className="truncate opacity-80">
                              {formatClock(
                                latencyEvents[Math.floor((latencyEvents.length - 1) / 2)]?.ts
                              )}
                            </span>
                          )}
                          <span className="truncate">
                            {formatClock(latencyEvents[latencyEvents.length - 1]?.ts)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-1.5 pt-1.5 border-t border-[#E5E0D5]/70 dark:border-[#262B36]/70 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#57534E] dark:text-[#9CA3AF]">
                      <span className="shrink-0">Peak {maxLatencyMs}ms</span>
                      <div className="flex items-center gap-3 min-w-0 overflow-x-auto whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 shrink-0">
                          <span
                            className="inline-block w-2 h-2 rounded-full bg-[#059669]"
                            aria-hidden="true"
                          />
                          <span>ladybug-memory</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 shrink-0">
                          <span
                            className="inline-block w-2 h-2 rounded-full bg-[#2563EB]"
                            aria-hidden="true"
                          />
                          <span>codebase-memory</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 shrink-0">
                          <span
                            className="inline-block w-2 h-2 rounded-full bg-[#7C3AED]"
                            aria-hidden="true"
                          />
                          <span>decision-model</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Operation Intent Stacked Bar */}
                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2 whitespace-nowrap text-[11px] overflow-x-auto">
                      <span className="text-[#57534E] dark:text-[#9CA3AF] shrink-0">
                        Operation Intent
                      </span>
                      <span className="font-mono tabular-nums inline-flex items-center gap-1.5 shrink-0">
                        <span>
                          <span className="text-blue-900 dark:text-blue-200">Reads</span>{' '}
                          <span className="text-blue-600 dark:text-blue-400 font-medium">
                            {opBreakdown.reads}
                          </span>
                        </span>
                        <span className="text-[#57534E] dark:text-[#9CA3AF]">·</span>
                        <span>
                          <span className="text-emerald-900 dark:text-emerald-200">Writes</span>{' '}
                          <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                            {opBreakdown.writes}
                          </span>
                        </span>
                        <span className="text-[#57534E] dark:text-[#9CA3AF]">·</span>
                        <span>
                          <span className="text-violet-900 dark:text-violet-200">Decisions</span>{' '}
                          <span className="text-violet-600 dark:text-violet-400 font-medium">
                            {opBreakdown.decisions}
                          </span>
                        </span>
                        <span className="text-[#57534E] dark:text-[#9CA3AF]">·</span>
                        <span>
                          <span className="text-amber-900 dark:text-amber-200">Discovery</span>{' '}
                          <span className="text-amber-600 dark:text-amber-400 font-medium">
                            {opBreakdown.discovery}
                          </span>
                        </span>
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-[3px] overflow-hidden flex bg-[#E5E0D5] dark:bg-[#262B36]">
                      {opBreakdown.reads > 0 && (
                        <div
                          style={{
                            width: `${(opBreakdown.reads / opBreakdown.total) * 100}%`,
                          }}
                          className="bg-blue-600 dark:bg-blue-500"
                          title={`Reads: ${opBreakdown.reads}`}
                        />
                      )}
                      {opBreakdown.writes > 0 && (
                        <div
                          style={{
                            width: `${(opBreakdown.writes / opBreakdown.total) * 100}%`,
                          }}
                          className="bg-emerald-600 dark:bg-emerald-500"
                          title={`Writes / Sync: ${opBreakdown.writes}`}
                        />
                      )}
                      {opBreakdown.decisions > 0 && (
                        <div
                          style={{
                            width: `${(opBreakdown.decisions / opBreakdown.total) * 100}%`,
                          }}
                          className="bg-violet-600 dark:bg-violet-500"
                          title={`Decisions: ${opBreakdown.decisions}`}
                        />
                      )}
                      {opBreakdown.discovery > 0 && (
                        <div
                          style={{
                            width: `${(opBreakdown.discovery / opBreakdown.total) * 100}%`,
                          }}
                          className="bg-amber-600 dark:bg-amber-500"
                          title={`Discovery: ${opBreakdown.discovery}`}
                        />
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </CollapsibleSectionCard>

          {/* Panel 4: Per-Module Spec-to-Code Coverage */}
          <CollapsibleSectionCard
            id="panel-coverage"
            title="Per-Module Spec-to-Code Coverage"
            rightMeta={
              <span className="font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                Docs &amp; Refs vs Indexed AST
              </span>
            }
            explanation="Compares written documentation against indexed source code for each workspace crate or module. On each row, the green bar represents governing documents and upstream references tied to that module, while the blue bar represents its indexed source files and code symbols. Click any module name to jump straight to its connections on the Architecture Map."
            collapsed={Boolean(collapsedPanels['coverage'])}
            helpOpen={Boolean(openHelpPanels['coverage'])}
            onToggleCollapse={() => togglePanelCollapsed('coverage')}
            onToggleHelp={() => togglePanelHelp('coverage')}
          >
            <div className="p-3.5 space-y-2.5 lg:space-y-0 lg:flex-1 lg:flex lg:flex-col">
              {(activity?.moduleCoverage || []).map((mod) => {
                const docTotal = mod.governsDocs + mod.upstreamRefs;
                const docPct = Math.round((docTotal / maxCoverageDocs) * 100);
                const codePct = Math.round((mod.astFiles / maxCoverageFiles) * 100);
                return (
                  <div
                    key={mod.name}
                    className="space-y-1 pt-2 first:pt-0 lg:flex-1 lg:flex lg:flex-col lg:justify-center lg:py-2.5 lg:first:pt-0 lg:last:pb-0 border-t first:border-t-0 border-[#E5E0D5]/70 dark:border-[#262B36]/70"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCrate(mod.name);
                          setSubTab('architecture');
                        }}
                        className="font-mono font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                      >
                        {mod.name}
                      </button>
                      <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                        {mod.status} · {mod.governsDocs} docs · {mod.upstreamRefs} upstream ·{' '}
                        {mod.astFiles} files / {mod.astNodes.toLocaleString()} AST nodes
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="h-1.5 rounded-[2px] bg-[#E5E0D5]/70 dark:bg-[#262B36]">
                        <div
                          style={{ width: `${Math.max(4, docPct)}%` }}
                          className="h-full rounded-[2px] bg-emerald-600 dark:bg-emerald-500"
                          title={`Governing docs + upstream refs: ${docTotal}`}
                        />
                      </div>
                      <div className="h-1.5 rounded-[2px] bg-[#E5E0D5]/70 dark:bg-[#262B36]">
                        <div
                          style={{ width: `${Math.max(4, codePct)}%` }}
                          className="h-full rounded-[2px] bg-blue-600 dark:bg-blue-500"
                          title={`AST files: ${mod.astFiles}`}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </CollapsibleSectionCard>

          {/* Panel 5: Decision & Live Query Bench */}
          <CollapsibleSectionCard
            id="panel-query-bench"
            title="Decision & Live Query Bench"
            icon={<Search className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
            rightMeta={
              <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                Hit rate{' '}
                {activity?.retrievalMetrics.hitRatePct !== null &&
                activity?.retrievalMetrics.hitRatePct !== undefined
                  ? `${activity.retrievalMetrics.hitRatePct}%`
                  : '—'}
              </span>
            }
            explanation="Reports overall search reliability and average speed across the memory and decision services, and lets you test both interactively. Use the decision query form to score candidate choices or yes/no checks against a short context note, or pick Code AST / Docs & ADRs below to run a read-only search."
            collapsed={Boolean(collapsedPanels['queryBench'])}
            helpOpen={Boolean(openHelpPanels['queryBench'])}
            onToggleCollapse={() => togglePanelCollapsed('queryBench')}
            onToggleHelp={() => togglePanelHelp('queryBench')}
          >
            <div className="p-3.5 space-y-3 text-xs lg:flex-1">
              <div className="grid grid-cols-3 gap-2 pb-2.5 border-b border-[#E5E0D5] dark:border-[#262B36]">
                <div>
                  <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                    Memory Lookups
                  </div>
                  <div className="mt-0.5 font-mono tabular-nums font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                    {activity?.retrievalMetrics.totalMemoryCalls ?? 0}{' '}
                    <span className="font-normal text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                      ({activity?.retrievalMetrics.successfulCalls ?? 0} ok)
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                    Avg Memory Speed
                  </div>
                  <div className="mt-0.5 font-mono tabular-nums font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                    {activity?.retrievalMetrics.avgLookupMs !== null &&
                    activity?.retrievalMetrics.avgLookupMs !== undefined
                      ? `${activity.retrievalMetrics.avgLookupMs}ms`
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                    Decision Calls
                  </div>
                  <div className="mt-0.5 font-mono tabular-nums font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                    {activity?.retrievalMetrics.decisionCalls ?? 0}{' '}
                    <span className="font-normal text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                      {activity?.retrievalMetrics.decisionAvgMs !== null &&
                      activity?.retrievalMetrics.decisionAvgMs !== undefined
                        ? `(${activity.retrievalMetrics.decisionAvgMs}ms)`
                        : ''}
                    </span>
                  </div>
                </div>
              </div>

              {/* Decision Model Query Form */}
              <form onSubmit={handleEvaluateDecision} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-[#1C1917] dark:text-[#ECEEF2]">
                    Decision Query
                  </span>
                  <span className="font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                    {shortModelName(tiers.D || status?.decisionHealth?.model)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={evalType}
                    onChange={(e) => {
                      const next = e.target.value;
                      setEvalType(
                        next === 'score' || next === 'noul' ? next : 'choice'
                      );
                    }}
                    aria-label="Decision evaluation type"
                    className="px-2 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                  >
                    <option value="choice">Choice</option>
                    <option value="score">Score</option>
                    <option value="noul">Yes / No</option>
                  </select>
                  <input
                    type="text"
                    value={evalQuestion}
                    onChange={(e) => setEvalQuestion(e.target.value)}
                    placeholder="Decision question..."
                    aria-label="Decision question"
                    className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                  />
                </div>
                {evalType !== 'noul' && (
                  <input
                    type="text"
                    value={evalOptionsText}
                    onChange={(e) => setEvalOptionsText(e.target.value)}
                    placeholder="Comma-separated options (2 to 20)..."
                    aria-label="Decision candidate options"
                    className="w-full px-2.5 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                  />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={evalState}
                    onChange={(e) => setEvalState(e.target.value)}
                    placeholder="Context or workspace state..."
                    aria-label="Decision context state"
                    className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs font-mono rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                  />
                  <button
                    type="submit"
                    disabled={evalLoading || !evalQuestion.trim()}
                    className="px-3 py-1.5 text-xs font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    {evalLoading ? 'Evaluating...' : 'Evaluate'}
                  </button>
                </div>

                {evalResult && (
                  <div className="p-2.5 rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                        Selected: {evalResult.answer}
                      </span>
                      <span className="font-mono tabular-nums text-[#57534E] dark:text-[#9CA3AF]">
                        {evalResult.model} · {evalResult.durationMs}ms
                      </span>
                    </div>
                    <div className="space-y-1">
                      {evalResult.options.map((opt, idx) => {
                        const prob = evalResult.probabilities[idx] ?? 0;
                        const pct = Math.round(prob * 1000) / 10;
                        return (
                          <div key={`${opt}-${idx}`} className="space-y-0.5">
                            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                              <span
                                className={
                                  idx === evalResult.index
                                    ? 'font-semibold text-[#1C1917] dark:text-[#ECEEF2]'
                                    : 'text-[#57534E] dark:text-[#9CA3AF]'
                                }
                              >
                                {opt}
                              </span>
                              <span className="text-[#57534E] dark:text-[#9CA3AF]">
                                {pct.toFixed(1)}%
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-[2px] bg-[#E5E0D5]/70 dark:bg-[#262B36]">
                              <div
                                style={{ width: `${Math.max(3, Math.round(prob * 100))}%` }}
                                className="h-full rounded-[2px] bg-[#1D4ED8] dark:bg-[#3B82F6]"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </form>

              {/* Read-Only Code / Docs Search Form */}
              <form
                onSubmit={handleMemoryQuery}
                className="pt-3 border-t border-[#E5E0D5] dark:border-[#262B36] space-y-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={memQueryEngine}
                    onChange={(e) =>
                      setMemQueryEngine(e.target.value === 'docs' ? 'docs' : 'code')
                    }
                    aria-label="Memory search engine"
                    className="px-2 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                  >
                    <option value="code">Code AST (codebase-memory)</option>
                    <option value="docs">Docs &amp; ADRs (LadybugDB BM25)</option>
                  </select>
                  <input
                    type="text"
                    value={memQueryInput}
                    onChange={(e) => setMemQueryInput(e.target.value)}
                    placeholder={
                      memQueryEngine === 'code'
                        ? 'Regex symbol pattern (e.g. .*Persona.*)'
                        : 'Doc search phrase (e.g. RLS tenancy)'
                    }
                    className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs font-mono rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                  />
                  <button
                    type="submit"
                    disabled={memQueryLoading}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] whitespace-nowrap shrink-0"
                  >
                    <Search className="w-3 h-3" />
                    <span>{memQueryLoading ? 'Querying...' : 'Query'}</span>
                  </button>
                </div>
                {memQueryOutput !== null && (
                  <pre className="max-h-40 overflow-auto p-2 rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] font-mono text-[11px] text-[#1C1917] dark:text-[#ECEEF2] whitespace-pre-wrap">
                    {typeof memQueryOutput === 'object' &&
                    memQueryOutput !== null &&
                    'text' in memQueryOutput &&
                    typeof (memQueryOutput as { text?: unknown }).text === 'string'
                      ? (memQueryOutput as { text: string }).text
                      : JSON.stringify(memQueryOutput, null, 2)}
                  </pre>
                )}
              </form>
            </div>
          </CollapsibleSectionCard>
        </div>

        {/* Panel 6: Recent Memory & Decision Operations */}
        <CollapsibleSectionCard
          id="panel-recent-ops"
          title="Recent Memory & Decision Operations"
          icon={<Terminal className="w-3.5 h-3.5 text-[#57534E] dark:text-[#9CA3AF] shrink-0" />}
          rightMeta={
            <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
              {activity?.events.length ?? 0} events
            </span>
          }
          explanation="A live chronological activity feed of individual commands handled across all memory and decision services. Each row names the service, the action it ran, the item or workspace it checked, whether it succeeded, how fast it completed in milliseconds, and the timestamp."
          collapsed={Boolean(collapsedPanels['recentOps'])}
          helpOpen={Boolean(openHelpPanels['recentOps'])}
          onToggleCollapse={() => togglePanelCollapsed('recentOps')}
          onToggleHelp={() => togglePanelHelp('recentOps')}
        >
          {(activity?.events.length ?? 0) === 0 ? (
            <div className="py-6 text-center text-xs text-[#57534E] dark:text-[#9CA3AF]">
              No operations recorded yet in this session.
            </div>
          ) : (
            <div className="max-h-60 overflow-y-auto divide-y divide-[#E5E0D5]/70 dark:divide-[#262B36]/70">
              {(activity?.events || []).slice(0, 20).map((ev) => (
                <div
                  key={ev.id}
                  className="px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                      {ev.server}
                    </span>
                    <span className="text-[#D6D3D1] dark:text-[#374151]">·</span>
                    <span className="text-[#1D4ED8] dark:text-[#60A5FA]">{ev.op}</span>
                    <span className="text-[#57534E] dark:text-[#9CA3AF] truncate max-w-[260px]">
                      {ev.target}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-[#57534E] dark:text-[#9CA3AF]">
                    <span
                      className={
                        ev.status === 'ok'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }
                    >
                      {ev.status}
                    </span>
                    <span>{ev.durationMs}ms</span>
                    <span>{formatClock(ev.ts)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CollapsibleSectionCard>
      </div>

      {/* Sub-Tab 2: Architecture Map */}
      <div
        id="mem-subpanel-architecture"
        role="tabpanel"
        aria-labelledby="mem-subtab-architecture"
        hidden={subTab !== 'architecture'}
        className="grid grid-cols-1 lg:grid-cols-12 gap-4"
      >
        <section className="lg:col-span-7 rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-[#1C1917] dark:text-[#ECEEF2] flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" />
              <span>Architecture &amp; Dependency Map</span>
            </h3>
            <span className="font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
              Click any crate to inspect
            </span>
          </div>

          <div className="rounded-md border border-[#E5E0D5] dark:border-[#262B36] overflow-hidden">
            <svg
              viewBox="0 0 620 365"
              className="w-full h-auto block"
              role="img"
              aria-label="ExoNovel crate architecture diagram"
            >
              <defs>
                <marker
                  id="exo-arch-arrow"
                  markerWidth="8"
                  markerHeight="8"
                  refX="6"
                  refY="4"
                  orient="auto"
                >
                  <path d="M0,1 L7,4 L0,7 Z" fill={svgPalette.arrow} />
                </marker>
                <marker
                  id="exo-arch-arrow-active"
                  markerWidth="8"
                  markerHeight="8"
                  refX="6"
                  refY="4"
                  orient="auto"
                >
                  <path d="M0,1 L7,4 L0,7 Z" fill={svgPalette.arrowActive} />
                </marker>
              </defs>

              <rect x="0" y="0" width="620" height="365" fill={svgPalette.panelBg} />

              {/* Layer backdrops */}
              <rect
                x="18"
                y="16"
                width="584"
                height="108"
                rx="8"
                fill={svgPalette.layerBg}
                stroke={svgPalette.layerStroke}
              />
              <text
                x="28"
                y="32"
                fontSize="10"
                fontWeight="600"
                fill={svgPalette.textMuted}
              >
                LAYER 1 · CLIENT WASM &amp; NATIVE AXUM SERVER
              </text>

              <rect
                x="18"
                y="134"
                width="584"
                height="106"
                rx="8"
                fill={svgPalette.layerBg}
                stroke={svgPalette.layerStroke}
              />
              <text
                x="28"
                y="150"
                fontSize="10"
                fontWeight="600"
                fill={svgPalette.textMuted}
              >
                LAYER 2 · SHARED ISOMORPHIC LEPTOS UI &amp; CRDT CORE
              </text>

              <rect
                x="18"
                y="250"
                width="584"
                height="102"
                rx="8"
                fill={svgPalette.layerBg}
                stroke={svgPalette.layerStroke}
              />
              <text
                x="28"
                y="266"
                fontSize="10"
                fontWeight="600"
                fill={svgPalette.textMuted}
              >
                LAYER 3 · AI STUDIO SYNC &amp; MEMORY CONSOLE (ISOLATED FROM PROD BUILD)
              </text>

              {/* Dependency edges */}
              {(graph?.dependsOn || []).map((edge) => {
                const src = crateCoords[edge.from];
                const dst = crateCoords[edge.to];
                if (!src || !dst) return null;
                const activeEdge =
                  selectedCrate === edge.from || selectedCrate === edge.to;
                const x1 = src.x + src.w / 2;
                const y1 = src.y + src.h;
                const x2 = dst.x + dst.w / 2;
                const y2 = dst.y - 3;
                return (
                  <path
                    key={`${edge.from}->${edge.to}`}
                    d={`M ${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={activeEdge ? svgPalette.arrowActive : svgPalette.arrow}
                    strokeWidth={activeEdge ? 2 : 1.3}
                    markerEnd={
                      activeEdge ? 'url(#exo-arch-arrow-active)' : 'url(#exo-arch-arrow)'
                    }
                  />
                );
              })}

              {/* Crate nodes */}
              {(graph?.crates || []).map((c) => {
                const box = crateCoords[c.name];
                if (!box) return null;
                const selected = c.name === selectedCrate;
                return (
                  <g
                    key={c.name}
                    className="cursor-pointer"
                    onClick={() => setSelectedCrate(c.name)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedCrate(c.name);
                      }
                    }}
                  >
                    <rect
                      x={box.x}
                      y={box.y}
                      width={box.w}
                      height={box.h}
                      rx="6"
                      fill={selected ? svgPalette.nodeSelectedBg : svgPalette.nodeBg}
                      stroke={
                        selected ? svgPalette.nodeSelectedStroke : svgPalette.nodeStroke
                      }
                      strokeWidth={selected ? 2 : 1.2}
                    />
                    <text
                      x={box.x + 12}
                      y={box.y + 22}
                      fontSize="12"
                      fontWeight="700"
                      fontFamily="monospace"
                      fill={svgPalette.textPrimary}
                    >
                      {c.name}
                    </text>
                    <text
                      x={box.x + 12}
                      y={box.y + 39}
                      fontSize="10"
                      fill={svgPalette.textMuted}
                    >
                      {c.path} · {c.layer}
                    </text>
                    <text
                      x={box.x + 12}
                      y={box.y + 55}
                      fontSize="10"
                      fontFamily="monospace"
                      fill={svgPalette.textMuted}
                    >
                      {c.astFiles ?? 0} files · {c.astNodes ?? 0} nodes · {c.status}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </section>

        {/* Right: Module Inspector */}
        <section className="lg:col-span-5 rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] p-3.5 space-y-3 text-xs">
          {!activeCrateData ? (
            <div className="py-12 text-center text-[#57534E] dark:text-[#9CA3AF]">
              Select a crate on the diagram to inspect its relationships.
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2 pb-2 border-b border-[#E5E0D5] dark:border-[#262B36]">
                <div>
                  <h3 className="font-mono text-sm font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                    {activeCrateData.crate.name}
                  </h3>
                  <div className="mt-0.5 font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                    {activeCrateData.crate.path} · {activeCrateData.crate.layer} ·{' '}
                    {activeCrateData.crate.status}
                  </div>
                </div>
                <div className="font-mono tabular-nums text-[11px] text-right text-[#57534E] dark:text-[#9CA3AF]">
                  <div>{activeCrateData.crate.astFiles ?? 0} AST files</div>
                  <div>{(activeCrateData.crate.astNodes ?? 0).toLocaleString()} nodes</div>
                </div>
              </div>

              <p className="text-[#57534E] dark:text-[#9CA3AF] leading-relaxed">
                {activeCrateData.crate.responsibility}
              </p>

              <div className="space-y-1.5 pt-2 border-t border-[#E5E0D5] dark:border-[#262B36]">
                <div className="font-medium text-[#1C1917] dark:text-[#ECEEF2] flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5 text-[#57534E] dark:text-[#9CA3AF]" />
                  <span>Workspace Dependencies</span>
                </div>
                <div className="flex flex-wrap gap-3 text-[11px]">
                  <div>
                    <span className="text-[#57534E] dark:text-[#9CA3AF]">Depends on: </span>
                    {activeCrateData.deps.length === 0 ? (
                      <span className="font-mono text-[#57534E] dark:text-[#9CA3AF]">
                        none
                      </span>
                    ) : (
                      activeCrateData.deps.map((d, i) => (
                        <span key={d}>
                          {i > 0 && ', '}
                          <button
                            type="button"
                            onClick={() => setSelectedCrate(d)}
                            className="font-mono text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                          >
                            {d}
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                  <div>
                    <span className="text-[#57534E] dark:text-[#9CA3AF]">Used by: </span>
                    {activeCrateData.usedBy.length === 0 ? (
                      <span className="font-mono text-[#57534E] dark:text-[#9CA3AF]">
                        none
                      </span>
                    ) : (
                      activeCrateData.usedBy.map((u, i) => (
                        <span key={u}>
                          {i > 0 && ', '}
                          <button
                            type="button"
                            onClick={() => setSelectedCrate(u)}
                            className="font-mono text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                          >
                            {u}
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {activeCrateData.upstream.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-[#E5E0D5] dark:border-[#262B36]">
                  <div className="font-medium text-[#1C1917] dark:text-[#ECEEF2]">
                    Upstream Memory Origins ({activeCrateData.upstream.length})
                  </div>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {activeCrateData.upstream.map((up) => (
                      <div key={up.upstream} className="text-[11px]">
                        <div className="font-mono text-[#1D4ED8] dark:text-[#60A5FA] break-all">
                          {up.upstream}
                        </div>
                        <div className="text-[#57534E] dark:text-[#9CA3AF]">{up.summary}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1.5 pt-2 border-t border-[#E5E0D5] dark:border-[#262B36]">
                <div className="font-medium text-[#1C1917] dark:text-[#ECEEF2]">
                  Governing Docs &amp; ADRs ({activeCrateData.governsDocs.length})
                </div>
                {activeCrateData.governsDocs.length === 0 ? (
                  <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                    No direct GOVERNS edges recorded.
                  </div>
                ) : (
                  <div className="space-y-1 max-h-48 overflow-y-auto">
                    {activeCrateData.governsDocs.map((g) => (
                      <button
                        key={g.doc}
                        type="button"
                        onClick={() => void handleOpenDoc(g.doc, { fromArchMap: true })}
                        className="w-full text-left px-2 py-1.5 rounded hover:bg-[#FAF8F4] dark:hover:bg-[#111317] flex items-center justify-between gap-2"
                      >
                        <span className="truncate text-[#1C1917] dark:text-[#ECEEF2]">
                          {g.title || g.doc}
                        </span>
                        <span className="font-mono text-[11px] text-[#1D4ED8] dark:text-[#60A5FA] shrink-0">
                          {g.kind}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Sub-Tab 3: Indexed Docs (100% List <-> 50/50 Inline Split <-> 100% Editor) */}
      <div
        id="mem-subpanel-docs"
        role="tabpanel"
        aria-labelledby="mem-subtab-docs"
        hidden={subTab !== 'docs'}
        className="space-y-3"
      >
        <div
          className={`grid gap-4 items-stretch ${
            openDoc && !docListCollapsed
              ? 'grid-cols-1 lg:grid-cols-2'
              : 'grid-cols-1'
          }`}
        >
          {(!openDoc || !docListCollapsed) && (
            <section
              aria-label="Indexed documentation list"
              className={`rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] flex flex-col overflow-hidden ${
                openDoc ? 'lg:h-[72vh] min-h-[26rem]' : ''
              }`}
            >
              <div className="px-3.5 py-2.5 border-b border-[#E5E0D5] dark:border-[#262B36] flex items-center justify-between gap-2">
                <div className="min-w-0 flex items-center gap-2">
                  <FileText className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />
                  <h2 className="text-xs font-semibold text-[#1C1917] dark:text-[#ECEEF2] whitespace-nowrap">
                    Indexed Docs
                  </h2>
                  <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF] whitespace-nowrap">
                    {filteredDocs.length} / {graph?.docs.length ?? 0}
                  </span>
                </div>
                {openDoc && (
                  <button
                    type="button"
                    onClick={() => setDocListCollapsed(true)}
                    aria-label="Collapse indexed docs list"
                    title="Collapse docs list for full-width reading & editing"
                    className="inline-flex items-center justify-center p-1.5 rounded border border-[#E5E0D5] dark:border-[#262B36] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] hover:bg-[#FAF8F4] dark:hover:bg-[#111317] shrink-0"
                  >
                    <PanelLeftClose className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="p-3.5 pb-2.5 space-y-2.5 border-b border-[#E5E0D5] dark:border-[#262B36]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-[#57534E] dark:text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={docSearch}
                      onChange={(e) => setDocSearch(e.target.value)}
                      placeholder="Filter indexed ADRs, guides, and skills..."
                      aria-label="Filter indexed documentation"
                      className="w-full pl-8 pr-3 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] focus:outline-none focus:ring-1 focus:ring-[#1D4ED8]"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setDocKindFilter('all')}
                      className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap ${
                        docKindFilter === 'all'
                          ? 'bg-[#1D4ED8] text-white'
                          : 'bg-[#FAF8F4] dark:bg-[#111317] text-[#57534E] dark:text-[#9CA3AF] border border-[#E5E0D5] dark:border-[#262B36]'
                      }`}
                    >
                      All ({graph?.docs.length ?? 0})
                    </button>
                    {docKindStats.map((k) => (
                      <button
                        key={k.kind}
                        type="button"
                        onClick={() => setDocKindFilter(k.kind)}
                        className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap ${
                          docKindFilter === k.kind
                            ? 'bg-[#1D4ED8] text-white'
                            : 'bg-[#FAF8F4] dark:bg-[#111317] text-[#57534E] dark:text-[#9CA3AF] border border-[#E5E0D5] dark:border-[#262B36]'
                        }`}
                      >
                        {k.kind} ({k.count})
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div
                className={`divide-y divide-[#E5E0D5] dark:divide-[#262B36] px-2 ${
                  openDoc ? 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden' : ''
                }`}
              >
                {filteredDocs.map((doc) => {
                  const isOpen = openDoc?.path === doc.path;
                  return (
                    <button
                      key={doc.path}
                      type="button"
                      aria-current={isOpen ? 'true' : undefined}
                      onClick={() => void handleOpenDoc(doc.path)}
                      className={`w-full py-2.5 px-2 rounded text-left transition-colors flex flex-wrap items-start justify-between gap-2 ${
                        isOpen
                          ? 'bg-[#EFF6FF] dark:bg-[#1E293B]'
                          : 'hover:bg-[#FAF8F4] dark:hover:bg-[#1E232D]'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-xs font-semibold text-[#1C1917] dark:text-[#ECEEF2] flex items-center gap-1.5">
                          <FileText
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isOpen
                                ? 'text-[#1D4ED8] dark:text-[#93C5FD]'
                                : 'text-[#57534E] dark:text-[#9CA3AF]'
                            }`}
                          />
                          <span className="truncate">{doc.title}</span>
                        </div>
                        <div className="font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF] truncate">
                          {doc.path} · {doc.kind} · {doc.status}
                        </div>
                        {doc.excerpt && (
                          <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF] line-clamp-1">
                            {doc.excerpt}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
                {filteredDocs.length === 0 && (
                  <div className="py-8 text-center text-xs text-[#57534E] dark:text-[#9CA3AF]">
                    No indexed documents match that filter.
                  </div>
                )}
              </div>
            </section>
          )}

          {openDoc && (
            <section
              aria-label={`Document viewer: ${openDoc.path}`}
              className="rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] flex flex-col overflow-hidden lg:h-[72vh] min-h-[28rem]"
            >
              <div className="px-3.5 py-2.5 border-b border-[#E5E0D5] dark:border-[#262B36] flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex items-center gap-2 flex-1">
                  {docListCollapsed && (
                    <button
                      type="button"
                      onClick={() => setDocListCollapsed(false)}
                      aria-label="Expand indexed docs list"
                      title="Show indexed docs list (50/50 split)"
                      className="inline-flex items-center justify-center p-1.5 rounded border border-[#E5E0D5] dark:border-[#262B36] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] hover:bg-[#FAF8F4] dark:hover:bg-[#111317] shrink-0"
                    >
                      <PanelLeftOpen className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <BookOpen className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />
                  <span className="font-mono text-xs font-semibold text-[#1C1917] dark:text-[#ECEEF2] truncate">
                    {openDoc.path}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF] shrink-0">
                    {(openDoc.sizeBytes / 1024).toFixed(1)} KB
                  </span>
                  {isDocDirty && (
                    <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap shrink-0">
                      · Unsaved
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <div
                    role="group"
                    aria-label="Document view mode"
                    className="inline-flex items-center p-0.5 rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317]"
                  >
                    {(
                      [
                        { id: 'rendered', label: 'Rendered', icon: Eye },
                        { id: 'raw', label: 'Raw', icon: FileCode },
                        { id: 'edit', label: 'Edit', icon: Edit3 },
                      ] as const
                    ).map((item) => {
                      const Icon = item.icon;
                      const active = docMode === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setDocMode(item.id)}
                          className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-[#FFFFFF] dark:bg-[#262B36] text-[#1C1917] dark:text-[#ECEEF2] shadow-xs'
                              : 'text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2]'
                          }`}
                        >
                          <Icon className="w-3 h-3" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {docMode === 'edit' && (
                    <>
                      <button
                        type="button"
                        disabled={!isDocDirty || savingDoc}
                        onClick={() => {
                          setDocDraft(openDoc.content);
                          setDocSaveNotice(null);
                          setDocSaveError(null);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-[#E5E0D5] dark:border-[#262B36] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#FAF8F4] dark:hover:bg-[#111317] disabled:opacity-40 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Discard</span>
                      </button>
                      <button
                        type="button"
                        disabled={!isDocDirty || savingDoc}
                        onClick={() => void handleSaveDoc()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white disabled:opacity-40 whitespace-nowrap"
                      >
                        <Save className="w-3 h-3" />
                        <span>{savingDoc ? 'Saving...' : 'Save & Sync'}</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={handleRequestCloseDoc}
                    aria-label="Collapse document editor"
                    title="Collapse editor and restore full-width docs list"
                    className="inline-flex items-center justify-center p-1.5 rounded border border-[#E5E0D5] dark:border-[#262B36] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] hover:bg-[#FAF8F4] dark:hover:bg-[#111317] shrink-0"
                  >
                    <PanelRightClose className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {pendingDocAction && (
                <div className="px-3.5 py-2 border-b border-amber-300 dark:border-amber-700/50 bg-amber-50 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
                  <span>Unsaved edits in {openDoc.path}.</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleSaveDoc(pendingDocAction)}
                      className="px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-medium whitespace-nowrap"
                    >
                      {pendingDocAction.type === 'close' ? 'Save & Close' : 'Save & Switch'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const act = pendingDocAction;
                        setPendingDocAction(null);
                        if (act.type === 'close') {
                          setDocListCollapsed(false);
                          setOpenDoc(null);
                        } else {
                          void loadDocImmediate(act.path);
                        }
                      }}
                      className="px-2.5 py-1 rounded border border-amber-400/60 hover:bg-amber-100 dark:hover:bg-amber-900/40 whitespace-nowrap"
                    >
                      {pendingDocAction.type === 'close' ? 'Discard & Close' : 'Discard & Switch'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDocAction(null)}
                      className="px-2 py-1 text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] whitespace-nowrap"
                    >
                      Stay
                    </button>
                  </div>
                </div>
              )}

              {docSaveNotice && (
                <div className="px-3.5 py-2 border-b border-emerald-300 dark:border-emerald-800/50 bg-emerald-50 dark:bg-emerald-950/30 flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-300">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>{docSaveNotice}</span>
                </div>
              )}

              {docSaveError && (
                <div className="px-3.5 py-2 border-b border-red-300 dark:border-red-800/50 bg-red-50 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-300">
                  {docSaveError}
                </div>
              )}

              <div className="p-4 flex-1 overflow-y-auto min-h-0 flex flex-col">
                {loadingDoc ? (
                  <p className="text-xs text-[#57534E] dark:text-[#9CA3AF]">
                    Loading document...
                  </p>
                ) : docMode === 'edit' ? (
                  <div className="space-y-2 flex-1 flex flex-col min-h-0">
                    <textarea
                      value={docDraft}
                      onChange={(e) => {
                        setDocDraft(e.target.value);
                        setDocSaveNotice(null);
                      }}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                          e.preventDefault();
                          if (isDocDirty && !savingDoc) void handleSaveDoc();
                        }
                      }}
                      spellCheck={false}
                      aria-label={`Edit ${openDoc.path}`}
                      className="w-full flex-1 min-h-[20rem] p-3.5 rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-xs font-mono text-[#1C1917] dark:text-[#ECEEF2] leading-relaxed focus:outline-none focus:border-[#1D4ED8] resize-none"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#57534E] dark:text-[#9CA3AF] tabular-nums shrink-0">
                      <span>
                        Saving updates workspace file, LadybugDB graph, Codebase AST, and Sync Console changes.
                      </span>
                      <span>{docDraft.split('\n').length} lines · Ctrl/Cmd+S to save</span>
                    </div>
                  </div>
                ) : docMode === 'raw' ? (
                  <pre className="font-mono text-xs leading-relaxed text-[#1C1917] dark:text-[#ECEEF2] whitespace-pre-wrap">
                    {openDoc.content}
                  </pre>
                ) : (
                  <MarkdownViewer
                    content={openDoc.content}
                    docPath={openDoc.path}
                    onNavigateDoc={(nextPath) =>
                      void handleOpenDoc(nextPath, { fromViewer: true })
                    }
                    authFetch={authFetch}
                  />
                )}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Sub-Tab 4: Lessons & Cross-Account Sync */}
      <div
        id="mem-subpanel-lessons"
        role="tabpanel"
        aria-labelledby="mem-subtab-lessons"
        hidden={subTab !== 'lessons'}
        className="space-y-4"
      >
        <section className="rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] p-3.5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-[#1C1917] dark:text-[#ECEEF2] flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                <span>Cross-Account LadybugDB Lesson Persistence</span>
              </h2>
              <p className="mt-0.5 text-[#57534E] dark:text-[#9CA3AF]">
                Lessons synchronize automatically between{' '}
                <code className="font-mono">Neon sync_console.memory_lessons</code>,{' '}
                <code className="font-mono">docs/memory-lessons.json</code>, and local{' '}
                <code className="font-mono">LadybugDB :3177</code> so every AI Studio account
                inherits verified guardrails without relying only on manual Git pushes.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleLessonSync()}
              disabled={lessonSyncing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${lessonSyncing ? 'animate-spin' : ''}`}
              />
              <span>
                {lessonSyncing ? 'Syncing...' : 'Sync Neon <-> Git <-> LadybugDB'}
              </span>
            </button>
          </div>

          <form
            onSubmit={handleCreateLesson}
            className="pt-3 border-t border-[#E5E0D5] dark:border-[#262B36] space-y-2.5"
          >
            <div className="font-medium text-[#1C1917] dark:text-[#ECEEF2] flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5" />
              <span>Record New Guardrail / Operational Lesson</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={newLessonId}
                onChange={(e) => setNewLessonId(e.target.value)}
                placeholder="lesson-id (e.g. neon-pool-timeout)"
                className="px-2.5 py-1.5 text-xs font-mono rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
              />
              <input
                type="text"
                required
                value={newLessonCategory}
                onChange={(e) => setNewLessonCategory(e.target.value)}
                placeholder="category (e.g. ci-cd, auth, db)"
                className="px-2.5 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
              />
              <select
                value={newLessonStatus}
                onChange={(e) => setNewLessonStatus(e.target.value)}
                aria-label="Lesson status"
                className="px-2.5 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
              >
                <option value="verified">verified</option>
                <option value="active">active</option>
                <option value="fixed">fixed</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                required
                value={newLessonSummary}
                onChange={(e) => setNewLessonSummary(e.target.value)}
                placeholder="Concise, actionable engineering lesson that prevents repeating this mistake..."
                className="flex-1 min-w-[240px] px-2.5 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
              />
              <button
                type="submit"
                disabled={savingLesson || !newLessonId.trim() || !newLessonSummary.trim()}
                className="px-3 py-1.5 text-xs font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {savingLesson ? 'Saving...' : 'Save Across Accounts'}
              </button>
            </div>
          </form>
        </section>

        <section className="rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
              Persisted Lessons ({filteredLessons.length})
            </h3>
            <input
              type="text"
              value={lessonFilter}
              onChange={(e) => setLessonFilter(e.target.value)}
              placeholder="Filter lessons..."
              aria-label="Filter persisted lessons"
              className="px-2.5 py-1 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
            />
          </div>

          <div className="divide-y divide-[#E5E0D5] dark:divide-[#262B36]">
            {filteredLessons.map((lesson) => (
              <div key={lesson.id} className="py-2.5 space-y-1 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                    {lesson.id}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                    {lesson.category} · {lesson.status} · {lesson.created_at}
                  </span>
                </div>
                <p className="text-[#57534E] dark:text-[#9CA3AF] leading-relaxed">
                  {lesson.summary}
                </p>
              </div>
            ))}
            {filteredLessons.length === 0 && (
              <div className="py-6 text-center text-xs text-[#57534E] dark:text-[#9CA3AF]">
                No lessons match that query.
              </div>
            )}
          </div>
        </section>
      </div>

    </div>
  );
}
