// server/qbo/customers.js · FIX-296 item 4. WHOSE GIFT IT IS IN QUICKBOOKS.
//
// Two people can have one name, and a couple can have one email. So a name by itself, or an email by itself, never decides:
//   1. the customer already remembered for this person;
//   2. one customer with this email AND this name;
//   3. one customer with this name, when there is no email there or none here to say otherwise, and no other person in
//      Steward is that customer;
//   4. anything else that looks like them is asked about, on the list. The gift waits, and nothing answers it but a person;
//   5. nobody by that name or that email: they are added.
// Two callers keep the older rule (the email, then the name, then add them): a gift whose person was erased, which has no name
// to be mistaken about, and register sales with no buyer, which all go under one customer.
//
// Adding somebody carries a request number, so a lost answer doesn't add them twice.
"use strict";
const { query, run } = require("../../db");
const { newId } = require("../shared/newId");
const BG = require("../../shared/numbers/booksGifts"), { peopleById } = require("../core/peopleById");
const OUT = require("./outage");
const QS = () => require("./qboSync");
const VENDOR = "quickbooks", MOST_NAMES = 9;

const norm = s => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
const emailOf = c => ((c || {}).PrimaryEmailAddr || {}).Address || null;
const an = s => (/^[aeiou]/i.test(s) ? "an" : "a");
const codeOf = r => String(((((r || {}).fault || {}).Error || [])[0] || {}).code || "");
const personName = g => QS().safeName(g.donor_name || "Anonymous donor", 400) || "Anonymous donor";
const withEmail = (name, email) => QS().safeName(`${name} (${email})`, 400);
const plain = g => !g.donor_name || g.donor_id === "register";

async function remember(ctx, donorId, found, how) {
  await run(
    `INSERT INTO bookkeeping_customers (id,org_id,vendor,realm_id,donor_id,customer_id,customer_name,matched_by,created_by,created_by_name)
     VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (org_id, vendor, realm_id, donor_id) DO NOTHING`,
    [newId("bkcu"), ctx.orgId, VENDOR, ctx.realmId, donorId, String(found.Id), found.DisplayName || null, how, ctx.who.id, ctx.who.name]);
}
const knownFor = async (ctx, donorId) => (await query("SELECT customer_id FROM bookkeeping_customers WHERE org_id=? AND vendor=? AND realm_id=? AND donor_id=?", [ctx.orgId, VENDOR, ctx.realmId, donorId]))[0] || null;
const usedByAnother = async (ctx, donorId, customerId) => (await query(`SELECT 1 AS yes FROM bookkeeping_customers b ${BG.toPerson("d", "b", "b.org_id")}
   WHERE d.id IS NOT NULL AND b.org_id=? AND b.vendor=? AND b.realm_id=? AND b.customer_id=? AND b.donor_id <> ? LIMIT 1`, [ctx.orgId, VENDOR, ctx.realmId, String(customerId), donorId])).length > 0;
const find = (ctx, field, value) => QS().qboQuery(ctx, `select Id, DisplayName, PrimaryEmailAddr from Customer where ${field} = '${QS().qstr(value)}'`);

// Adds them under the first of these names nobody there has. `key` makes the request number this one try's own.
async function add(ctx, g, key) {
  const name = personName(g), email = g.donor_email || null;
  const names = [name, ...(email ? [withEmail(name, email)] : []), ...Array.from({ length: MOST_NAMES - 1 }, (_, i) => QS().safeName(`${name} ${i + 2}`, 400))];
  let r = null;
  for (const DisplayName of names) {
    const body = { DisplayName, ...(email ? { PrimaryEmailAddr: { Address: String(email).slice(0, 100) } } : {}) };
    r = await QS().qboCall(ctx, "POST", "customer", { body, params: { requestid: QS().requestId(ctx.orgId, ctx.realmId, "cu", key, body) } });
    if (r.ok || codeOf(r) !== "6240") break;   // 6240: a customer, vendor or employee has that name
  }
  if (!r.ok) return r;
  const made = r.body.Customer;
  if (!made || !made.Id) return { ok: false, kind: "server", unknown: true };
  await remember(ctx, g.donor_id, { Id: made.Id, DisplayName: made.DisplayName || name }, "created");
  return { ok: true, id: String(made.Id) };
}

