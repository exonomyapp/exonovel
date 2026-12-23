import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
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
  ExternalLink,
  Eye,
  FileCode,
  FileText,
  GitBranch,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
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
import { readJsonSafe, tryReadJsonSafe } from '../lib/safeJson';
import {
  computeFilteredDocKindStats,
  filterDocsBySearch,
} from '../lib/docKindStats';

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

export interface MemoryToolBrandInfo {
  brand: string;
  version: string | null;
  detail?: string;
}

export interface MemoryToolVersions {
  docsGraph: MemoryToolBrandInfo;
  symbolGraph: MemoryToolBrandInfo;
  decisionClassifier: MemoryToolBrandInfo;
  codingCli: MemoryToolBrandInfo;
  lessonsDb: MemoryToolBrandInfo;
  dbosSdk?: MemoryToolBrandInfo;
}

export interface ToolUpgradeRecord {
  toolKey: string;
  displayName: string;
  ecosystem: string;
  installedVersion: string | null;
  installedDate: string | null;
  installedCommit: string | null;
  latestVersion: string | null;
  latestDate: string | null;
  latestCommit: string | null;
  releaseUrl: string | null;
  releaseTitle: string | null;
  releasePublishedAt: string | null;
  releaseNews: string | null;
  upgradeAvailable: boolean;
  checkedAt: string | null;
}

export interface ToolUpgradeProposalRecord {
  proposalId: string;
  toolKey: string;
  displayName: string;
  fromVersion: string | null;
  toVersion: string;
  triggerKind: string;
  title: string;
  summary: string;
  releaseUrl: string | null;
  adrPath?: string | null;
  status: 'open' | 'accepted' | 'dismissed';
  createdAt: string;
  updatedAt: string;
}

export interface ToolMonitorStatusPayload {
  ok: boolean;
  tools: ToolUpgradeRecord[];
  proposals: ToolUpgradeProposalRecord[];
  openProposalCount: number;
  upgradeAvailableCount: number;
  lastScanAt: string | null;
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
  toolVersions?: MemoryToolVersions;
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
  hasImages?: boolean;
  imageCount?: number;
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
  toolBrand?: string | null;
  toolVersion?: string | null;
}

export interface McpServerActivity {
  name: string;
  operationalLabel?: string;
  shortLabel?: string;
  brandName?: string;
  brandVersion?: string | null;
  hoverTooltip?: string;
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
  timeWindow?: SyncConsoleTimeWindow;
  sinceIso?: string | null;
  servers: McpServerActivity[];
  events: McpActivityEvent[];
  codebaseStats: CodebaseRepoStats[];
  moduleCoverage: ModuleCoverageItem[];
  retrievalMetrics: RetrievalMetrics;
  decisionHealth: DecisionModelState | null;
  toolVersions?: MemoryToolVersions;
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

export interface SessionEventRecord {
  id: number;
  eventId: string;
  workflowId: string | null;
  authorEmail: string;
  sessionId: string;
  actionType: string;
  title: string;
  summary: string;
  filesChanged: string[];
  status: 'completed' | 'in_progress' | 'blocked' | 'failed';
  metadata: Record<string, unknown>;
  createdAt: string;
  dbosWorkflowStatus?: string | null;
  dbosExecutorId?: string | null;
}

export interface SessionSqlPreset {
  id: string;
  label: string;
  description: string;
  sql: string;
}

export interface SessionSqlQueryResult {
  ok: boolean;
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  page: number;
  pageSize: number;
  totalRows: number;
  totalPages: number;
  durationMs: number;
  sql: string;
}

export interface SessionEventsRuntimeStatus {
  dbosInitialized: boolean;
  dbosSdkVersion: string;
  unpooledConfigured: boolean;
  connectionSource: string;
  dbHost: string | null;
  dbName: string | null;
  schemaReady: boolean;
  dbosWorkflowTableReady: boolean;
  lastError: string | null;
}

export interface FileLeaseRecord {
  filePath: string;
  ownerEmail: string;
  sessionId: string;
  reason: string;
  workflowId: string | null;
  acquiredAt: string;
  expiresAt: string;
}

type MemorySubTab = 'activity' | 'architecture' | 'docs' | 'lessons' | 'sessions';
export type SyncConsoleTimeWindow = '1h' | '24h' | '7d' | '30d' | 'all';
export const TIME_WINDOW_BLOCK_KEYS = [
  'services',
  'latency',
  'recentOps',
  'toolProposals',
  'sessionEvents',
] as const;
export type SyncConsoleTimeWindowBlock = (typeof TIME_WINDOW_BLOCK_KEYS)[number];
export type SyncConsoleTimeWindowsMap = Record<SyncConsoleTimeWindowBlock, SyncConsoleTimeWindow>;
export type SyncConsoleDocMode = 'rendered' | 'raw' | 'edit';

export const DEFAULT_TIME_WINDOWS: SyncConsoleTimeWindowsMap = {
  services: 'all',
  latency: 'all',
  recentOps: 'all',
  toolProposals: 'all',
  sessionEvents: 'all',
};

function clampDocSplitPct(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 50;
  return Math.max(25, Math.min(75, Math.round(num)));
}

const TIME_WINDOW_OPTIONS: Array<{ id: SyncConsoleTimeWindow; label: string }> = [
  { id: '1h', label: '1h' },
  { id: '24h', label: '24h' },
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
  { id: 'all', label: 'All' },
];

function sanitizeTimeWindow(raw: unknown): SyncConsoleTimeWindow {
  if (raw === '1h' || raw === '24h' || raw === '7d' || raw === '30d' || raw === 'all') {
    return raw;
  }
  return 'all';
}

export function sanitizeTimeWindowsMap(raw: unknown): SyncConsoleTimeWindowsMap {
  const out: SyncConsoleTimeWindowsMap = { ...DEFAULT_TIME_WINDOWS };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const src = raw as Record<string, unknown>;
    for (const key of TIME_WINDOW_BLOCK_KEYS) {
      if (key in src) {
        out[key] = sanitizeTimeWindow(src[key]);
      }
    }
  }
  return out;
}

function resolveTimeWindowSinceMs(win: SyncConsoleTimeWindow): number | null {
  const now = Date.now();
  if (win === '1h') return now - 60 * 60 * 1000;
  if (win === '24h') return now - 24 * 60 * 60 * 1000;
  if (win === '7d') return now - 7 * 24 * 60 * 60 * 1000;
  if (win === '30d') return now - 30 * 24 * 60 * 60 * 1000;
  return null;
}

function filterEventsByTimeWindow(
  events: McpActivityEvent[],
  win: SyncConsoleTimeWindow
): McpActivityEvent[] {
  const sinceMs = resolveTimeWindowSinceMs(win);
  if (!sinceMs) return events;
  return events.filter((ev) => {
    const ts = Date.parse(ev.ts || '');
    return !Number.isNaN(ts) && ts >= sinceMs;
  });
}

