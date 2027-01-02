// Script prod-write guard (BUILD-55 Part 1, 2026-08-15). Pure Node; the last
// guards: INV-19 (docs/INVARIANTS.md)
// section (FIX-23) reads the scratch database and re-seeds the demo twice.
// Run: node tests/script-guards.test.js
//
// Pins the load-bearing rule born from the 2026-08-15 incident (a bare
// seed-build50-demo run silently overwrote prod org_creo's theme banner;
// the replaced asset was reference-count pruned — no undo, recovery only
// happened because the bytes had been incidentally saved during diagnosis):
//
//   1. Every script that can WRITE to a remote host resolves its target
//      through scripts/lib/prodGuard.js — loopback default, and a
//      non-loopback target requires --i-know-this-is-prod IN ADDITION to
//      an explicit BASE=/DATABASE_URL=. A typo'd BASE is never enough.
//   2. Every scripts/*.js file must be CLASSIFIED below. A new script that
//      isn't classified fails this suite — future scripts must decide,
//      deliberately, whether they can write and how they're guarded.
//
// If you are here because you added a script: put it in the right list.
// If it writes through BASE → use prodGuard.writerBase() and add it to
// GUARDED_WRITERS. Direct DB writes → prodGuard.writerDbUrl().

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error("  ✗ " + msg); } };
// ARCH-1: scripts live in scripts/ops (Jonathan runs them), scripts/ci (CI, the
// battery, a hook or a test runs them) and scripts/once (one-time; deleted
// after they have run on prod and Jonathan says so). Nothing is in the root.
const SCRIPT_DIRS = ["ops", "ci", "once"];
const where = {};
for (const d of SCRIPT_DIRS) for (const f of fs.readdirSync(path.join(root, "scripts", d)).filter(f => f.endsWith(".js"))) where[f.replace(/\.js$/, "")] = d;
const fileOf = f => path.join(root, "scripts", where[f] || ".", f + ".js");
const read = f => fs.readFileSync(fileOf(f), "utf8");

// ── The classification (every scripts/*.js must appear in exactly one list) ──

// Writes data (API or DB) — must resolve its target through prodGuard.
const GUARDED_WRITERS = [
  // PHOTO-1 item 2 — Home's sizes for a photo chosen before PHOTO-1. Dry run by default; --apply stores the cuts and
  // sets media_items.home_cuts through writerDbUrl, so a remote database also needs --i-know-this-is-prod. Jonathan runs it on prod.
  "photo1-home-cuts",
  // STAGE-1 — rebuilds STAGING's data. writerBase with --staging, which refuses unless the
  // target's /health says env "staging" (prod's says "production").
  "staging-seed",
  // FIX-58 item 6 — moves theme files that fell back to Postgres into S3. A dry
  // run by default; --apply resolves its database through writerDbUrl(), so a
  // remote one also needs --i-know-this-is-prod. Jonathan runs it.
  "move-theme-assets-to-s3",
  // SECURE-3 — seals synced mail stored before sealing (bodies and attachments)
  // and rewraps rows under a rotated key. Dry run by default; --apply writes
  // through writerDbUrl. Jonathan runs it; never at deploy.
  "seal-synced-mail",
  // FIX-73 — lists second thank-you drafts for one gift and drafts to people marked do not contact. Dry run
  // by default; --apply sets them aside through writerDbUrl. Jonathan runs it; never at deploy.
  "fix73-second-thanks",
  // SALES-FIX-1 — lists email-less sales contacts duplicated by the old Update import and
  // contacts left with no organization. Dry run by default; --apply merges through
  // writerDbUrl. Jonathan runs it; never at deploy.
  "sales-contact-repair",
  // SALES-4 — moves Steward's own planning notes off prospects to "Steward (us)". Dry run by
  // default; --apply writes through writerDbUrl. Jonathan runs it; never at deploy.
  "sales-misfiled-notes",
  // SAFE-5 / SAFE-6 item 5 — saved reports still on the Monday email after their last schedule was
  // removed, and live schedules of deleted reports (ids only). Dry run by default (READ ONLY);
  // --apply clears both through writerDbUrl. Jonathan runs it on prod; never at deploy.
  "safe5-leftovers",
  // SAFE-7 — rows still pointing at an erased person from before SAFE-7 (open tasks, threads, drafts, journeys,
  // unsent journey mail, links, the week's five, notes and contact put back). Ids and counts only. Dry run by
  // default (READ ONLY); --apply closes them through writerDbUrl. Jonathan runs it on prod; never at deploy.
  "safe7-erased-leftovers",
  // SAFE-8 — Atlas questions and bell lines still waiting on an erased person from before SAFE-8 (ids only). Dry run by
  // default (READ ONLY); --apply dismisses them through writerDbUrl. Jonathan runs it on prod; never at deploy.
  "safe8-erased-queues",
  // AGENT-6 — opens or closes "Atlas looks up your questions" for one organization. Lists ids and writes nothing by
  // default; --apply writes through writerDbUrl. Jonathan runs it; never at deploy.
  "agent6-atlas-agent",
  // FIX-61 — open thank-you drafts still naming a gift that is gone (org ids, draft ids and counts only). Dry run by
  // default (READ ONLY); --apply takes the missing ids off through writerDbUrl. Skips org_creo and the demo. Jonathan
  // runs it; never at deploy.
  "fix61-stale-draft-gifts",
  // ERASE-2 — open tasks, Thread steps, thank-yous, drafts, journeys and grant tasks about an erased person (ids and
  // counts only). Dry run by default (READ ONLY); --apply closes them through writerDbUrl, by system:erase-2. Jonathan
  // runs it on prod; never at deploy.
  "erase2-open-work",
  // FIX-65: task titles and notes, Thread steps, activity lines and audit rows still naming someone erased before FIX-65
  // (org ids, row ids and counts only). Dry run by default (READ ONLY); --apply rewrites them and gives audit rows a
  // redacted copy through writerDbUrl, by system:fix-65. Jonathan runs it on prod; never at deploy.
  "fix65-erased-names",
  // ERASE-3: one "Recorded after the fact" erasure record per older erasure (org ids, record numbers and counts only, never a
  // name). Dry run by default (READ ONLY); --apply writes them through writerDbUrl, by system:erase-3. Skips org_creo and
  // the demo. Jonathan runs it on staging then prod; never at deploy.
  "erase3-backfill",
  // FIX-241: the same erasure again for people erased before the one list (org ids, tables and counts only). Dry run by default (READ
  // ONLY); --apply writes through writerDbUrl, by system:fix-241, and leaves whoever came back alone. Skips org_creo and the demo. It
  // deletes data: only on Jonathan's own yes; never at deploy.
  "fix241-erase-again",
  // FIX-257: imported gifts whose note keeps the file's own "anonymous: yes" (org ids and counts only). Dry run by default
  // (READ ONLY); --apply marks them through writerDbUrl, by system:fix257. Skips org_creo and the demo. Jonathan runs it; never at deploy.
  "fix257-mark-anonymous",
  // SQUARE-1: Square sources whose history was marked as read by a check that could read nothing (counts only). Dry run
  // by default (READ ONLY); --apply clears the mark through writerDbUrl, by system:square-1. Jonathan runs it; never at deploy.
  "square1-first-read",
  "bill1-close-links",
  // FIX-250: a private password for four demo sign-ins, and an end to what each left open (counts only). Dry run by default
  // (READ ONLY); --apply writes through writerDbUrl, by system:demo-logins. Run on Jonathan's yes; never at deploy.
  "demo-logins",
  // HONEST-16: typed gifts far larger than any on file, saved before Steward asked (ids and amounts only). Dry run by
  // default (READ ONLY); --apply marks them for someone to confirm through writerDbUrl, by system:honest-16. Never at deploy.
  "honest16-mark-big-gifts",
  // FIX-63: open thank-you drafts for gifts from before an organization's first day with Steward (counts only). Dry run by
  // default (READ ONLY); --apply sets them aside through writerDbUrl, by system:fix-63. Never at deploy.
  "fix63-old-thank-yous",
  // CONNECT-5: giving sources whose first read was made by the old rules, and possible doubles (counts only). Dry run by
  // default (READ ONLY); --apply --before=<day> offers their preview again through writerDbUrl, by system:connect-5. Never at deploy.
  "connect5-first-read",
  // YEAREND-1: year-end statements from before it that still name someone erased (ids and counts only). Dry run by
  // default (READ ONLY); --apply voids them through writerDbUrl, by system:yearend-1. Jonathan runs it; never at deploy.
  "yearend1-statements",
  // YEAREND-2: year-end runs and unsent statements made with no real EIN (run ids and counts only). Dry run by default
  // (READ ONLY); --apply voids them through writerDbUrl, by system:yearend-2. Jonathan runs it; never at deploy.
  "yearend2-no-ein",
  // FIX-179. Puts back a "do not" a couple's split lost on the second person (org ids, marks and counts only). Dry run by default
  // (READ ONLY); --apply sets only those through writerDbUrl, by system:fix179. Skips org_creo and the demo. Jonathan runs it; never
  // at deploy.
  "fix179-split-couples",
  // FIX-318. Puts open work of people who left a team in nobody's name (org ids and counts only). Dry run by default (READ ONLY);
  // --apply writes through writerDbUrl, by system:fix318. Skips org_creo and the demo. Jonathan runs it; never at deploy.
  "fix318-hand-back",
  // SALES-5 — lists won deals whose four prices disagree (ids and cents only). Dry run by default;
  // --deal <id> --apply sets that one deal's value through writerDbUrl, stamped. Jonathan runs it; never at deploy.
  "sales5-price-check",
  // DEPLOY-1: gives back queue jobs whose lease ran out and stops the ones no
  // worker can run. Dry run by default; --apply writes through writerDbUrl.
  // Jonathan runs it; never at deploy.
  "queue-requeue",
  // The demo seed (BUILD-72 Part 5; FIX-1 §11 renamed it seed-demo). Loopback
  // default via writerBase; any database name outside the scratch allowlist
  // fails closed EXCEPT the one deliberate production path (prod db + prod
  // BASE + --i-know-this-is-prod, BUILD-76 follow-up — puts the Harborlight
  // demo fiction on prod, touching only the demo org's rows); kb_*/kingdom
  // refuse unconditionally, and the identity check (server's reported
  // database == the one being written) always applies.
  "seed-demo",
  // FIX-30: puts back the postal states the Agent overwrote with "runs".
  // Dry run by default; --apply/--undo write through writerDbUrl.
  "repair-runs-state",
  // NUMBERS-1: moves gifts credited outside their campaign's dates to no campaign.
  // Dry run by default; --apply writes through writerDbUrl, one audit row per gift.
  "numbers1-campaign-window",
  // NUMBERS-6: recomputes ONE org's stored totals with the one writer. Refuses without
  // --org; dry run by default, counts only; --apply writes through writerDbUrl, one audit row.
  "numbers6-recompute",
  // IMPORT-8: turns email back on for people an import blocked because of a
  // note. Dry run by default; --apply writes through writerDbUrl, one audit row each.
  "import8-note-optouts",
  // IMPORT-9: puts back in the trash the people an undone import had brought
  // back. Dry run by default; --apply/--undo write through writerDbUrl, one audit row per org.
  "import9-undo-leftovers",
  // IMPORT-10: lists sheet imports that left a person's row out as a total (read
  // only); records the winners of imported auction purchases; takes the donor
  // role off people who never gave. Dry run by default; --apply/--undo write
  // through writerDbUrl, one audit row per org. Jonathan runs them.
  "import10-lost-total-rows",
  "import10-auction-winners",
  "import10-donor-roles",
  // FLOWS-10: puts the demo's chapel photo alt right, alt text only, org_b72demo only. Dry run by
  // default; --apply writes through writerDbUrl, and a remote target must also answer env "staging".
  "flows10-demo-alts",
  // NUMBERS-10 item 1: moves covered-fee gifts' ledger rows written at the gift before the fee to the charge, one org.
  // Dry run by default; --apply writes through writerDbUrl, one audit row. Never org_creo; the demo only on staging.
  "numbers10-fee-rows",
  // NUMBERS-11 item 2: rewrites open thank-you drafts that say a day's gifts as one summed gift, one org; lists stale
  // Home-five moves and pre-NUMBERS-11 stored answers. Dry run (READ ONLY) by default; --apply writes through writerDbUrl.
  "numbers11-stale-moves",
  // FLOWS-14: removes refund rows whose gift is gone, one org. Dry run by default; --apply writes
  // through writerDbUrl, and a remote target must hold org_stagewalk and answer env "staging" on BASE.
  "flows14-orphan-refunds",
  // FLOWS-17: voids open thank-you tasks beside the gift's own thank-you (a pilot equine center), one org.
  // Dry run by default; --apply voids (never deletes) through writerDbUrl, one audit row. Never org_creo or the demo.
  "flows17-dup-thanks",
  // SENDS-2: sets one org's waiting volunteer reminders whose shift is not tomorrow to expired. Dry run
  // by default; --apply writes through writerDbUrl, one audit row. Never org_creo or the demo. Nothing sends.
  "sends2-stale-reminders",
  // INPUT-1: lists the rows written before INPUT-1 that carry the old state (gift-form window since GIFTS-3,
  // early thank-you drafts, wrapped shifts, check-in hours on the wrong day, negative ledger rows). Dry run by
  // default; --apply (one org) only gives wrapped shifts their next-day end date, through writerDbUrl, one audit row.
  "input1-existing-rows",
  // LETTERS-1: merges one org's campaigns that share a name into the oldest with a goal, through the
  // app's own merge (Undo kept). Dry run by default; --apply writes through writerDbUrl, one audit row
  // per merge. Never org_creo or the demo. Nothing sends.
  "letters1-campaign-duplicates",
  // VOL-3: moves volunteer records kept on made-up Approved applications into volunteer_records, and
  // deletes approved applications whose person is gone, one org. Dry run by default; --apply writes
  // through writerDbUrl, one audit row. Never org_creo or the demo. Nothing sends.
  "vol3-staff-records",
  // GIFTS-3: stores one org's gift methods that read "Needs you" as nothing. Dry run by default; --apply
  // writes through writerDbUrl, one audit row. Never org_creo or the demo. Amounts and the ledger untouched.
  "gifts3-needs-you-method",
  // UNDO-1: reopens journey steps marked done whose own next step is open again. Dry run by default;
  // --apply writes one org through writerDbUrl, one audit row. Never the demo. Nothing sends.
  "undo1-reopen-journeys",
  // NUMBERS-10: stops journeys whose gift is gone, writes the "Thank-you cancelled" timeline line a stopped one
  // lacks, voids open tasks for a gift that is gone, one org. Dry run by default; --apply through writerDbUrl,
  // one audit row. Never org_creo or the demo. Nothing sends.
  "numbers10-orphan-thanks",
  // NAV-2: turns Auctions, Peer-to-peer, Memberships or Major Gifts on in the menu of each org that never
  // chose a setting for it and has data in it. Dry run by default; --apply writes through writerDbUrl,
  // one audit row per org. Never org_creo or the demo. Nothing sends.
  "nav2-keep-in-use",
  // SENDS-3: clears one org's pledge reminder stamps the one overdue rule (pledgeSchedule.overdueOf) disagrees
  // with. Dry run by default; --apply writes one org through writerDbUrl, one audit row. Never the demo. Nothing sends.
  "sends3-pledge-stamps",
  // THANKS-1: "Gift removed" timeline notes left from before; --apply moves one org's off the timeline
  // (one audit row keeps them) through writerDbUrl. Never the demo. Nothing sends. And the read-only
  // count of gifts whose only acknowledgment is a receipt (no --apply).
  "thanks1-gift-removed-notes", "thanks1-receipt-not-thanked",
  // FLOWS-10: sets the demo's made-up EIN while it is the placeholder, org_b72demo only. Same guard.
  "flows10-demo-ein",
  // FLOWS-15: puts the demo's first-gift version on its Year-end appeal, org_b72demo's ecamp_b72_yearend only. Same guard.
  "flows15-demo-first-gift",
  // ASKS-2: lists open tasks whose title carries an ask above 1.5 × the person's
  // anchor. Read only (no --apply); the database comes through writerDbUrl.
  "asks2-old-asks",
  // INTEGRITY-1: restores people an import's undo trashed though they were here
  // before it, and revokes repeated pending invites. Dry run by default;
  // --apply/--undo write through writerDbUrl, one audit row per org.
  "integrity1-find-vanished",
  "integrity1-duplicate-invites",
  // INTEGRITY-2: moves links left on people in the trash onto their trash rows;
  // lists the rest. Dry run by default; --apply/--undo write through writerDbUrl, one audit row per org.
  "integrity2-trash-residue",
  // STATUS-1: puts stored donor_rhythm rows on the one rhythm. Dry run by
  // default; --apply writes through writerDbUrl (derived rows, no journeys).
  "status1-rhythm-recompute",
  // HARDEN-2: closes the deletion records of people already back, one org
  // (--org required). Dry run by default; --apply writes through writerDbUrl.
  "close-stale-deletions",
  // ADMIN-CLEAN: sorts every org into its kind, archives and deletes junk.
  // Dry run by default; --apply writes through writerDbUrl.
  "admin-clean",
  // NUMBERS-3: recomputes stored first and last gifts to the one rule.
  // Dry run by default; --apply writes through writerDbUrl. org_creo skipped.
  "numbers3-recompute-totals",
  // TRUST-1: turns off the at-risk and milestone sequences Steward made and
  // left on. Dry run by default; --apply writes through writerDbUrl.
  "trust1-turn-off-steward-sequences",
  // SENDS-1: pauses sequences that are Active with an empty step or no trigger.
  // Dry run by default; --apply writes through writerDbUrl, one audit row per org.
  "sends1-off-audit",
  // COMMS-1: archives the unsent drafts of turned-off sequences, older than 7 days.
  // Dry run by default; --apply/--undo write through writerDbUrl, one audit row per org. org_creo skipped.
  "comms1-old-sequence-drafts",
  // POLISH-9: gives never-used journey drafts copied from an older template that template's steps.
  // Dry run by default; --apply writes through writerDbUrl, one audit row per org. org_creo skipped.
  "journey-older-template",
  // STALE-2: deletes event timeline lines whose guest is gone (not in the trash).
  // Dry run by default; --apply/--undo write through writerDbUrl, one audit row per org. org_creo skipped.
  "stale2-event-line-orphans",
  // FLOWS-3: gives event guests typed in with no record a person (matched, or a new "guest").
  // Dry run by default; --apply/--undo write through writerDbUrl, one audit row per org. org_creo skipped.
  "flows3-typed-guests",
  // DEMO-TIDY-1/2: tidies a demo or internal_test org (refuses every other org_kind; Jonathan runs it on org_creo).
  // Dry run by default; --apply/--undo write through writerDbUrl, one audit row per change and one per run.
  "demo-tidy",
  // REPAIR-1: demo-tidy's steps 8 to 10 (thank-you tasks, attendance lines, pledge flags) on every
  // org but org_creo and org_b72demo. Dry run by default; --apply/--undo write through writerDbUrl, one audit row per org.
  "repair1-all-orgs",
  // LEDGER-3: gifts with no fund take the org's default fund; ledger rows take their gift's fund.
  // Dry run by default; --apply writes through writerDbUrl, one audit row per org. org_creo skipped.
  "ledger3-repair",
  // MONEY-1: gifts stored as a whole dollar whose receipt, note or Atlas sentence shows the cents go back to the cent.
  // Dry run by default; --apply writes through writerDbUrl, one audit row per org. org_creo and the demo skipped.
  "money1-cents-repair",
  // SAFE-2: unsent thank-you drafts whose "That makes N gifts" counts later gifts get the right count (or lose the sentence).
  // Dry run by default; --apply/--undo write through writerDbUrl, one audit row per org. org_creo and the demo skipped.
  "safe2-thankyou-counts",
  // HONEST-3: notes on open quiet-connection tasks whether anyone is emailed; with --prefs, turns
  // connection alerts on for each org's first admin. Dry run by default; --apply writes through
  // writerDbUrl, one audit row per org. org_creo skipped.
  "honest3-connection-alerts",
  // HONEST-4: retitles open quiet-connection tasks to the day they went quiet, and marks status-page
  // checks "unknown" where no real connection was measured. Dry run by default; --apply writes through
  // writerDbUrl, one audit row per org. org_creo skipped.
  "honest4-repair",
  // HONEST-8: status-page checks for the two sync lines stored "unknown" after the check passed (the 14-day quiet rule)
  // read "up" with the new sentence. Dry run by default; --apply writes through writerDbUrl. No org row is touched.
  "honest8-repair",
  // HONEST-9: status-page checks HONEST-8 stored "up" for a quiet sync read "quiet"; lists "unknown" connections rows
  // and open thank-you drafts for gifts over a year older than the draft. Dry run by default; --apply relabels the
  // checks only, through writerDbUrl. No org row is touched. org_creo and the demo left out of the list.
  "honest9-repair",
  // HONEST-10: status-page checks stored "unknown" for Other connection syncs while the sync passed read "quiet" (from
  // the sync's run log); with --stripe, Stripe gift sync checks failed only by a gift a person removed read "up". Dry
  // run by default; --apply writes through writerDbUrl. Only status_checks rows are touched; no org row.
  "honest10-repair",
  // MONEY-2: stamps emptied postings undone, restates unsent drafts still naming a refunded gift's gross, re-dates thank-you
  // steps due before their gift; lists system-door gifts with no audit row and imported pledges due Dec 31. Dry run by
  // default; --apply writes parts 1 to 3 through writerDbUrl. org_creo and the demo left out.
  "money2-repair",
  // MONEY-3, FIX-130: types gifts stored "cash" by the way they were paid (server/money/giftTypeStored.js). Dry run by default;
  // --apply writes through writerDbUrl. org_creo and the demo left out (the demo's seed writes the right types).
  "money3-card-type-repair",
  // MONEY-3: writes the audit rows MONEY-3 writes for a door's gift (findable by the donor's name and the gift's
  // reference) and the person a door created, and one-gift postings for online gifts on the books in no posting, for
  // what came in before. Dry run by default; --apply INSERTs through writerDbUrl. org_creo and demo orgs left out.
  "money3-audit-backfill",
  // MONEY-3 item 6: done thank-you tasks whose gift and draft still wait, open drafts naming a deleted gift, deceased
  // people with a draft waiting or Automatic emails on. Dry run by default; --apply writes through writerDbUrl,
  // stamped system:money3-thanks-repair. org_creo and the demo left out.
  "money3-thanks-repair",
  // FIX-137 item 5: merges that lost a do not call or a never send automatic email. Read only by default (the session is set
  // read-only); --apply writes only those marks through writerDbUrl, stamped system:fix137. org_creo and the demo left out.
  "fix137-marks-lost-in-merges",
  // FIX-146: marks people who pressed unsubscribe before the link marked the person; --apply (and --moved) writes only that
  // mark through writerDbUrl, stamped system:fix146. org_creo and the demo left out.
  "fix146-unsubscribed-then-moved",
  // FIX-153: do not ask for money on people whose imported "Do Not Solicit" was stored as Do not contact, and the mark a kept
  // field names. Read only by default (the session is set read-only); --apply only adds marks, through writerDbUrl, stamped
  // system:fix153-repair. org_creo and the demo left out.
  "fix153-do-not-repair",
  // HONEST-12 item 4: drafts Mark not thanked brought back while their thank-you task stayed done; --apply opens the
  // task or step again. Dry run by default; --apply writes through writerDbUrl, stamped system:honest12-thanks-repair.
  // org_creo and the demo left out.
  "honest12-thanks-repair",
  // MONEY-5: gives each peer-to-peer page with no campaign its campaigns row (server/give/p2pCampaign.js) and attributes
  // the page's unattributed gifts to it; lists one-fund gifts whose ledger stamp names another fund. Dry run by default;
  // --apply writes part 1 through writerDbUrl, stamped system:money5-repair. org_creo and the demo left out.
  "money5-repair",
  // FIX-62: gifts saved just before a deadlock since 8 Dec, with no ledger row and no timeline line; --apply writes both,
  // stamped system:fix62-half-saved-gifts. Dry run by default; writes through writerDbUrl. org_creo and the demo left out.
  "fix62-half-saved-gifts",
  // ORG-1: turns on the background-work switch for staging's walk org if its Kind would not keep it running, one audit row;
  // reads org_creo and the demos' Kind and never writes them. Dry run by default; --apply writes through writerDbUrl.
  "org1-settings",
  // THREAD-4: sets staging's walk org to Kind Fixture, so no morning email goes from it; one org, one audit row. Dry run by
  // default; --apply writes through writerDbUrl.
  "thread4-walk-kind",
  // HONOR-1: marks people deceased or Do not contact as their imported note (from before HONOR-1) says. Dry run by
  // default; --apply writes through writerDbUrl, one audit row per org. org_creo and the demo skipped.
  "honor1-repair",
  // ORDER-5: lists ORDER-4 accounts that never chose a password and, with --apply, sets first_password_due so /setup
  // asks. Dry run by default; --apply writes through writerDbUrl. org_creo skipped.
  "order5-repair",
  // HONEST-7: lists the staging walk's own leftover gifts and gifts an undone import left; --apply removes the walk's
  // through the app (DELETE /gifts/:id as the walk account), BASE through writerBase, staging or local only.
  "honest7-walk-gifts",
  // FLOWS-16: rewrites Atlas proposal lines that said "Saved 0 things." to "Nothing was saved.". Dry run by
  // default; --apply writes through writerDbUrl, one audit row per org. org_creo skipped.
  "flows16-saved-zero",
  // GRANTS-FIX: links grants that carry only a typed funder name. Dry run by
  // default; --apply writes through writerDbUrl, links only, one audit row each.
  "grants-link-funders",
  // GIFTS-1: one payment gift per grant for its typed Received less its recorded
  // payments, through recordGift. Dry run by default; --apply writes through writerDbUrl.
  "gifts1-grant-received",
  // MONEY-4: records the award (a pledge on the funder) for grants at an award stage with
  // no award row, and turns typed Received into its first payment. Dry run by default;
  // --apply writes through writerDbUrl, through the app's own pledge and gift writers.
  "money4-grant-awards",
  // MOPUP-1: removes the old whole-award income rows (source='grant', no
  // gift_id). Dry run by default; --apply writes through writerDbUrl, one audit row per org.
  "mopup1-award-stamps",
  // TRUTH-3: stores unsent drafts with figure keys. Dry run by default; --apply
  // writes through writerDbUrl, one audit row per org; --undo puts words back.
  "truth3-rerender-drafts",
  // ATLAS-8: puts the question back on Atlas lines written before atlas_actions.question.
  // Dry run by default; --apply writes through writerDbUrl.
  "atlas8-backfill-question",
  "atlas10-close-already-volunteer",
  // POLISH-12: turns orgs.top100_enabled on for orgs that already use the Top 100.
  // Dry run (reads only) by default; --apply writes through writerDbUrl.
  "polish12-top100-keep",
  // POLISH-14: counts the orgs whose viewers still export by the old default; --apply
  // (Jonathan's decision) turns it off for them. Dry run by default; --apply writes through writerDbUrl.
  "polish14-viewer-exports",
  "dedupe-finance-gift-stamps",
   "fix-build54-demo-photos",
  "fix-demo-finance-ledger",  "load-irs-ein-registry",
  // FIX-22: fills irs_bmf (the IRS EO BMF) straight into the database.
  "load-irs-bmf",
  "migrate-build51-theme-assets", "migrate-build51b-impact-photos",
  "migrate-plans-core-team", "restore-asset", "seed-build45-asks",
  "seed-build45-portal-demo",
  // CKRH-1 — provisions ONE REAL CUSTOMER's org (Central Kentucky Riding for
  // Hope). It writes no donors and no sample data, but it creates an org, a
  // login and three funds, so it is a writer and is guarded like one: creating
  // a real customer's account off a mistyped BASE is precisely the accident
  // this guard exists to prevent.
  "ckrh-provision",
  // BUILD-86 Part B — the demo org's own words.
  "seed-build86-vocabulary",
  "seed-build50-demo", "seed-build54-demo", "seed-creo-goals",
  "seed-fundraising-demo",
   "build59-install-demo-images",
  // BUILD-88a A.1 — the gift de-duplicator. DELETES rows, so it is a writer:
  // dry run by default, --apply to act, and the guard is the only way it can
  // reach a remote database.
  "build88a-dedupe-gifts",
  // TRASH-1 — staging's walkers' trash, purged through purgePeople. Dry run by default, --apply to act;
  // --staging, STEWARD_ENV=staging, writerBase and /health's database must all agree it is staging.
  "staging-trash-tidy",
  "staging-donor-links",
];

