import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cpu,
  Database,
  HardDrive,
  KeyRound,
  Pause,
  PauseCircle,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  Timer,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { readJsonSafe } from '../lib/safeJson';
import { CollapsibleSectionCard, type IndexedDocPrefs } from './MemoryToolingPanel';

export type PoolServiceKind = 'database' | 'inference' | 'email' | 'oauth' | 'repo' | 'hub';
export type PoolEntryStatus = 'healthy' | 'rate_limited' | 'exhausted' | 'offline' | 'disabled';

interface ProviderPoolEntryPublic {
  entryId: string;
  serviceKind: PoolServiceKind;
  provider: string;
  label: string;
  roleOrTier: string | null;
  priority: number;
  enabled: boolean;
  status: PoolEntryStatus;
  secretPreview: string | null;
  secretSource: 'env' | 'encrypted' | 'none';
  endpointUrl: string | null;
  metadata: Record<string, unknown>;
  usageRatio: number | null;
  quotaResetAt: string | null;
  cooldownUntil: string | null;
  nextProbeAt: string | null;
  failureCount: number;
  lastError: string | null;
  lastUsedAt: string | null;
  lastSuccessAt: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ProviderPoolEventItem {
  id: number;
  entryId: string;
  eventKind: string;
  fromStatus: string | null;
  toStatus: string | null;
  detail: string | null;
  createdAt: string;
}

interface PeerReplRuntimeStatus {
  listenerActive: boolean;
  syncRunning: boolean;
  debounceQueued: boolean;
  lastEventAt: string | null;
  lastEventSource: string | null;
  lastSyncAt: string | null;
  lastSyncOk: boolean | null;
  lastSyncError: string | null;
  syncCount: number;
}

interface PoolResponse {
  ok: boolean;
  entries: ProviderPoolEntryPublic[];
  events: ProviderPoolEventItem[];
  peerRepl: PeerReplRuntimeStatus;
}

interface ProviderPoolPanelProps {
  visible: boolean;
  refreshTrigger: number;
  getToken: () => Promise<string | null>;
  onUnauthorized: () => void;
  uiPrefsLoaded: boolean;
  indexedDocPrefs: IndexedDocPrefs;
  onPatchIndexedDocPrefs: (patch: Partial<IndexedDocPrefs>) => void;
}

const SERVICE_FILTERS: Array<{ id: 'all' | PoolServiceKind; label: string }> = [
  { id: 'all', label: 'All Resources' },
  { id: 'database', label: 'Databases' },
  { id: 'inference', label: 'Inference' },
  { id: 'email', label: 'Email' },
  { id: 'oauth', label: 'OAuth' },
  { id: 'repo', label: 'Repo' },
  { id: 'hub', label: 'Hub' },
];

const SERVICE_KEY_PROVIDERS: Array<{ value: string; label: string; kind: PoolServiceKind }> = [
  { value: 'opencode', label: 'OpenCode Free / Zen', kind: 'inference' },
  { value: 'nvidia_nim', label: 'NVIDIA NIM', kind: 'inference' },
  { value: 'openrouter', label: 'OpenRouter', kind: 'inference' },
  { value: 'google_ai_studio', label: 'Gemini API', kind: 'inference' },
  { value: 'groq', label: 'Groq', kind: 'inference' },
  { value: 'cerebras', label: 'Cerebras', kind: 'inference' },
  { value: 'mistral', label: 'Mistral', kind: 'inference' },
  { value: 'brevo', label: 'Brevo SMTP', kind: 'email' },
  { value: 'google', label: 'Google OAuth', kind: 'oauth' },
  { value: 'github', label: 'GitHub PAT', kind: 'repo' },
  { value: 'exofactory', label: 'ExoFactory Service Token', kind: 'hub' },
];

function formatTs(raw: string | null): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function statusLabelText(status: PoolEntryStatus): string {
  switch (status) {
    case 'healthy':
      return 'Healthy';
    case 'rate_limited':
      return 'Rate limited';
    case 'exhausted':
      return 'Exhausted';
    case 'offline':
      return 'Offline';
    default:
      return 'Disabled';
  }
}

function renderStatusIcon(status: PoolEntryStatus) {
  switch (status) {
    case 'healthy':
      return (
        <CheckCircle2
          className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400"
          aria-label="Healthy"
        />
      );
    case 'rate_limited':
      return (
        <AlertTriangle
          className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400"
          aria-label="Rate limited"
        />
      );
    case 'exhausted':
      return (
        <AlertOctagon
          className="w-4 h-4 shrink-0 text-red-600 dark:text-red-400"
          aria-label="Exhausted"
        />
      );
    case 'offline':
      return (
        <WifiOff
          className="w-4 h-4 shrink-0 text-red-600 dark:text-red-400"
          aria-label="Offline"
        />
      );
    default:
      return (
        <PauseCircle
          className="w-4 h-4 shrink-0 text-[#57534E] dark:text-[#9CA3AF]"
          aria-label="Disabled"
        />
      );
  }
}

function statusTextClass(status: PoolEntryStatus): string {
  switch (status) {
    case 'healthy':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'rate_limited':
      return 'text-amber-700 dark:text-amber-400';
    case 'exhausted':
    case 'offline':
      return 'text-red-700 dark:text-red-400';
    default:
      return 'text-[#57534E] dark:text-[#9CA3AF]';
  }
}

function isPausablePoolMember(entry: ProviderPoolEntryPublic): boolean {
  return (
    entry.serviceKind === 'database' ||
    entry.serviceKind === 'inference' ||
    entry.serviceKind === 'email'
  );
}

function canPauseRemoteResource(entry: ProviderPoolEntryPublic): boolean {
  const projectId =
    typeof entry.metadata?.projectId === 'string' ? entry.metadata.projectId.trim() : '';
  return (
    entry.serviceKind === 'database' &&
    entry.provider.toLowerCase() === 'neon' &&
    entry.secretSource !== 'none' &&
    Boolean(projectId)
  );
}

function isEntryPaused(entry: ProviderPoolEntryPublic): boolean {
  return !entry.enabled || entry.status === 'disabled';
}

export function ProviderPoolPanel({
  visible,
  refreshTrigger,
  getToken,
  onUnauthorized,
  uiPrefsLoaded,
  indexedDocPrefs,
  onPatchIndexedDocPrefs,
}: ProviderPoolPanelProps) {
  const [entries, setEntries] = useState<ProviderPoolEntryPublic[]>([]);
  const [events, setEvents] = useState<ProviderPoolEventItem[]>([]);
  const [peerRepl, setPeerRepl] = useState<PeerReplRuntimeStatus | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorHint, setErrorHint] = useState<string | null>(null);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [errorQuotaExceeded, setErrorQuotaExceeded] = useState<boolean>(false);
  const [showErrorDetail, setShowErrorDetail] = useState<boolean>(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [serviceFilter, setServiceFilter] = useState<'all' | PoolServiceKind>(() => {
    const raw = indexedDocPrefs.poolServiceFilter;
    return raw && ['all', 'database', 'inference', 'email', 'oauth', 'repo', 'hub'].includes(raw)
      ? (raw as 'all' | PoolServiceKind)
      : 'all';
  });
  const [expandedEntries, setExpandedEntries] = useState<Record<string, boolean>>({});
  const [expandedEvents, setExpandedEvents] = useState<Record<number, boolean>>({});
  const [openPauseMenuId, setOpenPauseMenuId] = useState<string | null>(null);
  const pauseMenuContainerRef = useRef<HTMLDivElement | null>(null);

  const [collapsedPanels, setCollapsedPanels] = useState<Record<string, boolean>>(
    indexedDocPrefs.collapsedPanels || {}
  );
  const [openHelpPanels, setOpenHelpPanels] = useState<Record<string, boolean>>(
    indexedDocPrefs.openHelpPanels || {}
  );

  // Onboard DB Peer form state
  const [dbProvider, setDbProvider] = useState<'neon' | 'supabase' | 'postgres_self_hosted'>('neon');
  const [dbLabel, setDbLabel] = useState('');
  const [dbDsnOrKey, setDbDsnOrKey] = useState('');
  const [dbPriority, setDbPriority] = useState('40');
  const [onboardSteps, setOnboardSteps] = useState<string[]>([]);

  // Register Service / Inference Key form state
  const [svcProvider, setSvcProvider] = useState<string>('opencode');
  const [svcLabel, setSvcLabel] = useState('');
  const [svcSecretMode, setSvcSecretMode] = useState<'secret' | 'env'>('secret');
  const [svcSecretVal, setSvcSecretVal] = useState('');
  const [svcPriority, setSvcPriority] = useState('25');

  useEffect(() => {
    if (!uiPrefsLoaded) return;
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
    const rawFilter = indexedDocPrefs.poolServiceFilter;
    if (
      rawFilter &&
      ['all', 'database', 'inference', 'email', 'oauth', 'repo', 'hub'].includes(rawFilter)
    ) {
      setServiceFilter(rawFilter as 'all' | PoolServiceKind);
    }
  }, [
    uiPrefsLoaded,
    indexedDocPrefs.collapsedPanels,
    indexedDocPrefs.openHelpPanels,
    indexedDocPrefs.poolServiceFilter,
  ]);

  useEffect(() => {
    if (!openPauseMenuId) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        pauseMenuContainerRef.current &&
        !pauseMenuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenPauseMenuId(null);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpenPauseMenuId(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openPauseMenuId]);

  const togglePanelCollapsed = useCallback(
    (panelId: string) => {
      setCollapsedPanels((prev) => {
        const next = { ...prev, [panelId]: !prev[panelId] };
        onPatchIndexedDocPrefs({ collapsedPanels: next });
        return next;
      });
    },
    [onPatchIndexedDocPrefs]
  );

  const togglePanelHelp = useCallback(
    (panelId: string) => {
      setOpenHelpPanels((prev) => {
        const next = { ...prev, [panelId]: !prev[panelId] };
        onPatchIndexedDocPrefs({ openHelpPanels: next });
        return next;
      });
    },
    [onPatchIndexedDocPrefs]
  );

  const toggleEntryExpanded = useCallback((entryId: string) => {
    setExpandedEntries((prev) => ({
      ...prev,
      [entryId]: !prev[entryId],
    }));
  }, []);

  const toggleEventExpanded = useCallback((eventId: number) => {
    setExpandedEvents((prev) => ({
      ...prev,
      [eventId]: !prev[eventId],
    }));
  }, []);

  const handleRowKeyDown = (e: KeyboardEvent<HTMLDivElement>, onToggle: () => void) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onToggle();
    }
  };

