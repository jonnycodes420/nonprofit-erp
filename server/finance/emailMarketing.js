// server/finance/emailMarketing.js — the email tool she already pays for (Mailchimp, Constant Contact):
// the audiences, the mapping, the sync, the opt-outs, campaigns and their people.
//
// SPLIT-4: moved VERBATIM from routes/finance.js. Nothing in it changed.
//
// routes/finance.js mounts it: its router sits inside finance.js's r0 at the place
// its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/finance.js") (scripts/lib/readSource.js).
const express = require("express");
const SIG = require("../core/signals");   // SIGNALS-1
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const TAGS = require("./emailTags");   // FIX-160: put on, and take off, the tags a group carries
const AT_ADDRESS = require("../core/atAddress");
const NO_ASK = require("./emailNoAsk");   // FIX-159: who carries the tag "Do not ask for money"
const { readList, ccNextPath } = require("./emailToolList");   // FIX-208: a whole list, or a plain "not all of it"
const { saveOptOuts } = require("../core/emailToolOptOuts");   // FIX-208: who a stop there is here, and its one write

const routers = {
  r0: express.Router(),
};

// INT-3 — set by mount() to the daily email-marketing pull below, so the job
// tick can run the SAME sync the Check now button runs. TDZ rule: declared at
// module scope, above every line that reads it.
let sharedProcessEmailMarketing = null;

function mount(ctx) {
const {
  accessTokenFor, actor, checkWriteAccess, crypto, emailMarketingMod, filterBySegment, oauthEnv, oauthMod,
  orgTz, query, recordUnsubscribe, requireAdmin, requireAuth, resolveSegmentSpec, run, wrap, writeAuditLog,
} = ctx;
let app = routers.r0;

// ═══ INT-3 · THE EMAIL TOOL SHE ALREADY PAYS FOR ═══════════════════════════
//
// STEWARD NEVER SENDS THE EMAIL. There is no send path in this block and there
// must never be one: the outbound direction is a list of names, emails and
// tags, and the inbound direction is who opened, who clicked and who stopped.
//
// Everything a person reads comes from shared/emailMarketing.js, so the
// preview count on the screen, the sentence in the sync log and the number in
// the campaign list are one computation rather than three that drift.
const emailProviderRow = async (orgId, provider) => {
  const [row] = await query(
    `SELECT * FROM email_marketing_connections WHERE org_id=? AND provider=? AND status <> 'disconnected'`,
    [orgId, provider]);
  return row || null;
};

// The people in each mapped group, resolved through the SAME segment resolver
// the campaign sender uses. `memberOf` is the set of audience ids a person is
// in, which is what turns the org's mapping into that person's tags.
async function audienceMembership(orgId, audienceIds) {
  return (await everybodyIn(orgId, audienceIds)).people;
}
// FIX-160: `people` are those in the groups. `everyone` is every record, the Trash included when `trash` is set, because
// whose tag comes off is asked of everybody and not only of who is still in a group. `missing`: groups that aren't there now
// (in the Trash), whose tags are left as they are.
const lc = e => String(e || "").trim().toLowerCase();
async function everybodyIn(orgId, audienceIds, { trash = false } = {}) {
  const A = await import("../../shared/audiences.js");
  const donors = await query(
    `SELECT id, name, email, deceased, do_not_contact, do_not_email, email_unreachable, is_sample, do_not_solicit,
            stage, capacity_tier, total_giving, person_types, tags, auto_email, deleted_at
       FROM donors WHERE org_id=? AND (?::boolean OR deleted_at IS NULL)`, [orgId, trash]);
  const live = donors.filter(d => !d.deleted_at), missing = [];
  // MAILCHIMP-1: DEMO PEOPLE NEVER LEAVE STEWARD. The sample rows carry
  // `is_sample`; the 1,000-donor demonstration file carries the tag
  // `demo-file` instead (scripts/once/build89-demo-seed.js), and a demonstration
  // org is demonstration through and through. All three are sample here.
  const [orgFlags] = await query(`SELECT org_kind FROM orgs WHERE id=?`, [orgId]);
  const demoOrg = require("../orgs/orgKind").isDemoOrg(orgFlags);
  const isDemoTagged = t => {
    try { const a = Array.isArray(t) ? t : JSON.parse(t || "[]"); return Array.isArray(a) && a.includes("demo-file"); }
    catch { return false; }
  };
  // BUILD-94's opt-out truth, read once: `do_not_email` on the record OR a row
  // in `email_suppressions`. One definition, asked here, passed to the pure
  // module. INT-3 adds no second flag.
  const sup = await query(
    `SELECT LOWER(email) AS email FROM email_suppressions WHERE org_id IS NULL OR org_id=?`, [orgId]);
  const suppressed = new Set(sup.map(r => r.email).filter(Boolean));

  const memberOf = new Map();
  for (const audienceId of audienceIds) {
    let segment;
    if (A.isBuiltInId(audienceId)) {
      segment = A.segmentFor(A.builtInById(audienceId));
    } else {
      const [saved] = await query(`SELECT segment FROM audiences WHERE id=? AND org_id=?`, [audienceId, orgId]);
      if (!saved) { missing.push(audienceId); continue; }
      // PARITY-1 Part D — through the audience door, so a Group (static or by
      // rule) resolves to its members exactly as a campaign's would.
      segment = { mode: "audience", audienceId };
    }
    const resolved = await resolveSegmentSpec(segment, orgId);
    for (const d of filterBySegment(live, resolved)) {
      if (!memberOf.has(d.id)) memberOf.set(d.id, []);
      memberOf.get(d.id).push(audienceId);
    }
  }
  const everyone = donors
    .map(d => ({
      id: d.id, name: d.name, email: d.email,
      deceased: d.deceased === true,
      doNotContact: d.do_not_contact === true,
      optedOut: d.do_not_email === true || suppressed.has(String(d.email || "").toLowerCase()),
      emailUnreachable: d.email_unreachable === true,
      isSample: d.is_sample === true || demoOrg || isDemoTagged(d.tags),
      memberOf: memberOf.get(d.id) || [],
      inTrash: !!d.deleted_at,
      noAsk: d.do_not_solicit === true,
    }));
  // FIX-160, FIX-132's rule: a no from either person covers the address they share. Deceased is about the person only.
  const saidNo = new Set(everyone.filter(p => !p.inTrash && (p.doNotContact || p.optedOut || p.emailUnreachable)).map(p => lc(p.email)).filter(Boolean));
  for (const p of everyone) p.sharedNo = !p.inTrash && saidNo.has(lc(p.email)) && !(p.doNotContact || p.optedOut || p.emailUnreachable);
  return { people: everyone.filter(p => memberOf.has(p.id)), everyone, missing, suppressed };
}

// ── THE TWO FETCHERS ───────────────────────────────────────────────────────
// Everything provider-specific is here and nothing else is. The judgement is
// in shared/emailMarketing.js; these only speak HTTP and shape what comes
// back into the one shape that module expects.
//
// A token for the email tools comes from the same `accessTokenFor` the
// bookkeeping path uses, so a Constant Contact token refreshes five minutes
// before expiry and once more on a 401, and Mailchimp's never-expiring token
// simply never triggers it.
// MAILCHIMP_API_BASE is the stand-in seam (tests/mailchimp1-sync.test.js), the
// same shape as INTUIT_API_BASE. Unset in production, where the data centre wins.
const mailchimpBase = row => process.env.MAILCHIMP_API_BASE || `https://${row.server_prefix}.api.mailchimp.com/3.0`;
// CONNECT-2: the same stand-in seam for Constant Contact, read at CALL time so
// a test boot's CONSTANT_CONTACT_API_BASE is honoured. Unset in production.
const ccBase = () => process.env.CONSTANT_CONTACT_API_BASE || "https://api.cc.email/v3";
// How many pages of one Constant Contact campaign report a run reads. Who asked to stop is read to the end (emailToolList.js).
const CC_MAX_PAGES = 20;

// FIX-160 item 5: THE TOOL SAYS "SLOW DOWN" (429). Constant Contact takes four requests a second, so its requests leave a
// quarter of a second apart, and a 429 from either tool waits and asks the same thing again, five times. A tool that wants
// longer than half a minute is asked on the next read instead.
const CC_GAP_MS = 250, SLOW_TRIES = 5, SLOW_MAX_MS = 30000;
const pause = ms => new Promise(done => setTimeout(done, ms));
let ccNextAt = 0;
async function ccTurn() {
  const now = Date.now(), at = Math.max(now, ccNextAt);
  ccNextAt = at + CC_GAP_MS;
  if (at > now) await pause(at - now);
}
function slowWaitMs(r, attempt) {
  const h = r.headers.get("retry-after");
  if (!h) return 500 * 2 ** attempt;
  const ms = /^\d+(\.\d+)?$/.test(h.trim()) ? Number(h) * 1000 : Date.parse(h) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, ms) : 500 * 2 ** attempt;
}

