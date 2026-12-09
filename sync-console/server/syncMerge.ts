import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { diffPatch, mergeDigIn } from 'node-diff3';
import { tryGitThreeWayMergeText } from './gitEngine.ts';

export function getSyncRootDir(): string {
  const envRoot = process.env.SYNC_CONSOLE_ROOT_DIR?.trim();
  return envRoot ? path.resolve(envRoot) : process.cwd();
}

function getSyncPaths(rootDir?: string) {
  const root = rootDir ? path.resolve(rootDir) : getSyncRootDir();
  const baseDir = path.join(root, '.aistudio', 'sync-base');
  return {
    root,
    baseDir,
    blobsDir: path.join(baseDir, 'blobs'),
    indexFile: path.join(baseDir, 'index.json'),
    keepLocalFile: path.join(baseDir, 'keep-local.json'),
  };
}

export type SyncBaseSource = 'seed' | 'pull' | 'push' | 'merge';

export interface SyncBaseRecord {
  blobSha: string;
  headSha?: string | null;
  updatedAt: string;
  source: SyncBaseSource;
}

export interface SyncBaseSnapshot {
  relPath: string;
  blobSha: string;
  headSha: string | null;
  buffer: Buffer;
  source: SyncBaseSource;
  updatedAt: string;
}

export interface ThreeWayMergeTextResult {
  text: string;
  hasConflict: boolean;
}

function normalizeRelPath(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\/+/, '');
}

function getBlobStoragePath(relPath: string, rootDir?: string): string {
  const { blobsDir } = getSyncPaths(rootDir);
  const key = crypto
    .createHash('sha256')
    .update(normalizeRelPath(relPath), 'utf8')
    .digest('hex');
  const resolved = path.resolve(blobsDir, `${key}.bin`);
  if (!resolved.startsWith(blobsDir + path.sep)) {
    throw new Error('Invalid baseline snapshot storage path.');
  }
  return resolved;
}

function ensureStorageDirs(rootDir?: string): void {
  const { blobsDir } = getSyncPaths(rootDir);
  fs.mkdirSync(blobsDir, { recursive: true, mode: 0o700 });
}

