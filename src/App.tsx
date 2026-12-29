import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { googleMapsRouteLinks } from './google-maps';
import { geoCache, nominatim, osrm, storeGeoCache, wait, type Point } from './public-services';
import { alternativeAddressQuery, findAddressSuggestions, type AddressReview, type AddressSuggestion, type ReviewChoices } from './address-suggestions';
import { AddressReviewPanel } from './components/address-review';
import { SeoContent } from './components/seo-content';
import { MyRoutes, type Account, type SavedRouteSummary } from './components/my-routes';

type Stop = { address: string; point: Point };
type Geocoded = { stops: (Stop | null)[]; missing: string[]; reviews: AddressReview[] };
type PreparedRoute = { entries: string[]; geocoded: Geocoded; mode: Mode };
type Mode = 'round' | 'open' | 'fixed';
type Leg = { km: number; minutes: number };
type Plan = { stops: Stop[]; nodeIds: number[]; legs: Leg[]; distances: number[][]; durations: number[][]; totalKm: number; totalMinutes: number; approximate: boolean; missing: string[]; effectiveMode: Mode };
const EXAMPLE_ADDRESSES = `300 Alamo Plaza, San Antonio, TX 78205
303 Pearl Pkwy, San Antonio, TX 78215
310 W Mitchell St, San Antonio, TX 78204
1 UTSA Circle, San Antonio, TX 78249`;
const NED_ADS_WIDGET_SRC = 'https://ads.nedwebservices.com/widget.js';
const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
function haversine(a: Point, b: Point) {
  const rad = Math.PI / 180; const dLat = (b.lat - a.lat) * rad; const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
function readAddresses(text: string) { return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean); }
function isTravelMatrix(value: unknown, size: number): value is number[][] {
  if (!Array.isArray(value) || value.length !== size) return false;
  for (const row of value) {
    if (!Array.isArray(row) || row.length !== size) return false;
    for (const cell of row) {
      if (typeof cell !== 'number' || !Number.isFinite(cell) || cell < 0) return false;
    }
  }
  return true;
}
function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = []; let value = ''; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted && char === '"' && text[i + 1] === '"') { value += '"'; i += 1; }
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === ',') { row.push(value.trim()); value = ''; }
    else if (!quoted && (char === '\n' || char === '\r')) {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(value.trim()); rows.push(row); row = []; value = '';
    } else value += char;
  }
  if (value || row.length) { row.push(value.trim()); rows.push(row); }
  return rows.filter((items) => items.some((item) => item.trim()));
}
function parseFile(text: string, fileName: string) {
  if (!/\.csv$/i.test(fileName)) return readAddresses(text);
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const header = rows[0].map((cell) => cell.toLocaleLowerCase().replace(/[^a-z0-9]/g, ''));
  const findColumn = (names: string[]) => header.findIndex((cell) => names.includes(cell));
  const addressColumn = findColumn(['address', 'address1', 'street', 'streetaddress', 'addressline1', 'location', 'stop']);
  const cityColumn = findColumn(['city', 'town']);
  const stateColumn = findColumn(['state', 'st', 'province']);
  const zipColumn = findColumn(['zip', 'zipcode', 'postalcode', 'postcode']);
  const hasHeader = addressColumn >= 0 || cityColumn >= 0 || stateColumn >= 0 || zipColumn >= 0 ||
    header.some((cell) => ['name', 'company', 'business'].includes(cell));
  const column = addressColumn >= 0 ? addressColumn : 0;
  return rows.slice(hasHeader ? 1 : 0).map((row) => {
    if (addressColumn < 0) return hasHeader ? row[column]?.trim() || '' : row.join(', ').trim();
    return [row[column], cityColumn >= 0 ? row[cityColumn] : '', stateColumn >= 0 ? row[stateColumn] : '', zipColumn >= 0 ? row[zipColumn] : '']
      .map((part) => (part || '').trim()).filter(Boolean).join(', ');
  }).filter(Boolean);
}