async function emailToolFetch(orgId, provider, row, path, { method = "GET", body = null, still = null } = {}) {
  const first = await accessTokenFor(orgId, row, provider);
  // `accessTokenFor` answers with a refusal shape rather than throwing, and
  // that refusal is already the sentence a person should read.
  if (!first.ok) { const e = new Error(first.body.sentence); e.status = first.status; throw e; }
  const base = provider === "mailchimp" ? mailchimpBase(row) : ccBase();
  const once = async t => {
    if (provider === "constantcontact") await ccTurn();
    // Asked last of all: the turns and the waits below can add up to minutes, and somebody may have asked to stop meanwhile.
    if (still && !(await still())) { const e = new Error("No longer to be sent."); e.held = true; throw e; }
    return fetch(base + path, {
      method,
      headers: { Authorization: "Bearer " + t, Accept: "application/json",
                 ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }).catch(e => { e.fromTool = true; throw e; });   // FIX-160: no answer at all, which is the tool's and not Steward's own fault
  };
  const call = async t => {
    let r = await once(t);
    for (let i = 0; r.status === 429 && i < SLOW_TRIES; i++) {
      const wait = slowWaitMs(r, i);
      if (wait > SLOW_MAX_MS) break;
      await pause(wait);
      r = await once(t);
    }
    return r;
  };
  let r = await call(first.accessToken);
  // A 401 gets ONE forced renewal and one retry. More than one is how a
  // revoked connection turns into a loop against somebody else's rate limit.
  if (r.status === 401) {
    const again = await accessTokenFor(orgId, row, provider, { force: first.accessToken });
    if (again.ok) r = await call(again.accessToken);
    else if (again.outage) { const e = new Error(again.body.sentence); e.status = again.status; throw e; }   // FIX-296: their sign-in is down, not the permission
  }
  if (!r.ok) {
    const text = await r.text().catch(() => "");
    // The STATUS goes to the console; the customer reads plain words.
    console.error(`[email-marketing] ${provider} ${path} answered ${r.status}`);
    const err = new Error(providerErrorSentence(provider, r.status, text));
    err.status = r.status;
    err.providerBody = text;
    err.fromTool = true;
    throw err;
  }
  // An answer to a write may be empty: Mailchimp's tag call answers with nothing.
  if (method !== "GET") return r.json().catch(() => ({}));
  // FIX-208: AN ANSWER THAT CAN'T BE READ IS NOT AN EMPTY ONE. Cut off, it was taken as "nobody unsubscribed", and the people who had
  // were sent back to the tool. The same for a list of people with no list in it.
  const got = await r.json().catch(() => null), list = /^\/lists\/[^/]+\/members\?/.test(path) ? "members" : /^\/contacts\?/.test(path) ? "contacts" : null;
  if (!got || typeof got !== "object" || (list && !Array.isArray(got[list]))) {
    console.error(`[email-marketing] ${provider} ${path.split("?")[0]} gave an answer that couldn't be read`);
    const err = new Error(`${provider === "mailchimp" ? "Mailchimp" : "Constant Contact"}'s answer was cut off. Steward will try again on the next check.`);
    err.status = 502; err.fromTool = true; throw err;
  }
  return got;
}

// The provider's refusal in words a person can act on. A raw status code on a
// customer's screen tells her nothing she can do.
function providerErrorSentence(provider, status, text) {
  const label = provider === "mailchimp" ? "Mailchimp" : "Constant Contact";
  if (status === 401 || status === 403)
    return `${label} no longer accepts Steward's permission. Reconnect it and nothing else is needed.`;
  if (status === 404) return `${label} could not find that list. It may have been deleted there.`;
  if (status === 429) return `${label} asked Steward to slow down. It will try again on the next check.`;
  if (status >= 500) return `${label} is having trouble at their end. Steward will try again on the next check.`;
  const snippet = String(text || "").slice(0, 160).replace(/\s+/g, " ").trim();
  return `${label} refused the request${snippet ? `: ${snippet}` : ""}.`;
}

/** The audiences or lists this account holds, for the mapping screen. */
async function providerAudiences(orgId, provider, row) {
  if (provider === "mailchimp") {
    const body = await emailToolFetch(orgId, provider, row, "/lists?count=100&fields=lists.id,lists.name,lists.stats.member_count");
    return (body.lists || []).map(l => ({ id: l.id, name: l.name, members: l.stats?.member_count ?? null }));
  }
  const body = await emailToolFetch(orgId, provider, row, "/contact_lists?limit=100");
  return (body.lists || []).map(l => ({ id: l.list_id, name: l.name, members: l.membership_count ?? null }));
}

/** The addresses the tool already holds, so "new to Mailchimp" is a real count: { emails, whole }. */
async function knownEmails(orgId, provider, row) {
  const mapping = row.mapping
    ? (typeof row.mapping === "string" ? JSON.parse(row.mapping || "null") : row.mapping) : null;
  const audienceId = mapping?.audienceId || row.audience_id;
  if (!audienceId) return { emails: [], whole: true };
  const emails = [], id = encodeURIComponent(audienceId), mc = provider === "mailchimp";
  const list = await readList({ provider, withinMs: PREVIEW_MS, ask: path => emailToolFetch(orgId, provider, row, path),
    path: mc ? `/lists/${id}/members?` : `/contacts?lists=${id}&limit=500&include=email_address`,
    take: async rows => { emails.push(...rows.map(r => (mc ? r.email_address : r.email_address?.address)).filter(Boolean)); } });
  return { emails, whole: list.finished };
}

// WHAT IS CONNECTED, AND WHAT IT IS SET TO. Read-only, and it never returns a
// token, a webhook secret or a prefix of either.
app.get("/email-marketing", requireAuth, wrap(async (req, res) => {
  const EM = await emailMarketingMod();
  const O = await oauthMod();
  const A = await import("../../shared/audiences.js");
  const orgId = req.user.orgId;
  const rows = await query(
    `SELECT * FROM email_marketing_connections WHERE org_id=? AND status <> 'disconnected'`, [orgId]);
  const saved = await query(`SELECT id, name, description, kind FROM audiences WHERE org_id=? ORDER BY name`, [orgId]);
  const byProvider = Object.fromEntries(rows.map(r => [r.provider, r]));
  const providers = EM.PROVIDER_KEYS.map(k => {
    const p = EM.PROVIDERS[k];
    const row = byProvider[k] || null;
    const mapping = row && row.mapping
      ? (typeof row.mapping === "string" ? JSON.parse(row.mapping || "null") : row.mapping) : null;
    const { values, names } = oauthEnv(p.oauthKey, O.ENV_VARS);
    const missing = ["clientId", "clientSecret", "redirectUri"].filter(f => !values[f]).map(f => names[f]);
    return {
      key: k, label: p.label, audienceNoun: p.audienceNoun, tagNoun: p.tagNoun,
      webhooks: p.webhooks, help: p.help, steps: p.steps,
      scopeSentence: O.PROVIDERS[p.oauthKey]?.scopeSentence || null,
      configured: missing.length === 0, missing,
      connected: !!row,
      accountName: row?.account_name || null,
      audienceId: mapping?.audienceId || null,
      audienceName: row?.audience_name || null,
      mapping: mapping?.groups || null,
      mapped: !!(mapping && mapping.audienceId),
      // Booleans only. The secret itself never crosses to the browser.
      webhookConfigured: !!row?.webhook_secret,
      lastSyncedAt: row?.last_synced_at || null,
      lastPushedCount: row?.last_pushed_count ?? null,
      lastUpdatedCount: row?.last_updated_count ?? null,
      pushOn: mapping?.push === true,
      lastError: row?.last_error || null,
      lastErrorAt: row?.last_error_at || null,
      sentence: !missing.length ? null
        : `Steward cannot open ${p.label}'s consent screen yet: ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not set.`,
    };
  });
  res.json({
    providers,
    // The groups an org may map, built-ins plus its own saved audiences. One
    // list, from the module that already defines them.
    groups: [...A.BUILT_IN_AUDIENCES.map(a => ({ id: a.id, name: a.name, description: a.description })),
             // PARITY-1 Part D — Groups are here too; `kind` lets the card mark
             // a group by rule with its lightning.
             ...saved.map(a => ({ id: a.id, name: a.name, description: a.description || null, kind: a.kind || null }))],
    fieldsPushed: EM.FIELDS_PUSHED, fieldsSentence: EM.FIELDS_PUSHED_SENTENCE,
    restrictiveSentence: EM.RESTRICTIVE_SENTENCE,
    definition: "The email tool your organization sends from. Steward reads who opened, clicked and asked to stop. It adds people to your list only if you turn that on. It never sends the email.",
  });
}));

// FIX-159: the people the preview counts as marked do not ask for money, by name.
require("../core/emailToolPeople").onMarked(async (orgId, audienceIds) => {
  const EM = await emailMarketingMod();
  return (await audienceMembership(orgId, audienceIds)).filter(p => p.noAsk && EM.pushDecision(p).push);
});

// THE PREVIEW. Nothing has been pushed at this point and nothing is pushed by
// this route: it counts, and it says who is held back and why.
app.post("/email-marketing/:provider/preview", requireAuth, requireAdmin, wrap(async (req, res) => {
  const EM = await emailMarketingMod();
  const provider = String(req.params.provider || "");
  if (!EM.isProvider(provider)) return res.status(404).json({ error: "unknown_provider" });
  const groups = (req.body && req.body.groups) || {};
  const audienceIds = Object.keys(groups).filter(k => String(groups[k] || "").trim());
  if (!audienceIds.length) {
    return res.json({ total: 0, newToTool: 0, excluded: [],
      sentence: "Choose at least one group to send.", definition: EM.PREVIEW_DEFINITION });
  }
  const people = await audienceMembership(req.user.orgId, audienceIds);
  // Who the tool already holds. Without a live connection there is nothing to
  // compare against, so "new" is every eligible person, which is the honest
  // answer for an org that has not connected yet.
  const row = await emailProviderRow(req.user.orgId, provider);
  const known = row ? await knownEmails(req.user.orgId, provider, row) : { emails: [], whole: true };
  // FIX-208: a list that wasn't read to its end can't say who is new there, so no number is given.
  const counts = EM.previewCounts(people, { mapping: groups, knownEmails: known.whole ? known.emails : null });
  const marked = people.filter(p => p.noAsk && EM.pushDecision(p).push);
  res.json({
    total: counts.total, newToTool: counts.newToTool, alreadyThere: counts.alreadyThere,
    excluded: counts.excluded, excludedTotal: counts.excludedTotal,
    sentence: EM.previewSentence(counts, provider),
    definition: EM.PREVIEW_DEFINITION,
    noAsk: marked.length ? { ...EM.noAskPreview(marked.length, provider), source: { key: "email-tool-no-ask", params: { groups: audienceIds.join(",") } } } : null,
    fieldsSentence: EM.FIELDS_PUSHED_SENTENCE,
  });
}));

// SAVE THE MAPPING. This is the consent: until a mapping exists, no sync runs
// and nothing has ever left Steward for this provider.
app.post("/email-marketing/:provider/mapping", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const EM = await emailMarketingMod();
  const provider = String(req.params.provider || "");
  if (!EM.isProvider(provider)) return res.status(404).json({ error: "unknown_provider" });
  const row = await emailProviderRow(req.user.orgId, provider);
  if (!row) return res.status(409).json({ error: "not_connected",
    sentence: `Connect ${EM.providerLabel(provider)} first.` });
  const v = EM.validateMapping({ ...(req.body || {}), provider });
  if (!v.ok) return res.status(400).json({ error: v.errors[0], errors: v.errors });
  await run(
    `UPDATE email_marketing_connections
        SET mapping=?::jsonb, audience_id=?, audience_name=?, updated_at=NOW(),
            push_round=NULL, last_note=NULL
      WHERE id=? AND org_id=?`,
    [JSON.stringify(v.value), v.value.audienceId, v.value.audienceName, row.id, req.user.orgId]);
  await writeAuditLog(req.user.orgId, actor(req).id, actor(req).name,
    "email_marketing_mapping_saved", "connection", provider,
    { audienceId: v.value.audienceId, push: v.value.push, groups: Object.keys(v.value.groups).length }).catch(() => {});
  res.json({ ok: true,
    sentence: v.value.push
      ? `Saved. Steward will read that ${EM.audienceNoun(provider)} and add the people you chose to it. It never sends the email.`
      : `Saved. Steward will read who opened, clicked and asked to stop. It adds nobody to that ${EM.audienceNoun(provider)}.` });
}));

