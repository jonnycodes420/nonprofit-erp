# WALK-SEED · A rebuild of staging keeps what the walk needs

**Why.** Staging was rebuilt on 23 Dec 2026 (00:40 to 00:49 UTC), after the last green walk. The walk org came back without its Stripe
test account, its November gift and its page "Winter Drive": all made by hand, none in the seed. `staging/walk` (no Join button) and
`staging/atlas` then failed on #900 and #902, which had nothing to do with it.

**What.** `scripts/ops/stagingWalkNeeds.js` puts all three back on every rebuild; `--demo-only` re-seeds the demo and stops before the walk
org. The Atlas check also asked for "$0" where Atlas says "Nothing was raised", so it would have gone red each new month: it now
expects the words.

**Learned.** Anything a check needs and a person made by hand is lost at the next rebuild. The seed has to own it.
