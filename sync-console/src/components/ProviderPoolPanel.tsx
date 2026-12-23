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
  GitBranch,
  Globe,
  HardDrive,
  KeyRound,
  Mail,
  Pause,
  PauseCircle,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Sparkles,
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
  activeWriterProjectId?: string | null;
}

interface ProviderPoolPanelProps {
  visible: boolean;
  refreshTrigger: number;
  getToken: () => Promise<string | null>;
  onUnauthorized: () => void;
  uiPrefsLoaded: boolean;
  indexedDocPrefs: IndexedDocPrefs;
  onPatchIndexedDocPrefs: (patch: Partial<IndexedDocPrefs>) => void;
  exofactoryAuthorized?: boolean;
  exofactoryAuthCode?: string | null;
  exofactoryAuthorizedAt?: string | null;
  authorEmail?: string;
  hubUrl?: string;
}

const SERVICE_FILTERS: Array<{ id: PoolServiceKind; label: string }> = [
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
    hour12: false,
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

function categoryLabelText(kind: PoolServiceKind): string {
  switch (kind) {
    case 'database':
      return 'Database';
    case 'inference':
      return 'Inference';
    case 'email':
      return 'Email';
    case 'oauth':
      return 'OAuth';
    case 'repo':
      return 'Repository';
    case 'hub':
      return 'Gateway Hub';
    default:
      return kind;
  }
}

function renderCategoryIcon(kind: PoolServiceKind) {
  switch (kind) {
    case 'database':
      return (
        <Database
          className="w-4 h-4 shrink-0 text-sky-600/85 dark:text-sky-400/85"
          aria-label="Database"
        />
      );
    case 'inference':
      return (
        <Sparkles
          className="w-4 h-4 shrink-0 text-violet-600/85 dark:text-violet-400/85"
          aria-label="Inference"
        />
      );
    case 'email':
      return (
        <Mail
          className="w-4 h-4 shrink-0 text-teal-600/85 dark:text-teal-400/85"
          aria-label="Email"
        />
      );
    case 'oauth':
      return (
        <ShieldCheck
          className="w-4 h-4 shrink-0 text-amber-600/85 dark:text-amber-400/85"
          aria-label="OAuth"
        />
      );
    case 'repo':
      return (
        <GitBranch
          className="w-4 h-4 shrink-0 text-orange-600/85 dark:text-orange-400/85"
          aria-label="Repository"
        />
      );
    case 'hub':
      return (
        <Globe
          className="w-4 h-4 shrink-0 text-blue-600/85 dark:text-blue-400/85"
          aria-label="Gateway Hub"
        />
      );
    default:
      return (
        <Server
          className="w-4 h-4 shrink-0 text-[#57534E] dark:text-[#9CA3AF]"
          aria-label={categoryLabelText(kind)}
        />
      );
  }
}

function providerDisplayName(provider: string): string {
  switch (provider.toLowerCase()) {
    case 'neon':
      return 'Neon';
    case 'postgresql':
    case 'postgres_self_hosted':
      return 'PostgreSQL';
    case 'supabase':
      return 'Supabase';
    case 'brevo':
      return 'Brevo';
    case 'google':
      return 'Google';
    case 'google_ai_studio':
      return 'Google Gemini';
    case 'github':
      return 'GitHub';
    case 'opencode':
      return 'OpenCode';
    case 'nvidia':
    case 'nvidia_nim':
      return 'NVIDIA';
    case 'openrouter':
      return 'OpenRouter';
    case 'groq':
      return 'Groq';
    case 'cerebras':
      return 'Cerebras';
    case 'mistral':
      return 'Mistral';
    case 'exohub':
    case 'exofactory':
      return 'ExoFactory';
    default:
      return provider;
  }
}

function renderBrandIcon(provider: string) {
  const p = provider.toLowerCase();
  const title = providerDisplayName(provider);
  switch (p) {
    case 'neon':
      return (
        <span className="inline-flex items-center shrink-0" title={title} aria-label={title}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" aria-hidden="true">
            <path
              d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-2.55 1.07L12 14.15V19.5a1.5 1.5 0 0 1-1.5 1.5H6.5A2.5 2.5 0 0 1 4 18.5v-13Z"
              stroke="#00E599"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      );
    case 'postgresql':
    case 'postgres_self_hosted':
      return (
        <span className="inline-flex items-center shrink-0" title={title} aria-label={title}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" aria-hidden="true">
            <ellipse cx="12" cy="6.5" rx="7" ry="3" fill="#336791" fillOpacity="0.2" stroke="#336791" strokeWidth="1.9" />
            <path d="M5 6.5v11c0 1.66 3.13 3 7 3s7-1.34 7-3v-11" stroke="#336791" strokeWidth="1.9" />
            <path d="M5 12c0 1.66 3.13 3 7 3s7-1.34 7-3" stroke="#336791" strokeWidth="1.7" />
          </svg>
        </span>
      );
    case 'supabase':
      return (
        <span className="inline-flex items-center shrink-0" title={title} aria-label={title}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" aria-hidden="true">
            <path d="M13 2L4.5 13H12l-1 9 8.5-11H12l1-9Z" fill="#3ECF8E" />
          </svg>
        </span>
      );
    case 'brevo':
      return (
        <span className="inline-flex items-center shrink-0" title={title} aria-label={title}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="9.5" fill="#0B996E" />
            <path
              d="M9.2 7.2h3.4c1.7 0 2.8.85 2.8 2.25 0 .92-.48 1.66-1.32 2 .98.33 1.62 1.15 1.62 2.25 0 1.62-1.26 2.7-3.15 2.7H9.2V7.2Zm2.85 3.65c.72 0 1.18-.35 1.18-.98 0-.62-.46-.95-1.18-.95h-.95v1.93h.95Zm.2 3.8c.82 0 1.3-.38 1.3-1.08 0-.68-.48-1.06-1.3-1.06h-1.15v2.14h1.15Z"
              fill="#FFFFFF"
            />
          </svg>
        </span>
      );
    case 'google':
      return (
        <span className="inline-flex items-center shrink-0" title={title} aria-label={title}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" aria-hidden="true">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09Z" />
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z" />
            <path fill="#FBBC05" d="M5.84 14.09A6.97 6.97 0 0 1 5.49 12c0-.73.13-1.43.35-2.09V7.07H2.18A11 11 0 0 0 1 12c0 1.77.42 3.45 1.18 4.93l3.66-2.84Z" />
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z" />
          </svg>
        </span>
      );
    case 'google_ai_studio':
      return (
        <span className="inline-flex items-center shrink-0" title={title} aria-label={title}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" aria-hidden="true">
            <path
              d="M12 2c.6 5.2 4.8 9.4 10 10-5.2.6-9.4 4.8-10 10-.6-5.2-4.8-9.4-10-10 5.2-.6 9.4-4.8 10-10Z"
              fill="#4285F4"
            />
          </svg>
        </span>
      );
    case 'github':
      return (
        <span className="inline-flex items-center shrink-0 text-[#1C1917] dark:text-[#ECEEF2]" title={title} aria-label={title}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="currentColor" aria-hidden="true">
            <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.1.79-.25.79-.56v-2.17c-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.16 1.18a10.9 10.9 0 0 1 5.76 0c2.2-1.49 3.16-1.18 3.16-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.13v3.16c0 .31.21.67.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
          </svg>
        </span>
      );
    case 'nvidia':
    case 'nvidia_nim':
      return (
        <span className="inline-flex items-center shrink-0" title={title} aria-label={title}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" aria-hidden="true">
            <rect x="2" y="4" width="20" height="16" rx="3" fill="#76B900" />
            <path d="M6.5 12c1.6-2.8 4-4 6.5-3.2 1.4.4 2.6 1.5 3.4 3.2-.8 1.7-2 2.8-3.4 3.2-2.5.8-4.9-.4-6.5-3.2Z" stroke="#FFFFFF" strokeWidth="1.7" />
            <circle cx="11.8" cy="12" r="1.4" fill="#FFFFFF" />
          </svg>
        </span>
      );
    case 'openrouter':
      return (
        <span className="inline-flex items-center shrink-0" title={title} aria-label={title}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" aria-hidden="true">
            <circle cx="5.5" cy="12" r="2.5" fill="#6366F1" />
            <circle cx="18.5" cy="6.5" r="2.5" fill="#6366F1" />
            <circle cx="18.5" cy="17.5" r="2.5" fill="#6366F1" />
            <path d="M8 12h4l4-4.5M12 12l4 4.5" stroke="#6366F1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      );
    case 'opencode':
      return (
        <span className="inline-flex items-center shrink-0 text-[#57534E] dark:text-[#D1D5DB]" title={title} aria-label={title}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" aria-hidden="true">
            <path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      );
    case 'groq':
      return (
        <span className="inline-flex items-center shrink-0" title={title} aria-label={title}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="9" fill="#F55036" />
            <path d="M12 7a5 5 0 1 0 5 5h-5" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      );
    case 'cerebras':
      return (
        <span className="inline-flex items-center shrink-0" title={title} aria-label={title}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" aria-hidden="true">
            <rect x="4" y="4" width="16" height="16" rx="3" stroke="#F15A24" strokeWidth="2" />
            <path d="M8.5 8.5h7v7h-7z" fill="#F15A24" fillOpacity="0.3" stroke="#F15A24" strokeWidth="1.5" />
          </svg>
        </span>
      );
    case 'mistral':
      return (
        <span className="inline-flex items-center shrink-0" title={title} aria-label={title}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" aria-hidden="true">
            <path fill="#FA520F" d="M4 5h4v4H4V5Zm12 0h4v4h-4V5ZM4 10h16v4H4v-4Zm0 5h4v4H4v-4Zm12 0h4v4h-4v-4Z" />
          </svg>
        </span>
      );
    case 'exohub':
    case 'exofactory':
      return (
        <span className="inline-flex items-center shrink-0" title={title} aria-label={title}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" aria-hidden="true">
            <polygon points="12,2.5 21,7.5 21,16.5 12,21.5 3,16.5 3,7.5" fill="#1D4ED8" fillOpacity="0.18" stroke="#1D4ED8" strokeWidth="2" strokeLinejoin="round" />
            <circle cx="12" cy="12" r="2.8" fill="#1D4ED8" />
          </svg>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center shrink-0 text-[#57534E] dark:text-[#9CA3AF]" title={title} aria-label={title}>
          <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
        </span>
      );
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
  exofactoryAuthorized = false,
  exofactoryAuthCode = null,
  exofactoryAuthorizedAt = null,
  authorEmail = '',
  hubUrl = '',
}: ProviderPoolPanelProps) {
  const [entries, setEntries] = useState<ProviderPoolEntryPublic[]>([]);
  const [events, setEvents] = useState<ProviderPoolEventItem[]>([]);
  const [peerRepl, setPeerRepl] = useState<PeerReplRuntimeStatus | null>(null);
  const [activeWriterProjectId, setActiveWriterProjectId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorHint, setErrorHint] = useState<string | null>(null);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [errorQuotaExceeded, setErrorQuotaExceeded] = useState<boolean>(false);
  const [showErrorDetail, setShowErrorDetail] = useState<boolean>(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [serviceFilter, setServiceFilter] = useState<PoolServiceKind>(() => {
    const raw = indexedDocPrefs.poolServiceFilter;
    return raw && ['database', 'inference', 'email', 'oauth', 'repo', 'hub'].includes(raw)
      ? (raw as PoolServiceKind)
      : 'database';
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
      ['database', 'inference', 'email', 'oauth', 'repo', 'hub'].includes(rawFilter)
    ) {
      setServiceFilter(rawFilter as PoolServiceKind);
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
      const qs = `?serviceKind=${encodeURIComponent(serviceFilter)}`;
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
      if (typeof data.activeWriterProjectId === 'string' || data.activeWriterProjectId === null) {
        setActiveWriterProjectId(data.activeWriterProjectId);
      }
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

  const statsRefreshMinutes =
    typeof indexedDocPrefs.poolStatsRefreshMinutes === 'number' &&
    [0, 15, 30, 60, 360].includes(indexedDocPrefs.poolStatsRefreshMinutes)
      ? indexedDocPrefs.poolStatsRefreshMinutes
      : 60;

  const handleRefreshStats = useCallback(async () => {
    setBusyAction('stats');
    setError(null);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/admin/pool/refresh-stats', {
        method: 'POST',
        credentials: 'include',
        headers: await authHeaders(true),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = await readJsonSafe<{
        ok?: boolean;
        updated?: string[];
        errors?: Array<{ entryId: string; error: string }>;
        error?: string;
      }>(res);
      if (!res.ok || !data.ok) {
        setError(data.error || `Unable to refresh peer stats (HTTP ${res.status}).`);
        return;
      }
      if (data.errors?.length) {
        setError(
          data.errors.map((e) => `${e.entryId}: ${e.error}`).join(' · ')
        );
      }
      await loadPool();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh peer stats.');
    } finally {
      setBusyAction(null);
    }
  }, [authHeaders, loadPool, onUnauthorized]);

  useEffect(() => {
    if (!visible || statsRefreshMinutes <= 0) return;
    const id = window.setInterval(() => {
      void handleRefreshStats();
    }, statsRefreshMinutes * 60 * 1000);
    return () => window.clearInterval(id);
  }, [visible, statsRefreshMinutes, handleRefreshStats]);

  const handlePriorityUpdate = async (
    entryId: string,
    patch: { priority?: number; priorityAutoTune?: boolean }
  ) => {
    setBusyAction(`pri:${entryId}`);
    setError(null);
    try {
      const res = await fetch(`/api/admin/pool/${encodeURIComponent(entryId)}/priority`, {
        method: 'PATCH',
        credentials: 'include',
        headers: await authHeaders(true),
        body: JSON.stringify(patch),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = await readJsonSafe<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !data.ok) {
        setError(data.error || `Unable to update priority (HTTP ${res.status}).`);
        return;
      }
      await loadPool();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update priority.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearStorageHistory = async (entryId: string) => {
    setBusyAction(`clear-hist:${entryId}`);
    setError(null);
    setBannerMsg(null);
    try {
      const res = await fetch(
        `/api/admin/pool/entries/${encodeURIComponent(entryId)}/clear-storage-history`,
        {
          method: 'POST',
          credentials: 'include',
          headers: await authHeaders(true),
          body: JSON.stringify({}),
        }
      );
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = await readJsonSafe<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !data.ok) {
        setError(data.error || `Unable to clear saved storage readings (HTTP ${res.status}).`);
        return;
      }
      setBannerMsg(
        'Cleared saved storage size readings. The next stats refresh will start a fresh growth baseline.'
      );
      await loadPool();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to clear saved storage readings.');
    } finally {
      setBusyAction(null);
    }
  };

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
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold tracking-tight text-[#1C1917] dark:text-[#ECEEF2]">
              Unified Database &amp; Service Credential Pool
            </h2>
            {exofactoryAuthorized && (
              <p
                className="mt-0.5 text-[11px] font-mono text-emerald-700 dark:text-emerald-400 truncate"
                title={[
                  hubUrl ? `Authorized via ${hubUrl}` : 'Authorized via ExoFactory',
                  exofactoryAuthorizedAt ? `at ${formatTs(exofactoryAuthorizedAt)}` : null,
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                ExoFactory authorized
                {authorEmail ? ` · ${authorEmail}` : ''}
                {exofactoryAuthCode ? ` · ${exofactoryAuthCode}` : ''}
              </p>
            )}
          </div>
          <label
            className="inline-flex items-center justify-between sm:justify-end gap-1.5 text-[11px] text-[#57534E] dark:text-[#9CA3AF] shrink-0"
            title="How often usage, allowance, and awake/sleeping status refresh automatically without waking sleeping databases. Choose Manual to refresh only when you click Refresh."
          >
            <span>Stats cadence</span>
            <select
              value={statsRefreshMinutes}
              onChange={(e) => {
                const v = Number(e.target.value);
                onPatchIndexedDocPrefs({ poolStatsRefreshMinutes: v });
              }}
              aria-label="Stats refresh cadence"
              className="px-2 py-1.5 text-xs rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2]"
            >
              <option value={15}>15m</option>
              <option value={30}>30m</option>
              <option value={60}>60m</option>
              <option value={360}>6h</option>
              <option value={0}>Manual</option>
            </select>
          </label>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">

          <button
            type="button"
            onClick={() => void handleRefreshStats()}
            disabled={loading || busyAction !== null}
            title="Fetch live usage and awake/sleeping status from Neon's management API (a separate control service that does not wake sleeping Postgres databases), collect ExoBackup host stats over SSH, and reload this list. Also runs automatically on the Stats cadence."
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'stats' || loading ? 'animate-spin' : ''}`} />
            <span>{busyAction === 'stats' || loading ? 'Refreshing...' : 'Refresh'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleProbeRecoveries()}
            disabled={busyAction !== null}
            title="Test paused, rate-limited, or offline members right now to see if they have recovered. Runs automatically once a cooldown ends, so click only when you want to check early."
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-[#1C1917] dark:text-[#ECEEF2] hover:bg-[#F3F0EA] dark:hover:bg-[#1E232D] transition-colors disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{busyAction === 'probe' ? 'Probing...' : 'Probe Recoveries'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handlePulseSync()}
            disabled={busyAction !== null}
            title="Push and pull recent changes across active database peers right now. Sync normally runs automatically whenever data changes, so click only if a peer appears behind."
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
                    className="px-4 py-2 flex items-center justify-between gap-3 cursor-pointer hover:bg-[#FAF8F4]/70 dark:hover:bg-[#111317]/50 focus:outline-none focus-visible:bg-[#FAF8F4] dark:focus-visible:bg-[#111317]/70"
                  >
                    <div className="min-w-0 flex-1 flex items-center gap-2 overflow-x-auto whitespace-nowrap">
                      {(() => {
                        const rowProjectId =
                          typeof entry.metadata?.projectId === 'string'
                            ? entry.metadata.projectId.trim()
                            : '';
                        const rawEndpointState =
                          typeof entry.metadata?.neonEndpointState === 'string'
                            ? entry.metadata.neonEndpointState.trim().toLowerCase()
                            : '';
                        const isSelfHostedDb =
                          entry.provider === 'postgresql' || entry.provider === 'postgres_self_hosted';
                        const isRowAwake = isSelfHostedDb
                          ? entry.status === 'healthy'
                          : rawEndpointState === 'active';
                        const isActiveSelected =
                          entry.serviceKind === 'database' &&
                          Boolean(activeWriterProjectId) &&
                          rowProjectId === activeWriterProjectId;
                        if (isActiveSelected) {
                          return (
                            <span
                              className="relative inline-flex items-center justify-center w-5 h-5 rounded bg-emerald-500 dark:bg-emerald-500 shrink-0"
                              title={
                                isRowAwake
                                  ? 'Active database (awake now)'
                                  : 'Selected active database (idle / asleep until next query)'
                              }
                              aria-label={isRowAwake ? 'Active database awake' : 'Selected active database'}
                            >
                              <Database className="w-3.5 h-3.5 text-white" aria-hidden="true" />
                              {isRowAwake && (
                                <span
                                  className="absolute -top-0.5 -right-0.5 flex h-2 w-2"
                                  aria-hidden="true"
                                >
                                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-85" />
                                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-200 border border-emerald-700/40" />
                                </span>
                              )}
                            </span>
                          );
                        }
                        return (
                          <span
                            className="inline-flex items-center shrink-0"
                            title={categoryLabelText(entry.serviceKind)}
                          >
                            {renderCategoryIcon(entry.serviceKind)}
                          </span>
                        );
                      })()}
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
                      {entry.serviceKind === 'database' && (
                        <span
                          className="inline-flex items-center gap-0.5 rounded border border-[#E5E0D5] dark:border-[#262B36] px-1 py-0.5 text-[11px] font-mono tabular-nums shrink-0"
                          onClick={(e) => e.stopPropagation()}
                          title="Selection priority (lower number is picked first; click - to prefer this database or + to lower its priority)"
                        >
                          <button
                            type="button"
                            disabled={busyAction !== null || entry.priority <= 1}
                            onClick={() =>
                              void handlePriorityUpdate(entry.entryId, {
                                priority: Math.max(1, entry.priority - 5),
                              })
                            }
                            className="px-0.5 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] disabled:opacity-40"
                            aria-label={`Increase preference for ${entry.label}`}
                          >
                            -
                          </button>
                          <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                            P{entry.priority}
                          </span>
                          <button
                            type="button"
                            disabled={busyAction !== null || entry.priority >= 999}
                            onClick={() =>
                              void handlePriorityUpdate(entry.entryId, {
                                priority: Math.min(999, entry.priority + 5),
                              })
                            }
                            className="px-0.5 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] disabled:opacity-40"
                            aria-label={`Decrease preference for ${entry.label}`}
                          >
                            +
                          </button>
                        </span>
                      )}
                      <span className="text-sm font-semibold text-[#1C1917] dark:text-[#ECEEF2] shrink-0">
                        {entry.serviceKind === 'database' && /^neon-eu-\d+$/i.test(entry.label)
                          ? entry.label.toUpperCase().replace(/-/g, '_')
                          : entry.label}
                      </span>
                      {renderBrandIcon(entry.provider)}
                      {(() => {
                        if (entry.serviceKind !== 'database') return null;
                        const rawState =
                          typeof entry.metadata?.neonEndpointState === 'string'
                            ? entry.metadata.neonEndpointState.trim().toLowerCase()
                            : '';
                        const isSelfHosted =
                          entry.provider === 'postgresql' || entry.provider === 'postgres_self_hosted';
                        const isAwake = isSelfHosted
                          ? entry.status === 'healthy'
                          : rawState === 'active';
                        const lastUsedLabel = entry.lastUsedAt
                          ? formatTs(entry.lastUsedAt)
                          : 'none recorded yet';
                        const tooltip = isSelfHosted
                          ? `Always-on server. Last routed query: ${lastUsedLabel}.`
                          : isAwake
                            ? `Awake right now. Last routed query: ${lastUsedLabel}. Neon puts this database to sleep after ~5 minutes without traffic. Routed query time updates at most once every 5 minutes.`
                            : `Asleep (idle) right now. Last routed query: ${lastUsedLabel}. Checking usage from Neon's management API does not wake it up; it wakes automatically when a real query arrives.`;
                        return (
                          <span
                            className="inline-flex items-center shrink-0"
                            title={tooltip}
                            aria-label={isAwake ? 'Awake' : 'Asleep'}
                          >
                            <Clock
                              className={`w-3.5 h-3.5 shrink-0 ${
                                isAwake
                                  ? 'text-sky-600 dark:text-sky-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                              aria-hidden="true"
                            />
                          </span>
                        );
                      })()}

                      <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-[#57534E] dark:text-[#9CA3AF] shrink-0 ml-auto">
                        {entry.failureCount > 0 && (
                          <span
                            className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400"
                            title={`${entry.failureCount} recent connection error${entry.failureCount === 1 ? '' : 's'}. Expand this row to read the latest error message.`}
                          >
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{entry.failureCount}</span>
                          </span>
                        )}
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
                          const storageCapBytes = 512 * 1024 * 1024;
                          const storageCapMb = 512;
                          const storageUsedMb = hasSize ? primarySizeBytes / (1024 * 1024) : null;
                          const storagePctFull =
                            storageUsedMb !== null
                              ? Math.min(999, Math.round((storageUsedMb / storageCapMb) * 100))
                              : null;
                          const storageHistoryRaw = Array.isArray(meta.storageHistory)
                            ? (meta.storageHistory as Array<{ ts?: unknown; bytes?: unknown }>).filter(
                                (pt) => typeof pt?.ts === 'string' && Number.isFinite(Number(pt?.bytes))
                              )
                            : [];
                          const storageSlopeMbPerDay = (() => {
                            if (entry.provider !== 'neon' || storageHistoryRaw.length < 2) return null;
                            const first = storageHistoryRaw[0];
                            const last = storageHistoryRaw[storageHistoryRaw.length - 1];
                            const dtDays =
                              (Date.parse(String(last.ts)) - Date.parse(String(first.ts))) / 86_400_000;
                            if (!Number.isFinite(dtDays) || dtDays < 0.05) return null;
                            const deltaMb = (Number(last.bytes) - Number(first.bytes)) / (1024 * 1024);
                            return deltaMb / dtDays;
                          })();
                          const storageDaysLeft = (() => {
                            if (storageSlopeMbPerDay === null || storageSlopeMbPerDay <= 0) return null;
                            const last = storageHistoryRaw[storageHistoryRaw.length - 1];
                            const remainingMb = Math.max(0, storageCapMb - Number(last.bytes) / (1024 * 1024));
                            return remainingMb / storageSlopeMbPerDay;
                          })();
                          const avgCu =
                            hasActiveTime && activeTimeSec > 0 && hasComputeMeta && computeUsed > 0
                              ? computeUsed / activeTimeSec
                              : null;

                          const hostStats =
                            (entry.provider === 'postgresql' || entry.provider === 'postgres_self_hosted') &&
                            meta.hostStats &&
                            typeof meta.hostStats === 'object' &&
                            !Array.isArray(meta.hostStats)
                              ? (meta.hostStats as {
                                  collectedAt?: string;
                                  ramUsedMb?: number;
                                  ramTotalMb?: number;
                                  diskUsedGb?: number;
                                  diskTotalGb?: number;
                                  diskPct?: number;
                                  databases?: Array<{ name?: string; bytes?: number }>;
                                  replicationSlots?: Array<{ name?: string; active?: boolean; lagBytes?: number }>;
                                })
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
                                      ? `Monthly compute allowance: ${(computeUsed / 3600).toFixed(2)} of ${(computeQuota / 3600).toFixed(0)} CU-hours used (${computePct.toFixed(2)}%).${hasActiveTime ? ` Awake time this cycle: ${(activeTimeSec / 3600).toFixed(1)}h` : ''}${avgCu !== null ? ` at ${avgCu.toFixed(2)}x average server size (0.25x uses one quarter of a 1x server per hour).` : hasActiveTime ? '.' : ''}${computeDaysLeft !== null ? ` At this cycle's pace, about ${computeDaysLeft.toFixed(1)} days remain (${daysLeftInMonth.toFixed(1)} days left in this calendar month).` : ''}`
                                      : 'Monthly compute allowance used'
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
                                    <span className={daysLeftColorClass(computeDaysLeft)}>
                                      {formatDaysLeft(computeDaysLeft)}
                                    </span>
                                  )}
                                </span>
                              )}
                              {transferText && (
                                <span
                                  className="inline-flex items-center gap-1"
                                  title={
                                    hasTransferLimit
                                      ? `Monthly data sent out: ${(transferBytes / 1e9).toFixed(2)} of ${(transferLimit / 1e9).toFixed(0)} GB used (${transferPct?.toFixed(1)}%).${transferDaysLeft !== null ? ` At this cycle's pace, about ${transferDaysLeft.toFixed(1)} days remain (${daysLeftInMonth.toFixed(1)} days left in this calendar month).` : ''}`
                                      : `Monthly data sent out: ${(transferBytes / 1e9).toFixed(2)} GB used.`
                                  }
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
                                    {transferPct !== null ? `${transferPct.toFixed(0)}%` : `${(transferBytes / 1e9).toFixed(2)} GB`}
                                  </span>
                                  {transferDaysLeft !== null && (
                                    <span className={daysLeftColorClass(transferDaysLeft)}>
                                      {formatDaysLeft(transferDaysLeft)}
                                    </span>
                                  )}
                                </span>
                              )}
                              {entry.provider === 'neon' && storageUsedMb !== null && (
                                <span
                                  className="inline-flex items-center gap-1"
                                  title={
                                    storageDaysLeft !== null && storageSlopeMbPerDay !== null
                                      ? `Storage used: ${storageUsedMb.toFixed(0)} of ${storageCapMb} MB (${storagePctFull}% full). Measured growth: +${storageSlopeMbPerDay.toFixed(2)} MB/day across ${storageHistoryRaw.length} saved size readings (tiny numbers saved during stats refreshes, not backups). Leaves about ${storageDaysLeft.toFixed(1)} days before reaching the 512 MB limit.`
                                      : storageSlopeMbPerDay !== null
                                        ? `Storage used: ${storageUsedMb.toFixed(0)} of ${storageCapMb} MB (${storagePctFull}% full). No net growth measured across ${storageHistoryRaw.length} saved size readings since ${formatTs(String(storageHistoryRaw[0].ts))}. A reading is just a tiny saved size number recorded during refreshes (not a backup).`
                                        : `Storage used: ${storageUsedMb.toFixed(0)} of ${storageCapMb} MB (${storagePctFull}% full). Growth forecast activates after two saved size readings taken more than an hour apart. A reading is just a tiny saved size number recorded during refreshes (not a backup).`
                                  }
                                >
                                  <HardDrive
                                    className="w-3.5 h-3.5 shrink-0 text-emerald-600/70 dark:text-emerald-400/70"
                                    aria-hidden="true"
                                  />
                                  <span>{storagePctFull}%</span>
                                  {storageDaysLeft !== null && (
                                    <span className={daysLeftColorClass(storageDaysLeft)}>
                                      {formatDaysLeft(storageDaysLeft)}
                                    </span>
                                  )}
                                </span>
                              )}
                              {entry.provider !== 'neon' && sizeText && !hostStats && (
                                <span
                                  className="inline-flex items-center gap-1"
                                  title="Current database storage size"
                                >
                                  <HardDrive
                                    className="w-3.5 h-3.5 shrink-0 text-emerald-600/70 dark:text-emerald-400/70"
                                    aria-hidden="true"
                                  />
                                  <span>{sizeText}</span>
                                </span>
                              )}
                              {(entry.provider === 'postgresql' || entry.provider === 'postgres_self_hosted') &&
                                (hostStats ? (
                                  <>
                                    {typeof hostStats.ramUsedMb === 'number' &&
                                      typeof hostStats.ramTotalMb === 'number' &&
                                      hostStats.ramTotalMb > 0 && (
                                        <span
                                          className="inline-flex items-center gap-1"
                                          title={`Server memory in use: ${hostStats.ramUsedMb} of ${hostStats.ramTotalMb} MB (${Math.round((hostStats.ramUsedMb / hostStats.ramTotalMb) * 100)}%).`}
                                        >
                                          <Cpu className="w-3.5 h-3.5 shrink-0 text-sky-600/70 dark:text-sky-400/70" aria-hidden="true" />
                                          <span>
                                            {(hostStats.ramUsedMb / 1024).toFixed(1)} / {(hostStats.ramTotalMb / 1024).toFixed(1)} GB RAM
                                          </span>
                                        </span>
                                      )}
                                    {typeof hostStats.diskUsedGb === 'number' &&
                                      typeof hostStats.diskTotalGb === 'number' &&
                                      hostStats.diskTotalGb > 0 && (
                                        <span
                                          className="inline-flex items-center gap-1"
                                          title={`Server disk space in use: ${hostStats.diskUsedGb.toFixed(1)} of ${hostStats.diskTotalGb.toFixed(0)} GB (${hostStats.diskPct ?? Math.round((hostStats.diskUsedGb / hostStats.diskTotalGb) * 100)}%).`}
                                        >
                                          <HardDrive className="w-3.5 h-3.5 shrink-0 text-emerald-600/70 dark:text-emerald-400/70" aria-hidden="true" />
                                          <span>
                                            {hostStats.diskUsedGb.toFixed(1)} / {hostStats.diskTotalGb.toFixed(0)} GB
                                          </span>
                                        </span>
                                      )}
                                    {Array.isArray(hostStats.databases) && hostStats.databases.length > 0 && (() => {
                                      const totalMb =
                                        hostStats.databases.reduce((sum, d) => sum + (Number(d.bytes) || 0), 0) /
                                        (1024 * 1024);
                                      const breakdown = hostStats.databases
                                        .map((d) => `${d.name}: ${((Number(d.bytes) || 0) / (1024 * 1024)).toFixed(1)} MB`)
                                        .join('\n');
                                      return (
                                        <span
                                          className="inline-flex items-center gap-1"
                                          title={`Databases on this server:\n${breakdown}`}
                                        >
                                          <Database className="w-3.5 h-3.5 shrink-0 text-teal-600/70 dark:text-teal-400/70" aria-hidden="true" />
                                          <span>
                                            {hostStats.databases.length} DBs · {totalMb.toFixed(0)} MB
                                          </span>
                                        </span>
                                      );
                                    })()}
                                    {Array.isArray(hostStats.replicationSlots) && hostStats.replicationSlots.length > 0 && (() => {
                                      const activeSlots = hostStats.replicationSlots.filter((s) => s.active).length;
                                      const slotList = hostStats.replicationSlots
                                        .map((s) => `${s.name}: ${s.active ? 'active' : 'waiting'}`)
                                        .join('\n');
                                      return (
                                        <span
                                          className="inline-flex items-center gap-1"
                                          title={`Replication sync slots:\n${slotList}`}
                                        >
                                          <ArrowUpDown className="w-3.5 h-3.5 shrink-0 text-violet-600/70 dark:text-violet-400/70" aria-hidden="true" />
                                          <span>
                                            {activeSlots}/{hostStats.replicationSlots.length} slots
                                          </span>
                                        </span>
                                      );
                                    })()}
                                  </>
                                ) : (
                                  <span
                                    className="text-[11px] opacity-70"
                                    title="RAM, disk, database sizes, and sync slot readings appear here once this server reports host metrics or exposes a direct PostgreSQL connection string."
                                  >
                                    Host stats pending
                                  </span>
                                ))}
                            </>
                          );
                        })()}
                        {entry.cooldownUntil && <span>cooldown until {formatTs(entry.cooldownUntil)}</span>}
                        {entry.serviceKind !== 'database' && entry.lastUsedAt && (
                          <span
                            className="inline-flex items-center shrink-0"
                            title={`Last used: ${formatTs(entry.lastUsedAt)}`}
                          >
                            <Clock className="w-3.5 h-3.5 shrink-0 text-amber-600/65 dark:text-amber-400/65" aria-hidden="true" />
                          </span>
                        )}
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
                        <div>
                          priority: {entry.priority}{' '}
                          {typeof entry.metadata?.basePriority === 'number'
                            ? `(base ${entry.metadata.basePriority})`
                            : ''}
                          {typeof entry.metadata?.priorityAdjustedReason === 'string'
                            ? ` · ${entry.metadata.priorityAdjustedReason}`
                            : ''}
                        </div>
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
                      {entry.serviceKind === 'database' && (
                        <div className="flex flex-wrap items-center gap-3 pt-1">
                          <label className="inline-flex items-center gap-1.5 text-[11px]">
                            <input
                              type="checkbox"
                              checked={entry.metadata?.priorityAutoTune !== false}
                              onChange={(e) =>
                                void handlePriorityUpdate(entry.entryId, {
                                  priorityAutoTune: e.target.checked,
                                })
                              }
                            />
                            <span>Auto-tune priority when forecast risks month-end exhaustion</span>
                          </label>
                        </div>
                      )}
                      {entry.provider === 'neon' && (() => {
                        const capMb = 512;
                        const nowMs = Date.now();
                        const dNow = new Date(nowMs);
                        const monthStartMs = Date.UTC(dNow.getUTCFullYear(), dNow.getUTCMonth(), 1);
                        const monthEndMs = Date.UTC(dNow.getUTCFullYear(), dNow.getUTCMonth() + 1, 1);
                        const rawPts = Array.isArray(entry.metadata?.storageHistory)
                          ? (entry.metadata.storageHistory as Array<{ ts?: unknown; bytes?: unknown }>)
                              .filter((pt) => typeof pt?.ts === 'string' && Number.isFinite(Number(pt?.bytes)))
                              .map((pt) => ({ ms: Date.parse(String(pt.ts)), mb: Number(pt.bytes) / (1024 * 1024) }))
                          : [];
                        const curBytes = Number(entry.metadata?.logicalSizeBytes) || Number(entry.metadata?.syntheticStorageBytes) || 0;
                        const pts = rawPts.length > 0 ? rawPts : curBytes > 0 ? [{ ms: nowMs, mb: curBytes / (1024 * 1024) }] : [];
                        if (pts.length === 0) return null;
                        const first = pts[0];
                        const last = pts[pts.length - 1];
                        const dtDays = (last.ms - first.ms) / 86_400_000;
                        const slopeMbPerDay = pts.length >= 2 && dtDays >= 0.05 ? Math.max(0, (last.mb - first.mb) / dtDays) : 0;
                        const daysToEnd = Math.max(0, (monthEndMs - last.ms) / 86_400_000);
                        const projEndMb = last.mb + slopeMbPerDay * daysToEnd;
                        const maxMb = Math.max(capMb * 1.1, projEndMb * 1.1, last.mb * 1.2);
                        const W = 420;
                        const H = 96;
                        const toX = (ms: number) => 28 + Math.max(0, Math.min(1, (ms - monthStartMs) / Math.max(1, monthEndMs - monthStartMs))) * (W - 44);
                        const toY = (mb: number) => H - 18 - Math.max(0, Math.min(1, mb / maxMb)) * (H - 30);
                        const capY = toY(capMb);
                        const actualPath = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${toX(p.ms).toFixed(1)},${toY(p.mb).toFixed(1)}`).join(' ');
                        return (
                          <div className="p-2.5 rounded-md border border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF] dark:bg-[#171A21] space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">
                                Storage Growth &amp; Month-End Projection (512 MB cap)
                              </span>
                              <div className="flex flex-wrap items-center gap-2">
                                <span>
                                  Now {last.mb.toFixed(1)} MB · Projected EOM {projEndMb.toFixed(1)} MB (
                                  {pts.length < 2 || dtDays < 0.05
                                    ? 'collecting readings'
                                    : slopeMbPerDay > 0
                                      ? `+${slopeMbPerDay.toFixed(2)} MB/day`
                                      : 'no growth measured'}
                                  )
                                </span>
                                {pts.length > 0 && (
                                  <button
                                    type="button"
                                    disabled={busyAction !== null}
                                    onClick={() => void handleClearStorageHistory(entry.entryId)}
                                    title="Clear saved size readings so the next stats refresh starts a fresh growth baseline (does not delete any database data or backups)"
                                    className="px-1.5 py-0.5 rounded border border-[#E5E0D5] dark:border-[#262B36] text-[10px] hover:bg-[#FAF8F4] dark:hover:bg-[#1E232D] disabled:opacity-50"
                                  >
                                    {busyAction === `clear-hist:${entry.entryId}`
                                      ? 'Clearing...'
                                      : 'Clear readings'}
                                  </button>
                                )}
                              </div>
                            </div>
                            <p className="text-[11px] font-sans text-[#57534E] dark:text-[#9CA3AF]">
                              Readings are tiny saved size numbers recorded automatically when stats refresh (not backups). At least two readings more than an hour apart are needed before projecting month-end growth.
                            </p>
                            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-24 overflow-visible" role="img" aria-label="Storage growth and month-end forecast">
                              <line x1={28} y1={capY} x2={W - 16} y2={capY} stroke="#DC2626" strokeDasharray="4 3" strokeWidth={1} />
                              <text x={30} y={Math.max(10, capY - 3)} fill="#DC2626" fontSize={9}>512 MB cap</text>
                              {pts.length >= 2 && <path d={actualPath} fill="none" stroke="#10B981" strokeWidth={2} />}
                              <circle cx={toX(last.ms)} cy={toY(last.mb)} r={3.5} fill="#10B981" />
                              <line
                                x1={toX(last.ms)}
                                y1={toY(last.mb)}
                                x2={toX(monthEndMs)}
                                y2={toY(Math.min(maxMb, projEndMb))}
                                stroke={projEndMb > capMb ? '#DC2626' : '#3B82F6'}
                                strokeDasharray="3 3"
                                strokeWidth={1.5}
                              />
                              <circle
                                cx={toX(monthEndMs)}
                                cy={toY(Math.min(maxMb, projEndMb))}
                                r={3}
                                fill={projEndMb > capMb ? '#DC2626' : '#3B82F6'}
                              />
                              <text x={28} y={H - 4} fill="currentColor" fontSize={9}>Day 1</text>
                              <text x={W - 56} y={H - 4} fill="currentColor" fontSize={9}>Month-end</text>
                            </svg>
                          </div>
                        );
                      })()}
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
