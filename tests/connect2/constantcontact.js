// tests/connect2/constantcontact.js: CONNECT-2 Part 2. CONSTANT CONTACT READS
// WHO ASKED TO STOP, AND NEVER ADDS ANYBODY UNLESS SHE TURNED THAT ON.
//
// Run by tests/connect2-sources.test.js. Nothing real is contacted: the server
// reaches this stand-in through CONSTANT_CONTACT_API_BASE
// (http://localhost:<CONSTANT_CONTACT_MOCK_PORT>/constantcontact/v3). The
// stand-in answers in the shapes Constant Contact's v3 guide documents
// (developer.constantcontact.com/api_guide, read 11 Oct 2026):
//   /contacts?status=unsubscribed   contacts[].email_address.{address,opt_out_date}, _links.next.href
//   /emails                         campaigns[].{campaign_id,name,current_status}
//   /emails/{id}                    campaign_activities[].{campaign_activity_id,role}
//   /reports/stats/email_campaign_activities/{ids}  results[].stats.{em_sends,em_opens,em_clicks}
//   /reports/email_reports/{activity}/tracking/{opens|clicks|optouts}  tracking_activities[]
//
// WHAT IS ASSERTED
//   §1 An unsubscribe in Constant Contact, found on the SECOND page, sets
//      Steward's own opt-out: donors.do_not_email AND an email_suppressions row.
//   §2 An unsubscribed address that is nobody in Steward is ignored: no person
//      is created and nothing is suppressed for it.
//   §3 A contact with no address is skipped and counted; the run carries on.
//   §4 Only a sent ("Done") campaign is read; its counts come from the stats
//      report; an open lands one activity row and one timeline line; an opt-out
//      in the campaign report is Steward's opt-out too.
//   §5 A second read adds no second timeline line and updates no record.
//   §6 With adding off, Steward makes no request that is not a GET.
//   §7 With adding on, only an eligible person is offered, never one who asked
//      to stop.
//   §8 The card reads healthy with a last read time.
//   §9 CONNECT-5: the card says Moving only for something that moved; a read that
//      brought nothing back is "Set up, nothing has moved yet".
//
//   §10 FIX-160: the made-up tool keeps state, and the question is what tags a
//      person HAS there afterwards. New and already there both get the group's
//      tag; it comes off when they leave; a tag that was theirs never does; the
//      night starts nothing and strips nobody; a job that failed is named and
//      asked for again; a tool that allows four requests a second gets everybody.
//
//   §12 FIX-208: 10,600 unsubscribes are read to the last one; a page that fails keeps
//      the pages before it; an answer cut off sends nobody back to be signed up again.
//
// HOW IT GOES RED: read only the first page of unsubscribes (§1); leave
// pullActivity's early return for Constant Contact in place (§4); create a
// donor for an unknown address (§2). Proven: with the paging loop cut to one
// page, §1 went red; restored, green.

const http = require("http");
const bcrypt = require("bcryptjs");
const { testNow } = require("../clock");

process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";

const ORG = "org_c2cc";
const ADMIN = "admin@c2cc-fixture.org";
const LIST = "list_c2cc";
const DOMAIN = "c2cc-fixture.org";
const E = n => `${n}@${DOMAIN}`;
const STRANGER = E("stranger");
const CAMP = "11111111-aaaa-4bbb-8ccc-000000000001";
const DRAFT = "11111111-aaaa-4bbb-8ccc-000000000002";
const ACT = "22222222-aaaa-4bbb-8ccc-000000000001";
const TABLES = ["email_tool_tags", "group_members", "audiences", "email_marketing_activity", "email_marketing_campaigns", "email_marketing_connections",
                "email_suppressions", "interactions", "gifts", "donors", "users"];

const seen = { requests: [], signups: [] };
// FIX-160: what the made-up account holds. contacts: address -> { id, tags:Set(tag id) }; two tags to a page.
const acct = { contacts: new Map(), tags: new Map(), jobs: new Map(), limit: 0, always429: false, hits: [], failJobs: false, refuseTag: null, onSignup: null, onTags: null, endless: false, stops: null, pages: 0, at: null };
const tagName = id => acct.tags.get(id);
const finishJobs = () => { for (const j of acct.jobs.values()) if (j.state === "processing") {
  j.state = j.bad ? "failed" : "completed";
  if (!j.bad) for (const c of acct.contacts.values()) if (j.body.source.contact_ids.includes(c.id)) for (const t of j.body.tag_ids) j.kind === "add" ? c.tags.add(t) : c.tags.delete(t); } };
const tagsOf = n => [...((acct.contacts.get(E(n)) || {}).tags || [])].map(tagName).sort().join(",");
function toolPart(req, res, send, method, path, url, body) {
  if (method === "GET" && path === "/contact_tags") {
    if (acct.onTags && !url.searchParams.get("cursor")) { const f = acct.onTags; acct.onTags = null; f().then(() => toolPart(req, res, send, method, path, url, body)); return true; }
    const all = [...acct.tags], from = Number(url.searchParams.get("cursor") || 0);
    // The next link in the shape their own guide shows, which is not a path under /v3.
    return send(200, { tags: all.slice(from, from + 2).map(([tag_id, name]) => ({ tag_id, name })),
      _links: all.length > from + 2 ? { next: { href: `/contacts-service/v3/accounts/9/contact_tags?cursor=${from + 2}` } } : {} });
  }
  if (method === "POST" && path === "/contact_tags") {
    if (/[<>]/.test(body.name) || body.name === acct.refuseTag) return send(400, { error_key: "contacts.api.validation.error" });
    if ([...acct.tags.values()].some(n => n.toLowerCase() === body.name.toLowerCase())) return send(409, { error_key: "conflict" });
    const id = `tag${acct.tags.size + 1}`; acct.tags.set(id, body.name); return send(201, { tag_id: id, name: body.name });
  }
  if (method === "GET" && path === "/contacts" && url.searchParams.get("tag_id")) {
    const t = url.searchParams.get("tag_id"), inc = /taggings/.test(url.searchParams.get("include") || "");
    return send(200, { contacts: [...acct.contacts].filter(([, c]) => c.tags.has(t))
      .map(([a, c]) => ({ contact_id: c.id, email_address: { address: a }, ...(inc ? { taggings: [...c.tags] } : {}) })), _links: {} });
  }
  let m;
  if (method === "POST" && (m = /^\/activities\/contacts_taggings_(add|remove)$/.exec(path))) {
    if (body.source.contact_ids.length > 500) return send(400, {});
    const id = `job${acct.jobs.size + 1}`; acct.jobs.set(id, { kind: m[1], body, state: "processing", bad: acct.failJobs });
    return send(201, { activity_id: id, state: "initialized" });
  }
  if (method === "GET" && (m = /^\/activities\/(\w+)$/.exec(path)) && acct.jobs.has(m[1])) {
    const j = acct.jobs.get(m[1]); return send(200, { activity_id: m[1], state: j.state, activity_errors: j.state === "failed" ? ["It did not finish."] : [] });
  }
  return false;
}
const today = new Date(testNow()).toISOString();

