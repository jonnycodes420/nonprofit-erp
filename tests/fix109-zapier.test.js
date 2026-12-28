// tests/fix109-zapier.test.js — FIX-109. THE ONE GUARD THIS BUILD EARNED.
//
//     A NEW GIFT REACHES ZAPIER WHICHEVER WAY IT CAME IN, AND A ZAP THAT RUNS TWICE RECORDS IT ONCE.
//
// It guards money and donor data. It runs the Zapier app's own files (zapier/) against the booted server, with a `z` that
// does what Zapier's does: `request` and `errors`.
//
//   §1  a gift typed in the form, or sent by the API, is told once. An import, a sample gift and a history read are not.
//       A refund is told, with the first gift's id and a positive amount. A handler that runs twice tells once
//   §2  a key signs an address up for what it may read, takes only its own away, and takes them all with it when revoked.
//       The donor's name goes only to a key that may read people, asked again when the message is sent
//   §3  an address that doesn't answer is tried for a day, then paused; the gifts wait and are sent when it is back on
//   §4  Stage Changed is a change, whoever it was, and never one an import made
//   §5  Record Gift: the same step twice is one gift, no reference is no gift, a question stops the Zap, a refusal is said
//       in the server's own words
//   §6  New Person sees 250 at once and leaves out imported and sample people; a note needs a real day
//
// HOW IT GOES RED (each was seen red on main): the same gift step run twice made two gifts; a gift typed in the form sent
// nothing; an older person's new stage wasn't seen; a note dated "junk" was saved.
//
// Standard scratch stack (tests/README.md).

const bcrypt = require("bcryptjs");
const { BASE, ok, summary, login, api, q, closeDb, civilPlusDays, drainQueue } = require("./helpers");
const { civilDay } = require("./clock");
const { newId } = require("../server/shared/newId");

// The app's own files. `z` below sends what they ask of Steward's address to the server under test.
const REAL_HOST = require("../zapier/lib/api").API_BASE_URL;
const T = n => require(`../zapier/triggers/${n}`), C = n => require(`../zapier/creates/${n}`);
const newGift = T("newGift"), newPerson = T("newPerson"), stageChanged = T("stageChanged");
const recordGift = C("recordGift"), addNote = C("addNote"), createPerson = C("createPerson");
// The delivery pass, driven here with a receiver of our own. Missing on main, where nothing below it can pass.
let OUT = null; try { OUT = require("../server/connections/webhooksOut"); } catch { /* red */ }
const asked = [];   // the admin's task, asked for as server/boot/helpers-8.js wires it (openAdminTask)
if (OUT) OUT.configure({ openAdminTask: async (orgId, t) => { asked.push({ orgId, ...t }); } });

const A = "org_fix109a", B = "org_fix109b", PW = bcrypt.hashSync("loadtest1234", 10);

