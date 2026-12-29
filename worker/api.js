// RoutePilot API — called by worker/index.js for /api/* requests.
// Bindings: ROUTES (KV, in wrangler.jsonc). Secrets (Worker → Settings → Variables and Secrets):
//   ROUTES          KV namespace for accounts' saved routes
//   SESSION_SECRET  secret, any long random text; signs sign-in links and cookies
//   RESEND_API_KEY  secret, Resend API key for sign-in emails
//   MAIL_FROM       optional, default "RoutePilot <login@nedwebservices.com>"
//   ROUTE_DAYS      optional, how long saved routes are kept (default 30)

const COOKIE = "rp_session";
const SESSION_DAYS = 30;
const LINK_MINUTES = 20;
const MAX_ROUTE_BYTES = 400 * 1024;
const MAX_ROUTES = 500;
const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

const enc = new TextEncoder();
const nowSec = () => Math.floor(Date.now() / 1000);
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const err = (message, status = 400) => json({ error: message }, status);

function b64url(bytes) {
  let s = ""; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const b64urlText = (t) => b64url(enc.encode(t));
function unb64urlText(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
async function hmac(secret, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function userId(email) {
  const h = await crypto.subtle.digest("SHA-256", enc.encode(email));
  return b64url(h).slice(0, 22);
}
const ready = (env) => !!(env.ROUTES && env.SESSION_SECRET && env.RESEND_API_KEY);
const routeDays = (env) => { const d = +env.ROUTE_DAYS; return d > 0 ? d : 30; };

function backHome(url, flag, cookies = []) {
  const h = new Headers({ location: `${url.origin}/?account=${flag}`, "cache-control": "no-store" });
  cookies.forEach((c) => h.append("set-cookie", c));
  return new Response(null, { status: 302, headers: h });
}

async function sessionCookie(env, email) {
  const exp = nowSec() + SESSION_DAYS * 86400;
  const payload = `${b64urlText(email)}.${exp}`;
  const value = `${payload}.${await hmac(env.SESSION_SECRET, "s." + payload)}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
const clearCookie = `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

async function currentUser(env, request) {
  if (!env.SESSION_SECRET) return null;
  const raw = (request.headers.get("cookie") || "").split(/;\s*/).find((c) => c.startsWith(COOKIE + "="));
  if (!raw) return null;
  const [e64, exp, sig] = raw.slice(COOKIE.length + 1).split(".");
  if (!e64 || !exp || !sig || +exp < nowSec()) return null;
  if (!sameText(sig, await hmac(env.SESSION_SECRET, `s.${e64}.${exp}`))) return null;
  let email = ""; try { email = unb64urlText(e64); } catch { return null; }
  if (!EMAIL.test(email)) return null;
  return { email, uid: await userId(email) };
}

async function emailStart(env, request, url) {
  let body = {}; try { body = await request.json(); } catch { /* handled below */ }
  const email = String(body.email || "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return err("Enter a valid email address.");
  const rk = `rl:${await userId(email)}`;
  if (await env.ROUTES.get(rk)) return err("A sign-in link was just sent. Please wait a minute before asking for another.", 429);
  await env.ROUTES.put(rk, "1", { expirationTtl: 60 });
  const exp = nowSec() + LINK_MINUTES * 60;
  const payload = `${b64urlText(email)}.${exp}`;
  const link = `${url.origin}/api/auth/verify?t=${payload}.${await hmac(env.SESSION_SECRET, "e." + payload)}`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:16px;color:#15302f">
    <p>Click the button below to sign in to RoutePilot. The link works for ${LINK_MINUTES} minutes.</p>
    <p><a href="${link}" style="display:inline-block;background:#0866ff;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold">Sign in to RoutePilot</a></p>
    <p style="color:#5c6f6c;font-size:13px">If you didn't ask for this, you can ignore this email.</p></div>`;
  let r;
  try {
    r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: env.MAIL_FROM || "RoutePilot <login@nedwebservices.com>", to: [email],
      subject: "Your RoutePilot sign-in link", html,
      text: `Sign in to RoutePilot (link works for ${LINK_MINUTES} minutes):\n${link}\n\nIf you didn't ask for this, ignore this email.`,
    }),
    });
  } catch { r = null; }
  if (!r || !r.ok) { await env.ROUTES.delete(rk); return err("We couldn't send the email right now. Please try again in a few minutes.", 502); }
  return json({ ok: true });
}

async function emailVerify(env, url) {
  const [e64, exp, sig] = (url.searchParams.get("t") || "").split(".");
  if (!e64 || !exp || !sig || +exp < nowSec()) return backHome(url, "link_expired");
  if (!sameText(sig, await hmac(env.SESSION_SECRET, `e.${e64}.${exp}`))) return backHome(url, "signin_failed");
  let email = ""; try { email = unb64urlText(e64); } catch { /* invalid */ }
  if (!EMAIL.test(email)) return backHome(url, "signin_failed");
  return backHome(url, "signedin", [await sessionCookie(env, email)]);
}

// Keys sort newest first: r:<uid>:<inverted time>-<random>
function newRouteKey(uid) {
  const inverted = String(9999999999999 - Date.now()).padStart(13, "0");
  return `r:${uid}:${inverted}-${b64url(crypto.getRandomValues(new Uint8Array(4)))}`;
}
const validId = (id) => /^[0-9]{13}-[A-Za-z0-9_-]{4,8}$/.test(id || "");

async function listRoutes(env, user) {
  const routes = []; let cursor;
  do {
    const page = await env.ROUTES.list({ prefix: `r:${user.uid}:`, cursor, limit: 1000 });
    for (const k of page.keys) routes.push({ id: k.name.split(":")[2], ...(k.metadata || {}), expires: k.expiration || null });
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor && routes.length < MAX_ROUTES + 50);
  return routes;
}

async function saveRoute(env, request, user) {
  const text = await request.text();
  if (text.length > MAX_ROUTE_BYTES) return err("That route is too large to save.", 413);
  let route; try { route = JSON.parse(text); } catch { return err("Invalid route."); }
  const stops = route?.plan?.stops;
  if (!Array.isArray(stops) || stops.length < 2 || stops.length > 52) return err("Invalid route.");
  const existing = await listRoutes(env, user);
  if (existing.length >= MAX_ROUTES) return err(`You can keep up to ${MAX_ROUTES} saved routes. Delete some to save more.`, 409);
  const key = newRouteKey(user.uid);
  const exp = nowSec() + routeDays(env) * 86400;
  const metadata = {
    t: Date.now(),
    exp,
    n: Math.max(0, stops.length - 1 - (route.plan.effectiveMode === "round" ? 1 : 0)),
    first: String(stops[0]?.address || "").slice(0, 120),
    last: String(stops[stops.length - 1]?.address || "").slice(0, 120),
    mode: String(route.plan.effectiveMode || ""),
    mi: Math.round((+route.plan.totalKm || 0) / 1.609344 * 10) / 10,
    min: Math.round(+route.plan.totalMinutes || 0),
  };
  await env.ROUTES.put(key, text, { expiration: exp, metadata });
  return json({ ok: true, id: key.split(":")[2], ...metadata });
}

// Rename keeps the route's original 30-day expiry.
async function renameRoute(env, request, key) {
  let body = {}; try { body = await request.json(); } catch { /* handled below */ }
  const name = String(body.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const { value, metadata } = await env.ROUTES.getWithMetadata(key);
  if (!value) return err("That route has expired or was deleted.", 404);
  const meta = { ...(metadata || {}) };
  if (name) meta.name = name; else delete meta.name;
  const exp = +meta.exp || Math.floor((+meta.t || Date.now()) / 1000) + 30 * 86400;
  meta.exp = exp;
  if (exp <= nowSec() + 60) return err("That route is about to expire and can't be renamed.", 409);
  await env.ROUTES.put(key, value, { expiration: exp, metadata: meta });
  return json({ ok: true, name: meta.name || "" });
}

export async function handleApi(request, env) {
  const url = new URL(request.url);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const method = request.method;
  try {
    if (parts[0] === "me" && method === "GET") {
      const user = ready(env) ? await currentUser(env, request) : null;
      return json({ auth: ready(env), email: user?.email || null, days: routeDays(env) });
    }
    if (parts[0] === "auth") {
      if (!ready(env)) return parts[1] === "verify" ? backHome(url, "signin_off") : err("Sign-in isn't set up yet.", 503);
      if (parts[1] === "email" && method === "POST") return await emailStart(env, request, url);
      if (parts[1] === "verify" && method === "GET") return await emailVerify(env, url);
      if (parts[1] === "logout" && method === "POST") return json({ ok: true }, 200, { "set-cookie": clearCookie });
    }
    if (parts[0] === "routes") {
      if (!ready(env)) return err("Sign-in isn't set up yet.", 503);
      const user = await currentUser(env, request);
      if (!user) return err("Please sign in.", 401);
      if (!parts[1] && method === "GET") return json({ routes: await listRoutes(env, user), days: routeDays(env) });
      if (!parts[1] && method === "POST") return await saveRoute(env, request, user);
      if (parts[1] && !validId(parts[1])) return err("Route not found.", 404);
      const key = `r:${user.uid}:${parts[1]}`;
      if (method === "GET") {
        const { value, metadata } = await env.ROUTES.getWithMetadata(key);
        if (!value) return err("That route has expired or was deleted.", 404);
        // Opening a route restarts its 30-day clock.
        const exp = nowSec() + routeDays(env) * 86400;
        await env.ROUTES.put(key, value, { expiration: exp, metadata: { ...(metadata || {}), exp } });
        return new Response(value, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
      }
      if (method === "DELETE") { await env.ROUTES.delete(key); return json({ ok: true }); }
      if (method === "PATCH") return await renameRoute(env, request, key);
    }
    return err("Not found.", 404);
  } catch (cause) {
    console.error(cause);
    return err("Something went wrong. Please try again.", 500);
  }
}
