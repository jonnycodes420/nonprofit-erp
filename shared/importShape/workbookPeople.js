// shared/importShape/workbookPeople.js · Whose each row of a workbook is.
//
// linkWorkbookGifts was moved here from workbookRows.js by FIX-194, which made it one pool and one rule:
//   · The People sheet is the source of record: every row of it is a person, with gifts or none.
//   · A gift or a pledge finds its person by ID first, then email (FIX-152's rule decides at a shared one), then name.
//   · Somebody only the gifts or the pledges name comes in too. Different IDs are two people, and the ID is kept, so the server
//     finds somebody already here. They are listed in `added`, never counted as a row of the People sheet.
//   · Somebody she chose to skip is in the pool as well, so their gift is known to be theirs and stays out with them.
//   · A row that names nobody, or that could be one of several people, is refused with its sheet, row and reason. Never a guess.
//   · The rows that say most about a person are read first, so the order of the rows never decides who somebody is.
import { whoAtEmail, atOneEmail, namesNobody } from "../sheetRead/oneEmail.js";
import { matchNameKey, emailIdentity } from "./cells.js";
import { donorIdKey } from "./workbookCells.js";
import { resolveDonorSheetDuplicates } from "./workbookRows.js";

const low = v => String(v || "").toLowerCase().trim();
const nameAt = d => ({ name: d.name || "", title: d.salutation, middle: d.middleName, suffix: d.suffix });
const idsOf = d => (Array.isArray(d.externalDonorIds) && d.externalDonorIds.length ? d.externalDonorIds : [d.externalDonorId ?? d._donorId]).map(donorIdKey).filter(Boolean);
const EXCLUDES = ["doNotContact", "doNotSolicit", "doNotMail", "doNotEmail"];

// A column headed "ID" can number the gifts and not the people. It does when none of it is on the People sheet, no number comes
// twice, and one person has several.
function idsArePeoples(items, onPeople) {
  const seen = new Set(), of = new Map();
  let twice = false, many = false;
  for (const it of items) {
    const k = donorIdKey(it.donorId); if (!k) continue;
    if (onPeople.has(k)) return true;
    if (seen.has(k)) twice = true; seen.add(k);
    const n = matchNameKey(it.name || "").key, who = n ? `${n}|${low(it.email)}` : low(it.email); if (!who) continue;
    if (!of.has(who)) of.set(who, new Set()); of.get(who).add(k);
    if (of.get(who).size > (low(it.email) ? 1 : 2)) many = true;
  }
  return twice || !many;
}