function routeLength(order: number[], matrix: number[][], mode: Mode, n: number) {
  const chain = [0, ...order, ...(mode === 'round' ? [0] : [])];
  return chain.slice(0, -1).reduce((sum, from, i) => sum + (matrix[from]?.[chain[i + 1]] ?? Infinity), 0);
}
function exactOrder(matrix: number[][], n: number, mode: Mode, fixed: boolean): number[] {
  const m = n - 1;
  if (m === 0) return [];
  const terminal = fixed ? m : -1;
  const visitable = fixed ? m - 1 : m;
  if (visitable > 12) return heuristicOrder(matrix, n, mode, fixed);
  const size = 1 << visitable; const dp = Array.from({ length: size }, () => Array(visitable).fill(Infinity));
  const prev = Array.from({ length: size }, () => Array(visitable).fill(-1));
  for (let j = 0; j < visitable; j++) dp[1 << j][j] = matrix[0][j + 1];
  for (let mask = 1; mask < size; mask++) for (let j = 0; j < visitable; j++) {
    if (!(mask & (1 << j))) continue;
    const before = mask ^ (1 << j);
    if (!before) continue;
    for (let k = 0; k < visitable; k++) if ((before & (1 << k)) && dp[before][k] + matrix[k + 1][j + 1] < dp[mask][j]) {
      dp[mask][j] = dp[before][k] + matrix[k + 1][j + 1]; prev[mask][j] = k;
    }
  }
  const full = size - 1; let best = Infinity; let last = -1;
  for (let j = 0; j < visitable; j++) {
    const tail = fixed ? matrix[j + 1][terminal] : mode === 'round' ? matrix[j + 1][0] : 0;
    const score = dp[full][j] + tail;
    if (score < best) { best = score; last = j; }
  }
  const order: number[] = []; let mask = full;
  while (last >= 0) { order.unshift(last + 1); const p = prev[mask][last]; mask ^= 1 << last; last = p; }
  if (fixed) order.push(terminal);
  return order;
}
function heuristicOrder(matrix: number[][], n: number, mode: Mode, fixed: boolean) {
  const end = fixed ? n - 1 : -1;
  const remaining = new Set(Array.from({ length: n - 1 }, (_, i) => i + 1).filter((i) => i !== end));
  const order: number[] = []; let here = 0;
  while (remaining.size) {
    const next = [...remaining].sort((a, b) => matrix[here][a] - matrix[here][b] || a - b)[0];
    order.push(next); remaining.delete(next); here = next;
  }
  if (end >= 0) order.push(end);
  const movable = fixed ? order.length - 1 : order.length;
  for (let pass = 0; pass < Math.min(35, order.length); pass++) {
    let changed = false;
    for (let i = 0; i < movable - 1; i++) for (let j = i + 1; j < movable; j++) {
      const trial = [...order]; trial.splice(i, j - i + 1, ...trial.slice(i, j + 1).reverse());
      if (routeLength(trial, matrix, mode, n) + 1e-8 < routeLength(order, matrix, mode, n)) { order.splice(0, order.length, ...trial); changed = true; }
    }
    if (!changed) break;
  }
  return order;
}