function mock(req, res) {
  const url = new URL(req.url, "http://x");
  if (!url.pathname.startsWith("/constantcontact/v3")) { res.writeHead(404); return res.end("{}"); }
  const path = url.pathname.replace(/^\/constantcontact\/v3/, "");
  const send = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  let raw = "";
  req.on("data", c => { raw += c; });
  req.on("end", async () => {
    seen.requests.push({ method: req.method, path, search: url.search });
    if (acct.limit) {
      const now = performance.now(); acct.hits = acct.hits.filter(t => now - t < 1000);
      if (acct.hits.length >= acct.limit) { res.setHeader("Retry-After", "1"); return send(429, { error_key: "too_many_requests" }); }
      acct.hits.push(now);
    }
    let body = {}; try { body = JSON.parse(raw || "{}"); } catch { /* a GET */ }
    if (toolPart(req, res, send, req.method, path, url, body) !== false) return;
    if (req.method === "GET" && path === "/contacts" && url.searchParams.get("status") === "unsubscribed") {
      // FIX-208: a long list, 500 to a page, as the real one says it gives them. at(n) answers the nth page of a read instead.
      if (acct.stops) {
        const n = ++acct.pages, from = Number(url.searchParams.get("cursor") || 0), more = acct.stops.length > from + 500;
        if (acct.at && acct.at(n, { send, res }) === true) return;
        return send(200, { contacts: acct.stops.slice(from, from + 500).map(e => ({ contact_id: "s-" + e, email_address: { address: e, permission_to_send: "unsubscribed", opt_out_date: "2026-01-05T12:00:00Z" } })),
          _links: more ? { next: { href: `/v3/contacts?status=unsubscribed&limit=500&cursor=${from + 500}` } } : {} });
      }
      if (acct.endless) return send(200, { contacts: [], _links: { next: { href: "/v3/contacts?status=unsubscribed&limit=500&cursor=more" } } });
      // Page one: a stranger and a contact with no address. Page two: Marion.
      if (!url.searchParams.get("cursor"))
        return send(200, { contacts: [
          { contact_id: "c1", email_address: { address: STRANGER, permission_to_send: "unsubscribed", opt_out_date: today } },
          { contact_id: "c2", email_address: { permission_to_send: "unsubscribed" } }],
          _links: { next: { href: "/v3/contacts?status=unsubscribed&limit=500&cursor=p2" } } });
      return send(200, { contacts: [
        { contact_id: "c3", email_address: { address: E("marion").toUpperCase(), permission_to_send: "unsubscribed", opt_out_date: today } }],
        _links: {} });
    }
    // Everybody in the account, two to a page.
    if (req.method === "GET" && path === "/contacts" && !url.searchParams.get("status")) {
      const all = [...acct.contacts], from = Number(url.searchParams.get("cursor") || 0);
      return send(200, { contacts: all.slice(from, from + 2).map(([a, c]) => ({ contact_id: c.id, email_address: { address: a, permission_to_send: c.stopped ? "unsubscribed" : "implicit" } })),
        _links: all.length > from + 2 ? { next: { href: `/v3/contacts?limit=500&cursor=${from + 2}` } } : {} });
    }
    if (req.method === "GET" && path === "/emails")
      return send(200, { campaigns: [
        { campaign_id: CAMP, name: "October letter", current_status: "Done", updated_at: today },
        { campaign_id: DRAFT, name: "Unsent draft", current_status: "Draft", updated_at: today }] });
    if (req.method === "GET" && path === `/emails/${CAMP}`)
      return send(200, { campaign_id: CAMP, campaign_activities: [
        { campaign_activity_id: "33333333-perm-reminder", role: "permission_reminder" },
        { campaign_activity_id: ACT, role: "primary_email" }] });
    if (req.method === "GET" && path === `/reports/stats/email_campaign_activities/${ACT}`)
      return send(200, { errors: [], results: [{ campaign_id: CAMP, campaign_activity_id: ACT,
        stats: { em_sends: 4, em_opens: 2, em_clicks: 1, em_optouts: 1 } }] });
    if (req.method === "GET" && path === `/reports/email_reports/${ACT}/tracking/opens`)
      return send(200, { tracking_activities: [
        { contact_id: "k1", email_address: E("christine"), tracking_activity_type: "em_opens", created_time: today },
        { contact_id: "k9", email_address: STRANGER, tracking_activity_type: "em_opens", created_time: today }], _links: {} });
    if (req.method === "GET" && path === `/reports/email_reports/${ACT}/tracking/clicks`)
      return send(200, { tracking_activities: [
        { contact_id: "k1", email_address: E("christine"), tracking_activity_type: "em_clicks",
          link_url: "https://c2cc-fixture.org/give", created_time: today }], _links: {} });
    if (req.method === "GET" && path === `/reports/email_reports/${ACT}/tracking/optouts`)
      return send(200, { tracking_activities: [
        { contact_id: "k2", email_address: E("david"), tracking_activity_type: "em_optouts", created_time: today }] });
    if (req.method === "POST" && path === "/contacts/sign_up_form") {
      if (acct.always429 && acct.contacts.size >= acct.always429) { res.setHeader("Retry-After", "0"); return send(429, { error_key: "too_many_requests" }); }
      const a = String(body.email_address || "").toLowerCase();
      seen.signups.push(a);
      if (acct.onSignup) { const f = acct.onSignup; if (await f(a) === "slow") { seen.signups.pop(); res.setHeader("Retry-After", "0"); return send(429, { error_key: "too_many_requests" }); } }
      if (!acct.contacts.has(a)) acct.contacts.set(a, { id: `c-${a}`, tags: new Set() });
      return send(201, { contact_id: acct.contacts.get(a).id, action: "created" });
    }
    send(404, { error_key: "not_found", error_message: path });
  });
}