  const authHeaders = useCallback(
    async (includeJson = false): Promise<HeadersInit> => {
      const headers: Record<string, string> = {
        'X-Requested-With': 'workspace-sync',
      };
      if (includeJson) {
        headers['Content-Type'] = 'application/json';
      }
      const token = await getToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      return headers;
    },
    [getToken]
  );

  const loadPool = useCallback(async () => {
    setLoading(true);
    setError(null);
    setErrorHint(null);
    setErrorDetail(null);
    setErrorQuotaExceeded(false);
    setShowErrorDetail(false);
    try {
      const qs = serviceFilter !== 'all' ? `?serviceKind=${encodeURIComponent(serviceFilter)}` : '';
      const res = await fetch(`/api/admin/pool${qs}`, {
        credentials: 'include',
        headers: await authHeaders(false),
        cache: 'no-store',
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = await readJsonSafe<
        PoolResponse & {
          error?: string;
          hint?: string;
          detail?: string;
          quotaExceeded?: boolean;
          peerRepl?: PeerReplRuntimeStatus;
        }
      >(res);
      if (data.peerRepl) {
        setPeerRepl(data.peerRepl);
      }
      if (!res.ok || !data.ok) {
        setError(data.error || `Unable to load provider pool (HTTP ${res.status}).`);
        setErrorHint(data.hint || null);
        setErrorDetail(data.detail || null);
        setErrorQuotaExceeded(Boolean(data.quotaExceeded));
        return;
      }
      setEntries(data.entries || []);
      setEvents(data.events || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load provider pool.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, onUnauthorized, serviceFilter]);

  useEffect(() => {
    if (visible) {
      void loadPool();
    }
  }, [visible, refreshTrigger, loadPool]);

  const handleProbeRecoveries = async () => {
    setBusyAction('probe');
    setError(null);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/admin/pool/probe-recovery', {
        method: 'POST',
        credentials: 'include',
        headers: await authHeaders(true),
        body: JSON.stringify({}),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = await readJsonSafe<{
        ok: boolean;
        checked?: number;
        recovered?: string[];
        stillOffline?: string[];
        error?: string;
      }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Recovery probe failed.');
      }
      setBannerMsg(
        `Recovery probe checked ${data.checked ?? 0} queued resources (${data.recovered?.length ?? 0} recovered, ${data.stillOffline?.length ?? 0} offline or exhausted).`
      );
      await loadPool();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to probe recoveries.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePulseSync = async () => {
    setBusyAction('pulse');
    setError(null);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/admin/pool/pulse-sync', {
        method: 'POST',
        credentials: 'include',
        headers: await authHeaders(true),
        body: JSON.stringify({ source: 'manual-ui' }),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = await readJsonSafe<{
        ok: boolean;
        peersSynced?: Array<{ label: string; inboundOk: boolean; outboundOk: boolean; detail: string }>;
        error?: string;
      }>(res);
      if (!res.ok && !data.peersSynced) {
        throw new Error(data.error || 'Bidirectional peer sync pulse failed.');
      }
      const summary = (data.peersSynced || [])
        .map((p) => `${p.label}: ${p.detail}`)
        .join(' · ');
      setBannerMsg(
        summary
          ? `Peer sync pulse finished — ${summary}`
          : 'Peer sync pulse finished.'
      );
      await loadPool();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Peer sync pulse failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePauseEntry = async (entryId: string, scope: 'work' | 'resource') => {
    setOpenPauseMenuId(null);
    setBusyAction(`pause:${entryId}`);
    setError(null);
    setBannerMsg(null);
    try {
      const res = await fetch(`/api/admin/pool/entries/${encodeURIComponent(entryId)}/pause`, {
        method: 'POST',
        credentials: 'include',
        headers: await authHeaders(true),
        body: JSON.stringify({ scope }),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = await readJsonSafe<{ ok: boolean; error?: string }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Unable to pause pool entry.');
      }
      await loadPool();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to pause pool entry.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleResumeEntry = async (entryId: string) => {
    setBusyAction(`resume:${entryId}`);
    setError(null);
    setBannerMsg(null);
    try {
      const res = await fetch(`/api/admin/pool/entries/${encodeURIComponent(entryId)}/resume`, {
        method: 'POST',
        credentials: 'include',
        headers: await authHeaders(true),
        body: JSON.stringify({}),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = await readJsonSafe<{ ok: boolean; error?: string }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Unable to resume pool entry.');
      }
      await loadPool();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resume pool entry.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveEntry = async (entryId: string) => {
    setBusyAction(`remove:${entryId}`);
    setError(null);
    try {
      const res = await fetch(`/api/admin/pool/entries/${encodeURIComponent(entryId)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: await authHeaders(false),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = await readJsonSafe<{ ok: boolean; error?: string }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Unable to remove pool entry.');
      }
      await loadPool();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove pool entry.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleOnboardDbSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusyAction('onboard-db');
    setError(null);
    setBannerMsg(null);
    setOnboardSteps([]);
    try {
      const parsedPriority = Number(dbPriority);
      const res = await fetch('/api/admin/pool/onboard-db', {
        method: 'POST',
        credentials: 'include',
        headers: await authHeaders(true),
        body: JSON.stringify({
          label: dbLabel.trim(),
          provider: dbProvider,
          dsnOrApiKey: dbDsnOrKey.trim(),
          priority: Number.isFinite(parsedPriority) ? parsedPriority : 40,
        }),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = await readJsonSafe<{
        ok: boolean;
        steps?: string[];
        pgVersionNum?: number | null;
        error?: string;
      }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to provision database peer.');
      }
      setOnboardSteps(data.steps || []);
      setBannerMsg(`Provisioned peer "${dbLabel.trim()}" and registered it in the active pool.`);
      setDbLabel('');
      setDbDsnOrKey('');
      await loadPool();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to provision database peer.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddKeySubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusyAction('add-key');
    setError(null);
    setBannerMsg(null);
    try {
      const spec = SERVICE_KEY_PROVIDERS.find((p) => p.value === svcProvider);
      const serviceKind: PoolServiceKind = spec?.kind || 'inference';
      const parsedPriority = Number(svcPriority);
      const res = await fetch('/api/admin/pool/entries', {
        method: 'POST',
        credentials: 'include',
        headers: await authHeaders(true),
        body: JSON.stringify({
          serviceKind,
          provider: svcProvider,
          label: svcLabel.trim(),
          priority: Number.isFinite(parsedPriority) ? parsedPriority : 25,
          secretValue: svcSecretMode === 'secret' ? svcSecretVal.trim() : undefined,
          envVarName: svcSecretMode === 'env' ? svcSecretVal.trim() : undefined,
        }),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = await readJsonSafe<{
        ok: boolean;
        error?: string;
        onboarding?: { ok: boolean; steps: string[]; error?: string };
      }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Unable to register service credential.');
      }
      if (data.onboarding?.steps?.length) {
        setOnboardSteps(data.onboarding.steps);
        setBannerMsg(
          `Added ${svcProvider} "${svcLabel.trim()}" and ran automated peer onboarding.`
        );
      } else if (data.onboarding && !data.onboarding.ok && data.onboarding.error) {
        setBannerMsg(
          `Saved ${svcProvider} "${svcLabel.trim()}" (onboarding warning: ${data.onboarding.error}).`
        );
      } else {
        setBannerMsg(`Added ${svcProvider} key "${svcLabel.trim()}" to the credential pool.`);
      }
      setSvcLabel('');
      setSvcSecretVal('');
      await loadPool();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register service credential.');
    } finally {
      setBusyAction(null);
    }
  };

  const healthyCount = entries.filter((e) => e.status === 'healthy' && e.enabled).length;
  const pausedOrOfflineCount = entries.filter(
    (e) =>
      !e.enabled ||
      e.status === 'disabled' ||
      e.status === 'rate_limited' ||
      e.status === 'exhausted' ||
      e.status === 'offline'
  ).length;
  const dbCount = entries.filter((e) => e.serviceKind === 'database').length;

  return (
    <div className="space-y-6">
      {/* Top summary card with actions anchored bottom-right */}
      <section className="rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] p-4">
        <div className="space-y-1">
          <h2 className="font-display text-lg font-semibold tracking-tight text-[#1C1917] dark:text-[#ECEEF2]">
            Unified Database &amp; Service Credential Pool
          </h2>
          <p className="text-xs text-[#57534E] dark:text-[#9CA3AF] font-mono tabular-nums">
            {entries.length} total · {healthyCount} healthy · {pausedOrOfflineCount} paused/offline · {dbCount} database peers
            {peerRepl ? (
              <>
                {' · '}
                {peerRepl.listenerActive ? 'exo_repl_wake listener active' : 'listener standby'}
                {' · '}
                {peerRepl.syncCount} sync pulses
                {peerRepl.lastSyncAt ? ` · last pulse ${formatTs(peerRepl.lastSyncAt)}` : ''}
              </>
            ) : null}
          </p>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => void loadPool()}
            disabled={loading || busyAction !== null}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => void handleProbeRecoveries()}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] transition-colors disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{busyAction === 'probe' ? 'Probing...' : 'Probe Recoveries'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handlePulseSync()}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors disabled:opacity-50"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>{busyAction === 'pulse' ? 'Syncing Peers...' : 'Run Two-Way Sync Pulse'}</span>
          </button>
        </div>

        {peerRepl?.lastSyncError && (
          <div className="mt-3 p-3 rounded-md border border-amber-300 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 break-words">
            Latest peer sync note: {peerRepl.lastSyncError}
          </div>
        )}

        {error && (
          <div
            className={`mt-3 p-3.5 rounded-md border text-xs space-y-2 ${
              errorQuotaExceeded
                ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                : 'border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="font-semibold">
                  {errorQuotaExceeded
                    ? 'Active database paused — usage limit reached'
                    : 'Database pool records temporarily unavailable'}
                </p>
                <p className="leading-relaxed break-words">{error}</p>
                {errorHint && <p className="opacity-90 leading-relaxed break-words">{errorHint}</p>}
              </div>
              {errorDetail && (
                <button
                  type="button"
                  onClick={() => setShowErrorDetail((prev) => !prev)}
                  className="shrink-0 px-2 py-1 rounded border border-current/25 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/5"
                >
                  {showErrorDetail ? 'Hide details' : 'Provider details'}
                </button>
              )}
            </div>
            {errorDetail && showErrorDetail && (
              <pre className="p-2 rounded bg-black/5 dark:bg-black/30 font-mono text-[11px] whitespace-pre-wrap break-words">
                {errorDetail}
              </pre>
            )}
          </div>
        )}

        {bannerMsg && (
          <div className="mt-3 p-3 rounded-md border border-emerald-300 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-300 break-words">
            {bannerMsg}
          </div>
        )}
      </section>

      {/* Panel 1: Filter & Resource Pool Table */}
      <CollapsibleSectionCard
        id="pool-entries"
        title="Pooled Databases & Service Credentials"
        headingLevel="h3"
        titleClassName="text-sm font-semibold text-[#1C1917] dark:text-[#ECEEF2]"
        icon={<Server className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
        rightMeta={
          <span className="text-xs text-[#57534E] dark:text-[#9CA3AF] font-mono tabular-nums">
            Showing {entries.length} entries
          </span>
        }
        explanation="Lists every registered PostgreSQL 18 peer and pooled service credential in sync_console.provider_pool. Click any row to inspect metadata, endpoint URL, timestamps, and error details. Manageable resources (databases, inference keys, email relays) provide Pause and Play icon controls: Pause work skips the member during load balancing while leaving it running; Pause resource skips it and suspends remote compute endpoints where supported (Neon)."
        collapsed={Boolean(collapsedPanels['pool-entries'])}
        helpOpen={Boolean(openHelpPanels['pool-entries'])}
        onToggleCollapse={() => togglePanelCollapsed('pool-entries')}
        onToggleHelp={() => togglePanelHelp('pool-entries')}
        expandedClassName="block"
      >
        <div className="px-4 py-3 border-b border-[#E5E0D5] dark:border-[#262B36] flex flex-wrap items-center gap-1" role="group" aria-label="Filter pool entries by service kind">
          {SERVICE_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setServiceFilter(f.id);
                onPatchIndexedDocPrefs({ poolServiceFilter: f.id });
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                serviceFilter === f.id
                  ? 'border-[#1D4ED8] dark:border-[#60A5FA] bg-[#1D4ED8]/10 text-[#1D4ED8] dark:text-[#60A5FA]'
                  : 'border-transparent text-[#57534E] dark:text-[#9CA3AF] hover:bg-[#FAF8F4] dark:hover:bg-[#1E232D]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {loading && entries.length === 0 ? (
          <div className="p-6 text-xs text-[#57534E] dark:text-[#9CA3AF]">
            Loading database peers and pooled credentials...
          </div>
        ) : entries.length === 0 ? (
          <div className="p-6 text-xs text-[#57534E] dark:text-[#9CA3AF]">
            No entries match this filter yet. Add a PostgreSQL 18 peer or service key below.
          </div>
        ) : (
          <div className="divide-y divide-[#E5E0D5] dark:divide-[#262B36]">
            {entries.map((entry) => {
              const expanded = Boolean(expandedEntries[entry.entryId]);
              const paused = isEntryPaused(entry);
              const showPausePlay = isPausablePoolMember(entry);
              const supportsRemotePause = canPauseRemoteResource(entry);
              const pauseMenuOpen = openPauseMenuId === entry.entryId;
              const pauseScope =
                typeof entry.metadata?.pauseScope === 'string'
                  ? entry.metadata.pauseScope
                  : null;
              const resumeTooltip =
                pauseScope === 'resource'
                  ? 'Resume work and start remote resource'
                  : 'Resume work in pool';
              return (
                <div key={entry.entryId} className="transition-colors">
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={expanded}
                    onClick={() => toggleEntryExpanded(entry.entryId)}
                    onKeyDown={(e) => handleRowKeyDown(e, () => toggleEntryExpanded(entry.entryId))}
                    className="px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-[#FAF8F4]/70 dark:hover:bg-[#111317]/50 focus:outline-none focus-visible:bg-[#FAF8F4] dark:focus-visible:bg-[#111317]/70"
                  >
                    <div className="min-w-0 flex-1 flex items-center gap-3 overflow-x-auto whitespace-nowrap">
                      <span
                        className="inline-flex items-center shrink-0"
                        title={
                          pauseScope && paused
                            ? `${statusLabelText(entry.status)} (${pauseScope})`
                            : statusLabelText(entry.status)
                        }
                      >
                        {renderStatusIcon(entry.status)}
                      </span>
                      <span className="text-sm font-semibold text-[#1C1917] dark:text-[#ECEEF2] shrink-0">
                        {entry.label}
                      </span>
                      <span className="text-xs font-mono text-[#57534E] dark:text-[#9CA3AF] shrink-0">
                        {entry.serviceKind} · {entry.provider}
                        {entry.roleOrTier ? ` · ${entry.roleOrTier}` : ''}
                      </span>

                      <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-[#57534E] dark:text-[#9CA3AF] shrink-0 ml-auto">
                        {entry.failureCount > 0 && <span>failures {entry.failureCount}</span>}
                        {(() => {
                          const meta = entry.metadata || {};
                          const nowMs = Date.now();
                          const nowDate = new Date(nowMs);
                          const monthStartMs = Date.UTC(
                            nowDate.getUTCFullYear(),
                            nowDate.getUTCMonth(),
                            1
                          );
                          const nextMonthStartMs = Date.UTC(
                            nowDate.getUTCFullYear(),
                            nowDate.getUTCMonth() + 1,
                            1
                          );
                          const parsedCycleStart =
                            typeof meta.consumptionPeriodStart === 'string'
                              ? Date.parse(meta.consumptionPeriodStart)
                              : NaN;
                          const cycleStartMs =
                            Number.isFinite(parsedCycleStart) && parsedCycleStart <= nowMs
                              ? parsedCycleStart
                              : monthStartMs;
                          const elapsedDays = Math.max(1 / 24, (nowMs - cycleStartMs) / 86_400_000);
                          const daysLeftInMonth = Math.max(
                            0.1,
                            (nextMonthStartMs - nowMs) / 86_400_000
                          );

                          const daysLeftColorClass = (daysRem: number): string => {
                            if (daysRem <= 0) return 'text-red-700 dark:text-red-300 font-semibold';
                            const ratio = Math.min(1, Math.max(0, daysRem / daysLeftInMonth));
                            if (ratio >= 0.9) return 'text-blue-600 dark:text-blue-400';
                            if (ratio >= 0.72) return 'text-sky-600 dark:text-sky-400';
                            if (ratio >= 0.56) return 'text-teal-600 dark:text-teal-400';
                            if (ratio >= 0.42) return 'text-amber-600 dark:text-amber-400';
                            if (ratio >= 0.28) return 'text-orange-600 dark:text-orange-400';
                            if (ratio >= 0.14) return 'text-orange-700 dark:text-orange-300';
                            return 'text-red-600 dark:text-red-400';
                          };

                          const estimateDaysLeft = (used: number, cap: number): number | null => {
                            if (!Number.isFinite(used) || !Number.isFinite(cap) || cap <= 0) {
                              return null;
                            }
                            if (used >= cap) return 0;
                            if (used <= 0) return Math.ceil(daysLeftInMonth);
                            const ratePerDay = used / elapsedDays;
                            if (ratePerDay <= 0) return Math.ceil(daysLeftInMonth);
                            return Math.max(0, (cap - used) / ratePerDay);
                          };

                          const formatDaysLeft = (daysRem: number): string => {
                            if (daysRem <= 0) return '0d';
                            if (daysRem > 99) return '99+d';
                            if (daysRem < 1) return `${Math.max(1, Math.round(daysRem * 24))}h`;
                            return `${Math.round(daysRem)}d`;
                          };

                          const computeUsed = Number(meta.computeUsedSec);
                          const computeQuota = Number(meta.computeQuotaSec);
                          const hasComputeMeta =
                            Number.isFinite(computeUsed) &&
                            Number.isFinite(computeQuota) &&
                            computeQuota > 0;
                          const computePct = hasComputeMeta
                            ? (computeUsed / computeQuota) * 100
                            : entry.usageRatio !== null
                              ? entry.usageRatio * 100
                              : null;
                          const computeDaysLeft = hasComputeMeta
                            ? estimateDaysLeft(computeUsed, computeQuota)
                            : computePct !== null
                              ? estimateDaysLeft(computePct, 100)
                              : null;

                          const transferBytes = Number(meta.dataTransferBytes);
                          const transferLimit = Number(meta.dataTransferLimitBytes);
                          const hasTransferBytes =
                            Number.isFinite(transferBytes) && transferBytes >= 0;
                          const hasTransferLimit =
                            Number.isFinite(transferLimit) && transferLimit > 0;
                          const transferPct =
                            hasTransferBytes && hasTransferLimit
                              ? (transferBytes / transferLimit) * 100
                              : null;
                          const transferText = hasTransferBytes
                            ? transferPct !== null
                              ? `${(transferBytes / 1e9).toFixed(2)} GB (${transferPct.toFixed(0)}%)`
                              : `${(transferBytes / 1e9).toFixed(2)} GB`
                            : null;
                          const transferDaysLeft =
                            hasTransferBytes && hasTransferLimit
                              ? estimateDaysLeft(transferBytes, transferLimit)
                              : null;

                          const activeTimeSec = Number(meta.activeTimeSec);
                          const hasActiveTime =
                            Number.isFinite(activeTimeSec) &&
                            meta.activeTimeSec !== undefined &&
                            meta.activeTimeSec !== null;
                          const activeTimeText = hasActiveTime
                            ? activeTimeSec >= 3600
                              ? `${(activeTimeSec / 3600).toFixed(1)}h`
                              : `${Math.round(activeTimeSec / 60)}m`
                            : null;

                          const logicalSizeBytes = Number(meta.logicalSizeBytes);
                          const syntheticStorageBytes = Number(meta.syntheticStorageBytes);
                          const writtenDataBytes = Number(meta.writtenDataBytes);
                          const primarySizeBytes =
                            Number.isFinite(logicalSizeBytes) && logicalSizeBytes > 0
                              ? logicalSizeBytes
                              : Number.isFinite(syntheticStorageBytes) && syntheticStorageBytes > 0
                                ? syntheticStorageBytes
                                : Number.isFinite(writtenDataBytes) &&
                                    meta.writtenDataBytes !== undefined
                                  ? writtenDataBytes
                                  : NaN;
                          const hasSize = Number.isFinite(primarySizeBytes) && primarySizeBytes >= 0;
                          const sizeText = hasSize
                            ? primarySizeBytes >= 1e9
                              ? `${(primarySizeBytes / 1e9).toFixed(2)} GB`
                              : `${(primarySizeBytes / 1e6).toFixed(0)} MB`
                            : null;
                          const storageCapBytes = 0.5 * 1024 * 1024 * 1024;
                          const sizeDaysLeft =
                            hasSize && entry.provider === 'neon' && primarySizeBytes > 0
                              ? estimateDaysLeft(primarySizeBytes, storageCapBytes)
                              : null;

                          const isExhausted = entry.status === 'exhausted';
                          const reasonHint = `${entry.metadata?.unavailableReason || ''} ${entry.lastError || ''}`.toLowerCase();
                          const transferOffending =
                            isExhausted &&
                            ((transferPct !== null && transferPct >= 100) ||
                              reasonHint.includes('transfer') ||
                              reasonHint.includes('egress'));
                          const computeOffending =
                            isExhausted &&
                            !transferOffending &&
                            ((computePct !== null && computePct >= 100) ||
                              reasonHint.includes('compute') ||
                              reasonHint.includes('cu'));

                          return (
                            <>
                              {computePct !== null && (
                                <span
                                  className="inline-flex items-center gap-1"
                                  title={
                                    hasComputeMeta
                                      ? `Compute: ${(computeUsed / 3600).toFixed(2)} / ${(computeQuota / 3600).toFixed(0)} CU-hrs`
                                      : 'Compute usage'
                                  }
                                >
                                  <Cpu
                                    className={`w-3.5 h-3.5 shrink-0 ${
                                      computeOffending
                                        ? 'text-sky-500 dark:text-sky-300'
                                        : 'text-sky-600/70 dark:text-sky-400/70'
                                    }`}
                                    aria-hidden="true"
                                  />
                                  <span
                                    className={
                                      computeOffending
                                        ? 'text-sky-600 dark:text-sky-300 font-semibold'
                                        : undefined
                                    }
                                  >
                                    {computePct.toFixed(1)}%
                                  </span>
                                  {computeDaysLeft !== null && (
                                    <span
                                      className={daysLeftColorClass(computeDaysLeft)}
                                      title={`Est. ${computeDaysLeft.toFixed(1)} days remaining (${daysLeftInMonth.toFixed(1)}d left in month)`}
                                    >
                                      {formatDaysLeft(computeDaysLeft)}
                                    </span>
                                  )}
                                </span>
                              )}
                              {transferText && (
                                <span
                                  className="inline-flex items-center gap-1"
                                  title="Monthly network transfer"
                                >
                                  <ArrowUpDown
                                    className={`w-3.5 h-3.5 shrink-0 ${
                                      transferOffending
                                        ? 'text-violet-500 dark:text-violet-300'
                                        : 'text-violet-600/70 dark:text-violet-400/70'
                                    }`}
                                    aria-hidden="true"
                                  />
                                  <span
                                    className={
                                      transferOffending
                                        ? 'text-violet-600 dark:text-violet-300 font-semibold'
                                        : undefined
                                    }
                                  >
                                    {transferText}
                                  </span>
                                  {transferDaysLeft !== null && (
                                    <span
                                      className={daysLeftColorClass(transferDaysLeft)}
                                      title={`Est. ${transferDaysLeft.toFixed(1)} days remaining (${daysLeftInMonth.toFixed(1)}d left in month)`}
                                    >
                                      {formatDaysLeft(transferDaysLeft)}
                                    </span>
                                  )}
                                </span>
                              )}
                              {activeTimeText && (
                                <span
                                  className="inline-flex items-center gap-1"
                                  title={`Active compute time: ${(activeTimeSec / 3600).toFixed(2)} hrs`}
                                >
                                  <Timer
                                    className="w-3.5 h-3.5 shrink-0 text-teal-600/70 dark:text-teal-400/70"
                                    aria-hidden="true"
                                  />
                                  <span>{activeTimeText}</span>
                                </span>
                              )}
                              {sizeText && (
                                <span
                                  className="inline-flex items-center gap-1"
                                  title={`Database size (${Number.isFinite(logicalSizeBytes) && logicalSizeBytes > 0 ? 'logical' : Number.isFinite(syntheticStorageBytes) && syntheticStorageBytes > 0 ? 'synthetic' : 'written'})`}
                                >
                                  <HardDrive
                                    className="w-3.5 h-3.5 shrink-0 text-emerald-600/70 dark:text-emerald-400/70"
                                    aria-hidden="true"
                                  />
                                  <span>{sizeText}</span>
                                  {sizeDaysLeft !== null && (
                                    <span
                                      className={daysLeftColorClass(sizeDaysLeft)}
                                      title={`Est. ${sizeDaysLeft.toFixed(1)} days until 0.5 GB free-tier storage cap at current growth rate`}
                                    >
                                      {formatDaysLeft(sizeDaysLeft)}
                                    </span>
                                  )}
                                </span>
                              )}
                            </>
                          );
                        })()}
                        {entry.cooldownUntil && <span>cooldown until {formatTs(entry.cooldownUntil)}</span>}
                        <span className="inline-flex items-center gap-1" title="Last used">
                          <Clock className="w-3.5 h-3.5 shrink-0 text-amber-600/65 dark:text-amber-400/65" aria-hidden="true" />
                          <span>{formatTs(entry.lastUsedAt)}</span>
                        </span>
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-1.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {showPausePlay && (
                        paused ? (
                          <button
                            type="button"
                            onClick={() => void handleResumeEntry(entry.entryId)}
                            disabled={busyAction !== null}
                            title={resumeTooltip}
                            aria-label={`${resumeTooltip}: ${entry.label}`}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50"
                          >
                            <Play className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <div
                            className="relative"
                            ref={pauseMenuOpen ? pauseMenuContainerRef : undefined}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setOpenPauseMenuId((prev) =>
                                  prev === entry.entryId ? null : entry.entryId
                                )
                              }
                              disabled={busyAction !== null}
                              aria-haspopup="menu"
                              aria-expanded={pauseMenuOpen}
                              aria-label={`Pause options for ${entry.label}`}
                              title="Pause work or resource"
                              className="inline-flex items-center justify-center gap-0.5 h-8 px-1.5 rounded-md border border-[#E5E0D5] dark:border-[#262B36] text-[#57534E] dark:text-[#9CA3AF] hover:text-amber-700 dark:hover:text-amber-400 hover:bg-[#FAF8F4] dark:hover:bg-[#1E232D] disabled:opacity-50"
                            >
                              <Pause className="w-3.5 h-3.5" />
                              <ChevronDown className="w-3 h-3" />
                            </button>

                            {pauseMenuOpen && (
                              <div
                                role="menu"
                                aria-label={`Pause actions for ${entry.label}`}
                                className="absolute right-0 mt-1 w-48 rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] shadow-lg z-30 py-1"
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => void handlePauseEntry(entry.entryId, 'work')}
                                  className="w-full px-3 py-2 text-left text-xs text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#FAF8F4] dark:hover:bg-[#1E232D]"
                                >
                                  <div className="font-medium">Pause work</div>
                                  <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                                    Skip in pool; keep running
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  disabled={!supportsRemotePause}
                                  title={
                                    supportsRemotePause
                                      ? 'Skip in pool and suspend remote Neon compute endpoint'
                                      : 'Remote suspend is supported only for Neon database entries with an API key'
                                  }
                                  onClick={() => void handlePauseEntry(entry.entryId, 'resource')}
                                  className="w-full px-3 py-2 text-left text-xs text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#FAF8F4] dark:hover:bg-[#1E232D] disabled:opacity-45 disabled:cursor-not-allowed"
                                >
                                  <div className="font-medium">Pause resource</div>
                                  <div className="text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
                                    {supportsRemotePause
                                      ? 'Skip and suspend instance'
                                      : 'Unavailable for this type'}
                                  </div>
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      )}

                      <button
                        type="button"
                        onClick={() => void handleRemoveEntry(entry.entryId)}
                        disabled={busyAction !== null}
                        title={`Remove ${entry.label} from pool`}
                        aria-label={`Remove ${entry.label}`}
                        className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-[#E5E0D5] dark:border-[#262B36] text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="px-4 pb-4 pt-3 border-t border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4]/50 dark:bg-[#111317]/40 text-xs font-mono space-y-2 text-[#57534E] dark:text-[#9CA3AF]">
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        <div>entryId: {entry.entryId}</div>
                        <div>
                          status:{' '}
                          <span className={`font-semibold uppercase ${statusTextClass(entry.status)}`}>
                            {entry.status}
                          </span>
                          {pauseScope && paused ? ` (${pauseScope})` : ''}
                        </div>
                        <div>priority: {entry.priority}</div>
                        <div>
                          secret: {entry.secretPreview || (entry.secretSource === 'none' ? 'keyless' : 'configured')}
                        </div>
                        <div>source: {entry.secretSource}</div>
                        <div>failures: {entry.failureCount}</div>
                        <div>lastSuccessAt: {formatTs(entry.lastSuccessAt)}</div>
                        <div>lastCheckedAt: {formatTs(entry.lastCheckedAt)}</div>
                        <div>nextProbeAt: {formatTs(entry.nextProbeAt)}</div>
                        <div>updatedAt: {formatTs(entry.updatedAt)}</div>
                      </div>
                      {entry.endpointUrl && (
                        <div className="break-all">endpointUrl: {entry.endpointUrl}</div>
                      )}
                      {entry.lastError && (
                        <div className="break-words text-red-700 dark:text-red-400">
                          lastError: {entry.lastError}
                        </div>
                      )}
                      <pre className="p-2.5 rounded-md bg-[#FAF8F4] dark:bg-[#111317] border border-[#E5E0D5] dark:border-[#262B36] overflow-x-auto text-[11px] leading-relaxed text-[#1C1917] dark:text-[#ECEEF2]">
                        {JSON.stringify(entry.metadata, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CollapsibleSectionCard>

      {/* Panels 2 & 3: Onboarding & Registration Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Panel 2: Onboard Managed or Self-Hosted PG 18 Peer */}
        <CollapsibleSectionCard
          id="pool-onboard-db"
          title="Onboard PostgreSQL 18+ Peer"
          headingLevel="h3"
          titleClassName="text-sm font-semibold text-[#1C1917] dark:text-[#ECEEF2]"
          icon={<Database className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
          explanation="Provisions a Neon API key or a self-hosted PostgreSQL 18+ unpooled connection URI into the database pool. For Neon projects, onboarding enables logical replication, creates exonovel/exoflow/exofactory databases, installs dblink and peer wake tables, configures Brevo SMTP on Neon Auth, and stores the encrypted credential in sync_console.provider_pool."
          collapsed={Boolean(collapsedPanels['pool-onboard-db'])}
          helpOpen={Boolean(openHelpPanels['pool-onboard-db'])}
          onToggleCollapse={() => togglePanelCollapsed('pool-onboard-db')}
          onToggleHelp={() => togglePanelHelp('pool-onboard-db')}
          expandedClassName="block"
        >
          <form
            onSubmit={(e) => void handleOnboardDbSubmit(e)}
            className="p-4 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#57534E] dark:text-[#9CA3AF] mb-1">
                  Host / Provider Type
                </label>
                <select
                  value={dbProvider}
                  onChange={(e) =>
                    setDbProvider(e.target.value as 'neon' | 'supabase' | 'postgres_self_hosted')
                  }
                  className="w-full px-3 py-2 text-xs rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                >
                  <option value="neon">Neon (API Key or DSN)</option>
                  <option value="postgres_self_hosted">Self-Hosted PostgreSQL 18+ (ExoBackup / Tencent)</option>
                  <option value="supabase">Managed PostgreSQL 18+ DSN</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#57534E] dark:text-[#9CA3AF] mb-1">
                  Routing Priority (Lower First)
                </label>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={dbPriority}
                  onChange={(e) => setDbPriority(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#57534E] dark:text-[#9CA3AF] mb-1">
                Peer Label
              </label>
              <input
                type="text"
                required
                value={dbLabel}
                onChange={(e) => setDbLabel(e.target.value)}
                placeholder="e.g. Neon Account 3 or Tencent PG18 SG"
                className="w-full px-3 py-2 text-xs rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#57534E] dark:text-[#9CA3AF] mb-1">
                {dbProvider === 'neon' ? 'Neon API Key (napi_...) or postgres:// URI' : 'PostgreSQL 18 Unpooled URI'}
              </label>
              <input
                type="password"
                required
                autoComplete="off"
                value={dbDsnOrKey}
                onChange={(e) => setDbDsnOrKey(e.target.value)}
                placeholder={dbProvider === 'neon' ? 'napi_...' : 'postgresql://user:pass@host:5432/exonovel?sslmode=require'}
                className="w-full px-3 py-2 text-xs font-mono rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
              />
            </div>

            <button
              type="submit"
              disabled={busyAction !== null || !dbLabel.trim() || !dbDsnOrKey.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors disabled:opacity-50"
            >
              <Server className="w-3.5 h-3.5" />
              <span>{busyAction === 'onboard-db' ? 'Verifying & Provisioning...' : 'Provision & Add DB Peer'}</span>
            </button>

            {onboardSteps.length > 0 && (
              <ul className="pt-2 border-t border-[#E5E0D5] dark:border-[#262B36] space-y-1 text-xs font-mono text-[#57534E] dark:text-[#9CA3AF]">
                {onboardSteps.map((step, i) => (
                  <li key={`${step}-${i}`}>• {step}</li>
                ))}
              </ul>
            )}
          </form>
        </CollapsibleSectionCard>

        {/* Panel 3: Add Service or Inference Credential */}
        <CollapsibleSectionCard
          id="pool-register-key"
          title="Register Inference, Email, OAuth, Repo or Hub Key"
          headingLevel="h3"
          titleClassName="text-sm font-semibold text-[#1C1917] dark:text-[#ECEEF2]"
          icon={<KeyRound className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
          explanation="Stores API keys and credentials for inference, email, OAuth, repository sync, or ExoFactory workspace onboarding. Values are either encrypted at rest with AES-256-GCM inside sync_console.provider_pool or stored as environment variable references, enabling lower-priority fallback rotation when an active key hits rate limits."
          collapsed={Boolean(collapsedPanels['pool-register-key'])}
          helpOpen={Boolean(openHelpPanels['pool-register-key'])}
          onToggleCollapse={() => togglePanelCollapsed('pool-register-key')}
          onToggleHelp={() => togglePanelHelp('pool-register-key')}
          expandedClassName="block"
        >
          <form
            onSubmit={(e) => void handleAddKeySubmit(e)}
            className="p-4 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#57534E] dark:text-[#9CA3AF] mb-1">
                  Provider
                </label>
                <select
                  value={svcProvider}
                  onChange={(e) => setSvcProvider(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                >
                  {SERVICE_KEY_PROVIDERS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label} ({p.kind})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#57534E] dark:text-[#9CA3AF] mb-1">
                  Priority (Lower First)
                </label>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={svcPriority}
                  onChange={(e) => setSvcPriority(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#57534E] dark:text-[#9CA3AF] mb-1">
                  Credential Label
                </label>
                <input
                  type="text"
                  required
                  value={svcLabel}
                  onChange={(e) => setSvcLabel(e.target.value)}
                  placeholder="e.g. NVIDIA NIM Account 2"
                  className="w-full px-3 py-2 text-xs rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#57534E] dark:text-[#9CA3AF] mb-1">
                  Storage Mode
                </label>
                <select
                  value={svcSecretMode}
                  onChange={(e) => setSvcSecretMode(e.target.value as 'secret' | 'env')}
                  className="w-full px-3 py-2 text-xs rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
                >
                  <option value="secret">Encrypt Secret in Pool</option>
                  <option value="env">Reference Environment Variable</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#57534E] dark:text-[#9CA3AF] mb-1">
                {svcSecretMode === 'secret' ? 'API Key / Credential Secret' : 'Environment Variable Name'}
              </label>
              <input
                type={svcSecretMode === 'secret' ? 'password' : 'text'}
                required
                autoComplete="off"
                value={svcSecretVal}
                onChange={(e) => setSvcSecretVal(e.target.value)}
                placeholder={svcSecretMode === 'secret' ? 'nvapi-... / sk-...' : 'NVIDIA_NIM_API_KEY_2'}
                className="w-full px-3 py-2 text-xs font-mono rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
              />
            </div>

            <button
              type="submit"
              disabled={busyAction !== null || !svcLabel.trim() || !svcSecretVal.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{busyAction === 'add-key' ? 'Saving...' : 'Add Credential to Pool'}</span>
            </button>
          </form>
        </CollapsibleSectionCard>
      </section>

      {/* Panel 4: Recent Pool Failover & Recovery Events */}
      <CollapsibleSectionCard
        id="pool-events"
        title="Recent Failover, Swap & Recovery Events"
        headingLevel="h3"
        titleClassName="text-sm font-semibold text-[#1C1917] dark:text-[#ECEEF2]"
        icon={<Activity className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" />}
        rightMeta={
          <span className="text-xs font-mono tabular-nums text-[#57534E] dark:text-[#9CA3AF]">
            {events.length} events
          </span>
        }
        explanation="Audit log recorded in sync_console.provider_pool_events showing registrations, pauses, resumes, failovers, rate limits, and recovery probes. Click any event row to expand its raw JSON record."
        collapsed={Boolean(collapsedPanels['pool-events'])}
        helpOpen={Boolean(openHelpPanels['pool-events'])}
        onToggleCollapse={() => togglePanelCollapsed('pool-events')}
        onToggleHelp={() => togglePanelHelp('pool-events')}
        expandedClassName="block"
      >
        {events.length === 0 ? (
          <div className="p-4 text-xs text-[#57534E] dark:text-[#9CA3AF]">
            No failover or recovery events recorded yet.
          </div>
        ) : (
          <div className="divide-y divide-[#E5E0D5] dark:divide-[#262B36]">
            {events.map((ev) => {
              const evExpanded = Boolean(expandedEvents[ev.id]);
              return (
                <div key={ev.id} className="text-xs">
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={evExpanded}
                    onClick={() => toggleEventExpanded(ev.id)}
                    onKeyDown={(e) => handleRowKeyDown(e, () => toggleEventExpanded(ev.id))}
                    className="px-4 py-3 cursor-pointer hover:bg-[#FAF8F4]/70 dark:hover:bg-[#111317]/50 focus:outline-none focus-visible:bg-[#FAF8F4] dark:focus-visible:bg-[#111317]/70"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-baseline gap-x-2 font-mono">
                          <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                            {ev.eventKind}
                          </span>
                          <span className="text-[#57534E] dark:text-[#9CA3AF]">{ev.entryId}</span>
                          {(ev.fromStatus || ev.toStatus) && (
                            <span className="text-[#57534E] dark:text-[#9CA3AF]">
                              {ev.fromStatus || '—'} → {ev.toStatus || '—'}
                            </span>
                          )}
                        </div>
                        {ev.detail && (
                          <p className="text-[#57534E] dark:text-[#9CA3AF] break-words">
                            {ev.detail}
                          </p>
                        )}
                      </div>
                      <span className="font-mono tabular-nums text-[#57534E] dark:text-[#9CA3AF] shrink-0">
                        {formatTs(ev.createdAt)}
                      </span>
                    </div>
                  </div>
                  {evExpanded && (
                    <div className="px-4 pb-3">
                      <pre className="p-2.5 rounded-md bg-[#FAF8F4] dark:bg-[#111317] border border-[#E5E0D5] dark:border-[#262B36] overflow-x-auto text-[11px] font-mono text-[#1C1917] dark:text-[#ECEEF2]">
                        {JSON.stringify(ev, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CollapsibleSectionCard>
    </div>
  );
}
