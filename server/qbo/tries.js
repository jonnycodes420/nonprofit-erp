// server/qbo/tries.js · FIX-296 item 2. ONE TRY AT ONE ENTRY, WRITTEN DOWN BEFORE IT GOES AND FINISHED AS IT WAS.
//
// An entry is a sales receipt, a deposit, a refund receipt or a register sale. Its rows (gift_bookkeeping_syncs for gifts,
// bookkeeping_entries for the rest; a deposit has many) go through these steps, kept in `send_step`:
//   claimed   somebody is getting it ready. Nothing has left Steward, so it can be let go and started again.
//   posted    the request number, the exact entry and the time are saved on every row, and THEN it goes out.
//   (empty)   the answer is known: it is there, or QuickBooks refused it.
// A row that is `posted` and has no answer is an OPEN TRY. QuickBooks may have it. So nothing new is made from that gift: the
// try is finished first, with the same number and the same words, and what Steward says went is what was saved with it,
// whatever has been changed here since.
//
// QuickBooks answers a repeated number with its first answer, for how long Intuit doesn't say. A try more than an hour old is
// looked for there before it goes again. One entry found is this one. If it can't be told, nothing goes, and a person looks.
//
// No new status: an older build reads an open try as the failed row with `outcome_unknown` that it knows.
"use strict";
const crypto = require("crypto");
const { query, withTransaction, queryTx } = require("../../db");
const BG = require("../../shared/numbers/booksGifts");
const { storedCents: cents } = require("../money/cents");
const OUT = require("./outage");
const { PERSON_NAME } = require("../../shared/numbers/giftPerson"), { TAKEN_BACK_SQL } = require("../../shared/numbers/refundFacts");
const QS = () => require("./qboSync");
const VENDOR = "quickbooks", STALE = "10 minutes", LOOK_FIRST_MS = 3600 * 1000, PAGE = 1000, PAGES = 5;
const SET_ASIDE = "QuickBooks had a problem on its side finding or adding this person or item. Nothing was sent for this one, and Steward tries it again.";
const CANT_TELL = "Steward can't tell whether this reached QuickBooks. Look there first.";
const TABLE = { gift: "gift_bookkeeping_syncs", entry: "bookkeeping_entries" };

// Row `s` may be in QuickBooks and nobody knows. The second half is a row an older build left: it kept the number of a try
// with no answer, and nothing at all of one its server stopped in the middle of.
const OPEN_SQL = s => `(COALESCE(${s}.send_step, '') = 'posted' OR (${s}.send_step IS NULL AND
   (${s}.status = 'sending' OR (${s}.status = 'failed' AND COALESCE(${s}.error_code, '') = 'outcome_unknown' AND ${s}.request_id IS NOT NULL))))`;
const IDLE_SQL = s => `(${s}.status = 'failed' OR (${s}.status = 'sending' AND ${s}.updated_at < NOW() - INTERVAL '${STALE}'))`;
// Row `s` can be claimed for a new entry.
const FREE_SQL = s => `(${IDLE_SQL(s)} AND NOT ${OPEN_SQL(s)})`;

