// server/erasure/lent.js · FIX-241. WHAT AN UNDONE MERGE GAVE SOMEBODY ELSE OF AN ERASED PERSON.
//
// While two records were one, the other person's record held this one's details, so their history wrote them down. So did any merge
// made meanwhile: it kept a copy of that record as it stood, and gave them to a third person, and so on. An erasure takes them out
// of all of it. The living person's own record isn't written to, and every word of their own history stays:
//
//   · a value both of them had is theirs too
//   · a list or a set of custom fields loses only the entries that came from the erased person
//   · an email, a phone, a street, a name or typed words go wherever they stand; a plain value ("Austin", "Major") only where the
//     merge took it, because the living person can have come by the same one
//   · where a lent value stood, what they had before the merge stands. A line left with nothing changed was only the merge, and goes
// A person's own copy of their data leaves the same out (told(), for personData.js exportPerson): it reads the same way and saves nothing.
// `q(sql, params)` takes ? for each value, in the erasure's transaction. Read before family.js clears what the merges kept.
"use strict";
const ONE = { email2: "email", mobile: "phone" };                       // the two emails are one thing, and the two phones
const TELLS = new Set(["email", "phone", "address", "address2", "name", "spouse_name", "contact_name", "external_donor_id", "external_household_id", "photo_asset_id", "photo_source_url", "stripe_customer_id"]);
const WORDS = new Set(["notes", "about_them", "funder_notes", "deceased_note"]);   // History keeps the first 500 characters of each
const kindOf = k => ONE[k] || k;
const blank = v => v == null || typeof v === "boolean" || ["", "0", "[]", "{}", "true", "false"].includes(String(v).trim());
const low = v => String(v).trim().toLowerCase();
const open = v => { if (typeof v !== "string" || !/^\s*[[{]/.test(v)) return v; try { return JSON.parse(v); } catch { return v; } };
const shut = (was, v) => (typeof was === "string" ? JSON.stringify(v) : v);
const key = v => (typeof v === "string" ? low(v) : JSON.stringify(v));
const scalar = v => v !== null && typeof v !== "object";

// What of `from` (a record as it was, or what reached it) the merge gave to the record that was `own`: { kind: Set } for plain
// values, { field: { items } } for a list, { field: { pairs } } for an object.
function given(from, own, choices) {
  const plain = new Map(), many = new Map(), theirs = new Map();
  for (const [k, v] of Object.entries(own)) if (scalar(open(v)) && !blank(v)) { const n = kindOf(k); theirs.set(n, (theirs.get(n) || new Set()).add(low(v))); }
  for (const [k, raw] of from.plain) {
    const n = kindOf(k), took = TELLS.has(n) || WORDS.has(k) || (choices && k in choices ? choices[k] === "other" : blank(own[k]));
    const left = took ? [...raw].filter(v => !(theirs.get(n) || new Set()).has(low(v))) : [];
    if (left.length) plain.set(n, new Set([...(plain.get(n) || []), ...left]));
  }
  for (const [k, part] of from.many) {
    const mine = open(own[k]);
    if (part.items) { const has = new Set((Array.isArray(mine) ? mine : []).map(key)), items = new Map([...part.items].filter(([i]) => !has.has(i))); if (items.size) many.set(k, { items }); }
    else { const pairs = Object.fromEntries(Object.entries(part.pairs).filter(([f]) => blank((mine || {})[f]))); if (Object.keys(pairs).length) many.set(k, { pairs }); }
  }
  return { plain, many };
}
function whole(record) {
  const plain = new Map(), many = new Map();
  for (const [k, raw] of Object.entries(record || {})) {
    const v = open(raw);
    if (blank(raw) || v === null) continue;
    if (Array.isArray(v)) many.set(k, { items: new Map(v.map(i => [key(i), true])) });
    else if (typeof v === "object") many.set(k, { pairs: v });
    else plain.set(k, new Set([String(v)]));
  }
  return { plain, many };
}

// One field as it reads without it. `own`: the living person's record before the merge.
function without(k, raw, lent, own) {
  const v = open(raw), part = lent.many.get(k);
  if (Array.isArray(v)) return part && part.items && v.some(i => part.items.has(key(i))) ? shut(raw, v.filter(i => !part.items.has(key(i)))) : raw;
  if (v && typeof v === "object") {
    if (!part || !part.pairs) return raw;
    const out = { ...v }; let hit = false;
    for (const [f, x] of Object.entries(part.pairs)) if (f in out && JSON.stringify(out[f]) === JSON.stringify(x)) { delete out[f]; hit = true; }
    return hit ? shut(raw, out) : raw;
  }
  const vals = lent.plain.get(kindOf(k));
  if (!vals || blank(v)) return raw;
  const was = own[k] === undefined ? null : own[k];
  if ([...vals].some(x => low(x) === low(v))) return was;
  if (!WORDS.has(k)) return raw;
  let text = String(v);
  for (const x of vals) for (const cut of [x, x.slice(0, 500)]) {
    if (low(text) === low(cut)) return was === null ? null : String(was).slice(0, 500);
    if (text.includes(cut)) text = text.split(cut).join("").trim();
  }
  return text === String(v) ? raw : text;
}
const clean = (j, lent, own) => Object.fromEntries(Object.entries(j || {}).map(([k, v]) => [k, without(k, v, lent, own)]));
// The place on the map was worked out from the address, so it goes back with it.
const PLACE = ["address", "address2", "city", "state", "zip", "country"], MAP = ["geocode_key", "latitude", "longitude", "geocoded_at", "geocode_status", "geocode_provider"];
const copyOf = (j, lent, own) => {
  const out = clean(j, lent, own);
  if (PLACE.some(k => out[k] !== (j || {})[k])) for (const k of MAP) if (k in out) out[k] = own[k] === undefined ? null : own[k];
  return out;
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const nil = v => (blank(v) && typeof v !== "boolean" ? "" : JSON.stringify(v));

// `kept`: null saves each change; a Map keeps it there instead, and what was already changed is read from it.
async function takeBack(q, orgId, ids, kept = null) {
  const now = (k, r) => (kept && kept.has(k) ? { ...r, ...kept.get(k) } : r), save = (k, v, sql, args) => (kept ? void kept.set(k, v) : q(sql, args));
  const first = await q(`SELECT id, kept_id, kept_before, merged_before, choices FROM donor_merges WHERE org_id = ? AND merged_id = ANY(?::text[]) AND kept_id <> ALL(?::text[]) ORDER BY created_at`, [orgId, ids, ids]);
  // Each step: a record that held some of it, from that merge until its Undo.
  const steps = first.map(m => ({ merge: m, lent: given(whole(m.merged_before), m.kept_before || {}, m.choices) }));
  const seen = new Set();
  for (let i = 0; i < steps.length && i < 500; i++) {
    const { merge: m, lent } = steps[i], own = m.kept_before || {};
    if (!lent.plain.size && !lent.many.size) continue;
    // Their history then, wherever a merge that stands has since taken those rows.
    const during = c => `${c}.created_at >= m.created_at AND (m.undone_at IS NULL OR ${c}.created_at <= m.undone_at + INTERVAL '1 minute')`;
    const rows = await q(`SELECT p.id, p.before, p.after FROM donor_merges m JOIN person_changes p ON p.org_id = m.org_id AND ${during("p")}
         AND (p.donor_id = m.kept_id OR EXISTS (SELECT 1 FROM donor_merges n, jsonb_array_elements(n.moved) v WHERE n.org_id = m.org_id AND n.merged_id = m.kept_id AND n.kept_id = p.donor_id
              AND v ->> 'table' = 'person_changes' AND v -> 'ids' @> to_jsonb(ARRAY[p.id])))
       WHERE m.id = ? AND m.org_id = ? AND p.donor_id <> ALL(?::text[])`, [m.id, orgId, ids]);
    for (const was of rows) {
      const k = `person_changes ${was.id}`, r = now(k, was);
      if (r.gone) continue;
      const before = clean(r.before, lent, own), after = clean(r.after, lent, own);
      if (same(before, r.before) && same(after, r.after)) continue;
      for (const k of Object.keys(after)) if (nil(before[k]) === nil(after[k])) { delete before[k]; delete after[k]; }
      if (Object.keys(after).length) await save(k, { before, after }, "UPDATE person_changes SET before = ?::jsonb, after = ?::jsonb WHERE id = ? AND org_id = ?", [JSON.stringify(before), JSON.stringify(after), r.id, orgId]);
      else await save(k, { gone: true }, "DELETE FROM person_changes WHERE id = ? AND org_id = ?", [r.id, orgId]);
    }
    // What an import that touched them then would put back.
    for (const was of await q(`SELECT c.import_id, c.before, c.after FROM donor_merges m JOIN import_person_changes c ON c.org_id = m.org_id AND c.donor_id = m.kept_id AND ${during("c")} WHERE m.id = ? AND m.org_id = ?`, [m.id, orgId])) {
      const k = `import_person_changes ${was.import_id} ${m.kept_id}`, r = now(k, was), before = clean(r.before, lent, own), after = clean(r.after, lent, own);
      await save(k, { before, after }, "UPDATE import_person_changes SET before = ?::jsonb, after = ?::jsonb WHERE org_id = ? AND import_id = ? AND donor_id = ?",
        [JSON.stringify(before), JSON.stringify(after), orgId, was.import_id, m.kept_id]);
    }
    // A merge made then kept a copy of them as they stood. One that took them into a third person passed it on. No minute's grace
    // here: a merge made straight after the Undo is of the living people alone. And whatever a merge that stands set aside for its
    // own Undo stays, because those rows are the living people's.
    const next = await q(`SELECT n.id, n.kept_id, n.merged_id, n.kept_name, n.merged_name, n.kept_before, n.merged_before, n.kept_after, n.choices, n.reasons FROM donor_merges m
         JOIN donor_merges n ON n.org_id = m.org_id AND n.id <> m.id AND m.kept_id IN (n.kept_id, n.merged_id) AND n.created_at >= m.created_at AND (m.undone_at IS NULL OR n.created_at < m.undone_at)
       WHERE m.id = ? AND m.org_id = ? ORDER BY n.created_at`, [m.id, orgId]);
    for (const as of next) {
      const at = `donor_merges ${as.id}`, n = now(at, as);
      if (seen.has(`${m.id} ${n.id}`)) continue;
      seen.add(`${m.id} ${n.id}`);
      const away = n.merged_id === m.kept_id, side = away ? "merged" : "kept";
      const on = away ? given(lent, n.kept_before || {}, n.choices) : lent;
      if (away) steps.push({ merge: n, lent: on });
      const why = JSON.stringify(n.reasons || []).toLowerCase(), told = [...lent.plain].some(([k, s]) => TELLS.has(k) && [...s].some(x => why.includes(low(x))));
      const name = without("name", n[`${side}_name`], lent, own), copy = copyOf(n[`${side}_before`], lent, own);
      const after = n.kept_after ? copyOf({ ...n.kept_after, __since: null }, on, away ? n.kept_before || {} : own) : null;   // FIX-275: the record as that merge left it
      await save(at, { ...(kept && kept.get(at)), [`${side}_name`]: name, [`${side}_before`]: copy, kept_after: after, ...(told ? { reasons: null } : {}) }, `UPDATE donor_merges SET ${side}_name = ?, ${side}_before = ?::jsonb, kept_after = ?::jsonb, reasons = ${told ? "NULL" : "reasons"}${away ? ", set_aside = CASE WHEN undone_at IS NULL THEN set_aside ELSE '[]'::jsonb END, gift_undo = CASE WHEN undone_at IS NULL THEN gift_undo END" : ""} WHERE id = ? AND org_id = ?`,
        [name, JSON.stringify(copy), after && JSON.stringify(after), n.id, orgId]);
    }
  }
}

// What these people's own history holds of whoever was merged into them, or into one of those, and has been taken apart again: a Map of the rows
// that say something else, or nothing, once it is left out. Reads only.
async function told(q, orgId, ids) {
  const out = new Map();
  for (const { id } of await q(`WITH RECURSIVE t AS (SELECT UNNEST(?::text[]) AS id UNION SELECT m.merged_id FROM t JOIN donor_merges m ON m.org_id = ? AND m.kept_id = t.id)
      SELECT t.id FROM t WHERE t.id <> ALL(?::text[]) ORDER BY t.id`, [ids, orgId, ids])) await takeBack(q, orgId, [id], out);
  return out;
}

module.exports = { takeBack, told };