// Writes data but HARD-REFUSES any non-loopback target outright (stricter
// than the guard — these are load/e2e fixtures that must never see prod).
const SELF_REFUSING = [
  // FUNDRAISING-2 — the Fundraising walk org (real-shaped files) and its screenshots, on the LOCAL stack.
      // SWEEP-2 — the Donors, Data health and imports walk org (real-shaped files), on the LOCAL stack.
  "sweep2-walk-org",
  // SPLIT-5 — imports every fixture into two LOCAL servers (main's and the branch's) and compares them, and the
  // preload that gives both servers the same random ids.
  "split5-import-diff", "split5-same-ids",
  // SPLIT-7 — runs the suites that send a webhook or a billing request on main and on the branch, on LOCAL databases,
  // and compares what each request did; the recorder is the preload that writes it down.
  "split7-replay", "split7-record",
  // BUILD-75 B.1 — the route-inventory walker. BOOTS server.js (schema init
  // runs), so it hard-refuses any non-loopback DATABASE_URL outright.
  "build75-route-inventory", "seed-loadtest",
  // SPLIT-1 — the route diff boots server.js twice the same way, and refuses the same way.
  "route-diff",  "build58-stripe-drill",
  // BUILD-76 — the drift-vs-real-Stripe drill: same rig as build58's (scratch
  // server on :5621 + `stripe listen`), refuses any non-loopback BASE.
  "build76-drift-drill",
  // BUILD-99 (major gifts) Part 4 — the prospect-brief drill. Calls the REAL
  // model with rows taken off a real org through the real route (a hand-built
  // fixture would be drilling the drill, not the product), and writes nothing of
  // its own. Refuses a non-loopback BASE and refuses to run with NODE_ENV
  // production; the one row it causes is the agent_run the route itself logs.
  "build99-brief-drill",
  // BUILD-99 (major gifts) — the end-of-build walk. Writes through the real
  // routes on a loopback stack, so it refuses a non-loopback BASE outright;
  // there is no read-only mode for a walk whose point is that the writes land.
  "build99-walk",
  // BUILD-89 — the demo file. WRITES 1,000 donors and their giving through the
  // API; loopback by default, and a non-loopback BASE needs
  // --i-know-this-is-prod, because seeding the demo org IS a prod write.
  "build89-demo-seed",
  // FIX-55 — the import walk and the preview timings. Each seeds its own org on
  // the LOCAL stack and refuses a non-loopback API or database outright.
  "import-walk"];

// Loopback is HARDCODED (no BASE env at all) — cannot reach a remote host.
const LOOPBACK_HARDCODED = [
];