function TimeWindowSwitch({
  value,
  onChange,
  label,
}: {
  value: SyncConsoleTimeWindow;
  onChange: (next: SyncConsoleTimeWindow) => void;
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
      className="inline-flex items-center p-0.5 rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] shrink-0"
    >
      {TIME_WINDOW_OPTIONS.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.id)}
            className={`px-1.5 py-0.5 text-[10px] font-mono leading-none rounded transition-colors whitespace-nowrap shrink-0 ${
              active
                ? 'bg-[#FFFFFF] dark:bg-[#262B36] text-[#1D4ED8] dark:text-[#60A5FA] font-semibold shadow-xs'
                : 'text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function formatToolDateAndCommit(
  dateStr?: string | null,
  commitStr?: string | null
): string {
  let formattedDate = '—';
  if (dateStr) {
    const parsed = Date.parse(dateStr);
    formattedDate = Number.isNaN(parsed)
      ? dateStr.slice(0, 10)
      : new Date(parsed).toISOString().slice(0, 10);
  }
  return commitStr ? `${formattedDate} (${commitStr})` : formattedDate;
}

export interface IndexedDocPrefs {
  memSubTab?: MemorySubTab;
  memTimeWindows?: Partial<SyncConsoleTimeWindowsMap>;
  memExpandedServers?: Record<string, boolean>;
  memExpandedSessionEvents?: Record<string, boolean>;
  indexedDocPath: string | null;
  indexedDocSearch: string;
  indexedDocKind: string;
  indexedDocPaneOpen: boolean;
  indexedDocListCollapsed?: boolean;
  indexedDocMode?: SyncConsoleDocMode;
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
}

interface MemoryToolingPanelProps {
  visible: boolean;
  darkMode: boolean;
  refreshTrigger: number;
  getToken: () => Promise<string | null>;
  onUnauthorized: () => void;
  uiPrefsLoaded: boolean;
  indexedDocPrefs: IndexedDocPrefs;
  onPatchIndexedDocPrefs: (patch: Partial<IndexedDocPrefs>) => void;
  section?: 'memory' | 'providers';
  onOpenProvidersTab?: () => void;
}

function formatClock(ts?: string | null, opts?: { seconds?: boolean }): string {
  if (!ts) return '—';
  const parsed = Date.parse(ts);
  if (Number.isNaN(parsed)) {
    return opts?.seconds ? ts.slice(11, 19) || ts : ts.slice(11, 16) || ts;
  }
  return new Date(parsed).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    ...(opts?.seconds ? { second: '2-digit' } : {}),
    hour12: false,
  });
}

function shortModelName(model?: string): string {
  if (!model) return '—';
  return model.replace(/^opencode\//, '');
}

const HEALTHY_OP_STATUSES = new Set([
  'ok',
  'indexed',
  'success',
  'succeeded',
  'ready',
  'healthy',
  'pass',
  'passed',
  'completed',
  'done',
  'cached',
]);

const FAILED_OP_STATUSES = new Set([
  'error',
  'err',
  'fail',
  'failed',
  'failure',
  'timeout',
  'timed_out',
  'denied',
  'rejected',
  'fatal',
  'critical',
  'crash',
  'crashed',
  'unavailable',
  'aborted',
]);

export function isHealthyOpStatus(status?: string | null): boolean {
  return HEALTHY_OP_STATUSES.has((status || '').trim().toLowerCase());
}

export function isFailedOpStatus(status?: string | null): boolean {
  const normalized = (status || '').trim().toLowerCase();
  if (!normalized) return false;
  return FAILED_OP_STATUSES.has(normalized) || (!isHealthyOpStatus(normalized) && normalized.includes('err'));
}

export function getOpStatusToneClass(status?: string | null): string {
  if (isFailedOpStatus(status)) {
    return 'text-red-700 dark:text-red-400';
  }
  if (isHealthyOpStatus(status)) {
    return 'text-emerald-700 dark:text-emerald-400';
  }
  return 'text-[#57534E] dark:text-[#9CA3AF]';
}

export function buildOpHeaderPreview(target?: string | null, detail?: string | null): string {
  const cleanTarget = (target || '').replace(/\s+/g, ' ').trim();
  const cleanDetail = (detail || '').replace(/\s+/g, ' ').trim();
  if (cleanTarget && cleanDetail && cleanDetail !== cleanTarget) {
    return `${cleanTarget} - ${cleanDetail}`;
  }
  return cleanTarget || cleanDetail || '—';
}

function resolveEngineDisplay(
  serverKey: string,
  toolVersions?: MemoryToolVersions,
  servers?: McpServerActivity[]
): {
  operationalLabel: string;
  shortLabel: string;
  brand: string;
  version: string | null;
  tooltip: string;
} {
  const matched = servers?.find((s) => s.name === serverKey);
  if (serverKey === 'ladybug-memory') {
    const brand = matched?.brandName || toolVersions?.docsGraph.brand || 'LadybugDB';
    const version = matched?.brandVersion ?? toolVersions?.docsGraph.version ?? null;
    return {
      operationalLabel: matched?.operationalLabel || 'Architecture & Docs Graph',
      shortLabel: matched?.shortLabel || 'docs-graph',
      brand,
      version,
      tooltip: `${brand}${version ? ` ${version}` : ''}`,
    };
  }
  if (serverKey === 'decision-model') {
    const brand =
      matched?.brandName ||
      toolVersions?.decisionClassifier.brand ||
      'SupersonicLabs/Julia-1-ONNX';
    const version = matched?.brandVersion ?? toolVersions?.decisionClassifier.version ?? null;
    const runtimeLabel = version ? `ONNX Runtime ${version}` : 'ONNX Runtime';
    return {
      operationalLabel: matched?.operationalLabel || 'Decision Classifier',
      shortLabel: matched?.shortLabel || 'decision',
      brand,
      version: runtimeLabel,
      tooltip: `${brand} · ${runtimeLabel}`,
    };
  }
  if (serverKey === 'opencode') {
    const brand = toolVersions?.codingCli.brand || 'OpenCode';
    const version = toolVersions?.codingCli.version ?? null;
    return {
      operationalLabel: 'Coding Subagent CLI',
      shortLabel: 'coding-cli',
      brand,
      version,
      tooltip: `${brand}${version ? ` ${version}` : ''}`,
    };
  }
  const brand = matched?.brandName || toolVersions?.symbolGraph.brand || 'codebase-memory-mcp';
  const version = matched?.brandVersion ?? toolVersions?.symbolGraph.version ?? null;
  return {
    operationalLabel: matched?.operationalLabel || 'Source Symbol Graph',
    shortLabel: matched?.shortLabel || 'symbol-graph',
    brand,
    version,
    tooltip: `${brand}${version ? ` ${version}` : ''}`,
  };
}

export function OperationalBrandLabel({
  label,
  brand,
  version,
  detail,
  align = 'center',
  placement = 'top',
  className = '',
}: {
  label: string;
  brand: string;
  version?: string | null;
  detail?: string;
  align?: 'left' | 'center' | 'right';
  placement?: 'top' | 'bottom';
  className?: string;
}) {
  const tooltipId = useId();
  const [dismissed, setDismissed] = useState(false);
  const badgeText = [brand, version || null, detail || null].filter(Boolean).join(' · ');
  const posClass =
    align === 'right'
      ? 'right-0'
      : align === 'left'
        ? 'left-0'
        : 'left-1/2 -translate-x-1/2';
  const vertClass = placement === 'bottom' ? 'top-full mt-1.5' : 'bottom-full mb-1.5';
  const visibilityClass = dismissed
    ? 'opacity-0 pointer-events-none'
    : 'opacity-0 pointer-events-none group-hover/brand:opacity-100 group-hover/brand:pointer-events-auto group-focus-within/brand:opacity-100 group-focus-within/brand:pointer-events-auto';
  return (
    <span
      className={`relative inline-block group/brand align-baseline cursor-help border-b border-dotted border-[#A8A29E]/80 dark:border-[#6B7280]/80 ${className}`}
      tabIndex={0}
      aria-describedby={tooltipId}
      onMouseEnter={() => {
        if (dismissed) setDismissed(false);
      }}
      onFocus={() => {
        if (dismissed) setDismissed(false);
      }}
      onBlur={() => setDismissed(false)}
      onMouseLeave={() => setDismissed(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          setDismissed(true);
        }
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <span>{label}</span>
      <span
        id={tooltipId}
        role="tooltip"
        className={`${visibilityClass} transition-opacity duration-100 absolute ${posClass} ${vertClass} z-50 whitespace-nowrap px-2 py-1 rounded text-[11px] font-mono shadow-md bg-[#1C1917] text-[#FAF8F4] dark:bg-[#0B0D12] dark:text-[#ECEEF2] border border-[#374151]`}
      >
        {badgeText}
      </span>
    </span>
  );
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
  headingLevel?: 'h2' | 'h3';
  titleClassName?: string;
  leftAction?: ReactNode;
  icon?: ReactNode;
  rightMeta?: ReactNode;
  explanation: string;
  collapsed: boolean;
  helpOpen: boolean;
  onToggleCollapse: () => void;
  onToggleHelp: () => void;
  layoutBreakpoint?: 'md' | 'lg';
  className?: string;
  expandedClassName?: string;
  children: ReactNode;
}

export function CollapsibleSectionCard({
  id,
  title,
  headingLevel = 'h3',
  titleClassName = 'text-xs font-semibold text-[#1C1917] dark:text-[#ECEEF2]',
  leftAction,
  icon,
  rightMeta,
  explanation,
  collapsed,
  helpOpen,
  onToggleCollapse,
  onToggleHelp,
  layoutBreakpoint = 'lg',
  className = '',
  expandedClassName = '',
  children,
}: CollapsibleSectionCardProps) {
  const showDivider = helpOpen || !collapsed;
  const HeadingTag = headingLevel;
  const selfStartClass = layoutBreakpoint === 'md' ? 'md:self-start' : 'lg:self-start';
  const expandedLayoutClass =
    layoutBreakpoint === 'md'
      ? `${expandedClassName || 'md:h-full'} md:flex md:flex-col`
      : `${expandedClassName || 'lg:h-full'} lg:flex lg:flex-col`;
  const bodyFlexClass =
    layoutBreakpoint === 'md'
      ? 'min-w-0 flex-1 flex flex-col min-h-0'
      : 'min-w-0 lg:flex-1 lg:flex lg:flex-col';
  return (
    <section
      id={id}
      className={`min-w-0 rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] overflow-visible ${
        collapsed ? selfStartClass : expandedLayoutClass
      } ${className}`}
    >
      <div
        className={`relative px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 rounded-t-lg hover:bg-[#FAF8F4]/70 dark:hover:bg-[#111317]/60 transition-colors ${
          showDivider ? 'border-b border-[#E5E0D5] dark:border-[#262B36]' : 'rounded-b-lg'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {leftAction && (
            <div
              className="relative z-10 shrink-0 flex items-center"
              onClick={(e) => e.stopPropagation()}
            >
              {leftAction}
            </div>
          )}
          {icon}
          <HeadingTag className="min-w-0 flex items-center">
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-controls={`${id}-body`}
              className={`text-left truncate cursor-pointer focus:outline-none focus-visible:underline after:content-[''] after:absolute after:inset-0 ${titleClassName}`}
            >
              {title}
            </button>
          </HeadingTag>
          <button
            type="button"
            onClick={onToggleHelp}
            aria-expanded={helpOpen}
            aria-controls={`${id}-help`}
            aria-label={
              helpOpen ? `Hide explanation for ${title}` : `Show explanation for ${title}`
            }
            title={helpOpen ? 'Hide details' : 'Section details'}
            className="relative z-10 inline-flex items-center justify-center w-5 h-5 rounded border border-transparent hover:border-[#E5E0D5] dark:hover:border-[#262B36] hover:bg-[#FAF8F4] dark:hover:bg-[#111317] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] transition-colors shrink-0"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                helpOpen ? 'rotate-180 text-[#1D4ED8] dark:text-[#60A5FA]' : ''
              }`}
            />
          </button>
        </div>

        {rightMeta && <div className="relative z-10 min-w-0 max-w-full shrink-0">{rightMeta}</div>}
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
        <div id={`${id}-body`} className={bodyFlexClass}>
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
  uiPrefsLoaded,
  indexedDocPrefs,
  onPatchIndexedDocPrefs,
  section = 'memory',
  onOpenProvidersTab,
}: MemoryToolingPanelProps) {
  const [subTab, setSubTab] = useState<MemorySubTab>(indexedDocPrefs.memSubTab || 'activity');
  const [blockWindows, setBlockWindows] = useState<SyncConsoleTimeWindowsMap>(() =>
    sanitizeTimeWindowsMap(indexedDocPrefs.memTimeWindows)
  );
  const [status, setStatus] = useState<MemoryStatusSnapshot | null>(null);
  const [graph, setGraph] = useState<MemoryGraphPayload | null>(null);
  const [activity, setActivity] = useState<MemoryActivityPayload | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [expandedServers, setExpandedServers] = useState<Record<string, boolean>>({
    'ladybug-memory': false,
    'codebase-memory': false,
    'decision-model': false,
    ...(indexedDocPrefs.memExpandedServers || {}),
  });
  const [expandedOpEvents, setExpandedOpEvents] = useState<Record<string, boolean>>({});
  const opHistoryBaseId = useId();
  const [selectedCrate, setSelectedCrate] = useState<string>(
    indexedDocPrefs.memSelectedCrate || ''
  );

  // Docs & Search state (persisted via Neon sync_console.settings)
  const [docSearch, setDocSearch] = useState(indexedDocPrefs.indexedDocSearch);
  const [docKindFilter, setDocKindFilter] = useState<string>(
    indexedDocPrefs.indexedDocKind || 'all'
  );
  const [selectedDocPath, setSelectedDocPath] = useState<string | null>(
    indexedDocPrefs.indexedDocPath
  );
  const [docPaneOpen, setDocPaneOpen] = useState<boolean>(
    indexedDocPrefs.indexedDocPaneOpen
  );
  const [docListCollapsed, setDocListCollapsed] = useState<boolean>(
    Boolean(indexedDocPrefs.indexedDocListCollapsed)
  );
  const [docSplitPct, setDocSplitPct] = useState<number>(() =>
    clampDocSplitPct(indexedDocPrefs.indexedDocSplitPct)
  );
  const docSplitPctRef = useRef<number>(docSplitPct);
  const docsSplitContainerRef = useRef<HTMLDivElement | null>(null);
  const subTabRefs = useRef<Partial<Record<MemorySubTab, HTMLButtonElement | null>>>({});
  const [draggingDocSplit, setDraggingDocSplit] = useState(false);
  const [openDoc, setOpenDoc] = useState<{
    path: string;
    content: string;
    sizeBytes: number;
  } | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [docMode, setDocMode] = useState<SyncConsoleDocMode>(
    indexedDocPrefs.indexedDocMode || 'rendered'
  );
  const [docDraft, setDocDraft] = useState('');
  const [savingDoc, setSavingDoc] = useState(false);
  const [docSaveNotice, setDocSaveNotice] = useState<string | null>(null);
  const [docSaveError, setDocSaveError] = useState<string | null>(null);
  const [pendingDocAction, setPendingDocAction] = useState<
    { type: 'switch'; path: string; openPane?: boolean } | { type: 'close' } | null
  >(null);
  const hydratedPrefsRef = useRef(false);
  const docSearchTimerRef = useRef<number | null>(null);
  const inFlightDocPathRef = useRef<string | null>(null);

  // Persisted collapsible card bodies & per-label explanation toggles
  const [collapsedPanels, setCollapsedPanels] = useState<Record<string, boolean>>(
    indexedDocPrefs.collapsedPanels || {}
  );
  const [openHelpPanels, setOpenHelpPanels] = useState<Record<string, boolean>>(
    indexedDocPrefs.openHelpPanels || {}
  );
  const [showDbosErrorDetail, setShowDbosErrorDetail] = useState(false);
  const togglePanelCollapsed = useCallback(
    (panelId: string) => {
      const nextVal = !collapsedPanels[panelId];
      setCollapsedPanels((prev) => ({ ...prev, [panelId]: nextVal }));
      onPatchIndexedDocPrefs({ collapsedPanels: { [panelId]: nextVal } });
    },
    [collapsedPanels, onPatchIndexedDocPrefs]
  );
  const togglePanelHelp = useCallback(
    (panelId: string) => {
      const nextVal = !openHelpPanels[panelId];
      setOpenHelpPanels((prev) => ({ ...prev, [panelId]: nextVal }));
      onPatchIndexedDocPrefs({ openHelpPanels: { [panelId]: nextVal } });
    },
    [openHelpPanels, onPatchIndexedDocPrefs]
  );

  const selectSubTab = useCallback(
    (next: MemorySubTab) => {
      setSubTab(next);
      onPatchIndexedDocPrefs({ memSubTab: next });
    },
    [onPatchIndexedDocPrefs]
  );

  const selectBlockTimeWindow = useCallback(
    (block: SyncConsoleTimeWindowBlock, next: SyncConsoleTimeWindow) => {
      setBlockWindows((prev) => {
        const updated = { ...prev, [block]: next };
        onPatchIndexedDocPrefs({ memTimeWindows: updated });
        return updated;
      });
    },
    [onPatchIndexedDocPrefs]
  );

  const toggleServerExpanded = useCallback(
    (serverName: string) => {
      setExpandedServers((prev) => {
        const next = { ...prev, [serverName]: !prev[serverName] };
        onPatchIndexedDocPrefs({ memExpandedServers: next });
        return next;
      });
    },
    [onPatchIndexedDocPrefs]
  );

  const selectCrate = useCallback(
    (crateName: string) => {
      setSelectedCrate(crateName);
      onPatchIndexedDocPrefs({ memSelectedCrate: crateName });
    },
    [onPatchIndexedDocPrefs]
  );

  const updateDocListCollapsed = useCallback(
    (collapsed: boolean) => {
      setDocListCollapsed(collapsed);
      onPatchIndexedDocPrefs({ indexedDocListCollapsed: collapsed });
    },
    [onPatchIndexedDocPrefs]
  );

  const selectDocMode = useCallback(
    (nextMode: SyncConsoleDocMode) => {
      setDocMode(nextMode);
      onPatchIndexedDocPrefs({ indexedDocMode: nextMode });
    },
    [onPatchIndexedDocPrefs]
  );

  // Decision & read-only memory query bench state
  const [evalType, setEvalType] = useState<'choice' | 'score' | 'noul'>('choice');
  const [evalQuestion, setEvalQuestion] = useState(
    'Does this change require a SQL schema migration?'
  );
  const [evalOptionsText, setEvalOptionsText] = useState(
    'Migration required, No migration needed'
  );
  const [evalState, setEvalState] = useState(
    'Modified Leptos UI state in crates/app; no changes to crates/server/src/db.rs.'
  );
  const [evalLoading, setEvalLoading] = useState(false);
  const [evalResult, setEvalResult] = useState<DecisionEvalResult | null>(null);

  const [memQueryEngine, setMemQueryEngine] = useState<'code' | 'docs'>(
    indexedDocPrefs.memQueryEngine || 'code'
  );
  const [memQueryInput, setMemQueryInput] = useState(
    indexedDocPrefs.memQueryInput ?? '.*Sync.*'
  );
  const [memQueryLoading, setMemQueryLoading] = useState(false);
  const [memQueryOpen, setMemQueryOpen] = useState<boolean>(
    Boolean(indexedDocPrefs.memQueryOpen)
  );
  const [memQueryOutput, setMemQueryOutput] = useState<unknown>(
    indexedDocPrefs.memQueryResultText ? { text: indexedDocPrefs.memQueryResultText } : null
  );

  // Architecture diagram adaptive container height (expands vertically into available parent space on lg+)
  const archWrapRef = useRef<HTMLDivElement | null>(null);
  const [archMapHeight, setArchMapHeight] = useState<number>(260);

  // Lessons form & filter state
  const [lessonFilter, setLessonFilter] = useState('');
  const [newLessonId, setNewLessonId] = useState('');
  const [newLessonCategory, setNewLessonCategory] = useState('architecture');
  const [newLessonSummary, setNewLessonSummary] = useState('');
  const [newLessonStatus, setNewLessonStatus] = useState('verified');
  const [savingLesson, setSavingLesson] = useState(false);

  // DBOS Session History & SQL Query View state
  const [sessionRuntime, setSessionRuntime] = useState<SessionEventsRuntimeStatus | null>(null);
  const [sessionEvents, setSessionEvents] = useState<SessionEventRecord[]>([]);
  const [availableAuthors, setAvailableAuthors] = useState<string[]>([]);
  const [availableActions, setAvailableActions] = useState<string[]>([]);
  const [sessionPresets, setSessionPresets] = useState<SessionSqlPreset[]>([]);
  const [sessionAuthorFilter, setSessionAuthorFilter] = useState('');
  const [sessionSelectedActions, setSessionSelectedActions] = useState<string[]>([]);
  const [actionDropdownOpen, setActionDropdownOpen] = useState(false);
  const actionDropdownRef = useRef<HTMLDivElement | null>(null);
  const [sessionSearchQuery, setSessionSearchQuery] = useState('');
  const [sessionSort, setSessionSort] = useState<
    'newest' | 'oldest' | 'author' | 'action' | 'status'
  >('newest');
  const [expandedSessionEventIds, setExpandedSessionEventIds] = useState<
    Record<string, boolean>
  >(indexedDocPrefs.memExpandedSessionEvents || {});
  const toggleSessionEventExpanded = useCallback(
    (eventId: string) => {
      setExpandedSessionEventIds((prev) => {
        const next = { ...prev, [eventId]: !prev[eventId] };
        onPatchIndexedDocPrefs({ memExpandedSessionEvents: next });
        return next;
      });
    },
    [onPatchIndexedDocPrefs]
  );
  const sessionFilterMountedRef = useRef(false);
  const [defaultAuthorEmail, setDefaultAuthorEmail] = useState<string>('');
  const [newEventAuthor, setNewEventAuthor] = useState('');
  const [newEventAction, setNewEventAction] = useState('work');
  const [newEventStatus, setNewEventStatus] = useState<
    'completed' | 'in_progress' | 'blocked' | 'failed'
  >('completed');
  const [newEventTitle, setNewEventTitle] = useState('');
  const [newEventSummary, setNewEventSummary] = useState('');
  const [newEventFiles, setNewEventFiles] = useState('');
  const [newEventErrorOutput, setNewEventErrorOutput] = useState('');
  const [newEventRejected, setNewEventRejected] = useState('');
  const [newEventVerificationTarget, setNewEventVerificationTarget] = useState('');
  const [savingSessionEvent, setSavingSessionEvent] = useState(false);
  const [activeLeases, setActiveLeases] = useState<FileLeaseRecord[]>([]);
  const [leasesLoading, setLeasesLoading] = useState(false);
  const [leaseFilePathInput, setLeaseFilePathInput] = useState('');
  const [leaseReasonInput, setLeaseReasonInput] = useState('');
  const [claimingLease, setClaimingLease] = useState(false);
  const [releasingLeasePath, setReleasingLeasePath] = useState<string | null>(null);
  const [sqlInput, setSqlInput] = useState(
    `SELECT id, author_email, action_type, title, status, workflow_id, dbos_workflow_status, created_at\nFROM sync_console.session_events_view\nORDER BY created_at DESC;`
  );
  const [sqlPage, setSqlPage] = useState<number>(1);
  const [sqlRunning, setSqlRunning] = useState(false);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [sqlResult, setSqlResult] = useState<SessionSqlQueryResult | null>(null);
  const [sqlColumnFilters, setSqlColumnFilters] = useState<Record<string, string>>({});
  const [sqlTargetColumn, setSqlTargetColumn] = useState<string>('__all__');
  const [sqlTextFilter, setSqlTextFilter] = useState<string>('');
  const sqlInitializedRef = useRef(false);

  // Monitored external tools & auto-proposed upgrade suggestions
  const [toolUpgrades, setToolUpgrades] = useState<ToolUpgradeRecord[]>([]);
  const [toolProposals, setToolProposals] = useState<ToolUpgradeProposalRecord[]>([]);
  const [toolLastScanAt, setToolLastScanAt] = useState<string | null>(null);
  const [toolScanLoading, setToolScanLoading] = useState(false);
  const [actingProposalId, setActingProposalId] = useState<string | null>(null);

  const openProposalCount = useMemo(
    () => toolProposals.filter((p) => p.status === 'open').length,
    [toolProposals]
  );

  const jumpToToolUpgrades = useCallback(() => {
    setCollapsedPanels((prev) => {
      if (!prev['toolUpgrades']) return prev;
      const next = { ...prev, toolUpgrades: false };
      onPatchIndexedDocPrefs({ collapsedPanels: next });
      return next;
    });
    if (section === 'memory' && onOpenProvidersTab) {
      onOpenProvidersTab();
    } else {
      selectSubTab('activity');
    }
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        document.getElementById('panel-tool-upgrades')?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      }, 90);
    });
  }, [onOpenProvidersTab, onPatchIndexedDocPrefs, section, selectSubTab]);

  const mountedRef = useRef(true);
  const memoryWasActiveRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!visible || subTab !== 'architecture') return;
    const el = archWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const h = Math.round(el.clientHeight);
      if (h >= 240) {
        setArchMapHeight(Math.max(260, Math.min(540, h)));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible, subTab, selectedCrate]);

  const authFetch = useCallback(
    async (input: string, init: RequestInit = {}) => {
      const token = await getToken();
      const headers = new Headers(init.headers);
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      if (init.method && init.method.toUpperCase() !== 'GET') {
        headers.set('X-Requested-With', 'workspace-sync');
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

  const loadSessionEvents = useCallback(
    async (opts?: {
      silent?: boolean;
      authorEmail?: string;
      actionTypes?: string[];
      q?: string;
      sort?: 'newest' | 'oldest' | 'author' | 'action' | 'status';
      window?: SyncConsoleTimeWindow;
    }) => {
      try {
        const params = new URLSearchParams();
        const author = opts?.authorEmail ?? sessionAuthorFilter;
        const actions = opts?.actionTypes ?? sessionSelectedActions;
        const q = opts?.q ?? sessionSearchQuery;
        const sort = opts?.sort ?? sessionSort;
        const win = opts?.window ?? blockWindows.sessionEvents;
        if (author.trim()) params.set('authorEmail', author.trim());
        if (actions.length > 0) params.set('actionType', actions.join(','));
        if (q.trim()) params.set('q', q.trim());
        params.set('sort', sort);
        params.set('window', win);
        params.set('limit', '100');

        const res = await authFetch(
          `/api/admin/memory/session-events?${params.toString()}`,
          { cache: 'no-store' }
        );
        if (!mountedRef.current || !res.ok) return;
        const data = await tryReadJsonSafe<{
          ok?: boolean;
          runtime?: SessionEventsRuntimeStatus;
          defaultAuthorEmail?: string;
          availableAuthors?: string[];
          availableActions?: string[];
          presets?: SessionSqlPreset[];
          events?: SessionEventRecord[];
        }>(res);
        if (!data || !mountedRef.current) return;
        if (data.runtime) setSessionRuntime(data.runtime);
        if (Array.isArray(data.events)) setSessionEvents(data.events);
        if (Array.isArray(data.availableAuthors)) setAvailableAuthors(data.availableAuthors);
        if (Array.isArray(data.availableActions)) setAvailableActions(data.availableActions);
        if (Array.isArray(data.presets) && data.presets.length > 0) {
          setSessionPresets(data.presets);
          if (!sqlInitializedRef.current) {
            sqlInitializedRef.current = true;
            setSqlInput(data.presets[0].sql);
          }
        }
        if (data.defaultAuthorEmail) {
          setDefaultAuthorEmail(data.defaultAuthorEmail);
          setNewEventAuthor((prev) => prev || data.defaultAuthorEmail || '');
        }
      } catch {
        // Handled cleanly in session panel
      }
    },
    [
      authFetch,
      sessionAuthorFilter,
      sessionSearchQuery,
      sessionSelectedActions,
      sessionSort,
      blockWindows.sessionEvents,
    ]
  );

  const loadActiveLeases = useCallback(async () => {
    setLeasesLoading(true);
    try {
      const res = await authFetch('/api/admin/memory/leases', { cache: 'no-store' });
      if (!mountedRef.current || !res.ok) return;
      const data = await tryReadJsonSafe<{ ok?: boolean; leases?: FileLeaseRecord[] }>(res);
      if (data?.ok && Array.isArray(data.leases) && mountedRef.current) {
        setActiveLeases(data.leases);
      }
    } catch {
      // Non-fatal lease refresh
    } finally {
      if (mountedRef.current) setLeasesLoading(false);
    }
  }, [authFetch]);

  const handleClaimLease = async (e: FormEvent) => {
    e.preventDefault();
    const files = leaseFilePathInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (claimingLease || files.length === 0) return;
    setClaimingLease(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/admin/memory/leases/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files,
          ownerEmail: (newEventAuthor || defaultAuthorEmail || '').trim() || undefined,
          reason: leaseReasonInput.trim(),
        }),
      });
      const data =
        (await tryReadJsonSafe<{ ok?: boolean; leases?: FileLeaseRecord[]; error?: string }>(
          res
        )) || {};
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Unable to claim edit lease.');
      }
      setLeaseFilePathInput('');
      setLeaseReasonInput('');
      setNotice(
        `Reserved ${files.length} edit ${files.length === 1 ? 'lease' : 'leases'} cleanly.`
      );
      await Promise.all([loadActiveLeases(), loadSessionEvents({ silent: true })]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to acquire edit lease.');
    } finally {
      setClaimingLease(false);
    }
  };

  const handleReleaseLease = async (filePath: string, ownerEmail?: string) => {
    if (releasingLeasePath) return;
    setReleasingLeasePath(filePath);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/admin/memory/leases/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files: [filePath],
          ownerEmail: ownerEmail || newEventAuthor || defaultAuthorEmail || undefined,
          force: true,
        }),
      });
      const data =
        (await tryReadJsonSafe<{ ok?: boolean; releasedPaths?: string[]; error?: string }>(
          res
        )) || {};
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Unable to release edit lease.');
      }
      setNotice(`Released edit lease on ${filePath}.`);
      await Promise.all([loadActiveLeases(), loadSessionEvents({ silent: true })]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to release edit lease.');
    } finally {
      setReleasingLeasePath(null);
    }
  };

  // Close actions multi-select menu on outside click or Escape
  useEffect(() => {
    if (!actionDropdownOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        actionDropdownRef.current &&
        e.target instanceof Node &&
        !actionDropdownRef.current.contains(e.target)
      ) {
        setActionDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActionDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [actionDropdownOpen]);

  // Live debounced search filter for Shared Session Events
  useEffect(() => {
    if (!visible) return;
    if (!sessionFilterMountedRef.current) {
      sessionFilterMountedRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      void loadSessionEvents({ silent: true });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [visible, sessionSearchQuery, loadSessionEvents]);

  const loadAll = useCallback(
    async (_silent = false) => {
      try {
        const [statusRes, graphRes, actRes, toolsRes] = await Promise.all([
          authFetch('/api/admin/memory/status', { cache: 'no-store' }),
          authFetch('/api/admin/memory/graph', { cache: 'no-store' }),
          authFetch('/api/admin/memory/activity?window=all', {
            cache: 'no-store',
          }),
          authFetch('/api/admin/memory/tool-upgrades', { cache: 'no-store' }),
        ]);

        if (!mountedRef.current) return;

        if (statusRes.ok) {
          setStatus(await readJsonSafe<MemoryStatusSnapshot>(statusRes, 'Memory status'));
        }
        if (graphRes.ok || graphRes.status === 503) {
          const g = await tryReadJsonSafe<MemoryGraphPayload>(graphRes);
          if (g) {
            const workspaceCrates = (g.crates || []).filter((c) => c.name !== 'sync-console');
            const filteredGraph: MemoryGraphPayload = {
              ...g,
              crates: workspaceCrates,
              dependsOn: (g.dependsOn || []).filter(
                (d) => d.from !== 'sync-console' && d.to !== 'sync-console'
              ),
              mapsFrom: (g.mapsFrom || []).filter((m) => m.crate !== 'sync-console'),
              governs: (g.governs || []).filter((gov) => gov.crate !== 'sync-console'),
            };
            setGraph(filteredGraph);
            if (workspaceCrates.length > 0) {
              setSelectedCrate((prev) => {
                const candidate = prev || indexedDocPrefs.memSelectedCrate || '';
                return workspaceCrates.some((c) => c.name === candidate)
                  ? candidate
                  : workspaceCrates[0].name;
              });
            }
          }
        }
        if (actRes.ok) {
          setActivity(await readJsonSafe<MemoryActivityPayload>(actRes, 'Memory activity'));
        }
        let toolLoadError: string | null = null;
        if (toolsRes.ok) {
          const toolsPayload = await tryReadJsonSafe<
            ToolMonitorStatusPayload & { error?: string; hint?: string }
          >(toolsRes);
          if (toolsPayload?.ok) {
            setToolUpgrades(Array.isArray(toolsPayload.tools) ? toolsPayload.tools : []);
            setToolProposals(
              Array.isArray(toolsPayload.proposals) ? toolsPayload.proposals : []
            );
            setToolLastScanAt(toolsPayload.lastScanAt || null);
          } else if (toolsPayload?.error) {
            toolLoadError = toolsPayload.hint
              ? `${toolsPayload.error} ${toolsPayload.hint}`
              : toolsPayload.error;
          }
        } else {
          const errPayload = await tryReadJsonSafe<{ error?: string; hint?: string }>(toolsRes);
          const rawErr = errPayload?.error || '';
          if (rawErr.toLowerCase().includes('blocked network')) {
            toolLoadError =
              'Monitored tool upgrades could not be loaded because the active database blocked this workspace\'s network access. Check network access rules or switch to an accessible peer in Provider & DB Pool.';
          } else if (errPayload?.error) {
            toolLoadError = errPayload.hint
              ? `${errPayload.error} ${errPayload.hint}`
              : errPayload.error;
          } else {
            toolLoadError = `Unable to load monitored tool upgrades right now (HTTP ${toolsRes.status}).`;
          }
        }
        setError(toolLoadError);
      } catch (err) {
        if (!mountedRef.current) return;
        const raw = err instanceof Error ? err.message : '';
        setError(
          raw && !raw.toLowerCase().includes('blocked network')
            ? raw
            : 'Unable to load memory telemetry because the active database connection is unavailable.'
        );
      }
    },
    [authFetch, indexedDocPrefs.memSelectedCrate]
  );

  useEffect(() => {
    if (!visible) return;
    void loadAll(false);
    void loadSessionEvents({ silent: true });
    void loadActiveLeases();
  }, [visible, refreshTrigger, loadAll, loadSessionEvents, loadActiveLeases]);

  useEffect(() => {
    if (!visible || subTab !== 'sessions') return;
    void loadSessionEvents({ silent: true });
    void loadActiveLeases();
  }, [visible, subTab, loadSessionEvents, loadActiveLeases]);

  useEffect(() => {
    if (!visible) return;
    const handleVisibilityOrFocus = () => {
      if (document.hidden) return;
      void loadAll(true);
      void loadSessionEvents({ silent: true });
      void loadActiveLeases();
    };
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [visible, subTab, loadAll, loadSessionEvents, loadActiveLeases]);

  // Listen to SSE memory progress & workspace change updates when this panel is visible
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
              } else if (currentEvent === 'update') {
                void loadAll(true);
                void loadSessionEvents({ silent: true });
                void loadActiveLeases();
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
  }, [visible, getToken, loadAll, loadSessionEvents, loadActiveLeases]);

  const handleManualSync = async () => {
    if (syncing) return;
    setSyncing(true);
    setNotice(null);
    setError(null);
    try {
      const res = await authFetch('/api/admin/memory/sync', { method: 'POST' });
      const data =
        (await tryReadJsonSafe<{
          error?: string;
          ladybugSynced?: boolean;
          codeIndexed?: boolean;
          lessonsSynced?: number;
        }>(res)) || {};
      if (!res.ok) {
        throw new Error(data.error || 'Memory refresh failed.');
      }
      await loadAll(false);
      setNotice(
        `Refreshed Architecture & Docs Graph (${data.ladybugSynced ? 'synced' : 'pending'}), Source Symbol Graph (${data.codeIndexed ? 'indexed' : 'skipped'}), and ${data.lessonsSynced ?? 0} cross-account lessons.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh indexing and decision engines.');
    } finally {
      setSyncing(false);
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
      const data =
        (await tryReadJsonSafe<{
          error?: string;
          neonAvailable?: boolean;
          ladybugSynced?: boolean;
          lesson?: { id?: string };
        }>(res)) || {};
      if (!res.ok) {
        throw new Error(data.error || 'Unable to record lesson.');
      }
      setNewLessonId('');
      setNewLessonSummary('');
      await loadAll(true);
      setNotice(
        `Saved lesson "${data.lesson?.id}" to ${data.neonAvailable ? 'Shared DB + ' : ''}docs/memory-lessons.json${data.ladybugSynced ? ' + Docs Graph' : ''}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save lesson.');
    } finally {
      setSavingLesson(false);
    }
  };

  const handleRecordSessionEvent = async (e: FormEvent) => {
    e.preventDefault();
    if (savingSessionEvent || !newEventTitle.trim() || !newEventSummary.trim()) return;
    setSavingSessionEvent(true);
    setError(null);
    setNotice(null);
    try {
      const filesChanged = newEventFiles
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const metadata: Record<string, string> = {};
      if (newEventErrorOutput.trim()) {
        metadata.errorOutput = newEventErrorOutput.trim();
      }
      if (newEventRejected.trim()) {
        metadata.rejectedAlternatives = newEventRejected.trim();
      }
      if (newEventVerificationTarget.trim()) {
        metadata.verificationTarget = newEventVerificationTarget.trim();
      }
      const res = await authFetch('/api/admin/memory/session-events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authorEmail: newEventAuthor.trim() || undefined,
          actionType: newEventAction,
          status: newEventStatus,
          title: newEventTitle.trim(),
          summary: newEventSummary.trim(),
          filesChanged,
          ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
        }),
      });
      const data =
        (await tryReadJsonSafe<{
          ok?: boolean;
          workflowId?: string | null;
          durableViaDbos?: boolean;
          error?: string;
        }>(res)) || {};
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Unable to record session event.');
      }
      setNewEventTitle('');
      setNewEventSummary('');
      setNewEventFiles('');
      setNewEventErrorOutput('');
      setNewEventRejected('');
      setNewEventVerificationTarget('');
      setNotice(
        data.workflowId
          ? `Recorded session event via DBOS workflow ${data.workflowId}.`
          : 'Recorded session event to Shared DB.'
      );
      await loadSessionEvents({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record session event.');
    } finally {
      setSavingSessionEvent(false);
    }
  };

  const handleRunSessionSqlQuery = async (e?: FormEvent, pageOverride?: number) => {
    if (e) e.preventDefault();
    const targetSql = sqlInput.trim();
    if (sqlRunning || !targetSql) return;
    const targetPage = Math.max(1, Math.floor(pageOverride ?? (e ? 1 : sqlPage) ?? 1));
    setSqlRunning(true);
    setSqlError(null);
    try {
      const res = await authFetch('/api/admin/memory/session-events/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql: targetSql, page: targetPage, pageSize: 200 }),
      });
      const data = await tryReadJsonSafe<SessionSqlQueryResult & { error?: string }>(res);
      if (!res.ok || !data || !data.ok) {
        throw new Error(data?.error || 'SQL query execution failed.');
      }
      setSqlPage(data.page || targetPage);
      setSqlResult(data);
      setSqlColumnFilters({});
      setSqlTargetColumn('__all__');
      setSqlTextFilter('');
      if (collapsedPanels['sessionSqlResults']) {
        setCollapsedPanels((prev) => {
          const next = { ...prev, sessionSqlResults: false };
          onPatchIndexedDocPrefs({ collapsedPanels: next });
          return next;
        });
      }
    } catch (err) {
      setSqlError(err instanceof Error ? err.message : 'SQL query failed.');
    } finally {
      setSqlRunning(false);
    }
  };

  const handleScanToolUpgrades = async () => {
    if (toolScanLoading) return;
    setToolScanLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/admin/memory/tool-upgrades/scan', { method: 'POST' });
      const data = await tryReadJsonSafe<
        ToolMonitorStatusPayload & {
          createdProposals?: ToolUpgradeProposalRecord[];
          workflowId?: string | null;
          error?: string;
        }
      >(res);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Tool release & news scan failed.');
      }
      setToolUpgrades(Array.isArray(data.tools) ? data.tools : []);
      setToolProposals(Array.isArray(data.proposals) ? data.proposals : []);
      setToolLastScanAt(data.lastScanAt || new Date().toISOString());
      const createdCount = Array.isArray(data.createdProposals) ? data.createdProposals.length : 0;
      setNotice(
        createdCount > 0
          ? `Scanned ${data.tools.length} monitored tools and opened ${createdCount} new upgrade proposal(s).`
          : `Scanned ${data.tools.length} monitored tools; ${data.upgradeAvailableCount} newer upstream release(s) tracked.`
      );
      void loadSessionEvents({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to scan monitored tools.');
    } finally {
      setToolScanLoading(false);
    }
  };

  const handleProposalAction = async (
    proposalId: string,
    nextStatus: 'accepted' | 'dismissed'
  ) => {
    if (actingProposalId) return;
    setActingProposalId(proposalId);
    setError(null);
    try {
      const res = await authFetch(
        `/api/admin/memory/tool-upgrades/proposals/${encodeURIComponent(proposalId)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextStatus }),
        }
      );
      const data = await tryReadJsonSafe<{
        ok?: boolean;
        proposal?: ToolUpgradeProposalRecord;
        error?: string;
      }>(res);
      if (!res.ok || !data?.ok || !data.proposal) {
        throw new Error(data?.error || 'Unable to update upgrade proposal.');
      }
      setToolProposals((prev) =>
        prev.map((p) => (p.proposalId === proposalId ? data.proposal! : p))
      );
      setNotice(`Upgrade proposal marked as ${nextStatus}.`);
      void loadSessionEvents({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update upgrade proposal.');
    } finally {
      setActingProposalId(null);
    }
  };

  const isDocDirty = Boolean(openDoc && docMode === 'edit' && docDraft !== openDoc.content);

  // One-time hydration from Neon UI prefs once App has loaded them
  useEffect(() => {
    if (!uiPrefsLoaded || hydratedPrefsRef.current) return;
    hydratedPrefsRef.current = true;
    if (indexedDocPrefs.memSubTab) {
      setSubTab(indexedDocPrefs.memSubTab);
    }
    if (indexedDocPrefs.memTimeWindows) {
      setBlockWindows(sanitizeTimeWindowsMap(indexedDocPrefs.memTimeWindows));
    }
    if (
      indexedDocPrefs.memExpandedServers &&
      typeof indexedDocPrefs.memExpandedServers === 'object'
    ) {
      setExpandedServers((prev) => ({
        ...prev,
        ...indexedDocPrefs.memExpandedServers,
      }));
    }
    if (
      indexedDocPrefs.memExpandedSessionEvents &&
      typeof indexedDocPrefs.memExpandedSessionEvents === 'object'
    ) {
      setExpandedSessionEventIds(indexedDocPrefs.memExpandedSessionEvents);
    }
    if (typeof indexedDocPrefs.indexedDocListCollapsed === 'boolean') {
      setDocListCollapsed(indexedDocPrefs.indexedDocListCollapsed);
    }
    if (indexedDocPrefs.indexedDocMode) {
      setDocMode(indexedDocPrefs.indexedDocMode);
    }
    if (typeof indexedDocPrefs.indexedDocSplitPct === 'number') {
      const nextPct = clampDocSplitPct(indexedDocPrefs.indexedDocSplitPct);
      docSplitPctRef.current = nextPct;
      setDocSplitPct(nextPct);
    }
    if (typeof indexedDocPrefs.memSelectedCrate === 'string' && indexedDocPrefs.memSelectedCrate) {
      setSelectedCrate(indexedDocPrefs.memSelectedCrate);
    }
    setDocSearch(indexedDocPrefs.indexedDocSearch);
    setDocKindFilter(indexedDocPrefs.indexedDocKind || 'all');
    setSelectedDocPath(indexedDocPrefs.indexedDocPath);
    setDocPaneOpen(indexedDocPrefs.indexedDocPaneOpen);
    setMemQueryOpen(Boolean(indexedDocPrefs.memQueryOpen));
    if (indexedDocPrefs.memQueryEngine) {
      setMemQueryEngine(indexedDocPrefs.memQueryEngine);
    }
    if (typeof indexedDocPrefs.memQueryInput === 'string' && indexedDocPrefs.memQueryInput) {
      setMemQueryInput(indexedDocPrefs.memQueryInput);
    }
    if (typeof indexedDocPrefs.memQueryResultText === 'string' && indexedDocPrefs.memQueryResultText) {
      setMemQueryOutput({ text: indexedDocPrefs.memQueryResultText });
    }
    if (
      indexedDocPrefs.collapsedPanels &&
      typeof indexedDocPrefs.collapsedPanels === 'object'
    ) {
      setCollapsedPanels(indexedDocPrefs.collapsedPanels);
    }
    if (
      indexedDocPrefs.openHelpPanels &&
      typeof indexedDocPrefs.openHelpPanels === 'object'
    ) {
      setOpenHelpPanels(indexedDocPrefs.openHelpPanels);
    }
  }, [uiPrefsLoaded, indexedDocPrefs]);

  useEffect(() => {
    return () => {
      if (docSearchTimerRef.current !== null) {
        window.clearTimeout(docSearchTimerRef.current);
      }
    };
  }, []);

  const commitDocSplitPct = useCallback(
    (nextPct: number) => {
      const clamped = clampDocSplitPct(nextPct);
      docSplitPctRef.current = clamped;
      setDocSplitPct(clamped);
      onPatchIndexedDocPrefs({ indexedDocSplitPct: clamped });
    },
    [onPatchIndexedDocPrefs]
  );

  const handleDocsSplitPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const container = docsSplitContainerRef.current;
      if (!container) return;
      e.preventDefault();
      setDraggingDocSplit(true);

      const updateFromClientX = (clientX: number) => {
        const rect = container.getBoundingClientRect();
        if (rect.width <= 0) return;
        const rawPct = ((clientX - rect.left) / rect.width) * 100;
        const clamped = clampDocSplitPct(rawPct);
        docSplitPctRef.current = clamped;
        setDocSplitPct(clamped);
      };

      updateFromClientX(e.clientX);

      const onPointerMove = (moveEvent: PointerEvent) => {
        updateFromClientX(moveEvent.clientX);
      };
      const onPointerUp = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        setDraggingDocSplit(false);
        onPatchIndexedDocPrefs({ indexedDocSplitPct: docSplitPctRef.current });
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    },
    [onPatchIndexedDocPrefs]
  );

  const handleDocsSplitKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        commitDocSplitPct(docSplitPctRef.current - 2);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        commitDocSplitPct(docSplitPctRef.current + 2);
      } else if (e.key === 'Home' || e.key === 'End' || e.key === 'Enter') {
        e.preventDefault();
        commitDocSplitPct(50);
      }
    },
    [commitDocSplitPct]
  );

  const handleDocSearchChange = (value: string) => {
    setDocSearch(value);
    if (docSearchTimerRef.current !== null) {
      window.clearTimeout(docSearchTimerRef.current);
    }
    docSearchTimerRef.current = window.setTimeout(() => {
      docSearchTimerRef.current = null;
      onPatchIndexedDocPrefs({ indexedDocSearch: value });
    }, 250);
  };

  const handleDocKindChange = (kind: string) => {
    const nextKind = kind || 'all';
    setDocKindFilter(nextKind);
    onPatchIndexedDocPrefs({ indexedDocKind: nextKind });
  };

  const ensureDocPanelsExpanded = useCallback(
    (targets: { docsList?: boolean; docViewer?: boolean }): Partial<IndexedDocPrefs> => {
      let changed = false;
      const next = { ...collapsedPanels };
      if (targets.docsList && next['docsList']) {
        next['docsList'] = false;
        changed = true;
      }
      if (targets.docViewer && next['docViewer']) {
        next['docViewer'] = false;
        changed = true;
      }
      if (!changed) return {};
      setCollapsedPanels(next);
      return { collapsedPanels: next };
    },
    [collapsedPanels]
  );

  const loadDocImmediate = useCallback(
    async (
      docPath: string,
      opts?: { preserveCollapsed?: boolean; openPane?: boolean; persistSelection?: boolean }
    ) => {
      const panelPatch = opts?.openPane
        ? ensureDocPanelsExpanded({
            docViewer: true,
            docsList: !opts?.preserveCollapsed,
          })
        : {};
      if (inFlightDocPathRef.current === docPath) {
        if (opts?.openPane) {
          setSelectedDocPath(docPath);
          setDocPaneOpen(true);
          if (!opts?.preserveCollapsed) {
            setDocListCollapsed(false);
          }
          if (opts?.persistSelection !== false) {
            onPatchIndexedDocPrefs({
              indexedDocPath: docPath,
              indexedDocPaneOpen: true,
              ...(!opts?.preserveCollapsed ? { indexedDocListCollapsed: false } : {}),
              ...panelPatch,
            });
          } else if (Object.keys(panelPatch).length > 0) {
            onPatchIndexedDocPrefs(panelPatch);
          }
        }
        return;
      }
      inFlightDocPathRef.current = docPath;
      setLoadingDoc(true);
      setError(null);
      setDocSaveNotice(null);
      setDocSaveError(null);
      setPendingDocAction(null);
      setSelectedDocPath(docPath);
      if (opts?.openPane) {
        setDocPaneOpen(true);
      }
      if (!opts?.preserveCollapsed) {
        setDocListCollapsed(false);
      }
      if (opts?.persistSelection !== false) {
        onPatchIndexedDocPrefs({
          indexedDocPath: docPath,
          ...(opts?.openPane ? { indexedDocPaneOpen: true } : {}),
          ...(!opts?.preserveCollapsed ? { indexedDocListCollapsed: false } : {}),
          ...panelPatch,
        });
      } else if (Object.keys(panelPatch).length > 0) {
        onPatchIndexedDocPrefs(panelPatch);
      }
      try {
        const res = await authFetch(
          `/api/admin/memory/doc?path=${encodeURIComponent(docPath)}`
        );
        const data = await readJsonSafe<{
          path?: string;
          content?: string;
          sizeBytes?: number;
          error?: string;
        }>(res, 'Indexed doc reader');
        if (!res.ok) {
          throw new Error(data.error || 'Unable to load indexed document.');
        }
        if (typeof data.path !== 'string' || typeof data.content !== 'string') {
          throw new Error('Indexed document payload is incomplete.');
        }
        setOpenDoc({
          path: data.path,
          content: data.content,
          sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : data.content.length,
        });
        setDocDraft(data.content);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to open document.');
      } finally {
        if (inFlightDocPathRef.current === docPath) {
          inFlightDocPathRef.current = null;
        }
        setLoadingDoc(false);
      }
    },
    [authFetch, ensureDocPanelsExpanded, onPatchIndexedDocPrefs]
  );

  const closeDocViewerPane = useCallback(() => {
    const panelPatch = ensureDocPanelsExpanded({ docsList: true });
    setPendingDocAction(null);
    setDocSaveNotice(null);
    setDocSaveError(null);
    setDocListCollapsed(false);
    setDocPaneOpen(false);
    onPatchIndexedDocPrefs({
      indexedDocPaneOpen: false,
      indexedDocListCollapsed: false,
      ...panelPatch,
    });
  }, [ensureDocPanelsExpanded, onPatchIndexedDocPrefs]);

  const handleRequestCloseDoc = () => {
    if (isDocDirty) {
      setPendingDocAction({ type: 'close' });
      return;
    }
    closeDocViewerPane();
  };

  const handleExpandDocsListSplit = () => {
    const panelPatch = ensureDocPanelsExpanded({ docsList: true, docViewer: true });
    setDocListCollapsed(false);
    onPatchIndexedDocPrefs({
      indexedDocListCollapsed: false,
      ...panelPatch,
    });
  };

  const handleCollapseDocsList = () => {
    const panelPatch = ensureDocPanelsExpanded({ docViewer: true });
    setDocListCollapsed(true);
    onPatchIndexedDocPrefs({
      indexedDocListCollapsed: true,
      ...panelPatch,
    });
  };

  const handleOpenSelectedPane = async (targetMode?: 'rendered' | 'raw' | 'edit') => {
    const targetPath =
      selectedDocPath || openDoc?.path || filteredDocs[0]?.path || graph?.docs[0]?.path || null;
    if (!targetPath) return;
    if (targetMode) {
      selectDocMode(targetMode);
    }
    const panelPatch = ensureDocPanelsExpanded({ docsList: true, docViewer: true });
    setDocPaneOpen(true);
    setDocListCollapsed(false);
    onPatchIndexedDocPrefs({
      indexedDocPath: targetPath,
      indexedDocPaneOpen: true,
      indexedDocListCollapsed: false,
      ...(targetMode ? { indexedDocMode: targetMode } : {}),
      ...panelPatch,
    });
    if (!openDoc || openDoc.path !== targetPath) {
      await loadDocImmediate(targetPath, { openPane: true });
    } else if (targetMode === 'edit' && !isDocDirty) {
      setDocDraft(openDoc.content);
    }
  };

  const handleOpenDoc = async (
    docPath: string,
    opts?: { fromArchMap?: boolean; fromViewer?: boolean }
  ) => {
    if (opts?.fromArchMap) {
      selectSubTab('docs');
      setDocListCollapsed(false);
    }
    const preserveListCollapse = Boolean(opts?.fromViewer && docListCollapsed);
    if (selectedDocPath === docPath && openDoc?.path === docPath) {
      const panelPatch = ensureDocPanelsExpanded({
        docViewer: true,
        docsList: !preserveListCollapse,
      });
      if (!docPaneOpen || Object.keys(panelPatch).length > 0 || (opts?.fromArchMap && docListCollapsed)) {
        setDocPaneOpen(true);
        if (!preserveListCollapse) {
          setDocListCollapsed(false);
        }
        onPatchIndexedDocPrefs({
          indexedDocPath: docPath,
          indexedDocPaneOpen: true,
          ...(!preserveListCollapse ? { indexedDocListCollapsed: false } : {}),
          ...panelPatch,
        });
      }
      return;
    }
    if (isDocDirty) {
      setPendingDocAction({ type: 'switch', path: docPath, openPane: true });
      return;
    }
    await loadDocImmediate(docPath, {
      preserveCollapsed: preserveListCollapse,
      openPane: true,
    });
  };

  const handleSaveDoc = async (
    afterAction?: { type: 'switch'; path: string; openPane?: boolean } | { type: 'close' } | null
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
      const data =
        (await tryReadJsonSafe<{
          ok?: boolean;
          sizeBytes?: number;
          ladybugSynced?: boolean;
          docsIndexed?: number | null;
          codeIndexed?: boolean;
          error?: string;
        }>(res)) || {};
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
          ? `Saved & synced to Docs Graph (${data.docsIndexed ?? graph?.docs.length ?? 0} docs${
              data.codeIndexed ? ' + Symbol Graph' : ''
            })`
          : 'Saved to workspace; index watcher syncing shortly'
      );
      void loadAll(true);
      if (afterAction?.type === 'close') {
        closeDocViewerPane();
      } else if (afterAction?.type === 'switch') {
        setPendingDocAction(null);
        await loadDocImmediate(afterAction.path, { openPane: true });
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
      const data = (await readJsonSafe<DecisionEvalResult & { ok?: boolean; error?: string }>(
        res,
        'Decision evaluator'
      )) || { ok: false };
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
      const data = await readJsonSafe<{ ok?: boolean; error?: string; result?: unknown }>(
        res,
        'Memory search'
      );
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Memory query failed.');
      }
      const formattedText =
        typeof data.result === 'object' &&
        data.result !== null &&
        'text' in data.result &&
        typeof (data.result as { text?: unknown }).text === 'string'
          ? (data.result as { text: string }).text
          : JSON.stringify(data.result, null, 2);
      setMemQueryOutput(data.result);
      setMemQueryOpen(true);
      onPatchIndexedDocPrefs({
        memQueryOpen: true,
        memQueryEngine,
        memQueryInput,
        memQueryResultText: formattedText,
      });
      void loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Memory query failed.');
    } finally {
      setMemQueryLoading(false);
    }
  };

  const handleCloseMemoryQueryResults = () => {
    setMemQueryOpen(false);
    onPatchIndexedDocPrefs({ memQueryOpen: false });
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
    const allDocs = graph?.docs || [];
    return computeFilteredDocKindStats(allDocs, allDocs);
  }, [graph?.docs]);

  const searchMatchedDocs = useMemo(
    () => filterDocsBySearch(graph?.docs || [], docSearch),
    [graph?.docs, docSearch]
  );

  const filteredDocKindStats = useMemo(
    () => computeFilteredDocKindStats(graph?.docs || [], searchMatchedDocs),
    [graph?.docs, searchMatchedDocs]
  );

  const filteredDocs = useMemo(() => {
    if (docKindFilter === 'all') return searchMatchedDocs;
    return searchMatchedDocs.filter((doc) => doc.kind === docKindFilter);
  }, [searchMatchedDocs, docKindFilter]);

  // Always maintain a valid selected document (even when the right viewer/editor pane is collapsed)
  // and keep openDoc + docDraft hydrated for the active selection.
  useEffect(() => {
    if (!uiPrefsLoaded) return;
    const allDocs = graph?.docs || [];
    if (allDocs.length === 0) return;

    const poolForSelection =
      !docPaneOpen && !isDocDirty && filteredDocs.length > 0 ? filteredDocs : allDocs;
    const existingSelection =
      selectedDocPath && poolForSelection.some((d) => d.path === selectedDocPath)
        ? selectedDocPath
        : null;
    const fallbackPath = filteredDocs[0]?.path || allDocs[0]?.path || null;
    const targetPath = existingSelection || fallbackPath;
    if (!targetPath) return;

    const selectionChanged = targetPath !== selectedDocPath;
    if (selectionChanged) {
      setSelectedDocPath(targetPath);
    }

    if (!isDocDirty && (!openDoc || openDoc.path !== targetPath)) {
      void loadDocImmediate(targetPath, {
        preserveCollapsed: true,
        openPane: false,
        persistSelection: selectionChanged,
      });
    } else if (selectionChanged) {
      onPatchIndexedDocPrefs({ indexedDocPath: targetPath });
    }
  }, [
    uiPrefsLoaded,
    docPaneOpen,
    graph?.docs,
    filteredDocs,
    selectedDocPath,
    openDoc,
    isDocDirty,
    loadDocImmediate,
    onPatchIndexedDocPrefs,
  ]);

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

  const latencyWindowEvents = useMemo(
    () => filterEventsByTimeWindow(activity?.events || [], blockWindows.latency),
    [activity?.events, blockWindows.latency]
  );

  const queryBenchMetrics = useMemo<RetrievalMetrics>(() => {
    const events = activity?.events || [];
    const memoryCalls = events.filter(
      (e) => e.server === 'ladybug-memory' || e.server === 'codebase-memory'
    );
    const successfulCalls = memoryCalls.filter((e) => !isFailedOpStatus(e.status)).length;
    const failedCalls = memoryCalls.length - successfulCalls;
    const decisionCallsList = events.filter((e) =>
      (e.op || '').toLowerCase().includes('decide')
    );
    return {
      totalMemoryCalls: memoryCalls.length,
      successfulCalls,
      failedCalls,
      hitRatePct:
        memoryCalls.length > 0 ? Math.round((successfulCalls / memoryCalls.length) * 100) : null,
      decisionCalls: decisionCallsList.length,
      decisionAvgMs:
        decisionCallsList.length > 0
          ? Math.round(
              decisionCallsList.reduce((s, e) => s + (e.durationMs || 0), 0) /
                decisionCallsList.length
            )
          : null,
      avgLookupMs:
        memoryCalls.length > 0
          ? Math.round(
              memoryCalls.reduce((s, e) => s + (e.durationMs || 0), 0) / memoryCalls.length
            )
          : null,
    };
  }, [activity?.events]);

  const recentOpsEvents = useMemo(
    () => filterEventsByTimeWindow(activity?.events || [], blockWindows.recentOps),
    [activity?.events, blockWindows.recentOps]
  );

  const opBreakdown = useMemo(() => {
    let reads = 0;
    let writes = 0;
    let decisions = 0;
    let discovery = 0;
    for (const ev of latencyWindowEvents) {
      const op = ev.op.toLowerCase();
      if (op.includes('decide')) {
        decisions += 1;
      } else if (op.includes('record') || op.includes('index') || op.includes('sync')) {
        writes += 1;
      } else if (op === 'tools/list' || op === 'prompts/list' || op === 'initialize') {
        discovery += 1;
      } else if (
        op.includes('search') ||
        op.includes('get_') ||
        op.includes('query') ||
        op.includes('trace') ||
        op.includes('impact') ||
        op.includes('list') ||
        op.includes('read')
      ) {
        reads += 1;
      } else {
        discovery += 1;
      }
    }
    const total = Math.max(1, reads + writes + decisions + discovery);
    return { reads, writes, decisions, discovery, total, hasAny: latencyWindowEvents.length > 0 };
  }, [latencyWindowEvents]);

  const subTabs: Array<{ id: MemorySubTab; label: string; count?: number }> = [
    { id: 'activity', label: 'Activity & Services' },
    { id: 'architecture', label: 'Architecture Map', count: graph?.crates?.length },
    { id: 'docs', label: 'Indexed Docs', count: graph?.docs?.length },
    { id: 'lessons', label: 'Lessons & Cross-Account', count: graph?.lessons?.length },
    { id: 'sessions', label: 'Session History', count: sessionEvents.length },
  ];

  const handleSubTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let targetIdx: number | null = null;
    if (e.key === 'ArrowRight') {
      targetIdx = (idx + 1) % subTabs.length;
    } else if (e.key === 'ArrowLeft') {
      targetIdx = (idx - 1 + subTabs.length) % subTabs.length;
    } else if (e.key === 'Home') {
      targetIdx = 0;
    } else if (e.key === 'End') {
      targetIdx = subTabs.length - 1;
    }
    if (targetIdx === null) return;
    e.preventDefault();
    const nextTabId = subTabs[targetIdx].id;
    selectSubTab(nextTabId);
    subTabRefs.current[nextTabId]?.focus();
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
    () => latencyWindowEvents.slice(0, 16).reverse(),
    [latencyWindowEvents]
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

  const svgH = Math.max(260, archMapHeight);
  const layer1H = Math.floor((svgH - 42) / 2);
  const layer2Y = 16 + layer1H + 10;
  const crateH = Math.max(68, layer1H - 40);
  const layer1CrateY = 16 + 26 + Math.max(0, Math.floor((layer1H - 34 - crateH) / 2));
  const layer2CrateY = layer2Y + 26 + Math.max(0, Math.floor((layer1H - 34 - crateH) / 2));

  const crateCoords = useMemo(() => {
    const map: Record<string, { x: number; y: number; w: number; h: number }> = {};
    const crates = graph?.crates || [];
    const topCrates = crates.filter((c) => c.layer !== 'shared-ui');
    const bottomCrates = crates.filter((c) => c.layer === 'shared-ui');
    const placeRow = (items: MemoryCrateNode[], y: number) => {
      if (items.length === 0) return;
      const canvasW = 620;
      const margin = 28;
      const gap = 24;
      const availW = canvasW - margin * 2 - gap * Math.max(0, items.length - 1);
      const cardW = Math.min(230, Math.max(110, Math.floor(availW / items.length)));
      const totalW = cardW * items.length + gap * Math.max(0, items.length - 1);
      const startX = Math.floor((canvasW - totalW) / 2);
      items.forEach((c, idx) => {
        map[c.name] = {
          x: startX + idx * (cardW + gap),
          y,
          w: cardW,
          h: crateH,
        };
      });
    };
    placeRow(topCrates, layer1CrateY);
    placeRow(bottomCrates, layer2CrateY);
    return map;
  }, [graph?.crates, layer1CrateY, layer2CrateY, crateH]);

  const sessionAuthorOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const candidate of [defaultAuthorEmail, ...availableAuthors, newEventAuthor]) {
      const clean = candidate.trim().toLowerCase();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
    return out;
  }, [defaultAuthorEmail, availableAuthors, newEventAuthor]);

  // Distinct action choices for multi-select checklist (DB-present actions + standard actions)
  const sessionActionOptions = useMemo(() => {
    const standardActions = [
      'chat-turn',
      'decision',
      'discussion',
      'work',
      'failed-attempt',
      'troubleshooting',
      'verification',
      'lease-claim',
      'lease-release',
      'schema',
      'doc-edit',
      'sync-push',
      'sync-pull',
      'merge',
      'ci-check',
      'lesson',
      'tool-upgrade',
      'note',
    ];
    const seen = new Set<string>();
    const combined: string[] = [];
    for (const item of [...availableActions, ...standardActions, ...sessionSelectedActions]) {
      const clean = item.trim().toLowerCase();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      combined.push(clean);
    }
    return combined;
  }, [availableActions, sessionSelectedActions]);

  // Dynamic column-aware filters derived directly from the executed SQL resultset
  const sqlCategoricalColumns = useMemo(() => {
    if (!sqlResult || sqlResult.rows.length === 0 || sqlResult.columns.length === 0) {
      return [] as Array<{ column: string; values: string[] }>;
    }
    const preferredPriority = new Map<string, number>([
      ['author_email', 0],
      ['action_type', 1],
      ['status', 2],
      ['dbos_workflow_status', 3],
      ['ecosystem', 4],
      ['upgrade_available', 5],
      ['executor_id', 6],
      ['name', 7],
      ['workspace_id', 8],
    ]);
    const candidates: Array<{ column: string; values: string[]; priority: number }> = [];

    for (const col of sqlResult.columns) {
      const unique = new Set<string>();
      let maxLen = 0;
      for (const row of sqlResult.rows) {
        const raw = row[col];
        if (raw === null || raw === undefined || typeof raw === 'object') continue;
        const val = String(raw).trim();
        if (!val) continue;
        unique.add(val);
        if (val.length > maxLen) maxLen = val.length;
        if (unique.size > 25 || maxLen > 48) break;
      }
      if (unique.size >= 2 && unique.size <= 25 && maxLen <= 48) {
        candidates.push({
          column: col,
          values: Array.from(unique).sort((a, b) => a.localeCompare(b)),
          priority: preferredPriority.get(col) ?? 50,
        });
      }
    }

    candidates.sort((a, b) => a.priority - b.priority || a.column.localeCompare(b.column));
    return candidates.slice(0, 4).map(({ column, values }) => ({ column, values }));
  }, [sqlResult]);

  const sqlHasActiveFilters = useMemo(
    () =>
      Boolean(sqlTextFilter.trim()) ||
      Object.values(sqlColumnFilters).some((v) => Boolean(v)),
    [sqlColumnFilters, sqlTextFilter]
  );

  const filteredSqlRows = useMemo(() => {
    if (!sqlResult) return [] as Array<Record<string, unknown>>;
    const activeEntries = Object.entries(sqlColumnFilters).filter(([, val]) => Boolean(val));
    const q = sqlTextFilter.trim().toLowerCase();
    if (activeEntries.length === 0 && !q) {
      return sqlResult.rows;
    }
    return sqlResult.rows.filter((row) => {
      for (const [col, expected] of activeEntries) {
        const raw = row[col];
        const actual =
          raw === null || raw === undefined
            ? ''
            : typeof raw === 'object'
              ? JSON.stringify(raw)
              : String(raw).trim();
        if (actual !== expected) return false;
      }
      if (!q) return true;
      const searchCols =
        sqlTargetColumn !== '__all__' && sqlResult.columns.includes(sqlTargetColumn)
          ? [sqlTargetColumn]
          : sqlResult.columns;
      return searchCols.some((col) => {
        const raw = row[col];
        if (raw === null || raw === undefined) return false;
        const text = typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
        return text.toLowerCase().includes(q);
      });
    });
  }, [sqlResult, sqlColumnFilters, sqlTextFilter, sqlTargetColumn]);

  const toggleSessionActionChoice = (action: string) => {
    const clean = action.trim().toLowerCase();
    if (!clean) return;
    const next = sessionSelectedActions.includes(clean)
      ? sessionSelectedActions.filter((a) => a !== clean)
      : [...sessionSelectedActions, clean];
    setSessionSelectedActions(next);
    void loadSessionEvents({ silent: true, actionTypes: next });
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

      {/* Summary Band (Memory tab only) */}
      {section === 'memory' && (() => {
        const tv = status?.toolVersions || activity?.toolVersions;
        const toolVer = (key: string): string | null => {
          const hit = toolUpgrades.find((t) => t.toolKey === key);
          return hit?.installedVersion ? `v${hit.installedVersion.replace(/^v/i, '')}` : null;
        };
        const docsBrand = tv?.docsGraph.brand || 'LadybugDB';
        const docsVer = toolVer('ladybugdb') || tv?.docsGraph.version || null;
        const symBrand = tv?.symbolGraph.brand || 'codebase-memory-mcp';
        const symVer =
          toolVer('codebase-memory-mcp') ||
          tv?.symbolGraph.version ||
          (status?.codebaseMemoryVersion
            ? status.codebaseMemoryVersion.replace(/^codebase-memory-mcp\s*/i, 'v')
            : null);
        const decBrand = tv?.decisionClassifier.brand || 'SupersonicLabs/Julia-1-ONNX';
        const decVer = tv?.decisionClassifier.version ? `ONNX Runtime ${tv.decisionClassifier.version}` : null;
        const cliBrand = tv?.codingCli.brand || 'OpenCode';
        const cliVer = toolVer('opencode') || tv?.codingCli.version || status?.opencodeVersion || null;
        const dbBrand = tv?.lessonsDb.brand || 'Not connected';
        const dbVer = tv?.lessonsDb.version || null;
        const dbosBrand = tv?.dbosSdk?.brand || '@dbos-inc/dbos-sdk';
        const dbosVer = toolVer('dbos') || tv?.dbosSdk?.version || sessionRuntime?.dbosSdkVersion || null;
        return (
          <CollapsibleSectionCard
            id="panel-top-summary"
            title="Dual-Index & Decision Engine"
            headingLevel="h2"
            titleClassName="font-display text-lg font-semibold tracking-tight text-[#1C1917] dark:text-[#ECEEF2]"
            rightMeta={
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleManualSync();
                }}
                disabled={syncing || bootstrapActive}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <Database className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'Re-Indexing...' : 'Re-Index & Sync'}</span>
              </button>
            }
            explanation="Evaluates whether coding agents have complete structural context before editing code. Full engine connectivity (3 / 3), populated symbol and document counts, and an active shared history stream verify that agents are consulting live workspace graphs instead of relying on ungrounded file guesses; drops in indexed counts, offline engines, or stale tool alerts warn that agent accuracy and coordination across sessions are degraded."
            collapsed={Boolean(collapsedPanels['panel-top-summary'])}
            helpOpen={Boolean(openHelpPanels['panel-top-summary'])}
            onToggleCollapse={() => togglePanelCollapsed('panel-top-summary')}
            onToggleHelp={() => togglePanelHelp('panel-top-summary')}
          >
            <div className="p-3.5 sm:p-4 pt-3 space-y-3">
              {/* KPI Grid (flat elevation, tabular-nums, zero pills) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <div className="text-[11px] font-medium text-[#57534E] dark:text-[#9CA3AF]">
                    <OperationalBrandLabel
                      label="Architecture & Docs"
                      brand={docsBrand}
                      version={docsVer}
                      align="left"
                    />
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
                    <OperationalBrandLabel
                      label="Source Symbol Graph"
                      brand={symBrand}
                      version={symVer}
                    />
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
                    Active Engine Services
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
                      {graph?.neonLessonSync?.neonAvailable ? (
                        <>
                          <OperationalBrandLabel
                            label="Shared DB"
                            brand={dbBrand}
                            version={dbVer}
                            align="right"
                          />{' '}
                          + Git synced
                        </>
                      ) : (
                        'Git synced'
                      )}
                    </span>
                  </div>
                </div>
              </div>

              {/* 4-Line Uniform Tiers, Runtime & Tooling Summary Strip */}
              <div className="pt-2 border-t border-[#E5E0D5] dark:border-[#262B36] space-y-1 text-xs font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                <div>
                  Tiers:{' '}
                  <OperationalBrandLabel
                    label={`L:${shortModelName(tiers.L)} · M:${shortModelName(tiers.M)} · S:${shortModelName(tiers.S)}`}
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
                </div>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span>
                    Assistant CLI:{' '}
                    <span className="text-[#1C1917] dark:text-[#ECEEF2]">
                      {cliBrand}
                      {cliVer ? ` ${cliVer}` : ''}
                    </span>
                  </span>
                  <span>·</span>
                  <span>
                    Symbol Indexer:{' '}
                    <span className="text-[#1C1917] dark:text-[#ECEEF2]">
                      {symBrand}
                      {symVer ? ` ${symVer}` : ''}
                    </span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span>
                    Docs Graph:{' '}
                    <span className="text-[#1C1917] dark:text-[#ECEEF2]">
                      {docsBrand}
                      {docsVer ? ` ${docsVer}` : ''}
                    </span>
                  </span>
                  <span>·</span>
                  <span>
                    Classifier:{' '}
                    <span className="text-[#1C1917] dark:text-[#ECEEF2]">
                      {decBrand}
                      {decVer ? ` (${decVer})` : ''}
                    </span>
                  </span>
                  <span>·</span>
                  <span>
                    Active DB:{' '}
                    <span className="text-[#1C1917] dark:text-[#ECEEF2]">
                      {dbBrand}
                      {dbVer ? ` (${dbVer})` : ''}
                    </span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span>
                    Workflow Runtime:{' '}
                    <span className="text-[#1C1917] dark:text-[#ECEEF2]">
                      {dbosBrand}
                      {dbosVer ? ` v${String(dbosVer).replace(/^v/i, '')}` : ''}
                    </span>{' '}
                    ({sessionRuntime?.dbosInitialized ? 'initialized' : 'standby'})
                  </span>
                  <span>·</span>
                  <span
                    title={`Cross-account activity stream stored on ${dbBrand}${dbVer ? ` (${dbVer})` : ''} in sync_console.session_events and joined with dbos.workflow_status`}
                    className="cursor-help underline decoration-dotted decoration-[#A8A29E]/70 dark:decoration-[#6B7280]/70 underline-offset-2"
                  >
                    Session Log:{' '}
                    <span className="text-[#1C1917] dark:text-[#ECEEF2]">
                      {sessionRuntime?.schemaReady && sessionRuntime?.dbosInitialized
                        ? 'Ready · Auto-Backup Active'
                        : sessionRuntime?.schemaReady
                          ? 'Ready'
                          : 'Pending'}
                    </span>
                  </span>
                  <span>·</span>
                  <span>
                    Upgrade Proposals:{' '}
                    {openProposalCount > 0 ? (
                      <button
                        type="button"
                        onClick={jumpToToolUpgrades}
                        className="underline decoration-[#1D4ED8]/50 dark:decoration-[#60A5FA]/50 text-[#1D4ED8] dark:text-[#60A5FA] hover:text-[#1E40AF] dark:hover:text-[#93C5FD]"
                      >
                        {openProposalCount} awaiting review
                      </button>
                    ) : (
                      <span className="text-[#1C1917] dark:text-[#ECEEF2]">
                        All current
                      </span>
                    )}
                  </span>
                  {sessionRuntime?.lastError && (() => {
                    const rawErr = sessionRuntime.lastError;
                    const lower = rawErr.toLowerCase();
                    const friendly =
                      lower.includes('not configured') || lower.includes('not connected')
                        ? 'Active DB disconnected (local standby)'
                        : lower.includes('quota') || lower.includes('limit')
                          ? 'Active DB paused — usage limit reached'
                          : 'Workflow runtime temporarily unavailable';
                    return (
                      <>
                        <span>·</span>
                        <button
                          type="button"
                          onClick={() => setShowDbosErrorDetail((prev) => !prev)}
                          aria-expanded={showDbosErrorDetail}
                          title="Click to show underlying runtime detail"
                          className="text-amber-700 dark:text-amber-400 hover:underline focus:outline-none focus-visible:underline"
                        >
                          {friendly}
                        </button>
                        {showDbosErrorDetail && (
                          <div className="w-full mt-1 p-2 rounded bg-[#FAF8F4] dark:bg-[#111317] border border-[#E5E0D5] dark:border-[#262B36] font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF] whitespace-pre-wrap break-words">
                            {rawErr}
                          </div>
                        )}
                      </>
                    );
                  })()}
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
            </div>
          </CollapsibleSectionCard>
        );
      })()}

      {/* Secondary Sub-Tabs (Memory tab only) */}
      <div
        role="tablist"
        aria-label="Memory tooling sections"
        hidden={section !== 'memory'}
        className="flex items-center gap-1 overflow-x-auto border-b border-[#E5E0D5] dark:border-[#262B36]"
      >
        {subTabs.map((t, idx) => {
          const selected = subTab === t.id;
          return (
            <button
              key={t.id}
              ref={(el) => {
                subTabRefs.current[t.id] = el;
              }}
              id={`mem-subtab-${t.id}`}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls={`mem-subpanel-${t.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => selectSubTab(t.id)}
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

      {/* Sub-Tab 1: Activity & Services (Memory hosts Panels 1-4; Providers hosts Panels 5-7) */}
      <div
        id={section === 'providers' ? 'providers-operator-panels' : 'mem-subpanel-activity'}
        role={section === 'providers' ? undefined : 'tabpanel'}
        aria-labelledby={section === 'providers' ? undefined : 'mem-subtab-activity'}
        hidden={section === 'memory' && subTab !== 'activity'}
        className="space-y-4"
      >
        <div hidden={section !== 'memory'} className="space-y-4">
        {/* Panel 1: Active Knowledge, Symbol & Decision Services */}
        <CollapsibleSectionCard
          id="panel-active-engines"
          title="Active Knowledge, Symbol & Decision Services"
          icon={<Activity className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
          rightMeta={
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                Checked {formatClock(activity?.checkedAt)}
              </span>
              <TimeWindowSwitch
                value={blockWindows.services}
                onChange={(next) => selectBlockTimeWindow('services', next)}
                label="Active services telemetry time window"
              />
            </div>
          }
          explanation="Tracks live agent engagement and runtime readiness across the docs graph, source symbol indexer, and remote decision classifier. Comparing last operation timestamps and execution durations distinguishes agents actively querying structural memory from stalled tooling that forces agents back to slow trial-and-error file scans."
          collapsed={Boolean(collapsedPanels['engines'])}
          helpOpen={Boolean(openHelpPanels['engines'])}
          onToggleCollapse={() => togglePanelCollapsed('engines')}
          onToggleHelp={() => togglePanelHelp('engines')}
        >
          <div className="divide-y divide-[#E5E0D5] dark:divide-[#262B36]">
            {(activity?.servers || []).map((srv) => {
              const isExpanded = Boolean(expandedServers[srv.name]);
              const engineMeta = resolveEngineDisplay(
                srv.name,
                status?.toolVersions || activity?.toolVersions,
                activity?.servers
              );
              const srvBaseEvents =
                srv.recentEvents.length > 0
                  ? srv.recentEvents
                  : srv.lastEvent
                    ? [srv.lastEvent]
                    : [];
              const srvWindowEvents = filterEventsByTimeWindow(
                srvBaseEvents,
                blockWindows.services
              );
              const srvLastEvent = srvWindowEvents[0] ?? null;
              return (
                <div key={srv.name} className="text-xs">
                  <button
                    type="button"
                    onClick={() => toggleServerExpanded(srv.name)}
                    className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-[#FAF8F4] dark:hover:bg-[#1E232D] transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-[#57534E] dark:text-[#9CA3AF] shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-[#57534E] dark:text-[#9CA3AF] shrink-0" />
                      )}
                      <ServerStatusDot server={srv} />
                      <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2] whitespace-nowrap">
                        <OperationalBrandLabel
                          label={engineMeta.operationalLabel}
                          brand={engineMeta.brand}
                          version={engineMeta.version}
                          align="left"
                        />
                      </span>
                      <span className="text-[#D6D3D1] dark:text-[#374151]">·</span>
                      <span className="text-[#57534E] dark:text-[#9CA3AF] min-w-0 break-words">
                        {srv.stateLabel}
                      </span>
                    </div>

                    <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF] whitespace-nowrap shrink-0">
                      {srvLastEvent
                        ? `${srvLastEvent.op} · ${srvLastEvent.durationMs}ms · ${formatClock(srvLastEvent.ts)}`
                        : blockWindows.services === 'all'
                          ? 'standing by'
                          : `no ops in ${blockWindows.services}`}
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
                      {srvWindowEvents.length > 0 ? (
                        <div className="pt-1.5 border-t border-[#E5E0D5]/70 dark:border-[#262B36]/70 space-y-1.5">
                          <div className="text-[11px] font-medium text-[#57534E] dark:text-[#9CA3AF]">
                            Recent {engineMeta.operationalLabel} operations ({srvWindowEvents.length}
                            {blockWindows.services !== 'all' ? ` in ${blockWindows.services}` : ''})
                          </div>
                          <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                            {srvWindowEvents.map((ev) => (
                              <div
                                key={ev.id}
                                className="flex items-start justify-between gap-2 font-mono text-[11px] tabular-nums"
                              >
                                <span className="min-w-0 break-words whitespace-pre-wrap text-[#1C1917] dark:text-[#ECEEF2]">
                                  {ev.op} ({ev.target})
                                  {ev.detail ? ` — ${ev.detail}` : ''}
                                </span>
                                <span
                                  className={`${getOpStatusToneClass(ev.status)} shrink-0 whitespace-nowrap`}
                                >
                                  {ev.status} · {ev.durationMs}ms · {formatClock(ev.ts)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        blockWindows.services !== 'all' && (
                          <div className="pt-1.5 border-t border-[#E5E0D5]/70 dark:border-[#262B36]/70 text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                            No operations recorded within the last {blockWindows.services}.
                          </div>
                        )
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
              <span className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                <OperationalBrandLabel
                  label="Design Intent"
                  brand={
                    (status?.toolVersions || activity?.toolVersions)?.docsGraph.brand ||
                    'LadybugDB'
                  }
                  version={(status?.toolVersions || activity?.toolVersions)?.docsGraph.version}
                  placement="bottom"
                />{' '}
                vs.{' '}
                <OperationalBrandLabel
                  label="Code Structure"
                  brand={
                    (status?.toolVersions || activity?.toolVersions)?.symbolGraph.brand ||
                    'codebase-memory-mcp'
                  }
                  version={(status?.toolVersions || activity?.toolVersions)?.symbolGraph.version}
                  align="right"
                  placement="bottom"
                />
              </span>
            }
            explanation="Measures whether agent changes keep written specifications synchronized with parsed source code symbols. Comparing ADR, guide, and skill ratios against indexed files, functions, and structs reveals when agents ship code without updating architectural specs—or generate documents detached from compiled symbols—signaling drift in spec-driven development."
            collapsed={Boolean(collapsedPanels['footprint'])}
            helpOpen={Boolean(openHelpPanels['footprint'])}
            onToggleCollapse={() => togglePanelCollapsed('footprint')}
            onToggleHelp={() => togglePanelHelp('footprint')}
          >
            <div className="p-3.5 space-y-2.5 text-xs lg:flex-1 lg:flex lg:flex-col">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="font-medium text-[#1C1917] dark:text-[#ECEEF2] inline-flex items-center gap-1.5">
                  <OperationalBrandLabel
                    label="Architecture & Spec Links"
                    brand={
                      (status?.toolVersions || activity?.toolVersions)?.docsGraph.brand ||
                      'LadybugDB'
                    }
                    version={
                      (status?.toolVersions || activity?.toolVersions)?.docsGraph.version
                    }
                    align="left"
                  />
                  <span className="font-mono tabular-nums text-[11px] font-normal text-[#57534E] dark:text-[#9CA3AF]">
                    (
                    {(graph?.dependsOn.length ?? 0) +
                      (graph?.mapsFrom.length ?? 0) +
                      (graph?.governs.length ?? 0)}
                    )
                  </span>
                </span>
                <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF] flex flex-wrap items-center gap-x-2">
                  <span>
                    Crate Deps{' '}
                    <strong className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                      {graph?.dependsOn.length ?? 0}
                    </strong>
                  </span>
                  <span>·</span>
                  <span>
                    Upstream{' '}
                    <strong className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                      {graph?.mapsFrom.length ?? 0}
                    </strong>
                  </span>
                  <span>·</span>
                  <span>
                    Spec Links{' '}
                    <strong className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                      {graph?.governs.length ?? 0}
                    </strong>
                  </span>
                </span>
              </div>

              <div className="pt-2 border-t border-[#E5E0D5] dark:border-[#262B36] lg:flex-1 lg:flex lg:flex-col">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[#57534E] dark:text-[#9CA3AF]">
                    Document Breakdown ({graph?.docs.length ?? 0} indexed files)
                  </span>
                </div>
                <div className="space-y-2 lg:space-y-1.5 lg:flex-1 lg:grid lg:auto-rows-fr">
                  {docKindStats.slice(0, 6).map((item) => {
                    const total = Math.max(1, graph?.docs.length ?? 1);
                    const pct = Math.round((item.count / total) * 100);
                    return (
                      <div key={item.kind} className="flex flex-col justify-center gap-1">
                        <div className="flex justify-between text-[11px] font-mono tabular-nums leading-none shrink-0">
                          <span className="text-[#1C1917] dark:text-[#ECEEF2]">
                            {item.kind}
                          </span>
                          <span className="text-[#57534E] dark:text-[#9CA3AF]">
                            {item.count} ({pct}%)
                          </span>
                        </div>
                        <div className="h-2.5 lg:flex-1 lg:min-h-[12px] lg:max-h-[26px] w-full rounded-[3px] overflow-hidden bg-[#E5E0D5]/70 dark:bg-[#262B36]">
                          <div
                            style={{ width: `${Math.max(4, pct)}%` }}
                            className="h-full rounded-[3px] bg-emerald-600 dark:bg-emerald-500"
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
                    <OperationalBrandLabel
                      label="Source Code Symbols"
                      brand={
                        (status?.toolVersions || activity?.toolVersions)?.symbolGraph.brand ||
                        'codebase-memory-mcp'
                      }
                      version={
                        (status?.toolVersions || activity?.toolVersions)?.symbolGraph.version
                      }
                      align="left"
                    />{' '}
                    ({codebaseSummary.totalFiles} files · {codebaseSummary.totalVectors} vectors)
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
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                  Last {Math.min(16, latencyWindowEvents.length)} ops
                </span>
                <TimeWindowSwitch
                  value={blockWindows.latency}
                  onChange={(next) => selectBlockTimeWindow('latency', next)}
                  label="Live operation latency time window"
                />
              </div>
            }
            explanation="Diagnostic profile of how coding agents actually interact with memory tools rather than passive uptime. A healthy Reads-and-Decisions share shows agents verifying call paths, checking docs, and offloading binary routing before writing code, while Write-heavy bursts indicate index churn and millisecond latency spikes expose tool bottlenecks slowing multi-step agent turns."
            collapsed={Boolean(collapsedPanels['latency'])}
            helpOpen={Boolean(openHelpPanels['latency'])}
            onToggleCollapse={() => togglePanelCollapsed('latency')}
            onToggleHelp={() => togglePanelHelp('latency')}
          >
            <div className="p-3.5 space-y-3 lg:flex-1 lg:flex lg:flex-col">
              {latencyEvents.length === 0 ? (
                <div className="py-10 lg:flex-1 flex items-center justify-center text-center text-xs text-[#57534E] dark:text-[#9CA3AF]">
                  {blockWindows.latency === 'all'
                    ? 'No live operations recorded yet in this container session.'
                    : `No operations recorded within the last ${blockWindows.latency}.`}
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
                            const engineMeta = resolveEngineDisplay(
                              ev.server,
                              status?.toolVersions || activity?.toolVersions,
                              activity?.servers
                            );
                            const fill =
                              isFailedOpStatus(ev.status)
                                ? '#DC2626'
                                : ev.server === 'ladybug-memory'
                                  ? '#059669'
                                  : ev.server === 'decision-model'
                                    ? '#7C3AED'
                                    : ev.server === 'opencode'
                                      ? '#D97706'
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
                                  <title>{`${engineMeta.shortLabel} (${engineMeta.tooltip}): ${ev.op} (${ev.durationMs}ms · ${ev.status} · ${formatClock(ev.ts, { seconds: true })})`}</title>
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
                        <div className="h-6 pt-1.5 flex items-center justify-between gap-1 font-mono tabular-nums text-[10px] text-[#57534E] dark:text-[#9CA3AF]">
                          {(() => {
                            const last = latencyEvents.length - 1;
                            const idxs =
                              last >= 8
                                ? [0, Math.round(last * 0.25), Math.round(last * 0.5), Math.round(last * 0.75), last]
                                : last >= 2
                                  ? [0, Math.round(last * 0.5), last]
                                  : last === 1
                                    ? [0, 1]
                                    : [0];
                            return idxs.map((idx, pos) => (
                              <span
                                key={`${idx}-${pos}`}
                                className={pos === 0 || pos === idxs.length - 1 ? 'shrink-0' : 'shrink-0 opacity-80'}
                              >
                                {formatClock(latencyEvents[idx]?.ts)}
                              </span>
                            ));
                          })()}
                        </div>
                      </div>
                    </div>

                    <div className="mt-1.5 pt-1.5 border-t border-[#E5E0D5]/70 dark:border-[#262B36]/70 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] font-mono tabular-nums text-[#57534E] dark:text-[#9CA3AF]">
                      <span className="shrink-0">Peak {maxLatencyMs}ms</span>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                        <span className="inline-flex items-center gap-1.5 shrink-0">
                          <span
                            className="inline-block w-2 h-2 rounded-full bg-[#059669]"
                            aria-hidden="true"
                          />
                          <OperationalBrandLabel
                            label="docs-graph"
                            brand={
                              (status?.toolVersions || activity?.toolVersions)?.docsGraph.brand ||
                              'LadybugDB'
                            }
                            version={
                              (status?.toolVersions || activity?.toolVersions)?.docsGraph.version
                            }
                          />
                        </span>
                        <span className="inline-flex items-center gap-1.5 shrink-0">
                          <span
                            className="inline-block w-2 h-2 rounded-full bg-[#2563EB]"
                            aria-hidden="true"
                          />
                          <OperationalBrandLabel
                            label="symbol-graph"
                            brand={
                              (status?.toolVersions || activity?.toolVersions)?.symbolGraph.brand ||
                              'codebase-memory-mcp'
                            }
                            version={
                              (status?.toolVersions || activity?.toolVersions)?.symbolGraph.version
                            }
                          />
                        </span>
                        <span className="inline-flex items-center gap-1.5 shrink-0">
                          <span
                            className="inline-block w-2 h-2 rounded-full bg-[#7C3AED]"
                            aria-hidden="true"
                          />
                          <OperationalBrandLabel
                            label="decision"
                            brand={
                              (status?.toolVersions || activity?.toolVersions)?.decisionClassifier
                                .brand || 'SupersonicLabs/Julia-1-ONNX'
                            }
                            version={
                              (status?.toolVersions || activity?.toolVersions)?.decisionClassifier
                                .version
                                ? `ONNX Runtime ${
                                    (status?.toolVersions || activity?.toolVersions)!
                                      .decisionClassifier.version
                                  }`
                                : null
                            }
                            align="right"
                          />
                        </span>
                        <span className="inline-flex items-center gap-1.5 shrink-0">
                          <span
                            className="inline-block w-2 h-2 rounded-full bg-[#D97706]"
                            aria-hidden="true"
                          />
                          <OperationalBrandLabel
                            label="coding-cli"
                            brand={
                              (status?.toolVersions || activity?.toolVersions)?.codingCli.brand ||
                              'OpenCode'
                            }
                            version={
                              (status?.toolVersions || activity?.toolVersions)?.codingCli.version
                            }
                            align="right"
                          />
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

          {/* Panel 4: Crate Coverage */}
          <CollapsibleSectionCard
            id="panel-coverage"
            title="Crate Coverage"
            rightMeta={
              <span className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                Specs vs. Source Code
              </span>
            }
            explanation="Audits module-by-module balance between governing specifications and indexed source files to measure how well agents stay within documented boundaries. Large code growth in a module with flat governing-doc bars shows agents modifying subsystems faster than specs capture architectural rules, increasing cross-crate regression risk."
            collapsed={Boolean(collapsedPanels['coverage'])}
            helpOpen={Boolean(openHelpPanels['coverage'])}
            onToggleCollapse={() => togglePanelCollapsed('coverage')}
            onToggleHelp={() => togglePanelHelp('coverage')}
          >
            <div className="px-3.5 py-1.5 divide-y divide-[#E5E0D5]/70 dark:divide-[#262B36]/70 lg:flex-1 lg:grid lg:auto-rows-fr">
              {(activity?.moduleCoverage || [])
                .filter((mod) => mod.name !== 'sync-console')
                .map((mod) => {
                const docTotal = mod.governsDocs + mod.upstreamRefs;
                const docPct = Math.round((docTotal / maxCoverageDocs) * 100);
                const codePct = Math.round((mod.astFiles / maxCoverageFiles) * 100);
                return (
                  <div
                    key={mod.name}
                    className="py-2.5 flex flex-col justify-start gap-2 min-w-0"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs shrink-0 min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          selectCrate(mod.name);
                          selectSubTab('architecture');
                        }}
                        className="font-mono font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline whitespace-nowrap shrink-0"
                      >
                        {mod.name}
                      </button>
                      <span
                        className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF] truncate"
                        title={`${mod.status} · ${mod.governsDocs} docs · ${mod.upstreamRefs} upstream · ${mod.astFiles} files / ${mod.astNodes.toLocaleString()} symbols`}
                      >
                        {mod.status} · {mod.governsDocs} docs · {mod.upstreamRefs} upstream ·{' '}
                        {mod.astFiles} files / {mod.astNodes.toLocaleString()} syms
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-3 lg:flex-1 lg:min-h-[16px] lg:max-h-[40px] lg:items-stretch">
                      <div className="h-3 lg:h-full lg:min-h-[16px] rounded-[3px] overflow-hidden bg-[#E5E0D5]/70 dark:bg-[#262B36]">
                        <div
                          style={{ width: `${Math.max(4, docPct)}%` }}
                          className="h-full rounded-[3px] bg-emerald-600 dark:bg-emerald-500"
                          title={`Governing docs + upstream refs: ${docTotal}`}
                        />
                      </div>
                      <div className="h-3 lg:h-full lg:min-h-[16px] rounded-[3px] overflow-hidden bg-[#E5E0D5]/70 dark:bg-[#262B36]">
                        <div
                          style={{ width: `${Math.max(4, codePct)}%` }}
                          className="h-full rounded-[3px] bg-blue-600 dark:bg-blue-500"
                          title={`Indexed source files: ${mod.astFiles}`}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </CollapsibleSectionCard>
        </div>
        </div>

        {/* Operator panels: rendered inside Providers tab (ADR 018) */}
        <div hidden={section !== 'providers'} className="space-y-4">
          {/* Panel 5: Decision & Live Query Bench */}
          <CollapsibleSectionCard
            id="panel-query-bench"
            title="Decision & Live Query Bench"
            icon={<Search className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
            rightMeta={
              <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                <span>
                  Hit rate{' '}
                  {queryBenchMetrics.hitRatePct !== null
                    ? `${queryBenchMetrics.hitRatePct}%`
                    : '—'}
                </span>
                <span className="text-[#D6D3D1] dark:text-[#374151]">·</span>
                <span>All tracked lookups</span>
              </div>
            }
            explanation="Quantifies memory retrieval effectiveness for autonomous turns and lets developers reproduce exact agent lookups. High hit rates and low lookup latency confirm agents locate symbols and rules on first attempt instead of wasting context tokens on repeated grep searches; the interactive harnesses test remote classifier calibration and verify the exact query results returned to agents."
            collapsed={Boolean(collapsedPanels['queryBench'])}
            helpOpen={Boolean(openHelpPanels['queryBench'])}
            onToggleCollapse={() => togglePanelCollapsed('queryBench')}
            onToggleHelp={() => togglePanelHelp('queryBench')}
          >
            <div className="p-3.5 space-y-3 text-xs lg:flex-1">
              <div className="grid grid-cols-3 gap-2 pb-2.5 border-b border-[#E5E0D5] dark:border-[#262B36]">
                <div>
                  <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                    Index Lookups
                  </div>
                  <div className="mt-0.5 font-mono tabular-nums font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                    {queryBenchMetrics.totalMemoryCalls}{' '}
                    <span className="font-normal text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                      ({queryBenchMetrics.successfulCalls} ok)
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                    Avg Lookup Speed
                  </div>
                  <div className="mt-0.5 font-mono tabular-nums font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                    {queryBenchMetrics.avgLookupMs !== null
                      ? `${queryBenchMetrics.avgLookupMs}ms`
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                    Decision Calls
                  </div>
                  <div className="mt-0.5 font-mono tabular-nums font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                    {queryBenchMetrics.decisionCalls}{' '}
                    <span className="font-normal text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                      {queryBenchMetrics.decisionAvgMs !== null
                        ? `(${queryBenchMetrics.decisionAvgMs}ms)`
                        : ''}
                    </span>
                  </div>
                </div>
              </div>

              {/* Decision Classifier Query Form */}
              <form onSubmit={handleEvaluateDecision} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-[#1C1917] dark:text-[#ECEEF2]">
                    Decision Query
                  </span>
                  <span className="font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                    <OperationalBrandLabel
                      label="remote-classifier"
                      brand={
                        (status?.toolVersions || activity?.toolVersions)?.decisionClassifier
                          .brand || 'SupersonicLabs/Julia-1-ONNX'
                      }
                      version={
                        (status?.toolVersions || activity?.toolVersions)?.decisionClassifier
                          .version
                          ? `ONNX Runtime ${
                              (status?.toolVersions || activity?.toolVersions)!
                                .decisionClassifier.version
                            }`
                          : null
                      }
                      align="right"
                    />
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
                        <OperationalBrandLabel
                          label="remote-classifier"
                          brand={
                            (status?.toolVersions || activity?.toolVersions)?.decisionClassifier
                              .brand || 'SupersonicLabs/Julia-1-ONNX'
                          }
                          version={
                            (status?.toolVersions || activity?.toolVersions)?.decisionClassifier
                              .version
                              ? `ONNX Runtime ${
                                  (status?.toolVersions || activity?.toolVersions)!
                                    .decisionClassifier.version
                                }`
                              : null
                          }
                          align="right"
                        />{' '}
                        · {evalResult.durationMs}ms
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

              {/* Code / Docs Search Form */}
              <form
                onSubmit={handleMemoryQuery}
                className="pt-3 border-t border-[#E5E0D5] dark:border-[#262B36] space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[#1C1917] dark:text-[#ECEEF2]">
                    Live Index Query
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="submit"
                      disabled={memQueryLoading || !memQueryInput.trim()}
                      className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <Search className="w-3 h-3" />
                      <span>{memQueryLoading ? 'Querying...' : 'Query'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCloseMemoryQueryResults}
                      disabled={!memQueryOpen}
                      aria-label="Close query results"
                      title="Close query results"
                      className="inline-flex items-center justify-center p-1 rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] disabled:opacity-40 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={memQueryEngine}
                    onChange={(e) => {
                      const nextEngine = e.target.value === 'docs' ? 'docs' : 'code';
                      setMemQueryEngine(nextEngine);
                      onPatchIndexedDocPrefs({ memQueryEngine: nextEngine });
                    }}
                    aria-label="Index search engine"
                    title={
                      memQueryEngine === 'code'
                        ? resolveEngineDisplay(
                            'codebase-memory',
                            status?.toolVersions || activity?.toolVersions,
                            activity?.servers
                          ).tooltip
                        : resolveEngineDisplay(
                            'ladybug-memory',
                            status?.toolVersions || activity?.toolVersions,
                            activity?.servers
                          ).tooltip
                    }
                    className="px-2 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                  >
                    <option value="code">Source Symbols (Code &amp; Call Graph)</option>
                    <option value="docs">Architecture &amp; Docs (Full-Text Search)</option>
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
                </div>
                {memQueryOpen && memQueryOutput !== null && (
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

        {/* Panel 6: Index & Decision Operations History */}
        <CollapsibleSectionCard
          id="panel-recent-ops"
          title="Index & Decision Operations History"
          icon={<Terminal className="w-3.5 h-3.5 text-[#57534E] dark:text-[#9CA3AF] shrink-0" />}
          rightMeta={
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                {recentOpsEvents.length} events
              </span>
              <TimeWindowSwitch
                value={blockWindows.recentOps}
                onChange={(next) => selectBlockTimeWindow('recentOps', next)}
                label="Operations history time window"
              />
            </div>
          }
          explanation="Operation-level trace of how agents step through discovery, symbol tracing, docs lookup, and index syncs across restarts. Inspecting op sequences, targets, and red failures confirms whether agents trace call paths before editing code and pinpoints failing or mis-scoped queries that cause agent rework."
          collapsed={Boolean(collapsedPanels['recentOps'])}
          helpOpen={Boolean(openHelpPanels['recentOps'])}
          onToggleCollapse={() => togglePanelCollapsed('recentOps')}
          onToggleHelp={() => togglePanelHelp('recentOps')}
        >
          {recentOpsEvents.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#57534E] dark:text-[#9CA3AF]">
              {blockWindows.recentOps === 'all'
                ? 'No operations recorded yet.'
                : `No operations recorded within the last ${blockWindows.recentOps}.`}
            </div>
          ) : (
            <div className="max-h-[540px] overflow-y-auto divide-y divide-[#E5E0D5]/70 dark:divide-[#262B36]/70">
              {recentOpsEvents.map((ev, idx) => {
                const engineMeta = resolveEngineDisplay(
                  ev.server,
                  status?.toolVersions || activity?.toolVersions,
                  activity?.servers
                );
                const rowKey = ev.id || `${ev.server}:${ev.ts}:${ev.op}:${idx}`;
                const isExpanded = Boolean(expandedOpEvents[rowKey]);
                const buttonId = `${opHistoryBaseId}-btn-${idx}`;
                const panelId = `${opHistoryBaseId}-panel-${idx}`;
                const headerPreview = buildOpHeaderPreview(ev.target, ev.detail);
                return (
                  <div key={rowKey} className="font-mono text-[11px] tabular-nums">
                    <button
                      id={buttonId}
                      type="button"
                      aria-expanded={isExpanded}
                      aria-controls={panelId}
                      onClick={() =>
                        setExpandedOpEvents((prev) => ({
                          ...prev,
                          [rowKey]: !prev[rowKey],
                        }))
                      }
                      className="w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left hover:bg-[#FAF8F4] dark:hover:bg-[#1E232D] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <span aria-hidden="true" className="text-[#57534E] dark:text-[#9CA3AF] shrink-0">
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </span>
                        <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2] shrink-0 whitespace-nowrap">
                          <OperationalBrandLabel
                            label={engineMeta.shortLabel}
                            brand={ev.toolBrand || engineMeta.brand}
                            version={ev.toolVersion ?? engineMeta.version}
                            align="left"
                          />
                        </span>
                        <span className="text-[#D6D3D1] dark:text-[#374151] shrink-0">·</span>
                        <span className="text-[#1D4ED8] dark:text-[#60A5FA] shrink-0 whitespace-nowrap">{ev.op}</span>
                        <span
                          className="text-[#57534E] dark:text-[#9CA3AF] flex-1 min-w-0 truncate"
                          title={headerPreview}
                        >
                          {headerPreview}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-[#57534E] dark:text-[#9CA3AF] whitespace-nowrap">
                        <span className={getOpStatusToneClass(ev.status)}>
                          {ev.status}
                        </span>
                        <span>{ev.durationMs}ms</span>
                        <span>{formatClock(ev.ts)}</span>
                      </div>
                    </button>

                    <div
                      id={panelId}
                      role="region"
                      aria-labelledby={buttonId}
                      hidden={!isExpanded}
                      className="px-4 py-3 bg-[#FAF8F4]/85 dark:bg-[#111317]/75 border-t border-[#E5E0D5]/70 dark:border-[#262B36]/70 space-y-2.5 font-sans text-[11px]"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                        <div>
                          <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                            Engine:{' '}
                          </span>
                          <OperationalBrandLabel
                            label={engineMeta.operationalLabel}
                            brand={ev.toolBrand || engineMeta.brand}
                            version={ev.toolVersion ?? engineMeta.version}
                            align="left"
                          />
                        </div>
                        <div>
                          <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                            Operation:{' '}
                          </span>
                          <span className="text-[#1D4ED8] dark:text-[#60A5FA]">{ev.op}</span>
                        </div>
                        <div>
                          <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                            Outcome:{' '}
                          </span>
                          <span className={getOpStatusToneClass(ev.status)}>
                            {ev.status}
                          </span>{' '}
                          ({ev.durationMs}ms)
                        </div>
                        <div>
                          <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                            Recorded:{' '}
                          </span>
                          {ev.ts}
                        </div>
                      </div>

                      <div>
                        <div className="font-semibold text-[#1C1917] dark:text-[#ECEEF2] mb-1">
                          Full Target / Prompt
                        </div>
                        <pre className="p-2.5 rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] font-mono text-[11px] text-[#1C1917] dark:text-[#ECEEF2] whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
                          {ev.target || '—'}
                        </pre>
                      </div>

                      {ev.detail && (
                        <div>
                          <div className="font-semibold text-[#1C1917] dark:text-[#ECEEF2] mb-1">
                            Detail / Output
                          </div>
                          <pre className="p-2.5 rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] font-mono text-[11px] text-[#1C1917] dark:text-[#ECEEF2] whitespace-pre-wrap break-words max-h-80 overflow-y-auto">
                            {ev.detail}
                          </pre>
                        </div>
                      )}

                      <div className="font-mono text-[10px] text-[#57534E] dark:text-[#9CA3AF] break-all">
                        Event ID: {ev.id}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CollapsibleSectionCard>

        {/* Panel 7: Monitored Tools & Auto-Proposed Upgrades */}
        <CollapsibleSectionCard
          id="panel-tool-upgrades"
          title="Monitored Tools & Auto-Proposed Upgrades"
          icon={<ShieldCheck className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
          rightMeta={
            <div className="flex items-center gap-2">
              {toolLastScanAt && (
                <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                  Scanned {formatClock(toolLastScanAt)}
                </span>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleScanToolUpgrades();
                }}
                disabled={toolScanLoading}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${toolScanLoading ? 'animate-spin' : ''}`} />
                <span>{toolScanLoading ? 'Scanning...' : 'Scan Releases & News'}</span>
              </button>
            </div>
          }
          explanation="Audits whether upstream releases across the memory and coding-CLI toolchain solve agent bottlenecks before changing the live environment. Comparing installed release dates and commits against upstream release notes lets developers accept targeted improvements—such as faster symbol indexing or better model routing—while holding back risky updates that could disrupt active agent workflows."
          collapsed={Boolean(collapsedPanels['toolUpgrades'])}
          helpOpen={Boolean(openHelpPanels['toolUpgrades'])}
          onToggleCollapse={() => togglePanelCollapsed('toolUpgrades')}
          onToggleHelp={() => togglePanelHelp('toolUpgrades')}
        >
          <div className="p-3.5 space-y-4 text-xs">
            {/* Monitored Tools Inventory */}
            {toolUpgrades.length === 0 ? (
              <div className="py-4 text-center text-xs text-[#57534E] dark:text-[#9CA3AF]">
                No monitored tool scan records loaded yet. Click Scan Releases &amp; News to inspect upstream versions.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {toolUpgrades.map((tool) => {
                  const installedDateText = formatToolDateAndCommit(
                    tool.installedDate,
                    tool.installedCommit
                  );
                  const latestDateText = formatToolDateAndCommit(
                    tool.latestDate || tool.releasePublishedAt,
                    tool.latestCommit
                  );
                  return (
                    <div
                      key={tool.toolKey}
                      className={`rounded border p-2.5 space-y-1.5 ${
                        tool.upgradeAvailable
                          ? 'border-amber-300 dark:border-amber-800/70 bg-amber-50/40 dark:bg-amber-950/20'
                          : 'border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#1C1917] dark:text-[#ECEEF2] truncate">
                            {tool.displayName}
                          </div>
                          <div className="font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                            {tool.ecosystem} ·{' '}
                            <span className="text-[#1C1917] dark:text-[#ECEEF2]">
                              {tool.installedVersion || '—'}
                            </span>
                            {tool.latestVersion && tool.latestVersion !== tool.installedVersion && (
                              <>
                                {' -> '}
                                <span
                                  className={
                                    tool.upgradeAvailable
                                      ? 'font-semibold text-amber-700 dark:text-amber-400'
                                      : 'text-[#1C1917] dark:text-[#ECEEF2]'
                                  }
                                >
                                  {tool.latestVersion}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="mt-1 grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-0.5 font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                            <span className="truncate">
                              installed:{' '}
                              <span className="text-[#1C1917] dark:text-[#ECEEF2]">
                                {installedDateText}
                              </span>
                            </span>
                            <span className="truncate">
                              latest:{' '}
                              <span
                                className={
                                  tool.upgradeAvailable
                                    ? 'font-semibold text-amber-700 dark:text-amber-400'
                                    : 'text-[#1C1917] dark:text-[#ECEEF2]'
                                }
                              >
                                {latestDateText}
                              </span>
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`font-mono text-[11px] ${
                              tool.upgradeAvailable
                                ? 'text-amber-700 dark:text-amber-400 font-medium'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {tool.upgradeAvailable ? 'Upgrade available' : 'Current'}
                          </span>
                          {tool.releaseUrl && (
                            <a
                              href={tool.releaseUrl}
                              target="_blank"
                              rel="noreferrer"
                              title="Open upstream release notes"
                              aria-label={`Open release notes for ${tool.displayName}`}
                              className="text-[#1D4ED8] dark:text-[#60A5FA] hover:opacity-80"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      </div>
                      {tool.releaseNews && (
                        <p className="text-[11px] text-[#57534E] dark:text-[#9CA3AF] leading-relaxed whitespace-pre-wrap break-words">
                          {tool.releaseNews}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Auto-Proposed Upgrade Queue */}
            {(() => {
              const proposalsWindow = blockWindows.toolProposals;
              const sinceMs = resolveTimeWindowSinceMs(proposalsWindow);
              const visibleProposals = sinceMs
                ? toolProposals.filter((p) => {
                    const ts = Date.parse(p.updatedAt || p.createdAt || '');
                    return !Number.isNaN(ts) && ts >= sinceMs;
                  })
                : toolProposals;
              const openVisibleCount = visibleProposals.filter((p) => p.status === 'open').length;
              return (
                <div className="pt-3 border-t border-[#E5E0D5] dark:border-[#262B36] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                      Upgrade Proposals ({openVisibleCount} open · {visibleProposals.length} shown
                      {proposalsWindow !== 'all' ? ` in ${proposalsWindow}` : ''})
                    </h4>
                    <TimeWindowSwitch
                      value={proposalsWindow}
                      onChange={(next) => selectBlockTimeWindow('toolProposals', next)}
                      label="Upgrade proposals time window"
                    />
                  </div>

                  {visibleProposals.length === 0 ? (
                    <div className="py-3 text-xs text-[#57534E] dark:text-[#9CA3AF]">
                      {toolProposals.length === 0
                        ? 'No upgrade proposals generated yet.'
                        : `No upgrade proposals recorded within the last ${proposalsWindow}.`}
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E5E0D5] dark:divide-[#262B36] border border-[#E5E0D5] dark:border-[#262B36] rounded">
                      {visibleProposals.map((prop) => {
                        const isOpen = prop.status === 'open';
                        const isActing = actingProposalId === prop.proposalId;
                        const proposalAdrPath = prop.adrPath || null;
                        const createdLabel = prop.createdAt
                          ? `${prop.createdAt.replace('T', ' ').slice(0, 16)} UTC`
                          : '—';
                        return (
                          <div
                            key={prop.proposalId}
                            role={proposalAdrPath ? 'button' : undefined}
                            tabIndex={proposalAdrPath ? 0 : undefined}
                            title={
                              proposalAdrPath
                                ? `Open governing ADR (${proposalAdrPath})`
                                : undefined
                            }
                            onClick={
                              proposalAdrPath
                                ? () => void handleOpenDoc(proposalAdrPath, { fromArchMap: true })
                                : undefined
                            }
                            onKeyDown={
                              proposalAdrPath
                                ? (e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      void handleOpenDoc(proposalAdrPath, { fromArchMap: true });
                                    }
                                  }
                                : undefined
                            }
                            className={`p-3 flex flex-col sm:flex-row sm:items-stretch justify-between gap-3 bg-[#FFFFFF] dark:bg-[#171A21] ${
                              proposalAdrPath
                                ? 'cursor-pointer hover:bg-[#FAF8F4] dark:hover:bg-[#1E232D] transition-colors focus:outline-none focus:ring-1 focus:ring-[#1D4ED8]'
                                : ''
                            }`}
                          >
                            <div className="space-y-1 flex-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                                  {prop.title}
                                </span>
                                <span
                                  className={`font-mono text-[11px] ${
                                    prop.status === 'accepted'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : prop.status === 'dismissed'
                                        ? 'text-[#57534E] dark:text-[#9CA3AF]'
                                        : 'text-amber-700 dark:text-amber-400 font-medium'
                                  }`}
                                >
                                  [{prop.status}]
                                </span>
                                {prop.releaseUrl && (
                                  <a
                                    href={prop.releaseUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex items-center gap-1 text-[11px] text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                                  >
                                    <span>Release</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                              </div>
                              <p className="text-[11px] text-[#57534E] dark:text-[#9CA3AF] leading-relaxed">
                                {prop.summary}
                              </p>
                              <div className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span>
                                  {prop.toolKey} · {prop.fromVersion || 'untracked'} -&gt;{' '}
                                  {prop.toVersion} · trigger: {prop.triggerKind}
                                </span>
                                {proposalAdrPath && (
                                  <span className="inline-flex items-center gap-1 text-[#1D4ED8] dark:text-[#60A5FA]">
                                    <FileText className="w-3 h-3 shrink-0" />
                                    <span>{proposalAdrPath}</span>
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex sm:flex-col items-end justify-between gap-2 shrink-0">
                              <div className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF] whitespace-nowrap">
                                {createdLabel}
                              </div>

                              {isOpen && (
                                <div className="flex flex-col gap-1.5 w-24 shrink-0">
                                  <button
                                    type="button"
                                    disabled={isActing}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleProposalAction(prop.proposalId, 'accepted');
                                    }}
                                    className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap disabled:opacity-50"
                                  >
                                    <Check className="w-3 h-3" />
                                    <span>Accept</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isActing}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleProposalAction(prop.proposalId, 'dismissed');
                                    }}
                                    className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] whitespace-nowrap disabled:opacity-50"
                                  >
                                    <X className="w-3 h-3" />
                                    <span>Dismiss</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                )}
              </div>
              );
            })()}
          </div>
        </CollapsibleSectionCard>
        </div>
      </div>

      {/* Sub-Tab 2: Architecture Map */}
      <div
        id="mem-subpanel-architecture"
        role="tabpanel"
        aria-labelledby="mem-subtab-architecture"
        hidden={section !== 'memory' || subTab !== 'architecture'}
        className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:items-stretch"
      >
        <CollapsibleSectionCard
          id="panel-arch-map"
          title="Architecture & Dependency Map"
          icon={<Layers className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
          rightMeta={
            <span className="font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
              Click any crate to inspect
            </span>
          }
          explanation="Visualizes module coupling and structural blast radius to verify whether agent edits respect architectural boundaries. Highlighting a target crate shows every upstream caller and downstream dependency an agent should traverse via graph queries before modifying shared interfaces."
          collapsed={Boolean(collapsedPanels['archMap'])}
          helpOpen={Boolean(openHelpPanels['archMap'])}
          onToggleCollapse={() => togglePanelCollapsed('archMap')}
          onToggleHelp={() => togglePanelHelp('archMap')}
          className="lg:col-span-7"
        >
          <div className="p-3.5 flex-1 flex flex-col">
            <div
              ref={archWrapRef}
              className="rounded-md border border-[#E5E0D5] dark:border-[#262B36] overflow-hidden lg:relative lg:flex-1 min-h-[260px]"
            >
            <svg
              viewBox={`0 0 620 ${svgH}`}
              preserveAspectRatio="xMidYMid meet"
              className="w-full h-auto lg:absolute lg:inset-0 lg:h-full block"
              role="img"
              aria-label="Workspace module architecture diagram"
            >
              <defs>
                <marker
                  id="sync-arch-arrow"
                  markerWidth="8"
                  markerHeight="8"
                  refX="6"
                  refY="4"
                  orient="auto"
                >
                  <path d="M0,1 L7,4 L0,7 Z" fill={svgPalette.arrow} />
                </marker>
                <marker
                  id="sync-arch-arrow-active"
                  markerWidth="8"
                  markerHeight="8"
                  refX="6"
                  refY="4"
                  orient="auto"
                >
                  <path d="M0,1 L7,4 L0,7 Z" fill={svgPalette.arrowActive} />
                </marker>
              </defs>

              <rect x="0" y="0" width="620" height={svgH} fill={svgPalette.panelBg} />

              {/* Layer backdrops */}
              <rect
                x="18"
                y="16"
                width="584"
                height={layer1H}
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
                y={layer2Y}
                width="584"
                height={layer1H}
                rx="8"
                fill={svgPalette.layerBg}
                stroke={svgPalette.layerStroke}
              />
              <text
                x="28"
                y={layer2Y + 16}
                fontSize="10"
                fontWeight="600"
                fill={svgPalette.textMuted}
              >
                LAYER 2 · SHARED ISOMORPHIC LEPTOS UI &amp; CRDT CORE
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
                      activeEdge ? 'url(#sync-arch-arrow-active)' : 'url(#sync-arch-arrow)'
                    }
                  />
                );
              })}

              {/* Crate nodes */}
              {(graph?.crates || []).map((c) => {
                const box = crateCoords[c.name];
                if (!box) return null;
                const selected = c.name === selectedCrate;
                const cy = box.y + box.h / 2;
                const isExpandedNode = box.h >= 92;
                const govCount = (graph?.governs || []).filter((g) => g.crate === c.name).length;
                const respLines: string[] = [];
                if (box.h >= 114 && c.responsibility) {
                  const words = c.responsibility.trim().split(/\s+/);
                  let cur = '';
                  for (const w of words) {
                    const next = cur ? `${cur} ${w}` : w;
                    if (next.length <= 34) {
                      cur = next;
                    } else {
                      respLines.push(cur);
                      cur = w;
                      if (respLines.length >= 2) break;
                    }
                  }
                  if (cur && respLines.length < 2) {
                    respLines.push(cur);
                  } else if (cur && respLines.length === 2) {
                    respLines[1] = respLines[1].replace(/\s+\S*$/, '') + '…';
                  }
                }
                return (
                  <g
                    key={c.name}
                    className="cursor-pointer"
                    onClick={() => selectCrate(c.name)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        selectCrate(c.name);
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
                    {!isExpandedNode ? (
                      <>
                        <text
                          x={box.x + 12}
                          y={cy - 12}
                          fontSize="12"
                          fontWeight="700"
                          fontFamily="monospace"
                          fill={svgPalette.textPrimary}
                        >
                          {c.name}
                        </text>
                        <text
                          x={box.x + 12}
                          y={cy + 5}
                          fontSize="10"
                          fill={svgPalette.textMuted}
                        >
                          {c.path} · {c.layer}
                        </text>
                        <text
                          x={box.x + 12}
                          y={cy + 21}
                          fontSize="10"
                          fontFamily="monospace"
                          fill={svgPalette.textMuted}
                        >
                          {c.astFiles ?? 0} files · {c.astNodes ?? 0} nodes · {c.status}
                        </text>
                      </>
                    ) : (
                      <>
                        <text
                          x={box.x + 12}
                          y={box.y + 22}
                          fontSize="12.5"
                          fontWeight="700"
                          fontFamily="monospace"
                          fill={svgPalette.textPrimary}
                        >
                          {c.name}
                        </text>
                        <text
                          x={box.x + box.w - 12}
                          y={box.y + 22}
                          textAnchor="end"
                          fontSize="10"
                          fontFamily="monospace"
                          fill={svgPalette.textMuted}
                        >
                          {c.status}
                        </text>
                        <line
                          x1={box.x + 12}
                          y1={box.y + 32}
                          x2={box.x + box.w - 12}
                          y2={box.y + 32}
                          stroke={svgPalette.layerStroke}
                          strokeWidth="1"
                        />
                        <text
                          x={box.x + 12}
                          y={box.y + 49}
                          fontSize="10.5"
                          fontFamily="monospace"
                          fill={svgPalette.textMuted}
                        >
                          {c.path} · {c.layer}
                        </text>
                        {respLines.map((line, idx) => (
                          <text
                            key={idx}
                            x={box.x + 12}
                            y={box.y + 67 + idx * 14}
                            fontSize="10"
                            fill={svgPalette.textMuted}
                          >
                            {line}
                          </text>
                        ))}
                        <line
                          x1={box.x + 12}
                          y1={box.y + box.h - 28}
                          x2={box.x + box.w - 12}
                          y2={box.y + box.h - 28}
                          stroke={svgPalette.layerStroke}
                          strokeWidth="1"
                        />
                        <text
                          x={box.x + 12}
                          y={box.y + box.h - 11}
                          fontSize="10.5"
                          fontFamily="monospace"
                          fill={svgPalette.textPrimary}
                        >
                          {c.astFiles ?? 0} files · {(c.astNodes ?? 0).toLocaleString()} nodes
                        </text>
                        <text
                          x={box.x + box.w - 12}
                          y={box.y + box.h - 11}
                          textAnchor="end"
                          fontSize="10.5"
                          fontFamily="monospace"
                          fill={selected ? svgPalette.arrowActive : svgPalette.textMuted}
                        >
                          {govCount} docs
                        </text>
                      </>
                    )}
                  </g>
                );
              })}
            </svg>
            </div>
          </div>
        </CollapsibleSectionCard>

        {/* Right: Module Inspector */}
        <CollapsibleSectionCard
          id="panel-arch-inspector"
          title={
            activeCrateData
              ? `Module Inspector · ${activeCrateData.crate.name}`
              : 'Module Inspector'
          }
          icon={<GitBranch className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
          rightMeta={
            activeCrateData ? (
              <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                {activeCrateData.crate.astFiles ?? 0} files ·{' '}
                {(activeCrateData.crate.astNodes ?? 0).toLocaleString()} nodes
              </span>
            ) : undefined
          }
          explanation="Connects a module's code footprint directly to its governing specifications and upstream origins to evaluate agent compliance on complex changes. Reviewing linked specs alongside AST counts shows whether agents have clear written guardrails for a crate or operate on underspecified code."
          collapsed={Boolean(collapsedPanels['archInspector'])}
          helpOpen={Boolean(openHelpPanels['archInspector'])}
          onToggleCollapse={() => togglePanelCollapsed('archInspector')}
          onToggleHelp={() => togglePanelHelp('archInspector')}
          className="lg:col-span-5"
        >
          <div className="p-3.5 space-y-3 text-xs">
            {!activeCrateData ? (
              <div className="py-12 text-center text-[#57534E] dark:text-[#9CA3AF]">
                Select a crate on the diagram to inspect its relationships.
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-2 pb-2 border-b border-[#E5E0D5] dark:border-[#262B36]">
                  <div>
                    <div className="font-mono text-sm font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                      {activeCrateData.crate.name}
                    </div>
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
                            onClick={() => selectCrate(d)}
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
                            onClick={() => selectCrate(u)}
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
                    No linked specification docs.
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
          </div>
        </CollapsibleSectionCard>
      </div>

      {/* Sub-Tab 3: Indexed Docs (100% List <-> 50/50 Inline Split <-> 100% Editor) */}
      <div
        id="mem-subpanel-docs"
        role="tabpanel"
        aria-labelledby="mem-subtab-docs"
        hidden={section !== 'memory' || subTab !== 'docs'}
        className="space-y-3"
      >
        {(() => {
          const viewerActive = docPaneOpen && Boolean(openDoc || loadingDoc);
          const showSplit = viewerActive && !docListCollapsed;
          return (
            <div
              ref={docsSplitContainerRef}
              style={
                showSplit
                  ? ({
                      '--docs-split-cols': `minmax(220px, calc(${docSplitPct}% - 6px)) 12px minmax(260px, 1fr)`,
                    } as CSSProperties)
                  : undefined
              }
              className={`grid items-stretch ${
                showSplit
                  ? 'gap-4 md:gap-0 grid-cols-1 md:[grid-template-columns:var(--docs-split-cols)]'
                  : 'gap-4 grid-cols-1'
              }`}
            >
              {(!viewerActive || !docListCollapsed) && (
                <CollapsibleSectionCard
                  id="panel-docs-list"
                  title={`Indexed Docs (${filteredDocs.length} / ${graph?.docs.length ?? 0})`}
                  icon={<FileText className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
                  layoutBreakpoint="md"
                  rightMeta={
                    <div
                      className="flex items-center gap-1.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {!docPaneOpen && (selectedDocPath || filteredDocs[0]?.path || graph?.docs[0]?.path) && (
                        <button
                          type="button"
                          onClick={() => void handleOpenSelectedPane()}
                          aria-label="Open document viewer and editor"
                          title={`Open viewer/editor for ${selectedDocPath || filteredDocs[0]?.path || graph?.docs[0]?.path}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#E5E0D5] dark:border-[#262B36] text-[11px] font-medium text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#FAF8F4] dark:hover:bg-[#111317] whitespace-nowrap shrink-0"
                        >
                          <PanelRightOpen className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" />
                          <span>Open Editor</span>
                        </button>
                      )}
                      {viewerActive && (
                        <button
                          type="button"
                          onClick={handleCollapseDocsList}
                          aria-label="Collapse indexed docs list"
                          title="Collapse docs list for full-width reading & editing"
                          className="inline-flex items-center justify-center p-1.5 rounded border border-[#E5E0D5] dark:border-[#262B36] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] hover:bg-[#FAF8F4] dark:hover:bg-[#111317] shrink-0"
                        >
                          <PanelLeftClose className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  }
                  explanation="Audits the specification corpus—ADRs, user guides, skills, and architecture notes—available to ground coding agents during retrieval. Tracking category balance, status, and diagram attachments verifies that design decisions agents depend on are actually indexed and discoverable via full-text search."
                  collapsed={Boolean(collapsedPanels['docsList'])}
                  helpOpen={Boolean(openHelpPanels['docsList'])}
                  onToggleCollapse={() => togglePanelCollapsed('docsList')}
                  onToggleHelp={() => togglePanelHelp('docsList')}
                  expandedClassName={
                    viewerActive ? 'md:h-[144vh] min-h-[46rem] overflow-hidden' : ''
                  }
                >
                  <div className="flex-1 min-h-0 flex flex-col">
                    <div className="p-3.5 pb-2.5 space-y-2.5 border-b border-[#E5E0D5] dark:border-[#262B36] shrink-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="relative flex-1 min-w-[200px]">
                          <Search className="w-3.5 h-3.5 text-[#57534E] dark:text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={docSearch}
                            onChange={(e) => handleDocSearchChange(e.target.value)}
                            placeholder="Filter indexed ADRs, guides, ops, and skills..."
                            aria-label="Filter indexed documentation"
                            className="w-full pl-8 pr-3 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] focus:outline-none focus:ring-1 focus:ring-[#1D4ED8]"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-1 text-xs">
                          <button
                            type="button"
                            onClick={() => handleDocKindChange('all')}
                            className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap ${
                              docKindFilter === 'all'
                                ? 'bg-[#1D4ED8] text-white'
                                : 'bg-[#FAF8F4] dark:bg-[#111317] text-[#57534E] dark:text-[#9CA3AF] border border-[#E5E0D5] dark:border-[#262B36]'
                            }`}
                          >
                            All ({searchMatchedDocs.length})
                          </button>
                          {filteredDocKindStats.map((k) => (
                            <button
                              key={k.kind}
                              type="button"
                              onClick={() => handleDocKindChange(k.kind)}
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
                        viewerActive
                          ? 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden'
                          : ''
                      }`}
                    >
                      {filteredDocs.map((doc) => {
                        const isSelected = selectedDocPath === doc.path;
                        return (
                          <button
                            key={doc.path}
                            type="button"
                            aria-current={isSelected ? 'true' : undefined}
                            onClick={() => void handleOpenDoc(doc.path)}
                            className={`w-full py-2.5 px-2 rounded text-left transition-colors flex flex-wrap items-start justify-between gap-2 ${
                              isSelected
                                ? 'bg-[#EFF6FF] dark:bg-[#1E293B]'
                                : 'hover:bg-[#FAF8F4] dark:hover:bg-[#1E232D]'
                            }`}
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center justify-between gap-2 min-w-0">
                                <div className="text-xs font-semibold text-[#1C1917] dark:text-[#ECEEF2] flex items-center gap-1.5 min-w-0">
                                  <FileText
                                    className={`w-3.5 h-3.5 shrink-0 ${
                                      isSelected
                                        ? 'text-[#1D4ED8] dark:text-[#93C5FD]'
                                        : 'text-[#57534E] dark:text-[#9CA3AF]'
                                    }`}
                                  />
                                  <span className="truncate">{doc.title}</span>
                                </div>
                                {doc.hasImages && (
                                  <span
                                    title={`Contains ${doc.imageCount ?? 1} embedded ${
                                      (doc.imageCount ?? 1) === 1 ? 'image' : 'images'
                                    }`}
                                    aria-label={`Contains ${doc.imageCount ?? 1} embedded ${
                                      (doc.imageCount ?? 1) === 1 ? 'image' : 'images'
                                    }`}
                                    className="inline-flex items-center justify-center shrink-0 text-[#1D4ED8] dark:text-[#60A5FA]"
                                  >
                                    <ImageIcon className="w-3.5 h-3.5" />
                                  </span>
                                )}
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
                  </div>
                </CollapsibleSectionCard>
              )}

              {showSplit && (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize indexed docs list and editor panels"
                  aria-valuemin={25}
                  aria-valuemax={75}
                  aria-valuenow={docSplitPct}
                  tabIndex={0}
                  title={`Drag divider to resize (${docSplitPct}% / ${100 - docSplitPct}%). Double-click to reset.`}
                  onPointerDown={handleDocsSplitPointerDown}
                  onKeyDown={handleDocsSplitKeyDown}
                  onDoubleClick={() => commitDocSplitPct(50)}
                  className={`hidden md:flex items-center justify-center cursor-col-resize select-none touch-none group focus:outline-none ${
                    draggingDocSplit ? 'opacity-100' : ''
                  }`}
                >
                  <div
                    className={`w-1 rounded-full transition-colors flex items-center justify-center ${
                      draggingDocSplit
                        ? 'h-full bg-[#1D4ED8] dark:bg-[#60A5FA]'
                        : 'h-24 bg-[#D6D3D1] dark:bg-[#262B36] group-hover:bg-[#1D4ED8] group-focus-visible:bg-[#1D4ED8] dark:group-hover:bg-[#60A5FA] dark:group-focus-visible:bg-[#60A5FA] group-hover:h-40'
                    }`}
                  >
                    <GripVertical className="w-3 h-3 text-[#57534E] dark:text-[#9CA3AF] opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
                  </div>
                </div>
              )}

              {viewerActive && (
                <CollapsibleSectionCard
                  id="panel-doc-viewer"
                  title={openDoc?.path || selectedDocPath || 'Document'}
                  layoutBreakpoint="md"
                  leftAction={
                    docListCollapsed ? (
                      <button
                        type="button"
                        onClick={handleExpandDocsListSplit}
                        aria-label="Expand indexed docs list"
                        title="Show indexed docs list (50/50 split)"
                        className="inline-flex items-center justify-center p-1.5 rounded border border-[#E5E0D5] dark:border-[#262B36] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] hover:bg-[#FAF8F4] dark:hover:bg-[#111317] shrink-0"
                      >
                        <PanelLeftOpen className="w-3.5 h-3.5" />
                      </button>
                    ) : undefined
                  }
                  icon={<BookOpen className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
                  rightMeta={
                    <div
                      className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {openDoc && (
                        <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF] shrink-0">
                          {(openDoc.sizeBytes / 1024).toFixed(1)} KB
                        </span>
                      )}
                      {isDocDirty && (
                        <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap shrink-0">
                          · Unsaved
                        </span>
                      )}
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
                              onClick={() => {
                                if (item.id === 'edit' && openDoc && !isDocDirty) {
                                  setDocDraft(openDoc.content);
                                }
                                selectDocMode(item.id);
                              }}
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

                      {docMode === 'edit' && openDoc && (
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
                  }
                  explanation="Inspects and refines the exact Markdown and architectural diagrams indexed into agent memory without breaking synchronization. Editing outdated ambiguity out of high-traffic specs immediately updates the Docs Graph so subsequent agent queries enforce corrected rules on the next turn."
                  collapsed={Boolean(collapsedPanels['docViewer'])}
                  helpOpen={Boolean(openHelpPanels['docViewer'])}
                  onToggleCollapse={() => togglePanelCollapsed('docViewer')}
                  onToggleHelp={() => togglePanelHelp('docViewer')}
                  expandedClassName="md:h-[144vh] min-h-[46rem] overflow-hidden"
                >
                  {pendingDocAction && openDoc && (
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
                              setDocDraft(openDoc.content);
                              closeDocViewerPane();
                            } else {
                              void loadDocImmediate(act.path, { openPane: true });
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

                  <div className="p-4 flex-1 overflow-y-auto overflow-x-hidden min-h-0 min-w-0 flex flex-col">
                    {loadingDoc || !openDoc ? (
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
                          className="w-full flex-1 min-h-[32rem] p-3.5 rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-xs font-mono text-[#1C1917] dark:text-[#ECEEF2] leading-relaxed focus:outline-none focus:border-[#1D4ED8] resize-none"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#57534E] dark:text-[#9CA3AF] tabular-nums shrink-0">
                          <span>
                            Saving updates workspace file, Architecture &amp; Docs Graph, Source Symbol
                            Graph, and Sync Console changes.
                          </span>
                          <span>{docDraft.split('\n').length} lines · Ctrl/Cmd+S to save</span>
                        </div>
                      </div>
                    ) : docMode === 'raw' ? (
                      <pre className="font-mono text-xs leading-relaxed text-[#1C1917] dark:text-[#ECEEF2] whitespace-pre-wrap break-words [overflow-wrap:anywhere] max-w-full">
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
                </CollapsibleSectionCard>
              )}
            </div>
          );
        })()}
      </div>

      {/* Sub-Tab 4: Lessons & Cross-Account Sync */}
      <div
        id="mem-subpanel-lessons"
        role="tabpanel"
        aria-labelledby="mem-subtab-lessons"
        hidden={section !== 'memory' || subTab !== 'lessons'}
        className="space-y-4"
      >
        <CollapsibleSectionCard
          id="panel-lessons-manage"
          title="Cross-Account Lesson Persistence"
          icon={<ShieldCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />}
          explanation="Converts recurring agent mistakes, edge-case failures, and review corrections into permanent operational guardrails across all contributor accounts. Recording concrete constraints in shared storage and the Docs Graph reduces repeat defect loops when different agents or sessions touch related subsystems."
          collapsed={Boolean(collapsedPanels['lessonsManage'])}
          helpOpen={Boolean(openHelpPanels['lessonsManage'])}
          onToggleCollapse={() => togglePanelCollapsed('lessonsManage')}
          onToggleHelp={() => togglePanelHelp('lessonsManage')}
        >
          <div className="p-3.5 text-xs">
            <form
              onSubmit={handleCreateLesson}
              className="space-y-2.5"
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
                  placeholder="Concise, actionable engineering lesson..."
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
          </div>
        </CollapsibleSectionCard>

        <CollapsibleSectionCard
          id="panel-lessons-list"
          title={`Persisted Lessons (${filteredLessons.length})`}
          rightMeta={
            <input
              type="text"
              value={lessonFilter}
              onChange={(e) => setLessonFilter(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              placeholder="Filter lessons..."
              aria-label="Filter persisted lessons"
              className="px-2.5 py-1 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
            />
          }
          explanation="Evaluates the maturity and coverage of verified guardrails actively constraining agent behavior across sessions. Filtering existing lessons reveals which failure classes have encoded rules—and where recurring review friction points to missing rules."
          collapsed={Boolean(collapsedPanels['lessonsList'])}
          helpOpen={Boolean(openHelpPanels['lessonsList'])}
          onToggleCollapse={() => togglePanelCollapsed('lessonsList')}
          onToggleHelp={() => togglePanelHelp('lessonsList')}
        >
          <div className="px-3.5 py-1.5 divide-y divide-[#E5E0D5] dark:divide-[#262B36]">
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
        </CollapsibleSectionCard>
      </div>

      {/* Sub-Tab 5: Shared Session History (DBOS + SQL Query View) */}
      <div
        id="mem-subpanel-sessions"
        role="tabpanel"
        aria-labelledby="mem-subtab-sessions"
        hidden={section !== 'memory' || subTab !== 'sessions'}
        className="space-y-4"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:items-stretch">
          {/* Left: Record Session Event Form (DBOS Workflow) */}
          <CollapsibleSectionCard
            id="panel-session-record"
            title="Record Session Event"
            icon={<Plus className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
            explanation="Captures high-signal decisions, handoffs, and unresolved questions so context survives session resets and account switches without repetitive prompting. Complete structured handoffs reduce onboarding overhead for coding agents and preserve alignment across parallel workstreams."
            collapsed={Boolean(collapsedPanels['sessionRecord'])}
            helpOpen={Boolean(openHelpPanels['sessionRecord'])}
            onToggleCollapse={() => togglePanelCollapsed('sessionRecord')}
            onToggleHelp={() => togglePanelHelp('sessionRecord')}
            className="lg:col-span-5"
          >
            <form
              onSubmit={handleRecordSessionEvent}
              className="p-3.5 flex-1 flex flex-col gap-2 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 shrink-0">
                <select
                  value={newEventAuthor || sessionAuthorOptions[0] || ''}
                  onChange={(e) => setNewEventAuthor(e.target.value)}
                  aria-label="Session event author email"
                  className="px-2 py-1.5 text-xs font-mono rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                >
                  {sessionAuthorOptions.length === 0 ? (
                    <option value="">Workspace author</option>
                  ) : (
                    sessionAuthorOptions.map((email) => (
                      <option key={email} value={email}>
                        {email}
                      </option>
                    ))
                  )}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={newEventAction}
                    onChange={(e) => setNewEventAction(e.target.value)}
                    aria-label="Session event action type"
                    className="px-2 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                  >
                    <option value="work">work</option>
                    <option value="chat-turn">chat-turn</option>
                    <option value="decision">decision</option>
                    <option value="discussion">discussion</option>
                    <option value="failed-attempt">failed-attempt</option>
                    <option value="troubleshooting">troubleshooting</option>
                    <option value="verification">verification</option>
                    <option value="schema">schema</option>
                    <option value="doc-edit">doc-edit</option>
                    <option value="sync-push">sync-push</option>
                    <option value="lesson">lesson</option>
                    <option value="note">note</option>
                  </select>
                  <select
                    value={newEventStatus}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewEventStatus(
                        val === 'in_progress' || val === 'blocked' || val === 'failed'
                          ? val
                          : 'completed'
                      );
                    }}
                    aria-label="Session event status"
                    className="px-2 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                  >
                    <option value="completed">completed</option>
                    <option value="in_progress">in_progress</option>
                    <option value="blocked">blocked</option>
                    <option value="failed">failed</option>
                  </select>
                </div>
              </div>
              <input
                type="text"
                required
                value={newEventTitle}
                onChange={(e) => setNewEventTitle(e.target.value)}
                placeholder="Concise action title..."
                aria-label="Session event title"
                className="w-full px-2.5 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] shrink-0"
              />
              <textarea
                required
                rows={4}
                value={newEventSummary}
                onChange={(e) => setNewEventSummary(e.target.value)}
                placeholder="Engineering details and outcomes..."
                aria-label="Session event summary"
                className="w-full flex-1 min-h-[120px] px-2.5 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] resize-y"
              />
              {newEventAction === 'failed-attempt' && (
                <input
                  type="text"
                  value={newEventErrorOutput}
                  onChange={(e) => setNewEventErrorOutput(e.target.value)}
                  placeholder="Error output or failure stack snippet..."
                  aria-label="Failed attempt error output"
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] shrink-0"
                />
              )}
              {newEventAction === 'troubleshooting' && (
                <input
                  type="text"
                  value={newEventRejected}
                  onChange={(e) => setNewEventRejected(e.target.value)}
                  placeholder="Rejected alternatives & root cause rationale..."
                  aria-label="Rejected alternatives"
                  className="w-full px-2.5 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] shrink-0"
                />
              )}
              {newEventAction === 'verification' && (
                <input
                  type="text"
                  value={newEventVerificationTarget}
                  onChange={(e) => setNewEventVerificationTarget(e.target.value)}
                  placeholder="Verification target (URL, selector, command, or test suite)..."
                  aria-label="Verification target"
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] shrink-0"
                />
              )}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <input
                  type="text"
                  value={newEventFiles}
                  onChange={(e) => setNewEventFiles(e.target.value)}
                  placeholder="Files changed (comma-separated, optional)"
                  aria-label="Files changed"
                  className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs font-mono rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                />
                <button
                  type="submit"
                  disabled={savingSessionEvent || !newEventTitle.trim() || !newEventSummary.trim()}
                  className="px-3 py-1.5 text-xs font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  {savingSessionEvent ? 'Recording...' : 'Run DBOS Workflow'}
                </button>
              </div>
            </form>
          </CollapsibleSectionCard>

          {/* Right: SQL Query View */}
          <CollapsibleSectionCard
            id="panel-session-sql"
            title="SQL Query View"
            icon={<Terminal className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
            explanation="Runs analytical queries across historical session logs, CI outcomes, and tool-upgrade decisions to measure long-horizon agent reliability. Auditing frequency of blocked states, failed workflows, and multi-session handoffs exposes systemic workflow friction over time."
            collapsed={Boolean(collapsedPanels['sessionSql'])}
            helpOpen={Boolean(openHelpPanels['sessionSql'])}
            onToggleCollapse={() => togglePanelCollapsed('sessionSql')}
            onToggleHelp={() => togglePanelHelp('sessionSql')}
            className="lg:col-span-7"
          >
            {(() => {
              const expandSqlEditor =
                !sqlError && (!sqlResult || Boolean(collapsedPanels['sessionSqlResults']));
              return (
                <div className="p-3.5 flex-1 flex flex-col gap-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {sessionPresets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        title={preset.description}
                        onClick={() => {
                          setSqlInput(preset.sql);
                          setSqlError(null);
                        }}
                        className="px-2 py-1 text-[11px] font-medium rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] whitespace-nowrap shrink-0"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <form
                    onSubmit={(e) => void handleRunSessionSqlQuery(e, 1)}
                    className={
                      expandSqlEditor
                        ? 'flex-1 flex flex-col gap-2.5'
                        : 'shrink-0 flex flex-col gap-2.5'
                    }
                  >
                    <textarea
                      rows={4}
                      spellCheck={false}
                      value={sqlInput}
                      onChange={(e) => setSqlInput(e.target.value)}
                      aria-label="SQL query editor"
                      placeholder="SELECT ... FROM sync_console.session_events_view ORDER BY created_at DESC;"
                      className={`w-full px-2.5 py-2 text-xs font-mono leading-relaxed rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] focus:outline-none focus:border-[#1D4ED8] resize-y ${
                        expandSqlEditor ? 'flex-1 min-h-[112px]' : 'min-h-[104px]'
                      }`}
                    />

                    {/* Run Bar + Inline Row/Latency Metrics + Persistently Collapsible Resultset Header */}
                    <div className="relative shrink-0 flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317]">
                      <div className="relative z-10 flex flex-wrap items-center gap-2.5">
                        <button
                          type="submit"
                          disabled={sqlRunning || !sqlInput.trim()}
                          className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <Search className="w-3 h-3" />
                          <span>{sqlRunning ? 'Executing...' : 'Run SQL Query'}</span>
                        </button>
                        {sqlResult && (
                          <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                            {sqlResult.totalRows > 0
                              ? `${(sqlResult.page - 1) * sqlResult.pageSize + 1}–${(sqlResult.page - 1) * sqlResult.pageSize + sqlResult.rowCount} of ${sqlResult.totalRows} ${sqlResult.totalRows === 1 ? 'row' : 'rows'}`
                              : '0 rows'}
                            {sqlHasActiveFilters ? ` (${filteredSqlRows.length} shown)` : ''} ·{' '}
                            {sqlResult.durationMs}ms
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => togglePanelCollapsed('sessionSqlResults')}
                        aria-expanded={!collapsedPanels['sessionSqlResults']}
                        aria-controls="session-sql-results-body"
                        aria-label={
                          collapsedPanels['sessionSqlResults']
                            ? 'Expand SQL result set'
                            : 'Collapse SQL result set'
                        }
                        className="ml-auto inline-flex items-center gap-1.5 text-[11px] font-mono text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] focus:outline-none after:content-[''] after:absolute after:inset-0"
                      >
                        {collapsedPanels['sessionSqlResults'] ? (
                          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                        )}
                      </button>
                    </div>
                  </form>

              {sqlError && (
                <div
                  role="alert"
                  className="px-3 py-2 rounded border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-300"
                >
                  {sqlError}
                </div>
              )}

              {sqlResult && !collapsedPanels['sessionSqlResults'] && (
                <div id="session-sql-results-body" className="space-y-2">
                  {/* Dynamic Column-Aware Filter Bar */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {sqlCategoricalColumns.map(({ column, values }) => (
                      <select
                        key={column}
                        value={sqlColumnFilters[column] || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSqlColumnFilters((prev) => ({ ...prev, [column]: val }));
                        }}
                        aria-label={`Filter result by ${column}`}
                        className="px-2 py-1 text-[11px] font-mono rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] max-w-[180px]"
                      >
                        <option value="">{column}: all</option>
                        {values.map((val) => (
                          <option key={val} value={val}>
                            {val}
                          </option>
                        ))}
                      </select>
                    ))}
                    {sqlResult.columns.length > 0 && (
                      <>
                        <select
                          value={sqlTargetColumn}
                          onChange={(e) => setSqlTargetColumn(e.target.value)}
                          aria-label="Select SQL result search column"
                          className="px-2 py-1 text-[11px] font-mono rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                        >
                          <option value="__all__">All columns</option>
                          {sqlResult.columns.map((col) => (
                            <option key={col} value={col}>
                              {col}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={sqlTextFilter}
                          onChange={(e) => setSqlTextFilter(e.target.value)}
                          placeholder="Filter returned rows..."
                          aria-label="Filter returned SQL rows"
                          className="flex-1 min-w-[140px] px-2.5 py-1 text-[11px] font-mono rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                        />
                      </>
                    )}
                    {sqlHasActiveFilters && (
                      <button
                        type="button"
                        onClick={() => {
                          setSqlColumnFilters({});
                          setSqlTargetColumn('__all__');
                          setSqlTextFilter('');
                        }}
                        className="px-2 py-1 text-[11px] font-medium rounded border border-[#E5E0D5] dark:border-[#262B36] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] hover:bg-[#FAF8F4] dark:hover:bg-[#111317]"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  {sqlResult.rows.length === 0 ? (
                    <div className="py-4 text-center text-xs text-[#57534E] dark:text-[#9CA3AF] border border-[#E5E0D5] dark:border-[#262B36] rounded">
                      Query returned 0 rows.
                    </div>
                  ) : filteredSqlRows.length === 0 ? (
                    <div className="py-4 text-center text-xs text-[#57534E] dark:text-[#9CA3AF] border border-[#E5E0D5] dark:border-[#262B36] rounded">
                      No rows match the active column filters.
                    </div>
                  ) : (
                    <div className="max-h-72 overflow-auto rounded border border-[#E5E0D5] dark:border-[#262B36]">
                      <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
                        <thead className="sticky top-0 bg-[#FAF8F4] dark:bg-[#111317] border-b border-[#E5E0D5] dark:border-[#262B36]">
                          <tr>
                            {sqlResult.columns.map((col) => (
                              <th
                                key={col}
                                className="px-2.5 py-1.5 font-semibold text-[#1C1917] dark:text-[#ECEEF2] whitespace-nowrap"
                              >
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E5E0D5]/70 dark:divide-[#262B36]/70">
                          {filteredSqlRows.map((row, rIdx) => (
                            <tr
                              key={rIdx}
                              className="hover:bg-[#FAF8F4]/70 dark:hover:bg-[#111317]/60"
                            >
                              {sqlResult.columns.map((col) => {
                                const raw = row[col];
                                const display =
                                  raw === null || raw === undefined
                                    ? 'NULL'
                                    : typeof raw === 'object'
                                      ? JSON.stringify(raw)
                                      : String(raw);
                                return (
                                  <td
                                    key={col}
                                    className="px-2.5 py-1.5 text-[#57534E] dark:text-[#9CA3AF] max-w-[480px] whitespace-pre-wrap break-words align-top"
                                  >
                                    {display}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {sqlResult.totalPages > 1 && (
                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px] font-mono tabular-nums text-[#57534E] dark:text-[#9CA3AF]">
                      <button
                        type="button"
                        disabled={sqlRunning || sqlResult.page <= 1}
                        onClick={() => void handleRunSessionSqlQuery(undefined, sqlResult.page - 1)}
                        className="px-2.5 py-1 rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] disabled:opacity-45"
                      >
                        Previous
                      </button>
                      <span>
                        Page {sqlResult.page} of {sqlResult.totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={sqlRunning || sqlResult.page >= sqlResult.totalPages}
                        onClick={() => void handleRunSessionSqlQuery(undefined, sqlResult.page + 1)}
                        className="px-2.5 py-1 rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] disabled:opacity-45"
                      >
                        Next
                      </button>
                    </div>
                  )}
                </div>
              )}
                </div>
              );
            })()}
          </CollapsibleSectionCard>
        </div>

        {/* Active Concurrent File Edit Leases */}
        <CollapsibleSectionCard
          id="panel-session-leases"
          title={`Active Concurrent Edit Leases (${activeLeases.length})`}
          icon={<Lock className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
          rightMeta={
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void loadActiveLeases();
              }}
              disabled={leasesLoading}
              aria-label="Refresh active edit leases"
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${leasesLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          }
          explanation="Tracks temporary exclusive edit locks held by active contributor sessions so sibling accounts do not simultaneously modify the same files. Claiming a file warns or blocks conflicting reservations until released or expired."
          collapsed={Boolean(collapsedPanels['sessionLeases'])}
          helpOpen={Boolean(openHelpPanels['sessionLeases'])}
          onToggleCollapse={() => togglePanelCollapsed('sessionLeases')}
          onToggleHelp={() => togglePanelHelp('sessionLeases')}
        >
          <div className="p-3.5 space-y-3 text-xs">
            <form onSubmit={handleClaimLease} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={leaseFilePathInput}
                onChange={(e) => setLeaseFilePathInput(e.target.value)}
                placeholder="File path(s) to reserve (e.g. crates/app/src/lib.rs)"
                aria-label="File path to reserve"
                className="flex-1 min-w-[220px] px-2.5 py-1.5 text-xs font-mono rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
              />
              <input
                type="text"
                value={leaseReasonInput}
                onChange={(e) => setLeaseReasonInput(e.target.value)}
                placeholder="Reason (optional)"
                aria-label="Edit lease reason"
                className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
              />
              <button
                type="submit"
                disabled={claimingLease || !leaseFilePathInput.trim()}
                className="px-3 py-1.5 text-xs font-medium rounded bg-[#1D4ED8] text-white hover:bg-[#1E40AF] whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {claimingLease ? 'Claiming...' : 'Claim Lease'}
              </button>
            </form>

            {activeLeases.length === 0 ? (
              <div className="py-4 text-center text-xs text-[#57534E] dark:text-[#9CA3AF] border border-[#E5E0D5] dark:border-[#262B36] rounded">
                No active file edit leases. Files are open for claim.
              </div>
            ) : (
              <div className="divide-y divide-[#E5E0D5] dark:divide-[#262B36] rounded border border-[#E5E0D5] dark:border-[#262B36]">
                {activeLeases.map((lease) => (
                  <div
                    key={lease.filePath}
                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-mono font-semibold text-[#1C1917] dark:text-[#ECEEF2] break-all">
                        {lease.filePath}
                      </div>
                      <div className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF] flex flex-wrap items-center gap-x-2">
                        <span className="text-[#1D4ED8] dark:text-[#60A5FA]">
                          {lease.ownerEmail}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          expires {lease.expiresAt.replace('T', ' ').slice(0, 19)} UTC
                        </span>
                        {lease.reason && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-sans">{lease.reason}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={releasingLeasePath === lease.filePath}
                      onClick={() => void handleReleaseLease(lease.filePath, lease.ownerEmail)}
                      className="px-2.5 py-1 text-[11px] font-medium rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] shrink-0 disabled:opacity-50"
                    >
                      {releasingLeasePath === lease.filePath ? 'Releasing...' : 'Release'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </CollapsibleSectionCard>

        {/* Full-Width Chronological Session Event Stream */}
        <CollapsibleSectionCard
          id="panel-session-events"
          title={`Shared Session Events (${sessionEvents.length}${
            blockWindows.sessionEvents !== 'all' ? ` · ${blockWindows.sessionEvents}` : ''
          })`}
          rightMeta={
            <div
              className="flex flex-wrap items-center gap-2"
              onClick={(e) => e.stopPropagation()}
            >
              <TimeWindowSwitch
                value={blockWindows.sessionEvents}
                onChange={(next) => selectBlockTimeWindow('sessionEvents', next)}
                label="Shared session events time window"
              />
              <select
                value={sessionAuthorFilter}
                onChange={(e) => {
                  const val = e.target.value;
                  setSessionAuthorFilter(val);
                  void loadSessionEvents({ silent: true, authorEmail: val });
                }}
                aria-label="Filter by author email"
                className="px-2 py-1 text-xs font-mono rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
              >
                <option value="">
                  All authors ({availableAuthors.length})
                </option>
                {availableAuthors.map((email) => (
                  <option key={email} value={email}>
                    {email}
                  </option>
                ))}
              </select>

              <div ref={actionDropdownRef} className="relative">
                <button
                  type="button"
                  onClick={() => setActionDropdownOpen((prev) => !prev)}
                  aria-haspopup="listbox"
                  aria-expanded={actionDropdownOpen}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] whitespace-nowrap"
                >
                  <span>
                    {sessionSelectedActions.length === 0
                      ? 'Actions (all)'
                      : `Actions (${sessionSelectedActions.length})`}
                  </span>
                  <ChevronDown
                    className={`w-3 h-3 text-[#57534E] dark:text-[#9CA3AF] transition-transform duration-150 ${
                      actionDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {actionDropdownOpen && (
                  <div
                    role="listbox"
                    aria-label="Filter by action types"
                    aria-multiselectable="true"
                    className="absolute right-0 top-full mt-1 w-56 rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] shadow-lg z-30 py-1.5 text-xs"
                  >
                    <div className="px-2.5 pb-1.5 mb-1 border-b border-[#E5E0D5] dark:border-[#262B36] flex items-center justify-between text-[11px]">
                      <span className="font-medium text-[#57534E] dark:text-[#9CA3AF]">
                        Filter actions
                      </span>
                      {sessionSelectedActions.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSessionSelectedActions([]);
                            void loadSessionEvents({ silent: true, actionTypes: [] });
                          }}
                          className="text-[#1D4ED8] dark:text-[#60A5FA] hover:underline"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="max-h-56 overflow-y-auto px-1">
                      {sessionActionOptions.map((action) => {
                        const checked = sessionSelectedActions.includes(action);
                        return (
                          <label
                            key={action}
                            className="flex items-center gap-2 px-2 py-1 rounded hover:bg-[#FAF8F4] dark:hover:bg-[#111317] cursor-pointer font-mono text-[11px] text-[#1C1917] dark:text-[#ECEEF2]"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSessionActionChoice(action)}
                              className="rounded border-[#D6D3D1] dark:border-[#374151] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                            />
                            <span className="truncate">{action}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <input
                type="text"
                value={sessionSearchQuery}
                onChange={(e) => setSessionSearchQuery(e.target.value)}
                placeholder="Search full-text or file..."
                aria-label="Search session events"
                className="px-2.5 py-1 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
              />

              <select
                value={sessionSort}
                onChange={(e) => {
                  const val = e.target.value as
                    | 'newest'
                    | 'oldest'
                    | 'author'
                    | 'action'
                    | 'status';
                  setSessionSort(val);
                  void loadSessionEvents({ silent: true, sort: val });
                }}
                aria-label="Sort session events"
                className="px-2 py-1 text-xs rounded border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="author">Author (A-Z)</option>
                <option value="action">Action type (A-Z)</option>
                <option value="status">Status (Issues first)</option>
              </select>
            </div>
          }
          explanation="Timeline of multi-session outcomes, decisions, prompts, and touched files for evaluating end-to-end agent autonomy across contributor accounts. Expanding entries verifies whether agents accurately understood instructions, resolved open questions cleanly, and limited edits to intended files."
          collapsed={Boolean(collapsedPanels['sessionEvents'])}
          helpOpen={Boolean(openHelpPanels['sessionEvents'])}
          onToggleCollapse={() => togglePanelCollapsed('sessionEvents')}
          onToggleHelp={() => togglePanelHelp('sessionEvents')}
        >
          <div className="p-3.5 space-y-2.5 text-xs">
            {sessionSelectedActions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-[#E5E0D5] dark:border-[#262B36]">
                <span className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                  Actions:
                </span>
                {sessionSelectedActions.map((action) => (
                  <span
                    key={action}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#1D4ED8]/30 dark:border-[#60A5FA]/30 bg-[#EFF6FF] dark:bg-[#1E293B] font-mono text-[11px] text-[#1D4ED8] dark:text-[#93C5FD]"
                  >
                    <span>{action}</span>
                    <button
                      type="button"
                      onClick={() => toggleSessionActionChoice(action)}
                      aria-label={`Remove action filter ${action}`}
                      className="hover:text-[#1E3A8A] dark:hover:text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
                {sessionSelectedActions.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSessionSelectedActions([]);
                      void loadSessionEvents({ silent: true, actionTypes: [] });
                    }}
                    className="ml-1 text-[11px] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] underline"
                  >
                    Clear all
                  </button>
                )}
              </div>
            )}

            <div className="divide-y divide-[#E5E0D5] dark:divide-[#262B36]">
              {sessionEvents.map((ev) => {
                const isExpanded = Boolean(expandedSessionEventIds[ev.eventId]);
                const responseText =
                  typeof ev.metadata?.assistantSummary === 'string' &&
                  ev.metadata.assistantSummary.trim()
                    ? ev.metadata.assistantSummary
                    : typeof ev.metadata?.response === 'string' && ev.metadata.response.trim()
                      ? ev.metadata.response
                      : null;
                return (
                  <div key={ev.eventId}>
                    <button
                      type="button"
                      onClick={() => toggleSessionEventExpanded(ev.eventId)}
                      aria-expanded={isExpanded}
                      className="w-full py-2.5 text-left hover:bg-[#FAF8F4]/70 dark:hover:bg-[#111317]/60 transition-colors focus:outline-none focus-visible:underline"
                    >
                      <div className="font-semibold text-[#1C1917] dark:text-[#ECEEF2] break-words">
                        {ev.title}
                      </div>
                      <div className="mt-1 font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#9CA3AF] flex flex-wrap items-center gap-x-2">
                        <span className="text-[#1D4ED8] dark:text-[#60A5FA]">
                          {ev.authorEmail}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{ev.actionType}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            ev.status === 'failed'
                              ? 'text-red-700 dark:text-red-400'
                              : ev.status === 'blocked'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                          }
                        >
                          {ev.status}
                        </span>
                        {ev.workflowId && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span title={ev.workflowId}>
                              wf:{ev.workflowId.slice(0, 18)}
                              {ev.dbosWorkflowStatus ? ` (${ev.dbosWorkflowStatus})` : ''}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{ev.createdAt.replace('T', ' ').slice(0, 19)} UTC</span>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="pb-3 pt-1 space-y-1.5 text-xs">
                        <p className="text-[#57534E] dark:text-[#9CA3AF] leading-relaxed whitespace-pre-wrap">
                          {ev.summary}
                        </p>
                        {typeof ev.metadata?.userPrompt === 'string' &&
                          ev.metadata.userPrompt.trim() && (
                            <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                              <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                                Prompt:
                              </span>{' '}
                              {ev.metadata.userPrompt}
                            </div>
                          )}
                        {typeof ev.metadata?.decisions === 'string' &&
                          ev.metadata.decisions.trim() && (
                            <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                              <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                                Decisions:
                              </span>{' '}
                              {ev.metadata.decisions}
                            </div>
                          )}
                        {responseText && (
                          <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                            <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                              Response:
                            </span>{' '}
                            {responseText}
                          </div>
                        )}
                        {typeof ev.metadata?.openQuestions === 'string' &&
                          ev.metadata.openQuestions.trim() && (
                            <div className="text-[11px] text-amber-700 dark:text-amber-400">
                              <span className="font-semibold">Open Questions:</span>{' '}
                              {ev.metadata.openQuestions}
                            </div>
                          )}
                        {typeof ev.metadata?.errorOutput === 'string' &&
                          ev.metadata.errorOutput.trim() && (
                            <div className="text-[11px] font-mono text-red-700 dark:text-red-400">
                              <span className="font-sans font-semibold">Error Output:</span>{' '}
                              {ev.metadata.errorOutput}
                            </div>
                          )}
                        {typeof ev.metadata?.rejectedAlternatives === 'string' &&
                          ev.metadata.rejectedAlternatives.trim() && (
                            <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                              <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                                Rejected Alternatives:
                              </span>{' '}
                              {ev.metadata.rejectedAlternatives}
                            </div>
                          )}
                        {typeof ev.metadata?.verificationTarget === 'string' &&
                          ev.metadata.verificationTarget.trim() && (
                            <div className="text-[11px] font-mono text-[#57534E] dark:text-[#9CA3AF]">
                              <span className="font-sans font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                                Verification Target:
                              </span>{' '}
                              {ev.metadata.verificationTarget}
                            </div>
                          )}
                        {ev.filesChanged.length > 0 && (
                          <div className="font-mono text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                            Files: {ev.filesChanged.join(', ')}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              {sessionEvents.length === 0 && (
                <div className="py-8 text-center text-xs text-[#57534E] dark:text-[#9CA3AF]">
                  No shared session events recorded for this filter.
                </div>
              )}
            </div>
          </div>
        </CollapsibleSectionCard>
      </div>

    </div>
  );
}