// THE TOOL'S OWN AUDIENCES OR LISTS, for the mapping screen to choose from.
app.get("/email-marketing/:provider/audiences", requireAuth, requireAdmin, wrap(async (req, res) => {
  const EM = await emailMarketingMod();
  const provider = String(req.params.provider || "");
  if (!EM.isProvider(provider)) return res.status(404).json({ error: "unknown_provider" });
  const row = await emailProviderRow(req.user.orgId, provider);
  if (!row) return res.status(409).json({ error: "not_connected",
    sentence: `Connect ${EM.providerLabel(provider)} first.` });
  // HONEST-1 item 1: a connection on file with no sign-in held (the demonstration file holds none,
  // by design) said "Mailchimp is not connected" under a card that says Connected. Say what is true.
  if (!row.credentials_sealed) {
    const [o] = await query("SELECT org_kind FROM orgs WHERE id=?", [req.user.orgId]);
    const demo = require("../orgs/orgKind").isDemoOrg(o || {});
    return res.status(409).json({ error: "no_sign_in", couldNotAsk: true,
      sentence: demo
        ? `This is the demonstration file's example ${EM.providerLabel(provider)} connection. It holds no sign-in, so Steward can't list its ${EM.audienceNoun(provider)}s; the one shown is the example's.`
        : `Steward holds no sign-in for ${EM.providerLabel(provider)} here, so it can't list your ${EM.audienceNoun(provider)}s. Disconnect and connect it again.` });
  }
  try {
    const audiences = await providerAudiences(req.user.orgId, provider, row);
    res.json({ audiences, noun: EM.audienceNoun(provider) });
  } catch (e) {
    await noteEmailToolError(req.user.orgId, row.id, e.message, e.status);
    // The STATUS the provider (or the refusal) carried, so the panel can tell
    // "Steward could not ask" apart from "there are none there".
    res.status(e.status && NOT_AN_INCIDENT.includes(e.status) ? e.status : 502)
       .json({ error: "provider_error", sentence: e.message, couldNotAsk: true });
  }
}));

// ── ONE SYNC ───────────────────────────────────────────────────────────────
// Out: the mapped people, as name, email and tags. In: the campaigns, the
// activity, and the unsubscribes. Both directions in one run, because the
// order matters: the opt-outs come IN FIRST so that the push that follows can
// never re-add somebody who unsubscribed since the last run.
app.post("/email-marketing/:provider/sync", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const EM = await emailMarketingMod();
  const provider = String(req.params.provider || "");
  if (!EM.isProvider(provider)) return res.status(404).json({ error: "unknown_provider" });
  const orgId = req.user.orgId;
  const row = await emailProviderRow(orgId, provider);
  if (!row) return res.status(409).json({ error: "not_connected",
    sentence: `Connect ${EM.providerLabel(provider)} first.` });
  const mapping = row.mapping
    ? (typeof row.mapping === "string" ? JSON.parse(row.mapping || "null") : row.mapping) : null;
  if (!mapping || !mapping.audienceId) return res.status(409).json({ error: "not_mapped",
    sentence: `Choose which ${EM.audienceNoun(provider)} to keep in step first. Steward has sent nothing.` });

  // SEND-GATE-1: a person pressed Sync, so this run may push everybody eligible.
  const out = await runEmailSync(orgId, provider, row, mapping, { staffClick: true, who: actor(req) });
  if (out.busy) return res.status(409).json({ error: "already_reading", sentence: out.sentence });
  if (!out.ok) return res.status(502).json({ error: "sync_failed", sentence: out.sentence });
  res.json({ ok: true, pushed: out.pushed, campaigns: out.campaigns, optOuts: out.optOuts,
             updated: out.updated, refused: out.refused, skipped: out.skipped || 0, sentence: out.sentence });
}));

/**
 * ONE SYNC, used by the button and by the daily tick alike, so the thing that
 * runs unattended every night is the same thing somebody watched succeed.
 *
 * THE ORDER IS THE SAFETY. Opt-outs come in BEFORE the push. If the push ran
 * first, somebody who unsubscribed in Mailchimp an hour ago would be read as
 * still eligible by Steward, pushed back with the subscribed tag set, and only
 * then read as unsubscribed. The window would be small and the mistake would be
 * the exact one this build exists to prevent.
 */
