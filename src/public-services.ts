// Browser-only public-service requests, shared by the planner and its regression tests.
export type Point = { lat: number; lon: number };
export type AddressMatch = { point: Point; displayName: string; address: Record<string, string> };
export type GeoCache = Record<string, { found: true; point: Point } | { found: false }>;
const CACHE_KEY = 'routepilot-geocode-cache-v1';
export const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
let lastNominatimStart = 0;

export async function timedFetch(url: string, timeout = 14000): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = window.setTimeout(() => { timedOut = true; controller.abort(); }, timeout);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    const body = await response.text();
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  }
  catch (error) {
    if (timedOut) throw new Error(`Request timed out after ${Math.round(timeout / 1000)} seconds.`);
    throw error;
  }
  finally { window.clearTimeout(timer); }
}

class ServiceResponseError extends Error {
  constructor(readonly status: number) {
    super(`Service returned HTTP ${status}.`);
    this.name = 'ServiceResponseError';
  }
  get retryable() { return this.status === 429 || this.status >= 500; }
}

async function nominatimRequest(query: string, withDetails = false) {
  const run = async () => {
    let storedLastStart = 0;
    try { storedLastStart = Number(localStorage.getItem('routepilot-nominatim-last-request')) || 0; } catch { /* Rate pacing still works in this tab without storage. */ }
    const delay = 1000 - (Date.now() - Math.max(lastNominatimStart, storedLastStart));
    if (delay > 0) await wait(delay);
    lastNominatimStart = Date.now();
    try { localStorage.setItem('routepilot-nominatim-last-request', String(lastNominatimStart)); } catch { /* Rate pacing still works in this tab without storage. */ }
    return timedFetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=${withDetails ? 3 : 1}&countrycodes=us${withDetails ? '&addressdetails=1' : ''}&q=${encodeURIComponent(query)}`, 15000);
  };
  if (navigator.locks) return navigator.locks.request('routepilot-nominatim-rate-limit', run);
  return run();
}

async function nominatimSearch(query: string, withDetails: boolean): Promise<AddressMatch[]> {
  let lastError: Error = new Error('The geocoding service could not be reached.');
  let retryAfterMs = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await nominatimRequest(query, withDetails);
      if (response.status === 429) {
        const retryAfter = response.headers.get('Retry-After');
        const seconds = Number(retryAfter);
        retryAfterMs = Number.isFinite(seconds) && seconds > 0
          ? seconds * 1000
          : retryAfter ? Math.max(0, Date.parse(retryAfter) - Date.now()) : 0;
      }
      if (!response.ok) throw new ServiceResponseError(response.status);
      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error('Geocoding service returned an unreadable response.');
      return data.map((entry) => {
        const lat = Number(entry?.lat); const lon = Number(entry?.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('Geocoding service returned invalid coordinates.');
        const address: Record<string, string> = {};
        if (entry.address && typeof entry.address === 'object') {
          for (const [key, value] of Object.entries(entry.address)) if (typeof value === 'string') address[key] = value;
        }
        return { point: { lat, lon }, displayName: typeof entry.display_name === 'string' ? entry.display_name : query, address };
      });
    } catch (error) {
      lastError = error instanceof Error ? error : new Error('Network error while looking up an address.');
      if (error instanceof ServiceResponseError && !error.retryable) throw lastError;
      if (attempt === 2) break;
      await wait(Math.max(700 * (2 ** attempt), retryAfterMs));
    }
  }
  throw lastError;
}

export async function nominatim(query: string): Promise<Point | null> {
  return (await nominatimSearch(query, false))[0]?.point ?? null;
}

export async function nominatimAddressMatches(query: string): Promise<AddressMatch[]> {
  return nominatimSearch(query, true);
}

export async function osrm<T>(url: string): Promise<T> {
  let lastError: Error = new Error('Road routing is unavailable.');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await timedFetch(url, 18000);
      if (!response.ok) throw new ServiceResponseError(response.status);
      return await response.json() as T;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error('Road service network error.');
      if (error instanceof ServiceResponseError && !error.retryable) throw lastError;
      if (attempt < 2) await wait(500 * (2 ** attempt));
    }
  }
  throw lastError;
}

export function geoCache(): GeoCache {
  try {
    const stored = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') as GeoCache;
    return Object.fromEntries(Object.entries(stored).filter(([, entry]) => entry?.found && Number.isFinite(entry.point.lat) && Number.isFinite(entry.point.lon)));
  } catch { return {}; }
}
export function storeGeoCache(cache: GeoCache) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(Object.entries(cache).filter(([, entry]) => entry.found)))); }
  catch { /* Routing must still work when browser storage is unavailable. */ }
}
