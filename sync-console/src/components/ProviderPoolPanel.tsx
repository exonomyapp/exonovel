import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Database,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { readJsonSafe } from '../lib/safeJson';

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
  { value: 'exohub', label: 'ExoNovel Hub Token', kind: 'hub' },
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

export function ProviderPoolPanel({
  visible,
  refreshTrigger,
  getToken,
  onUnauthorized,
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
  const [serviceFilter, setServiceFilter] = useState<'all' | PoolServiceKind>('all');
  const [expandedEntries, setExpandedEntries] = useState<Record<string, boolean>>({});
  const [expandedEvents, setExpandedEvents] = useState<Record<number, boolean>>({});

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

  const handleEntryOutcome = async (
    entryId: string,
    outcome: 'ok' | 'exhausted' | 'offline',
    reason: string
  ) => {
    setBusyAction(`status:${entryId}`);
    setError(null);
    try {
      const res = await fetch(`/api/admin/pool/entries/${encodeURIComponent(entryId)}/status`, {
        method: 'POST',
        credentials: 'include',
        headers: await authHeaders(true),
        body: JSON.stringify({ outcome, reason }),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = await readJsonSafe<{ ok: boolean; error?: string }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Unable to update resource status.');
      }
      await loadPool();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update status.');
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
      const data = await readJsonSafe<{ ok: boolean; error?: string }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Unable to register service credential.');
      }
      setBannerMsg(`Added ${svcProvider} key "${svcLabel.trim()}" to the credential pool.`);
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
  const quarantinedCount = entries.filter(
    (e) => e.status === 'rate_limited' || e.status === 'exhausted' || e.status === 'offline'
  ).length;
  const dbCount = entries.filter((e) => e.serviceKind === 'database').length;

  return (
    <div className="space-y-6">
      {/* Top toolbar & peer sync state */}
      <section className="rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] p-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold tracking-tight text-[#1C1917] dark:text-[#ECEEF2]">
              Unified Database &amp; Service Credential Pool
            </h2>
            <p className="text-xs text-[#57534E] dark:text-[#9CA3AF] font-mono tabular-nums">
              {entries.length} total · {healthyCount} healthy · {quarantinedCount} quarantined · {dbCount} database peers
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

          <div className="flex flex-wrap items-center gap-2">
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

      {/* Filter & Resource Pool Table */}
      <section className="rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E5E0D5] dark:border-[#262B36] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter pool entries by service kind">
            {SERVICE_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setServiceFilter(f.id)}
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
          <span className="text-xs text-[#57534E] dark:text-[#9CA3AF] font-mono tabular-nums">
            Showing {entries.length} entries
          </span>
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
              const isQuarantined = entry.status !== 'healthy';
              return (
                <div key={entry.entryId} className="p-4 hover:bg-[#FAF8F4]/60 dark:hover:bg-[#111317]/40 transition-colors">
                  <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                        <span className="text-sm font-semibold text-[#1C1917] dark:text-[#ECEEF2] break-words">
                          {entry.label}
                        </span>
                        <span className="text-xs font-mono text-[#57534E] dark:text-[#9CA3AF]">
                          {entry.serviceKind} · {entry.provider}
                          {entry.roleOrTier ? ` · ${entry.roleOrTier}` : ''}
                        </span>
                        <span className={`text-xs font-mono font-semibold uppercase ${statusTextClass(entry.status)}`}>
                          {entry.status}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-[#57534E] dark:text-[#9CA3AF]">
                        <span>priority {entry.priority}</span>
                        <span>secret {entry.secretPreview || (entry.secretSource === 'none' ? 'keyless' : 'configured')}</span>
                        <span>failures {entry.failureCount}</span>
                        {entry.usageRatio !== null && (
                          <span>usage {(entry.usageRatio * 100).toFixed(1)}%</span>
                        )}
                        {entry.cooldownUntil && <span>cooldown until {formatTs(entry.cooldownUntil)}</span>}
                        {entry.quotaResetAt && <span>resets {formatTs(entry.quotaResetAt)}</span>}
                        <span>last used {formatTs(entry.lastUsedAt)}</span>
                      </div>

                      {entry.lastError && (
                        <p className="text-xs text-red-700 dark:text-red-400 break-words">
                          {entry.lastError}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedEntries((prev) => ({
                            ...prev,
                            [entry.entryId]: !prev[entry.entryId],
                          }))
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D]"
                      >
                        {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        <span>Details</span>
                      </button>

                      {isQuarantined ? (
                        <button
                          type="button"
                          onClick={() =>
                            void handleEntryOutcome(
                              entry.entryId,
                              'ok',
                              'Manually marked healthy from Sync Console'
                            )
                          }
                          disabled={busyAction !== null}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Restore</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            void handleEntryOutcome(
                              entry.entryId,
                              'exhausted',
                              'Manually quarantined from Sync Console'
                            )
                          }
                          disabled={busyAction !== null}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#E5E0D5] dark:border-[#262B36] text-[#57534E] dark:text-[#9CA3AF] hover:text-amber-700 dark:hover:text-amber-400 disabled:opacity-50"
                        >
                          <ShieldAlert className="w-3 h-3" />
                          <span>Quarantine</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleRemoveEntry(entry.entryId)}
                        disabled={busyAction !== null}
                        aria-label={`Remove ${entry.label}`}
                        className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md border border-[#E5E0D5] dark:border-[#262B36] text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="mt-3 pt-3 border-t border-[#E5E0D5] dark:border-[#262B36] text-xs font-mono space-y-2 text-[#57534E] dark:text-[#9CA3AF]">
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        <div>entryId: {entry.entryId}</div>
                        <div>source: {entry.secretSource}</div>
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
      </section>

      {/* Onboarding & Registration Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Form 1: Onboard Managed or Self-Hosted PG 18 Peer */}
        <form
          onSubmit={(e) => void handleOnboardDbSubmit(e)}
          className="rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] p-4 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
            <h3 className="font-display text-base font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
              Onboard PostgreSQL 18+ Peer
            </h3>
          </div>
          <p className="text-xs text-[#57534E] dark:text-[#9CA3AF]">
            Register a Neon org/project API key (auto-enables logical replication, extracts URI, configures Brevo SMTP) or a self-hosted PostgreSQL 18 DSN on Tencent, Alibaba, or any Linux host.
          </p>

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
                <option value="postgres_self_hosted">Self-Hosted PostgreSQL 18+ (Tencent / Alibaba)</option>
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

        {/* Form 2: Add Service or Inference Credential */}
        <form
          onSubmit={(e) => void handleAddKeySubmit(e)}
          className="rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] p-4 space-y-4"
        >
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
            <h3 className="font-display text-base font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
              Register Inference, Email, OAuth, Repo or Hub Key
            </h3>
          </div>
          <p className="text-xs text-[#57534E] dark:text-[#9CA3AF]">
            Add multiple keys per provider. Secrets are encrypted with AES-256-GCM at rest or referenced by environment variable name, enabling automatic mid-task rotation on rate limits.
          </p>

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
      </section>

      {/* Recent Pool Failover & Recovery Events */}
      <section className="rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E5E0D5] dark:border-[#262B36] flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
            Recent Failover, Swap &amp; Recovery Events
          </h3>
          <span className="text-xs font-mono tabular-nums text-[#57534E] dark:text-[#9CA3AF]">
            {events.length} events
          </span>
        </div>

        {events.length === 0 ? (
          <div className="p-4 text-xs text-[#57534E] dark:text-[#9CA3AF]">
            No failover or recovery events recorded yet.
          </div>
        ) : (
          <div className="divide-y divide-[#E5E0D5] dark:divide-[#262B36]">
            {events.map((ev) => {
              const evExpanded = Boolean(expandedEvents[ev.id]);
              return (
                <div key={ev.id} className="px-4 py-3 text-xs">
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
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono tabular-nums text-[#57534E] dark:text-[#9CA3AF]">
                        {formatTs(ev.createdAt)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedEvents((prev) => ({ ...prev, [ev.id]: !prev[ev.id] }))
                        }
                        className="px-2 py-1 text-[11px] font-mono rounded border border-[#E5E0D5] dark:border-[#262B36] text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2]"
                      >
                        {evExpanded ? 'Hide' : 'Raw'}
                      </button>
                    </div>
                  </div>
                  {evExpanded && (
                    <pre className="mt-2 p-2.5 rounded-md bg-[#FAF8F4] dark:bg-[#111317] border border-[#E5E0D5] dark:border-[#262B36] overflow-x-auto text-[11px] font-mono text-[#1C1917] dark:text-[#ECEEF2]">
                      {JSON.stringify(ev, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