// Read-only against whatever BASE points at (may default to prod): their only
// write-shaped call is POST /auth/login. Verified below, not just trusted.
const PROD_READONLY = [
  // DONOR-2: lists pages and events whose config would not map to layers (org and page ids only); one READ ONLY transaction, no write mode.
  "donor2-layer-map",
  // CAMPAIGN-2: lists untouched twin drafts "Start a campaign from this" made in silence, and unsent campaigns on an old capacity tier; READ ONLY session, no --apply.
  "campaign2-old-rows",
  // HOUSEHOLD-1: lists, per org, merges that look like a couple and whether each can still be split; SELECTs only, no --apply.
  "household1-merged-couples",
  // LIST-6: lists, per org and person, saved view names held twice or more; one READ ONLY transaction, no write mode.
  "list6-duplicate-views",
  // RECEIPTS-1: counts receipts that printed the org's address in the donor block, and in-kind receipts with an AMOUNT; SELECTs only, no --apply.
  "receipts1-org-address-receipts",
  // NUMBERS-7: lists, per org, the people the one lapse answer moves (ids and counts by shape); one READ ONLY session, no --apply.
  "numbers7-lapse-why",
  // NUMBERS-9: lists letters marked sent whose printed deductible was one gift's, not the total (ids and figures, no names); READ ONLY session, no --apply.
  "numbers9-letter-deductible",
  // NUMBERS-10: lists open thank-you drafts that say a day's gifts as one gift (ids and amounts, no names); READ ONLY session, no --apply.
  "numbers10-merged-drafts",
  // SAFE-3: lists unsent thank-you drafts for anonymous gifts written before the private sentence (ids only); READ ONLY session, no --apply.
  "safe3-anonymous-drafts",
  // SAFE-4: lists current memberships whose paying gift was deleted and open thank-you tasks on gifts refunded in full (ids only); READ ONLY session, no --apply.
  "safe4-leftovers",
  // FLOWS-18: lists saved drafts and email templates still naming a field the block engine can't fill; SELECTs only, no --apply.
  "flows18-starter-tags",
  // FLOWS-15: lists saved Atlas answers whose count is money, and unsent campaigns that now leave never-givers out; READ ONLY session, no --apply.
  "flows15-old-rows",
  // FLOWS-12: lists erased people still linked to a household or an officer; one READ ONLY session, no --apply.
  "flows12-erased-links",
  // FLOWS-9: lists drafts claiming a missing video and gifts whose refunded-in-full mark disagrees; SELECTs only, no --apply.
  "flows9-old-rows",
  "flows11-old-rows",
  // FLOWS-7: lists saved groups still on the old "Volunteers who have never given" rule, per org; SELECTs only, no --apply.
  "flows7-starter-volunteers",
  // INTEGRITY-3: where is a person (by name, one org): ids and states only, one READ ONLY transaction, no --apply.
  "integrity3-find-person",
  // INTEGRITY-3: counts, by org, people sent back to the trash on a new row instead of their own; READ ONLY, no --apply.
  "integrity3-trash-rows",
  // DONOR-4: lists, by org, live pages and events that never chose a look and move onto the one form on Ship; ids and kinds only, one READ ONLY transaction, no --apply.
  "donor4-pages-that-move",
  // BILL-1: each org's next charge, Steward beside Stripe; a READ ONLY session, Stripe reads only, no --apply.
  "bill1-next-charges",
  // HOTFIX-FEE: counts gifts that carried a covered fee since the Ship; counts and totals only, in a read-only session.
  "hotfix-fee-count-readonly",
  // FIX-100: prints a database's layout from its catalog, in a READ ONLY transaction; no row of anyone's, no --apply.
  "schema-layout-readonly",
  // ASKS-1: lists sheet imports that kept an auction sheet's columns as custom fields; SELECTs only, no --apply.
  "asks1-auction-sheets-readonly",
  // PRICING-2: every org's plan today and its band under the new prices, by id; one READ ONLY session, SELECT only, no --apply.
  "pricing2-census-readonly",
  // IMPORT-11: counts gifts over $100,000,000 by org; one READ ONLY session, SELECT only, no --apply.
  "import11-over-cap",
  // IMPORT-13: counts, by org, possible repeated gifts in one import, undated gifts with words in the date, workbooks whose pledges wrote nothing; READ ONLY, no --apply.
  "import13-gauntlet-rows",
  // IMPORT-14: counts, by org, funds an import made that hold nothing else and people restored after an undo with no gifts; READ ONLY, no --apply.
  "import14-funds-and-restores-readonly",
  // TYPES-1: counts, by org, rows stored before TYPES-1 that break its type rules, and sheet imports whose refunds were set aside; READ ONLY, no --apply.
  "types1-census-readonly",
  // AUDIT-3: counts, by org, tasks the old unfinished-gift sweep voided out of sight and system-opened tasks with no audit row; READ ONLY, no --apply.
  "audit3-voided-by-jobs-readonly",
  // FIX-82: lists, by org, live pages that offer or name a fund with no public name (the dry run before donors stop seeing them); READ ONLY, no --apply.
  "fix82-fund-names-readonly",
  // FIX-135: which campaigns are set to go that no admin may have said yes to. SELECT only, on a read-only session.
  "fix135-scheduled-without-admin-readonly",
  // FIX-181: how many scheduled emails go to a group, per organization; ids and counts, one READ ONLY transaction, no --apply.
  "fix181-scheduled-to-groups-readonly",
  "fix85-suggestions-readonly",
  // FIX-180: counts, by org, IRA, fund and workplace gifts and the papers standing for people who have one; one READ ONLY transaction, no --apply.
  "fix180-count-readonly",
  // FIX-255: lists, by org, bank deposits half saved or recorded twice; ids, dates and counts, READ ONLY, no --apply.
  "fix255-half-deposits-readonly",
  // FIX-270: counts, by org, journeys, sequences, installments, pledges and memberships a gift that is gone left behind; ids and counts, READ ONLY, no --apply.
  "fix270-gone-gifts-readonly",
  // FIX-282: lists, by org, gifts that waited and never got a thank-you draft; ids and dates, one READ ONLY transaction, no --apply.
  "fix282-missed-thanks-readonly",
  // FIX-97: lists, by org, gifts saved and never finished (no ledger line, no timeline line, an open pledge, no receipt, no ticket
  // or membership); counts, dollars and ids, one READ ONLY transaction, no --apply.
  "fix97-unfinished-gifts-readonly",
  // FIX-167: counts, by org, people sent a sequence email twice or from another track; READ ONLY session, no --apply.
  "fix167-sequence-doubles-readonly",
  // FIX-308: counts, by org, emails that went to one person twice within ten seconds; ids, counts and days, READ ONLY session, no --apply.
  "fix308-doubles-readonly",
  // FIX-258: counts journeys a server stop left half moved; counts only, one READ ONLY transaction, no --apply.
  "fix258-half-moved-readonly",
  // FIX-163: lists, by org, imports that hold more gifts than their file brought in, and counts "Two gifts" answers from before the fix; ids and counts, READ ONLY session, no --apply.
  "fix163-doubled-import-gifts-readonly",
  // FIX-237: lists, by org, spreadsheets called "Not imported" though they are in; ids, dates and counts, READ ONLY session, no --apply.
  "fix237-said-not-imported-readonly",
  // FIX-301: lists gifts of stock or goods whose thank-you draft still waits; ids and days, one READ ONLY transaction, no --apply.
  "fix301-property-drafts-readonly",
  // FIX-247: lists, by org, one-tap gifts with another online gift from the same person within an hour; ids, amounts and times, one READ ONLY transaction, no --apply.
  "fix247-one-tap-pairs-readonly",
  // FIX-93: counts, by org, online gifts and running plans that landed on a person already in the Trash; READ ONLY session, no --apply.
  "fix93-gifts-in-trash-readonly",
  // FIX-161: counts people in the Trash with a plan that can still charge and, with --stripe, lists plans Steward has no row of; ids,
  // dollars and dates, READ ONLY session, Stripe only listed, no --apply.
  "fix161-lost-plans-readonly",
  // FIX-208: lists, by org, the email tools connected, and counts people Steward emailed after the day they unsubscribed there; ids and
  // counts, READ ONLY session, no --apply.
  "fix208-emailed-after-stopping-readonly",
  // FIX-209: counts, by org, people and gifts a "Not a gift" group left half saved; ids, counts and dollars, READ ONLY session, no --apply.
  "fix209-half-saved-groups-readonly",
  // FIX-299: published pages holding blocks donors haven't seen, by org and page id. One READ ONLY transaction, no write path.
  "fix299-blocks-count-readonly",
  // FIX-264: counts, by org, gifts left with one fund line; ids and counts, READ ONLY session, no --apply.
  "fix264-one-line-splits-readonly",
  "fix170-gone-funds-readonly",
  "fix124-gifts-by-name-readonly",
  // FIX-156: counts, by org, gifts a tax letter's mark made read as thanked; ids, counts and dollars, only SELECTs, no --apply.
  "fix156-letter-marks",
  // FIX-162: lists Stripe accounts no org has, and orgs nobody can sign in to, with plans that can still charge; ids, dollars and dates,
  // READ ONLY session, Stripe only listed, no --apply.
  "fix162-orphan-accounts-readonly",
  // FIX-199: asks Stripe about each plan Steward calls canceled and counts the ones it could still charge; plan ids only, READ ONLY session, Stripe only read, no --apply.
  "fix199-stopped-plans-readonly",
  // FIX-226: lists, by org, who has no whole chart of accounts or no general fund; ids, kinds and counts, one READ ONLY transaction, no --apply.
  "fix226-charts-readonly",
  // FIX-235: asks Stripe about each paused or running plan, and lists the paused ones it still tries, the ones only it calls paused, and card changes that may have charged one; plan ids only, READ ONLY session, Stripe only read, no --apply.
  "fix235-paused-plans-readonly",
  // FIX-214: SELECT inside a read-only session, and Stripe's lists only. Ids, amounts and dates; no --apply exists.
  "fix214-second-subscriptions-readonly",
  // FIX-236: people whose Lifetime showed too high, and past merges to look at; organization ids and counts, in one READ ONLY transaction.
  "fix236-old-totals-readonly",
  // FIX-113: re-reads 180 days from every connected giving source and counts payments Steward doesn't hold; provider ids, counts and dollars, READ ONLY session, no --apply.
  "fix113-missed-payments-readonly",
  // FIX-312: lists, by org, receipts and statements still in force whose PDF spells a name or address in other letters; paper numbers only, one READ ONLY transaction, no --apply.
  "fix312-misspelled-papers-readonly",
  // FIX-205: counts, by org, refunds that may be written down twice; counts and (with --ids) gift ids, one READ ONLY transaction, no --apply.
  "fix205-doubled-refunds-readonly",
  "fix207-disputes-readonly",
  // FIX-261: counts, by org, the people Drift stops or starts listing once a refund, a returned gift and a credit row are no gifts; counts only, READ ONLY session, no --apply.
  "fix261-who-moves-readonly",
  // FIX-204: reads every connected giving source's payments again and counts gifts saved a day out; provider ids, counts and dollars, READ ONLY session, no --apply.
  "fix204-evening-gifts-readonly",
  // FIX-222: lists, by org, saves that moved a campaign email's time by the hours between two time zones; ids, times and a status, one READ ONLY transaction, no --apply.
  "fix222-moved-times-readonly",
  // FIX-277: counts, by org, emails, letters and receipts with a name field left unfilled; ids and counts, READ ONLY session, no --apply.
  "fix277-unfilled-readonly",
  // FIX-210: counts, by org and import, file gifts that could be saved a day late; ids, counts and dollars, READ ONLY session, no --apply.
  "fix210-file-gifts-readonly",
  // FIX-212: lists, by org, gifts whose amount or day differs from their line in the books; ids, days and dollars, READ ONLY session, no --apply.
  "fix212-gift-and-books-readonly",
  // FIX-268: lists, by org and import, imported gifts that may be a credit counted as money; ids, counts and dollars, READ ONLY session, no --apply.
  "fix268-credits-readonly",
  // FIX-269: lists, by org, open pledges an imported gift looks to have paid, and pledges paid by a gift from before them; ids, days and dollars, READ ONLY session, no --apply.
  "fix269-unpaid-pledges-readonly",
  // FIX-242: lists, by org, meetings whose note names an amount the person has no pledge or gift of, and counts open pledges with no payments; ids, dates and amounts, one READ ONLY transaction, no --apply.
  "fix242-meetings-readonly",
  "fix243-old-years-readonly",
  // FIX-246: lists, by org, open pledges due on the day of the meeting they were written up after; ids and dates, one READ ONLY transaction, no --apply.
  "fix246-meeting-due-readonly",
  // FIX-285: counts, by org, people whose thank-you step a meeting or an email marked done while their gift still waits; counts only, one READ ONLY transaction, no --apply.
  "fix285-thanks-readonly",
  // FIX-271: counts, by org, ZIPs that are the person's own box or unit number and names like "J.r. Smith"; READ ONLY transaction, no --apply.
  "fix271-counts-readonly",
  // FIX-104: counts, by org and mark, live people added again after they were deleted without the do-not marks their old record has; READ ONLY session, no --apply.
  "fix104-lost-marks-readonly",
  // FIX-165: lists, by org and page id, giving pages whose fund Settings and the page editor undid for each other, with gift counts and dollars; READ ONLY session, no --apply.
  "fix165-lost-page-funds-readonly",
  // FIX-144: lists, by org, the record ids of people an import marked deceased from a note about somebody else or one row for two people; no names, READ ONLY session, no --apply.
  "fix144-marked-by-mistake-readonly",
  // FIX-238: lists, by org, who has a letter of its own and none marked as the usual one, with how many letter downloads since; ids and counts, READ ONLY transaction, no --apply.
  "fix238-standard-letters-readonly",
  // FIX-262: counts year-end statements a run withdrew while the person was in the Trash; counts only, READ ONLY transaction, no --apply.
  "fix262-withdrawn-in-trash-readonly",
  // FIX-302: counts, by org, people marked deceased whose monthly or yearly card gift still runs; ids only, READ ONLY transaction, no --apply.
  "fix302-still-charging-readonly",
  // FIX-309: counts, by org, open thank-you steps and tasks whose gift is gone; ids and counts, READ ONLY transaction, no --apply.
  "fix309-steps-without-gifts-readonly",
  // FIX-323: counts, by org, payments through links Steward made that are no gift, and where each stands; ids, counts, dollars and days, READ ONLY session, Stripe only listed, no --apply.
  "fix323-link-payments-readonly",
  // FIX-91: counts, for one org, imported pledges due on or before the day they were imported; counts only, READ ONLY session, no --apply.
  "fix91-pledge-due-readonly",
  // ATLAS-21: Atlas yeses near a no on the same card, cards that wrote twice, undone lines whose record stayed; ids only, READ ONLY, no --apply.
  "atlas21-negative-writes-readonly",
  // FIX-152: lists, by record id, people an import joined because they shared an email; no names, READ ONLY session, no --apply.
  "fix152-joined-readonly",
  // FIX-294: lists, by org and record id, merges whose two names carried different titles or suffixes; no names, READ ONLY session, no --apply.
  "fix294-joined-readonly",
  // FIX-273: counts, by org, open "did not arrive" steps whose gift has come in since; no names, no amounts, READ ONLY session, no --apply.
  "fix273-late-steps-readonly",
  // FIX-307: lists, by org and record id, merges whose two first or middle names may be two people's; no names, READ ONLY session, no --apply.
  "fix307-joined-readonly",
  // FIX-227: counts, by org, split gifts with a refund, split gifts lowered by Stripe, and refunds left behind by a moved gift; no names, no amounts, READ ONLY transaction, no --apply.
  "fix227-split-refunds-readonly",
  // FIX-249: counts, by org, refunds on another person than their gift, gifts on a merged-away record, and totals that differ after a merge; READ ONLY, no --apply.
  "fix249-merged-gifts-readonly",
  // FIX-213, FIX-215: count, by org, soft credits and public totals that still held money given back; one READ ONLY transaction each, no --apply.
  "fix213-soft-credits-readonly",
  "fix215-public-totals-readonly",
  // FIX-251: counts, by org, what was saved on somebody after they were merged away or put in the Trash, and merges whose Undo would fail; READ ONLY, no --apply.
  "fix251-saved-on-merged-readonly",
  // FIX-275: counts, by org, merges undone out of order before the fix, and edits an Undo lost; no names, no amounts, READ ONLY transaction, no --apply.
  "fix275-merges-undone-readonly",
  // HONOR-1: counts, by org, people an imported note calls deceased or do not contact who are not flagged, soft credits set aside, undone imports with no gift ID record; READ ONLY, no --apply.
  "honor1-census-readonly",
  // MONEY-1: counts, by org, gifts stored as a whole dollar whose receipt, note or Atlas sentence shows cents, and imports whose file had cents; READ ONLY, no --apply.
  "money1-cents-census-readonly",
  // FLOWS-4: counts stale "Missed you" drafts, tasks on archived events, hours and meeting notes saved twice; SELECTs only, no --apply.
  "flows4-volunteer-rows",
  // FLOWS-3: counts people in Draft/Paused journeys and early dated first steps; SELECTs only, no --apply.
  "flows3-journey-starts",
  // PLEDGES-3: lists old pledge flags, drifted receipts and grants awarded with no award row; SELECTs only, no --apply.
  "pledges3-old-rows",
  // MONEY-4: lists orgs whose giving-page EIN copy differed from Settings; SELECTs only, no --apply.
  "money4-ein-copies",
  // TOUCH-1: lists touches logged as a call whose words say a note, card, gift or text; one READ ONLY transaction, no --apply.
  "touch1-calls-that-were-notes-readonly",
  // ATLAS-5: lists reminders saved on the late weekday and notes saved short; SELECTs only, no --apply.
  "atlas5-old-rows",
  // FLOWS-5: lists open thank-you tasks that duplicate another for the same gift; SELECTs only, no --apply.
  "flows5-dup-thanks",
  // HONEST-6: counts, by org, Atlas lines still waiting on an amount the pre-MONEY-1 reader cut short; READ ONLY, no --apply.
  "honest6-misread-atlas-readonly",
  // FLOWS-6: lists Done follow-up twins and steps opened on a log with no next step; SELECTs only, no --apply.
  "flows6-log-twins",
  // FLOWS-8: lists pages still carrying the two old stock-photo alt sentences; SELECTs only, no --apply.
  "flows8-stock-alts",
  // FLOWS-10: lists steps a stop left reading Done, and steps still pending under a stopped journey; SELECTs only, no --apply.
  "flows10-stopped-steps",
  // TRUTH-6: lists receipts on $0 gifts and future-dated gifts not marked scheduled; SELECTs only, no --apply (it prints an UPDATE for Jonathan, never runs one).
  "truth6-zero-receipts",
  // ATLAS-10: lists drafts waiting for review that claim a video, a call or a visit the record can't show; SELECTs only, never edits a draft.
  "atlas10-draft-claims",
  // LEDGER-1: lists unsent thank-you drafts whose stored words name a gift's old amount or date; SELECTs only, never edits.
  "ledger1-stale-gift-text",
  // ATLAS-10: lists gifts and ledger rows of exactly one cent, with who wrote them; SELECTs only.
  "atlas10-penny-rows",
  // ATLAS-15: lists gifts recorded from an Atlas suggestion without the cents in her words; SELECTs only, ids and amounts.
  "atlas15-dropped-cents",
  // ATLAS-17: lists records with no kind that the one organization rule counts by name; SELECTs only, ids only.
  "atlas17-org-kind",
  // MAIL-1: what each org's mail would do, in a READ ONLY transaction, counts and org names only.
  "mail-preflight",
  // NUMBERS-1: checks an org's numbers against its gifts; SELECTs only, counts-only with --counts.
  "check-numbers",
  // NUMBERS-6: after the battery, checkOrg (narrow) on the orgs a CI shard's suites made.
  // SELECTs only, and it refuses any DATABASE_URL that is not localhost/127.0.0.1.
  "after-battery-numbers",
         "check-webhook-subscriptions",
  // INT-PROD-1: one PayPal token POST, then GET-only Transaction Search; counts and totals only.
  "verify-paypal",
  "consistency-audit",    // BUILD-73 Part 4 — the landing page was rebuilt, and FIVE scripts that
  // policed the old one were consolidated into this one:
  //   landing-funnel-verify · landing-hero-verify · landing-crispness-prod
  //   landing-image-verify  · landing-motion-verify
  // Their honesty gates (no fabricated proof, the FEP attribution, no
  // competitor cited as authority, no "keep 100%" overclaim), their CLS and
  // no-auto-popup checks, and their measured-contrast checks all live here.
  // What did NOT survive is the raster-vs-DOM product-shot policing: the
  // rebuilt page has no product screenshots, so that subject is gone rather
  // than unwatched. See audit/BUILD-73-FINDINGS.md.
  "landing-prod-verify",
  // BUILD-78 — the independent EAV→JSONB migration reconciliation. Connects to
  // the DB directly and issues ONLY SELECTs (no INSERT/UPDATE/DELETE, no write
  // HTTP); safe to run read-only against prod to certify zero-loss from the
  // SURVIVING legacy tables, which the migration never drops.
     "screenshot-matrix", "topbar-verify", "status",
  // BUILD-72 Step A — the cents measurement. READ-ONLY by construction: it
  // opens a READ ONLY transaction, issues only SELECTs, and ROLLBACKs. It
  // verifies identity (product + database) before the connection is used.
  "build72-cents-audit",
  // BUILD-73 Part 1 — the production cents audit. Same construction as its
  // BUILD-72 predecessor (READ ONLY transaction, SELECTs only, ROLLBACK,
  // identity verified before use), plus a read-only Stripe cross-check
  // (paymentIntents.retrieve) that turns bucket-1 candidates into proven drift.
  "build73-cents-audit",
  // BUILD-75 Phase 0 — the receipt-numbering + digest-dedup audits. Same
  // construction as the cents audits (SELECTs only, identity verified via
  // /health + current_database() before the connection is used for anything,
  // --i-know-this-is-prod required for a remote target). Never writes.
  "build75-phase0-audit",
  // BUILD-73 Part 2 — a pure SOURCE scan (reads server.js/db.js off disk and
  // finds any money value rounded to a whole dollar). No server, no database,
  // no network. Run BY tests/money-cents.test.js so the enumeration cannot drift.
  "build73-money-audit",
  // BUILD-97 Part 2 — the numeric census. A pure SOURCE scan: reads the
  // client's active surfaces off disk and counts the places a number is drawn
  // for a person to read. No server, no database, no network. Run BY
  // tests/build97-numbers.test.js so the enumeration cannot drift away from
  // audit/BUILD-97-NUMBER-CENSUS.md.
  "build97-number-census",
  // BUILD-96 Part 6 — the TDZ scan. A pure SOURCE scan: reads client/src and
  // shared off disk and reports `const`/`let`/`class` read before its own
  // declaration. No server, no database, no network. Exits 1 on a
  // self-reference (always a bug); the noisier read-above-declaration shape is
  // behind --all because it needs human triage.
  "tdz-scan",
  // SENDS-2 — the send plan scan. A pure SOURCE scan (server, routes, shared, client/src) for a loop
  // that mints staff confirms outside a send plan. No server, no database, no network. Exits 1 on a finding.
  "send-plan-scan",
  // DEFINE-1 — the population ids guard. A pure SOURCE scan (client/src, server, routes, groups.js,
  // shared/audiences.js) for a population id the registry does not have, a surface that stopped reading
  // it, or a new population word beside a count. No server, no database, no network. --write-baseline
  // rewrites its own baseline JSON beside it, nothing else. Exits 1 on a finding.
  "population-ids",
  // RULES-1 — the served hours scan and the Donor label scan. Pure SOURCE scans (app code; client/src)
  // for an hours sum without SERVED and a Donor label drawn from stored roles. No server, no database,
  // no network, no writes. Exit 1 on a finding.
  "donor-label-scan",
  // GUARD-1 — the unwired-controls scan, and arch-check's module for it. A pure SOURCE scan (client/src
  // .jsx) for a <button> or <a> with no behaviour. No server, no database, no network, no writes.
  "unwired-controls",
  // HOUSE-2 — the silent-downloads scan and arch-check's module for it: a pure SOURCE scan of client/src.
  "silent-downloads",
  // FIX-71 — arch-check's live-reads module: a pure SOURCE scan of client/src for a list or count that does not listen.
  // No server, no database, no network, no writes.
  "live-reads",
  // FIX-66 — arch-check's counts-rule module: a pure SOURCE scan of server/ and shared/ for a gift sum that reads
  // none of shared/numbers/countsInTotals.js. No server, no database, no network, no writes.
  "countsRule",
  "rawAmountInput",
  // FIX-139 — arch-check's gift-gate module: a pure SOURCE scan of server/ and routes/ for a door that asks "is this gift
  // already here?" outside the gate. No server, no database, no network, no writes.
  "giftGateRule",
  // FIX-185 — arch-check's donor-send-names module: a pure SOURCE scan of server/, routes/ and shared/ for a donor email
  // that doesn't say whose it is. No server, no database, no network, no writes.
  "donorSendNames",
  // GATE-1 — every sentence in docs/INVARIANTS.md has a guard, and every fixed fleet ID has its test.
  // Reads docs/ and tests/ only. No server, no database, no network, no writes. Exit 1 on a finding.
  "invariants-check",
  // FIX-3 C — is there a real person in the demo? READ ONLY transaction,
  // SELECTs only, ROLLBACK; a remote DATABASE_URL needs --i-know-this-is-prod
  // and the /health identity match. Prints the offending rows, exits 1.
  "demo-real-people-check",
  // FRESH-5 item 3 — counts, per org, the people Lapsed on the list and Current on the profile. SELECTs
  // only, no --apply, no BASE, no network; the nightly sweep is what moves them.
  "fresh5-stuck-lapsed",
];