// donors: the People sheet's people, its duplicates joined. One with `_pending` has only an email: they come in when a gift or a
// pledge is theirs, and are given back in `unused` when none is.
// items: [{ sheet, line, donorId, email, name, gift }] or, for a pledge, { ..., pledge }.
// opts.skipped: the people she chose to skip, built as the others are.
export function linkWorkbookGifts(donors = [], items = [], opts = {}) {
  const byId = new Map(), byEmail = new Map(), byName = new Map(), people = [];
  const list = (m, k, p) => { if (!k) return; const l = m.get(k); if (!l) m.set(k, [p]); else if (!l.includes(p)) l.push(p); };
  const add = (d, kind) => {
    const p = { d, kind, names: [nameAt(d)], ids: new Set(idsOf(d)), hit: false };
    people.push(p);
    for (const k of p.ids) if (!byId.has(k)) byId.set(k, p);
    list(byEmail, low(d.email), p); list(byName, matchNameKey(d.name || "").key, p);
    return p;
  };
  const kept = donors.map(d => add(d, "people")), onPeople = new Set(byId.keys());

  // A skipped row that is somebody else's row too, one she didn't skip: they come in, and so do their gifts.
  const skipped = (opts.skipped || []).filter(d => d.name || d.email || idsOf(d).length), skippedPeople = [];
  if (skipped.length) {
    const { indexMap } = resolveDonorSheetDuplicates([...donors, ...skipped]), first = new Map();
    donors.forEach((_, i) => { if (!first.has(indexMap[i])) first.set(indexMap[i], kept[i]); });
    skipped.forEach((d, i) => {
      const same = idsOf(d).map(k => byId.get(k)).find(p => p && p.kind === "people" && atOneEmail(p.names[0], nameAt(d)) !== "different");
      const twin = first.get(indexMap[donors.length + i]) || same;
      if (twin) for (const k of idsOf(d)) { if (!byId.has(k)) byId.set(k, twin); twin.ids.add(k); }
      else { add(d, "skipped"); skippedPeople.push(d); }
    });
  }

  const speaks = idsArePeoples(items, onPeople), matches = items.some(it => onPeople.has(donorIdKey(it.donorId)));
  const clash = (p, k) => !!k && p.ids.size > 0 && !p.ids.has(k);
  const shared = (at, k) => ({ refuse: `only an email, and ${at.length} people in this file share it: ${at.map(p => p.d.name || p.d.email).join(" and ")}` });
  // -> { p, by } | { refuse } | {}
  function whose(it, k, em, nk) {
    if (k && byId.has(k)) return { p: byId.get(k), by: "id" };
    if (em && byEmail.has(em)) {
      let at = byEmail.get(em).filter(p => p.kind !== "added" || !clash(p, k)), w = whoAtEmail(at, it.name || "");
      // a close name is not enough to keep out somebody with another ID
      if (w.who && w.who.kind === "skipped" && w.is === "ask" && clash(w.who, k)) { at = at.filter(p => p.kind !== "skipped"); w = whoAtEmail(at, it.name || ""); }
      if (w.who) return { p: w.who, by: "email" };
      if (w.is === "nobody") return shared(at);
    }
    // ruled out at the email ("Mr. John Vale" beside "Mrs. John Vale") is never let back in by the name
    const named = (nk && byName.get(nk) || []).filter(p => !(em && low(p.d.email) === em)), other = p => em && low(p.d.email);
    const sheet = named.find(p => p.kind === "people" && !(matches && clash(p, k)));
    if (sheet) return { p: sheet, by: "name" };
    const rest = named.filter(p => p.kind !== "people" && !clash(p, k) && !other(p) && atOneEmail(p.names[0], it.name) !== "different");
    if (rest.length === 1) return { p: rest[0], by: "name" };
    return rest.length && !em && !k ? { refuse: `only a name, and ${rest.length} people in this file have it` } : {};
  }

  const gifts = new Array(items.length), refusedOrphans = [], givenBySkipped = [], lostPledges = [], added = [];
  const counts = { id: 0, email: 0, name: 0 };
  let skippedNoGift = 0;
  const order = items.map((it, i) => {
    const k = speaks ? donorIdKey(it && it.donorId) : "", em = low(it && it.email), nk = matchNameKey((it && it.name) || "").key;
    return { it, i, k, em, nk, rank: (nk && !namesNobody(it.name) ? 0 : 4) + (k ? 0 : 2) + (em ? 0 : 1) };
  }).filter(x => (x.it && (x.it.gift || x.it.pledge)) || (skippedNoGift++, false)).sort((a, b) => a.rank - b.rank || a.i - b.i);
  for (const { it, i, k, em, nk } of order) {
    let { p, by, refuse } = whose(it, k, em, nk);
    if (!p && !refuse && !em && !nk) refuse = "no matching donor — the id matches nothing on any sheet and the row carries no name or email";
    if (p && p.kind === "skipped") { givenBySkipped.push({ ...it, _at: i }); continue; }
    if (refuse) {
      const said = { sheet: it.sheet || "", line: it.line || null, id: it.donorId || "", reason: refuse, _at: i };
      // a pledge with only an ID nobody has goes on to the server, which says the import is not finished
      if (!it.pledge) refusedOrphans.push({ ...said, dollars: it.gift.amount }); else if (em || nk) lostPledges.push({ ...said, pledge: it.pledge });
      continue;
    }
    if (!p) {
      const d = { name: it.name || it.email, email: it.email || "", stage: "prospect" };
      if (namesNobody(d.name) && it.email) { d.name = it.email; d.tags = ["needs-name"]; }
      if (k) d.externalDonorId = String(it.donorId);
      p = add(d, "added"); p.a = { sheet: it.sheet || "", line: it.line || null, at: i, gifts: 0, cents: 0, pledges: 0 };
      added.push(p);
    } else if (it.gift && p.kind === "people") counts[by]++;
    p.hit = true;
    // what this row knows about them that no row before it did
    if (p.kind === "added") {
      if (em && !p.d.email) { p.d.email = it.email; list(byEmail, em, p); }
      if (k && !p.ids.size) { p.ids.add(k); p.d.externalDonorId = String(it.donorId); if (!byId.has(k)) byId.set(k, p); }
      if (i < p.a.at) Object.assign(p.a, { sheet: it.sheet || "", line: it.line || null, at: i });
      if (it.pledge) p.a.pledges++; else { p.a.gifts++; p.a.cents += Math.round(it.gift.amount * 100); }
    }
    if (nk && !namesNobody(it.name) && p.kind !== "skipped" && p.d.email && low(p.d.name) === low(p.d.email)) {
      p.d.name = it.name; p.d.tags = (p.d.tags || []).filter(t => t !== "needs-name"); if (!p.d.tags.length) delete p.d.tags;
      p.names = [nameAt(p.d)]; list(byName, nk, p);
    }
    if (it.gift) gifts[i] = { gift: it.gift, p };
  }

  added.sort((a, b) => a.a.at - b.a.at);
  const unused = kept.filter(p => p.d._pending && !p.hit).map(p => p.d);
  // what a row with only an email says is said of everybody with it, the ones only the gifts name included
  for (const p of kept) if (p.d._pending && p.hit) for (const o of byEmail.get(low(p.d.email)) || []) if (o.kind === "added") for (const m of EXCLUDES) if (p.d[m]) o.d[m] = true;
  const out = [...kept.filter(p => !(p.d._pending && !p.hit)), ...added], at = new Map(out.map((p, i) => [p, i]));
  for (const p of out) delete p.d._pending;
  const inOrder = l => l.sort((a, b) => a._at - b._at).map(({ _at, ...x }) => x);
  return {
    donors: out.map(p => p.d), gifts: gifts.filter(Boolean).map(({ gift, p }) => ({ ...gift, donorIndex: at.get(p) })),
    refusedOrphans: inOrder(refusedOrphans), givenBySkipped: inOrder(givenBySkipped), lostPledges: inOrder(lostPledges), unused, skipped: skippedPeople,
    added: added.map(p => ({ index: at.get(p), name: p.d.name, email: p.d.email || "", sheet: p.a.sheet, line: p.a.line, gifts: p.a.gifts, cents: p.a.cents, pledges: p.a.pledges })),
    matchedById: counts.id, matchedByEmail: counts.email, matchedByName: counts.name, newDonors: added.length, skippedNoGift,
    matchedGifts: counts.id + counts.email + counts.name,
  };
}

