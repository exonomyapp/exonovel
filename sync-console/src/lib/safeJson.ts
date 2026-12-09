/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export async function readJsonSafe<T>(
  res: Response,
  label = 'Server response'
): Promise<T> {
  const raw = await res.text();
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const trimmed = raw.trim();
  if (!contentType.includes('application/json') && trimmed.startsWith('<')) {
    throw new Error(`${label} returned HTML instead of JSON (HTTP ${res.status}).`);
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error(
      trimmed
        ? `${label} returned an invalid response (HTTP ${res.status}).`
        : `${label} returned an empty response (HTTP ${res.status}).`
    );
  }
}

export async function tryReadJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    const raw = await res.text();
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('<')) {
      return null;
    }
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
