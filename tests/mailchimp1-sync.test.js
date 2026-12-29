// tests/mailchimp1-sync.test.js: MAILCHIMP-1. ONE BAD ADDRESS CAN'T BREAK THE CONNECTION.
//
// On 7 Oct TEST STEWARD's Mailchimp card read BROKEN with a repeating 400
// "Please provide a valid email address", and Steward had never read anything
// back. The 400 was Mailchimp refusing ONE address on the push
// (PUT /lists/{audience}/members/{md5}); `pushAudience` threw on it, the whole
// run was recorded as an error, `last_synced_at` was never set, and the card
// went broken every day.
//
// WHAT IS ASSERTED, against a stand-in for Mailchimp's API (nobody real is
// contacted; MAILCHIMP_API_BASE points the server here):
//   §1  A read where Mailchimp refuses one address still processes the rest:
//       the refused one is listed with Mailchimp's own reason, the others
//       are pushed, and the run is a success.
//   §2  Addresses Steward already knows are not real, and demo-file records,
//       are never offered to Mailchimp at all.
//   §3  The card reads HEALTHY with "1 address Mailchimp refused", the last
//       read time and how many records it updated.
//   §4  An unsubscribe for a known donor sets Steward's own opt-out
//       (`email_suppressions`, which donorMailDecision reads); an address that
//       is nobody in Steward is ignored.
//   §5  Opens and clicks land on the matching person's timeline.
//   §6  Without the push switch on, nothing is added to the audience.
//   §7  A revoked token reads BROKEN, in plain words.
//
//   §8  FIX-160: the stand-in keeps state. Somebody new and somebody already
//       there both HAVE the group's tag afterwards; it comes off when they
//       leave; a tag that was theirs stays; every tag call carries is_syncing;
//       501 people take a press and a night, each once.
//   §9  FIX-159: somebody marked do not ask for money carries that tag there, put
//       on at night too; it comes off only when the mark does, and only where
//       Steward put it.
//   §10 FIX-208: the stand-in pages as Mailchimp does. Everybody who stopped there is
//       marked here however long the list, when it moves while it is read, and when a
//       page fails; a list that wasn't read to its end says so, adds nobody and never
//       looks read; it reaches the person, not only the address.
//
// HOW IT WOULD GO RED: read one page, or take the overlap out of emailToolList.js
// (§10); let a 400 on one member escape `pushAudience` (§1 and
// §3 go red: the run 502s and the card is broken); drop the `demo-file` or
// address check (§2); write a suppression for an unknown address (§4).
// Proven able to fail: with pushAudience's per-address catch removed, §1, §3
// and §5's "last read" go red.
//
// Standard scratch stack (tests/README.md), with MAILCHIMP_API_BASE set as in
// the run-all.sh header.

const http = require("http");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { BASE, ok, summary, login, api, q, closeDb } = require("./helpers");
const { testNow } = require("./clock");

process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";
const PORT = Number(process.env.MAILCHIMP_MOCK_PORT || 5618);
const ORG = "org_mc1sync";
const ADMIN = "admin@mc1sync.local";
const AUD = "aud_mc1";
const DOMAIN = "mc1-fixture.org";
const E = n => `${n}@${DOMAIN}`;
const REFUSED = E("gina");                     // Mailchimp refuses this one
const STRANGER = E("stranger");                // on the list, nobody in Steward

const TABLES = ["org_mail_types", "donor_merges", "data_health_runs", "email_tool_tags", "group_members", "audiences", "email_marketing_activity", "email_marketing_campaigns", "email_marketing_connections",
                "email_suppressions", "interactions", "gifts", "donors", "users"];

// ── THE STAND-IN ───────────────────────────────────────────────────────────
const seen = { puts: [], auth: [], tagCalls: [] };
const members = new Map();   // md5 -> { email, tags:Set }. Tags on the add-or-update call reach somebody NEW only (their note of 24 Jan 2022).
const md5 = e => crypto.createHash("md5").update(e).digest("hex");
const tagsOf = n => [...((members.get(md5(E(n))) || {}).tags || [])].sort().join(",");
const today = new Date(testNow()).toISOString();
function mock(req, res) {
  const url = new URL(req.url, "http://x");
  const path = url.pathname.replace(/^\/mailchimp\/3\.0/, "");
  const send = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  let raw = "";
  req.on("data", c => { raw += c; });
  req.on("end", async () => {
    seen.auth.push(req.headers.authorization || "");
    if (req.headers.authorization === "Bearer tok_revoked")
      return send(401, { title: "API Key Invalid", status: 401, detail: "Your API key may be invalid, or you've attempted to access the wrong datacenter." });
    if (req.method === "GET" && path === `/lists/${AUD}/members`) {
      const status = url.searchParams.get("status");
      if (status || seen.holds) return page(status, url.searchParams, send, res);
      if (seen.refuseList && !status) return send(500, {});
      if (seen.onList && !status) await seen.onList();
      const all = [...members.values()], from = Number(url.searchParams.get("offset") || 0);
      return send(200, { members: all.slice(from, from + 1000).map(m => ({ email_address: m.email, status: m.status || "subscribed", tags_count: m.tags.size, tags: [...m.tags].slice(0, 50).map((name, i) => ({ id: i, name })) })), total_items: all.length });
    }
    if (req.method === "GET" && path === "/campaigns")
      return send(200, { campaigns: [{ id: "camp1", settings: { title: "October letter", subject_line: "October" },
        send_time: today, emails_sent: 4, report_summary: { unique_opens: 3, subscriber_clicks: 1 } }] });
    if (req.method === "GET" && path === "/reports/camp1/email-activity")
      return send(200, { emails: [
        { email_address: E("christine"), activity: [{ action: "open", timestamp: today }, { action: "click", timestamp: today, url: "https://x.org/give" }] },
        { email_address: E("david"), activity: [{ action: "open", timestamp: today }, { action: "unsub", timestamp: today }] },
        { email_address: STRANGER, activity: [{ action: "open", timestamp: today }] }] });
    if (req.method === "PUT" && path.startsWith(`/lists/${AUD}/members/`)) {
      const body = JSON.parse(raw || "{}");
      seen.puts.push(body.email_address);
      if (seen.onPut) { const f = seen.onPut; seen.onPut = null; await f(); }
      if (body.email_address === REFUSED)
        return send(400, { type: "https://mailchimp.com/developer/marketing/docs/errors/",
          title: "Invalid Resource", status: 400, detail: "Please provide a valid email address." });
      const id = md5(body.email_address);
      if (!members.has(id)) members.set(id, { email: body.email_address, tags: new Set(body.tags || []) });
      const t = [...members.get(id).tags];
      return send(200, { id, status: "subscribed", tags_count: t.length, tags: t.slice(0, 50).map((name, i) => ({ id: i, name })) });
    }
    const tm = /^\/lists\/[^/]+\/members\/(\w+)\/tags$/.exec(path);
    if (tm && members.has(tm[1])) {
      if (seen.refuseTags && req.method === "POST") return send(400, { title: "Bad Request", status: 400, detail: "No." });
      const has = members.get(tm[1]).tags;
      if (req.method === "GET") return send(200, { tags: [...has].map((name, i) => ({ id: i, name })) });
      const body = JSON.parse(raw || "{}"); seen.tagCalls.push(body);
      for (const t of body.tags) t.status === "active" ? has.add(t.name) : has.delete(t.name);
      res.writeHead(204); return res.end();
    }
    send(404, { title: "Resource Not Found", status: 404, detail: path });
  });
}

