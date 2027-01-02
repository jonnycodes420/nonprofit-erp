// tests/lib/removals.js · FIX-87 item 2. EVERY ROUTE THAT REMOVES OR CANCELS SAYS WHAT IT CHANGED.
//
// The server names the topics a write moved from the tables its statements touched (X-Steward-Changed,
// shared/changeTopics.cjs), and every open count re-reads on it. A removal whose tables are all SILENT, or one
// that answers "none", leaves every number beside it as it was until a reload. So each removing route of the live
// router must write a table a screen hears. The table is read from the handler's own source; a handler that hands
// the work to a helper names its table in VIA; one that truly moves no figure says why in QUIET. A new route that
// removes something and is in none of the three fails the census in tests/stale2.test.js (§D).
"use strict";
const fs = require("fs");
const path = require("path");
const topics = require("../../shared/changeTopics.cjs");
const ROOT = path.resolve(__dirname, "../..");

const WORD = /^(cancel|dismiss|delete|remove|trash|archive|undo|discard|clear|void|unpin|revoke|disconnect|forget|merge|stop|skip|decline|restore|unlink|.*-(remove|delete|undo|dismiss|cancel|trash)|un(archive|cancel|skip|approve|send|sent|dismiss|build|enroll|fix))$/i;
// Steward's own desks (/ops, /admin) hold no org's screens; the rest a donor or a volunteer presses on their own page.
const OUTSIDE = /^\/(ops|admin|account|portal|volunteer\/me|support-session|onboard|onboarding|billing|unsubscribe)(\/|$)/;
const isRemoval = r => r.method !== "GET" && r.method !== "HEAD" && !OUTSIDE.test(r.path)
  && (r.method === "DELETE" || r.path.split("/").some(s => WORD.test(s)));

// The work is a helper's: the table it writes.
const VIA = {
  "POST /recurring/subs/:subId/cancel": "recurring_subscriptions",   // server/give/planChanges.js (FIX-199)
  "POST /thank-yous/before/clear": "gifts", "POST /thank-yous/before/:id/restore": "gifts", "POST /thank-yous/:id/unsent": "gifts", "POST /thank-yous/batches/:id/unsend": "gifts",
  "POST /drafts/dismiss": "agent_drafts", "POST /drafts/restore": "agent_drafts",
  "POST /finance/funds/merge": "fund_merges", "POST /finance/funds/merge/:id/undo": "fund_merges",
  "POST /campaign-tidy/merge": "campaign_merges", "POST /campaign-tidy/merge/:id/undo": "campaign_merges",
  "POST /trash/people/restore": "donors", "POST /donors/bulk-delete": "donors", "POST /donors/purge-trash": "donors", "DELETE /donors/:id": "donors",
  "POST /p2p-off/:op/undo": "peer_fundraisers", "POST /plans/:id/stop": "cultivation_plans", "POST /plans/:id/stop/undo": "cultivation_plans", "POST /journeys/:id/apply/undo": "cultivation_plans", "POST /journeys/batches/:batchId/undo": "cultivation_plans", "POST /refunds/:id/undo": "gifts", "POST /finance/imported-deposited/undo": "gifts",
  "POST /you/:orgSlug/shift-cancel": "volunteer_signups",   // FIX-216: server/volunteers/ownPage.js
  "POST /memberships/:id/cancel": "memberships", "POST /memberships/:id/uncancel": "memberships",
  "POST /events/:id/archive": "events", "POST /events/:id/unarchive": "events", "DELETE /finance/transactions/:id": "fin_transactions",
  "POST /donors/:id/volunteer-status/undo": "volunteer_records", "POST /qbo/read/undo": "gifts", "POST /capture/:id/undo": "capture_items", "POST /setup/runs/:id/undo": "setup_runs",
  "POST /data-health/merge": "donors", "POST /data-health/merges/:id/undo": "donors", "POST /data-health/couples/undo": "name_fixes", "POST /data-health/names/undo": "name_fixes", "POST /data-health/pledge-dates/undo": "pledges",
  "POST /data-health/suggestions/undo": "name_fixes", "POST /insights/review/:giftId/undo": "insight_reviews", "POST /insights/review-group/:batchId/undo": "insight_reviews",
  "POST /sheets/:id/remove": "stored_sheets", "POST /sheets/:id/restore": "stored_sheets", "POST /media/:id/remove": "media_items", "POST /media/:id/restore": "media_items",
  "POST /email-templates/:id/archive": "email_templates", "POST /email-templates/:id/restore": "email_templates", "DELETE /email-blocks/:id": "email_saved_blocks",
  "DELETE /api-keys/:id": "api_keys", "DELETE /api/v1/webhooks/:id": "webhook_endpoints",   // FIX-109: server/connections/webhooksOut.js
  "DELETE /groups/:id": "audiences", "DELETE /audiences/:id": "audiences",
  // These undo or remove a row of any kind through its own route or table, which announces it.
  "POST /reports/annual-names/undo": "print_names",   // FIX-200
  "POST /removals/undo": "donors", "POST /volunteer-hub/removals/undo": "volunteer_shifts", "POST /agent/writes/:id/undo": "donors", "POST /atlas/fixes/:id/undo": "donors",
  "POST /atlas/actions/:id/dismiss": "voice_memos",   // the card's own No (routes/voice.js), or the proposal's discard (server/atlas/waiting.js)
  "POST /atlas/actions/:id/undo": "donors", "POST /atlas/:id/undo": "donors", "POST /agent/waiting/:kind/:id/skip": "agent_drafts",
};
// Moves no figure any screen shows.
const QUIET = {
  "DELETE /me/phone-alerts/devices/:id": "her own phone, on her own Settings card, which draws the answer",   // FIX-119
  "DELETE /donors/list-layout": "her own columns", "DELETE /donors/list-views/:id": "her own saved view: the list re-reads its views",
  "POST /going-out/skip": "one person left out of a send not made yet: Going out re-reads itself", "POST /journey-sends/:id/skip": "a send not made yet: Going out re-reads itself",
  "DELETE /public-pages/folders/:id": "a folder's name; the Templates list updates itself", "POST /finance/funds/merge/preview": "a preview writes nothing",
  "DELETE /report-schedules/:id": "a schedule: its own screen re-reads", "POST /report-schedules/:id/restore": "a schedule: its own screen re-reads",
  "DELETE /your-dashboard/tiles/:key": "which tiles she shows, never a figure", "DELETE /gmail/disconnect": "a connection's state, not a figure",
  "DELETE /mailbox/never-log/:id": "an address on a never-log list", "POST /qbo/skip": "QuickBooks' own queue re-reads itself", "POST /bookkeeping/:id/disconnect": "a connection's state, not a figure",
  "POST /grant-library/:id/archive": "a saved paragraph", "POST /grant-library/:id/restore": "a saved paragraph", "POST /grant-sends/:id/remove": "a list of what was sent, on the grant's own panel",
  "POST /atlas/fixes/:id/discard": "a plan not run yet", "POST /atlas/:id/discard": "a card not run yet", "POST /agent/instructions/:id/discard": "an instruction not in force yet",
  "POST /email-comment-mentions/:id/dismiss": "the editor's comments re-read themselves", "POST /email-review-links/:id/revoke": "the editor's review links re-read themselves",
  "POST /home/lead/dismiss": "Home's lead card re-reads itself", "POST /readouts/:id/lines/:kind/dismiss": "a line she doesn't want read out", "POST /readout-kinds/:kind/restore": "a line she wants read out again",
};