async function runEmailSync(orgId, provider, row, mapping, { staffClick = false, who = null } = {}) {
  const EM = await emailMarketingMod();
  // FIX-160: ONE READ OF A CONNECTION AT A TIME. A read can now take minutes, and two at once would each ask for the same
  // tags. The claim is renewed every minute while the read goes on, so one that died is taken over after five.
  const claimed = await query(
    `UPDATE email_marketing_connections SET last_tried_at=NOW(), reading_since=NOW()
      WHERE id=? AND (reading_since IS NULL OR reading_since < NOW() - INTERVAL '5 minutes') RETURNING tag_jobs, push_round`, [row.id]);
  if (!claimed.length) return { ok: false, busy: true, sentence: `Steward is already reading ${EM.providerLabel(provider)}. Look again in a few minutes.` };
  Object.assign(row, claimed[0]);
  const beat = setInterval(() => { run(`UPDATE email_marketing_connections SET reading_since=NOW() WHERE id=?`, [row.id]).catch(() => {}); }, 60000);
  try { return await readAndPush(orgId, provider, row, mapping, { staffClick, who }); }
  finally {
    clearInterval(beat);
    await run(`UPDATE email_marketing_connections SET reading_since=NULL WHERE id=?`, [row.id]).catch(() => {});
  }
}
async function readAndPush(orgId, provider, row, mapping, { staffClick, who }) {
  const EM = await emailMarketingMod();
  // MAILCHIMP-1: THE RECORDS THIS RUN CHANGED, counted once each however
  // many things it learned about them.
  const touched = new Set();
  // CONNECT-2: what one run learns about rows it could not use, and the
  // addresses the TOOL itself says are unsubscribed. The second set is handed
  // to the push, because Constant Contact's upsert re-subscribes an
  // unsubscribed contact (see pushAudience) and the only safe answer is never
  // to offer it one.
  const runCtx = { skipped: 0, toolUnsubscribed: new Set(), staffClick,
    who: who || { id: `system:email-marketing/${provider}`, name: "Email" } };
  try {
    const optOuts = await pullOptOuts(orgId, provider, row, mapping.audienceId, touched, runCtx);
    // FIX-208: HALF A LIST NEVER LOOKS WHOLE. Somebody not read yet may have asked to stop, so nobody is added, no tag changes, and
    // "Last read" keeps its time. The line is on the card until a read gets to the end. It is saved before the campaigns are read,
    // and a tool that says "slow down" isn't asked for them.
    if (runCtx.unread) {
      const note = EM.unreadSentence({ provider, adding: mapping.push === true, ...runCtx.unread });
      await run(`UPDATE email_marketing_connections SET status='active', last_note=?, last_error=NULL, last_error_at=NULL, updated_at=NOW()
                  WHERE id=? AND status <> 'disconnected'`, [note, row.id]);
      const campaigns = runCtx.unread.slow ? 0 : await pullCampaigns(orgId, provider, row, touched, runCtx).catch(e => { if (e.status === 429) return 0; throw e; });
      return { ok: true, pushed: 0, campaigns, optOuts, updated: touched.size, refused: [], skipped: runCtx.skipped,
               sentence: EM.syncSentence({ provider, campaigns, optOuts, updated: touched.size, skipped: runCtx.skipped, note }) };
    }
    const campaigns = await pullCampaigns(orgId, provider, row, touched, runCtx);
    const { pushed, refused, note, tagsLater } = await pushAudience(orgId, provider, row, mapping, runCtx);
    // ONE REFUSED ADDRESS IS A ROW, NOT AN OUTAGE. Before MAILCHIMP-1 the first
    // address Mailchimp refused threw out of the push, this whole run was
    // recorded as an error, and the card read BROKEN with "Please provide a
    // valid email address" while the connection itself was fine. The refusals
    // are kept on the connection, listed on the card, and the status stays
    // active. BROKEN is for a dead connection only.
    await run(
      `UPDATE email_marketing_connections
          SET status='active', last_synced_at=NOW(), last_pushed_count=?, last_updated_count=?,
              last_refused=?::jsonb, last_note=?, last_error=NULL, last_error_at=NULL, updated_at=NOW()
        WHERE id=? AND status <> 'disconnected' AND mapping->>'audienceId' = ?`,   // FIX-208: another list chosen meanwhile hasn't been read
      [pushed, touched.size, JSON.stringify(refused.slice(0, REFUSED_KEPT)), note, row.id, String(mapping.audienceId)]);
    return { ok: true, pushed, campaigns, optOuts, updated: touched.size, refused, skipped: runCtx.skipped,
             sentence: EM.syncSentence({ provider, pushed, campaigns, optOuts,
                                         updated: touched.size, refused: refused.length, skipped: runCtx.skipped,
                                         tagsLater: staffClick && tagsLater, note }) };
  } catch (e) {
    // FIX-160: still "slow down" after five waits. Nothing is broken, so the card stays as it was and says so.
    if (e.status === 429) await run(`UPDATE email_marketing_connections SET last_note=?, updated_at=NOW() WHERE id=?`, [e.message, row.id]).catch(() => {});
    await noteEmailToolError(orgId, row.id, e.message, e.status);
    return { ok: false, sentence: e.message };
  }
}

/**
 * THE DAILY PULL. Every mapped connection, once a day, riding the existing
 * tick rather than a second scheduler. A connection with no mapping is skipped
 * because it has never been told what to send, and a failure on one org is
 * recorded on that org's card and never stops the rest.
 */
sharedProcessEmailMarketing = async function processEmailMarketing(orgId = null, { catchingUp = false } = {}) {
  const rows = await query(
    `SELECT * FROM email_marketing_connections
      WHERE ${require("../orgs/asleep")[catchingUp ? "AWAKE_ORG" : "CAUGHT_UP_ORG"]("org_id")} AND status <> 'disconnected' AND mapping IS NOT NULL AND (?::text IS NULL OR org_id=?)`, [orgId, orgId]);
  let ran = 0, failed = 0, busy = 0;
  for (const row of rows) {
    const mapping = typeof row.mapping === "string" ? JSON.parse(row.mapping || "null") : row.mapping;
    if (!mapping || !mapping.audienceId) continue;
    const out = await runEmailSync(row.org_id, row.provider, row, mapping).catch(e => ({ ok: false, sentence: e.message }));
    if (out.ok) ran++; else if (out.busy) busy++; else failed++;   // busy: somebody pressed Read now and it is still going
  }
  return { ran, failed, ...(busy ? { busy } : {}) };
};

// FIX-160: the ops/test door onto the nightly read, this org only (the /qbo/auto-sync/run shape). The same rules as the
// night: nobody whose automatic email is off is added, and nothing is added or tagged before the first press.
app.post("/email-marketing/nightly/run", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  res.json(await sharedProcessEmailMarketing(req.user.orgId));
}));

// A failure is recorded where INT-1's watching layer reads it, so the card goes
// broken and the incident email is the one that already exists.
//
// BUT NOT EVERY REFUSAL IS A BREAKAGE. A connection with no stored credentials
// (every demo row, and every org before it finishes connecting) cannot be
// asked anything, and asking it is not the provider failing: it is Steward
// declining to call out. Recording that as `status='error'` turned the
// demonstration file's healthy Mailchimp card BROKEN the moment somebody opened
// the mapping panel, and left it that way. A missing credential is a state, not
// an incident.
const NOT_AN_INCIDENT = [409, 503];
// How many refused addresses a connection keeps for the card to list.
const REFUSED_KEPT = 500;
// FIX-160: how many people one press sends, while somebody waits on the button, and how many one night does.
const PRESS_PEOPLE = 500, NIGHT_PEOPLE = 2000;
// FIX-208: how long the preview reads the tool's list while somebody waits for the count.
const PREVIEW_MS = 25000;
async function noteEmailToolError(orgId, id, sentence, status) {
  if (status && (NOT_AN_INCIDENT.includes(status) || status === 429)) return;   // FIX-160: "slow down" is not a breakage
  await run(
    `UPDATE email_marketing_connections SET status='error', last_error=?, last_error_at=NOW(), updated_at=NOW()
      WHERE id=? AND org_id=? AND status <> 'disconnected'`, [String(sentence || "").slice(0, 400), id, orgId]).catch(() => {});
}

// FIX-208: and for the list this read began with. Another one can be chosen while it goes.
const stillOn = async (id, audienceId) => !!(await query(
  `SELECT 1 FROM email_marketing_connections WHERE id=? AND status <> 'disconnected' AND mapping->>'push' = 'true' AND mapping->>'audienceId' = ?`, [id, String(audienceId)])).length;

// FIX-160: WHAT THE MARKS SAY THIS MINUTE, for the addresses about to be asked about. `person`: may still be signed up.
// `add` and `off`: the address may still have a tag put on, or taken off. A no from anybody at the address covers it.
const marksNow = (orgId, everyone) => {
  const ids = new Map();
  for (const p of everyone) { const e = lc(p.email); if (e) ids.set(e, [...(ids.get(e) || []), p.id]); }
  return async emails => {
    const rows = await AT_ADDRESS.marksAt(orgId, emails, emails.flatMap(e => ids.get(e) || []));
    const sup = await query(`SELECT LOWER(email) AS email FROM email_suppressions WHERE (org_id IS NULL OR org_id=?) AND LOWER(email) = ANY(?::text[])`, [orgId, emails]);
    const no = new Set(sup.map(r => r.email)), alive = new Set(), dead = new Set(), byId = new Map(rows.map(r => [r.id, r]));
    for (const r of rows) { if (r.saysNo) no.add(r.email); (r.deceased ? dead : alive).add(r.email); }
    return { person: p => { const r = byId.get(p.id); return !!r && !r.deceased && r.email === p.email && !no.has(p.email); },
             add: e => !no.has(e) && alive.has(e),
             off: e => !no.has(e) && (alive.has(e) || !dead.has(e)) };
  };
};