// FIX-208: who has stopped there, a page at a time: `count` at most 1,000, `offset`, `total_items`, sorted when asked. `at(n, res)` answers
// the nth page of a read instead of the stand-in; `after(n)` runs once the nth has gone. `holds`: the whole audience, for the preview.
const stops = (names, status = "unsubscribed") => names.map((n, i) => ({ email_address: E(n), status, last_changed: new Date(Date.UTC(2026, 0, 5, 12) + i * 60000).toISOString() }));
const two = () => [E("marion"), STRANGER].map(e => ({ email_address: e, status: "unsubscribed", last_changed: today }));
const there10 = { unsubscribed: two(), cleaned: [], n: 0, at: null, after: null };
function page(status, P, send, res) {
  const n = ++there10.n;
  if (there10.at && there10.at(n, { send, res, status }) === true) return;
  let all = status ? there10[status] : seen.holds;
  if (P.get("sort_field") === "last_changed") all = [...all].sort((a, b) => a.last_changed.localeCompare(b.last_changed) * (P.get("sort_dir") === "DESC" ? -1 : 1));
  const from = Number(P.get("offset") || 0);
  send(200, { members: all.slice(from, from + Math.min(1000, Number(P.get("count") || 10))), total_items: all.length });
  if (there10.after) there10.after(n, all[from + 999] || null);
}

async function seal(token) {
  const { sealBag } = await import("../shared/secretBox.js");
  return sealBag({ accessToken: token, refreshToken: null, scope: null }, { aad: ORG });
}

// A merge has Data health check again half a second later (recheckSoon). That run can be saved between these two deletes, and the
// organization then can't go, so both are done again. One that still can't go fails here, with its own reason.
async function reset() {
  for (let left = 5; ; left--) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
    try { return void await q(`DELETE FROM orgs WHERE id=$1`, [ORG]); }
    catch (e) { if (!left) throw e; await new Promise(r => setTimeout(r, 300)); }
  }
}

async function setup(push) {
  await reset();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan)
           VALUES ($1,'MC1 Sync','mc1-sync',1,'active','team')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role)
           VALUES ('u_mc1sync',$1,$2,$3,'Admin','admin')`, [ORG, ADMIN, bcrypt.hashSync("loadtest1234", 10)]);
  await q(`INSERT INTO email_marketing_connections
             (id,org_id,provider,status,credentials_sealed,server_prefix,audience_id,audience_name,mapping,
              created_by,created_by_name)
           VALUES ('emc_mc1',$1,'mailchimp','active',$2,'us14',$3,'Newsletter',$4::jsonb,'system:test','test')`,
    [ORG, await seal("tok_good"), AUD,
     JSON.stringify({ audienceId: AUD, push, groups: push ? { "builtin:donors": "Donors" } : {} })]);
  const people = [
    ["d_mc1_christine", "Christine Hale", E("christine"), "[]"],
    ["d_mc1_david", "David Ortiz", E("david"), "[]"],
    ["d_mc1_marion", "Marion Reed", E("marion"), "[]"],
    ["d_mc1_gina", "Gina Park", REFUSED, "[]"],
    ["d_mc1_bad", "Bad Address", "frank@@mc1", "[]"],
    ["d_mc1_demo", "Demo Person", E("demo0001"), JSON.stringify(["demo-file"])],
  ];
  for (const [id, name, email, tags] of people) {
    await q(`INSERT INTO donors (id,org_id,name,email,tags,stage,total_giving,created_by,created_by_name)
             VALUES ($1,$2,$3,$4,$5,'active',100,'system:test','test')`, [id, ORG, name, email, tags]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name)
             VALUES ($1,$2,$3,100,CURRENT_DATE,'system:test','test')`, [`g_${id}`, ORG, id]);
  }
}

const card = async tok => {
  const r = await api("GET", "/connections", tok);
  return (r.body.cards || []).find(c => c.id === "email:mailchimp");
};

