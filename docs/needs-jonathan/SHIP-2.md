# SHIP-2 · the fleet key (only you can make it and set it)

Jarvis's walk reports reach the Ship card by themselves once the fleet has a key. Steward keeps
only the key's SHA-256, in `FLEET_WALK_KEY_SHA256`; nobody (no build, no log) ever holds the key
but you and the fleet. Until it is set, every post is refused with a 401 and "Import a walk
report" on /ops keeps working as before.

1. **Make a key** on your own machine (it is printed once, to your terminal only):
   `KEY=$(openssl rand -base64 33 | tr -d '/+=' ) && echo "$KEY"`
2. **Hash it:** `printf '%s' "$KEY" | shasum -a 256 | cut -d' ' -f1` (64 hex characters).
3. **Set the hash on prod web and staging web** (Railway → nonprofit-erp → `web` → Variables, in
   `production` and in `staging`): name `FLEET_WALK_KEY_SHA256`, value the hash from step 2.
   Set it on both or the drift job flags the one that lacks it. The worker doesn't need it.
4. **Give the key itself to the fleet** as a secret named `STEWARD_FLEET_KEY` in Jarvis's runner,
   and paste it once into https://www.stewardapp.dev/fleet/report when Jarvis posts from a browser.
   Never in a file, a URL, a chat line or a commit.

Posts go to **prod's** API: prod's /ops is where you press Ship, and it reads its own
`fleet_verdicts`. The report is about staging's commit, which the page fills in for you.

**Jarvis's runner, at the end of each walk** (`walk.md` is the night's report):

```
SHA=$(curl -s https://nonprofit-erp-production.up.railway.app/fleet/staging-commit | jq -r .commit)
curl -sS -X POST https://nonprofit-erp-production.up.railway.app/ops/walk-results \
  -H "Authorization: Bearer $STEWARD_FLEET_KEY" -H "Content-Type: application/json" \
  --data "$(jq -n --arg commit "$SHA" --rawfile report walk.md --arg fileName "$(basename walk.md)" '{commit:$commit,report:$report,fileName:$fileName}')"
```

It answers 201 with the date, commit, verdict, counts and every line it couldn't read; 200
`unchanged` for the same report on the same commit; 401 for a wrong key; 400 with the reason
for a report it can't read.

**To change the key:** repeat steps 1 to 4. The old key stops working the moment the new hash
is live.