async function seal(token) {
  const { sealBag } = await import("../../shared/secretBox.js");
  return sealBag({ accessToken: token, refreshToken: null, scope: null }, { aad: ORG });
}

async function reset(q) {
  for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM email_suppressions WHERE LOWER(email) LIKE $1`, [`%@${DOMAIN}`]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
}

async function setup(q, push) {
  await reset(q);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan)
           VALUES ($1,'C2 Constant Contact','c2-constant-contact',1,'active','team')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role)
           VALUES ('u_c2cc',$1,$2,$3,'Admin','admin')`, [ORG, ADMIN, bcrypt.hashSync("loadtest1234", 10)]);
  await q(`INSERT INTO email_marketing_connections
             (id,org_id,provider,status,credentials_sealed,audience_id,audience_name,mapping,created_by,created_by_name)
           VALUES ('emc_c2cc',$1,'constantcontact','active',$2,$3,'Newsletter',$4::jsonb,'system:test','test')`,
    [ORG, await seal("tok_good"), LIST,
     JSON.stringify({ audienceId: LIST, push, groups: push ? { "builtin:donors": "Donors" } : {} })]);
  for (const [id, name, email] of [["d_c2cc_christine", "Christine Hale", E("christine")],
                                   ["d_c2cc_david", "David Ortiz", E("david")],
                                   ["d_c2cc_marion", "Marion Reed", E("marion")]]) {
    await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,created_by,created_by_name)
             VALUES ($1,$2,$3,$4,'active',100,'system:test','test')`, [id, ORG, name, email]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name)
             VALUES ($1,$2,$3,100,CURRENT_DATE,'system:test','test')`, [`g_${id}`, ORG, id]);
  }
}