/**
 * OUT. Name, email and tags, and nothing else: `FIELDS_PUSHED` is the pinned
 * list and the payload below is built from it, so adding a field is a change to
 * that list and a decision somebody makes on purpose.
 *
 * Nobody excluded by `pushDecision` is in this payload, which is what makes
 * "an unsubscribed person is never pushed again" true by construction rather
 * than by a filter somebody has to remember.
 */
async function pushAudience(orgId, provider, row, mapping, runCtx = { toolUnsubscribed: new Set() }) {
  const EM = await emailMarketingMod();
  // MAILCHIMP-1: NOTHING IS ADDED UNLESS SHE TURNED ADDING ON. A mapping saved
  // before this build has no `push` and so pushes nothing: choosing an
  // audience to read from was never the same decision as filling it.
  const nothing = { pushed: 0, refused: [], note: null, tagsLater: false };
  if (mapping.push !== true) return nothing;
  // FIX-160: THE NIGHT STARTS NOTHING. In both tools joining a list, and in Constant Contact a tag too, can start an automatic
  // email, so nobody is added and no tag goes on that a person pressing Read now didn't ask for. The night sends the rest of a
  // press that stopped, asks again for tags a press asked for, and takes tags off people who left.
  const press = runCtx.staffClick, readAll = () => everybodyIn(orgId, Object.keys(mapping.groups || {}), { trash: true });
  let all = await readAll();
  const people = all.people, counts = EM.previewCounts(people, { mapping: mapping.groups });
  const byId = new Map(people.map(p => [p.id, p]));
  // CONNECT-2: NEVER OFFER THE TOOL SOMEBODY IT SAYS ASKED TO STOP. The
  // opt-out read just before this normally makes them ineligible already;
  // this catches an address the tool holds as unsubscribed that Steward could
  // not match (a second record, a changed address) and would otherwise push.
  const may = counts.people.filter(p => !runCtx.toolUnsubscribed.has(p.email)).sort((x, y) => (x.id < y.id ? -1 : 1));
  // FIX-160 item 5: A READ THAT HAD TO STOP IS FINISHED BY THE NEXT ONE. `round` holds who has gone and who hasn't, those with
  // the address and tags they were pressed for. The next read, the night's included, takes them first, and the night only them.
  const saved = typeof row.push_round === "string" ? JSON.parse(row.push_round || "null") : row.push_round;
  const round = saved && saved.audienceId === mapping.audienceId ? saved : { audienceId: mapping.audienceId, gone: [], left: [], refused: 0 };
  const goneSet = new Set(round.gone), left = new Map(round.left.map(p => [p.id, p]));
  const due = may.filter(p => !goneSet.has(p.id) && (press || (left.get(p.id) || {}).email === p.email))
    .sort((x, y) => left.has(y.id) - left.has(x.id));
  const cap = press ? PRESS_PEOPLE : NIGHT_PEOPLE;
  const marks = marksNow(orgId, all.everyone);
  let pushed = 0, slow = false, held = 0;
  const refused = [], done = new Set(), went = new Map();
  // Asked before the first person too: the unsubscribes alone can take minutes to read (FIX-208).
  if (!(await stillOn(row.id, mapping.audienceId))) return nothing;
  for (const p of due) {
    if (done.size >= cap) break;
    // A read can take minutes. Disconnected, or adding turned off, while it goes: it stops there, and so do the tags.
    if (done.size && done.size % 25 === 0 && !(await stillOn(row.id, mapping.audienceId))) return { ...nothing, pushed, refused };
    // Read again right before they are sent (emailToolFetch): the read may have been going for minutes.
    const still = async () => (await marks([p.email])).person(p);
    const person = byId.get(p.id);
    const [firstName, ...rest] = String(require("../../shared/spokenName.cjs").nameIsAddress(person.name) ? "" : person.name || "")   // FIX-212: never an address as their name
     .trim().split(/\s+/);
    try {
    if (provider === "mailchimp") {
      // Mailchimp keys a member by the MD5 of the lowercased address, and PUT
      // is an upsert. `status_if_new: subscribed` is deliberate: it sets the
      // status only for somebody Mailchimp has never seen, so an existing
      // unsubscribed contact is left exactly as they are. Sending `status`
      // instead would re-subscribe them, which is the one thing this build
      // must never do.
      const hash = crypto.createHash("md5").update(p.email).digest("hex");
      // FIX-160: the tags go on their own call below. Mailchimp's release note of 24 Jan 2022 says this one hadn't given them
      // to somebody already there.
      const answer = await emailToolFetch(orgId, provider, row,
        `/lists/${encodeURIComponent(mapping.audienceId)}/members/${hash}`,
        { method: "PUT", still, body: {
          email_address: p.email, status_if_new: "subscribed",
          merge_fields: { FNAME: firstName || "", LNAME: rest.join(" ") },
        } });
      went.set(p.email, { ref: null, answer });
    } else {
      // Constant Contact's upsert takes the list membership by id. It does NOT
      // leave an unsubscribed contact alone: its own guide says sign_up_form
      // "may set the contact's email permission policy as having given you
      // explicit permission" even when the contact is unsubscribed
      // (developer.constantcontact.com/api_guide/contacts_create_or_update.html,
      // read 11 Oct 2026). That is why the loop above skips every address the
      // tool reported unsubscribed in this same run, and why the push is off
      // unless she turned it on.
      const made = await emailToolFetch(orgId, provider, row, "/contacts/sign_up_form",
        { method: "POST", still, body: {
          email_address: p.email, first_name: firstName || "", last_name: rest.join(" "),
          list_memberships: [mapping.audienceId],
        } });
      went.set(p.email, { ref: made.contact_id || null });
    }
    } catch (e) {
      // A 400 or 422 is the tool refusing THIS address. Anything else (a
      // revoked token, a deleted list, the tool down or rate-limiting) is
      // about the connection, and stops the run as it always did. FIX-160: except
      // "slow down", which keeps what was done and leaves the rest for next time.
      if (e.held) { done.add(p.id); held++; continue; }
      if (e.status === 429) { slow = true; break; }
      if (e.status !== 400 && e.status !== 422) throw e;
      refused.push({ donorId: p.id, name: person.name || null, email: p.email,
                     reason: EM.refusalReason(e.providerBody) });
      done.add(p.id);
      continue;
    }
    done.add(p.id);
    pushed++;
  }
  const rest = due.filter(p => !done.has(p.id)), wentSoFar = goneSet.size - round.refused + pushed;
  const next = rest.length ? { audienceId: mapping.audienceId, gone: [...goneSet, ...done], left: rest.map(p => (press ? { id: p.id, email: p.email, tags: p.tags } : left.get(p.id))), refused: round.refused + refused.length + held } : null;
  await run(`UPDATE email_marketing_connections SET push_round=?::jsonb WHERE id=?`, [next ? JSON.stringify(next) : null, row.id]);
  if (done.size && !(await stillOn(row.id, mapping.audienceId))) return { ...nothing, pushed, refused };
  const notes = rest.length ? [EM.partWaySentence({ provider, slow, went: wentSoFar, of: wentSoFar + rest.length, atATime: cap })] : [];

  // ── WHO SHOULD HAVE WHICH TAG (FIX-160) ──────────────────────────────────
  // Worked out from EVERYBODY in the groups, never from who this run may add: the night skips most people, and from its own
  // short list it would strip the tags from all of them. Two people at one address: the address has both people's tags.
  // Read again if people went: that took time, and somebody may have left a group or asked to stop.
  if (done.size) all = await readAll();
  const { everyone, missing, suppressed } = all;
  const want = new Map(), theirs = new Map(), at = new Map();
  for (const p of EM.previewCounts(all.people, { mapping: mapping.groups }).people) want.set(p.email, EM.oneSpelling([...(want.get(p.email) || []), ...p.tags]));
  for (const p of everyone) {
    const e = lc(p.email);
    if (!e) continue;
    const ok = !p.inTrash && EM.pushDecision(p).push, h = at.get(e) || { ok: false, no: false };
    if (ok) h.ok = true;
    // Unsubscribed, do not contact, deceased or bounced: nothing of theirs is touched. From the Trash the same marks count.
    else if (!p.inTrash || p.deceased || p.doNotContact || p.optedOut) {
      h.no = true;
      theirs.set(e, new Set([...(theirs.get(e) || []), ...EM.tagsFor(p.memberOf, mapping.groups).map(TAGS.keyOf)]));
    }
    at.set(e, h);
  }
  const asLeft = new Set(missing.map(id => TAGS.keyOf((mapping.groups || {})[id])));   // a group in the Trash keeps its tag on
  const mayTouch = e => { const h = at.get(e); return !runCtx.toolUnsubscribed.has(e) && !suppressed.has(e) && (!h || h.ok || !h.no); };
  // At night a tag no group has any more stays: the groups were saved again, and that waits for a press like the rest.
  const inUse = new Set(Object.values(mapping.groups || {}).map(TAGS.keyOf));
  // FIX-159: the tag for somebody marked do not ask for money. The night starts this one: a mark set today has to reach the
  // tool before her next appeal there.
  const dna = TAGS.keyOf(EM.NO_ASK_TAG), taggable = new Set(), known = new Map(), samples = new Set(everyone.filter(p => p.isSample).map(p => p.id));
  for (const p of everyone) { const e = lc(p.email); if (e) known.set(e, [...(known.get(e) || []), p.id]); }
  // An address a group of hers gives the same words: that tag is the group's, and follows its rules.
  const grouped = new Set([...want].filter(([, tags]) => tags.some(t => TAGS.keyOf(t) === dna)).map(([e]) => e));
  if (grouped.size) await run(`UPDATE email_tool_tags SET for_mark=false WHERE org_id=? AND provider=? AND tag_key=? AND for_mark AND email = ANY(?::text[])`, [orgId, provider, dna, [...grouped]]);
  const tagged = (await query(`SELECT DISTINCT email FROM email_tool_tags WHERE org_id=? AND provider=? AND tag_key=?`, [orgId, provider, dna])).map(r => r.email);
  const noAsk = await NO_ASK.marksIn(orgId, known, tagged, samples), hasDna = new Set([...tagged, ...noAsk.marked]);
  for (const e of noAsk.marked) if (!runCtx.toolUnsubscribed.has(e)) {
    want.set(e, EM.oneSpelling([...(want.get(e) || []), EM.NO_ASK_TAG]));
    if (!went.has(e)) taggable.add(e);
  }
  // The mark is about being asked, so it reaches somebody Steward may not email otherwise: the tool may still email them.
  const mayTouchTag = (e, k) => (k === dna && noAsk.marked.has(e) ? !runCtx.toolUnsubscribed.has(e) : mayTouch(e));
  const keep = (e, k, r) => k === dna && noAsk.stays(e) ? true : k === dna && r.for_mark ? false : asLeft.has(k) || !!(theirs.get(e) && theirs.get(e).has(k)) || (!press && !inUse.has(k));
  const pressedFor = new Map();
  for (const p of round.left) pressedFor.set(p.email, new Set([...(pressedFor.get(p.email) || []), ...p.tags.map(TAGS.keyOf)]));
  const here = new Map(went);   // and those already there who may need that one tag
  const mayStart = (e, k) => (k === dna && noAsk.marked.has(e)) || (press && !(here.get(e) || {}).already) || !!(pressedFor.get(e) && pressedFor.get(e).has(k));
  // Asked again right before a call. For this tag the person the address is about says it, wherever their record is now.
  const others = marksNow(orgId, everyone);
  const tagMarks = async emails => {
    const m = await others(emails), mine = emails.filter(e => hasDna.has(e)), now = mine.length ? await NO_ASK.read(orgId, mine, known) : null;
    return { add: (e, k) => (k === dna && noAsk.marked.has(e)) || m.add(e), off: (e, k) => m.off(e) && !(k === dna && now && now.stays(e)) };
  };
  const c = { query, run, call: (path, opts) => emailToolFetch(orgId, provider, row, path, opts), orgId, provider,
              connectionId: row.id, audienceId: mapping.audienceId, who: runCtx.who, marks: tagMarks, forMark: (e, k) => k === dna && !grouped.has(e) };
  const jobs = provider === "constantcontact" ? await TAGS.settleJobs(c, row.tag_jobs) : null;
  try { for (const [e, there] of await NO_ASK.alreadyThere(c, taggable, EM.NO_ASK_TAG)) here.set(e, there); }
  catch (e) {
    if (e.status === undefined && !e.fromTool) throw e;   // Steward's own fault, not the tool's
    notes.push(EM.noAskUnreadSentence(provider));
  }
  const tags = await TAGS.applyTags(c, { want, went: here, mayTouch: mayTouchTag, mayStart, keep, budget: cap, jobs });
  notes.push(...EM.tagSentences({ provider, ...tags }));
  return { pushed, refused, note: notes.join(" ") || null, tagsLater: tags.later };
}

