// server/give/customRoutes.js · FIX-111. WHAT THE SCREENS OF A COMPANY PEOPLE CONNECTED ASK FOR AND SAY.
//
//   POST   /giving-sources/custom                     make one: its private address, shown whole this once
//   GET    /giving-sources/custom/:id                 the newest message, which field is which, the gift it makes, what waits
//   POST   /giving-sources/custom/:id/preview         the same gift by fields not saved yet; saves nothing
//   PUT    /giving-sources/custom/:id/fields          save which field is which
//   POST   /giving-sources/custom/:id/on              turn it on: the messages so far come in as history, later ones live
//   POST   /giving-sources/custom/:id/pause, /resume  keep messages and write none; bring them in
//   POST   /giving-sources/custom/:id/address         a new address; the old one stops
//   POST   /giving-sources/custom/:id/secret          the signing secret, sealed; empty takes it off
//   POST   /giving-sources/custom/:id/start-again     after too many messages
//   POST   /giving-sources/custom/:id/sample          a message pasted by hand: kept, and brought in, like one that was sent
//   GET    /giving-sources/custom/:id/messages/:messageId   what one message says
//   POST   /giving-sources/custom/:id/settle          her answer to everything that waits for the same reason
//
// Disconnect is any source's own (DELETE /giving-sources/:id, server/give/sources.js). Every read here is the signed-in
// organization's, by org_id. Mounted above "/giving-sources/:id", so "custom" is never read as an id.
"use strict";
const crypto = require("crypto");
const S = require("../connections/custom/store");
const F = require("../connections/custom/fields");
const M = require("../connections/custom/message");
const DRAIN = require("../connections/custom/drain");
const K = require("../connections/custom/kept");
const W = require("../connections/custom/waits");
require("../connections/custom/person");   // a person's export and erasure reach the messages too
const { factsOf } = require("../connections/custom/card");
const { newId } = require("../shared/newId");
const { refuseDemo } = require("../orgs/mayConnect");
const { withTransaction, withPinnedLock } = require("../db/query");
const OT = require("../../shared/numbers/orgTime.js");

const MOST = 25, INLINE = 5;
const asTx = client => async (sql, args) => { let i = 0; return (await client.query(sql.replace(/\?/g, () => `$${++i}`), args)).rows; };