// ── GETTING READY ─────────────────────────────────────────────────────────
// Lets rows go that nothing was sent for: a new row goes, an older one is back as it was.
async function release(claims) {
  for (const c of claims) {
    const t = TABLE[c.table], p = c.prior;
    if (!p) await query(`DELETE FROM ${t} WHERE id=? AND status='sending' AND send_step='claimed' RETURNING id`, [c.id]);
    else await query(`UPDATE ${t} SET status='failed', error=?, error_code=?, request_id=?, send_step=NULL, sent_body=NULL, tried_at=NULL, updated_at=? WHERE id=? AND status='sending' AND send_step='claimed' RETURNING id`,
      p.status === "failed" ? [p.error, p.error_code, p.request_id, p.updated_at, c.id] : [null, null, p.request_id, p.updated_at, c.id]);
  }
}
async function mark(rows, set, args) {
  await withTransaction(async tx => {
    for (const t of ["gift", "entry"]) {
      const ids = rows.filter(r => r.table === t).map(r => r.id);
      if (ids.length) await queryTx(tx, `UPDATE ${TABLE[t]} SET ${set(t)}, updated_at=NOW() WHERE id = ANY(?) AND status='sending' RETURNING id`, [...args(t), ids]);
    }
  });
}
const done = (rows, qboId) => mark(rows, () => "status='synced', qbo_id=?, error=NULL, error_code=NULL, ask_customer=NULL, send_step=NULL, sent_body=NULL, trouble_since=NULL, synced_at=NOW()", () => [String(qboId)]);
const refused = (rows, sentence, code) => mark(rows, () => "status='failed', error=?, error_code=?, send_step=NULL, sent_body=NULL, tried_at=NULL, trouble_since=NULL", () => [String(sentence).slice(0, 400), code]);
const TROUBLE = ", trouble_since=COALESCE(trouble_since, NOW())";
const unknown = (rows, sentence, code = "outcome_unknown", trouble = false) => mark(rows, () => `status='failed', error=?, error_code=?, send_step='posted'${trouble ? TROUBLE : ""}`, () => [String(sentence).slice(0, 400), code]);
// QuickBooks failed on the customer or the item, so nothing about this entry left. True when that stops the run: it is then
// as it was, and only remembers to go last. Otherwise it is set aside with its sentence, and the run goes on.
async function before(ctx, claims, res, known) {
  const stop = await OUT.stops(ctx, res, { key: res.at || claims[0].id, known });
  if (!["trouble", "silent"].includes(OUT.stopOf(res)) || res.kind === "outage") { if (stop) await release(claims); return stop; }
  await mark(claims, () => `status='failed', error=?, error_code=?, send_step=NULL, sent_body=NULL, tried_at=NULL${TROUBLE}`, () => (stop ? [null, null] : [SET_ASIDE, "unreachable"]));
  if (!stop) ctx.trouble.claims.push(...claims);
  return stop;
}
// It was an outage after all: these have nothing wrong with them.
async function hush(claims) {
  for (const c of claims) await query(`UPDATE ${TABLE[c.table]} SET error=NULL, error_code=NULL WHERE id=? AND status='failed' AND send_step IS NULL RETURNING id`, [c.id]);
}

// ── SENDING ───────────────────────────────────────────────────────────────
// { state: "synced", id } | { state: "refused" | "unknown" | "notsent", res }
async function post(ctx, txn, bodyText, rid) {
  const r = await QS().qboCall(ctx, "POST", txn.toLowerCase(), { bodyText, params: { requestid: rid } });
  if (r.ok) {
    const id = (r.body[txn] || {}).Id;
    return id ? { state: "synced", id: String(id) } : { state: "unknown", res: { kind: "server", status: 502, unknown: true } };
  }
  return { state: r.unknown ? "unknown" : r.notSent || OUT.stopOf(r) ? "notsent" : "refused", res: r };
}

// A new entry. `claims`: [{ table, id, prior, customerId }], the row that holds the body first. The number and the entry are
// on every row before anything leaves.
async function sendNew(ctx, { txn, rid, body, claims, words = {}, known = false }) {
  const bodyText = JSON.stringify(body);
  const erased = Symbol("erased"), went = await withTransaction(async tx => {
    const held = [];
    for (const t of ["gift", "entry"]) held.push(...await queryTx(tx, `SELECT s.gift_id, s.updated_at, ${t === "entry" ? "(SELECT p.person_id FROM pos_sales p WHERE p.org_id = s.org_id AND p.id = s.source_key)" : "NULL"} AS person FROM ${TABLE[t]} s WHERE s.id = ANY(?)`, [claims.filter(c => c.table === t).map(c => c.id)]));
    for (const [i, c] of claims.entries()) {
      const got = await queryTx(tx, `UPDATE ${TABLE[c.table]} SET send_step='posted', request_id=?, sent_body=?, sent_on=?, txn_type=?, customer_id=?, tried_at=NOW(), updated_at=NOW()${c.table === "gift" ? ", reached_vendor=true" : ""}
        WHERE id=? AND status='sending' AND send_step='claimed' RETURNING id`, [rid, i ? null : bodyText, body.TxnDate || null, txn, c.customerId || null, c.id]);
      if (!got.length) throw new Error("a row of this entry was taken by somebody else before it went, so nothing was sent");
    }
    // FIX-241: somebody in it was erased while it was being made, so the words in hand still name them. Asked once the rows are held: an
    // erasure holds them too, so it is either done and seen here, or comes after and finds the entry. The next run makes it again.
    if (await require("../erasure/erased").sinceThen((s, a) => queryTx(tx, s, a), ctx.orgId, held)) throw erased;
  }).catch(e => { if (e === erased) return erased; throw e; });
  if (went === erased) { await release(claims); return { state: "notsent", res: null }; }
  const out = await post(ctx, txn, bodyText, rid);
  if (["synced", "refused"].includes(out.state)) ctx.trouble = null;
  if (out.state === "synced") await done(claims, out.id);
  else if (out.state === "refused") await refused(claims, out.sentence = QS().plainError(out.res, words), QS().codeOf(out.res));
  else {
    out.trouble = !(await OUT.stops(ctx, out.res, { key: claims[0].id, known }));
    if (out.state === "unknown") await unknown(claims, out.sentence = QS().plainError(out.res, words), undefined, OUT.stopOf(out.res) === "trouble");
    else {   // QuickBooks turned it away at the door, so the number was never used
      await mark(claims, () => "send_step='claimed'", () => []);
      await release(claims);
    }
  }
  return out;
}

