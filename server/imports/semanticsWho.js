// server/imports/semanticsWho.js · FIX-237. WHOSE A WORKBOOK'S PLEDGE IS, SETTLED WHILE THE FILE IS BEING SAVED.
//
// A pledge, an in-kind gift, a link or a fold names its person the way the file did: an outside ID, an email, a name. Whoever
// writes it later must not look those up again: by then the person can have been merged, had their email corrected, or gone to
// the Trash, and somebody new can have the old email. So settle() finds each one's person in the file's own transaction and keeps
// their id beside the rows (import_finish.left_over.settled), and now() says where that id is today.
"use strict";
const { placeNow } = require("../core/whoNow");
const list = v => (Array.isArray(v) ? v : []);
const emailOf = v => { const e = String(v || "").trim().toLowerCase(); return e.includes("@") ? e : ""; };
const nameOf = v => String(v || "").trim();

// How a row's person is found. q: the caller's own transaction. preload() reads everybody a big file names in two statements.
async function finders(q, orgId) {
  // BUILD-82: a row from a workbook names its person by the SOURCE system's id; that outranks email and name (same order as the
  // join). Normalisation is shared/importShape.js donorIdKey (4212 ≡ 004212 ≡ 4212.0), resolved in JS over one org-wide key load.
  const { donorIdKey: extKey } = await import("../../shared/importShape.js");
  let extIdMap = null, emails = null, names = null;
  const extIdLookup = async externalId => {
    const xk = extKey(externalId);
    if (!xk) return null;
    if (!extIdMap) {
      extIdMap = new Map();
      const rows = await q(
        "SELECT id, name, external_donor_id, external_donor_ids FROM donors WHERE org_id=? AND deleted_at IS NULL AND (external_donor_id IS NOT NULL OR external_donor_ids IS NOT NULL) ORDER BY created_at, id",
        [orgId]);
      for (const r of rows) {
        const ids = [r.external_donor_id, ...(Array.isArray(r.external_donor_ids) ? r.external_donor_ids : [])];
        for (const one of ids) { const k = extKey(one); if (k && !extIdMap.has(k)) extIdMap.set(k, { id: r.id, name: r.name }); }
      }
    }
    return extIdMap.get(xk) || null;
  };
  const read = async (column, wanted) => {
    const out = new Map(wanted.map(w => [w, []]));
    if (wanted.length) for (const r of await q(`SELECT x.w, d.id, d.name FROM unnest(?::text[]) x(w) JOIN donors d ON LOWER(d.${column}) = LOWER(x.w)
        WHERE d.org_id=? AND d.deleted_at IS NULL ORDER BY d.created_at, d.id`, [wanted, orgId])) out.get(r.w).push({ id: r.id, name: r.name });
    return out;
  };
  const byEmail = async e => (emails && emails.get(e)) || (await read("email", [e])).get(e);
  const byName = async n => (names && names.get(n)) || (await read("name", [n])).get(n);
  const fuzzy = async nm => {
    const parts = nm.split(/\s+/).filter(Boolean);
    if (parts.length < 2) return null;
    const rows = await q("SELECT id, name FROM donors WHERE org_id=? AND deleted_at IS NULL AND name ILIKE ? AND name ILIKE ? ORDER BY created_at, id LIMIT 2",
      [orgId, `%${parts[0]}%`, `%${parts[parts.length - 1]}%`]);
    return rows.length === 1 ? rows[0] : null;
  };
  const findDonor = async (email, name, externalId) => {
    const byExt = await extIdLookup(externalId);
    if (byExt) return byExt;
    const em = emailOf(email), nm = nameOf(name);
    if (em) { const r = await byEmail(em); if (r.length === 1) return r[0]; }
    if (!nm) return null;
    const exact = await byName(nm);
    if (exact.length) return exact.length === 1 ? exact[0] : null; // ambiguous — never mis-link
    return fuzzy(nm);
  };
  // A LINK names a PERSON — resolution is name-first (the spouse on a soft
  // credit shares the couple's email, so email-first would dissolve her into
  // the base record) and DETERMINISTIC (exact name matches take the earliest
  // record; a fuzzy both-token match only when unique) so a re-post never
  // mints a second copy of the same person.
  const findPersonByName = async name => {
    const nm = nameOf(name);
    return nm ? (await byName(nm))[0] || fuzzy(nm) : null;
  };
  const preload = async (es, ns) => {
    emails = await read("email", [...new Set(es.map(emailOf).filter(Boolean))]);
    names = await read("name", [...new Set(ns.map(nameOf).filter(Boolean))]);
  };
  const giftsPerson = async externalId => {
    const [g] = externalId ? await q("SELECT donor_id FROM gifts WHERE org_id=? AND external_id=? LIMIT 1", [orgId, externalId]) : [];
    return g ? { id: g.donor_id } : null;
  };
  return { findDonor, findPersonByName, giftsPerson, preload };
}