function mount(app, { query, run, wrap, requireAuth, requireAdmin, checkWriteAccess, actor, orgTz, orgToday, publicAppUrl, soleGeneralFundId }) {
  const read = [requireAuth, requireAdmin], write = [requireAuth, requireAdmin, checkWriteAccess];
  // The signed-in organization's own, or a 404.
  const mine = fn => wrap(async (req, res) => {
    const [s] = await query("SELECT * FROM giving_sources WHERE id=? AND org_id=? AND provider LIKE 'custom-%' AND status <> 'disconnected'", [req.params.id, req.user.orgId]);
    if (!s) return res.status(404).json({ error: "source not found" });
    return fn(req, res, s);
  });
  const addressOf = token => `${String(publicAppUrl()).replace(/\/$/, "")}/in/${token}`;

  const { recent, saveMapping } = K;

  // Who the gift is for, said the way the read itself will find them (server/boot/helpers-2.js resolveSourceDonor).
  async function personOf(orgId, row) {
    const first = (row.donorName || row.donorEmail).split(/\s+/)[0], email = row.donorEmail.toLowerCase();
    if (email) {
      const hit = await require("../core/onlinePerson").liveByEmail(orgId, email);
      if (hit) return { id: hit.id, sentence: `${first} is already in Steward, matched by email. No new person is added.` };
    }
    if (row.donorName) {
      const same = await require("../core/onlinePerson").liveByName(orgId, row.donorName);
      if (same.length === 1 && !String(same[0].email || "").trim()) return { id: same[0].id, sentence: `${first} is already in Steward, matched by name. No new person is added.` };
      if (same.length) return { id: null, sentence: `Somebody else named ${row.donorName} is in Steward with a different email, so a new person is added. If they are the same, merge them in Donors.` };
    }
    return { id: null, sentence: `${first} isn't in Steward yet. A new person is added.` };
  }

  // The newest message read by a mapping: the gift it makes, what is missing, and each value of theirs that needs an answer.
  async function look(orgId, source, messages, raw) {
    const env = await DRAIN.envOf(orgId), live = env.funds.filter(f => !f.retired), bodies = messages.map(m => m.body).reverse();
    let mapping = F.complete(F.cleanMapping(raw, env.funds), bodies, live);
    if (messages.length && !DRAIN.isOn(source)) mapping = F.hear(mapping, messages[0].body);   // what an ordinary message of theirs says
    const heard = field => { const seen = new Map(); if (mapping[field]) for (const m of messages) for (const e of F.entriesOf(m.body, mapping.list) || []) { const v = F.pull(e, mapping[field]); if (F.has(v)) seen.set(String(v).trim().toLowerCase(), String(v).trim().slice(0, 120)); } return [...seen].slice(0, 60).map(([key, value]) => ({ key, value })); };
    const out = { mapping, statuses: heard("status").map(v => ({ ...v, answer: F.own(mapping.statuses, v.key) || null })), fundNames: heard("fund").map(v => ({ ...v, answer: F.own(mapping.funds, v.key) || null })), gift: null, missing: [], message: null };
    if (!messages.length) return out;
    const newest = messages[0], entries = DRAIN.readMessage(source.id, { ...newest, body: newest.body }, mapping, env), r = entries.find(e => e.state === "gift") || entries[0] || null;
    const choices = F.choicesOf(newest.body, mapping.list);
    out.message = { id: newest.id, on: OT.orgDayOf(newest.received_at, { timezone: env.timezone }), pasted: newest.pasted === true, gifts: entries.length, choices: choices.map(c => ({ path: c.path, label: M.pathText(c.path), value: c.value == null ? "" : String(c.value).slice(0, 200) })) };
    // Two gifts here under one payment ID would be taken for one.
    const said = entries.filter(e => e.state === "gift" && e.paymentId).map(e => e.paymentId);
    const twice = mapping.paymentId && new Set(said).size < said.length ? [{ field: "paymentId", reason: "same_id", sentence: "Two gifts in this message have the same payment ID, so Steward can't tell them apart. Choose a field that is different for each gift, or say there isn't one." }] : [];
    out.missing = [...F.missingOf(mapping, r), ...twice].map(m => ({ ...m, sentence: m.sentence || W_SAYS(m, source.display_name) }));
    if (!r) return { ...out, other: "This message has no gifts in it." };
    if (r.state === "gift" && r.saysBack && !out.missing.length) out.other = `This message says “${r.saysBack.field}: ${r.saysBack.value}”, so Steward will ask you whether the money was given back.`;
    else if (r.state === "gift" && !out.missing.length) {
      const { row } = r, person = await personOf(orgId, row), fund = env.funds.find(f => f.id === row.fundId), fallback = env.funds.find(f => f.id === source.default_fund_id);
      const ctx = DRAIN.ctx(), G = await import("../../shared/givingSources.js"), n = G.normalizeRow(row, { provider: source.provider });
      const [plan] = n.ok ? await ctx.planSourceRows(orgId, source, [n.row], { externalKey: G.externalKey, day: env.today, memo: ctx.newPlanMemo() }) : [];
      const c = r.campaign ? env.campaigns.get(r.campaign.toLowerCase()) : null;
      out.gift = { cents: row.amountCents, feeCents: row.feeCents, who: row.donorName || row.donorEmail, email: row.donorEmail || null, on: row.occurredAt, donorId: person.id, person: person.sentence,
        fund: fund ? fund.name : r.fundSaid ? "No fund" : fallback ? fallback.name : "No fund", repeats: r.repeats || null, campaign: c ? c.name : null, note: row.memo, refundCents: r.refundCents || null,
        same: plan && plan.action === "ask" ? plan.sentence : null, here: !!plan && ["on_file", "file_match", "asked"].includes(plan.action) };
    } else if (r.state === "test") out.other = `${source.display_name} says this is a test. Steward reads the fields from it and never saves it as a gift.`;
    else if (r.state === "never") out.other = "This message isn't a gift, so nothing would be saved from it.";
    else if (r.state === "not_yet") out.other = "This message is about money you don't have yet, so nothing is saved until one says it is paid.";
    else if (r.state === "refund") out.other = "This message is about money given back. Steward records it on the gift it belongs to.";
    return out;
  }
  const W_SAYS = (m, label) => { const d = m.detail || {}; return m.reason === "status_new" ? `Say what “${d.value}” means.` : m.reason === "word_new" ? `This message says “${d.field}: ${d.value}”, so it may not be money you have. Choose that field as the status and say what it means, or send a paid gift.` : m.reason === "fund_new" ? `Choose the fund for “${d.value}”.` : m.reason === "unit" ? `Say whether ${d.value} is dollars or cents.`
    : m.reason === "date_order" ? `Say whether ${d.value} is ${W.day(d.a)} or ${W.day(d.b)}.` : W.lineOf({ reason: m.reason, detail: d, rows: [{}] }, label, "").sentence; };

  async function detail(orgId, id) {
    const [source] = await query("SELECT * FROM giving_sources WHERE id=? AND org_id=?", [id, orgId]);
    await F.ready();
    const [messages, saved, funds, org] = await Promise.all([recent(orgId, id), DRAIN.mappingOf(orgId, id), DRAIN.fundsOf(orgId), orgTz(orgId)]);
    const facts = (await factsOf(query, orgId, [source], org.timezone)).get(id) || {};
    const mapping = saved ? saved.mapping : messages.length ? await F.suggest(messages.map(m => m.body).reverse(), { funds: funds.filter(f => !f.retired) }) : F.BLANK;
    return { id, name: source.display_name, provider: source.provider, on: !!facts.onAt, paused: facts.paused || null, stopped: !!facts.stoppedAt, signed: facts.signed, addressHint: facts.hint ? addressOf(facts.hint) : null, madeOn: facts.madeOn,
      received: facts.total || 0, toBringIn: facts.fresh || 0, saved: saved ? { byName: saved.created_by_name, on: OT.orgDayOf(saved.created_at, org) } : null, defaultFundId: source.default_fund_id || null,
      funds: funds.filter(f => !f.retired).map(f => ({ id: f.id, name: f.name })), waiting: await W.listOf(query, orgId, source, saved ? saved.mapping : F.BLANK), ...(await look(orgId, source, messages, mapping)) };
  }

  // A few now, while she watches; more in the background, first in line.
  async function bringIn(orgId, id, who, { all = false } = {}) {
    const waiting = await K.toRead(orgId, id, all);
    if (waiting <= INLINE) try { return await DRAIN.drain(orgId, id, { all, who }); } catch (e) { console.error(`[connection-in] org=${orgId} source=${id}: ${e.message}`); }
    await DRAIN.soon(orgId, id, { all, forward: true });
    return { running: true, count: waiting };
  }
  const setConfig = (orgId, id, sql, args = []) => run(`UPDATE giving_sources SET config = ${sql}, updated_at=NOW() WHERE id=? AND org_id=?`, [...args, id, orgId]);

  app.post("/giving-sources/custom", ...write, wrap(async (req, res) => {
    const orgId = req.user.orgId, who = actor(req), name = String(req.body?.name || "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!name) return res.status(400).json({ error: "name_needed", message: "Type the name of the company." });
    if (await refuseDemo(query, req, res, name)) return;   // FIX-254
    const fundId = await soleGeneralFundId(orgId);
    const out = await withTransaction(async client => {
      const tx = asTx(client);
      await tx("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", [`custom-sources:${orgId}`]);
      const all = await tx("SELECT id, status, display_name FROM giving_sources WHERE org_id=? AND provider LIKE 'custom-%'", [orgId]);
      const same = all.filter(s => s.display_name.toLowerCase() === name.toLowerCase()), open = same.find(s => s.status !== "disconnected");
      if (open) return { status: 409, body: { error: "already_there", id: open.id, message: `${open.display_name} is already set up. Open it below.` } };
      if (all.filter(s => s.status !== "disconnected").length >= MOST) return { status: 409, body: { error: "too_many", message: `You can have ${MOST} of these at once. Disconnect one you no longer use.` } };
      // One disconnected before is taken up again: it still owns its gifts, so a payment sent twice is known.
      let id = same.length ? same[same.length - 1].id : null;
      if (id) await tx("UPDATE giving_sources SET status='active', last_error=NULL, last_error_at=NULL, config=COALESCE(config,'{}'::jsonb) - 'onAt' - 'paused', updated_at=NOW() WHERE id=? AND org_id=?", [id, orgId]);
      else {
        id = newId("gs");
        await tx("INSERT INTO giving_sources (id,org_id,provider,display_name,status,default_fund_id,created_by,created_by_name,config) VALUES (?,?,?,?,'active',?,?,?,'{}'::jsonb)", [id, orgId, S.PREFIX + crypto.randomBytes(8).toString("hex"), name, fundId, who.id, who.name]);
      }
      return { status: 200, body: { id, address: addressOf(await S.makeAddress(tx, { orgId, sourceId: id, who, keepSecret: false })) } };
    });
    res.status(out.status).json(out.body);
  }));

  app.get("/giving-sources/custom/:id", ...read, mine(async (req, res, s) => res.json(await detail(req.user.orgId, s.id))));

  app.post("/giving-sources/custom/:id/preview", ...read, mine(async (req, res, s) => {
    await F.ready();
    res.json(await look(req.user.orgId, s, await recent(req.user.orgId, s.id), req.body?.mapping));
  }));

  // Saved, and used from the next message on. What it already brought in stays as it is.
  app.put("/giving-sources/custom/:id/fields", ...write, mine(async (req, res, s) => {
    const orgId = req.user.orgId, who = actor(req);
    await F.ready();
    const seen = await look(orgId, s, await recent(orgId, s.id), req.body?.mapping);
    if (DRAIN.isOn(s) && F.missingOf(seen.mapping, null).length) return res.status(400).json({ error: "missing", missing: F.missingOf(seen.mapping, null), message: F.missingOf(seen.mapping, null)[0].sentence });
    await withPinnedLock(`source-mapping:${s.id}`, () => saveMapping(orgId, s.id, seen.mapping, who));
    const came = DRAIN.isOn(s) ? await bringIn(orgId, s.id, who, { all: true }) : null;
    res.json({ ok: true, came, ...(await detail(orgId, s.id)) });
  }));

  app.post("/giving-sources/custom/:id/on", ...write, mine(async (req, res, s) => {
    const orgId = req.user.orgId, who = actor(req);
    if (DRAIN.isOn(s)) return res.status(409).json({ error: "already_on", message: `${s.display_name} is already on.` });
    if (await refuseDemo(query, req, res, s.display_name)) return;   // FIX-254: turning one on is what starts it
    await F.ready();
    const messages = await recent(orgId, s.id);
    if (!messages.length) return res.status(400).json({ error: "no_message", message: "Send one message first, so Steward can see what it says." });
    const saved = await DRAIN.mappingOf(orgId, s.id), seen = await look(orgId, s, messages, req.body?.mapping || (saved && saved.mapping));
    if (seen.missing.length) return res.status(400).json({ error: "missing", missing: seen.missing, message: seen.missing[0].sentence });
    await saveMapping(orgId, s.id, seen.mapping, who);
    await setConfig(orgId, s.id, "(COALESCE(config,'{}'::jsonb) - 'paused') || jsonb_build_object('onAt', NOW())");
    res.json({ ok: true, came: await bringIn(orgId, s.id, who), ...(await detail(orgId, s.id)) });
  }));

  app.post("/giving-sources/custom/:id/pause", ...write, mine(async (req, res, s) => {
    const who = actor(req);
    await setConfig(req.user.orgId, s.id, "COALESCE(config,'{}'::jsonb) || jsonb_build_object('paused', jsonb_build_object('by', ?::text, 'byName', ?::text, 'at', NOW()))", [who.id, who.name]);
    res.json({ ok: true, ...(await detail(req.user.orgId, s.id)) });
  }));
  app.post("/giving-sources/custom/:id/resume", ...write, mine(async (req, res, s) => {
    await setConfig(req.user.orgId, s.id, "COALESCE(config,'{}'::jsonb) - 'paused'");
    res.json({ ok: true, came: await bringIn(req.user.orgId, s.id, actor(req)), ...(await detail(req.user.orgId, s.id)) });
  }));

  app.post("/giving-sources/custom/:id/address", ...write, mine(async (req, res, s) => {
    const token = await withTransaction(client => S.makeAddress(asTx(client), { orgId: req.user.orgId, sourceId: s.id, who: actor(req) }));
    res.json({ ok: true, address: addressOf(token) });
  }));
  app.post("/giving-sources/custom/:id/secret", ...write, mine(async (req, res, s) => {
    const secret = String(req.body?.secret || "").trim();
    if (secret.length > 500) return res.status(400).json({ error: "too_long", message: "That is longer than a signing secret. Copy it again." });
    let sealed = null;
    if (secret) try { sealed = (await S.secretBox()).seal(secret, { aad: S.aad(req.user.orgId) }); }
    catch (e) { if (e.code !== "CREDENTIAL_KEY_MISSING" && e.name !== "CredentialKeyMissing") throw e; return res.status(503).json({ error: "credentials_unavailable", message: "Steward can't store a secret safely on this server yet, so nothing was saved." }); }
    await K.setSecret(req.user.orgId, s.id, sealed);
    res.json({ ok: true, signed: !!sealed });
  }));
  app.post("/giving-sources/custom/:id/start-again", ...write, mine(async (req, res, s) => {
    await K.startAgain(req.user.orgId, s.id);
    res.json({ ok: true, ...(await detail(req.user.orgId, s.id)) });
  }));

  app.post("/giving-sources/custom/:id/sample", ...write, mine(async (req, res, s) => {
    const orgId = req.user.orgId, who = actor(req), text = String(req.body?.text || "");
    if (!text.trim()) return res.status(400).json({ error: "empty", message: "Paste the whole message first." });
    if (Buffer.byteLength(text) > S.MAX_BYTES) return res.status(413).json({ error: "too_large", message: "That is larger than one message can be (256 KB)." });
    let id;
    try { id = await S.keep({ query }, { orgId, sourceId: s.id, text, pasted: true, who }); }
    catch (e) { if (!(e instanceof M.NotReadable)) throw e; return res.status(400).json({ error: "not_readable", message: "Steward can't read that. Paste the whole message, from the first { to the last }." }); }
    const came = id && DRAIN.isOn(s) ? await bringIn(orgId, s.id, who) : null;
    res.json({ ok: true, isNew: !!id, came, ...(await detail(orgId, s.id)) });
  }));

  app.get("/giving-sources/custom/:id/messages/:messageId", ...read, mine(async (req, res, s) => {
    const m = await K.message(req.user.orgId, s.id, req.params.messageId);
    if (!m) return res.status(404).json({ error: "Not found" });
    res.json({ id: m.id, on: OT.orgDayOf(m.received_at, await orgTz(req.user.orgId)), pasted: m.pasted === true, blanked: !!m.blanked_at,
      lines: m.body == null ? [] : M.leavesOf(m.body).slice(0, 500).map(l => ({ label: M.pathText(l.path), value: l.value == null ? "" : String(l.value).slice(0, 1000) })) });
  }));

  app.post("/giving-sources/custom/:id/settle", ...write, mine(async (req, res, s) => {
    const orgId = req.user.orgId, who = actor(req), how = String(req.body?.do || ""), value = req.body?.value == null ? null : String(req.body.value), problem = String(req.body?.problem || "");
    await F.ready();
    const done = await withPinnedLock(`source-mapping:${s.id}`, async () => {
      const g = W.groups(await W.waitsOf(query, orgId, [s.id])).find(x => x.problem === problem);
      if (!g) return { status: 409, body: { error: "already_settled", message: "That was already answered." } };
      const now = await DRAIN.mappingOf(orgId, s.id), next = W.mappingAfter(now ? now.mapping : F.BLANK, g, { how, value }, await DRAIN.fundsOf(orgId));
      if (next) { await saveMapping(orgId, s.id, next, who); return null; }
      if (!W.aboutTheGift(g, how, value)) return { status: 400, body: { error: "not_an_answer", message: "Choose one of the answers on the line." } };
      await K.answer(orgId, s.id, problem, how, who, value);
      return null;
    });
    if (done) return res.status(done.status).json(done.body);
    res.json({ ok: true, came: await bringIn(orgId, s.id, who, { all: true }), ...(await detail(orgId, s.id)) });
  }));
}

module.exports = { mount };