// { ok: true, id } | { ok: false, ask, sentence } | what QuickBooks answered. `key`: this try at this entry.
async function customerFor(ctx, g, key) {
  const known = await knownFor(ctx, g.donor_id);
  return known ? { ok: true, id: known.customer_id } : OUT.onceARun(ctx, `customer:${g.donor_id}`, () => lookOrAdd(ctx, g, key));
}
async function lookOrAdd(ctx, g, key) {
  const name = personName(g), take = async (c, how) => { await remember(ctx, g.donor_id, c, how); return { ok: true, id: String(c.Id) }; };
  let byEmail = [];
  if (g.donor_email) {
    const r = await find(ctx, "PrimaryEmailAddr", g.donor_email);
    if (!r.ok && OUT.stopOf(r)) return r;   // a company file that won't look by email is asked by name alone
    byEmail = r.ok ? r.rows.Customer || [] : [];
  }
  if (plain(g) && byEmail.length) return take(byEmail[0], "email");
  const mine = new Set([norm(name), ...(g.donor_email ? [norm(withEmail(name, g.donor_email))] : [])]);
  const both = byEmail.filter(c => mine.has(norm(c.DisplayName)));
  if (both.length === 1) return take(both[0], "email");
  const r = await find(ctx, "DisplayName", name);
  if (!r.ok) return r;
  const byName = r.rows.Customer || [];
  if (plain(g)) return byName.length ? take(byName[0], "name") : add(ctx, g, key);
  const ask = (c, sentence) => ({ ok: false, sentence: `${sentence} Is this the same person?`, ask: { donorId: g.donor_id, customerId: String(c.Id), customerName: c.DisplayName || name, name } });
  if (both.length) return ask(both[0], `QuickBooks has more than one ${name} with this email. The first is ${both[0].DisplayName}.`);
  if (byName.length) {
    const c = byName[0], theirs = emailOf(c), taken = await usedByAnother(ctx, g.donor_id, c.Id);
    if (byName.length === 1 && !taken && (!theirs || !g.donor_email || norm(theirs) === norm(g.donor_email))) return take(c, "name");
    return ask(c, theirs && g.donor_email && norm(theirs) !== norm(g.donor_email) ? `QuickBooks has ${an(name)} ${name} with another email.`
      : `QuickBooks has ${an(name)} ${name}, and another person in Steward already uses that customer.`);
  }
  if (byEmail.length) return ask(byEmail[0], `QuickBooks has this email under ${byEmail[0].DisplayName || "another name"}.`);
  return add(ctx, g, key);
}

// ── A PERSON'S ANSWER ─────────────────────────────────────────────────────
// `same`: that customer is this person. Otherwise they are added as somebody new. Only a question that is on the list now can
// be answered, and only about the customer it named. Every gift of theirs that was waiting on it is waiting to be sent again.
async function answer(ctx, { ref, customerId, same }) {
  const entry = /^(refund|sale):/.test(ref), [t, key] = entry ? ["bookkeeping_entries", "s.kind || ':' || s.source_key"] : ["gift_bookkeeping_syncs", "s.gift_id"];
  const [row] = await query(`SELECT s.ask_customer FROM ${t} s WHERE s.org_id=? AND s.vendor=? AND s.realm_id=? AND ${key}=? AND s.ask_customer IS NOT NULL AND ((s.status='failed' AND s.error_code='ask_customer') OR s.status='synced')`, [ctx.orgId, VENDOR, ctx.realmId, ref]);
  const q = row && (typeof row.ask_customer === "string" ? JSON.parse(row.ask_customer) : row.ask_customer);
  if (!q || q.customerId !== String(customerId)) return { ok: false, status: 409, sentence: "That question was already answered, or it changed. Look at the list again." };
  const [d] = await peopleById(query, ctx.orgId, "d.id, d.name, d.email, d.deleted_at, d.erased_at", [q.donorId]);
  if (!d || d.deleted_at || d.erased_at) return { ok: false, status: 409, sentence: "That person isn't in Steward any more, so there is nobody to match." };
  let name = q.customerName;
  if (!(await knownFor(ctx, d.id))) {
    if (same) await remember(ctx, d.id, { Id: q.customerId, DisplayName: q.customerName }, "person");
    else {
      const r = await add(ctx, { donor_id: d.id, donor_name: q.name || d.name, donor_email: d.email }, `answer:${d.id}:${new Date().toISOString().slice(0, 10)}`);
      if (!r.ok) return { ok: false, status: OUT.stopOf(r) ? 503 : 409, sentence: OUT.stopOf(r) ? "QuickBooks isn't answering, so nobody was added. Try again in a minute." : QS().plainError(r) };
      name = ((await query("SELECT customer_name FROM bookkeeping_customers WHERE org_id=? AND vendor=? AND realm_id=? AND donor_id=?", [ctx.orgId, VENDOR, ctx.realmId, d.id]))[0] || {}).customer_name || d.name;
    }
  }
  for (const x of ["gift_bookkeeping_syncs", "bookkeeping_entries"])
    await run(`UPDATE ${x} SET error=NULL, error_code=NULL, ask_customer=NULL, updated_at=NOW() WHERE org_id=? AND vendor=? AND realm_id=? AND status='failed' AND error_code='ask_customer' AND ask_customer->>'donorId'=?`, [ctx.orgId, VENDOR, ctx.realmId, d.id]);
  await run("UPDATE gift_bookkeeping_syncs SET ask_customer=NULL WHERE org_id=? AND vendor=? AND realm_id=? AND status='synced' AND ask_customer->>'donorId'=?", [ctx.orgId, VENDOR, ctx.realmId, d.id]);   // FIX-296 part 2: asked about a gift that is there already
  return { ok: true, sentence: same ? `${d.name}'s gifts go under ${name} in QuickBooks. Nothing was sent: press Sync when you're ready.` : `${name} was added to QuickBooks. Nothing else was sent: press Sync when you're ready.` };
}

module.exports = { customerFor, answer, usedByAnother };