export default function App() {
  const [text, setText] = useState(EXAMPLE_ADDRESSES);
  const [mode, setMode] = useState<Mode>('round');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, address: '' });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  const [mapCollapsed, setMapCollapsed] = useState(false);
  const [mapGeometryApproximate, setMapGeometryApproximate] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<Event & { prompt?: () => Promise<void>; userChoice?: Promise<{ outcome: string }> } | null>(null);
  const [shareMessage, setShareMessage] = useState('');
  const [phase, setPhase] = useState('Finding addresses…');
  const [lookupDetail, setLookupDetail] = useState('');
  const [pendingReview, setPendingReview] = useState<PreparedRoute | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [savedRoutes, setSavedRoutes] = useState<SavedRouteSummary[] | null>(null);
  const [routesError, setRoutesError] = useState('');
  const saveNext = useRef<{ text: string; mode: Mode } | null>(null);
  const mapNode = useRef<HTMLDivElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const scrollToResults = useRef(false);
  const mapRef = useRef<any>(null);
  const routeLayer = useRef<any>(null);
  const addresses = useMemo(() => readAddresses(text), [text]);
  useEffect(() => {
    if (!plan || !scrollToResults.current) return;
    scrollToResults.current = false;
    const heading = resultHeading.current;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start',
    });
  }, [plan]);

  useEffect(() => {
    const onOnline = () => setOnline(navigator.onLine);
    window.addEventListener('online', onOnline); window.addEventListener('offline', onOnline);
    const promptHandler = (event: Event) => { event.preventDefault(); setInstallPrompt(event as Event & { prompt?: () => Promise<void>; userChoice?: Promise<{ outcome: string }> }); };
    window.addEventListener('beforeinstallprompt', promptHandler);
    if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register(`${import.meta.env.BASE_URL}service-worker.js`).catch((cause) => console.warn('RoutePilot offline shell registration failed', cause));
    return () => { window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOnline); window.removeEventListener('beforeinstallprompt', promptHandler); };
  }, []);
  const loadSavedRoutes = useCallback(async () => {
    setRoutesError('');
    try {
      const response = await fetch('/api/routes', { credentials: 'same-origin' });
      if (response.status === 401) { setAccount((current) => current ? { ...current, email: null } : current); return; }
      if (!response.ok) throw new Error();
      const data = await response.json() as { routes: SavedRouteSummary[] };
      setSavedRoutes(data.routes);
    } catch { setRoutesError('Your saved routes could not be loaded. Check your connection and refresh the page.'); }
  }, []);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const flag = params.get('account');
    if (flag) {
      if (flag === 'signedin') setMessage('You are signed in. Every route you optimize will be saved to My routes.');
      else if (flag === 'link_expired') setError('That sign-in link has expired. Enter your email under My routes to get a new one.');
      else setError('Sign-in did not work. Enter your email under My routes to get a new link.');
      params.delete('account');
      const rest = params.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
    }
    fetch('/api/me', { credentials: 'same-origin' })
      .then((response) => response.ok ? response.json() as Promise<Account> : null)
      .then((data) => { if (data && data.auth) setAccount(data); })
      .catch(() => { /* Accounts are optional; the planner works without them. */ });
  }, []);
  useEffect(() => { if (account?.email) void loadSavedRoutes(); else setSavedRoutes(null); }, [account?.email, loadSavedRoutes]);
  useEffect(() => {
    const pending = saveNext.current;
    if (!plan || !pending) return;
    saveNext.current = null;
    if (!account?.email) return;
    fetch('/api/routes', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ v: 1, text: pending.text, mode: pending.mode, plan }) })
      .then(async (response) => {
        if (response.status === 401) { setAccount((current) => current ? { ...current, email: null } : current); return; }
        if (!response.ok) { const data = await response.json().catch(() => ({})) as { error?: string }; throw new Error(data.error || 'This route could not be saved to My routes.'); }
        const saved = await response.json() as SavedRouteSummary;
        setSavedRoutes((current) => [saved, ...(current || [])]);
      })
      .catch((cause) => setRoutesError(cause instanceof Error ? cause.message : 'This route could not be saved to My routes.'));
  }, [plan, account?.email]);
  function goToMyRoutes() {
    const section = document.getElementById('my-routes');
    if (!section) return;
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const input = document.getElementById('signin-email') as HTMLInputElement | null;
    if (input) window.setTimeout(() => input.focus({ preventScroll: true }), 450);
  }
  async function requestSignIn(email: string): Promise<string | null> {
    try {
      const response = await fetch('/api/auth/email', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
      if (response.ok) return null;
      const data = await response.json().catch(() => ({})) as { error?: string };
      return data.error || 'The sign-in email could not be sent. Please try again.';
    } catch { return 'The sign-in email could not be sent. Check your connection and try again.'; }
  }
  async function signOut() {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => undefined);
    setAccount((current) => current ? { ...current, email: null } : current);
    setMessage('You are signed out.');
  }
  async function openSavedRoute(id: string) {
    setError(''); setMessage(''); setRoutesError('');
    try {
      const response = await fetch(`/api/routes/${encodeURIComponent(id)}`, { credentials: 'same-origin' });
      if (!response.ok) { const data = await response.json().catch(() => ({})) as { error?: string }; throw new Error(data.error || 'That route could not be opened.'); }
      const saved = await response.json() as { text: string; mode: Mode; plan: Plan };
      setPendingReview(null); setText(saved.text); setMode(saved.mode);
      scrollToResults.current = true; setPlan(saved.plan);
      setMessage('Saved route opened.');
    } catch (cause) {
      setRoutesError(cause instanceof Error ? cause.message : 'That route could not be opened.');
      void loadSavedRoutes();
    }
  }
  async function renameSavedRoute(id: string, name: string): Promise<boolean> {
    setRoutesError('');
    try {
      const response = await fetch(`/api/routes/${encodeURIComponent(id)}`, { method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
      if (!response.ok) { const data = await response.json().catch(() => ({})) as { error?: string }; throw new Error(data.error || 'That route could not be renamed.'); }
      const data = await response.json() as { name: string };
      setSavedRoutes((current) => (current || []).map((route) => route.id === id ? { ...route, name: data.name || undefined } : route));
      return true;
    } catch (cause) { setRoutesError(cause instanceof Error ? cause.message : 'That route could not be renamed.'); return false; }
  }
  async function deleteSavedRoute(id: string) {
    setRoutesError('');
    try {
      const response = await fetch(`/api/routes/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' });
      if (!response.ok) throw new Error();
      setSavedRoutes((current) => (current || []).filter((route) => route.id !== id));
    } catch { setRoutesError('That route could not be deleted. Please try again.'); }
  }

  useEffect(() => {
    if (document.querySelector(`script[src="${NED_ADS_WIDGET_SRC}"]`)) return;
    const script = document.createElement('script');
    script.async = true;
    script.src = NED_ADS_WIDGET_SRC;
    document.body.appendChild(script);
  }, []);

  useEffect(() => {
    if (!mapNode.current || !(window as any).L || mapRef.current) return;
    const L = (window as any).L;
    const map = L.map(mapNode.current, { zoomControl: true, scrollWheelZoom: true }).setView([29.4241, -98.4936], 11);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
    mapRef.current = map; routeLayer.current = L.layerGroup().addTo(map);
    return () => { map.remove(); mapRef.current = null; };
  }, []);

  useEffect(() => {
    const L = (window as any).L; const map = mapRef.current; const layer = routeLayer.current;
    if (!L || !map || !layer) return;
    if (!plan) { layer.clearLayers(); setMapGeometryApproximate(false); return; }
    layer.clearLayers();
    const points = plan.stops.map((stop) => [stop.point.lat, stop.point.lon]);
    const coords = points.map(([lat, lon]) => `${lon},${lat}`).join(';');
    let active = true;
    plan.stops.forEach((stop, index) => {
      if (plan.effectiveMode === 'round' && index === plan.stops.length - 1) return;
      const icon = L.divIcon({ className: '', html: `<div class="route-marker ${index === 0 ? 'origin' : ''}">${index === 0 ? 'S' : index}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] });
      const popup = document.createElement('span');
      popup.textContent = `${index === 0 ? 'Origin' : `Stop ${index}`}: ${stop.address}`;
      L.marker([stop.point.lat, stop.point.lon], { icon }).bindPopup(popup).addTo(layer);
    });
    map.fitBounds(L.latLngBounds(points).pad(.15), { maxZoom: 14 });
    window.setTimeout(() => map.invalidateSize(), 50);
    const draw = async () => {
      let line = points;
      let geometryAvailable = false;
      if (plan.stops.length > 1) {
        try {
          const result = await osrm<{ routes?: { geometry?: { coordinates?: number[][] } }[] }>(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false`);
          if (result.routes?.[0]?.geometry?.coordinates) {
            line = result.routes[0].geometry.coordinates.map(([lon, lat]) => [lat, lon]);
            geometryAvailable = true;
          }
        } catch { /* Map remains useful with labeled straight connector segments when geometry service is unavailable. */ }
      }
      if (!active) return;
      setMapGeometryApproximate(!geometryAvailable && plan.stops.length > 1);
      if (line.length > 1) L.polyline(line, { color: '#0866ff', weight: 5, opacity: .85, dashArray: geometryAvailable ? undefined : '7 7' }).addTo(layer);
    };
    void draw();
    return () => { active = false; };
  }, [plan]);
  useEffect(() => { mapRef.current?.invalidateSize(); }, [mapCollapsed]);

  const geocodeAddresses = useCallback(async (list: string[], routeMode: Mode): Promise<Geocoded> => {
    const cache = geoCache();
    const unique = new Map<string, string>();
    list.forEach((address) => { const key = normalize(address); if (!unique.has(key)) unique.set(key, address); });
    for (const [key, address] of unique) {
      if (cache[key]) continue;
      try {
        const legacy = JSON.parse(localStorage.getItem(`ss:${address.toLowerCase()}`) || 'null');
        if (legacy && Number.isFinite(legacy.lat) && Number.isFinite(legacy.lon)) cache[key] = { found: true, point: { lat: legacy.lat, lon: legacy.lon } };
      } catch { /* Invalid or unavailable legacy cache entries are ignored. */ }
    }
    const uncached = [...unique.entries()].filter(([key]) => !(key in cache));
    setProgress({ done: 0, total: uncached.length, address: '' });
    const resolved = new Map<string, Point>();
    const notFound = new Set<string>();
    const reviews: AddressReview[] = [];
    for (const [key, original] of unique) {
      if (cache[key]) {
        if (cache[key].found) resolved.set(key, cache[key].point);
        else notFound.add(key);
        continue;
      }
      setProgress((current) => ({ ...current, address: original }));
      setLookupDetail('');
      try {
        const point = await nominatim(original);
        if (point) { cache[key] = { found: true, point }; resolved.set(key, point); }
        else {
          cache[key] = { found: false }; notFound.add(key);
          const search = alternativeAddressQuery(original);
          if (search) {
            setLookupDetail(`Checking a simplified street name for “${original}”…`);
            const suggestions = await findAddressSuggestions(search);
            if (suggestions.length) reviews.push({
              original, suggestions, isOrigin: normalize(list[0]) === key,
              isFixedEnd: routeMode === 'fixed' && normalize(list[list.length - 1]) === key,
            });
          }
        }
        setLookupDetail('');
        storeGeoCache(cache);
        setProgress((current) => ({ ...current, done: current.done + 1 }));
      } catch (cause) {
        storeGeoCache(cache);
        throw new Error(`Could not look up “${original}”. ${cause instanceof Error ? cause.message : 'Network error.'} No result was cached. Check your connection and retry.`);
      }
    }
    return {
      stops: list.map((address) => {
        const point = resolved.get(normalize(address));
        return point ? { address, point } : null;
      }),
      missing: [...unique.entries()].filter(([key]) => notFound.has(key)).map(([, address]) => address),
      reviews,
    };
  }, []);

  async function buildPlan(prepared?: PreparedRoute) {
    setError(''); setMessage('');
    const entries = prepared?.entries ?? addresses;
    const routeMode = prepared?.mode ?? mode;
    if (entries.length < 2) { setError('Enter an origin on the first line and at least one destination.'); return; }
    if (entries.length > 51) { setError('RoutePilot supports one origin plus up to 50 destinations.'); return; }
    setBusy(true); setPlan(null); setPendingReview(null); setLookupDetail(''); setPhase('Finding addresses…'); setProgress({ done: 0, total: 0, address: '' });
    try {
      const geocoded = prepared?.geocoded ?? await geocodeAddresses(entries, routeMode);
      if (!geocoded.stops[0] && !geocoded.reviews.some((review) => review.isOrigin)) {
        setError(`Your starting address was not found: “${entries[0]}”. Check the spelling or add city and state.`);
        return;
      }
      if (geocoded.reviews.length) {
        setPendingReview({ entries, geocoded, mode: routeMode });
        setMessage('Possible address matches found. Confirm your choices below before the route is built.');
        return;
      }
      const endpointMissing = routeMode === 'fixed' && !geocoded.stops[geocoded.stops.length - 1];
      const effectiveMode: Mode = endpointMissing ? 'open' : routeMode;
      const found = geocoded.stops.filter((stop): stop is Stop => stop !== null);
      const n = found.length;
      if (n < 2) { setError('Not enough valid addresses were found to build a route. Add at least one destination that can be located.'); return; }
      setPhase('Measuring road distances and drive times…');
      let distances: number[][]; let durations: number[][]; let approximate = false;
      try {
        const coordinates = found.map(({ point }) => `${point.lon},${point.lat}`).join(';');
        const table = await osrm<{ code?: string; durations?: unknown; distances?: unknown }>(`https://router.project-osrm.org/table/v1/driving/${coordinates}?annotations=duration,distance`);
        if (table.code !== 'Ok' || !isTravelMatrix(table.durations, n) || !isTravelMatrix(table.distances, n)) {
          throw new Error('Road matrix response was incomplete or invalid.');
        }
        durations = table.durations.map((row) => row.map((v) => v / 60));
        distances = table.distances.map((row) => row.map((v) => v / 1000));
      } catch {
        approximate = true;
        distances = found.map((from) => found.map((to) => haversine(from.point, to.point) * 1.3));
        durations = distances.map((row) => row.map((km) => km * 1000 / 13.4 / 60));
      }
      setPhase('Optimizing the stop order…');
      await wait(0);
      const order = exactOrder(durations, n, effectiveMode, effectiveMode === 'fixed');
      const route = [0, ...order];
      const legIndexes = route.slice(0, -1).map((from, index) => [from, route[index + 1]]);
      if (effectiveMode === 'round') legIndexes.push([route[route.length - 1], 0]);
      const legs = legIndexes.map(([from, to]) => ({ km: distances[from][to], minutes: durations[from][to] }));
      const totalKm = legs.reduce((sum, leg) => sum + leg.km, 0);
      const totalMinutes = legs.reduce((sum, leg) => sum + leg.minutes, 0);
      const stops = route.map((index) => found[index]);
      if (effectiveMode === 'round') stops.push(found[0]);
      scrollToResults.current = true;
      saveNext.current = { text: entries.join('\n'), mode: routeMode };
      setPlan({ stops, nodeIds: [...route, ...(effectiveMode === 'round' ? [0] : [])], legs, distances, durations, totalKm, totalMinutes, approximate, missing: geocoded.missing, effectiveMode });
      const notices = [
        geocoded.missing.length ? `${geocoded.missing.length} address${geocoded.missing.length === 1 ? ' was' : 'es were'} not found and skipped.` : '',
        endpointMissing ? 'The fixed final address was not found, so the route ends wherever is fastest.' : '',
      ].filter(Boolean);
      setMessage(`Route ready: ${n - 1} destination${n === 2 ? '' : 's'} ordered.${notices.length ? ` ${notices.join(' ')}` : ''}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Route could not be built. Please try again.');
    } finally { setBusy(false); }
  }

  function applyAddressChoices(choices: ReviewChoices) {
    if (!pendingReview) return;
    const replacements = new Map<string, AddressSuggestion | null>();
    for (const review of pendingReview.geocoded.reviews) {
      const choice = choices[review.original];
      if (!Number.isInteger(choice) || (choice === -1 && review.isOrigin) || choice < -1 || choice >= review.suggestions.length) return;
      replacements.set(normalize(review.original), choice === -1 ? null : review.suggestions[choice]);
    }
    const cache = geoCache();
    for (const suggestion of replacements.values()) {
      if (suggestion) cache[normalize(suggestion.address)] = { found: true, point: suggestion.point };
    }
    storeGeoCache(cache);
    const entries = pendingReview.entries.map((address) => replacements.get(normalize(address))?.address ?? address);
    const stops = pendingReview.geocoded.stops.map((stop, index) => {
      const key = normalize(pendingReview.entries[index]);
      if (!replacements.has(key)) return stop;
      const suggestion = replacements.get(key);
      return suggestion ? { address: suggestion.address, point: suggestion.point } : null;
    });
    const missing = pendingReview.geocoded.missing.filter((address) => !replacements.get(normalize(address)));
    setText(entries.join('\n'));
    void buildPlan({ entries, mode: pendingReview.mode, geocoded: { stops, missing, reviews: [] } });
  }

  function downloadCsv() {
    if (!plan) return;
    const rows = [['Stop', 'Address', 'Latitude', 'Longitude', 'Distance from previous (mi)', 'Time from previous (min)', 'Estimate type'], ...plan.stops.map((stop, index) => [index === 0 ? 'Start' : plan.effectiveMode === 'round' && index === plan.stops.length - 1 ? 'Return' : String(index), stop.address, String(stop.point.lat), String(stop.point.lon), index > 0 ? (plan.legs[index - 1].km / 1.609344).toFixed(1) : '', index > 0 ? plan.legs[index - 1].minutes.toFixed(0) : '', plan.approximate ? 'Approximate straight-line estimate' : 'OSRM road estimate'])];
    const csv = rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); link.download = 'routepilot-route.csv'; link.click(); window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  async function copyStops() {
    if (!plan) return;
    try { await navigator.clipboard.writeText(plan.stops.map((stop, i) => `${i + 1}. ${stop.address}`).join('\n')); setMessage('Ordered stop list copied.'); }
    catch { setError('Clipboard access was blocked. Select and copy the stop addresses instead.'); }
  }
  function moveStop(index: number, direction: -1 | 1) {
    if (!plan) return;
    const target = index + direction;
    const movableLast = plan.stops.length - (plan.effectiveMode === 'round' || plan.effectiveMode === 'fixed' ? 2 : 1);
    if (index <= 0 || index > movableLast || target <= 0 || target > movableLast) return;
    const stops = [...plan.stops]; const nodeIds = [...plan.nodeIds];
    [stops[index], stops[target]] = [stops[target], stops[index]];
    [nodeIds[index], nodeIds[target]] = [nodeIds[target], nodeIds[index]];
    const legs: Leg[] = nodeIds.slice(0, -1).map((from, i) => ({ km: plan.distances[from][nodeIds[i + 1]], minutes: plan.durations[from][nodeIds[i + 1]] }));
    const totalKm = legs.reduce((sum, leg) => sum + leg.km, 0);
    const totalMinutes = legs.reduce((sum, leg) => sum + leg.minutes, 0);
    setPlan({ ...plan, stops, nodeIds, legs, totalKm, totalMinutes });
  }
  async function installApp() {
    setError('');
    if (!installPrompt?.prompt) { setMessage('To install RoutePilot, use your browser menu and choose “Install” or “Add to Home Screen.”'); return; }
    await installPrompt.prompt(); setInstallPrompt(null);
  }
  async function shareApp() {
    setShareMessage('');
    const url = window.location.href;
    try {
      if (navigator.share) { await navigator.share({ title: 'RoutePilot', text: 'Free multi-stop route planning.', url }); return; }
      await navigator.clipboard.writeText(url);
      setShareMessage('RoutePilot link copied.');
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') return;
      setShareMessage(`Copy this link to share RoutePilot: ${url}`);
    }
  }
  function loadFile(file?: File) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { const imported = parseFile(String(reader.result || ''), file.name); setText(imported.join('\n')); setPlan(null); setError(imported.length ? '' : 'No addresses found in that file.'); setMessage(imported.length ? `${imported.length} addresses loaded. The first line will be the route origin.` : ''); };
    reader.onerror = () => setError('Could not read that file. Choose a CSV or plain-text file and try again.');
    reader.readAsText(file);
  }
  const progressPercent = progress.total ? (progress.done / progress.total) * 100 : 0;
  const routeLinks = plan ? googleMapsRouteLinks(plan.stops) : [];

  return <main className="app">
    <header className="topbar">
      <div className="brand"><span>Route<span className="brand-accent">Pilot</span></span><span className="brand-tagline">Free Multi-Stop Route Planner</span></div>
      <div className="topmeta">
        <span className="network"><i className={`dot ${online ? '' : 'off'}`} aria-hidden="true" />{online ? 'Online' : 'Offline'}</span>
        <nav className="header-actions" aria-label="Support and app actions">
          {account
            ? <button className="install" type="button" onClick={goToMyRoutes} data-testid="button-header-account">{account.email ? 'My Routes' : 'Sign in'}</button>
            : <a className="install" href="https://www.nedairfilters.com/product/tipsanddonations/61" target="_blank" rel="noopener noreferrer" data-testid="link-donate">Donate</a>}
          <button className="install" type="button" onClick={shareApp}>Share</button>
          <button className="install" type="button" onClick={installApp} data-testid="button-install">Install app</button>
        </nav>
      </div>
    </header>
    <div className="workspace">
      <section className="panel" aria-label="Route planner controls">
        <fieldset className="planner-fields" disabled={busy || pendingReview !== null}>
        <h1 className="planner-title">Free Route Optimizer</h1>
        <p className="intro planner-intro">RoutePilot is a free route optimizer for multiple addresses. Get free route optimization by arranging up to 50 destinations using estimated driving time. Enter addresses or use a CSV route optimizer workflow to upload a CSV/TXT list.</p>
        <p className="intro start-note"><strong>First address = starting point</strong>Your route always starts at the first address. Only the remaining stops are reordered.</p>
        <label className="field-label" htmlFor="address-list"><span>Addresses</span><span className="counter" data-testid="text-address-count">{addresses.length}/51</span></label>
        <button className="sample-button" type="button" onClick={() => { setText(EXAMPLE_ADDRESSES); setPlan(null); setError(''); }}>Load example list</button>
        <textarea id="address-list" className="addresses" value={text} onChange={(event) => { setText(event.target.value); setPlan(null); setError(''); }} placeholder={'Starting address — always first\nDestination address\nDestination address'} aria-describedby="address-help" data-testid="input-addresses" />
        <p id="address-help" className="microcopy">One address per line. First line is your origin. Up to 50 destinations. Duplicate addresses are looked up once.</p>
        <div className="upload-row"><label className="file-label" htmlFor="route-file">Choose CSV or TXT<input id="route-file" type="file" accept=".csv,.txt,text/csv,text/plain" onChange={(event) => { loadFile(event.target.files?.[0]); event.target.value = ''; }} data-testid="input-route-file" /></label><span className="file-hint">CSV address columns are detected when present.</span></div>
        <h2 className="section-title">Route ending</h2>
        <div className="mode-list" role="radiogroup" aria-label="Route ending">
          <label className="mode-option"><input type="radio" name="route-mode" checked={mode === 'round'} onChange={() => { setMode('round'); setPlan(null); }} /><span><strong>Round trip</strong><small>Finish where you started</small></span></label>
          <label className="mode-option"><input type="radio" name="route-mode" checked={mode === 'open'} onChange={() => { setMode('open'); setPlan(null); }} /><span><strong>Fastest open route</strong><small>Finish at the last optimized stop</small></span></label>
          <label className="mode-option"><input type="radio" name="route-mode" checked={mode === 'fixed'} onChange={() => { setMode('fixed'); setPlan(null); }} /><span><strong>Fixed final address</strong><small>Finish at the last address you entered</small></span></label>
        </div>
        <div className="action-row"><button type="button" className="primary" onClick={() => { void buildPlan(); }} disabled={busy || !online} data-testid="button-optimize">{busy ? 'Building route…' : 'Optimize route'}</button><button type="button" className="secondary" onClick={() => { setText(''); setPlan(null); setError(''); setMessage('Address list cleared.'); }} data-testid="button-clear">Clear</button></div>
        </fieldset>
        {!online && <div className="alert offline-note" role="status">Offline: saved app shell is available, but address lookup and road routing need an internet connection.</div>}
        {error && <div className="alert" role="alert" data-testid="status-error">{error}</div>}
        {message && !error && <div className="statusline" role="status" data-testid="status-message">{message}</div>}
        {busy && <div className="statusline" aria-live="polite" data-testid="status-progress">{lookupDetail || (progress.done < progress.total ? `Finding addresses: ${progress.done} of ${progress.total} uncached locations complete. Looking up ${progress.address}.` : phase)}<div className="progress" role="progressbar" aria-label="Address lookup progress" aria-valuemin={0} aria-valuemax={progress.total || 1} aria-valuenow={progress.done}><span style={{ width: `${progressPercent}%` }} /></div></div>}
        {pendingReview && <AddressReviewPanel reviews={pendingReview.geocoded.reviews} online={online} onConfirm={applyAddressChoices} onEdit={() => {
          setPendingReview(null); setMessage('Edit your addresses, then optimize again.');
          window.setTimeout(() => document.getElementById('address-list')?.focus(), 0);
        }} />}
        <section className="results" aria-label="Optimized route results">
          <div className="result-head"><h2 ref={resultHeading} className="section-title result-heading" tabIndex={-1}>Optimized route</h2>{plan && <div className="result-actions"><button className="small-action" type="button" onClick={copyStops} data-testid="button-copy">Copy list</button><button className="small-action" type="button" onClick={downloadCsv} data-testid="button-download">Download CSV</button></div>}</div>
          {!plan ? <p className="empty-results">Your ordered stops and drive totals will appear here.</p> : <>
            {plan.missing.length > 0 && <div className="alert" role="status"><strong>Not found — skipped:</strong><br />{plan.missing.join('; ')}</div>}
            {plan.effectiveMode !== mode && <div className="alert" role="status">The final address was not found. This route ends wherever is fastest.</div>}
            {plan.approximate && <div className="approx" role="status"><strong>Approximate estimate.</strong> The road matrix service was unavailable, so totals use straight-line distance with a rough road factor. These are not road-accurate directions.</div>}
            <div className="stats" aria-label="Route totals" data-testid="route-totals"><div className="stat"><strong>{(plan.totalKm / 1.609344).toFixed(1)} mi</strong><span>{plan.approximate ? 'Approx. distance' : 'Total distance'}</span></div><div className="stat"><strong>{Math.round(plan.totalMinutes)} min</strong><span>{plan.approximate ? 'Approx. drive time' : 'Est. drive time'}</span></div></div>
            <ol className="stops">{plan.stops.map((stop, index) => {
              const isOrigin = index === 0; const isReturn = plan.effectiveMode === 'round' && index === plan.stops.length - 1;
              return <li className="stop" key={`${index}-${normalize(stop.address)}`} data-testid={`row-stop-${index}`}>
                <span className={`stop-number ${isOrigin ? 'origin' : ''}`}>{isOrigin ? 'S' : isReturn ? '↺' : index}</span>
                <div><div className="stop-name">{stop.address}</div><div className="stop-meta">{isOrigin ? 'START' : isReturn ? 'RETURN TO START' : `STOP ${index}`} {index > 0 && `· ${(plan.legs[index - 1].km / 1.609344).toFixed(1)} mi · ${Math.round(plan.legs[index - 1].minutes)} min from previous`}</div></div>
                {!isOrigin && !isReturn && <div className="stop-tools"><button className="icon-btn" type="button" aria-label={`Move ${stop.address} up`} disabled={index <= 1 || (plan.effectiveMode === 'fixed' && index === plan.stops.length - 1)} onClick={() => moveStop(index, -1)} data-testid={`button-move-up-${index}`}>↑</button><button className="icon-btn" type="button" aria-label={`Move ${stop.address} down`} disabled={index >= plan.stops.length - (plan.effectiveMode === 'round' || plan.effectiveMode === 'fixed' ? 2 : 1)} onClick={() => moveStop(index, 1)} data-testid={`button-move-down-${index}`}>↓</button></div>}
              </li>;
            })}</ol>
          </>}
        </section>
        {account && <MyRoutes account={account} routes={savedRoutes} listError={routesError} onSignIn={requestSignIn} onSignOut={() => { void signOut(); }} onOpen={(id) => { void openSavedRoute(id); }} onDelete={(id) => { void deleteSavedRoute(id); }} onRename={renameSavedRoute} />}
      </section>
      <div className="route-display">
        {plan && <nav className="whole-route" aria-label="Whole route in Google Maps" data-testid="whole-route-links">
          {routeLinks.length > 1 && <p>Google Maps limits stops per link on mobile. Open these parts in order to follow the whole route; each part starts where the previous one ends.</p>}
          <div className="whole-route-actions">{routeLinks.map((href, index) => <a key={href} className="small-action" href={href} target="_blank" rel="noreferrer">{routeLinks.length === 1 ? 'Open whole route in Google Maps' : `Google Maps — route part ${index + 1} of ${routeLinks.length}`}</a>)}</div>
        </nav>}
      <section className={`map-shell ${mapCollapsed ? 'collapsed' : ''}`} aria-label="Route map">
        <div ref={mapNode} className="map" aria-label="Map showing optimized route" />
        <div className="map-badge">ROUTE MAP <button className="small-action mobile-map-toggle" type="button" onClick={() => setMapCollapsed(!mapCollapsed)} aria-expanded={!mapCollapsed}>{mapCollapsed ? 'Show map' : 'Hide map'}</button></div>
        {mapGeometryApproximate && plan && <div className="map-line-note" role="status">Dashed map connector is approximate; it is not a road route.</div>}
      </section>
      {plan && <section className="route-legs" aria-label="Individual route sections" data-testid="route-legs">
        <h2 className="section-title">Individual route sections</h2>
        <p className="microcopy">Open any section in Google Maps for driving directions. Drive times exclude live traffic.{plan.approximate ? ' Distances and times below are approximate straight-line estimates, not road-accurate totals.' : ''}</p>
        <ol className="stops">{plan.legs.map((leg, index) => <li key={`nav-${index}`} className="stop"><span className="stop-number">{index + 1}</span><div><div className="stop-name">{plan.stops[index].address}<span aria-hidden="true"> → </span>{plan.stops[index + 1].address}</div><div className="stop-meta">{plan.approximate ? 'Approx. ' : ''}{(leg.km / 1.609344).toFixed(1)} mi · {Math.round(leg.minutes)} min</div></div><a className="small-action" href={`https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=${encodeURIComponent(plan.stops[index].address)}&destination=${encodeURIComponent(plan.stops[index + 1].address)}`} target="_blank" rel="noreferrer">Navigate</a></li>)}</ol>
      </section>}
      </div>
    </div>
    <SeoContent />
    <footer className="footnote page-footer">Route planning runs in your browser. Address lookups use OpenStreetMap Nominatim; road estimates and route geometry are provided by OSRM using OpenStreetMap data. Map tiles &copy; OpenStreetMap contributors. Public services have fair-use limits; please avoid repeated bulk requests.
      {shareMessage && <div className="statusline" role="status">{shareMessage}</div>}
      <nav className="footer-actions" aria-label="Support, contact and app actions">
        <a className="install" href="https://www.nedairfilters.com/product/tipsanddonations/61" target="_blank" rel="noopener noreferrer" data-testid="link-donate-footer">Donate</a>
        <button className="install" type="button" onClick={shareApp}>Share</button>
        <a className="install" href="https://ned4short.com/#contact" target="_blank" rel="noopener noreferrer" data-testid="link-contact-footer">Contact Us</a>
        <button className="install" type="button" onClick={installApp} data-testid="button-install-footer">Install app</button>
      </nav>
      <aside className="ned-ads-slot" aria-label="Sponsored content"><div data-ned-ads /></aside>
      <div className="local-counts">Copyright 2026 <a href="https://www.nedwebservices.com/" target="_blank" rel="noopener noreferrer" data-testid="link-ned-web-services">Ned Web Services</a></div>
    </footer>
  </main>;
}
