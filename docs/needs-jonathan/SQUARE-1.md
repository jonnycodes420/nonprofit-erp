# SQUARE-1 · needs Jonathan

- Prod, after Ship: dry run `node scripts/ops/square1-first-read.js` (counts only), then `node scripts/ops/square1-first-read.js --apply --i-know-this-is-prod` (clears the wrong "history read" mark on Square sources that never had a location; imports nothing, touches no gift). If it counts any `saved_later`, add `--saved-later` to offer those the preview too; that source then reads nothing new until somebody presses Import.
- The pilot, with them: Settings → Connections → Square → Choose which Square locations take donations → Save locations → read the preview → Import → answer each "Same gift?" on the Square tile.
- Staging, before the fleet walks this: set `SQUARE_APP_SECRET` (Square's sandbox app) on staging's web service and add staging's callback to that app (docs/needs-jonathan/CONNECT-3.md). Until then nobody can connect Square on staging, so the preview, Import and "Same gift?" can only be walked on a local build.
