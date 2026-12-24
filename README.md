# RoutePilot

Free multi-stop route planner at https://routepilot.nedwebservices.com, with optional email sign-in so routes are saved and can be opened on any device.

## Hosting: Cloudflare Pages (connected to this GitHub repo)

- Production branch: `cloudflare`
- Build command: `npm run build`
- Build output directory: `dist`
- Server code: `functions/api/[[path]].js` (Cloudflare Pages Functions, picked up automatically)

Every push to the `cloudflare` branch is built and published by Cloudflare.

### Settings in Cloudflare Pages → Settings

| Name | Type | Value |
|---|---|---|
| `ROUTES` | KV namespace binding | a KV namespace, e.g. `routepilot-routes` |
| `SESSION_SECRET` | Secret | any long random text (signs sign-in links and cookies; changing it signs everyone out) |
| `RESEND_API_KEY` | Secret | Resend API key (same Resend account as Ned Clipper; domain nedwebservices.com) |
| `MAIL_FROM` | Variable (optional) | default `RoutePilot <login@nedwebservices.com>` |
| `ROUTE_DAYS` | Variable (optional) | how long saved routes are kept; default 30 |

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