/**
 * IN, FIRST. Whoever the tool says is unsubscribed or cleaned is written
 * through BUILD-94's own `recordUnsubscribe`, with the source and the date on
 * the record. Steward never writes the other direction: a contact the tool
 * says is subscribed does NOT un-suppress anybody here, because the more
 * restrictive answer wins and Steward never re-subscribes.
 *
 * FIX-208: the whole list (emailToolList.js), each page saved as it arrives.
 * This read is the only way an unsubscribe there gets here. Constant Contact's
 * unsubscribes are account-wide, so the account is read and not the one list.
 * Not all read: `runCtx.unread` says so, or it throws when the tool failed.
 */
async function pullOptOuts(orgId, provider, row, audienceId, touched, runCtx) {
  const EM = await emailMarketingMod();
  const tool = { key: provider, label: EM.providerLabel(provider) }, org = await orgTz(orgId), mc = provider === "mailchimp";
  let brought = 0, unsaved = 0, read = 0;
  const take = status => async members => {
    const rows = [];
    for (const m of members) {
      const email = lc(mc ? m.email_address : m.email_address?.address);
      // CONNECT-2: ONE BAD ROW NEVER BREAKS THE RUN. A contact with no address,
      // or one no mailbox could have, is counted and passed over.
      if (!email || EM.addressProblem(email) === "malformed") { runCtx.skipped++; continue; }
      const { kind } = EM.optOutFromStatus(status);
      if (kind === "unsubscribed") runCtx.toolUnsubscribed.add(email);
      rows.push({ email, kind, at: mc ? m.last_changed : m.email_address?.opt_out_date });
    }
    try {
      const out = await saveOptOuts({ orgId, org, tool, rows, record: recordUnsubscribe });
      brought += out.saved; unsaved += out.failed;
      for (const id of out.people) touched.add(id);
    } catch (e) { unsaved += rows.length; console.error(`[email-marketing] ${provider} a page of opt-outs not saved:`, e.message); }
  };
  const lists = mc ? ["unsubscribed", "cleaned"].map(status => [status, `/lists/${encodeURIComponent(audienceId)}/members?status=${status}`])
    : [["unsubscribed", "/contacts?status=unsubscribed&limit=500"]];
  for (const [status, path] of lists) {
    const dead = status === "cleaned";
    const list = await readList({ provider, path, fields: ["last_changed"], ask: p => emailToolFetch(orgId, provider, row, p), take: take(status) });
    if (list.why === "failed") {
      if (!list.error.fromTool) throw list.error;   // Steward holds no sign-in, or its own fault: today's words
      const said = EM.stoppedPartwaySentence({ provider, status: list.error.status, sentence: list.error.message, saved: !unsaved,
        read: dead ? read + list.read : list.read, dead: dead && !runCtx.unread });
      throw Object.assign(new Error(said), { status: 502 });   // the tool failed, so the card says so whatever number it gave
    }
    if (list.why) runCtx.unread = { slow: list.why === "slow", dead: dead && !runCtx.unread };
    if (list.why === "slow") break;
    read += list.read;
  }
  // Read and not saved is the same to her as not read: somebody who stopped may still be emailed.
  if (unsaved && (!runCtx.unread || runCtx.unread.dead)) runCtx.unread = { slow: false, dead: false };
  return brought;
}

/**
 * IN. The campaigns the tool sent, their counts, and one activity row per
 * person per campaign. Counts only: no body, no recipient list, nothing that
 * could be mistaken for something Steward could send.
 */
async function pullCampaigns(orgId, provider, row, touched = new Set(), runCtx = { skipped: 0 }) {
  let campaigns = [];
  if (provider === "mailchimp") {
    const body = await emailToolFetch(orgId, provider, row,
      "/campaigns?status=sent&count=50&sort_field=send_time&sort_dir=DESC" +
      "&fields=campaigns.id,campaigns.settings.title,campaigns.settings.subject_line,campaigns.send_time,campaigns.emails_sent,campaigns.report_summary");
    campaigns = (body.campaigns || []).map(c => ({
      id: c.id, name: c.settings?.title || c.settings?.subject_line || "Untitled campaign",
      subject: c.settings?.subject_line || null, sentAt: c.send_time || null,
      sends: c.emails_sent || 0,
      opens: c.report_summary?.unique_opens || 0,
      clicks: c.report_summary?.subscriber_clicks || 0,
    }));
  } else {
    campaigns = await ccSentCampaigns(orgId, provider, row);
  }
  let n = 0;
  for (const c of campaigns) {
    const id = "emcamp_" + String(c.id).replace(/[^a-zA-Z0-9]/g, "").slice(0, 20);
    await run(
      `INSERT INTO email_marketing_campaigns
         (id,org_id,provider,provider_campaign_id,name,subject,sent_at,sends,opens,clicks)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT (org_id, provider, provider_campaign_id)
       DO UPDATE SET name=EXCLUDED.name, subject=EXCLUDED.subject, sent_at=EXCLUDED.sent_at,
                     sends=EXCLUDED.sends, opens=EXCLUDED.opens, clicks=EXCLUDED.clicks, updated_at=NOW()`,
      [id, orgId, provider, String(c.id), c.name, c.subject, c.sentAt, c.sends, c.opens, c.clicks]);
    n++;
    // The per-person activity, for the most recent campaigns only. Every
    // campaign ever sent would be one call each on every daily run, against
    // somebody else's rate limit, to re-learn something that cannot change.
    if (n <= ACTIVITY_CAMPAIGN_LIMIT) await pullActivity(orgId, provider, row, id, c, touched, runCtx);
  }
  return n;
}