function sources() {
  const walk = d => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : /\.js$/.test(e.name) ? [path.join(d, e.name)] : []);
  const out = new Map();
  for (const f of ["server.js", ...walk("routes"), ...walk("server")]) {
    const s = fs.readFileSync(path.join(ROOT, f), "utf8");
    const at = [...s.matchAll(/^\s*(?:[\w.]*\.)?(get|post|put|patch|delete)\(\s*(\[[^\]]*\]|"[^"]+"|'[^']+'|`[^`]+`)/gm)];
    at.forEach((m, i) => { for (const p of m[2].matchAll(/["'`]([^"'`]+)["'`]/g)) {
      const k = `${m[1].toUpperCase()} ${p[1]}`;
      out.set(k, (out.get(k) || "") + s.slice(m.index, i + 1 < at.length ? at[i + 1].index : s.length)); } });
  }
  return out;
}
const heard = t => topics.topicsOfTable(t);   // [] for a SILENT table; "other" is announced too, and every open surface re-reads on it
const KIND = require("../../server/removal/removal").KINDS;
const written = src => [...new Set([...src.matchAll(/\b(?:DELETE\s+FROM|UPDATE|INSERT\s+INTO)\s+([a-z_]+)\b|\btrashRow\("([a-z_]+)"|\bremoveThrough\(req, res, "([a-z_]+)"/g)]
  .map(m => m[1] || m[2] || (KIND[m[3]] || {}).table).filter(Boolean))];

// → { checked, left: [routes that name nothing], stale: [VIA/QUIET entries that are no route or name a silent table] }
function census(routes, { via = VIA, quiet = QUIET, src = sources() } = {}) {
  const all = [...new Set(routes.filter(isRemoval).map(r => `${r.method} ${r.path}`))], left = [], stale = [];
  for (const k of all) {
    if (k in quiet) continue;
    const t = k in via ? [via[k]] : written(src.get(k) || "");
    if (!t.some(x => heard(x).length)) left.push(k);
  }
  for (const k of [...Object.keys(via), ...Object.keys(quiet)]) if (!all.includes(k)) stale.push(k);
  return { checked: all.length, left, stale };
}
module.exports = { census, isRemoval, sources, VIA, QUIET };