// Browser-driving captures: default loopback; any writes ride the logged-in
// app UI (Playwright), not script-issued fetches. Loopback default asserted.
const LOOPBACK_CAPTURES = [
                               ];

// Out of scope for BASE/DB guarding, each for a stated reason.
const EXEMPT = {
  "photo-cuts": "PHOTO-1 — cuts Steward's own photos (assets/landscapes, assets/stock) into the sizes screens ask for and writes only repo files (assets/home-photos, assets/landscapes/mail, assets/stock/cuts, server/shared/photoCuts.json); --check writes nothing. No BASE, no DB, no network",
  "org-names": "ORG-1 — a pure SOURCE scan (app code) for a line that names one organization by id or slug. Reads only; no BASE, no DB, no network, no writes",
  "erased-name": "ERASE-2 — a pure SOURCE scan (server, routes, shared) for an erased person's stored name, or a query that names a person on a gift, hours or work row without asking if they were erased. No BASE, no DB, no network, no writes",
  "served-scan": "RULES-1 — a pure SOURCE scan (app code) for a SUM over volunteer_shifts.hours without SERVED. Its text names INSERT INTO only as a self-test fixture that must NOT be caught; no BASE, no DB, no network, no writes",
  "ack-read-scan": "THANKS-1 — a pure SOURCE scan for a read of gifts.acknowledgement_sent (the receipt's IRS mark) as \"thanked\"; it names UPDATE … SET only in its self-test fixture and opens no database, no server and no network",
  "undef-scan": "a pure SOURCE scan (server, routes, shared, middleware) for a name used and never defined, with the client's ESLint. It runs git ls-files and opens no database, no server and no network",
  "delete-scan": "TRASH-1 — a pure SOURCE scan (server, routes, the DDL) for an app.delete( that hard-deletes a money or person table without removal.js. Its text names DELETE FROM only as the pattern it looks for and in its self-test fixture; it opens no database, no server and no network",
  "stagingFounder": "ORDER-5 — a module, not a command: exports ensureFounder(q, email) and issueLink(q, url), called only by staging-seed.js, which resolves its target with writerBase --staging (refuses anything but staging). No require.main entry; reads no BASE, DATABASE_URL or network",
  "stagingWalkOrg": "FIX-68 — a module, not a command: exports dressWalkOrg(q, org) and tidyWalkTitles(q, org), called only by staging-seed.js, which resolves its target with writerBase --staging (refuses anything but staging).",
  "stagingLatePlan": "FIX-274 — a module, not a command: exports run({ q, base, org, env }), called only by staging-donor-links.js after every one of its refusals (writerBase --staging, the server says staging, the same database, a Stripe test key, a fixture organization). No require.main entry; reads no BASE or DATABASE_URL, and its network is the server it is handed and Stripe's test mode",
  "stagingStoppedAdd": "FIX-206 — a module, not a command: exports stoppedAdd({ q, api, token, org }), called only by staging-seed.js, which resolves its target with writerBase --staging (refuses anything but staging). No require.main entry; reads no BASE, DATABASE_URL or network",
  "stagingStoppedCampaign": "FIX-201 — a module, not a command: exports stoppedCampaign({ q, org }), called only by staging-seed.js, which resolves its target with writerBase --staging (refuses anything but staging). No require.main entry; reads no BASE, DATABASE_URL or network, and mails nobody",
  "stagingWalkerSeat": "FIX-92 — a module, not a command: exports seatWalker(q), called only by staging-seed.js, which resolves its target with writerBase --staging (refuses anything but staging). No require.main entry; reads no BASE, DATABASE_URL or network",
  "sales-staging-seed": "SALES-1 — a module, not a command: exports seedSales(q) and is called only by staging-seed.js, which resolves its target with writerBase --staging (refuses anything but staging). It has no require.main entry and reads no BASE, DATABASE_URL or network",
  "sales-staging-prospects": "SALES-2 — a module, not a command: exports seedProspects(q, owner) and is called only by sales-staging-seed.js (itself called only by staging-seed.js, which refuses anything but staging). No require.main entry; reads no BASE, DATABASE_URL or network",
  "stored-totals-guard": "NUMBERS-6 — a pure SOURCE scan for SQL that writes a person's stored totals outside shared/numbers/donorTotals.js. No BASE, no DB, no network, no writes",
  "history-index": "ARCH-1 — prints the index of docs/history/ from the files there. Reads only; no BASE, no DB, no network, no writes",
  "needs-jonathan": "ARCH-1 — prints what waits on Jonathan from docs/needs-jonathan/. Reads only; no BASE, no DB, no network, no writes",
  "root-ratchet": "HOUSE-1 — the root ratchet. Reads the tracked tree (git ls-files) and docs/architecture/baseline/root-js.json; --update rewrites only that baseline. No BASE, no DB, no network",
  "route-map": "HOUSE-1 — the route map. Reads the tracked source and writes only .generated/route-map.md (--check and --print write nothing). No BASE, no DB, no network",
  "products": "PRODUCTS-1 — the product map. Reads the tracked source and docs/architecture/products.json and writes only .generated/products.md (--check and --list write nothing). Its text names SQL only as the pattern it looks for. No BASE, no DB, no network",
  "stagingWalkPeople": "FIX-171 — a module, not a command: exports ensurePerson, practiceVolunteer, secondSeats and longIdle, called only by staging-seed.js and staging-walk.js. It writes only through the API it is handed, and each refuses by itself unless /health says env \"staging\" and the account is a walk account at home in its own organization (stage1-staging §8c). No require.main entry; reads no BASE, DATABASE_URL or network",
  "stagingWalkNeeds": "a module, not a command: exports walkNeeds, called only by staging-seed.js, which resolves its target with writerBase --staging, and practiceCampaign (FIX-171), which staging-walk.js calls too and which refuses anything but staging by itself. Opens no connection and has no main; it links only a Stripe TEST account",
  "staging-qbo": "QBO-2 — staging-seed.js's module for the walk org's QuickBooks. Opens no connection and has no main: it writes only through the query and the API the guarded seed hands it, and refuses any QuickBooks but Intuit's sandbox",
  "products-page": "PRODUCTS-1 — products.js's module for the text of .generated/products.md. Pure; reads the source, writes nothing. No BASE, no DB, no network",
  "schema-changes": "FIX-100 — refuses an edited, renamed or deleted database change. Reads the tree and git's copy of main (CI fetches that one commit), writes nothing; its text names SQL only as the pattern it looks for. No BASE, no DB",
  "arch-check": "ARCH-1 — the architecture ratchet. Reads the tracked tree (git ls-files) and its own baselines in docs/architecture/baseline/; --update rewrites only those baselines. No BASE, no DB, no network",
  "prod-ai-smoke": "HARDEN-1 — signs in to the prod demo and POSTs ONLY to /ask/preview and /agent/preview, both declared read-only in auditTrail.READ_ONLY_POSTS (nothing saved); checked below",
  "error-digest": "HARDEN-1 — reads Railway log lines (stdin or a file) and writes one markdown file under docs/errors/; no BASE, no DB, no app write",
  "local-preview": "serves client/dist and proxies vercel.json's rewrites to a LOOPBACK-ONLY API; refuses any non-loopback API and writes nothing",
  "stripe-live-prices": "writes to STRIPE, not the app (PRICING-1 bands); refuses a live key without --live and --live with a test key",
  "build95-cheque-drill": "BUILD-95 — the cheque-reading boundary drill: reads local image files, calls the Anthropic API directly and prints what came back. No BASE, no DATABASE_URL, no Steward server, no app write of any kind; it refuses to run under NODE_ENV=production",
  "capture1-make-fixtures": "CAPTURE-1: draws the fake check, slip and letter fixtures with sharp and pdfkit into tests/fixtures/capture1/; no BASE, no DATABASE_URL, no network, no app write",
  "audit-gate": "BUILD-75 B.6 — runs `npm audit --json` on the local package and compares against audit/npm-audit-allowlist.json; no BASE, no DB, no app writes",
  "semgrep-sql-check": "REDTEAM-2 — reads a Semgrep JSON file and scripts/ci/semgrep-sql-open.txt and compares them; no BASE, no DB, no network, no writes",
  // ── CHORE-2 — the sharded battery's four helpers. None of them has a BASE,
  // a DATABASE_URL or any notion of an app: they read a suite list, a plan, a
  // set of shard results and a timings file, and write files under audit/ and
  // a temp directory. The thing that DOES touch a database is tests/shard.sh,
  // which is a test file rather than a script, and it only ever creates and
  // drops `steward_shard_<n>` on the loopback scratch Postgres.
  "shard-plan": "CHORE-2 — pure scheduling: reads .generated/suite-timings.json and a list of suite NAMES, writes a plan JSON. No BASE, no DB, no network",
  "shard-report": "CHORE-2 — reads the shard result files a local run wrote and prints one summary; its only write is .generated/suite-timings.json. No BASE, no DB, no network",
  "flaky-list": "FLAKE-4 — CI-side: reads the shard result files and writes flaky.json and the PR comment body to the paths it is given (plus the step summary). No BASE, no DB, no network, no app calls",
  "late-check": "FIX-129 — the last steps of CI's `test` job on a pull request: asks GitHub (git, read-only) whether main moved, merges it into the runner's own checkout and runs the guards, page-budget and a few suites there on the runner's scratch Postgres through tests/run-all.sh. It pushes nothing and writes a report to a temp folder",
  "battery-nightly": "FIX-129 — the nightly: starts ci.yml on main twice (workflow_dispatch, which deploys nothing) and writes what they said to the --out file it is given. No BASE, no DB, no app call, no deploy secret",
  "flaky-week": "FLAKE-4 — the nightly: reads downloaded flaky.json files and prints the suites flaky 3+ times in 7 days; its only write is the --out markdown file it is given. No BASE, no DB, no network",
  "gate-verdict": "SIGNAL-1 — a pure function: given the shard results and their jobs, says whether the merge report is green. No BASE, no DB, no network, no writes",
  "merge-report": "SIGNAL-1 — CI-side: with --collect reads this run's attempts' jobs and shard artifacts through `gh` (read-only GitHub API) into the --history folder it is given; reads tests/quarantine.json; writes the report to the --md/--json paths and the step summary. No BASE, no DB, no app calls",
  "shard-combine": "CHORE-2 — CI-side: reads the shard artifacts and audit/suite-counts.json and decides whether the battery passed. Its only writes are that baseline file and (CI-2) .generated/suite-timings.json. No BASE, no DB, no app calls",
  "dist-for-shard": "CI-2 — copies a local client/dist and rewrites its loopback API origin to another shard's loopback API; both origins must be loopback and it writes only under .generated/. No BASE, no DB, no network",
  "dist-fresh": "FIX-60 item 6 — says whether client/dist was built from HEAD (and the uncommitted client edits) for a given loopback API; its only writes are the stamp file in client/dist and, with --rebuild, scripts/ops/build-local-dist.sh (loopback-only). No BASE, no DB, no network",
  "builder-access-check": "SECURE-3 item 5 — reads this process's environment variable NAMES (a value only to see whether it is a postgres URL to a remote host, never printed) and two config files in the home folder for a login's presence. No BASE, no DB, no network, no writes; checked below",
  "restore-drill": "SECURE-3 item 4 — Jonathan's restore drill. Boots server.js (so the copy's schema is migrated) against RESTORE_DATABASE_URL only after its own refusals: a non-loopback target needs --i-am-jonathan, a --project starting steward-restore-, a Supabase host whose ref is not prod's, and never a .env or a Railway shell; dry run by default. Its refusals are driven below",
  "board-import-walk": "DEVBOARD-1 — reads a local walk report (markdown) and, with --write, rewrites ops/board.json in the checkout. No BASE, no DB, no network",
  "board": "DEVBOARD-1 — adds, assigns or closes items in ops/board.json (dry run unless --write), reading a local build report for close. No BASE, no DB, no network",
  "deploy-turnstile": "FLAKE-1 — before a deploy job deploys, waits for older push-to-main runs' deploy job of the same name (GitHub Actions API, read-only) and compares this commit with the live one (git, and the live site's public build stamp). No BASE, no DB, no app call, no secret; writes only $GITHUB_OUTPUT and the step summary",
  "atlas-consistency": "ATLAS-28 — asks STAGING's walk org the same seven questions (POST /atlas and /ask keep the question, nothing else) and reads figures; refuses any server whose /health env is not staging and any org but org_stagewalk",
  "staging-walk": "STAGE-1 — the CI walk of STAGING: signs in, records one gift and one import (then undoes it) in the walk org; ORDER-3: takes one yearly order through Send to sign and Stripe TEST-mode Checkout on the walk org, then cancels it, deletes its test customer and restores the org's billing columns. Refuses to write anything unless the target's /health says env \"staging\"; prod's says \"production\"",
  "ship-goes-first": "FIX-263 — deploy-staging asks it, before the overnight hold, whether a pressed Ship is still waiting for its first check, and waits for that (25 minutes from the press at most). Reads ship.yml's runs and jobs through `gh` with the job's GH_TOKEN; writes nothing. No BASE, no DB, no app call",
  "staging-hold": "STAGE-3 — deploy-staging asks it, right before it deploys, whether the overnight walk window holds the deploy (scripts/lib/stagingWindow.js). Reads and writes only this commit's GitHub statuses; writes $GITHUB_OUTPUT and the step summary. No BASE, no DB, no app call, no secret beyond the job's GH_TOKEN",
  "runner-canary": "PIPE-1 — watches the weekly runner canary job from the pinned image. Reads the run's jobs; on a failed canary opens or comments on one GitHub issue (scheduled runs, or by hand when asked). No DB, no app call, no deploy secret",
  "staging-release": "STAGE-3 — after the walk window, marks the latest held merge released and re-runs its ci.yml deploy-staging job. Reads GitHub and staging's public /health (refuses unless it says env staging); writes only commit statuses and the job re-run. No DB, no app call, no deploy secret",
  "deploy-lane": "STAGE-1 — reads the merged PR's labels and description from the GitHub API and writes a job output (staging or hotfix). No BASE, no DB, no app call",
  "vercel-staging-config": "STAGE-1 — writes vercel.staging.json in the checkout from vercel.json with prod's API host replaced. No BASE, no DB, no network",
  "wait-live": "STAGE-1 — polls a copy's public /health and build-sha meta until it serves a commit. Read-only, no secret",
  "site-release": "FIX-158 — CI-side: the one script that asks Vercel to build, show or roll back the website, for the commit and project the workflow names, with the job's own VERCEL_TOKEN from the environment (never an argument, never printed). Reads the live site's build-sha and /health; writes only $GITHUB_OUTPUT and the step summary. No BASE, no DB, no app call",
  "railway-drift": "STAGE-2 — reads prod's and staging's Railway service settings and variable NAMES (each with its own environment's token, through Railway's GraphQL API) and prints what differs. Never prints or compares a value, except STEWARD_ENV, read only to check it is \"staging\". No BASE, no DB, no writes",
  "affected": "CI-SPEED-1 — `npm run affected`: reads the git diff, the suite files and .generated/suite-timings.json (fetched with `gh run download` when missing), then runs the chosen suites through tests/run-all.sh with SHARD_SELF=1 (its own loopback scratch database and server, tests/shard.sh). No app call and no DB of its own; a BASE it is given is passed to run-all.sh unchanged",
  "affected-slots": "CI-SPEED-1 — the two machine slots `npm run affected` runs in: mkdir locks under /tmp holding a pid. No BASE, no DB, no network",
  "raw-write-scan": "FRESH-5 item 2 — a pure SOURCE scan (client/src) for a non-GET fetch( outside api.js. No BASE, no DB, no network, no writes",
  "newest-main": "HOLD-1 — CI-side: a push run on main reads main's other runs through `gh` and cancels only itself, before it tests, when a newer waiting run contains its commit. `clear` (main-line.yml, after each merge) stops the versions still waiting between the oldest and the newest, never one that has begun its plan. No BASE, no DB, no app data",
  "staging-moved": "MAIN-FIX-WALK-MOVED — ci.yml's staging-walk asks it before and after the walk whether staging has gone on to a newer version. One GET of staging's /health and one compare through `gh`; it writes walk.json (never a green), $GITHUB_OUTPUT and the step summary. No DB, no secret, no write to any API.",
  "hold": "HOLD-1 — CI-side: reads one PR's label and its runs through `gh`; when no-automerge comes off it runs that PR's own quick CI run again, whole. Never merges, labels or comments. No BASE, no DB, no app data",
  "held-green": "PIPE-2 — CI-side: reads one PR and its checks through `gh` and comments once on a green PR held by no-automerge with no reason written. Never merges or labels. No BASE, no DB, no app data",
  "room-left": "PIPE-2 — CI-side: reads the shards' perf-app log and writes the PR comment body to the path it is given when Home is within 3 KB of its limit. No BASE, no DB, no network, no app data",
  "queue-pr": "QUEUE-1 — reads the PR number out of a merge-queue branch name given as its argument and prints it. No network, no BASE, no DB, no writes",
  "change-lane": "FASTLANE-1 — classifies the changed paths (git diff) as docs, marketing, one product (LANES-1) or full, and with --since-health reads staging's public /health buildSha. Read-only, no BASE, no DB, no app call, no secret; writes only $GITHUB_OUTPUT and the step summary; every doubt says full",
  "lane-suites": "LANES-1 — names the suites a product lane runs, from products.json, the git diff and the timings file, and checks a plan holds them. Read-only, no BASE, no DB, no network, no secret, writes nothing",
  "suite-products": "LANES-1 — a pure SOURCE read (tests/, routes) that works out which product each test belongs to, for products.js to hand out. No BASE, no DB, no network, writes nothing",
  "marketing-pages": "FASTLANE-1 — opens the marketing pages of the local preview (loopback APP_URL only) in a headless browser and reads their text and console. Read-only, no DB, no secret, writes nothing",
  "tree-already-passed": "CHORE-2 — asks the GitHub Actions API whether this exact git TREE already passed, and writes two job outputs. Read-only against GitHub, no BASE, no DB, no app writes; every failure mode falls back to running the battery",
};

