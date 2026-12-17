# RoutePilot

Free multi-stop route planner at https://routepilot.nedwebservices.com — a GitHub Pages copy of routepilot.replit.app.

- Static build copied from the Replit export (`artifacts/routepilot/dist/public` plus `public/`).
- Ned Traffic: same tracker and site ID as the Replit version (`e21661e5-7aa0-4179-9052-f50f090930f0`), so both addresses count in one place.
- Footer v / c counters read and write the Replit API at `https://routepilot.replit.app/api/routepilot/stats`, so counts are shared with the Replit version. If the Replit app is ever deleted, those counters need a new home.
- `CNAME` sets the custom domain; DNS: CNAME `routepilot` → `ned4short.github.io`.