// ── OPEN TRIES ────────────────────────────────────────────────────────────
// Every open try in the company connected now, oldest first: { rid, txn, rows, body, triedAt, legacy, gone, code, sig }.
async function openTries({ orgId, realmId }) {
  const cols = "s.status, s.request_id, s.txn_type, s.sent_body, s.sent_on, s.tried_at, s.updated_at, s.created_at, s.amount_cents, s.sent_lines, s.error, s.error_code, s.customer_id, s.send_step, s.trouble_since";
  const where = `s.org_id=? AND s.vendor='${VENDOR}' AND s.realm_id=? AND ${IDLE_SQL("s")} AND ${OPEN_SQL("s")}`;
  const rows = [...(await query(`SELECT s.id, s.gift_id AS key, ${cols}, COALESCE(${PERSON_NAME("d")}, 'A donor') AS name, LEFT(g.date, 10) AS day, (g.id IS NULL OR d.deleted_at IS NOT NULL) AS gone
      FROM gift_bookkeeping_syncs s ${BG.toGift("g", "s.gift_id", "s.org_id")} ${BG.toPerson("d", "g", "s.org_id")} WHERE ${where} ORDER BY s.id`, [orgId, realmId])).map(r => ({ ...r, table: "gift", what: "gift", ref: r.key })),
    ...(await query(`SELECT s.id, s.kind, s.source_key AS key, ${cols}, COALESCE((SELECT customer_name FROM bookkeeping_customers b WHERE b.org_id = s.org_id AND b.vendor = s.vendor AND b.realm_id = s.realm_id AND b.customer_id = s.customer_id LIMIT 1), 'A donor') AS name, NULL AS day,
        (CASE WHEN s.kind = 'refund' THEN ${TAKEN_BACK_SQL("s")} ELSE NOT EXISTS (SELECT 1 FROM pos_sales p WHERE p.org_id = s.org_id AND p.id = s.source_key) END) AS gone
      FROM bookkeeping_entries s WHERE ${where} ORDER BY s.id`, [orgId, realmId])).map(r => ({ ...r, table: "entry", what: r.kind, ref: `${r.kind}:${r.key}` }))];
  const groups = new Map();
  for (const r of rows) { const k = r.request_id || r.id; (groups.get(k) || groups.set(k, []).get(k)).push({ ...r, lines: (typeof r.sent_lines === "string" ? JSON.parse(r.sent_lines) : r.sent_lines) || [] }); }
  return [...groups.values()].map(g => {
    const body = (g.find(r => r.sent_body) || {}).sent_body || null, first = g[0], txn = first.txn_type || "SalesReceipt";
    return { rid: first.request_id, txn, rows: g, bodyText: body, body: body ? JSON.parse(body) : null, triedAt: first.tried_at || first.created_at, lastAt: g.map(r => r.updated_at).sort((a, b) => new Date(b) - new Date(a))[0],
      gone: txn !== "Deposit" && first.gone, known: g.some(r => r.trouble_since), code: first.error_code, sig: crypto.createHash("sha256").update(JSON.stringify(["open try", first.request_id || first.id])).digest("hex").slice(0, 24) };
  }).sort((a, b) => new Date(a.triedAt) - new Date(b.triedAt));
}
// FIX-241: somebody in it was erased since, so its words aren't the ones that went. It is looked for before it goes again, and not by its words.
const unnamed = t => !!t.bodyText && t.bodyText.includes(require("../erasure/eraseWords").WORDS);
const bodyCents = body => BG.total(body.Line, l => cents(l.Amount));