// ── 1. Every script file is classified ──────────────────────────────────────
const all = Object.keys(where);
ok(!fs.readdirSync(path.join(root, "scripts")).some(f => f.endsWith(".js")), "no script sits in the scripts/ root (ARCH-1: ops, ci or once)");
const classified = new Set([...GUARDED_WRITERS, ...SELF_REFUSING, ...LOOPBACK_HARDCODED, ...PROD_READONLY, ...LOOPBACK_CAPTURES, ...Object.keys(EXEMPT)]);
for (const s of all) {
  ok(classified.has(s), `scripts/${s}.js is not classified in tests/script-guards.test.js — decide whether it writes and guard it`);
}
for (const s of classified) {
  ok(all.includes(s), `classified script scripts/${s}.js no longer exists — remove it from the list`);
}

// ── 2. Guarded writers actually use the guard, with no bypass ───────────────
for (const s of GUARDED_WRITERS) {
  const src = read(s);
  ok(/prodGuard"?\)\.?\s*(;|\n)|writerBase\(|writerDbUrl\(/.test(src) && /writerBase\(|writerDbUrl\(/.test(src),
    `${s} must resolve its target via prodGuard.writerBase()/writerDbUrl()`);
  ok(!/process\.env\.BASE\s*\|\|/.test(src),
    `${s} still reads process.env.BASE directly — the guard must be the only BASE resolution`);
  const def = src.match(/writerBase\("([^"]+)"/);
  if (def) ok(/^https?:\/\/(localhost|127\.0\.0\.1)/.test(def[1]), `${s} writerBase default must be loopback (got ${def[1]})`);
}

// ── 3. Self-refusing scripts keep their hard refusal ────────────────────────
for (const s of SELF_REFUSING) {
  const src = read(s);
  ok(/localhost\|127\\\.0\\\.0\\\.1|Refus/i.test(src), `${s} must hard-refuse non-loopback targets`);
}