export function loadSyncBaseIndex(rootDir?: string): Record<string, SyncBaseRecord> {
  const { indexFile } = getSyncPaths(rootDir);
  try {
    if (!fs.existsSync(indexFile)) {
      return {};
    }
    const raw = fs.readFileSync(indexFile, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<string, SyncBaseRecord>;
  } catch {
    return {};
  }
}

function writeSyncBaseIndex(
  index: Record<string, SyncBaseRecord>,
  rootDir?: string
): void {
  const { indexFile } = getSyncPaths(rootDir);
  ensureStorageDirs(rootDir);
  fs.writeFileSync(indexFile, `${JSON.stringify(index, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export function getSyncBaseSnapshot(
  relPath: string,
  rootDir?: string
): SyncBaseSnapshot | null {
  const normalized = normalizeRelPath(relPath);
  const index = loadSyncBaseIndex(rootDir);
  const entry = index[normalized];
  if (!entry || typeof entry.blobSha !== 'string' || !entry.blobSha) {
    return null;
  }

  try {
    const blobPath = getBlobStoragePath(normalized, rootDir);
    if (!fs.existsSync(blobPath)) {
      return null;
    }
    const buffer = fs.readFileSync(blobPath);
    return {
      relPath: normalized,
      blobSha: entry.blobSha,
      headSha: typeof entry.headSha === 'string' ? entry.headSha : null,
      buffer,
      source: entry.source || 'seed',
      updatedAt: entry.updatedAt || '',
    };
  } catch {
    return null;
  }
}

export function saveSyncBaseSnapshot(
  relPath: string,
  blobSha: string,
  buffer: Buffer,
  source: SyncBaseSource,
  headSha?: string | null,
  rootDir?: string
): void {
  const normalized = normalizeRelPath(relPath);
  if (!normalized || !/^[a-f0-9]{40}$/i.test(blobSha)) {
    return;
  }
  ensureStorageDirs(rootDir);
  const blobPath = getBlobStoragePath(normalized, rootDir);
  const index = loadSyncBaseIndex(rootDir);
  const existing = index[normalized];
  const nextHeadSha =
    headSha !== undefined ? headSha : existing?.headSha ?? null;

  if (
    existing &&
    existing.blobSha === blobSha &&
    (existing.headSha ?? null) === nextHeadSha &&
    fs.existsSync(blobPath)
  ) {
    return;
  }

  fs.writeFileSync(blobPath, buffer, { mode: 0o600 });
  index[normalized] = {
    blobSha,
    headSha: nextHeadSha,
    source,
    updatedAt: new Date().toISOString(),
  };
  writeSyncBaseIndex(index, rootDir);
}

export function removeSyncBaseSnapshot(relPath: string, rootDir?: string): void {
  const normalized = normalizeRelPath(relPath);
  if (!normalized) return;
  const index = loadSyncBaseIndex(rootDir);
  if (normalized in index) {
    delete index[normalized];
    writeSyncBaseIndex(index, rootDir);
  }
  try {
    const blobPath = getBlobStoragePath(normalized, rootDir);
    if (fs.existsSync(blobPath)) {
      fs.unlinkSync(blobPath);
    }
  } catch {
    // Ignore cleanup errors
  }
}

export interface KeepLocalAckRecord {
  blobSha: string;
  acknowledgedAt: string;
}

function loadKeepLocalIndex(rootDir?: string): Record<string, KeepLocalAckRecord> {
  const { keepLocalFile } = getSyncPaths(rootDir);
  try {
    if (!fs.existsSync(keepLocalFile)) return {};
    const parsed = JSON.parse(fs.readFileSync(keepLocalFile, 'utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, KeepLocalAckRecord>;
  } catch {
    return {};
  }
}

export function getKeepLocalAck(
  relPath: string,
  rootDir?: string
): KeepLocalAckRecord | null {
  const normalized = normalizeRelPath(relPath);
  const index = loadKeepLocalIndex(rootDir);
  return index[normalized] || null;
}

export function markKeepLocalAck(
  relPath: string,
  blobSha: string,
  rootDir?: string
): void {
  const normalized = normalizeRelPath(relPath);
  if (!normalized || !/^[a-f0-9]{40}$/i.test(blobSha)) return;
  ensureStorageDirs(rootDir);
  const { keepLocalFile } = getSyncPaths(rootDir);
  const index = loadKeepLocalIndex(rootDir);
  index[normalized] = {
    blobSha,
    acknowledgedAt: new Date().toISOString(),
  };
  fs.writeFileSync(keepLocalFile, `${JSON.stringify(index, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export function clearKeepLocalAck(relPath: string, rootDir?: string): void {
  const normalized = normalizeRelPath(relPath);
  if (!normalized) return;
  const { keepLocalFile } = getSyncPaths(rootDir);
  const index = loadKeepLocalIndex(rootDir);
  if (normalized in index) {
    delete index[normalized];
    if (Object.keys(index).length === 0) {
      fs.rmSync(keepLocalFile, { force: true });
    } else {
      fs.writeFileSync(keepLocalFile, `${JSON.stringify(index, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
    }
  }
}

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

export function runThreeWayMergeText(
  localText: string,
  baseText: string,
  remoteText: string
): ThreeWayMergeTextResult {
  const preferCrlf = localText.includes('\r\n') && !/[^\r]\n/.test(localText);
  const localNorm = normalizeLineEndings(localText);
  const baseNorm = normalizeLineEndings(baseText);
  const remoteNorm = normalizeLineEndings(remoteText);

  const gitResult = tryGitThreeWayMergeText(localNorm, baseNorm, remoteNorm);
  if (gitResult) {
    let text = gitResult.text;
    if (preferCrlf) {
      text = text.replace(/\n/g, '\r\n');
    }
    return {
      text,
      hasConflict: gitResult.hasConflict,
    };
  }

  const merged = mergeDigIn(
    localNorm.split('\n'),
    baseNorm.split('\n'),
    remoteNorm.split('\n'),
    {
      excludeFalseConflicts: true,
      label: {
        a: 'Local Container',
        o: 'Last Synced Base',
        b: 'GitHub main',
      },
    }
  );

  let joined = merged.result.join('\n');
  if (preferCrlf) {
    joined = joined.replace(/\n/g, '\r\n');
  }

  return {
    text: joined,
    hasConflict: Boolean(merged.conflict),
  };
}

export function isRemoteAncestorIncluded(
  localText: string,
  baseText: string,
  remoteText: string
): boolean {
  const localNorm = normalizeLineEndings(localText);
  const baseNorm = normalizeLineEndings(baseText);
  const remoteNorm = normalizeLineEndings(remoteText);

  if (remoteNorm === localNorm || remoteNorm === baseNorm) {
    return true;
  }

  const merged = runThreeWayMergeText(localNorm, baseNorm, remoteNorm);
  if (!merged.hasConflict && merged.text === localNorm) {
    return true;
  }

  const baseLines = baseNorm.split('\n');
  const remoteLines = remoteNorm.split('\n');
  const localLines = localNorm.split('\n');
  const remoteFromBase = diffPatch(baseLines, remoteLines);
  const localFromRemote = diffPatch(remoteLines, localLines);

  for (const h of remoteFromBase) {
    const rStart = h.buffer2.offset;
    const rEnd = h.buffer2.offset + h.buffer2.length;
    const deletedSet = new Set(h.buffer1.chunk);

    for (const l of localFromRemote) {
      const lStart = l.buffer1.offset;
      const lEnd = l.buffer1.offset + l.buffer1.length;

      if (h.buffer2.length > 0 && l.buffer1.length > 0) {
        if (lStart < rEnd && lEnd > rStart) {
          return false;
        }
      }
      if (h.buffer2.length > 0 && l.buffer1.length === 0) {
        if (lStart > rStart && lStart < rEnd) {
          return false;
        }
      }
      if (h.buffer2.length === 0 && h.buffer1.length > 0) {
        if (lStart <= rStart && rStart <= lEnd) {
          if (l.buffer2.chunk.some((line) => deletedSet.has(line))) {
            return false;
          }
        }
      }
    }
  }

  return true;
}
