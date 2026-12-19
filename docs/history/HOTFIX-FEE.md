# HOTFIX-FEE · the fee box started checked

**Why.** Settings said the cover-the-fee box is unchecked by default; the live giving page loaded it checked, so a donor who just
pressed Give paid the fee on top ($10 read "Give $10.61"). The fleet found it in seven waves on 18–19 Dec 2026. On prod from the Ship
of `88d7c780d`, 18 Dec 19:06 UTC.

**The cause.** DONOR-1's `LookForm.jsx` held the box as `useState(!!truth.fee)`. `truth.fee` says the org OFFERS the box; it was
read as "start it ticked". The three older forms each hard-coded `false`, so nothing shared the rule and nothing compared them.
DONOR-1's test checked that the total was right when the fee was covered, never how the box started.

**The fix.** `orgs.cover_fees_start_checked` (off by default) is the org's setting; `coverFeePayload` hands it to every page, and
one hook, `client/src/lib/feeBox.js`, holds the box on every form and in the editor's preview. The button and the request read the
same state, and the server still works out the charge itself.

**The test.** `tests/give3-pages.test.js` §10 opens nine kinds of page in a browser, reads the box, presses Give and compares the
button with what Stripe was asked for. On main all four looks, the fundraiser's page and the preview fail.

**The lane.** The `hotfix` label with its reason line deploys prod the moment the PR merges, with no staging and no Ship press, and
takes everything else on main with it. The PR carries `no-automerge` so that a green CI does not ship it by itself.