// ── 4. Hardcoded-loopback scripts stay that way ─────────────────────────────
for (const s of LOOPBACK_HARDCODED) {
  const src = read(s);
  ok(!/process\.env\.BASE/.test(src), `${s} must not grow a BASE env override without moving to GUARDED_WRITERS`);
  ok(/"http:\/\/(localhost|127\.0\.0\.1)/.test(src), `${s} must target loopback`);
}

// ── 5. Prod-readonly scripts are actually read-only ─────────────────────────
for (const s of PROD_READONLY) {
  const src = read(s);
  ok(!/method:\s*["']（?(PUT|PATCH|DELETE)/i.test(src) && !/method:\s*["'](PUT|PATCH|DELETE)/.test(src),
    `${s} is classified read-only but issues a ${ (src.match(/method:\s*["'](PUT|PATCH|DELETE)/)||[])[1] || "write" } — move it to GUARDED_WRITERS`);
  for (const m of src.matchAll(/method:\s*["']POST["']/g)) {
    const ctx = src.slice(Math.max(0, m.index - 300), m.index + 100);
    ok(/auth\/login|\/login/.test(ctx), `${s} POSTs to something other than /auth/login — move it to GUARDED_WRITERS`);
  }
  ok(!/INSERT INTO|UPDATE .* SET|DELETE FROM/.test(src), `${s} contains direct SQL writes`);
}

// HARDEN-1 · the prod AI smoke posts to sign-in and the two read-only previews, nothing else.
{
  const src = read("prod-ai-smoke");
  const posts = [...src.matchAll(/post\(`\$\{backend\}(\/[^`]+)`/g)].map(m => m[1]);
  ok(posts.length === 3 && posts.every(p => ["/auth/login", "/ask/preview", "/agent/preview"].includes(p)),
    `prod-ai-smoke posts only to /auth/login and the two read-only previews (found ${posts.join(", ")})`);
  const AT = require(path.join(root, "server/shared/auditTrail.js"));
  ok(["/ask/preview", "/agent/preview"].every(p => AT.READ_ONLY_POSTS.some(re => re.test(p))), "both previews are declared read-only in auditTrail.READ_ONLY_POSTS");
}

// SECURE-DEMO · the repo is public, so the production demo's password is never
// in it. A production seed run takes DEMO_ADMIN_PASSWORD and refuses the public
// scratch one; the prod smoke has no written-in fallback. Fails on the code
// before SECURE-DEMO, where the prod run used the literal and the smoke fell
// back to it (demoPassword did not exist).
{
  const seed = require(path.join(root, "scripts", "ci", "seed-demo.js"));
  const pw = env => { try { return seed.demoPassword({ isProdRun: true, env }); } catch { return null; } };
  ok(typeof seed.demoPassword === "function", "seed-demo exports demoPassword, the one place the demo's password is chosen");
  ok(typeof seed.demoPassword === "function" && pw({}) === null, "a production demo seed refuses without DEMO_ADMIN_PASSWORD");
  ok(typeof seed.demoPassword === "function" && pw({ DEMO_ADMIN_PASSWORD: seed.SCRATCH_PASSWORD }) === null, "a production demo seed refuses the public scratch password");
  ok(typeof seed.demoPassword === "function" && pw({ DEMO_ADMIN_PASSWORD: "a-long-enough-test-value" }) === "a-long-enough-test-value", "a production demo seed takes DEMO_ADMIN_PASSWORD");
  const smoke = read("prod-ai-smoke");
  ok(!/PASSWORD\s*=[^;\n]*\|\|\s*"[^"]+"/.test(smoke), "the prod AI smoke has no written-in password to fall back to");
  require("./lib/fix250Checks").written({ ok, root });   // FIX-250
}

// ── 6. Loopback captures default to loopback ────────────────────────────────
for (const s of LOOPBACK_CAPTURES) {
  const src = read(s);
  const m = src.match(/const (?:BASE|API)\s*=\s*process\.env\.BASE \|\| "([^"]+)"/);
  if (m) ok(/localhost|127\.0\.0\.1/.test(m[1]), `${s} defaults BASE to ${m[1]} — captures must default to the local stack`);
  ok(!/method:\s*["'](PUT|PATCH|DELETE)["']/.test(src),
    `${s} issues script-level write fetches — move it to GUARDED_WRITERS`);
}

// ── 7. The EXEMPT reasons still hold ────────────────────────────────────────
{
  const cbp = fs.readFileSync(path.join(root, "archive", "scripts", "create-billing-products.js"), "utf8");   // HOUSE-2: superseded, kept in archive/
  ok(/--live/.test(cbp) && /sk_live|live/i.test(cbp), "create-billing-products keeps its refuse-live-without---live guard");
  // HOUSE-2: archive/ is out of every live path: nothing that runs requires a file in it, and the deploy leaves it out
  const live = require("child_process").execFileSync("git", ["ls-files", "-z", "*.js", "*.mjs", "*.jsx"], { cwd: root, maxBuffer: 64 << 20 }).toString().split("\0").filter(f => f && !f.startsWith("archive/") && fs.existsSync(path.join(root, f)));
  const users = live.filter(f => /(?:require|import)\(\s*["'`][./]+archive\/|from\s+["'][./]+archive\//.test(fs.readFileSync(path.join(root, f), "utf8")));
  ok(users.length === 0, "live code requires a file in archive/: " + users.join(", "));
  ok(/^archive\/$/m.test(fs.readFileSync(path.join(root, ".railwayignore"), "utf8")), ".railwayignore leaves archive/ out of the deploy");
  const slp = read("stripe-live-prices");
  ok(/--live/.test(slp) && /sk_live|rk_live/.test(slp) && /STRIPE_BILLING_SECRET_KEY/.test(slp),
     "stripe-live-prices refuses live without --live and reads only the billing key");
}

// ── 8. prodGuard semantics (in-process, injected env/argv, no exits) ────────
const guard = require(path.join(root, "scripts", "lib", "prodGuard.js"));
// 8a — a writer script can never ship a non-loopback default again
let threw = false;
try { guard.writerBase("https://nonprofit-erp-production.up.railway.app", { env: {}, argv: [], noExit: true }); } catch { threw = true; }
ok(threw, "writerBase throws on a non-loopback DEFAULT");
// 8b — loopback default, no env → loopback
ok(guard.writerBase("http://localhost:5601", { env: {}, argv: [], noExit: true }) === "http://localhost:5601", "writerBase resolves the loopback default");
// 8c — explicit remote BASE alone is NOT enough
threw = false;
try { guard.writerBase("http://localhost:5601", { env: { BASE: "https://nonprofit-erp-production.up.railway.app" }, argv: [], noExit: true }); } catch (e) { threw = e.code === "prod_confirm_required"; }
ok(threw, "remote BASE without --i-know-this-is-prod is REFUSED (the typo-in-BASE layer)");
// 8d — remote BASE + the flag proceeds
ok(guard.writerBase("http://localhost:5601", { env: { BASE: "https://example.org" }, argv: ["--i-know-this-is-prod"], noExit: true }) === "https://example.org",
  "remote BASE + confirm flag proceeds");
// 8e — loopback via env never needs the flag
ok(guard.writerBase("http://localhost:5601", { env: { BASE: "http://127.0.0.1:5999" }, argv: [], noExit: true }) === "http://127.0.0.1:5999", "loopback env BASE needs no flag");
// 8f — DB twin
threw = false;
try { guard.writerDbUrl({ env: { DATABASE_URL: "postgresql://u@db.example.com/prod" }, argv: [], noExit: true }); } catch (e) { threw = e.code === "prod_confirm_required"; }
ok(threw, "remote DATABASE_URL without the flag is REFUSED");
ok(guard.writerDbUrl({ env: { DATABASE_URL: "postgresql://steward@localhost:5544/steward_loadtest" }, argv: [], noExit: true }).includes("localhost"), "loopback DATABASE_URL passes");
// 8g — logOverwrite writes a recovery snapshot for remote targets only
const os = require("os");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pg-guard-"));
const fLocal = guard.logOverwrite("t-local", { a: 1 }, { base: "http://localhost:5601", dir: tmp });
ok(fLocal === null, "logOverwrite writes no file for loopback targets");
const fRemote = guard.logOverwrite("t-remote", { theme: "banner" }, { base: "https://example.org", dir: tmp });
ok(!!fRemote && fs.existsSync(fRemote), "logOverwrite saves a pre-write snapshot for remote targets");
if (fRemote) ok(JSON.parse(fs.readFileSync(fRemote, "utf8")).current.theme === "banner", "snapshot contains the pre-write state");
fs.rmSync(tmp, { recursive: true, force: true });

// ── INCIDENT 2026-09-22 — A SEEDED ORG MUST NOT BE ABLE TO SEND ────────────
// A demo org sent real pledge reminders to real mailboxes that evening. Every
// PERSISTENT seed (a `seed-*.js` — the ones whose orgs are meant to outlive a
// test run) must therefore create its orgs with mail off and marked as
// fiction, so the org-level gate in server.js refuses them.
//
// Scoped to seed-*.js deliberately. The capture/walk/drill scripts are already
// hard-refused from any non-loopback target by the assertions above, so their
// orgs only ever exist in a scratch database with no real Resend key — a
// different guarantee, and a stronger one.
for (const f of all.filter(n => /^seed-/.test(n)).map(n => n + ".js")) {
  const src = read(f.replace(/\.js$/, ""));
  if (!/INSERT INTO orgs/.test(src)) continue;
  ok(/is_demo_org/.test(src), `${f} must create its orgs with is_demo_org (a seeded org is fiction)`);
  ok(/emails_enabled/.test(src), `${f} must create its orgs with emails_enabled=false (a seeded org mails nobody)`);
}

// -- BUILD-97 Part 0 -- NO SOURCE FILE MAY CONTAIN A RAW NUL BYTE ----------
// `shared/importShape.js` carried two literal NUL bytes, typed as a join
// separator. One consequence, and it is not cosmetic: `grep` classifies a file
// containing a NUL as BINARY and SILENTLY SKIPS IT. The largest mapper module
// in the repo -- 4,180 lines, 60+ exported functions -- was invisible to every
// tree-wide search anyone had ever run over it, including safety sweeps.
//
// That is the same mechanism, exactly, that let `steward-messy-2500-v2.csv`
// (440 real mailbox addresses) survive a scan that reported the tree clean on
// 22 September. The incident write-up's one lesson was "for a safety sweep,
// read the bytes; do not trust grep -r". This guard reads the BYTES.
//
// PROVEN ABLE TO FAIL: the check is run against a synthetic buffer containing
// a NUL below, and must report it. A guard that has never been shown failing
// is a guard nobody knows the shape of.
const hasNul = buf => buf.includes(0x00);
ok(hasNul(Buffer.from([0x61, 0x00, 0x62])), "the NUL check itself detects a NUL (proven able to fail)");
ok(!hasNul(Buffer.from('const SEP = "\\u0000";', "utf8")), "...and an ESCAPED NUL in source is not a raw NUL");

const SRC_EXT = /\.(js|jsx|mjs|cjs|json|md|sh|yml|yaml|css|html)$/;
const SKIP_DIR = new Set(["node_modules", ".git", "dist", "build", "coverage", ".next"]);
const nulFiles = [];
(function walkForNul(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIR.has(entry.name)) continue;
      walkForNul(path.join(dir, entry.name));
    } else if (SRC_EXT.test(entry.name)) {
      const full = path.join(dir, entry.name);
      if (hasNul(fs.readFileSync(full))) nulFiles.push(path.relative(root, full));
    }
  }
})(root);
ok(nulFiles.length === 0,
   "no source file contains a raw NUL byte (grep reads such a file as binary and skips it): " + nulFiles.join(", "));

// ── FIX-44 · NO PAID AI SUITE ON A TIMER ───────────────────────────────────
// The real-AI run (scripts/nightly-ai/, the ANTHROPIC_EVAL_KEY secret) costs
// about $2 a run, and Jonathan starts it by hand. Red if nightly-ai.yml grows a
// schedule or a push trigger back, loses workflow_dispatch, or if any workflow
// that runs on a schedule or a push reaches the paid suite. The prod AI smoke
// (scripts/ci/prod-ai-smoke.js, one Ask and one Agent plan after a deploy) stays.
{
  const wfDir = path.join(root, ".github", "workflows");
  const wfs = fs.readdirSync(wfDir).filter(f => /\.ya?ml$/.test(f));
  const onBlock = src => { const m = src.match(/^on:\s*\n((?:[ \t]+.*\n|\s*\n)*)/m); return m ? m[1] : ""; };
  const nightly = fs.readFileSync(path.join(wfDir, "nightly-ai.yml"), "utf8");
  const non = onBlock(nightly);
  ok(/^\s+workflow_dispatch:/m.test(non), "nightly-ai.yml can still be started by hand (workflow_dispatch)");
  ok(!/^\s+(schedule|push|pull_request|workflow_run):/m.test(non), "nightly-ai.yml has no schedule, push, pull_request or workflow_run trigger");
  ok(/CAP_USD: "2"/.test(nightly), "the hand-started run keeps its $2 cap");
  for (const f of wfs) {
    const src = fs.readFileSync(path.join(wfDir, f), "utf8");
    const automatic = /^\s+(schedule|push|pull_request|workflow_run):/m.test(onBlock(src));
    const paid = /scripts\/nightly-ai\/run\.js|ANTHROPIC_EVAL_KEY|uses: \.\/\.github\/workflows\/nightly-ai/.test(src);
    ok(!(automatic && paid), `${f} runs on its own and reaches the paid AI suite`);
  }
  // The error digest is one issue per day on the workflow's own token: no
  // branch, no pull request, no permission beyond reading code and writing issues.
  const dg = fs.readFileSync(path.join(wfDir, "error-digest.yml"), "utf8");
  const perms = (dg.match(/^permissions:\s*\n((?:[ \t]+.*\n)*)/m) || ["", ""])[1];
  ok(/issues: write/.test(perms) && !/contents: write|pull-requests/.test(perms), "the error digest asks only for issues write (and reads the code)");
  ok(!/gh pr |git push|git commit/.test(dg) && /gh issue create/.test(dg) && /gh issue edit/.test(dg), "the error digest opens or edits an issue, and never a branch or a pull request");
  const ci = fs.readFileSync(path.join(wfDir, "ci.yml"), "utf8");
  ok(/node scripts\/ci\/prod-ai-smoke\.js/.test(ci), "the post-deploy prod AI smoke still runs in ci.yml");
}

// ── SECURE-3 item 5 · BUILDERS CAN'T REACH PROD ──────────────────────────
// The battery's own environment holds no Railway token, no Supabase secret and
// no postgres URL to a remote host (scripts/ci/builder-access-check.js). This
// runs in the test job in CI and in every local battery; the deploy jobs,
// which do hold RAILWAY_TOKEN, never run the battery, and the test job is
// given no secret at all (checked on ci.yml below). The machine's own Railway
// login and the railway MCP are WARNINGS until Jonathan flips
// MACHINE_LOGIN_FATAL (docs/security/builder-access.md).
// PROVEN ABLE TO FAIL: each failure is planted in a child's environment (or a
// fake home folder) and must go red, naming the variable and never its value.
{
  const { execFileSync } = require("child_process");
  const BAC = path.join(root, "scripts", "ci", "builder-access-check.js");
  const { check, MACHINE_LOGIN_FATAL } = require(BAC);
  const run = env => {
    try { return { code: 0, out: execFileSync("node", [BAC], { env, encoding: "utf8", stdio: "pipe" }) }; }
    catch (e) { return { code: e.status, out: String(e.stdout || "") + String(e.stderr || "") }; }
  };
  const here = run(process.env);
  for (const l of here.out.split("\n").filter(l => /WARNING/.test(l))) console.log(l);
  ok(here.code === 0, `the battery's environment holds a prod credential:\n${here.out.split("\n").filter(l => /FAIL/.test(l)).join("\n")}`);

  const clean = { PATH: process.env.PATH, HOME: fs.mkdtempSync(path.join(require("os").tmpdir(), "sec3-home-")),
    DATABASE_URL: "postgresql://steward:steward@localhost:5544/steward_loadtest", PGPASSWORD: "steward" };
  ok(run(clean).code === 0, "a clean environment with the CI test job's loopback DATABASE_URL passes");
  const FAKE_PW = "sec3-fake-password-zz";
  const plants = [
    ["RAILWAY_TOKEN", "fake-railway-token-zz"],
    ["RAILWAY_API_TOKEN", "fake-railway-token-zz"],
    ["RAILWAY_PROJECT_TOKEN", "fake-railway-token-zz"],
    ["SUPABASE_ACCESS_TOKEN", "sbp_fakefakefake"],
    ["SUPABASE_SERVICE_ROLE_KEY", "fake.jwt.zz"],
    ["DATABASE_URL", `postgresql://postgres:${FAKE_PW}@db.abcdefghijklmnopqrst.supabase.co:5432/postgres`],
    ["PROD_DATABASE_URL", `postgres://postgres.abcdefghijklmnopqrst:${FAKE_PW}@aws-0-us-east-1.pooler.supabase.com:6543/postgres`],
    ["SOME_OTHER_URL", `postgresql://postgres:${FAKE_PW}@monorail.proxy.rlwy.net:41234/railway`],
    ["PGHOST", "db.abcdefghijklmnopqrst.supabase.co"],
  ];
  for (const [k, v] of plants) {
    const r = run({ ...clean, [k]: v });
    ok(r.code === 1 && r.out.includes(k), `planted ${k} turns the builder-access guard red, naming the variable (proven able to fail)`);
    ok(!r.out.includes(v) && !r.out.includes(FAKE_PW) && !r.out.includes("abcdefghijklmnopqrst"), `the guard never prints ${k}'s value`);
  }
  // The machine's own logins, in a fake home folder: a warning today, a failure once flipped.
  const fakeHome = fs.mkdtempSync(path.join(require("os").tmpdir(), "sec3-home-"));
  fs.mkdirSync(path.join(fakeHome, ".railway"));
  fs.writeFileSync(path.join(fakeHome, ".railway", "config.json"), JSON.stringify({ user: { accessToken: "fake-oauth-zz", refreshToken: "fake-refresh-zz" } }));
  fs.writeFileSync(path.join(fakeHome, ".claude.json"), JSON.stringify({ mcpServers: { railway: { command: "railway", args: ["mcp"] } } }));
  const soft = check({ env: {}, home: fakeHome, machineFatal: false });
  ok(soft.failures.length === 0 && soft.warnings.length === 2, "a Railway CLI login and a railway MCP are WARNINGS while MACHINE_LOGIN_FATAL is false", JSON.stringify(soft));
  const hard = check({ env: {}, home: fakeHome, machineFatal: true });
  ok(hard.failures.length === 2, "…and failures once MACHINE_LOGIN_FATAL is flipped (proven able to fail)");
  ok(![...soft.warnings, ...hard.failures].some(l => /fake-oauth-zz|fake-refresh-zz/.test(l)), "the machine check never prints a token");
  ok(typeof MACHINE_LOGIN_FATAL === "boolean", "MACHINE_LOGIN_FATAL is the one switch");
  fs.rmSync(fakeHome, { recursive: true, force: true }); fs.rmSync(clean.HOME, { recursive: true, force: true });

  // ci.yml: the job that runs the battery is given no secret and a loopback
  // database; only the deploy jobs hold a token.
  const ci = fs.readFileSync(path.join(root, ".github", "workflows", "ci.yml"), "utf8");
  const jobsAt = ci.indexOf("\njobs:\n");
  const jobs = {};
  let cur = null;
  for (const line of ci.slice(jobsAt + 7).split("\n")) {
    const m = line.match(/^  ([a-z][a-z0-9-]*):\s*$/);
    if (m) { cur = m[1]; jobs[cur] = ""; continue; }
    if (cur) jobs[cur] += line.replace(/#.*$/, "") + "\n";
  }
  // CI-2: the battery runs in the `shard` matrix job; `combine` (named `test`)
  // reads the shards' results; `plan` writes the plan. None holds a secret.
  ok(/bash tests\/run-all\.sh/.test(jobs.shard || ""), "ci.yml's shard job runs the battery (so this guard runs there)");
  for (const j of ["tree-check", "guards", "plan", "shard", "combine"]) ok(!/secrets\./.test(jobs[j] || ""), `ci.yml's ${j} job is given no secret`);
  const dbUrl = ((jobs.shard || "").match(/DATABASE_URL:\s*(\S+)/) || [])[1] || "";
  ok(/^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(dbUrl), "ci.yml's shard job's DATABASE_URL is loopback");
  // STAGE-2: one named exception. `drift` hands RAILWAY_TOKEN to drift.yml, whose one
  // step runs scripts/ci/railway-drift.js: it reads prod's settings and variable NAMES
  // and writes nothing. Pinned below so the token can't reach anything else there.
  ok(Object.keys(jobs).filter(j => /secrets\.RAILWAY_TOKEN/.test(jobs[j])).every(j => /^deploy-/.test(j) || j === "drift"), "only a deploy job (or the read-only drift job) in ci.yml holds RAILWAY_TOKEN");
  ok(/uses: \.\/\.github\/workflows\/drift\.yml/.test(jobs.drift || "") && !/\brun:/.test(jobs.drift || ""), "ci.yml's drift job runs nothing itself; it only calls drift.yml");
  {
    const dy = fs.readFileSync(path.join(root, ".github", "workflows", "drift.yml"), "utf8").replace(/#.*$/gm, "");
    const runs = [...dy.matchAll(/\brun:\s*(.+)/g)].map(m => m[1].trim());
    ok(runs.length === 1 && runs[0] === "node scripts/ci/railway-drift.js", "drift.yml's one command is the read-only drift script", runs);
    ok(!/secrets: inherit/.test(dy + (jobs.drift || "")), "no secrets: inherit on the drift path");
  }
}

// ── SECURE-3 item 4 · THE RESTORE DRILL REFUSES PROD ──────────────────────
// scripts/ops/restore-drill.js boots a backend against RESTORE_DATABASE_URL,
// so its refusals are the guard. Fake targets only; nothing connects.
{
  const D = require(path.join(root, "scripts", "ops", "restore-drill.js"));
  const ref = "abcdefghijklmnopqrst";
  const sb = `postgresql://postgres:fakepw@db.${ref}.supabase.co:5432/postgres`;
  const yes = ["--run", "--i-am-jonathan", "--project", "steward-restore-20261108-0300"];
  const R = (env, argv) => D.refusals({ env, argv, rootDir: path.join(root, "tests") });
  ok(R({ RESTORE_DATABASE_URL: sb }, yes).length === 0, "the drill accepts a new steward-restore- project with --i-am-jonathan");
  ok(R({ RESTORE_DATABASE_URL: "postgresql://steward@localhost:5544/steward_restore" }, ["--run"]).length === 0, "the drill accepts a local rehearsal without the confirm");
  ok(R({ RESTORE_DATABASE_URL: sb }, ["--run", "--project", "steward-restore-x"]).length > 0, "a remote target without --i-am-jonathan is refused");
  ok(R({ RESTORE_DATABASE_URL: sb }, ["--run", "--i-am-jonathan", "--project", "prod-copy"]).length > 0, "a project not named steward-restore-* is refused");
  ok(R({ RESTORE_DATABASE_URL: sb, PROD_SUPABASE_REF: ref }, yes).length > 0, "the prod project ref (PROD_SUPABASE_REF) is refused");
  ok(R({ RESTORE_DATABASE_URL: sb, PROD_DATABASE_URL: `postgresql://postgres:x@db.${ref}.supabase.co:5432/postgres` }, yes).length > 0, "a target matching PROD_DATABASE_URL is refused");
  ok(R({ RESTORE_DATABASE_URL: `postgresql://postgres.${ref}:x@aws-0-us-east-1.pooler.supabase.com:6543/postgres`, PROD_SUPABASE_REF: ref }, yes).length > 0, "the prod ref is read from a pooler URL's user too");
  ok(R({ RESTORE_DATABASE_URL: "postgresql://u:p@monorail.proxy.rlwy.net:1/railway" }, yes).length > 0, "a non-Supabase remote host is refused");
  ok(R({ RESTORE_DATABASE_URL: "postgresql://steward@localhost:5544/x", RAILWAY_ENVIRONMENT: "production" }, ["--run"]).length > 0, "a shell with Railway variables is refused");
  ok(R({ RESTORE_DATABASE_URL: "postgresql://steward@localhost:5544/x", NODE_ENV: "production" }, ["--run"]).length > 0, "NODE_ENV=production is refused");
  ok(D.parseTarget(sb).ref === ref && /^[0-9a-f]{64}$/.test(D.PROD_REF_SHA256), "the drill reads a project ref and carries the prod ref's hash");
  const scrub = D.scrubber({ RESTORE_DATABASE_URL: sb });
  ok(!/fakepw/.test(scrub(`connect failed for ${sb}: password fakepw`)), "the drill scrubs the connection string and its password from anything it prints");
  const be = D.backendEnv(sb, 5690, "s", undefined);
  ok(be.DISABLE_BACKGROUND_TICKS === "1" && be.TEST_MODE === "1" && be.ANTHROPIC_API_KEY === "" && /^re_dummy/.test(be.RESEND_API_KEY)
     && /^sk_test_dummy$/.test(be.STRIPE_SECRET_KEY) && /127\.0\.0\.1/.test(be.RESEND_BASE_URL) && /127\.0\.0\.1/.test(be.STRIPE_API_BASE)
     && !Object.keys(be).some(k => /RAILWAY|SUPABASE/.test(k)), "the drill's backend gets a clean env: dummy Resend and Stripe on local ports, no AI key, ticks off");
}

// ── A SCRIPT NAMES A DATABASE BY ITS HOST, NEVER BY ITS ADDRESS ────────────
// tests/helpers.js, pointed at staging by mistake, refused and printed staging's whole address, password included, into a
// log. Each refusal is run against a made-up remote address; then every script is read for an address in what it prints.
{
  const { spawnSync } = require("child_process");
  const { dbHost } = require(path.join(root, "scripts", "lib", "dbHost.js"));
  const bad = "postgresql://leakuser:leak/pw:9@db.example.invalid:6543/leakdb", good = "postgresql://leakuser:leakpw9@db.example.invalid:6543/leakdb";
  ok(dbHost(good) === "db.example.invalid" && dbHost("") === "unset" && !/leak(pw|db)|pw:9/.test(dbHost(bad)), "dbHost gives the host alone, and nothing secret from an address it can't read");
  for (const f of ["tests/helpers.js", "scripts/load/seed-many.js", "scripts/ops/seed-loadtest.js"]) for (const url of [good, bad]) {
    const r = spawnSync("node", [f], { cwd: root, env: { ...process.env, BASE: "http://localhost:1", DATABASE_URL: url }, encoding: "utf8", timeout: 20000 });
    const out = r.stdout + r.stderr;
    ok(r.status === 1 && /Refusing/.test(out) && !/leak/.test(out) && (url !== good || out.includes("db.example.invalid")), `${f} refuses a remote database and prints only its host`);
  }
  const printsAddress = src => {
    const names = new Set(["DATABASE_URL", "DATABASE_PUBLIC_URL", "connectionString", "DB_URL", "dbUrl"]);
    for (const m of src.matchAll(/(?:const|let|var|,)\s*([A-Za-z_]\w*)\s*=\s*(?:process\.env\.DATABASE_\w*URL|["'`]postgres(?:ql)?:\/\/|[^;\n]*(?:\bwriterDbUrl\(|\?[^;\n]*DATABASE_\w*URL))/g)) names.add(m[1]);
    const v = `(?:process\\.env\\.)?(?:${[...names].join("|")})\\b`;
    const re = new RegExp(`\\+\\s*\\(?\\s*${v}|\\$\\{\\s*${v}|[(,]\\s*${v}\\s*[,)]`);
    return src.split("\n").filter(l => /console\.\w+\(|std(?:out|err)\.write\(|new Error\(/.test(l) && re.test(l.slice(l.search(/console\.|std(?:out|err)\.|new Error/)).replace(/dbHost\([^)]*\)/g, "")));
  };
  ok(printsAddress('const DB_URL = process.env.DATABASE_URL;\nconsole.error("got " + DB_URL);').length === 1
    && printsAddress('const url = process.env.DATABASE_URL;\nconsole.log(`DB: ${url.replace(/x/, "y")}`);').length === 1, "the reader catches a printed address, starred out or not");
  const files = require("child_process").execFileSync("git", ["ls-files", "scripts/*.js", "scripts/*.mjs", "tests/*.js"], { cwd: root, encoding: "utf8" }).split("\n").filter(f => f && f !== "tests/script-guards.test.js");
  const hits = files.flatMap(f => { const s = fs.readFileSync(path.join(root, f), "utf8"); return /DATABASE_|postgres|DbUrl/.test(s) ? printsAddress(s).map(l => f + ": " + l.trim().slice(0, 110)) : []; });
  ok(files.length > 300 && hits.length === 0, "no script or suite prints a database address (use scripts/lib/dbHost.js):\n      " + hits.join("\n      "));
}

// ── FIX-23 · THE DEMO TEARDOWN IS COMPLETE BY CONSTRUCTION ─────────────────
// On prod, seed-demo.js refused with "the teardown could not remove org
// org_b72demo; still refusing: (the orgs row itself)": every table it knew to
// clear was clear, and something it did not know about still pointed at the
// org. The teardown now reads every table and foreign key from pg_catalog and
// deletes children first. Two things are pinned here, against the battery's
// own scratch database (the shard seeds the demo before this suite):
//   1. no foreign key can block a demo row's delete from a table the teardown
//      cannot pin by org_id. A new table that points at orgs (or at any
//      org-scoped table) through some other column, and has no org_id, fails
//      this line until it gets one.
//   2. seeding twice in a row on one database passes.
// PROVEN ABLE TO FAIL: a table pointing at orgs through owner_org, with no
// org_id, is created inside a transaction that is rolled back, and the plan
// must name it as uncovered.
// ── STAGE-2 item 2 · THE GUARD READS /health WITHOUT CURL ──────────────────
// Railway's runtime image has no curl, so the staging seed could not run in a
// container: assertServerIdentity shelled out to it and read "unverifiable".
// It now asks a child Node (Node's own fetch). Run here in a child whose PATH
// is EMPTY, against a fake /health in another process (the guard blocks while
// it waits, so the server can't share its event loop). Still refuses a
// different product and a host that doesn't answer.
// PROVEN ABLE TO FAIL: put the curl line back and the first check goes red
// (an empty PATH has no curl, so the guard reads nothing).
async function guardWithoutCurl() {
  const { spawn, spawnSync } = require("child_process");
  const serve = product => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["-e", `require("http").createServer((q, r) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ product: ${JSON.stringify(product)}, env: "staging", status: "ok" })); }).listen(0, "127.0.0.1", function () { console.log(this.address().port); });`], { stdio: ["ignore", "pipe", "inherit"] });
    child.stdout.once("data", d => resolve({ child, base: `http://127.0.0.1:${String(d).trim()}` }));
    child.once("error", reject);
  });
  const guard = base => {
    const r = spawnSync(process.execPath, ["-e", `try { const h = require(${JSON.stringify(path.join(root, "scripts/lib/prodGuard.js"))}).assertServerIdentity(${JSON.stringify(base)}, { noExit: true }); console.log("OK " + h.product + " " + h.env); } catch (e) { console.log("REFUSED " + e.code); }`],
      { env: { PATH: "" }, encoding: "utf8", timeout: 20000 });
    return String(r.stdout || "").trim() || String(r.stderr || "").trim();
  };
  const good = await serve("steward"), other = await serve("some-other-app");
  try {
    const out = guard(good.base);
    ok(out === "OK steward staging", `the guard reads /health with no curl on PATH (got "${out}")`);
    const wrong = guard(other.base);
    ok(wrong === "REFUSED wrong_product", `a different product on the host is still refused (got "${wrong}")`);
    const dead = guard("http://127.0.0.1:1");
    ok(dead === "REFUSED identity_unverifiable", `a host that doesn't answer is still refused (got "${dead}")`);
    ok(!/execSync\(`curl/.test(fs.readFileSync(path.join(root, "scripts/lib/prodGuard.js"), "utf8")), "prodGuard does not shell out to curl");
  } finally { good.child.kill(); other.child.kill(); }
}

// ── FLAKE-5 · NO TEST TURNS THE CLOCK INTO A UTC DAY (tests/lib/runClockDays.js) ──
// "10 days from now" as new Date(testNow() + 10 * DAY).toISOString().slice(0, 10)
// is the UTC day, a day ahead of New York from 7 PM Eastern (sales1-crm §11,
// 11b7a36). A day from the run's clock comes from tests/clock.js (civilDay,
// dayOffset). The lines below were there before the guard; each was green at
// 2026-11-13T00:30:00Z under TZ=America/New_York and TZ=UTC (the FLAKE-5 sweep),
// so they are held, not grown: a new file, or one more line in a file, fails.
// PROVEN ABLE TO FAIL: the planted "10 days from now" lines below.
const RUN_CLOCK_DAYS_HELD = {
  "ask2-plans": 4,         // the year-to-date window, cut at the UTC day
  "fix40-comms-opens": 1,  // a fixture gift 300 days back; any day that far back serves
  "home2-living": 1,       // which year's 15 December is next
  "mopup1-leftovers": 1,   // plusDays on a civil day (Date.UTC of its parts): safe, read as clock-fed by its name
  "onboard1-setup": 1,     // a day a year back, inside last fiscal year whatever the hour
  "onboard2-board": 6,     // the verbal-yes day: the product reads it at noon UTC, and §0 pins exact instants
  "recurring-recovery": 1, // this month and next, for a card's expiry month
  "test-clock-seam": 2,    // its own planted examples, as strings
};
function runClockDaysGuard() {
  const RC = require("./lib/runClockDays");
  const now = RC.scanTests(__dirname);
  const grew = Object.entries(now).filter(([f, hits]) => hits.length > (RUN_CLOCK_DAYS_HELD[f] || 0)).map(([f, hits]) => `${f}.test.js:${hits.join(",")}`);
  ok(!grew.length, `no new test turns the run's clock into a UTC day; use civilDay()/dayOffset() from tests/clock.js: ${grew.join("; ")}`);
  ok(RC.scan("  const due = new Date(testNow() + 10 * 864e5).toISOString().slice(0, 10);").length === 1
    && RC.scan("const now = testNow();\nconst inTen = d => new Date(now + d * DAY);\nconst due = inTen(10).toISOString().split(\"T\")[0];").length === 1
    && RC.scan(`const d = new Date(Date.${"now"}() + 10 * 864e5).getUTCDate();`).length === 1,   // spelled in two parts for the real-clock check
    "the run-clock-day guard catches a planted \"10 days from now\" (direct, through a helper, and from Date.now) (proven able to fail)");
  ok(RC.scan("const due = dayOffset(10);\nconst t = new Date(`${civilDay()}T12:00:00Z`).toISOString().slice(0, 10);").length === 0,
    "…and leaves a day taken from tests/clock.js alone");
}

// FIX-68 item 8 · NO SCRIPT MAKES A TITLE OUT OF ITS OWN RUN'S CODE. The fleet judged a giving page headed "Walk page
// mwtwyt8w". A run's code goes in the slug, the address or the id (scripts/lib/walkNames.js); this reads every script, and
// the staging walk's server half, for a title or name written with one. With that, and the two facts below it, nothing a
// donor reads on prod can carry a test's code: the walk stops before its first write unless /health says staging, and the
// two scripts that run against prod on their own make no page, event, campaign or person.
function runReadableTitlesGuard() {
  const CODE = /\$\{[^}]*(?:\bSHA\b|\bstamp\b|\btag\b|\brunId\b|Date\.now\(|randomBytes|Math\.random|toString\(36\))[^}]*\}/;
  const SETS = /(?:\b(?:title|name|subject|heading|who|buyer)\b["']?\s*[:=]\s*)`([^`]*)`/g;
  const coded = src => [...src.matchAll(SETS)].map(m => m[1]).filter(t => CODE.test(t));
  const files = [];
  const walk = dir => { for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (e.isDirectory()) walk(`${dir}/${e.name}`); else if (e.name.endsWith(".js")) files.push(`${dir}/${e.name}`); } };
  walk("scripts"); files.push("server/admin/sales/walkDeal.js", "server/onboard/walkOrder.js", "server/onboard/walkNewOrg.js");
  const hits = files.flatMap(f => coded(fs.readFileSync(path.join(root, f), "utf8")).map(t => `${f}: ${t}`));
  ok(hits.length === 0, `no script titles a record with its run's code (${files.length} files read)` + (hits.length ? ": " + hits.slice(0, 5).join(" · ") : ""));
  ok(coded("const who = `Walk Person ${SHA} 1`;").length === 1 && coded("title: `Walk page ${stamp}`").length === 1 && coded("slug: `drive-${stamp}`").length === 0,
    "…and the old names are caught (proven able to fail), while a code in a slug is not");
  const N = require("../scripts/lib/walkNames.js");
  ok(N.isRunCoded("Walk page mwtwyt8w") && N.isRunCoded("Walk Person 5b6f341 mwtwyt8w") && !N.isRunCoded("Walk the mountain") && !N.isRunCoded("Winter Drive") && !N.isRunCoded("Riverside Walk 2026")
    && !Array.from({ length: 460 }, (_, n) => [N.pageTitle(n), N.personName(n)]).flat().some(N.isRunCoded), "the staging tidy renames only the walk's own coded titles, and writes none");
  const sw = fs.readFileSync(path.join(root, "scripts/ci/staging-walk.js"), "utf8"), main = sw.slice(sw.indexOf("async function main()"));
  ok(/health\.env === "staging"/.test(main) && main.indexOf('health.env === "staging"') < main.indexOf('call("POST"'), "the staging walk stops before its first write unless /health says staging");
  const makes = ["scripts/ci/prod-ai-smoke.js", "scripts/ci/status.js"].filter(f => /["'`]\/(?:giving-pages|events|campaigns|donors|email-templates|auctions|surveys)["'`]/.test(fs.readFileSync(path.join(root, f), "utf8").split("\n").filter(l => /POST|PUT/.test(l)).join("\n")));
  ok(makes.length === 0, "the scripts that run against prod make no page, event, campaign or person" + (makes.length ? ": " + makes.join(", ") : ""));
}

(async () => {
  runClockDaysGuard();
  runReadableTitlesGuard();
  await guardWithoutCurl();
  const { Client } = require("pg");
  const { execFileSync } = require("child_process");
  const { teardownPlan } = require("../scripts/ci/seed-demo.js");
  const url = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
  const client = new Client({ connectionString: url });
  try { await client.connect(); }
  catch (e) { ok(false, `the demo-teardown guard needs the scratch database (${e.message})`); return; }
  const q = (sql, params = []) => client.query(sql, params).then(r => r.rows);
  try {
    const plan = await teardownPlan(q);
    ok(plan.tables.length > 100 && plan.order.length === plan.tables.length,
       `the teardown plan covers every org-scoped table (${plan.order.length} of ${plan.tables.length})`);
    ok(plan.uncovered.length === 0,
       "no table can block the demo teardown without an org_id to pin it by: "
       + plan.uncovered.map(f => `${f.child}.${f.cols} → ${f.parent} (${f.conname})`).join(", "));
    const pos = new Map(plan.order.map((t, i) => [t, i]));
    const late = plan.fks.filter(f => f.child !== f.parent && pos.has(f.child) && pos.has(f.parent)
      && "ar".includes(f.on_delete) && pos.get(f.child) > pos.get(f.parent));
    ok(late.length === 0, "the teardown deletes every child before its parent: " + late.map(f => f.conname).join(", "));

    await q("BEGIN");
    await q("CREATE TABLE zz_fix23_planted (id serial PRIMARY KEY, owner_org TEXT REFERENCES orgs(id))");
    const planted = await teardownPlan(q);
    await q("ROLLBACK");
    ok(planted.uncovered.some(f => f.child === "zz_fix23_planted"),
       "a planted table that points at orgs without an org_id is caught (proven able to fail)");
  } finally { await client.end(); }

  // HARDEN-1 · A BACKGROUND JOB WAITS FOR THE SCHEMA. On 7 Oct the scores
  // job ran in a new container before its migration added donor_scores.pattern
  // and failed for every org. recordTick (every job's seam) and the scores
  // recompute must await the readiness promise before touching a table.
  // Fails on the code before HARDEN-1, where neither waited.
  {
    const srv = require("../scripts/lib/readSource").splitText("server.js");   // SPLIT-2: server.js is split under server/boot/
    const bodyOf = name => { const i = srv.indexOf(`async function ${name}(`); return i < 0 ? "" : srv.slice(i, i + 400); };
    // FIX-51: the promise lives in bootGate.js, so a boot timer in any module waits too.
    const gate = fs.readFileSync(path.join(root, "server/jobs/bootGate.js"), "utf8");
    ok(/markDbReady\(\)/.test(srv) && /const DB_READY = bootGate\.READY/.test(srv) && /const READY = new Promise/.test(gate),
      "server.js resolves DB_READY (bootGate.READY) when the schema is ready");
    ok(/if \(!dbReady\) await DB_READY/.test(bodyOf("recordTick")), "every background job (recordTick) waits for the schema before it runs");
    ok(/if \(!dbReady\) await DB_READY/.test(bodyOf("recomputeScoresForOrg")), "the scores recompute waits for the schema before it runs");
  }

  // PIPE-2: two builds never conflict over a file a script writes. Two branches each add a module, a route and a test to a
  // different product, run the generators the checks ask for, and merge. On main (93f1c9d64) this pair conflicts in
  // docs/architecture/products.md, whose module counts sit on neighbouring rows, and a pair further apart merges into a
  // stale route-map.md: either way the second build was red for a file nobody wrote.
  {
    const os = require("os"), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pipe2-merge-")), at = path.join(tmp, "r");
    const run = (cmd, args) => { try { return { code: 0, out: execFileSync(cmd, args, { cwd: at, encoding: "utf8", stdio: "pipe" }) }; } catch (e) { return { code: e.status || 1, out: String(e.stdout || "") + String(e.stderr || "") }; } };
    const git = (...a) => run("git", ["-c", "user.name=pipe2", "-c", "user.email=pipe2@example.test", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...a]);
    try {
      execFileSync("git", ["clone", "-q", "--shared", root, at], { stdio: "pipe" });
      const base = git("rev-parse", "HEAD").out.trim();
      const branch = (name, folder, word) => {
        git("checkout", "-q", "-b", name, base);
        fs.writeFileSync(path.join(at, folder, `${word}.js`), `const express = require("express");\nconst router = express.Router();\nrouter.get("/${word}-list", (req, res) => res.json([]));\nmodule.exports = router;\n`);
        fs.writeFileSync(path.join(at, "tests", `${word}.test.js`), `// tests/${word}.test.js\nconst r = require("../${folder}/${word}");\nfetch("/${word}-list");\n`);
        git("add", "-A");
        for (const s of ["products", "route-map"]) run("node", [`scripts/ci/${s}.js`]);
        git("add", "-A");
        return git("commit", "-q", "-m", name).code;
      };
      ok(branch("one", "server/give", "zzpipeone") === 0 && branch("two", "server/mail", "zzpipetwo") === 0, "two branches each add a module, a route and a test to a different product");
      git("checkout", "-q", "one");
      const merged = git("merge", "-q", "--no-edit", "two");
      const fought = git("diff", "--name-only", "--diff-filter=U").out.trim().split("\n").filter(Boolean);
      ok(merged.code === 0 && !fought.length, `…and they merge with no conflict${fought.length ? ": " + fought.join(", ") : ""}`);
      for (const s of ["products", "route-map"]) { const c = run("node", [`scripts/ci/${s}.js`, "--check"]); ok(c.code === 0, `…and ${s} --check passes on the merge, with nothing regenerated${c.code ? ":\n" + c.out.slice(-600) : ""}`); }
      fs.mkdirSync(path.join(at, "server", "zznobody"));
      fs.writeFileSync(path.join(at, "server", "zznobody", "a.js"), "module.exports = 1;\n");
      git("add", "-A");
      const c = run("node", ["scripts/ci/products.js", "--check"]);
      ok(c.code !== 0 && /server\/zznobody\/a\.js/.test(c.out), "…and a module nobody gave to a product still fails, by name");
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  // FIX-70 item 5: the counts-rule ratchet goes red on a read that RANKS gifts as well as one that sums them. A
  // $9,999,999 gift nobody confirmed led Highlights through a MAX and the wealth suggestion through an ORDER BY.
  {
    const CR = require("../scripts/ci/countsRule");
    const besideIt = 'q(`SELECT SUM(g.amount) AS last12, MAX(LEFT(g.date,10)) FILTER (WHERE ${KEPT("g")}) AS d, BOOL_OR(${KEPT("g")} AND g.date > ?) AS w FROM gifts g WHERE g.org_id = ?`)';
    ok(CR.unruled(besideIt) === 1, "counts-rule catches a bare sum whose only rule is on the column beside it");
    ok(CR.unruled(besideIt.replace("g.org_id = ?", 'g.org_id = ? AND ${CONFIRMED("g")}')) === 0, "counts-rule passes it once the rows are confirmed");
    const planted = {
      "a sum": "`SELECT SUM(g.amount) FROM gifts g WHERE g.org_id = ?`",
      "a largest gift": "`SELECT MAX(g.amount) AS largest FROM gifts g WHERE g.org_id = ?`",
      "a middle value": "`SELECT PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY g.amount) FROM gifts g WHERE g.org_id = ?`",
      "the top of a list": "`SELECT g.id FROM gifts g WHERE g.org_id = ? ORDER BY g.amount DESC LIMIT 5`",
      "amounts collected for the code to add": "`SELECT array_agg(g.amount ORDER BY g.date) FROM gifts g WHERE g.org_id = ?`",
    };
    for (const [what, sql] of Object.entries(planted)) {
      ok(CR.unruled(`q(${sql})`) === 1, `counts-rule catches ${what} that skips the rule`);
      ok(CR.unruled(`q(${sql.replace("WHERE", 'WHERE ${GIFT("g")} AND')})`) === 0, `counts-rule passes ${what} read through the rule`);
    }
  }

  // FIX-97 item 4: the list of gifts that were never finished finds one of each, leaves out every gift that owes nothing, and can't write.
  { const H = require("./helpers"); try { await require("./lib/fix97Checks").unfinishedGifts({ ok, root, q: H.q }); } finally { await H.closeDb(); } }

  // Every ES module in shared/ is finished before the server loads a line of its own (server/boot/sharedFirst.js). Node 26, which
  // Railway runs, ends the process otherwise; the Node these tests run on lets it pass, so the order is read here, not the crash.
  // Red when: server.js or worker.js stops loading them first (server/boot/share.js), or a shared file is missed.
  for (const entry of ["server.js", "worker.js"]) {
    const look = `const M = require("module"), fs = require("fs"), path = require("path"), load = M._load, root = process.cwd();
      M._load = function (what, from) {
        if (!/boot\\/helpers-1(\\.js)?$/.test(what)) return load.apply(this, arguments);
        const all = fs.readdirSync("shared").filter(f => f.endsWith(".js")).map(f => path.join(root, "shared", f));
        console.log("left " + JSON.stringify([all.length, all.filter(f => !(require.cache[f] && require.cache[f].loaded)).map(f => path.basename(f)).slice(0, 5)])); process.exit(0);
      }; require("./${entry}");`;
    let out = ""; try { out = execFileSync("node", ["-e", look], { cwd: root, env: process.env, encoding: "utf8", stdio: "pipe" }); } catch (e) { out = String(e.stdout || "") + String(e.stderr || "").slice(-600); }
    const [n, missing] = JSON.parse((out.match(/^left (.*)$/m) || [0, '[0,["it never got there"]]'])[1]);
    ok(n > 100 && !missing.length, `${entry} loads every shared file before its own` + (missing.length ? `: not ${missing.join(", ")}` : ""));
  }

  for (const run of [1, 2]) {
    let out = "", code = 0;
    try { out = execFileSync("node", ["scripts/ci/seed-demo.js"], { cwd: root, env: process.env, encoding: "utf8", stdio: "pipe" }); }
    catch (e) { code = e.status; out = String(e.stdout || "") + String(e.stderr || ""); }
    ok(code === 0, `the demo seeds on run ${run} of 2 in a row on one database` + (code ? `:\n${out.split("\n").slice(-12).join("\n")}` : ""));
    if (run === 1 && code === 0) {   // FIX-250: between the two, so the second puts the demo organizations back
      const c = new Client({ connectionString: url }), F = require("./lib/fix250Checks"); await c.connect();
      const give = { ok, root, q: (sql, p = []) => c.query(sql, p).then(r => r.rows), base: process.env.BASE || "http://localhost:5601" };
      try { await F.seeds(give); await F.logins(give); } finally { await c.end(); }
    }
  }
  // FIX-85: every suggestion in the seeded file keeps the eight rules (server/insights/suggestRules.js). Read only; it can
  // fail, and tests/suggest-rules.test.js plants one person against each rule to show it.
  {
    let out = "", code = 0;
    try { out = execFileSync("node", ["scripts/ops/fix85-suggestions-readonly.js", "--org", "org_b72demo"], { cwd: root, env: process.env, encoding: "utf8", stdio: "pipe" }); }
    catch (e) { code = e.status; out = String(e.stdout || "") + String(e.stderr || ""); }
    ok(code === 0 && /No rule is broken/.test(out), "nobody in the seeded demo is suggested anything the eight rules call wrong" + (code ? `:\n${out.slice(-1800)}` : ""));
  }
})().catch(e => ok(false, `the demo-teardown guard crashed: ${e.stack}`)).finally(() => {
  console.log(`script-guards: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