// ── §10 · FIX-208, EVERYBODY WHO STOPPED THERE IS STOPPED HERE ─────────────
async function wholeList() {
  const id = n => `d_mc1_${n}`, all = (n, p = "f") => Array.from({ length: n }, (_, i) => `${p}${i + 1}`), other = "org_mc1other";
  const add = async (names, more = {}) => { for (const n of names) await q(`INSERT INTO donors (id,org_id,name,email,email2,stage,total_giving,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'active',100,'system:test','test')`,
    [more.id || id(n), more.org || ORG, `Test ${n}`, E(more.email || n), more.email2 ? E(more.email2) : null]); };
  const fresh = async push => { await setup(push); Object.assign(there10, { unsubscribed: [], cleaned: [], n: 0, at: null, after: null }); seen.puts.length = 0; seen.holds = null; return login(ADMIN); };
  const EM = require("../routes/email");
  EM.mount({ isBlockedAddress: require("../server/mail/mailBlock").isBlockedAddress, orgMailGateCache: new Map(), query: (sql, args = []) => { let i = 0; return q(sql.replace(/\?/g, () => "$" + (++i)), args); } });
  // Campaigns are on for everyone here, so a refusal is the person's own mark and not the organization's switch.
  const mail = async n => { await q("UPDATE orgs SET emails_enabled=true, onboarded_at=NOW() WHERE id=$1", [ORG]);
    await q(`INSERT INTO org_mail_types (org_id,type_key,is_on,audience,set_at,created_by) VALUES ($1,'campaign',true,'everyone',NOW(),'system:test') ON CONFLICT DO NOTHING`, [ORG]); const d = await EM.donorMailDecision("campaign", E(n), ORG, null); return d.send ? "sent" : d.reason; };
  // David stopped on the October letter, which every read here also brings in.
  const marked = async col => new Set((await q(`SELECT id FROM donors WHERE org_id=$1 AND ${col} AND id <> 'd_mc1_david'`, [ORG])).map(r => r.id.slice(6)));
  const lines = async n => (await q(`SELECT note, date::text AS date FROM interactions WHERE donor_id=$1 AND created_by='system:email-marketing/mailchimp'`, [id(n)]));
  const lastRead = async () => { const [r] = await q(`SELECT last_synced_at::text AS t FROM email_marketing_connections WHERE id='emc_mc1'`); return r.t; };
  const read = async tok => { there10.n = 0; const r = await api("POST", "/email-marketing/mailchimp/sync", tok); return { ...r.body, status: r.status }; };
  const NOT_ALL = "Steward hasn't read all of Mailchimp's unsubscribes yet, so somebody who stopped there may still get email from Steward. It reads the whole list again on the next check.";
  const conn = async tok => { const c = await card(tok); return `${c.status} | ${c.sentence}`; };
  const partway = n => `Mailchimp stopped answering partway through its list of unsubscribes. The ${n} Steward had read are saved, and it reads the whole list again on the next check.`;

  // Long: 2,500 unsubscribes and 2,100 addresses that stopped working. On file: the first, one past the first page, and the last.
  let tok = await fresh(false);
  await add(["f1", "f1500", "f2500", "x1", "x1500", "x2100", "calm"]);
  there10.unsubscribed = stops(all(2500)); there10.cleaned = stops(all(2100, "x"), "cleaned");
  await read(tok);
  ok("§10 2,500 unsubscribes: the first, number 1,500 and the last are all marked, and nobody else", [...await marked("do_not_email")].sort().join() === "f1,f1500,f2500", [...await marked("do_not_email")].join());
  ok("§10 2,100 addresses that stopped working: the same", [...await marked("email_unreachable")].sort().join() === "x1,x1500,x2100", [...await marked("email_unreachable")].join());
  ok("§10 …and Steward's own mail refuses the last of each, and nobody else", await mail("f2500") === "unsubscribed" && await mail("x2100") !== "sent" && await mail("calm") === "sent", `${await mail("f2500")} | ${await mail("x2100")} | ${await mail("calm")}`);
  ok("§10 …the line is dated the day it happened there", (await lines("f2500")).length === 1 && (await lines("f2500"))[0].note === "Unsubscribed in Mailchimp." && (await lines("f2500"))[0].date.slice(0, 10) === "2026-01-07" && (await lines("x2100"))[0].note === "Email stopped working in Mailchimp.", JSON.stringify([await lines("f2500"), await lines("x2100")]));
  const again = await read(tok);
  ok("§10 read twice: nothing is new, and there is no second line", again.sentence === "1 campaign read back." && (await lines("f1")).length === 1 && (await lines("x1")).length === 1, again.sentence);

  // It moves while it is read. Five near the front sign up again: everybody behind them moves up five, across the page's edge.
  const edge = [995, 996, 997, 998, 999, 1000, 1001, 1002, 1003, 1004, 1005, 1006].map(n => `f${n}`);
  const leave = n => { there10.unsubscribed = there10.unsubscribed.slice(n); };
  tok = await fresh(false); await add([...edge, "late"]); there10.unsubscribed = stops(all(2500));
  there10.after = n => { if (n === 1) { leave(5); there10.unsubscribed = [...there10.unsubscribed, { email_address: E("late"), status: "unsubscribed", last_changed: new Date(Date.UTC(2026, 1, 1)).toISOString() }]; } };
  await read(tok); let m = await marked("do_not_email");
  ok("§10 somebody leaves the front of the list between two pages: nobody is skipped, and somebody who stops meanwhile is read", [...edge, "late"].every(n => m.has(n)), [...edge, "late"].filter(n => !m.has(n)).join());
  tok = await fresh(true); await add([...edge, "calm"]); there10.unsubscribed = stops(all(2500)); there10.after = n => { if (n === 1) leave(300); };
  const moved = await read(tok); m = await marked("do_not_email");
  ok("§10 it moves further than that: the list is started again, and nobody is skipped", moved.ok === true && edge.every(n => m.has(n)) && !/hasn't read/.test(moved.sentence) && seen.puts.includes(E("calm")), `${edge.filter(n => !m.has(n)).join()} ${moved.sentence}`);
  tok = await fresh(true); await add(["f1", "calm"]); there10.unsubscribed = stops(all(6000)); there10.after = () => leave(300);
  const never = await read(tok);
  ok("§10 it moves every time: it says so, adds nobody, and isn't read", never.ok === true && never.sentence.endsWith(`${NOT_ALL} It added nobody this time.`) && !/Nothing had changed/.test(never.sentence) && !seen.puts.length && await lastRead() === null && there10.n < 20, `${never.sentence} puts=${seen.puts.length} n=${there10.n}`);

  // Everybody stopped in the same second, and the one each page ends with goes to the front: every try loses its place at page two.
  tok = await fresh(true); await add(["f1", "f1500", "f2500", "calm"]); there10.unsubscribed = stops(all(2500)).map(r => ({ ...r, last_changed: today }));
  there10.after = (n, last) => { if (last) there10.unsubscribed = [last, ...there10.unsubscribed.filter(r => r !== last)]; };
  const ties = await read(tok); m = await marked("do_not_email");
  ok("§10 a list that won't hold still is read to its end on the last try, everybody is saved, and it still isn't called read", ["f1", "f1500", "f2500"].every(n => m.has(n)) && ties.sentence.endsWith(`${NOT_ALL} It added nobody this time.`) && !seen.puts.length && await lastRead() === null, `${[...m].join()} ${ties.sentence}`);

  // Adding is turned off, the tool disconnected, or another list chosen while the unsubscribes are read.
  for (const [what, set] of [["adding turned off", "mapping = jsonb_set(mapping, '{push}', 'false')"], ["the tool disconnected", "status = 'disconnected'"], ["another list chosen", `mapping = jsonb_set(mapping, '{audienceId}', '"other"')`]]) {
    tok = await fresh(true); await add(["f1", "calm"]); there10.unsubscribed = stops(all(3)); seen.tagCalls.length = 0;
    there10.at = (n, r) => { if (n !== 1) return false; q(`UPDATE email_marketing_connections SET ${set} WHERE id='emc_mc1'`).then(() => r.send(200, { members: there10.unsubscribed, total_items: 3 })); return true; };
    await read(tok);
    ok(`§10 ${what} while the unsubscribes are read: nobody is sent and nobody is tagged`, !seen.puts.length && !seen.tagCalls.length && (await marked("do_not_email")).has("f1"), `${seen.puts.join()} ${seen.tagCalls.length}`);
    if (what === "another list chosen") ok("§10 …and the list chosen isn't called read", await lastRead() === null, String(await lastRead()));
  }

  // 1,000 addresses that stopped working: a small group of people is held at a time, and their lines go in one statement.
  tok = await fresh(false); there10.unsubscribed = []; there10.cleaned = stops(all(1000, "g"), "cleaned");
  await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,created_by,created_by_name) SELECT 'd_mc1_g'||n, $1, 'Test g'||n, 'g'||n||$2, 'active', 100, 'system:test', 'test' FROM generate_series(1,1000) n`, [ORG, `@${DOMAIN}`]);
  await q("DROP SEQUENCE IF EXISTS f208_once"); await q("CREATE SEQUENCE f208_once");
  await q(`CREATE OR REPLACE FUNCTION f208_dead() RETURNS TRIGGER AS $$ BEGIN IF nextval('f208_once') = 1 THEN RAISE EXCEPTION 'deadlock for the test' USING ERRCODE='40P01'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
  await q(`CREATE TRIGGER f208_dead BEFORE UPDATE OF email_unreachable ON donors FOR EACH ROW WHEN (OLD.id LIKE 'd_mc1_g%') EXECUTE FUNCTION f208_dead()`);
  let gone; try { gone = await read(tok); } finally { await q("DROP TRIGGER f208_dead ON donors"); await q("DROP FUNCTION f208_dead()"); await q("DROP SEQUENCE f208_once"); }
  const [held] = await q(`SELECT COALESCE(MAX(n),0)::int AS most, COALESCE(SUM(n),0)::int AS all FROM (SELECT COUNT(*) n FROM interactions WHERE org_id=$1 AND note LIKE 'Email stopped working%' GROUP BY xmin::text) t`, [ORG]);
  const [st] = await q(`SELECT COUNT(DISTINCT xmin::text||'/'||cmin::text)::int AS n FROM interactions WHERE org_id=$1 AND note LIKE 'Email stopped working%'`, [ORG]);
  ok("§10 1,000 dead addresses: never more than 100 people held at once, their lines in one statement each time, and a deadlock is tried again", (await marked("email_unreachable")).size === 1000 && held.all === 1000 && held.most <= 100 && st.n <= 20 && !/hasn't read/.test(gone.sentence), JSON.stringify([held, st, gone.sentence]));

  // The second page fails. What was read is kept.
  tok = await fresh(true); await add(["f1", "f1500", "calm"]); there10.unsubscribed = stops(all(2500)); await read(tok); const t0 = await lastRead();
  await add(["f700", "f2000", "new1"]); seen.puts.length = 0; there10.at = (n, r) => (n === 2 ? (r.send(503, {}), true) : false);
  const half = await read(tok); m = await marked("do_not_email");
  ok("§10 the second page fails: the first page's people are marked", half.status === 502 && m.has("f700") && !m.has("f2000"), `${half.status} ${[...m].join()}`);
  ok("§10 …nobody is added, and 'Last read' hasn't moved", !!t0 && !seen.puts.length && await lastRead() === t0, `${seen.puts.join()} ${t0} ${await lastRead()}`);
  ok("§10 …it says how many, after the press and on the card, which reads broken", half.sentence === partway("1,000") && await conn(tok) === `broken | ${partway("1,000")}`, `${half.sentence} || ${await conn(tok)}`);
  there10.at = null; const whole = await read(tok); m = await marked("do_not_email");
  ok("§10 …and the next read finishes it, and the card stops saying it", whole.ok === true && m.has("f2000") && await lastRead() !== t0 && seen.puts.includes(E("new1")) && /^healthy/.test(await conn(tok)) && !/partway/.test(await conn(tok)), await conn(tok));
  there10.cleaned = stops(all(1500, "x"), "cleaned"); there10.at = (n, r) => (r.status === "cleaned" && n === 5 ? (r.res.destroy(), true) : false);
  const deadHalf = await read(tok);
  ok("§10 it stops answering during the addresses that stopped working: it says that", deadHalf.sentence === "Mailchimp stopped answering partway through its list of addresses that stopped working. The 3,500 Steward had read are saved, and it reads the whole list again on the next check.", deadHalf.sentence);
  there10.at = (n, r) => (r.res.destroy(), true); const silent = await read(tok);
  ok("§10 no answer at all is said in plain words", silent.sentence === "Mailchimp didn't answer. Steward will try again on the next check.", silent.sentence);

  // An answer that can't be read isn't "nobody unsubscribed".
  for (const [what, answer] of [["cut off", r => { r.res.writeHead(200, { "Content-Type": "application/json" }); r.res.end('{"members":[{"email_address":"f1@'); }], ["with no list in it", r => r.send(200, { total_items: 0 })]]) {
    tok = await fresh(true); await add(["f1", "f2", "f3"]); there10.unsubscribed = stops(all(3)); there10.at = (n, r) => (n === 1 ? (answer(r), true) : false);
    const cut = await read(tok);
    ok(`§10 an answer ${what}, with adding on: nobody is sent to Mailchimp, and the card says it failed`, cut.status === 502 && !seen.puts.length && await conn(tok) === "broken | Mailchimp's answer was cut off. Steward will try again on the next check.", `${seen.puts.join()} ${await conn(tok)}`);
  }

  // "Slow down" partway: nothing is broken, and the line stays until a whole read.
  tok = await fresh(false); await add(["f1", "f1500"]); there10.unsubscribed = stops(all(2500));
  there10.at = (n, r) => (n === 2 ? (r.res.setHeader("Retry-After", "600"), r.send(429, {}), true) : false);
  const slow = await read(tok); m = await marked("do_not_email");
  ok("§10 'slow down' partway: what was read is saved and it says the rest isn't", slow.ok === true && slow.sentence === `1 unsubscribe brought in, 1 record updated. ${NOT_ALL}` && m.has("f1") && !m.has("f1500") && await lastRead() === null, slow.sentence);
  ok("§10 …the card is healthy and says it too", (await conn(tok)).startsWith("healthy") && (await conn(tok)).endsWith(NOT_ALL), await conn(tok));
  there10.at = null; await read(tok);
  ok("§10 …and a whole read clears it", !/hasn't read/.test(await conn(tok)) && (await marked("do_not_email")).has("f1500") && !!await lastRead(), await conn(tok));
  // Somebody Steward couldn't save is the same to her as somebody it didn't read.
  tok = await fresh(true); await add(["f1", "f2", "f3"]); there10.unsubscribed = stops(all(3));
  await q(`CREATE OR REPLACE FUNCTION f208_refuse() RETURNS TRIGGER AS $$ BEGIN RAISE EXCEPTION 'refused for the test'; END $$ LANGUAGE plpgsql`);
  await q(`CREATE TRIGGER f208_refuse BEFORE UPDATE ON donors FOR EACH ROW WHEN (OLD.id = '${id("f2")}') EXECUTE FUNCTION f208_refuse()`);
  let unsaved; try { unsaved = await read(tok); } finally { await q("DROP TRIGGER f208_refuse ON donors"); await q("DROP FUNCTION f208_refuse()"); }
  m = await marked("do_not_email");
  ok("§10 one person can't be saved: the others are, nobody is added, and it isn't called read", m.has("f1") && !m.has("f2") && m.has("f3") && unsaved.sentence.endsWith(`${NOT_ALL} It added nobody this time.`) && !seen.puts.length && await lastRead() === null, unsaved.sentence);
  await read(tok); ok("§10 …and the next read saves them", (await marked("do_not_email")).has("f2") && !!await lastRead());

  // Who it reaches. Another organization has somebody at one of the addresses.
  await q(`DELETE FROM donors WHERE org_id=$1`, [other]); await q(`DELETE FROM orgs WHERE id=$1`, [other]);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'MC1 Other','mc1-other',1,'active','team')`, [other]);
  try {
    const seven = async () => {
      tok = await fresh(false); await add(["ada", "dee", "eli", "fay", "cal", "jo"]); await add(["ben"], { email: "home" }); await add(["bea"], { email: "home" });
      await q(`UPDATE donors SET email2=$2 WHERE id=$1`, [id("eli"), E("eli-two")]);
      await api("PUT", `/donors/${id("cal")}`, tok, { name: "Test cal", email: E("cal-new") }); await api("DELETE", `/donors/${id("dee")}`, tok);
      await api("PUT", `/donors/${id("jo")}`, tok, { name: "Test jo", email: E("jo-new") });
      await q(`INSERT INTO email_suppressions (id,org_id,email,reason,source) VALUES ('sup_mc1_fay',$1,$2,'unsubscribed','campaign')`, [ORG, E("fay")]);
      await q(`DELETE FROM donors WHERE id='d_other_ada'`); await add(["ada"], { id: "d_other_ada", org: other });
    };
    const WHO = ["ada", "bea", "ben", "cal", "dee", "eli", "fay"], AT = ["ada", "home", "cal", "dee", "eli-two", "fay"];
    const check = async how => {
      m = await marked("do_not_email"); const count = []; for (const n of WHO) count.push((await lines(n)).length);
      ok(`§10 ${how}: both people at a shared address, a new address since, the Trash, a second address, an address already stopped: all marked, one line each`, WHO.every(n => m.has(n)) && m.size === 7 && count.every(c => c === 1), `${[...m].join()} ${count.join()}`);
      ok(`§10 ${how}: Cal isn't emailed at the new address`, await mail("cal-new") !== "sent", await mail("cal-new"));
      const [o] = await q(`SELECT do_not_email AS d FROM donors WHERE id='d_other_ada'`); ok(`§10 ${how}: another organization's person at the same address isn't marked`, !o.d);
      const st = await q(`SELECT 1 FROM email_suppressions WHERE org_id=$1 AND email=$2`, [ORG, STRANGER]); ok(`§10 ${how}: an address that is nobody's here is written nowhere`, st.length === 0);
      ok(`§10 ${how}: an address that stopped working stays on whoever has it now, and doesn't follow Jo to the new one`, !(await marked("email_unreachable")).has("jo"));
    };
    await seven(); there10.unsubscribed = [...stops(AT), ...two().slice(1)]; there10.cleaned = stops(["jo"], "cleaned"); await read(tok); await check("the read"); await read(tok);
    const twice = []; for (const n of WHO) twice.push((await lines(n)).length); ok("§10 the read, twice: still one line each", twice.every(c => c === 1), twice.join());
    // Mailchimp's own message, for an account somebody set up by hand.
    await seven(); await q(`UPDATE email_marketing_connections SET webhook_secret='mc1hooksecretAAAAAAAAAAAAAAAAAAA' WHERE org_id=$1`, [ORG]);
    const hook = (type, e) => fetch(`${BASE}/mailchimp/webhook/mc1hooksecretAAAAAAAAAAAAAAAAAAA`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ type, "data[email]": e }).toString() });
    for (const n of [...AT, "stranger", "ada"]) await hook("unsubscribe", E(n)); await hook("cleaned", E("jo")); await check("Mailchimp's own message");
  } finally { await q(`DELETE FROM donors WHERE org_id=$1`, [other]); await q(`DELETE FROM orgs WHERE id=$1`, [other]); }

  // The preview: everybody already there is counted, and no number is given for a list that wasn't read to its end.
  tok = await fresh(true); for (const t of ["gifts", "donors"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]);
  await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,created_by,created_by_name) SELECT 'd_mc1_h'||n, $1, 'Test h'||n, 'h'||n||$2, 'active', 100, 'system:test', 'test' FROM generate_series(1,6000) n`, [ORG, `@${DOMAIN}`]);
  seen.holds = stops(all(6000, "h"), "subscribed"); const look = async () => (await api("POST", "/email-marketing/mailchimp/preview", tok, { groups: { "builtin:everyone": "News" } })).body;
  const p1 = await look();
  ok("§10 the preview, all 6,000 there already: none is new", p1.newToTool === 0 && p1.alreadyThere === 6000 && p1.sentence === "6,000 people, 0 new to Mailchimp.", p1.sentence);
  there10.n = 0; there10.at = (n, r) => (n === 3 ? (r.send(500, {}), true) : false); const p2 = await look(); there10.at = null;
  ok("§10 …and when it can't read them all, it says so and gives no number", p2.total === 6000 && p2.newToTool === null && p2.alreadyThere === null && p2.sentence === "6,000 people. Steward couldn't read all of Mailchimp's list, so it can't say how many are new there.", JSON.stringify([p2.newToTool, p2.sentence]));
  seen.holds = null;
}

(async () => {
  const srv = await new Promise((resolve, reject) => {
    const s = http.createServer(mock);
    s.on("error", reject);
    s.listen(PORT, () => resolve(s));
  }).catch(e => { console.error("mock did not start:", e.message); return null; });
  ok("the Mailchimp stand-in is listening (without it this suite proves nothing)", !!srv, PORT);
  if (!srv) { summary(); await closeDb(); process.exit(1); }

  try {
    await setup(true);
    const tok = await login(ADMIN);

    // ── §2 first, through the preview: who is held back before anything goes ──
    const prev = await api("POST", "/email-marketing/mailchimp/preview", tok, { groups: { "builtin:donors": "Donors" } });
    const held = Object.fromEntries((prev.body.excluded || []).map(e => [e.key, e.count]));
    ok("§2 the preview holds back the address Steward knows is not real", held.bad_address === 1, JSON.stringify(held));
    ok("§2 …and the demo-file record", held.sample === 1, JSON.stringify(held));

    // ── §1 · ONE REFUSAL, AND THE RUN CARRIES ON ─────────────────────────
    seen.puts.length = 0;
    const r = await api("POST", "/email-marketing/mailchimp/sync", tok);
    ok("§1 the read succeeds although Mailchimp refused one address", r.status === 200, `${r.status} ${JSON.stringify(r.body)}`);
    const refused = r.body.refused || [];
    ok("§1 the refused address is listed", refused.length === 1 && refused[0].email === REFUSED, JSON.stringify(refused));
    ok("§1 …with Mailchimp's own reason, not its JSON",
      refused[0]?.reason === "Please provide a valid email address.", refused[0]?.reason);
    ok("§1 everybody else eligible was still pushed (Christine)", r.body.pushed === 1 && seen.puts.includes(E("christine")),
      `pushed=${r.body.pushed} puts=${JSON.stringify(seen.puts)}`);
    ok("§2 the not-real address and the demo record never reached Mailchimp",
      !seen.puts.includes("frank@@mc1") && !seen.puts.includes(E("demo0001")), JSON.stringify(seen.puts));
    ok("§4 the people who asked to stop were not pushed back",
      !seen.puts.includes(E("marion")) && !seen.puts.includes(E("david")), JSON.stringify(seen.puts));

    // ── §3 · THE CARD TELLS THE TRUTH ────────────────────────────────────
    const c = await card(tok);
    ok("§3 the card reads healthy, not broken", c && c.status === "healthy", JSON.stringify(c && { status: c.status, sentence: c.sentence }));
    ok("§3 it says how many addresses Mailchimp refused", c?.refusedSentence === "1 address Mailchimp refused.", c?.refusedSentence);
    ok("§3 and lists them for See them", (c?.refused || []).length === 1, JSON.stringify(c?.refused));
    ok("§3 it carries the last read time", !!c?.lastSyncedAt, c?.lastSyncedAt);
    ok("§3 and how many records it updated (Christine, David, Marion)", c?.lastUpdatedCount === 3, c?.lastUpdatedCount);

    // ── §4 · AN UNSUBSCRIBE IS STEWARD'S OPT-OUT ─────────────────────────
    const sup = async email => (await q(`SELECT 1 FROM email_suppressions WHERE org_id=$1 AND LOWER(email)=$2`, [ORG, email])).length;
    ok("§4 Marion, unsubscribed in Mailchimp, is opted out in Steward", await sup(E("marion")) === 1);
    ok("§4 David, who unsubscribed from the campaign, is opted out too", await sup(E("david")) === 1);
    const flags = await q(`SELECT id FROM donors WHERE org_id=$1 AND do_not_email=true ORDER BY id`, [ORG]);
    ok("§4 both records carry Steward's own email opt-out flag",
      flags.map(f => f.id).join(",") === "d_mc1_david,d_mc1_marion", JSON.stringify(flags));
    ok("§4 the address that is nobody in Steward is ignored", await sup(STRANGER) === 0);
    const strangers = await q(`SELECT 1 FROM donors WHERE org_id=$1 AND LOWER(email)=$2`, [ORG, STRANGER]);
    ok("§4 …and no person is created for it", strangers.length === 0);

    // ── §5 · OPENS AND CLICKS LAND ON THE PERSON ─────────────────────────
    const line = await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id='d_mc1_christine'`, [ORG]);
    ok("§5 Christine's open and click are on her timeline",
      line.some(l => /Opened October letter, clicked/.test(l.note)), JSON.stringify(line));

    // A second read learns nothing new, so it changes no record.
    const r2 = await api("POST", "/email-marketing/mailchimp/sync", tok);
    ok("§3 a second read that learns nothing reports zero records updated", r2.body.updated === 0, JSON.stringify(r2.body));

    // ── §6 · NO PUSH SWITCH, NOTHING ADDED ───────────────────────────────
    await setup(false);
    const tok2 = await login(ADMIN);
    seen.puts.length = 0;
    const r3 = await api("POST", "/email-marketing/mailchimp/sync", tok2);
    ok("§6 with adding off, the read still runs", r3.status === 200, `${r3.status} ${JSON.stringify(r3.body)}`);
    ok("§6 …and nobody is added to the audience", seen.puts.length === 0 && r3.body.pushed === 0, JSON.stringify(seen.puts));

    // ── §7 · A REVOKED TOKEN IS BROKEN ───────────────────────────────────
    await q(`UPDATE email_marketing_connections SET credentials_sealed=$1 WHERE id='emc_mc1'`, [await seal("tok_revoked")]);
    const r4 = await api("POST", "/email-marketing/mailchimp/sync", tok2);
    ok("§7 a revoked token fails the read", r4.status === 502, `${r4.status}`);
    const c4 = await card(tok2);
    ok("§7 and the card reads broken", c4?.status === "broken", c4?.status);
    ok("§7 in plain words", /no longer accepts Steward's permission/.test(c4?.sentence || ""), c4?.sentence);

    // ── §8 · FIX-160, THE TAGS SHE CHOSE ─────────────────────────────────
    await setup(true);
    const tok3 = await login(ADMIN), id = n => `d_mc1_${n}`;
    const add = (n, name) => q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,auto_email,created_by,created_by_name)
                                VALUES ($1,$2,$3,$4,'active',100,false,'system:test','test')`, [id(n), ORG, name, E(n)]);
    for (const [n, name] of [["ada", "Ada Marsh"], ["ben", "Ben Okoro"], ["cal", "Cal Winter"], ["dot", "Dot Vane"]]) await add(n, name);
    const group = async (name, who) => { const g = await api("POST", "/groups", tok3, { name, kind: "static" }), gid = (g.body.group && g.body.group.id) || g.body.id;
      await api("POST", `/groups/${gid}/members`, tok3, { donorIds: who.map(id) }); return gid; };
    const leave = (g, who) => api("POST", `/groups/${g}/members/remove`, tok3, { donorIds: who.map(id) });
    const map = groups => q(`UPDATE email_marketing_connections SET mapping=$2::jsonb WHERE org_id=$1`, [ORG, JSON.stringify({ audienceId: AUD, push: true, groups })]);
    const read = async () => (await api("POST", "/email-marketing/mailchimp/sync", tok3)).body;
    const night = async () => (await api("POST", "/email-marketing/nightly/run", tok3)).body;
    const friends = await group("Friends", ["ada", "ben", "cal", "dot"]), choir = await group("Choir", ["ada"]);
    members.clear(); seen.tagCalls.length = 0;
    members.set(md5(E("ben")), { email: E("ben"), tags: new Set(["Board"]) });
    members.set(md5(E("dot")), { email: E("dot"), tags: new Set(["Friends", ...Array.from({ length: 60 }, (_, i) => `Old ${i}`)]) });   // more than the answer lists
    await map({ [friends]: "Friends", [choir]: "Choir" });
    const t1 = await read();
    ok("§8 new there: Ada has both tags", tagsOf("ada") === "Choir,Friends", tagsOf("ada"));
    ok("§8 already there: Ben has the tag, and keeps their own", tagsOf("ben") === "Board,Friends", tagsOf("ben"));
    ok("§8 Mailchimp tags are there at once, so nothing is said about waiting", !/few minutes/.test(t1.sentence || ""), t1.sentence);
    const calls = seen.tagCalls.length; await read();
    ok("§8 nothing changed: no second call for anybody's tags", seen.tagCalls.length === calls, `${calls} then ${seen.tagCalls.length}`);
    await night();
    ok("§8 the night, everybody's automatic email off: nothing comes off", tagsOf("ada") === "Choir,Friends" && tagsOf("cal") === "Friends" && seen.tagCalls.length === calls, tagsOf("ada"));
    await leave(choir, ["ada"]); await leave(friends, ["cal", "dot"]); await read();
    ok("§8 Ada left Choir: that tag goes and the other stays", tagsOf("ada") === "Friends", tagsOf("ada"));
    ok("§8 Cal left their only group: the tag goes", tagsOf("cal") === "", tagsOf("cal"));
    ok("§8 Dot had the tag before Steward, past the fifty the answer lists: it stays", members.get(md5(E("dot"))).tags.has("Friends"));
    await map({ [friends]: "Our friends" }); await read();
    ok("§8 a renamed tag: the new one is on and the old one is off", tagsOf("ada") === "Our friends" && tagsOf("ben") === "Board,Our friends", `${tagsOf("ada")} | ${tagsOf("ben")}`);
    ok("§8 every tag call says is_syncing, so none starts an automation", seen.tagCalls.length > 0 && seen.tagCalls.every(c => c.is_syncing === true), JSON.stringify(seen.tagCalls[0]));

    // More people than one press takes: 501, then the one who is left, and nobody twice.
    await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,auto_email,created_by,created_by_name)
             SELECT 'd_mc1_many'||n, $1, 'Many Number'||n, 'many'||n||$2, 'active', 100, false, 'system:test', 'test' FROM generate_series(1,501) n`, [ORG, `@${DOMAIN}`]);
    const many = await group("Many", Array.from({ length: 501 }, (_, i) => `many${i + 1}`));
    await map({ [many]: "Many" }); seen.puts.length = 0;
    const m1 = await read();
    ok("§8 501 people: 500 in one press, and it says so", seen.puts.length === 500 && /500 of 501 people went\. The rest go on the next read\./.test(m1.sentence || ""), `${seen.puts.length} ${m1.sentence}`);
    await night();
    ok("§8 …the next read takes the one who is left, and nobody twice", seen.puts.length === 501 && new Set(seen.puts).size === 501, seen.puts.length);
    ok("§8 …and all 501 are tagged", Array.from({ length: 501 }, (_, i) => tagsOf(`many${i + 1}`)).every(t => t === "Many"));

    // The night adds nobody new and puts on no new tag, one press before it or not.
    await q(`UPDATE donors SET auto_email=true WHERE org_id=$1`, [ORG]);
    await add("eli", "Eli Frost"); await q(`UPDATE donors SET auto_email=true WHERE id=$1`, [id("eli")]);
    const small = await group("Small", ["ada", "ben", "eli"]), solo = await group("Solo", ["ada"]);
    await api("POST", "/email-marketing/mailchimp/mapping", tok3, { audienceId: AUD, audienceName: "Newsletter", push: true, groups: { [small]: "Small", [solo]: "Solo" } });
    seen.puts.length = 0; const quiet = seen.tagCalls.length; await night();
    ok("§8 groups saved and not pressed: the night adds nobody and tags nobody", seen.puts.length === 0 && seen.tagCalls.length === quiet, `${seen.puts.join()} ${seen.tagCalls.length - quiet}`);

    // Refused, put on by hand, then they leave: it is theirs.
    seen.refuseTags = true; await read(); seen.refuseTags = false;
    members.get(md5(E("ada"))).tags.add("Solo"); await leave(solo, ["ada"]); await read();
    ok("§8 a tag Mailchimp refused and staff put on by hand stays when they leave", /Solo/.test(tagsOf("ada")) && /Small/.test(tagsOf("ada")), tagsOf("ada"));
    await leave(small, ["ben"]); await night();
    ok("§8 the night takes the tag off somebody who left", !/Small/.test(tagsOf("ben")), tagsOf("ben"));

    // Tags that differ only in capitals.
    await map({ [small]: "Digest", [solo]: "digest" }); await api("POST", `/groups/${solo}/members`, tok3, { donorIds: [id("ada")] });
    const caps = await read();
    ok("§8 tags that differ only in capitals are one tag, and the card stays healthy", caps.ok === true && tagsOf("eli") === "Digest" && (await card(tok3)).status === "healthy", `${JSON.stringify(caps.sentence || caps)} ${tagsOf("eli")}`);

    // Marked do not contact while the read is going; and a shared address with a no from one of its two people.
    for (const n of ["fay", "gus"]) await add(n, `Mid ${n}`);
    await add("hal", "Hal Shore"); await add("ivy", "Ivy Shore"); await q(`UPDATE donors SET email=$2 WHERE id=$1`, [id("ivy"), E("hal")]); await q(`UPDATE donors SET do_not_contact=true WHERE id=$1`, [id("ivy")]);
    const mid = await group("Mid", ["fay", "gus", "hal"]); await map({ [mid]: "Mid" }); seen.puts.length = 0;
    seen.onPut = () => q(`UPDATE donors SET do_not_contact=true WHERE id=$1`, [id("gus")]);
    await read();
    ok("§8 marked do not contact while the read is going, or by the other person at the address: not added", seen.puts.join() === E("fay") && tagsOf("fay") === "Mid", seen.puts.join());

    // ── §9 · FIX-159 item 6, THE TAG FOR SOMEBODY MARKED DO NOT ASK FOR MONEY ──
    const DNA = "Do not ask for money", has = n => tagsOf(n).split(",").includes(DNA), mark = (n, on = true) => q(`UPDATE donors SET do_not_solicit=$2 WHERE id=$1`, [id(n), on]);
    for (const [n, name] of [["ora", "Ora Finch"], ["pip", "Pip Dale"], ["rue", "Rue Ash"], ["sol", "Sol Birch"], ["tam", "Tam Reed"], ["uma", "Uma Clay"], ["vin", "Vin Hale"], ["zoe", "Zoe Lark"]]) await add(n, name);
    await mark("ora"); await mark("vin");
    await q(`UPDATE donors SET email=$2, do_not_solicit=true WHERE id=$1`, [id("sol"), E("rue")]);   // Rue isn't marked; Sol, at the same address, is
    const news = await group("News", ["ora", "pip", "rue"]); await map({ [news]: "News" });
    const there = (n, tags) => members.set(md5(E(n)), { email: E(n), tags: new Set(tags) });
    there("tam", ["Board"]); there("uma", [DNA]);
    const pre = (await api("POST", "/email-marketing/mailchimp/preview", tok3, { groups: { [news]: "News" } })).body;
    ok("§9 the preview says how many are marked, and what Steward can't do", pre.noAsk && pre.noAsk.count === 1 && pre.noAsk.says === "is marked do not ask for money."
      && pre.noAsk.sentence === 'They still get your news. Steward adds the tag "Do not ask for money" to them in Mailchimp. Steward can\'t stop an appeal you send from Mailchimp, so leave that tag out when you send one.', JSON.stringify(pre.noAsk));
    const src = (pre.noAsk || {}).source || {}, names = (await api("GET", `/figures/${src.key}/rows?${new URLSearchParams(src.params || {})}`, tok3)).body;
    ok("§9 …and the number opens the names", (names.rows || []).map(r => r.name).join() === "Ora Finch" && names.value === 1, JSON.stringify(names).slice(0, 300));
    ok("§9 the line above the groups names the tag", /the tags you chose, and the tag "Do not ask for money" for people marked that way\. It never sends gift amounts/.test((await api("GET", "/email-marketing", tok3)).body.fieldsSentence));
    await read();
    ok("§9 marked: they get the news and the tag. Unmarked: no tag", tagsOf("ora") === "Do not ask for money,News" && tagsOf("pip") === "News", `${tagsOf("ora")} | ${tagsOf("pip")}`);
    ok("§9 two people at one address and one is marked: the tag goes on", has("rue"), tagsOf("rue"));
    ok("§9 marked and not in that audience: nobody is added to be tagged", !members.has(md5(E("vin"))));
    // Marked since: the night puts it on, for somebody in no group too, and starts nothing else.
    await mark("pip"); await mark("tam"); seen.puts.length = 0; const at9 = seen.tagCalls.length; await night();
    ok("§9 newly marked: the night puts the tag on, and adds nobody", has("pip") && tagsOf("tam") === "Board,Do not ask for money" && !seen.puts.length && !members.has(md5(E("vin"))), `${tagsOf("pip")} | ${tagsOf("tam")} | ${seen.puts.join()}`);
    ok("§9 …only that tag, and never starting an automation", seen.tagCalls.length === at9 + 2 && seen.tagCalls.slice(at9).every(c => c.is_syncing === true && c.tags.map(t => t.name).join() === DNA), JSON.stringify(seen.tagCalls.slice(at9)));
    const quiet9 = seen.tagCalls.length; await night();
    ok("§9 nothing changed: the next night makes no tag call", seen.tagCalls.length === quiet9);
    // Taken off only when the mark is gone, and only where Steward put it.
    await mark("uma"); await night(); await mark("uma", false); await mark("pip", false); await night();
    ok("§9 the mark removed: the night takes the tag off", !has("pip") && tagsOf("pip") === "News", tagsOf("pip"));
    ok("§9 …and one staff put on by hand stays", has("uma"), tagsOf("uma"));
    // Not having the person on file any more isn't the mark being removed.
    await api("DELETE", `/donors/${id("ora")}`, tok3); await q(`UPDATE donors SET email=$2 WHERE id=$1`, [id("tam"), E("tam2")]); await night();
    ok("§9 moved to the Trash, or given a new address: the tag stays where it is", has("ora") && has("tam"), `${tagsOf("ora")} | ${tagsOf("tam")}`);
    // Merged: the kept record says it. The copy in the Trash was marked, and that doesn't hold the tag on for good.
    await add("max", "Max Dunn"); await add("max2", "Max Dunn"); await q(`UPDATE donors SET email=$2, do_not_solicit=true WHERE id=$1`, [id("max2"), E("max")]); there("max", []); await night();
    const put9 = has("max"), mg = await api("POST", "/donors/merge", tok3, { primaryId: id("max"), secondaryId: id("max2") });
    const [kept9] = await q(`SELECT do_not_solicit AS m FROM donors WHERE id=$1`, [id("max")]); await night(); const still9 = has("max"); await mark("max", false); await night();
    ok("§9 merged: the kept record has the mark and the tag, and taking the mark off takes the tag off", put9 && mg.status === 200 && kept9.m === true && still9 && !has("max"), `${put9} ${mg.status} ${JSON.stringify(mg.body).slice(0, 160)} ${still9} ${tagsOf("max")}`);
    // The mark comes back while the read is going.
    await mark("zoe"); there("zoe", []); await night(); const had9 = has("zoe"); await mark("zoe", false);
    seen.onList = async () => { await mark("zoe"); }; await night(); seen.onList = null;
    ok("§9 marked again while the read is going: it isn't taken off", had9 && has("zoe"), tagsOf("zoe"));
    // It fails: it is named, asked again, and never a clean read.
    await add("wes", "Wes Moor"); await mark("wes"); there("wes", []); seen.refuseTags = true; await night(); seen.refuseTags = false;
    ok("§9 the tag refused: the card says which tag and how many", /The tag "Do not ask for money" didn't reach 1 person in Mailchimp\./.test((await card(tok3)).sentence || ""), (await card(tok3)).sentence);
    await night(); ok("§9 …and the next night it goes on, and the card stops saying it", has("wes") && !/didn't reach/.test((await card(tok3)).sentence || ""), (await card(tok3)).sentence);
    seen.refuseList = true; await night(); seen.refuseList = false;
    ok("§9 the audience can't be read: it says so, and the card stays healthy", /couldn't check who in Mailchimp needs the tag "Do not ask for money"/.test((await card(tok3)).sentence || "") && (await card(tok3)).status === "healthy", (await card(tok3)).sentence);
    // The review: the audience holds somebody under an address that isn't their main one now, or isn't anybody's on file.
    const move = (n, to) => q(`UPDATE donors SET email=$2 WHERE id=$1`, [id(n), E(to)]), dbl = (n, to) => q(`UPDATE donors SET email2=$2 WHERE id=$1`, [id(n), E(to)]);
    for (const [n, name] of [["hugo", "Hugo Orr"], ["ida", "Ida Voss"], ["jon", "Jon Pike"], ["kay", "Kay Lunt"], ["kay2", "Kay Lunt"], ["liv", "Liv Shaw"], ["ned", "Ned Frost"], ["oda", "Oda Quill"]]) await add(n, name);
    for (const n of ["hugo", "ida", "jon", "kay2", "liv"]) await mark(n);
    await move("hugo", "hugo-new"); await api("DELETE", `/donors/${id("ida")}`, tok3); await dbl("jon", "jon-two");
    const mg2 = await api("POST", "/donors/merge", tok3, { primaryId: id("kay"), secondaryId: id("kay2") });
    await move("liv", "liv-new"); await q(`UPDATE donors SET email=$2 WHERE id=$1`, [id("ned"), E("liv")]);   // Liv's old address is Ned's now, and Ned isn't marked
    for (const n of ["hugo", "ida", "jon-two", "kay2", "liv"]) there(n, []);
    seen.puts.length = 0; await night();
    ok("§9 the tag goes on at an old address, a second one, a merged record's, and for somebody moved to the Trash before the night", has("hugo") && has("ida") && has("jon-two") && has("kay2") && mg2.status === 200,
      ["hugo", "ida", "jon-two", "kay2"].map(n => `${n}:${tagsOf(n)}`).join(" "));
    ok("§9 …not at an address that is somebody else's now, and nobody is added", !has("liv") && !seen.puts.length && !["hugo-new", "jon", "kay", "liv-new"].some(n => members.has(md5(E(n)))), tagsOf("liv"));
    await mark("hugo", false); await mark("jon", false); await night();
    ok("§9 …and it comes off there when the mark does", !has("hugo") && !has("jon-two") && has("kay2"), `${tagsOf("hugo")} | ${tagsOf("jon-two")}`);
    // They said no twice: the tool still has them subscribed, so an appeal from there still reaches them.
    await mark("ned"); await q(`UPDATE donors SET do_not_contact=true WHERE id=$1`, [id("ned")]); await mark("oda"); there("oda", ["Board"]);
    await q(`INSERT INTO email_suppressions (id,org_id,email,reason,source) VALUES ('sup_mc_oda',$1,$2,'unsubscribed','test')`, [ORG, E("oda")]);
    await add("quin", "Quin Moss"); await mark("quin"); there("quin", []); members.get(md5(E("quin"))).status = "unsubscribed"; await night();
    ok("§9 marked, and do not contact or unsubscribed in Steward only: tagged, and nothing else of theirs is touched", has("liv") && tagsOf("oda") === "Board,Do not ask for money", `${tagsOf("liv")} | ${tagsOf("oda")}`);
    ok("§9 …unsubscribed in Mailchimp: left alone", tagsOf("quin") === "", tagsOf("quin"));
    await mark("oda", false); await night(); ok("§9 …and it stays on while they are still unsubscribed", has("oda"), tagsOf("oda"));
    // Her own group carries a tag with the same words.
    await add("sid", "Sid Holt"); await add("tess", "Tess Ives"); await add("uri", "Uri Lane"); await mark("uri");
    const own = await group("Hers", ["sid", "tess", "uri"]); await map({ [news]: "News", [own]: DNA }); await read();
    const onAll = has("sid") && has("tess") && has("uri"); await map({ [news]: "News" }); await night();
    ok("§9 her own group has the same tag, unticked: the night leaves it on people nobody unmarked", onAll && has("sid") && has("tess"), `${onAll} ${tagsOf("sid")} | ${tagsOf("tess")}`);
    await map({ [news]: "News", [own]: DNA }); await read(); await q(`DELETE FROM audiences WHERE id=$1`, [own]); await night();
    ok("§9 …and so it does when the group is deleted", has("sid") && has("tess"), `${tagsOf("sid")} | ${tagsOf("tess")}`);
    await map({ [news]: "News" }); await read();
    ok("§9 …a press takes it off them, and never off somebody marked", !has("sid") && !has("tess") && has("uri"), ["sid", "tess", "uri"].map(tagsOf).join(" | "));
    await wholeList();
  } catch (e) {
    ok("suite ran without throwing", false, e.stack);
  } finally {
    await reset();
    srv.close();
    summary();
    await closeDb();
  }
})();