// How many campaigns deep the per-person activity is read on a run. The older
// ones keep the counts they already have.
const ACTIVITY_CAMPAIGN_LIMIT = 10;

/**
 * CONNECT-2 · CONSTANT CONTACT'S SENT CAMPAIGNS, in the one shape above.
 *
 * Three reads, each from Constant Contact's v3 guide (11 Oct 2026):
 *   GET /emails                     campaigns[].campaign_id, name, current_status
 *                                   (Draft, Scheduled, Executing, Done, Error, Removed)
 *   GET /emails/{campaign_id}       campaign_activities[] with role "primary_email",
 *                                   whose campaign_activity_id every report is keyed by
 *   GET /reports/stats/email_campaign_activities/{ids}
 *                                   results[].stats.em_sends / em_opens / em_clicks
 *                                   (opens and clicks counted once per person), ten ids a call
 * Only "Done" is a sent campaign. A campaign whose detail or counts will not
 * load keeps its name and zero counts: one campaign is never worth the run.
 */
async function ccSentCampaigns(orgId, provider, row) {
  const body = await emailToolFetch(orgId, provider, row, "/emails?limit=50");
  const sent = (body.campaigns || [])
    .filter(c => c && c.campaign_id && String(c.current_status || "").toLowerCase() === "done")
    .sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
  const out = sent.map(c => ({
    id: c.campaign_id, name: c.name || "Untitled campaign", subject: c.name || null,
    // The list carries no send time; a Done campaign's last update is its send.
    sentAt: c.last_sent_date || c.updated_at || null, sends: 0, opens: 0, clicks: 0, activityId: null,
  }));
  for (const c of out.slice(0, ACTIVITY_CAMPAIGN_LIMIT)) {
    try {
      const d = await emailToolFetch(orgId, provider, row, `/emails/${encodeURIComponent(c.id)}`);
      const primary = (d.campaign_activities || []).find(a => a && a.role === "primary_email");
      c.activityId = primary ? primary.campaign_activity_id : null;
    } catch { /* this campaign keeps zero counts and no per-person read */ }
  }
  const ids = out.map(c => c.activityId).filter(Boolean);
  for (let i = 0; i < ids.length; i += 10) {
    try {
      const st = await emailToolFetch(orgId, provider, row,
        `/reports/stats/email_campaign_activities/${ids.slice(i, i + 10).map(encodeURIComponent).join(",")}`);
      for (const r of st.results || []) {
        const c = out.find(x => x.activityId === r.campaign_activity_id);
        if (!c || !r.stats) continue;
        c.sends = Number(r.stats.em_sends) || 0;
        c.opens = Number(r.stats.em_opens) || 0;
        c.clicks = Number(r.stats.em_clicks) || 0;
      }
    } catch { /* counts stay zero; the people below are still read */ }
  }
  return out;
}

/**
 * CONNECT-2 · WHO DID WHAT WITH ONE CONSTANT CONTACT CAMPAIGN, as one entry
 * per address: the same {email, opened, clicked, unsubscribed, clickedLabel,
 * occurred} the Mailchimp read produces, so ONE writer below handles both.
 * Contact-level tracking reports, each paged by `_links.next.href`:
 *   /reports/email_reports/{activity}/tracking/opens    tracking_activities[].email_address, created_time
 *   /reports/email_reports/{activity}/tracking/clicks   …and link_url
 *   /reports/email_reports/{activity}/tracking/optouts  …the people who unsubscribed from it
 */
async function ccActivity(orgId, provider, row, activityId) {
  const byEmail = new Map();
  const kinds = [["opens", "opened"], ["clicks", "clicked"], ["optouts", "unsubscribed"]];
  for (const [kind, flag] of kinds) {
    let path = `/reports/email_reports/${encodeURIComponent(activityId)}/tracking/${kind}?limit=500`;
    for (let page = 0; path && page < CC_MAX_PAGES; page++) {
      const body = await emailToolFetch(orgId, provider, row, path);
      for (const t of body.tracking_activities || []) {
        const email = String(t.email_address || "").trim().toLowerCase();
        const m = byEmail.get(email) || { email, opened: false, clicked: false, unsubscribed: false, clickedLabel: null, occurred: null };
        m[flag] = true;
        if (flag === "unsubscribed" && String(t.created_time || "") > String(m.unsubscribedAt || "")) m.unsubscribedAt = t.created_time;   // FIX-123
        if (flag === "clicked" && t.link_url && !m.clickedLabel) m.clickedLabel = t.link_url;
        if (t.created_time && (!m.occurred || String(t.created_time) < String(m.occurred))) m.occurred = t.created_time;
        byEmail.set(email, m);
      }
      path = ccNextPath(body);
    }
  }
  return [...byEmail.values()];
}

/**
 * ONE ROW PER PERSON PER CAMPAIGN, and one timeline line to match.
 *
 * ONLY PEOPLE STEWARD ALREADY HAS. An address on the org's Mailchimp audience
 * that is not a person in Steward is not created here: that would turn a
 * newsletter list into a donor file behind somebody's back. It is skipped, and
 * the campaign's counts still report the whole send.
 */
async function pullActivity(orgId, provider, row, campaignRowId, campaign, touched = new Set(), runCtx = { skipped: 0 }) {
  const EM = await emailMarketingMod();
  // Each provider's report, read into the one shape. One campaign's detail is
  // never worth failing the whole sync.
  let members = [];
  try {
    if (provider === "mailchimp") {
      const body = await emailToolFetch(orgId, provider, row,
        `/reports/${encodeURIComponent(campaign.id)}/email-activity?count=1000&fields=emails.email_address,emails.activity`);
      members = (body.emails || []).map(m => {
        const acts = Array.isArray(m.activity) ? m.activity : [];
        return {
          email: String(m.email_address || "").trim().toLowerCase(),
          opened: acts.some(a => a.action === "open"),
          clicked: acts.some(a => a.action === "click"),
          unsubscribed: acts.some(a => a.action === "unsub"),
          clickedLabel: (acts.find(a => a.action === "click" && a.url) || {}).url || null,
          occurred: (acts.find(a => a.timestamp) || {}).timestamp || null,
          unsubscribedAt: acts.filter(a => a.action === "unsub" && a.timestamp).map(a => a.timestamp).sort().pop() || null,   // FIX-123
        };
      });
    } else {
      if (!campaign.activityId) return;
      members = await ccActivity(orgId, provider, row, campaign.activityId);
    }
  } catch { return; }
  if (!members.length) return;

  const usable = members.filter(m => {
    const good = m.email && EM.addressProblem(m.email) !== "malformed";
    if (!good) runCtx.skipped++;
    return good;
  });
  const emails = usable.map(m => m.email);
  if (!emails.length) return;
  const donors = await query(
    `SELECT id, LOWER(email) AS email FROM donors
      WHERE org_id=? AND deleted_at IS NULL AND LOWER(email) = ANY(?)`, [orgId, emails]);
  const byEmail = new Map(donors.map(d => [d.email, d.id]));
  // FIX-123: an unsubscribe from before they asked for email again is history, and stops nothing now.
  const askedSince = await require("../core/emailToolOptOuts").askedSince(orgId, await orgTz(orgId), usable.filter(m => m.unsubscribed).map(m => ({ email: m.email, at: m.unsubscribedAt })));

  for (const m of usable) {
    const email = m.email;
    if (m.unsubscribed && runCtx.toolUnsubscribed) runCtx.toolUnsubscribed.add(email);
    const donorId = byEmail.get(email);
    if (!donorId) continue;               // not a person on file, and this build does not make one
    const { opened, clicked, unsubscribed, clickedLabel } = m;
    if (!opened && !clicked && !unsubscribed) continue;
    const occurred = m.occurred || campaign.sentAt || null;
    try {
    // A RE-READ THAT LEARNS NOTHING NEW CHANGES NO RECORD, so it is not counted.
    const [prior] = await query(
      `SELECT opened, clicked, unsubscribed FROM email_marketing_activity WHERE campaign_id=? AND donor_id=?`,
      [campaignRowId, donorId]);
    if (!prior || prior.opened !== opened || prior.clicked !== clicked || prior.unsubscribed !== unsubscribed)
      touched.add(donorId);
    // MAILCHIMP-1: AN UNSUBSCRIBE IN THE CAMPAIGN REPORT IS STEWARD'S OPT-OUT
    // TOO, through the one write BUILD-94 owns, so Steward's own donor mail
    // stops for that address the same run, not only when the member listing
    // catches up.
    if (unsubscribed && !askedSince.has(email)) {
      const already = await query(
        `SELECT 1 FROM email_suppressions WHERE LOWER(email)=? AND (org_id=? OR org_id IS NULL) AND source NOT LIKE 'import:%' LIMIT 1`,
        [email, orgId]);
      if (!already.length) {
        await recordUnsubscribe(email, orgId, "campaign");
        await run(`UPDATE donors SET do_not_email=true WHERE id=? AND org_id=?`, [donorId, orgId]);
        touched.add(donorId);
      }
    }
    await SIG.together(async () => { const [row] = await query(
      `INSERT INTO email_marketing_activity
         (id,org_id,campaign_id,donor_id,email,opened,clicked,clicked_label,unsubscribed,occurred_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT (campaign_id, donor_id) WHERE donor_id IS NOT NULL
       DO UPDATE SET opened=EXCLUDED.opened, clicked=EXCLUDED.clicked,
                     clicked_label=EXCLUDED.clicked_label, unsubscribed=EXCLUDED.unsubscribed,
                     occurred_at=EXCLUDED.occurred_at
       RETURNING id`,
      [newId("emact"), orgId, campaignRowId, donorId, email,
       opened, clicked, clickedLabel, unsubscribed, occurred]);
      if (row && (opened || clicked)) await SIG.tell(orgId, "email.opened", row.id, { id: `system:email-marketing/${provider}`, name: "Email" }); });   // SIGNALS-1

    // ONE LINE ON THE TIMELINE, and only one however many times this runs.
    // The note is the whole key: re-reading the same campaign writes the same
    // sentence, so the check below finds it and does not add a second.
    const note = EM.activitySentence({
      campaignName: campaign.name, opened, clicked,
      clickedLabel: clickedLabel ? "the link" : null, unsubscribed });
    const date = String(occurred || "").slice(0, 10) || null;
    const dup = await query(
      `SELECT 1 FROM interactions WHERE org_id=? AND donor_id=? AND type='email' AND note=? LIMIT 1`,
      [orgId, donorId, note]);
    if (!dup.length) {
      await run(
        `INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by) VALUES (?,?,?,?,?,?,?)`,
        [newId("int"), orgId, donorId, "email", note, date,
         `system:email-marketing/${provider}`]).catch(() => {});
    }
    } catch (e) {
      // ONE PERSON'S ROW NEVER BREAKS THE RUN. Counted, and tried again next time.
      console.error(`[email-marketing] ${provider} activity row skipped:`, e.message);
      runCtx.skipped++;
    }
  }
}