class ZError extends Error { constructor(m, code, status) { super(m); this.code = code; this.status = status; } }
class HaltedError extends Error {}
const z = {
  errors: { Error: ZError, HaltedError, ThrottledError: class extends Error {} },
  request: async o => {
    const u = new URL(o.url.replace(REAL_HOST, BASE));
    for (const [k, v] of Object.entries(o.params || {})) if (v !== undefined) u.searchParams.set(k, v);
    const r = await fetch(u, { method: o.method || "GET", headers: { "Content-Type": "application/json", ...(o.headers || {}) }, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { /* not JSON */ }
    const res = { status: r.status, json, data: json, content: text, headers: r.headers, throwForStatus() { if (r.status >= 400) throw new ZError(JSON.stringify({ status: r.status, content: text }), "ResponseError", r.status); } };
    if (!o.skipThrowForStatus) res.throwForStatus();
    return res;
  },
};
const bundle = (k, inputData = {}, more = {}) => ({ authData: { apiKey: k.key }, inputData, meta: {}, ...more });
const attempt = async f => { try { return { value: await f() }; } catch (error) { return { error }; } };

async function purge(org) {
  const rows = await q(`SELECT DISTINCT tc.table_name AS t FROM information_schema.table_constraints tc
      JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name = ccu.constraint_name
     WHERE tc.constraint_type='FOREIGN KEY' AND ccu.table_name='orgs'`);
  for (let pass = 0; pass < 4; pass++)
    for (const { t } of [...rows, { t: "gift_duplicate_questions" }]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [org]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [org]).catch(() => {});
}

(async () => {
  const tok = {};
  for (const o of [A, B]) {
    await purge(o);
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,$1,$1,1,'active','team')`, [o]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rosa Admin','admin')`, ["u_" + o, o, `${o}@fix109.local`, PW]);
    tok[o] = await login(`${o}@fix109.local`);
  }
  const ALL = ["read:people", "write:people", "read:gifts", "write:gifts", "write:notes"];
  const key = async (scopes = ALL, org = A) => (await api("POST", "/api-keys", tok[org], { name: "Zapier " + scopes.length, scopes })).body;
  const call = async (k, method, path, body) => {
    const r = await fetch(`${BASE}/api/v1${path}`, { method, headers: { "Content-Type": "application/json", "x-api-key": k.key }, body: body && JSON.stringify(body) });
    await drainQueue({}).catch(() => {});
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const k = await key();
  const person = async (name, org = A, by = k) => (await call(by, "POST", "/people", { name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@fix109.test` })).body.data.id;
  const typed = async (id, body, org = A) => { const r = await api("POST", `/donors/${id}/gifts`, tok[org], { type: "check", ...body }); if (r.status >= 300) throw new Error("typed: " + r.text); return r.body.gift; };
  const settle = () => drainQueue({ orgId: A, timeout: 60000 });
  const told = (where = "") => q(`SELECT d.id, d.endpoint_id, d.event, d.payload, d.attempt, d.delivered_at, d.gave_up_at, d.outcome FROM webhook_deliveries d WHERE d.org_id=$1 ${where} ORDER BY d.created_at, d.id`, [A]);
  const about = async id => (await told()).filter(d => d.payload.data.giftId === id);

  // An address an admin added, as they always could.
  const staff = await api("POST", "/webhooks", tok[A], { url: "https://hooks.example.org/all", events: ["gift.created", "gift.refunded"] });
  ok("§0 an admin can still add an address", staff.status === 201 && /^whsec_/.test(staff.body.secret), staff.body);

  // ── §1 · EVERY NEW GIFT IS TOLD, ONCE ───────────────────────────────────
  const ada = await person("Ada Form");
  const g1 = await typed(ada, { amount: 25, date: civilDay() });
  await settle();
  const t1 = await about(g1.id);
  ok("§1 a gift typed in the form is told", t1.length === 1 && t1[0].event === "gift.created" && t1[0].payload.data.amount === 25 && t1[0].payload.data.personId === ada && t1[0].payload.data.date === civilDay(), t1);
  const viaApi = await call(k, "POST", "/gifts", { personId: ada, amount: 31, date: civilDay(), idempotencyKey: "api-1" });
  await settle();
  ok("§1 a gift sent by the API is told once, not twice", viaApi.status === 201 && (await about(viaApi.body.data.id)).length === 1, await about(viaApi.body.data.id));
  const ahead = civilPlusDays(20), g2 = await typed(ada, { amount: 40, date: ahead });
  await settle();
  ok("§1 a gift dated ahead is told the day it is saved, with its date", (await about(g2.id)).length === 1 && (await about(g2.id))[0].payload.data.date === ahead, await about(g2.id));
  const [ev] = await q(`SELECT id, payload FROM events_outbox WHERE org_id=$1 AND type='gift.recorded' AND payload->>'giftId'=$2`, [A, g1.id]);
  if (OUT) { await OUT.tellGift({ ...ev.payload, orgId: A }); await OUT.tellGift({ ...ev.payload, orgId: A }); }
  ok("§1 the handler run again tells nobody twice", OUT && (await about(g1.id)).length === 1, await about(g1.id));

  const n0 = (await told()).length;
  const imp = await api("POST", "/donors/import-combined", tok[A], { importId: newId("imp"),
    donors: Array.from({ length: 50 }, (_, i) => ({ name: `Filed Person ${i}`, email: `filed${i}@fix109.test` })),
    gifts: Array.from({ length: 50 }, (_, i) => ({ donorIndex: i, amount: 10 + i, date: civilDay(), type: "check" })) });
  await settle();
  const [filed] = await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND import_id IS NOT NULL`, [A]);
  ok("§1 a file of 50 gifts tells nobody", imp.status === 200 && filed.n === 50 && (await told()).length === n0, { status: imp.status, filed, told: (await told()).length - n0 });
  const sampleId = newId("g");
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,is_sample,created_by,created_by_name) VALUES ($1,$2,$3,5,$4,'check',TRUE,'system:test','test')`, [sampleId, A, ada, civilDay()]);
  if (OUT) await OUT.tellGift({ orgId: A, giftId: sampleId, donorId: ada, amount: 5 });
  ok("§1 a sample gift tells nobody", (await about(sampleId)).length === 0);
  await q(`DELETE FROM gifts WHERE id=$1`, [sampleId]);
  const back = await api("POST", `/gifts/${g1.id}/refund`, tok[A], { amount: 10, reason: "Gave twice", date: civilDay() });
  await settle();
  const refunds = (await about(g1.id)).filter(d => d.event === "gift.refunded");
  ok("§1 a refund is told with the first gift's id and a positive amount", back.status < 300 && refunds.length === 1 && refunds[0].payload.data.amount === 10, { back: back.body, refunds });
  const offered = (await api("GET", "/webhooks", tok[A])).body.events.map(e => e.key).sort();
  ok("§1 only what Steward really sends is offered", JSON.stringify(offered) === JSON.stringify(["gift.created", "gift.refunded", "person.created", "person.updated"]), offered);

  // ── §2 · A ZAP SIGNS ITSELF UP, AND LEAVES ──────────────────────────────
  await api("DELETE", `/webhooks/${staff.body.id}`, tok[A]);
  const full = await key(), giftsOnly = await key(["read:gifts"]), peopleOnly = await key(["read:people"]), kb = await key(ALL, B);
  const hook = `https://hooks.zapier.com/hooks/standard/1/a`;
  const sub = newGift.operation.performSubscribe ? await attempt(() => newGift.operation.performSubscribe(z, bundle(full, {}, { targetUrl: hook }))) : { error: new Error("no performSubscribe") };
  ok("§2 turning a Zap on signs it up", sub.value && /^whe_/.test(sub.value.id), sub.value || String(sub.error));
  const [row] = await q(`SELECT * FROM webhook_endpoints WHERE org_id=$1 AND url=$2`, [A, hook]);
  ok("§2 …for new gifts, stamped with the key that made it", row && row.api_key_id === full.id && JSON.stringify(row.events) === '["gift.created"]' && row.created_by === `system:api/${full.id}`, row && { ...row, secret: undefined });
  const [first] = await q(`SELECT created_by FROM connection_firsts WHERE org_id=$1 AND tool='zapier'`, [A]);
  ok("§2 …and the first time is Zapier's moment", !!first, first);
  await newGift.operation.performSubscribe?.(z, bundle(full, {}, { targetUrl: hook }));
  const [once] = await q(`SELECT COUNT(*)::int n FROM webhook_endpoints WHERE org_id=$1 AND url=$2`, [A, hook]);
  ok("§2 signing the same address up twice is one address", once.n === 1, once);
  const plain = await call(giftsOnly, "POST", "/webhooks", { url: "https://hooks.example.org/plain", events: ["gift.created"] });
  ok("§2 a key that can only read gifts may hear about gifts", plain.status === 201 && /^whsec_/.test(plain.body.data?.secret || ""), plain);
  const cant = [await call(giftsOnly, "POST", "/webhooks", { url: "https://hooks.example.org/x", events: ["gift.created", "person.created"] }), await call(peopleOnly, "POST", "/webhooks", { url: "https://hooks.example.org/x", events: ["gift.created"] })];
  ok("§2 …and nothing else: 403 names the permission", cant.every(r => r.status === 403) && cant[0].body.required === "read:people" && cant[1].body.required === "read:gifts", cant);
  const http = await call(giftsOnly, "POST", "/webhooks", { url: "http://hooks.example.org/x", events: ["gift.created"] });
  ok("§2 an address without https is refused in a sentence", http.status === 422 && /https/.test(http.body.message), http);
  const theirs = [await call(kb, "DELETE", `/webhooks/${row?.id}`), await call(giftsOnly, "DELETE", `/webhooks/${row?.id}`)];
  ok("§2 another organization's key can't remove it, nor can another key here", theirs.every(r => r.status === 404) && (await q(`SELECT 1 FROM webhook_endpoints WHERE id=$1`, [row?.id])).length === 1, theirs);

  let heard = [], answer = () => 200;
  const deliver = async (more = {}) => { heard = []; return OUT ? OUT.deliverWebhooks({ onlyOrg: A, post: async (url, o) => { const status = answer(url); heard.push({ url, body: JSON.parse(o.body), headers: o.headers, status }); return status ? { status } : { status: 0, reason: "timed out" }; }, ...more }) : null; };
  await deliver();   // whatever was waiting
  const cleo = await person("Cleo Named");
  const g3 = await typed(cleo, { amount: 60, date: civilDay(), anonymous: true });
  await settle(); await deliver();
  const at = u => heard.filter(h => h.url === u);
  const named = at(hook)[0]?.body.data || {}, bare = at("https://hooks.example.org/plain")[0]?.body.data || {};
  ok("§2 the name goes to a key that may read people, and says when to keep it quiet", at(hook).length === 1 && named.giftId === g3.id && named.personName === "Cleo Named" && named.personEmail === "cleo.named@fix109.test" && named.anonymous === true, named);
  const sends = (await import("../shared/apiDocs.js")).REQUESTS.find(r => r.sends).sends.body, keysOf = o => Object.keys(o).sort().join();
  ok("§2 the developer page prints the message as it really comes", keysOf(sends) === keysOf(at(hook)[0]?.body || {}) && keysOf(sends.data) === keysOf(named), Object.keys(named));
  ok("§2 …and never to one that may not", bare.giftId === g3.id && !/cleo|named/i.test(JSON.stringify(bare)), bare);
  ok("§2 …and isn't kept in what is waiting", !/cleo|named/i.test(JSON.stringify(await about(g3.id))));
  const listed = async kk => (await call(kk, "GET", "/gifts?limit=1")).body.data[0];
  const [lf, lg] = [await listed(full), await listed(giftsOnly)];
  ok("§2 the list of gifts says the same: a name only for a key that may read people", lf.personName === "Cleo Named" && lf.anonymous === true && !("personName" in lg) && lg.anonymous === true, { lf, lg });
  const cleaned = await newGift.operation.perform(z, bundle(full, {}, { cleanedRequest: at(hook)[0]?.body }));
  const list = await newGift.operation.performList?.(z, bundle(full));
  ok("§2 what Zapier is sent and what it lists are the same gift in the same shape", Array.isArray(cleaned) && list && JSON.stringify(cleaned[0]) === JSON.stringify(list.find(g => g.id === g3.id)), { sent: cleaned && cleaned[0], listed: list && list[0] });
  ok("§2 …and the list leaves out what an import brought", list && !list.some(g => /Filed Person/.test(g.personName || "")), list && list.length);
  const g4 = await typed(cleo, { amount: 61, date: civilDay() }); await settle();
  await q(`UPDATE api_keys SET scopes='["read:gifts"]'::jsonb WHERE id=$1`, [full.id]); await deliver();
  ok("§2 the permission is asked again when the message is sent", at(hook)[0]?.body.data.giftId === g4.id && !("personName" in at(hook)[0].body.data), at(hook)[0]?.body);
  await q(`UPDATE api_keys SET scopes=$2::jsonb WHERE id=$1`, [full.id, JSON.stringify(ALL)]);
  const g5 = await typed(cleo, { amount: 62, date: civilDay() }); await settle();
  await api("DELETE", `/gifts/${g5.id}`, tok[A]); await deliver();
  ok("§2 a gift removed before it was sent isn't", !heard.some(h => h.body.data.giftId === g5.id), heard.map(h => h.body.data));

  const g6 = await typed(cleo, { amount: 63, date: civilDay() }); await settle();
  await api("DELETE", `/api-keys/${full.id}`, tok[A]);
  const [left] = await q(`SELECT COUNT(*)::int n FROM webhook_endpoints WHERE api_key_id=$1`, [full.id]).catch(() => [{ n: -1 }]);
  await deliver();
  ok("§2 a revoked key's address is gone, and hears nothing", left.n === 0 && at(hook).length === 0 && at("https://hooks.example.org/plain").length === 1, { left, heard, g6: g6.id });
  const late = await call(full, "POST", "/webhooks", { url: hook, events: ["gift.created"] });
  ok("§2 …and a revoked key can't sign up again", late.status === 401, late);
  const off = await key(); const s2 = await newGift.operation.performSubscribe?.(z, bundle(off, {}, { targetUrl: hook }));
  if (s2) await newGift.operation.performUnsubscribe(z, bundle(off, {}, { subscribeData: s2 }));
  ok("§2 turning the Zap off takes the address away, and doing it twice is fine", s2 && (await q(`SELECT 1 FROM webhook_endpoints WHERE id=$1`, [s2.id])).length === 0 && !(await attempt(() => newGift.operation.performUnsubscribe(z, bundle(off, {}, { subscribeData: s2 })))).error);
  const s3 = await newGift.operation.performSubscribe?.(z, bundle(off, {}, { targetUrl: hook }));
  const g7 = await typed(cleo, { amount: 64, date: civilDay() }); await settle();
  answer = u => (u === hook ? 410 : 200); await deliver();
  ok("§2 an address a key made that answers 410 is taken away", s3 && at(hook)[0]?.status === 410 && (await q(`SELECT 1 FROM webhook_endpoints WHERE id=$1`, [s3.id])).length === 0, { heard, g7: g7.id });

  // ── §3 · A PAUSE LOSES NOTHING ──────────────────────────────────────────
  const P = "https://hooks.example.org/plain", plainId = plain.body.data?.id;
  const ep = async () => (await q(`SELECT paused_at, failing_since, consecutive_failures FROM webhook_endpoints WHERE id=$1`, [plainId]).catch(() => [{}]))[0] || {};
  const dueNow = () => q(`UPDATE webhook_deliveries SET next_attempt_at=NOW() - INTERVAL '1 second' WHERE endpoint_id=$1 AND delivered_at IS NULL AND gave_up_at IS NULL`, [plainId]);
  answer = () => 0;
  const g8 = await typed(cleo, { amount: 65, date: civilDay() }); await settle();
  for (let i = 0; i < 7; i++) { await deliver(); await dueNow(); }
  ok("§3 seven tries in a few minutes don't pause it", OUT && !(await ep()).paused_at && (await ep()).failing_since, await ep());
  await typed(cleo, { amount: 66, date: civilDay() }); await typed(cleo, { amount: 67, date: civilDay() }); await settle(); await deliver();
  ok("§3 while it doesn't answer, one message is tried and the rest wait", heard.length === 1, heard.length);
  await q(`UPDATE webhook_endpoints SET failing_since=NOW() - INTERVAL '25 hours' WHERE id=$1`, [plainId]).catch(() => {});
  await dueNow(); await deliver();
  ok("§3 after a day with nothing getting through it is paused", !!(await ep()).paused_at, await ep());
  ok("§3 …and an admin's task is asked for, once, naming the address", asked.length === 1 && asked[0].orgId === A && asked[0].actorId === "system:webhooks" && /hooks\.example\.org/.test(asked[0].title) && !/\/plain/.test(asked[0].title), asked);
  const g9 = await typed(cleo, { amount: 68, date: civilDay() }); await settle(); await deliver();
  ok("§3 a gift recorded while it is paused is kept, not sent", heard.length === 0 && (await about(g9.id)).length === 1, await about(g9.id));
  answer = () => 200;
  await api("POST", `/webhooks/${plainId}/resume`, tok[A], {}); await deliver();
  const got = heard.map(h => h.body.data.amount).sort((x, y) => x - y);
  ok("§3 turned back on, every one is sent, once", JSON.stringify(got) === "[65,66,67,68]" && !(await ep()).failing_since, { got, ep: await ep(), g8: g8.id });
  await deliver(); ok("§3 …and nothing is sent again", heard.length === 0);
  const h = require("crypto"); const g10 = await typed(cleo, { amount: 69, date: civilDay() }); await settle(); await deliver();
  const sent = heard[0] || { headers: {}, body: {} }, sig = /^t=(\d+),v1=([0-9a-f]+)$/.exec(sent.headers["steward-signature"] || "") || [];
  ok("§3 each message is signed with the address's own secret, as the page says", sig[2] === h.createHmac("sha256", plain.body.data?.secret || "x").update(`${sig[1]}.${JSON.stringify(sent.body)}`).digest("hex"), { g10: g10.id, sig: sig[0] });

  // ── §4 · STAGE CHANGED MEANS THE STAGE CHANGED ──────────────────────────
  const old = await person("Old Friend"), gone = await person("Gone Friend"), swept = await person("Filed Lapser");
  await q(`UPDATE donors SET stage='cultivate', created_at=NOW() - INTERVAL '900 days' WHERE id = ANY($1)`, [[old, gone, swept]]);
  const before = (await stageChanged.operation.perform(z, bundle(k))).length;
  ok("§4 people who didn't move aren't changes", before === 0, before);
  // 250 newer people on file
  await q(`INSERT INTO donors (id,org_id,name,email,kind,stage,created_by,created_by_name,created_at) SELECT 'd_f109n'||i, $1, 'Newer '||i, 'newer'||i||'@fix109.test','person','prospect','system:test','test', NOW() FROM generate_series(1,250) i`, [A]);
  await api("PATCH", `/donors/${old}/stage`, tok[A], { stage: "solicit" });
  await api("POST", `/pipeline/${old}/move`, tok[A], { toStage: "steward", description: "Said yes" });
  await api("PATCH", `/donors/${old}/stage`, tok[A], { stage: "solicit" });
  await api("PATCH", `/donors/${gone}/stage`, tok[A], { stage: "solicit" }); await api("DELETE", `/donors/${gone}`, tok[A], {});
  // Steward's own move, made the night after a file brought their old gifts in
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,import_id,created_by,created_by_name) VALUES ($1,$2,$3,5,'2020-01-05','check','imp_fix109','system:test','test')`, [newId("g"), A, swept]);
  await q(`INSERT INTO moves (id,org_id,donor_id,officer_id,officer_name,from_stage,to_stage,description) VALUES ($1,$2,$3,NULL,'Steward (automatic)','cultivate','lapsed','Auto: lapsed: no gift in the last 12 months')`, [newId("mv"), A, swept]);
  const moved = await stageChanged.operation.perform(z, bundle(k));
  ok("§4 an older person's changes are all there, newest first, both ways to make one, each once", JSON.stringify(moved.map(m => [m.personId, m.fromStage, m.stage])) === JSON.stringify([[old, "steward", "solicit"], [old, "solicit", "steward"], [old, "cultivate", "solicit"]]) && new Set(moved.map(m => m.id)).size === 3 && moved[0].name === "Old Friend", moved);
  const [line] = await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id=$2 AND type='stage_change' ORDER BY created_at LIMIT 1`, [A, old]);
  ok("§4 the timeline line reads as it did", line.note === "Stage moved from cultivate → solicit", line);
  const sc = [await call(giftsOnly, "GET", "/stage-changes"), await call(kb, "GET", "/stage-changes")];
  ok("§4 a key needs Read people, and sees its own organization only", sc[0].status === 403 && sc[1].status === 200 && sc[1].body.data.length === 0, sc);

  // ── §5 · RECORD GIFT ────────────────────────────────────────────────────
  const dee = await person("Dee Zap");
  const giftsOf = async id => (await q(`SELECT amount::float a FROM gifts WHERE donor_id=$1`, [id])).length;
  const step = d => attempt(() => recordGift.operation.perform(z, bundle(k, d)));
  const input = { personId: dee, amount: 25, date: civilDay(), idempotencyKey: "row-7" };
  const r1 = await step(input), r2 = await step(input);
  ok("§5 the same step run twice is one gift", (await giftsOf(dee)) === 1 && r1.value?.id === r2.value?.id && r2.value.duplicate === true, { r1, r2, n: await giftsOf(dee) });
  await step({ ...input, amount: 26, idempotencyKey: " " });
  const none = await step({ ...input, amount: 26, idempotencyKey: " " });
  ok("§5 the same step run twice with no reference records nothing is recorded, and it says why", (await giftsOf(dee)) === 1 && none.error?.message === "This gift needs a reference, so it is never recorded twice. Map the ID of the payment or row that started this Zap.", none.error?.message || none.value);
  await typed(dee, { amount: 80, date: civilDay() });
  const n5 = await giftsOf(dee), ask = await step({ ...input, amount: 80, idempotencyKey: "row-8" });
  ok("§5 a gift that looks like one already here stops the Zap and is never handed on as a gift", ask.error instanceof HaltedError && /looks like a gift Steward already has/.test(ask.error.message) && (await giftsOf(dee)) === n5, ask);
  const said = [await step({ ...input, amount: 27 }), await step({ ...input, date: "12/01/2026", idempotencyKey: "row-9" })];
  ok("§5 a refusal is said in the server's own words", said[0].error?.message === "That reference was already used for a different gift. Send a new one." && said[1].error?.message === "A gift needs a date as YYYY-MM-DD.", said.map(s => s.error?.message));
  const fields = Object.fromEntries(recordGift.operation.inputFields.map(f => [f.key, f]));
  ok("§5 the reference and the day are asked for, and neither is made up", fields.idempotencyKey.required === true && fields.idempotencyKey.label === "Reference" && fields.date.required === true && fields.date.default === undefined, fields.idempotencyKey);
  const upd = await attempt(() => createPerson.operation.perform(z, bundle(k, { name: "Dee Other", email: "dee.zap@fix109.test", phone: "555-0100" })));
  ok("§5 Add or Update Person says what it left alone", upd.value?.id === dee && upd.value.created === false && /name/.test(JSON.stringify(upd.value.kept || null)), upd.value || upd.error?.message);

  // ── §6 · NEW PERSON AND ADD NOTE ────────────────────────────────────────
  await q(`UPDATE donors SET is_sample=TRUE WHERE id='d_f109n1'`);
  const people = await newPerson.operation.perform(z, bundle(k));
  const newer = people.filter(p => /^Newer/.test(p.name));
  ok("§6 250 people added at once are all seen", newer.length === 249 && new Set(people.map(p => p.id)).size === people.length, { newer: newer.length, all: people.length });
  ok("§6 …and nobody a file brought in, and no sample person", !people.some(p => /^Filed Person/.test(p.name) || p.id === "d_f109n1"));
  const scripts = await call(k, "GET", "/people?limit=100&offset=250");
  ok("§6 a script that asks for everyone still gets everyone", scripts.body.data.some(p => /^Filed Person/.test(p.name)), scripts.body.data.length);
  const note = d => attempt(() => addNote.operation.perform(z, bundle(k, { personId: dee, note: "Rang", ...d })));
  const junk = [await note({ date: "junk" }), await note({ date: "2026-02-30" })];
  const [notes] = await q(`SELECT COUNT(*)::int n FROM interactions WHERE donor_id=$1 AND type='note'`, [dee]);
  ok("§6 a note with a day that isn't one is refused, in a sentence, and not saved", notes.n === 0 && junk.every(j => j.error && /YYYY-MM-DD/.test(j.error.message) && !/[{}]/.test(j.error.message)), junk.map(j => j.error?.message || j.value));
  const good = await note({ date: "2026-12-01" }), today = await note({});
  const saved = await q(`SELECT date, logged_by_name FROM interactions WHERE donor_id=$1 AND type='note' ORDER BY date`, [dee]);
  ok("§6 a real day, or none, is saved, with the key's name", good.value && today.value && saved.length === 2 && saved[0].date === "2026-12-01" && saved[1].date === civilDay() && saved.every(s => s.logged_by_name === k.name || s.logged_by_name === `API key: ${k.name}`), saved);
  ok("§6 the app talks to Steward's own address", REAL_HOST === "https://www.stewardapp.dev", REAL_HOST);

  for (const o of [A, B]) await purge(o);
  await closeDb();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