// ── LOOKING FOR IT IN QUICKBOOKS ──────────────────────────────────────────
// { found: id } | { none: true } | { cantTell: true } | { no: what QuickBooks answered instead }
async function lookFor(ctx, t) {
  const S = QS(), first = t.rows[0], doc = S.docNumber(first.key);
  const ask = async (where, max = PAGES) => {
    const out = [];
    for (let p = 0; p < max; p++) {
      const r = await S.qboQuery(ctx, `select * from ${t.txn} where ${where} startposition ${p * PAGE + 1} maxresults ${PAGE}`);
      if (!r.ok) return { no: r };
      out.push(...(r.rows[t.txn] || []));
      if ((r.rows[t.txn] || []).length < PAGE) return { list: await notOthers(ctx, t, out) };
    }
    return { no: { ok: false, kind: "fault" } };   // more entries that day than Steward will read
  };
  const cant = no => (OUT.stopOf(no) ? { no } : { cantTell: true });
  if (t.txn === "Deposit") {
    if (!t.body) return { cantTell: true };
    const day = await ask(`TxnDate = '${t.body.TxnDate}'`);
    if (day.no) return cant(day.no);
    const same = day.list.filter(x => String(x.PrivateNote || "").trim() === String(t.body.PrivateNote).trim());
    return same.length === 1 ? { found: same[0].Id } : same.length ? { cantTell: true } : { none: true };
  }
  const by = await ask(`DocNumber = '${S.qstr(doc)}'${t.body ? ` and TxnDate = '${t.body.TxnDate}'` : ""}`, 1);
  if (by.no) return cant(by.no);
  if (by.list.length > 1) return { cantTell: true };
  if (by.list.length === 1) {
    // An older build's row kept the amount and not the entry: another amount there isn't one Steward can vouch for.
    if ((!t.body && cents(by.list[0].TotalAmt) !== BG.whole(first.amount_cents)) || await sharesNumber(ctx, first, doc)) return { cantTell: true };
    return { found: by.list[0].Id };
  }
  if (!t.body) return { none: true };
  // A company that numbers its own receipts may have put its own number on this one. One just like it that day, that Steward
  // can't put down to another gift, might be it.
  const day = await ask(`TxnDate = '${t.body.TxnDate}'`);
  if (day.no) return cant(day.no);
  const like = day.list.some(x => cents(x.TotalAmt) === bodyCents(t.body) && String((x.CustomerRef || {}).value) === t.body.CustomerRef.value && (unnamed(t) || String(x.PrivateNote || "") === t.body.PrivateNote));
  return like ? { cantTell: true } : { none: true };
}
// Entries Steward already has down as something else are not this one.
async function notOthers(ctx, t, list) {
  if (!list.length) return list;
  const args = [ctx.orgId, ctx.realmId, t.txn, list.map(x => String(x.Id))];
  const taken = new Set((await query(`SELECT qbo_id FROM gift_bookkeeping_syncs WHERE org_id=? AND vendor='${VENDOR}' AND realm_id=? AND txn_type=? AND status='synced' AND qbo_id = ANY(?)
    UNION SELECT qbo_id FROM bookkeeping_entries WHERE org_id=? AND vendor='${VENDOR}' AND realm_id=? AND txn_type=? AND status='synced' AND qbo_id = ANY(?)`, [...args, ...args])).map(r => r.qbo_id));
  return list.filter(x => !taken.has(String(x.Id)));
}
// QuickBooks keeps 21 characters of an id. Another gift, sale or refund with the same 21 makes the number no proof.
async function sharesNumber(ctx, row, doc) {
  const own = row.key.replace(/^\w+:/, ""), it = like(doc);
  const [r] = await query(`SELECT (EXISTS (${BG.LIKE_ID})
      OR EXISTS (SELECT 1 FROM pos_sales WHERE org_id=? AND id LIKE ? AND id <> ?)
      OR EXISTS (SELECT 1 FROM gift_bookkeeping_syncs WHERE org_id=? AND gift_id LIKE ? AND gift_id <> ?)
      OR EXISTS (SELECT 1 FROM bookkeeping_entries WHERE org_id=? AND regexp_replace(source_key, '^\\w+:', '') LIKE ? AND regexp_replace(source_key, '^\\w+:', '') <> ?)) AS shared`,
    [1, 2, 3, 4].flatMap(() => [ctx.orgId, it, own]));
  return r.shared === true;
}
const like = s => `${s.replace(/[\\%_]/g, "\\$&")}%`;

