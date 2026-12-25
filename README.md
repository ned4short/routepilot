# RoutePilot

Free multi-stop route planner at https://routepilot.nedwebservices.com, with optional email sign-in so routes are saved and can be opened on any device.

## Hosting: Cloudflare Worker (connected to this GitHub repo)

- Git branch: `cloudflare`
- Build command: `npm run build` · Deploy command: `npx wrangler deploy`
- `wrangler.jsonc` serves the built site from `dist/` and sends `/api/*` to `worker/index.js` → `worker/api.js`

Every push to the `cloudflare` branch is built and published by Cloudflare.

### Settings

| Name | Where | Value |
|---|---|---|
| `ROUTES` | `wrangler.jsonc` → `kv_namespaces` | KV namespace `routepilot-routes` (by its ID) |
| `SESSION_SECRET` | Worker → Settings → Variables and Secrets (Secret) | any long random text (signs sign-in links and cookies; changing it signs everyone out) |
| `RESEND_API_KEY` | Worker → Settings → Variables and Secrets (Secret) | Resend API key (same Resend account as Ned Clipper; domain nedwebservices.com) |
| `MAIL_FROM` | optional secret | default `RoutePilot <login@nedwebservices.com>` |
| `ROUTE_DAYS` | optional secret | how long saved routes are kept; default 30 |

Use secrets (not plain variables) in the dashboard: `wrangler deploy` replaces plain variables with what is in `wrangler.jsonc`, but keeps secrets.

If `ROUTES`, `SESSION_SECRET` or `RESEND_API_KEY` is missing, the "My routes" section is hidden and the planner works as before.

## How accounts work

- Sign in with an email link only (no passwords). Links work for 20 minutes; sessions last 30 days.
- Signed-in users: every optimized route is saved automatically and kept for 30 days (KV expiry). Users can open or delete any saved route.
- Guests: the planner works exactly as before; nothing is saved.

## Other notes

- Ned Traffic site ID `e21661e5-7aa0-4179-9052-f50f090930f0` (in `index.html`).
- Ned Ads widget and footer buttons (Donate, Share, Contact Us → https://ned4short.com/#contact, Install app) are in `src/App.tsx`.
- Google Maps links hold up to 10 addresses each (`src/google-maps.ts`).
- Old GitHub Pages build lives on the `main` branch.
