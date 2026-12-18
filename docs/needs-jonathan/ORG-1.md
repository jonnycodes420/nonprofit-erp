## ORG-1 · Two test orgs run on their own settings now (2026-12-17)

- **Before pressing Ship, read what prod says:** `DATABASE_URL=… node scripts/ops/org1-settings.js` (it only reads). It should say `org_creo` has Kind demo and nothing would change. If it says CREO's background work would stop, turn on "Run background work for this test org" for it in /admin first. If a demo org's Kind is not Demo, set it in /admin: Kind is now what keeps a demo from being deleted.