// Every row's person, by id, in the order the rows came. Null: nobody in Steward was that person when the file was saved.
async function settle(q, orgId, b) {
  const pledges = list(b.pledges), inKind = list(b.inKind), links = list(b.links), reviewTwins = list(b.reviewTwins), merges = list(b.merges);
  const F = await finders(q, orgId), id = async p => { const d = await p; return d ? d.id : null; };
  await F.preload([...pledges.map(p => p.donorEmail), ...inKind.map(k => k.donorEmail), ...merges.map(m => m && m.survivingEmail)],
    [...pledges.map(p => p.donorName), ...inKind.map(k => k.donorName), ...links.flatMap(l => [l.corpName, l.personName]), ...reviewTwins.map(t => t.name), ...merges.map(m => m && m.surviving)]);
  const out = { pledges: [], inKind: [], links: [], reviewTwins: [], merges: [] };
  for (const p of pledges) out.pledges.push(await id(F.findDonor(p.donorEmail, p.donorName, p.donorExternalId)));
  for (const k of inKind) out.inKind.push(await id(F.findDonor(k.donorEmail, k.donorName)));
  for (const l of links) out.links.push({ base: await id(baseOf(F, l)), person: await id(F.findPersonByName(l.personName)) });
  for (const t of reviewTwins) out.reviewTwins.push(await id(F.findDonor("", t.name)));
  const survivors = await whoSurvived(q, orgId, merges);
  for (const m of merges) out.merges.push(survivors(m));
  return out;
}

// Whose gift a link hangs on: the gift it names, or the company.
async function baseOf(F, l) {
  const g = l.type === "soft_credit" ? await F.giftsPerson(l.baseGiftExternalId) : null;
  return g || (l.corpName || l.corpKey ? F.findDonor("", l.corpName) : null);
}

// One read to resolve every surviving donor by name or email at once. Gives back merge → id or null.
async function whoSurvived(q, orgId, merges) {
  const low = v => String(v || "").trim().toLowerCase();
  const wantEmails = [...new Set(merges.map(m => emailOf(m && m.survivingEmail)).filter(Boolean))], wantNames = [...new Set(merges.map(m => low(m && m.surviving)).filter(Boolean))];
  const rows = wantEmails.length || wantNames.length ? await q(
    `SELECT id, LOWER(email) AS e, LOWER(name) AS n FROM donors
      WHERE org_id=? AND deleted_at IS NULL AND (LOWER(email) = ANY(?) OR LOWER(name) = ANY(?))
      ORDER BY created_at, id`, [orgId, wantEmails, wantNames]) : [];
  const byEmail = new Map(), byName = new Map();
  for (const r of rows) {
    if (r.e && !byEmail.has(r.e)) byEmail.set(r.e, r.id);
    if (r.n && !byName.has(r.n)) byName.set(r.n, r.id);
  }
  return m => (m && (byEmail.get(low(m.survivingEmail)) || byName.get(low(m.surviving)))) || null;
}

// Where the settled people are now: id → { id, trashed } after any merge, or { gone: true } for one deleted for good or erased.
// Their records are held to the end of the caller's transaction, so nobody is merged away between the answer and the write.
async function now(q, orgId, s) {
  const ids = [...new Set([...s.pledges, ...s.inKind, ...s.reviewTwins, ...s.merges, ...s.links.flatMap(l => [l.base, l.person])].filter(Boolean))];
  let at = new Map(), held = new Set(), want = ids;
  while (want.length) {
    await q("SELECT id FROM donors WHERE org_id=? AND id = ANY(?::text[]) ORDER BY id FOR NO KEY UPDATE", [orgId, want]);
    for (const id of want) held.add(id);
    at = await placeNow(q, orgId, ids);
    want = [...new Set([...at.values()].map(p => p.id).filter(id => id && !held.has(id)))];
  }
  return id => (id ? at.get(id) || { gone: true } : null);
}

module.exports = { finders, settle, baseOf, whoSurvived, now };