// ── FINISHING ONE ─────────────────────────────────────────────────────────
// Exactly as it was. Returns what became of each gift, in syncGifts' shape; [] when it turned out nothing was ever there for a
// gift that is gone from Steward too. `cleared` on the try means QuickBooks has never heard of it and it can go as new.
async function finish(ctx, t) {
  const S = QS(), all = (status, sentence, more = () => ({})) => t.rows.map((r, i) => ({ giftId: r.ref, status, sentence, cents: 0, ...more(r, i) }));
  const got = await withTransaction(async tx => {
    let n = 0;
    for (const k of ["gift", "entry"]) {
      const ids = t.rows.filter(r => r.table === k).map(r => r.id);
      if (ids.length) n += (await queryTx(tx, `UPDATE ${TABLE[k]} s SET status='sending', send_step='posted', updated_at=NOW() WHERE s.id = ANY(?) AND ${IDLE_SQL("s")} AND ${OPEN_SQL("s")} RETURNING s.id`, [ids])).length;
    }
    if (n !== t.rows.length) throw Object.assign(new Error("taken"), { taken: true });
    return n;
  }).catch(e => { if (e.taken) return 0; throw e; });
  if (!got) return all("already", "Being sent right now. Steward did not send it twice.");
  const keep = (sentence, code = "outcome_unknown") => unknown(t.rows, sentence, code);
  // No answer again, or trouble about this one: still open, and it goes last from now on, so it never holds the others up.
  const stillOpen = async res => {
    const why = OUT.stopOf(res), stop = await OUT.stops(ctx, res, { key: t.rid || t.rows[0].id, known: t.known });
    const sentence = why === "trouble" && t.code !== "cant_tell" ? S.plainError(res) : t.rows[0].error || S.plainError({ kind: "network" });
    await unknown(t.rows, sentence, t.code || "outcome_unknown", why === "trouble" || res.kind === "network");
    return all("failed", sentence, () => ({ trouble: !stop }));
  };
  const went = async id => {
    await done(t.rows, id);
    const total = t.body ? bodyCents(t.body) : null, link = S.txnLink(t.txn, id);
    return all("synced", t.txn === "Deposit" ? "In QuickBooks, in the deposit it was first sent in." : "In QuickBooks, exactly as it was first sent.",
      (r, i) => ({ qboId: String(id), link, cents: t.txn === "Deposit" ? (i ? 0 : total) : (r.what === "refund" ? -1 : 1) * BG.whole(r.amount_cents) }));
  };
  if (!t.body || t.gone || unnamed(t) || Date.now() - new Date(t.triedAt).getTime() > LOOK_FIRST_MS) {
    const seen = await lookFor(ctx, t);
    if (seen.no) return stillOpen(seen.no);
    ctx.trouble = null;
    if (seen.found) return went(seen.found);
    if (seen.cantTell) { await keep(CANT_TELL, "cant_tell"); return all("failed", CANT_TELL); }
    if (t.gone || !t.body) {
      // It never arrived. A gift that is gone sends nothing; an older build's row keeps no entry to send again, so it goes as new.
      await mark(t.rows, () => "status='failed', error=NULL, error_code=NULL, send_step=NULL, sent_body=NULL, tried_at=NULL, trouble_since=NULL", () => []);
      t.cleared = true;
      return [];
    }
  }
  const out = await post(ctx, t.txn, t.bodyText, t.rid);
  if (["synced", "refused"].includes(out.state)) ctx.trouble = null;
  if (out.state === "synced") return went(out.id);
  if (out.state === "refused") {
    const sentence = S.plainError(out.res, { date: t.body.TxnDate, accountName: (t.rows[0].lines[0] || {}).accountName });
    await refused(t.rows, sentence, S.codeOf(out.res));
    return all("failed", sentence);
  }
  return stillOpen(out.res);
}

// ── ON THE LIST A PERSON SEES ─────────────────────────────────────────────
// The rows of the dialog before Sync for these tries: what was saved with each, not what the gift says today.
function planRows(list) {
  const rows = [], sigs = new Map();
  for (const t of list) {
    const deposit = t.txn === "Deposit" ? String((t.body || {}).PrivateNote || "").replace(/^Steward payout /, "") || "a payout" : null, start = rows.length;
    for (const r of t.rows) {
      const lines = r.lines.length ? r.lines : [{ cents: r.amount_cents, accountId: "QuickBooks" }];
      for (const l of lines) if (BG.whole(l.cents) > 0) rows.push({ giftId: r.table === "gift" ? r.key : null, name: r.name, date: String((t.body || {}).TxnDate || r.sent_on || r.day || ""), kind: r.what === "gift" && l.revenue ? "sale" : r.what,
        cents: (r.what === "refund" ? -1 : 1) * BG.whole(l.cents), account: l.accountName || l.accountId, class: l.className || null, deposit });
      if (r.table === "gift" || !deposit) sigs.set(r.ref, t.sig);
    }
    const off = t.body && deposit ? bodyCents(t.body) - BG.total(rows.slice(start)) : 0;
    if (off) rows.push({ giftId: null, name: "Processing fees", date: t.body.TxnDate, kind: "fee", cents: off, account: "Processing fees", class: null, deposit });
  }
  return { rows, sigs };
}