// THE CAMPAIGN LIST. Counts only, each opening its people.
app.get("/email-marketing/campaigns", requireAuth, wrap(async (req, res) => {
  const EM = await emailMarketingMod();
  const orgId = req.user.orgId;
  const campaigns = await query(
    `SELECT * FROM email_marketing_campaigns WHERE org_id=? ORDER BY sent_at DESC NULLS LAST LIMIT 100`, [orgId]);
  // ── THE GIFTS BESIDE A CAMPAIGN ARE THAT CAMPAIGN'S PEOPLE'S GIFTS ────────
  // Counting EVERY gift the organisation received within thirty days put "131
  // gifts, $149,715" beside a newsletter, which is the organisation's whole
  // month standing next to an appeal and reading as its result. The footnote
  // saying it is not attribution cannot outrun a number that big.
  //
  // So the window is scoped to the people who actually did something with THIS
  // campaign. That is the honest version of "a gift after a click": these
  // people opened or clicked, and then these gifts arrived. Still beside, still
  // never credited, but now it is a number about the campaign at all.
  const rows = [];
  for (const c of campaigns) {
    const gifts = await query(
      `SELECT g.id, g.date::text AS date, (g.amount * 100)::bigint AS cents
         FROM gifts g
         JOIN email_marketing_activity a
           ON a.donor_id = g.donor_id AND a.campaign_id = ? AND a.org_id = g.org_id
        WHERE g.org_id=? AND ${require("../../shared/numbers/money").GIFT("g")}`, [c.id, orgId]);
    rows.push(EM.campaignRow({
      id: c.id, provider: c.provider, name: c.name, sentAt: c.sent_at,
      sends: c.sends, opens: c.opens, clicks: c.clicks,
    }, { gifts: gifts.map(g => ({ id: g.id, date: g.date, cents: Number(g.cents) || 0 })) }));
  }
  res.json({
    campaigns: rows,
    definitions: {
      sends: "How many the email tool reports it delivered for this campaign.",
      opens: "How many people the tool recorded opening it. Counted once per person.",
      clicks: "How many people clicked a link in it. Counted once per person.",
      giftsWithin: "Gifts from the people who opened or clicked THIS campaign, that arrived within 30 days of it going out. Shown beside it, not credited to it: Steward cannot know what made somebody give.",
    },
    giftWindowSentence: EM.GIFT_WINDOW_SENTENCE,
  });
}));

// EVERY NUMBER OPENS. The people behind one campaign's sends, opens or clicks.
app.get("/email-marketing/campaigns/:id/people", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const which = String(req.query.which || "opens");
  const [c] = await query(`SELECT * FROM email_marketing_campaigns WHERE id=? AND org_id=?`, [req.params.id, orgId]);
  if (!c) return res.status(404).json({ error: "Not found" });
  // FIX-40 · "delivered" is everyone the tool told Steward about for this
  // campaign. The tool reports a delivered COUNT but not its whole send list,
  // so the sentence below says how many of them Steward can name.
  const clause = which === "clicks" ? "a.clicked = true"
               : which === "unsubscribes" ? "a.unsubscribed = true"
               : which === "delivered" ? "true"
               : "a.opened = true";
  const rows = await query(
    `SELECT a.donor_id, a.email, a.opened, a.clicked, a.clicked_label, a.unsubscribed, a.occurred_at,
            d.name AS donor_name
       FROM email_marketing_activity a
       LEFT JOIN donors d ON d.id = a.donor_id
      WHERE a.org_id=? AND a.campaign_id=? AND ${clause}
      ORDER BY d.name NULLS LAST`, [orgId, c.id]);
  // ── THE NUMBER THE TOOL COUNTED, AND THE PEOPLE STEWARD CAN NAME ─────────
  // These are two different figures and the screen must not pretend they are
  // one. Mailchimp says 188 people opened the spring appeal; Steward can name
  // the ones whose address belongs to somebody on file, and that is usually
  // fewer. Opening "188" onto three rows with no explanation is a figure that
  // does not foot, which is the one thing a number on a Steward screen may
  // never do.
  //
  // The gap is itself worth knowing: it is how many people are on her mailing
  // list and not in her CRM.
  const counted = which === "clicks" ? Number(c.clicks) || 0
                : which === "unsubscribes" ? Number(c.unsubscribes) || 0
                : which === "delivered" ? Number(c.sends) || 0
                : Number(c.opens) || 0;
  const named = rows.length;
  const verb = which === "clicks" ? "clicked" : which === "unsubscribes" ? "unsubscribed" : "opened";
  const PROVIDER = { mailchimp: "Mailchimp", constantcontact: "Constant Contact", constant_contact: "Constant Contact" };
  const campaign = { id: c.id, name: c.name, sentAt: c.sent_at, subject: c.subject || null,
                     provider: PROVIDER[c.provider] || c.provider, sends: Number(c.sends) || 0 };
  if (which === "delivered") {
    return res.json({
      campaign, which, total: named, counted,
      people: rows.map(r => ({ donorId: r.donor_id, name: r.donor_name || r.email, email: r.email,
        opened: r.opened === true, clicked: r.clicked === true, clickedLabel: r.clicked_label || null,
        unsubscribed: r.unsubscribed === true, at: r.occurred_at })),
      sentence: `${campaign.provider} delivered it to ${counted.toLocaleString()}. It tells Steward only about the people who opened, clicked or asked to stop, so Steward can name ${named.toLocaleString()} of them.`,
    });
  }
  res.json({
    campaign,
    which,
    people: rows.map(r => ({ donorId: r.donor_id, name: r.donor_name || r.email, email: r.email,
      opened: r.opened === true, clicked: r.clicked === true, clickedLabel: r.clicked_label || null,
      unsubscribed: r.unsubscribed === true, at: r.occurred_at })),
    total: named, counted,
    sentence: counted === named
      ? `${named.toLocaleString()} ${named === 1 ? "person" : "people"} ${verb} it, and Steward can name all of them.`
      : `${counted.toLocaleString()} ${verb} it. Steward can name ${named.toLocaleString()} of them: the rest are addresses on the list that are not people on file here.`,
  });
}));
}

module.exports = {
  routers, mount,
  processEmailMarketing: (...args) => {
    if (!sharedProcessEmailMarketing) throw new Error("processEmailMarketing called before routes/finance mount()");
    return sharedProcessEmailMarketing(...args);
  },
};