// The People sheet's rows with only an email (`_emailOnly`), placed before the gifts are read. Order never matters.
//   · One person in the file has it, or has the row's ID: it is their row, and it joins them as any second row does.
//   · Several have it: nobody is added, and what the row says "do not" about is said of each of them.
//   · Nobody has it: it waits (`_pending`) for a gift or a pledge of theirs.
// -> { dedup, folded, aside: [{ line, email, marks, inFile }], groups: Map pending person -> their rows }
export function placeEmailOnly(donors, skipped = []) {
  const only = donors.filter(d => d._emailOnly), named = donors.filter(d => !d._emailOnly);
  for (const d of only) delete d._emailOnly;
  let dedup = resolveDonorSheetDuplicates(named);
  const aside = [], groups = new Map();
  if (!only.length) return { dedup, folded: 0, aside, groups };
  const marksOf = d => EXCLUDES.filter(k => d[k]), at = new Map(), byId = new Map(), out = new Set(skipped.map(d => emailIdentity(d.email)).filter(Boolean)), pending = new Map(), tail = [];
  for (const p of dedup.donors) {
    const e = emailIdentity(p.email); if (e) at.set(e, [...(at.get(e) || []), p]);
    for (const k of idsOf(p)) if (!byId.has(k)) byId.set(k, p);
  }
  const put = (d, inFile) => aside.push({ line: d._line, email: d.email, marks: marksOf(d), deceased: !!d.deceased, inFile: inFile.map(p => p.name) });
  let folded = 0;
  const several = [];
  for (const d of only) {
    const e = emailIdentity(d.email), here = at.get(e) || [], mine = byId.get(donorIdKey(d.externalDonorId)) || (here.length === 1 ? here[0] : null);
    if (mine) {
      // the row joins theirs below, by the one rule for two rows of one person. "Deceased" is never read from a row that names nobody.
      const first = named[dedup.indexMap.findIndex(i => dedup.donors[i] === mine)];
      if (!mine.email) { mine.email = first.email = d.email; }
      tail.push({ ...d, name: mine.name, salutation: mine.salutation, middleName: mine.middleName, suffix: mine.suffix, email: mine.email, ...(emailIdentity(mine.email) !== e && !d.email2 ? { email2: d.email } : {}), deceased: undefined, deceasedDate: undefined });
    } else if (here.length) several.push([d, here]);
    else if (!e || out.has(e)) put(d, []);
    else if (pending.has(e)) {
      const p = pending.get(e); groups.get(p).push(d); folded++;
      for (const k of [...EXCLUDES, "deceased", "deceasedDate"]) if (d[k]) p[k] = d[k];
      if (d.externalDonorId) p.externalDonorIds = [...new Set([...(p.externalDonorIds || [p.externalDonorId]), d.externalDonorId].filter(Boolean))];
    } else { const p = { ...d, name: d.email, tags: [...(d.tags || []), "needs-name"], _pending: true }; pending.set(e, p); groups.set(p, [d]); }
  }
  if (tail.length) dedup = resolveDonorSheetDuplicates([...named, ...tail]);
  for (const [d, here] of several) {
    const e = emailIdentity(d.email);
    for (const p of dedup.donors) if (emailIdentity(p.email) === e) for (const k of marksOf(d)) p[k] = true;
    put(d, here);
  }
  return { dedup: { ...dedup, donors: [...dedup.donors, ...pending.values()] }, folded, aside, groups };
}