// Open tries whose gift, refund or sale isn't waiting any more (refunded in full, dated before the start day, deleted): they
// have no row in Pending, so they get one of their own. `listed`: the ids that have one.
async function unlisted(orgId, realmId, listed) {
  return (await openTries({ orgId, realmId })).flatMap(t => t.rows).filter(r => !listed.has(r.ref)).map(r => {
    const cents = (r.what === "refund" ? -1 : 1) * BG.whole(r.amount_cents);
    return { id: r.ref, name: r.name, cents, amount: cents / 100, date: r.sent_on || r.day || null, problem: r.error || QS().plainError({ kind: "network" }), tried: true, source: require("./entryFigure").of(r.table === "gift" ? "open-gift" : "open-entry", r.id) };
  });
}

// ── SKIPPED, AND PUT BACK ─────────────────────────────────────────────────
// Skipping an open try skips all of it: half a deposit can't be. What was sent stays on the rows, so putting it back puts back
// the question and never a new entry. Both return the refs they changed.
async function skip(orgId, realmId, refs) {
  const mine = (await openTries({ orgId, realmId })).filter(t => t.rows.some(r => refs.includes(r.ref))), out = [];
  for (const t of mine) for (const r of t.rows)
    if ((await query(`UPDATE ${TABLE[r.table]} s SET status='skipped', send_step='posted', updated_at=NOW() WHERE s.id=? AND ${IDLE_SQL("s")} RETURNING s.id`, [r.id])).length) out.push(r.ref);
  return out;
}
async function putBack(orgId, realmId, refs) {
  const out = [];
  for (const [t, ref] of [["gift", "s.gift_id"], ["entry", "s.kind || ':' || s.source_key"]]) {
    const own = `s.org_id=? AND s.vendor='${VENDOR}' AND s.realm_id=? AND s.status='skipped' AND s.send_step='posted'`;
    out.push(...(await query(`UPDATE ${TABLE[t]} s SET status='failed', error=COALESCE(s.error, ?), error_code=COALESCE(s.error_code, 'outcome_unknown'), updated_at=NOW() WHERE ${own}
        AND (${ref} = ANY(?) OR s.request_id IN (SELECT request_id FROM gift_bookkeeping_syncs WHERE org_id=? AND realm_id=? AND status IN ('skipped','failed') AND send_step='posted' AND gift_id = ANY(?)
          UNION SELECT request_id FROM bookkeeping_entries WHERE org_id=? AND realm_id=? AND status IN ('skipped','failed') AND send_step='posted' AND kind || ':' || source_key = ANY(?))) RETURNING ${ref} AS ref`,
      [CANT_TELL, orgId, realmId, refs, orgId, realmId, refs, orgId, realmId, refs])).map(r => r.ref));
  }
  return out;
}

// Somebody looked in QuickBooks for one Steward couldn't tell about, and it isn't there: it can go as new. All of its rows, and
// only one that is asking that question. True when it was.
async function notThere(orgId, realmId, ref) {
  const t = (await openTries({ orgId, realmId })).find(x => x.code === "cant_tell" && x.rows.some(r => r.ref === ref));
  if (!t) return false;
  await withTransaction(async tx => { for (const k of ["gift", "entry"]) await queryTx(tx, `UPDATE ${TABLE[k]} s SET error=NULL, error_code=NULL, request_id=NULL, send_step=NULL, sent_body=NULL, tried_at=NULL, trouble_since=NULL, updated_at=NOW()
      WHERE s.id = ANY(?) AND s.status='failed' AND s.error_code='cant_tell' RETURNING s.id`, [t.rows.filter(r => r.table === k).map(r => r.id)]); });
  return true;
}

module.exports = { notThere, OPEN_SQL, FREE_SQL, IDLE_SQL, CANT_TELL, SET_ASIDE, release, before, hush, unlisted, refused, sendNew, openTries, finish, planRows, skip, putBack };