async function run({ ok, login, api, q, ccPort }) {
  const port = Number(ccPort || process.env.CONSTANT_CONTACT_MOCK_PORT || 5618);
  const srv = await new Promise((resolve) => {
    const s = http.createServer(mock);
    s.on("error", e => { console.error("CC stand-in did not start:", e.message); resolve(null); });
    s.listen(port, () => resolve(s));
  });
  ok("the Constant Contact stand-in is listening (without it this part proves nothing)", !!srv, port);
  if (!srv) return;
  try {
    await setup(q, false);
    const tok = await login(ADMIN);
    seen.requests.length = 0;
    const r = await api("POST", "/email-marketing/constantcontact/sync", tok);
    ok("CC the read succeeds", r.status === 200, `${r.status} ${JSON.stringify(r.body)}`);

    // §1
    const sup = async email => (await q(`SELECT 1 FROM email_suppressions WHERE org_id=$1 AND LOWER(email)=$2`, [ORG, email])).length;
    ok("CC §1 the unsubscribe on page two reached Steward (the second page was read)",
      seen.requests.some(x => x.path === "/contacts" && /cursor=p2/.test(x.search)) && await sup(E("marion")) === 1);
    const [marion] = await q(`SELECT do_not_email FROM donors WHERE id='d_c2cc_marion'`);
    ok("CC §1 Marion carries Steward's own email opt-out", marion && marion.do_not_email === true, JSON.stringify(marion));

    // §2
    ok("CC §2 the address that is nobody in Steward is not suppressed", await sup(STRANGER) === 0);
    const strangers = await q(`SELECT 1 FROM donors WHERE org_id=$1 AND LOWER(email)=$2`, [ORG, STRANGER]);
    ok("CC §2 …and no person is created for it", strangers.length === 0);

    // §3
    ok("CC §3 the contact with no address is skipped and counted", r.body.skipped === 1, JSON.stringify(r.body));
    ok("CC §3 …and the sentence says so", /had no usable address/.test(r.body.sentence || ""), r.body.sentence);

    // §4
    const camps = await q(`SELECT provider_campaign_id, sends, opens, clicks FROM email_marketing_campaigns WHERE org_id=$1`, [ORG]);
    ok("CC §4 only the sent campaign is read, not the draft", camps.length === 1 && camps[0].provider_campaign_id === CAMP, JSON.stringify(camps));
    ok("CC §4 its counts come from the stats report", camps[0] && camps[0].sends === 4 && camps[0].opens === 2 && camps[0].clicks === 1, JSON.stringify(camps));
    const acts = await q(`SELECT donor_id, opened, clicked, unsubscribed FROM email_marketing_activity WHERE org_id=$1 ORDER BY donor_id`, [ORG]);
    const chris = acts.find(a => a.donor_id === "d_c2cc_christine");
    ok("CC §4 Christine's open and click are one activity row", acts.filter(a => a.donor_id === "d_c2cc_christine").length === 1
      && chris.opened === true && chris.clicked === true, JSON.stringify(acts));
    ok("CC §4 the stranger's open lands nowhere", acts.length === 2, JSON.stringify(acts));
    const lines = async () => q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id='d_c2cc_christine' AND type='email'`, [ORG]);
    const first = await lines();
    ok("CC §4 one line on Christine's timeline", first.length === 1 && /Opened October letter, clicked/.test(first[0].note), JSON.stringify(first));
    ok("CC §4 David's opt-out in the campaign report is Steward's opt-out", await sup(E("david")) === 1);

    // §9, CONNECT-5: "Moving" is something that moved, with its count and day. A read that brought nothing is not that.
    const shapeNow = async t => ((((await api("GET", "/connections", t)).body.cards || []).find(c => c.id === "email:constantcontact")) || {}).shape || {};
    const moved1 = await shapeNow(tok);
    ok("CC §9 people were updated: Moving, with how many", moved1.state === "moving" && moved1.last && moved1.last.count === r.body.updated && r.body.updated > 0, JSON.stringify(moved1));

    // §5
    const [{ t: beforeSecond }] = await q("SELECT NOW() AS t");
    const r2 = await api("POST", "/email-marketing/constantcontact/sync", tok);
    ok("CC §5 a second read succeeds", r2.status === 200, `${r2.status}`);
    ok("CC §5 …adds no second timeline line", (await lines()).length === 1);
    ok("CC §5 …and updates no record", r2.body.updated === 0, JSON.stringify(r2.body));
    const moved2 = await shapeNow(tok);
    ok("CC §9 a read that changes nothing leaves the last real movement on the card, not '0 records'",
      moved2.state === "moving" && moved2.last && moved2.last.count > 0 && new Date(moved2.last.at) < new Date(beforeSecond), JSON.stringify(moved2));

    // §6
    const writes = seen.requests.filter(x => x.method !== "GET");
    ok("CC §6 with adding off, every request Steward made was a GET", writes.length === 0, JSON.stringify(writes));

    // §7
    await setup(q, true);
    // The opt-outs from the first read are the org's history; set them again
    // so the push leg starts from the same truth.
    const tok2 = await login(ADMIN);
    seen.signups.length = 0;
    const r3 = await api("POST", "/email-marketing/constantcontact/sync", tok2);
    ok("CC §7 with adding on, the read succeeds", r3.status === 200, `${r3.status} ${JSON.stringify(r3.body)}`);
    ok("CC §7 Christine, who never asked to stop, is offered", seen.signups.includes(E("christine")), JSON.stringify(seen.signups));
    ok("CC §7 nobody who asked to stop is offered back (Constant Contact would re-subscribe them)",
      !seen.signups.includes(E("marion")) && !seen.signups.includes(E("david")) && !seen.signups.includes(STRANGER),
      JSON.stringify(seen.signups));

    // §8
    const cards = (await api("GET", "/connections", tok2)).body.cards || [];
    const card = cards.find(c => c.id === "email:constantcontact");
    ok("CC §8 the card reads healthy", card && card.status === "healthy", JSON.stringify(card && { status: card.status, sentence: card.sentence }));
    ok("CC §8 …with a last read time", !!(card && card.lastSyncedAt));

    // §9, the walk's own case: connected, read this morning, and nothing has ever come through it.
    await q("DELETE FROM email_marketing_activity WHERE org_id=$1", [ORG]);
    await q("DELETE FROM email_marketing_campaigns WHERE org_id=$1", [ORG]);
    await q("DELETE FROM interactions WHERE org_id=$1", [ORG]);
    await q("UPDATE email_marketing_connections SET last_synced_at=NOW(), last_updated_count=0, last_pushed_count=0 WHERE org_id=$1", [ORG]);
    const never = await shapeNow(tok2);
    ok("CC §9 read, and nothing ever moved: 'Set up, nothing has moved yet', never Moving", never.state === "set_up" && never.label === "Set up, nothing has moved yet" && !never.last, JSON.stringify(never));
    // FIX-64 item 6 (fleet: "the card body still says 'Connected. Nothing has been sent or read yet'"): the line agrees with
    // the pill, and says what is off. Red on main: "Connected. Nothing has been sent from it yet…".
    ok("CC §9 …and its line says the same, and why", /^Set up\. Nothing has moved yet: nobody has been added/.test(never.sentence || "") && !/Connected/.test(never.sentence || ""), never.sentence);
    const ccCard = ((await api("GET", "/connections", tok2)).body.cards || []).find(c => c.provider === "constantcontact");
    const [saved] = await q("SELECT mapping->>'audienceId' AS id FROM email_marketing_connections WHERE org_id=$1", [ORG]);
    ok("CC §9 the card carries the saved list, for the settings box to open on", !!saved.id && ccCard && ccCard.audienceId === saved.id, { saved, card: ccCard && ccCard.audienceId });
    await tagsPart({ ok, login, api, q, shapeNow });
    await wholeList({ ok, login, api, q });
  } finally {
    await reset(q);
    await new Promise(r => srv.close(r));
  }
}

// §10 · FIX-160. Friends holds Ada, Ben and Cal; Choir holds Ada. Ben was already in the tool, with their own tag.
async function tagsPart({ ok, login, api, q, shapeNow }) {
  await setup(q, false);
  const add = async (n, name, more = {}) => {
    await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,auto_email,created_by,created_by_name)
             VALUES ($1,$2,$3,$4,'active',100,$5,'system:test','test')`, [`d_c2cc_${n}`, ORG, name, more.email || E(n), more.auto === true]);
  };
  await add("ada", "Ada Marsh"); await add("ben", "Ben Okoro"); await add("cal", "Cal Winter");
  const tok = await login(ADMIN), id = n => `d_c2cc_${n}`;
  const group = async (name, who) => { const r = await api("POST", "/groups", tok, { name, kind: "static" }), g = (r.body.group && r.body.group.id) || r.body.id;
    await api("POST", `/groups/${g}/members`, tok, { donorIds: who.map(id) }); return g; };
  const leave = (g, who) => api("POST", `/groups/${g}/members/remove`, tok, { donorIds: who.map(id) });
  const join = (g, who) => api("POST", `/groups/${g}/members`, tok, { donorIds: who.map(id) });
  const friends = await group("Friends", ["ada", "ben", "cal"]), choir = await group("Choir", ["ada"]);
  const map = groups => q(`UPDATE email_marketing_connections SET mapping=$2::jsonb WHERE org_id=$1`, [ORG, JSON.stringify({ audienceId: LIST, push: true, groups })]);
  const read = async () => (await api("POST", "/email-marketing/constantcontact/sync", tok)).body;
  const night = async () => { const n = seen.requests.length; const r = await api("POST", "/email-marketing/nightly/run", tok); return { ...r.body, writes: seen.requests.slice(n).filter(x => x.method !== "GET").map(x => x.path) }; };
  const card = async () => ((await api("GET", "/connections", tok)).body.cards || []).find(c => c.id === "email:constantcontact") || {};
  const EM = await import("../../shared/emailMarketing.js");
  acct.contacts.clear(); acct.tags.clear(); acct.jobs.clear();
  ["Board", "Press", "Summer", "friends"].forEach((n, i) => acct.tags.set(`tag${i + 1}`, n));   // "friends" is on the second page, in small letters
  acct.contacts.set(E("ben"), { id: `c-${E("ben")}`, tags: new Set(["tag1"]) });
  await map({ [friends]: "Friends", [choir]: "Choir" });

  // An organization that saved its groups before this build: the night starts nothing, automatic email on or not.
  await q(`UPDATE donors SET auto_email=true WHERE id=$1`, [id("ada")]);
  const n0 = await night();
  ok("CC §10 with nobody having pressed, the night adds nobody and tags nobody", n0.ran === 1 && n0.writes.length === 0, JSON.stringify(n0));
  await q(`UPDATE donors SET auto_email=false WHERE id=$1`, [id("ada")]);

  const r1 = await read();
  ok("CC §10 after a press the sentence says tags take a few minutes", /^3 people sent to Constant Contact, 1 campaign read back\. New tags can take a few minutes to show there\./.test(r1.sentence || "")
    && EM.syncSentence({ provider: "constantcontact", pushed: 3, tagsLater: true }) === "3 people sent to Constant Contact. Their tags can take a few minutes to show there.", r1.sentence);
  const before = await q(`SELECT state FROM email_tool_tags WHERE org_id=$1`, [ORG]);
  ok("CC §10 the table says a tag is on only once the job is done", before.length === 4 && before.every(r => r.state === "asked"), JSON.stringify(before));
  finishJobs();
  ok("CC §10 new there: Ada has both tags", tagsOf("ada") === "Choir,friends", tagsOf("ada"));
  ok("CC §10 already there: Ben has the tag, and keeps their own", tagsOf("ben") === "Board,friends", tagsOf("ben"));
  ok("CC §10 a tag there in other capitals is the same tag, found on page two", [...acct.tags.values()].filter(n => n.toLowerCase() === "friends").length === 1, JSON.stringify([...acct.tags]));

  // The night, with everybody's automatic email off.
  const n1 = await night();
  ok("CC §10 the night adds nobody and takes nothing off", n1.writes.length === 0 && tagsOf("ada") === "Choir,friends" && tagsOf("cal") === "friends", JSON.stringify(n1));
  const states = await q(`SELECT DISTINCT state FROM email_tool_tags WHERE org_id=$1`, [ORG]);
  ok("CC §10 …and learns the jobs are done", states.length === 1 && states[0].state === "on", JSON.stringify(states));
  const stamps = await q(`SELECT DISTINCT created_by FROM email_tool_tags WHERE org_id=$1`, [ORG]);
  ok("CC §10 every row names who pressed", stamps.length === 1 && stamps[0].created_by === "u_c2cc", JSON.stringify(stamps));

  // Leaves one group, then the only one.
  await leave(choir, ["ada"]); await leave(friends, ["cal"]);
  await read(); finishJobs();
  ok("CC §10 Ada left Choir: that tag goes and the other stays", tagsOf("ada") === "friends", tagsOf("ada"));
  ok("CC §10 Cal left their only group: the tag goes", tagsOf("cal") === "", tagsOf("cal"));

  // A tag they had before Steward: put on by hand, then in the group, then out of it.
  acct.contacts.get(E("cal")).tags.add([...acct.tags].find(([, n]) => n === "Choir")[0]);
  await join(choir, ["cal"]); await read(); finishJobs();
  await leave(choir, ["cal"]); await join(friends, ["cal"]); await read(); finishJobs(); await read(); finishJobs();
  ok("CC §10 a tag that was theirs before Steward stays when they leave the group", tagsOf("cal") === "Choir,friends", tagsOf("cal"));

  // Renamed in Steward: the old comes off, the new goes on.
  await map({ [friends]: "Our friends", [choir]: "Choir" }); await read(); finishJobs();
  ok("CC §10 a renamed tag: the new one is on and the old one is off", tagsOf("ada") === "Our friends" && tagsOf("ben") === "Board,Our friends", `${tagsOf("ada")} | ${tagsOf("ben")}`);

  // The group in the Trash, and somebody marked do not contact: left as they are.
  await q(`UPDATE donors SET do_not_contact=true WHERE id=$1`, [id("ben")]); await leave(friends, ["ben"]);
  await api("DELETE", `/audiences/${friends}`, tok); await read(); finishJobs();
  ok("CC §10 the group in the Trash: its tag stays", tagsOf("ada") === "Our friends", tagsOf("ada"));
  ok("CC §10 marked do not contact: nothing of theirs is touched", tagsOf("ben") === "Board,Our friends", tagsOf("ben"));

  // A job that fails is named, asked for again, and never breaks the card.
  const singers = await group("Singers", ["ada", "cal"]);
  await map({ [singers]: "Singers" }); acct.failJobs = true; await read(); finishJobs(); acct.failJobs = false;
  const again = await read();
  ok("CC §10 a failed job is named and asked for again", /Constant Contact didn't finish the tag "Singers" for 2 people last time\. Steward has asked again\./.test(again.sentence || ""), again.sentence);
  const c1 = await card();
  ok("CC §10 …the card says so too, and stays healthy", c1.status === "healthy" && /didn't finish the tag "Singers" for 2 people/.test(c1.sentence || ""), JSON.stringify([c1.status, c1.sentence]));
  finishJobs(); await read(); finishJobs();
  ok("CC §10 …and the second time it arrives", /Singers/.test(tagsOf("ada")) && /Singers/.test(tagsOf("cal")), tagsOf("ada"));
  ok("CC §10 …and the card stops saying it", !/didn't finish/.test((await card()).sentence || ""), (await card()).sentence);
  acct.failJobs = true; await leave(singers, ["cal"]); await read(); finishJobs(); acct.failJobs = false;
  const off2 = await read(); finishJobs();
  ok("CC §10 a removal that failed is remembered, said and done", /didn't finish taking the tag "Singers" off 1 person last time/.test(off2.sentence || "") && !/Singers/.test(tagsOf("cal")), `${off2.sentence} | ${tagsOf("cal")}`);

  // The tool refuses a tag: the people went, the run is a success, and it says which.
  acct.refuseTag = "Tenors"; await map({ [singers]: "Tenors" }); const no = await read();
  ok("CC §10 a refused tag is a sentence, not a broken card", no.ok === true && /The tag "Tenors" didn't reach 1 person in Constant Contact/.test(no.sentence || "") && (await card()).status === "healthy", no.sentence);
  acct.refuseTag = null;

  const bad = await api("POST", "/email-marketing/constantcontact/mapping", tok, { audienceId: LIST, audienceName: "Newsletter", push: true, groups: { [singers]: "Gifts < $100" } });
  ok("CC §10 a tag with < in it is refused when it is saved", bad.status === 400 && bad.body.error === `A Constant Contact tag can't contain < or >. Change "Gifts < $100" and save again.`, JSON.stringify(bad.body));

  // Two people at one address have both people's tags; one leaving takes off only what the other doesn't have.
  await add("eve", "Eve Lowe", { email: E("home") }); await add("guy", "Guy Lowe", { email: E("home") });
  const both = await group("Both", ["eve", "guy"]), one = await group("One", ["eve"]);
  await map({ [both]: "Both", [one]: "One" }); await read(); finishJobs();
  const had = tagsOf("home"); await leave(one, ["eve"]); await leave(both, ["eve"]); await read(); finishJobs();
  ok("CC §10 one address, two people: both people's tags, then only what the other still has", had === "Both,One" && tagsOf("home") === "Both", `${had} | ${tagsOf("home")}`);

  // Four requests a second, fifteen people: everybody arrives, once.
  const pats = []; for (let i = 0; i < 15; i++) { await add(`pat${i}`, `Pat Number${i}`); pats.push(`pat${i}`); }
  const big = await group("Pats", pats); await map({ [big]: "Pats" });
  acct.limit = 4; seen.signups.length = 0; const slow = await read(); acct.limit = 0; finishJobs();
  ok("CC §10 four requests a second: everybody arrives, once", seen.signups.length === 15 && new Set(seen.signups).size === 15, `${seen.signups.length} ${slow.sentence}`);
  ok("CC §10 …and everybody is tagged", pats.every(p => tagsOf(p) === "Pats"), pats.map(tagsOf).join("|"));

  // It keeps saying no part of the way: what went is kept and tagged, and the next read takes the rest first.
  const more = []; for (let i = 0; i < 6; i++) { await add(`quin${i}`, `Quin Number${i}`); more.push(`quin${i}`); }
  const late = await group("Quins", more); await map({ [late]: "Quins" });
  acct.always429 = acct.contacts.size + 4; seen.signups.length = 0; const part = await read(); acct.always429 = false; finishJobs();
  ok("CC §10 stopped part of the way: it says how many went", /Constant Contact asked Steward to slow down\. 4 of 6 people went\. The rest go on the next read\./.test(part.sentence || ""), part.sentence);
  ok("CC §10 …those who went are tagged, and the card stays healthy", more.filter(p => tagsOf(p) === "Quins").length === 4 && (await card()).status === "healthy", more.map(tagsOf).join("|"));
  const first = new Set(seen.signups); seen.signups.length = 0; const n2 = await night(); finishJobs();
  ok("CC §10 …and the next read, the night's too, sends exactly those who hadn't gone", seen.signups.length === 2 && seen.signups.every(a => !first.has(a)) && more.every(p => tagsOf(p) === "Quins"), JSON.stringify([seen.signups, n2]));
  ok("CC §10 …and the card stops saying it", !/slow down/.test((await card()).sentence || ""));

  // THE NIGHT STARTS NOTHING, a press before it or not: joining a list and a new tag can each start an automatic email.
  await add("wyn", "Wyn Hart", { auto: true }); await join(late, ["wyn"]);
  const extra = await group("Extra", ["quin0"]);
  await api("POST", "/email-marketing/constantcontact/mapping", tok, { audienceId: "another_list", audienceName: "Another", push: true, groups: { [late]: "Quins renamed", [extra]: "Extra" } });
  const n3 = await night(); finishJobs();
  ok("CC §10 a new person, a new list and new tags, saved and not pressed: the night does nothing", n3.ran === 1 && n3.writes.length === 0 && !acct.contacts.has(E("wyn")) && tagsOf("quin0") === "Quins", JSON.stringify(n3));
  await map({ [late]: "Quins", [extra]: "Extra" }); await read(); finishJobs(); await night();
  ok("CC §10 …and a press does it", tagsOf("wyn") === "Quins" && tagsOf("quin0") === "Extra,Quins", `${tagsOf("wyn")} | ${tagsOf("quin0")}`);
  await leave(extra, ["quin0"]); await night(); finishJobs(); await night();
  ok("CC §10 the night takes the tag off somebody who left", tagsOf("quin0") === "Quins", tagsOf("quin0"));
  await join(extra, ["quin1"]); acct.failJobs = true; await read(); finishJobs(); acct.failJobs = false; await night(); finishJobs(); await night();
  ok("CC §10 the night asks again for a tag a press asked for", tagsOf("quin1") === "Extra,Quins", tagsOf("quin1"));
  // Stopped part of the way, then somebody still to go joins another group: the night sends them with what the press asked for.
  const rays = ["ray0", "ray1", "ray2"]; for (const n of rays) await add(n, `Ray ${n}`);
  const last = await group("Rays", rays); await map({ [last]: "Rays", [extra]: "Extra" }); await leave(extra, ["quin1"]);
  acct.always429 = acct.contacts.size + 1; await read(); acct.always429 = false; finishJobs();
  await join(extra, ["ray2"]); await night(); finishJobs(); await night();
  ok("CC §10 the rest of a press goes at night with the tags it was pressed for, and no newer one", rays.every(n => tagsOf(n) === "Rays"), rays.map(tagsOf).join("|"));

  // Two groups whose tags differ only in capitals: one tag, and nothing breaks.
  const upper = await group("Upper", ["ada", "cal"]), lower = await group("Lower", ["ada"]);
  await map({ [upper]: "Digest", [lower]: "digest" }); const caps = await read(); finishJobs();
  ok("CC §10 tags that differ only in capitals are one tag, and the card stays healthy", caps.ok === true && /Digest/.test(tagsOf("cal")) && /Digest/.test(tagsOf("ada")) && (await card()).status === "healthy", `${JSON.stringify(caps.sentence || caps)} | ${tagsOf("ada")}`);

  // They ask to stop while the read is going.
  const trio = ["una", "val", "wes", "xan"]; for (const n of trio) await add(n, `Trio ${n}`);
  const mid = await group("Mid", trio); await map({ [mid]: "Mid" }); seen.signups.length = 0;
  let marked = false; acct.onSignup = async a => { if (marked) return; marked = true;
    await q(`INSERT INTO email_suppressions (id,org_id,email,reason,source) VALUES ('sup_c2cc_val',$1,$2,'unsubscribed','campaign')`, [ORG, E("val")]);
    await q(`UPDATE donors SET do_not_contact=true WHERE id=$1`, [id("wes")]); };
  acct.onTags = async () => { await q(`UPDATE donors SET do_not_email=true WHERE id=$1`, [id("xan")]); };
  await read(); acct.onSignup = null; finishJobs();
  ok("CC §10 unsubscribed or marked do not contact while the read is going: not signed up", marked && seen.signups.join() === [E("una"), E("xan")].join(), seen.signups.join());
  ok("CC §10 …and marked while the tags are worked out: not tagged", tagsOf("una") === "Mid" && tagsOf("xan") === "", `${tagsOf("una")} | ${tagsOf("xan")}`);
  await add("yul", "Yul Fenn"); await join(mid, ["yul"]); seen.signups.length = 0;
  let asked = 0; acct.onSignup = async a => { if (a !== E("yul") || asked++) return; await q(`UPDATE donors SET do_not_contact=true WHERE id=$1`, [id("yul")]); return "slow"; };
  await read(); acct.onSignup = null;
  ok("CC §10 …and marked while Steward waits for a tool that said slow down: not asked for again", asked === 1 && !acct.contacts.has(E("yul")), seen.signups.join());

  // One address, two people, one of them do not contact: the address isn't added, and the preview says why.
  await add("zia", "Zia Shore", { email: E("shared") }); await add("zed", "Zed Shore", { email: E("shared") });
  await q(`UPDATE donors SET do_not_contact=true WHERE id=$1`, [id("zed")]);
  const pair = await group("Pair", ["zia"]); await map({ [pair]: "Pair" }); await read();
  const pv = (await api("POST", "/email-marketing/constantcontact/preview", tok, { groups: { [pair]: "Pair" } })).body;
  ok("CC §10 a no from either person covers the address they share", !acct.contacts.has(E("shared")) && pv.total === 0 && (pv.excluded || []).some(x => x.key === "shared_address" && x.count === 1), JSON.stringify(pv));
  await q(`UPDATE donors SET do_not_contact=false, deceased=true WHERE id=$1`, [id("zed")]);
  // More unsubscribes than one read takes: nobody is added.
  acct.endless = true; const cut = await read(); acct.endless = false;
  ok("CC §10 a list of unsubscribes cut short: nobody is added, and it says so", cut.ok === true && !acct.contacts.has(E("shared")) && cut.sentence.endsWith("Steward hasn't read all of Constant Contact's unsubscribes yet, so somebody who stopped there may still get email from Steward. It reads the whole list again on the next check. It added nobody this time."), cut.sentence);
  await read(); finishJobs();
  ok("CC §10 …and deceased is about the person only: the other one goes", tagsOf("shared") === "Pair", tagsOf("shared"));

  // Erased: their address goes from Steward's own list too.
  const er = await api("POST", `/donors/${id("wyn")}/erase`, tok, { confirm: "ERASE" }), leftOver = await q(`SELECT 1 FROM email_tool_tags WHERE org_id=$1 AND email=$2`, [ORG, E("wyn")]);
  ok("CC §10 an erased person's address isn't kept in the list of tags", er.status === 200 && leftOver.length === 0, `${er.status} ${leftOver.length}`);

  // Unticked.
  await map({ [big]: "Pats" }); await read(); finishJobs();
  ok("CC §10 a group unticked: its tag comes off", more.every(p => tagsOf(p) === ""), more.map(tagsOf).join("|"));

  // §11 · FIX-159 item 6. Marked do not ask for money.
  const DNA = "Do not ask for money", has = n => tagsOf(n).split(",").includes(DNA), mark = (n, on = true) => q(`UPDATE donors SET do_not_solicit=$2 WHERE id=$1`, [id(n), on]);
  acct.contacts.clear(); acct.tags.clear(); acct.jobs.clear(); await q(`DELETE FROM email_tool_tags WHERE org_id=$1`, [ORG]);
  for (const [n, name] of [["ora", "Ora Finch"], ["pip", "Pip Dale"], ["tam", "Tam Reed"], ["uma", "Uma Clay"], ["vin", "Vin Hale"]]) await add(n, name);
  await mark("ora"); await mark("vin");
  const news = await group("News", ["ora", "pip"]); await map({ [news]: "News" }); await read(); finishJobs();
  ok("CC §11 marked: the news and the tag. Unmarked: no tag", tagsOf("ora") === "Do not ask for money,News" && tagsOf("pip") === "News", `${tagsOf("ora")} | ${tagsOf("pip")}`);
  acct.contacts.set(E("tam"), { id: "c-tam", tags: new Set() }); acct.contacts.set(E("uma"), { id: "c-uma", tags: new Set([[...acct.tags].find(([, n]) => n === DNA)[0]]) });
  await mark("pip"); await mark("tam"); await mark("uma"); const n11 = await night(); finishJobs();
  ok("CC §11 newly marked: the night tags those already there, in no group too, and adds nobody", has("pip") && tagsOf("tam") === DNA && !acct.contacts.has(E("vin")) && n11.writes.join() === "/activities/contacts_taggings_add", `${tagsOf("pip")} | ${tagsOf("tam")} | ${n11.writes}`);
  await night(); await mark("pip", false); await mark("uma", false); await night(); finishJobs(); await night();
  ok("CC §11 the mark removed: the night takes it off, and one staff put on by hand stays", !has("pip") && has("uma"), `${tagsOf("pip")} | ${tagsOf("uma")}`);
  await api("DELETE", `/donors/${id("ora")}`, tok); await night(); finishJobs(); await night();
  ok("CC §11 moved to the Trash: the tag stays", has("ora"), tagsOf("ora"));
  await mark("pip"); acct.failJobs = true; await night(); finishJobs(); acct.failJobs = false; await night(); const said = (await card()).sentence; finishJobs();
  ok("CC §11 a job that failed is named and asked for again", /didn't finish the tag "Do not ask for money" for 1 person last time/.test(said || "") && has("pip"), said);
  // The review: an address that isn't their main one now; no said twice; her own group with the same tag.
  for (const [n, name] of [["hal", "Hal Orr"], ["ida", "Ida Voss"], ["jon", "Jon Pike"], ["ned", "Ned Frost"], ["sam", "Sam Holt"]]) await add(n, name);
  for (const n of ["hal", "ida", "jon", "ned"]) await mark(n);
  await q(`UPDATE donors SET email=$2 WHERE id=$1`, [id("hal"), E("hal-new")]); await api("DELETE", `/donors/${id("ida")}`, tok); await q(`UPDATE donors SET email2=$2 WHERE id=$1`, [id("jon"), E("jon-two")]);
  await q(`UPDATE donors SET do_not_contact=true WHERE id=$1`, [id("ned")]);
  for (const n of ["hal", "ida", "jon-two", "ned"]) acct.contacts.set(E(n), { id: "c-" + n, tags: new Set() });
  await night(); finishJobs(); await night();
  ok("CC §11 tagged at an old address, a second one, from the Trash, and when also do not contact; nobody added", ["hal", "ida", "jon-two", "ned"].every(has) && !["hal-new", "jon"].some(n => acct.contacts.has(E(n))), ["hal", "ida", "jon-two", "ned"].map(n => `${n}:${tagsOf(n)}`).join(" "));
  await mark("hal", false); await night(); finishJobs(); await night();
  ok("CC §11 …and off again there when the mark is", !has("hal") && has("jon-two"), tagsOf("hal"));
  const own = await group("Hers", ["sam"]); await map({ [news]: "News", [own]: DNA }); await read(); finishJobs(); await night(); const on11 = has("sam");
  await map({ [news]: "News" }); await night(); finishJobs();
  ok("CC §11 her own group has the same tag, unticked: the night leaves it on", on11 && has("sam"), `${on11} ${tagsOf("sam")}`);
}

// §12 · FIX-208. Constant Contact signs an unsubscribed person up again if Steward offers them, so half a list is never taken as whole.
async function wholeList({ ok, login, api, q }) {
  const add = async names => { for (const n of names) await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active',100,'system:test','test')`, [`d_c2cc_${n}`, ORG, `Test ${n}`, E(n)]); };
  const names = n => Array.from({ length: n }, (_, i) => E(`s${i + 1}`)), marked = async () => (await q(`SELECT id FROM donors WHERE org_id=$1 AND do_not_email ORDER BY id`, [ORG])).map(r => r.id.slice(7)).join();
  let tok; const fresh = async n => { await setup(q, true); acct.contacts.clear(); acct.tags.clear(); acct.stops = names(n); acct.at = null; seen.signups.length = 0; tok = await login(ADMIN); };
  const read = async () => { acct.pages = 0; const r = await api("POST", "/email-marketing/constantcontact/sync", tok); return { ...r.body, status: r.status }; };
  const card = async () => { const c = ((await api("GET", "/connections", tok)).body.cards || []).find(x => x.id === "email:constantcontact"); return `${c.status} | ${c.sentence}`; };
  try {
    await fresh(10600); await add(["s1", "s10600"]); const long = await read();
    ok("CC §12 10,600 unsubscribes: the last one is marked", long.ok === true && /s1,s10600/.test(await marked()) && acct.pages === 22 && !seen.signups.includes(E("s10600")), `${await marked()} ${acct.pages} ${long.sentence}`);
    await fresh(2000); await add(["s1", "s900", "s1900"]); acct.at = (n, r) => (n === 3 ? (r.send(500, {}), true) : false); const half = await read();
    const said = "Constant Contact stopped answering partway through its list of unsubscribes. The 1,000 Steward had read are saved, and it reads the whole list again on the next check.";
    ok("CC §12 page three fails: the first two pages' people are marked, nobody is added, and it says how many", half.status === 502 && await marked() === "s1,s900" && !seen.signups.length && await card() === `broken | ${said}`, `${await marked()} ${seen.signups.join()} ${await card()}`);
    acct.at = null; await read(); ok("CC §12 …and the next read finishes", /s1900/.test(await marked()) && /^healthy/.test(await card()), await card());
    await fresh(3); await add(["s1", "s2", "s3"]); acct.at = (n, r) => { r.res.writeHead(200, { "Content-Type": "application/json" }); r.res.end('{"contacts":[{"contact_id":"s'); return true; }; const cut = await read();
    ok("CC §12 an answer cut off, with adding on: nobody is offered back to be signed up again", cut.status === 502 && !seen.signups.length && await card() === "broken | Constant Contact's answer was cut off. Steward will try again on the next check.", `${seen.signups.join()} ${await card()}`);
    acct.at = (n, r) => (n === 1 ? (r.send(200, { contacts: [{ contact_id: "a", email_address: { address: E("s1") } }], _links: { next: { href: "https://elsewhere.example/page-two" } } }), true) : false); await read();
    ok("CC §12 a next page Steward can't follow isn't the end of the list", !seen.signups.length && /^broken/.test(await card()), await card());
  } finally { acct.stops = null; acct.at = null; }
}

module.exports = { run };
